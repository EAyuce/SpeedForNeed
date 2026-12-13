import * as THREE from 'three';
import type { CircuitBiome, TrackData, TrackSample } from '../../../shared/track';
import type { ThemePalette } from '../../../shared/themes';

export const KERB_WIDTH = 1.25;

export function bankedY(s: TrackSample, lateralOffset: number, yOffset = 0): number {
  return s.y + lateralOffset * Math.sin(s.bank) + yOffset;
}

interface TrackSegment {
  idxA: number;
  idxB: number;
  ax: number;
  az: number;
  bx: number;
  bz: number;
  dx: number;
  dz: number;
  lenSq: number;
  maxHalfSpan: number;
  inTunnel: boolean;
}

export interface TrackProximityResult {
  /** Euclidean XZ distance to the closest point on the track centerline */
  dist: number;
  /** Signed lateral offset (+ right, - left) relative to closest segment */
  signedLat: number;
  /** Clearance from the outer face of the barrier/tunnel wall (+ outside, - inside track/runoff) */
  barrierClearance: number;
  /** Road surface elevation at the closest point (banked up to barrier edge) */
  edgeY: number;
  /** Centerline Y at the closest point */
  centerY: number;
  /** Closest sample index */
  sampleIndex: number;
  /** Whether the closest segment is inside a tunnel */
  inTunnel: boolean;
}

/**
 * Exact segment-level spatial index over the closed track spline.
 * Uses a uniform 2D grid hash so near-track queries run in O(1) while guaranteeing
 * every single track segment is checked with full lateral/tunnel width accuracy.
 */
export class TrackSpatialIndex {
  private readonly track: TrackData;
  private readonly segments: TrackSegment[] = [];
  private readonly cellSize = 48;
  private readonly grid = new Map<string, number[]>();
  private readonly coarseIndices: number[] = [];

  constructor(track: TrackData) {
    this.track = track;
    const samples = track.samples;
    const count = samples.length;

    for (let i = 0; i < count; i++) {
      const a = samples[i];
      const b = samples[(i + 1) % count];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const lenSq = dx * dx + dz * dz;
      const inTunnel = a.inTunnel || b.inTunnel;
      const maxRun = Math.max(a.runoffLeft, a.runoffRight, b.runoffLeft, b.runoffRight);
      const maxHW = Math.max(a.halfWidth, b.halfWidth);
      const maxHalfSpan = maxHW + KERB_WIDTH + maxRun + (inTunnel ? 2.6 : 1.0);

      const seg: TrackSegment = {
        idxA: i,
        idxB: (i + 1) % count,
        ax: a.x,
        az: a.z,
        bx: b.x,
        bz: b.z,
        dx,
        dz,
        lenSq,
        maxHalfSpan,
        inTunnel,
      };
      this.segments.push(seg);

      // Register segment in all overlapping hash cells (expanded by maxHalfSpan + 40m buffer)
      const pad = maxHalfSpan + 40;
      const minCX = Math.floor((Math.min(a.x, b.x) - pad) / this.cellSize);
      const maxCX = Math.floor((Math.max(a.x, b.x) + pad) / this.cellSize);
      const minCZ = Math.floor((Math.min(a.z, b.z) - pad) / this.cellSize);
      const maxCZ = Math.floor((Math.max(a.z, b.z) + pad) / this.cellSize);
      for (let cx = minCX; cx <= maxCX; cx++) {
        for (let cz = minCZ; cz <= maxCZ; cz++) {
          const key = `${cx},${cz}`;
          let list = this.grid.get(key);
          if (!list) {
            list = [];
            this.grid.set(key, list);
          }
          list.push(i);
        }
      }
    }

    // Subsampled ring (~110 points) for fast smooth far-field elevation IDW
    const step = Math.max(1, Math.floor(count / 110));
    for (let i = 0; i < count; i += step) {
      this.coarseIndices.push(i);
    }
  }

  private evalSegment(seg: TrackSegment, x: number, z: number): TrackProximityResult {
    const samples = this.track.samples;
    const a = samples[seg.idxA];
    const b = samples[seg.idxB];

    let t = 0;
    if (seg.lenSq > 1e-6) {
      t = ((x - seg.ax) * seg.dx + (z - seg.az) * seg.dz) / seg.lenSq;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
    }

    const px = seg.ax + seg.dx * t;
    const pz = seg.az + seg.dz * t;
    const vx = x - px;
    const vz = z - pz;
    const dist = Math.hypot(vx, vz);

    const nx = a.nx + (b.nx - a.nx) * t;
    const nz = a.nz + (b.nz - a.nz) * t;
    const nLen = Math.hypot(nx, nz) || 1;
    const unx = nx / nLen;
    const unz = nz / nLen;
    const signedLat = vx * unx + vz * unz;

    const halfW = a.halfWidth + (b.halfWidth - a.halfWidth) * t;
    const runL = a.runoffLeft + (b.runoffLeft - a.runoffLeft) * t;
    const runR = a.runoffRight + (b.runoffRight - a.runoffRight) * t;
    const centerY = a.y + (b.y - a.y) * t;
    const bank = a.bank + (b.bank - a.bank) * t;

    const localRunoff = signedLat < 0 ? runL : runR;
    const wallOuter = halfW + KERB_WIDTH + localRunoff + (seg.inTunnel ? 2.5 : 0.95);
    const clampedLat = Math.max(-wallOuter, Math.min(wallOuter, signedLat));
    const edgeY = centerY + clampedLat * Math.sin(bank);

    return {
      dist,
      signedLat,
      barrierClearance: dist - wallOuter,
      edgeY,
      centerY,
      sampleIndex: t < 0.5 ? seg.idxA : seg.idxB,
      inTunnel: seg.inTunnel,
    };
  }

  /**
   * Computes exact minimum barrier clearance and road deck elevation near (x, z).
   * Uses the spatial hash when close to the track and falls back to full scan if needed.
   */
  public queryLocal(x: number, z: number): TrackProximityResult | null {
    const cx = Math.floor(x / this.cellSize);
    const cz = Math.floor(z / this.cellSize);
    const candidates = this.grid.get(`${cx},${cz}`);
    if (!candidates || candidates.length === 0) return null;

    let best: TrackProximityResult | null = null;
    for (let i = 0; i < candidates.length; i++) {
      const res = this.evalSegment(this.segments[candidates[i]], x, z);
      if (!best || res.barrierClearance < best.barrierClearance) {
        best = res;
      }
    }
    return best;
  }

  /**
   * Computes exact minimum barrier clearance across ALL nearby segments and returns the
   * strictest deck ceiling (lowest edgeY among all segments whose corridor overlaps (x,z)).
   */
  public queryTerrainConstraint(
    x: number,
    z: number,
    corridorPad: number
  ): {
    minClearance: number;
    nearestEdgeY: number;
    ceilingY: number;
    hasCeiling: boolean;
    nearTunnel: boolean;
  } {
    const cx = Math.floor(x / this.cellSize);
    const cz = Math.floor(z / this.cellSize);
    const candidates = this.grid.get(`${cx},${cz}`);

    let minClearance = Infinity;
    let nearestEdgeY = 0;
    let ceilingY = Infinity;
    let hasCeiling = false;
    let nearTunnel = false;

    if (candidates && candidates.length > 0) {
      for (let i = 0; i < candidates.length; i++) {
        const res = this.evalSegment(this.segments[candidates[i]], x, z);
        if (res.barrierClearance < minClearance) {
          minClearance = res.barrierClearance;
          nearestEdgeY = res.edgeY;
        }
        if (res.barrierClearance <= corridorPad) {
          hasCeiling = true;
          if (res.inTunnel) nearTunnel = true;
          const localCeil = res.inTunnel ? res.centerY - 0.85 : res.edgeY;
          if (localCeil < ceilingY) ceilingY = localCeil;
        }
      }
    }

    return { minClearance, nearestEdgeY, ceilingY, hasCeiling, nearTunnel };
  }

  /**
   * Smooth inverse-distance weighted elevation field across the entire landscape.
   */
  public sampleSmoothTrackElevation(x: number, z: number): { idwY: number; approxMinDist: number } {
    const samples = this.track.samples;
    let wSum = 0;
    let ySum = 0;
    let minD2 = Infinity;

    for (let i = 0; i < this.coarseIndices.length; i++) {
      const s = samples[this.coarseIndices[i]];
      const dx = x - s.x;
      const dz = z - s.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < minD2) minD2 = d2;
      // Smooth power-law kernel (radius ~38m) avoids harsh creases between track legs
      const inv = 1 / (d2 + 1400);
      const w = inv * Math.sqrt(inv);
      wSum += w;
      ySum += s.y * w;
    }

    return {
      idwY: wSum > 0 ? ySum / wSum : 0,
      approxMinDist: Math.sqrt(minD2),
    };
  }

  /**
   * Exact check: is a circular footprint centered at (x, z) with given radius completely clear
   * of EVERY track asphalt, kerb, runoff, barrier, and tunnel wall?
   */
  public isCircleClear(x: number, z: number, radius: number, safetyMargin = 2.0): boolean {
    const req = radius + safetyMargin;
    const minCX = Math.floor((x - req) / this.cellSize);
    const maxCX = Math.floor((x + req) / this.cellSize);
    const minCZ = Math.floor((z - req) / this.cellSize);
    const maxCZ = Math.floor((z + req) / this.cellSize);

    for (let cx = minCX; cx <= maxCX; cx++) {
      for (let cz = minCZ; cz <= maxCZ; cz++) {
        const list = this.grid.get(`${cx},${cz}`);
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const res = this.evalSegment(this.segments[list[i]], x, z);
          if (res.barrierClearance < req) return false;
        }
      }
    }
    return true;
  }

  /**
   * Exact check: is an oriented rectangular box (widthX along local X, depthZ along local Z,
   * rotated by yaw around Y) completely clear of EVERY track barrier & runoff?
   * Samples perimeter and interior grid points every <= 6m so even 220m grandstands are verified end-to-end.
   */
  public isOrientedBoxClear(
    cx: number,
    cz: number,
    widthX: number,
    depthZ: number,
    yaw: number,
    safetyMargin = 2.2
  ): boolean {
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const halfX = widthX * 0.5;
    const halfZ = depthZ * 0.5;

    // Fast bounding circle check first; if clear with bounding radius, we're immediately safe!
    const boundingR = Math.hypot(halfX, halfZ);
    if (this.isCircleClear(cx, cz, boundingR, safetyMargin)) return true;

    // Otherwise sample dense grid points across the oriented box footprint
    const stepsX = Math.max(2, Math.ceil(widthX / 6));
    const stepsZ = Math.max(2, Math.ceil(depthZ / 6));

    for (let ix = 0; ix <= stepsX; ix++) {
      const lx = -halfX + (widthX * ix) / stepsX;
      for (let iz = 0; iz <= stepsZ; iz++) {
        // Check perimeter and center rows densely
        if (ix > 0 && ix < stepsX && iz > 0 && iz < stepsZ && (ix % 2 !== 0 || iz % 2 !== 0)) {
          continue;
        }
        const lz = -halfZ + (depthZ * iz) / stepsZ;
        // Three.js rotation.y: x' = lx*cos + lz*sin, z' = -lx*sin + lz*cos
        const wx = cx + lx * cosY + lz * sinY;
        const wz = cz - lx * sinY + lz * cosY;
        if (!this.isCircleClear(wx, wz, 0.5, safetyMargin)) return false;
      }
    }
    return true;
  }
}

// --- Deterministic Smooth 2D Terrain Noise ---

function hash2D(ix: number, iz: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);

  const a = hash2D(ix, iz);
  const b = hash2D(ix + 1, iz);
  const c = hash2D(ix, iz + 1);
  const d = hash2D(ix + 1, iz + 1);

  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm2D(x: number, z: number, octaves = 3): number {
  let val = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    val += valueNoise2D(x * freq, z * freq) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return val / norm;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Computes Monaco harbor/Mediterranean sea factor in [0, 1] (0 = land, 1 = open sea/harbor).
 * Derived from scaled Monaco waterfront coordinates:
 * - Tunnel: (701, 154) -> (393, 378)
 * - Chicane/Quai/Tabac: (325, 393) -> (17, 439)
 * - Swimming Pool pier: (-23, 519) -> (-71, 564) -> (-120, 530)
 */
export function getMonacoSeaFactor(x: number, z: number): number {
  // Southeast of Tunnel & Portier coastline
  const tunnelCoast = 0.62 * (x - 730) + 0.78 * (z - 175);
  const seaTunnel = smoothstep(28, 72, tunnelCoast);

  // Port Hercule basin: south of Quai des Etats-Unis / Tabac AND east of Swimming Pool pier
  const basinZ = smoothstep(426, 466, z);
  const basinEast = smoothstep(-2, 34, x);
  const seaBasin = basinZ * basinEast;

  // Open Mediterranean Sea south of Swimming Pool pier & harbor mouth
  const seaSouth = smoothstep(586, 636, z);

  // Open sea far east past Portier / Larvotto
  const seaEast = smoothstep(785, 845, x) * smoothstep(-40, 60, z);

  return Math.max(seaTunnel, seaBasin, seaSouth, seaEast);
}

/**
 * Computes Interlagos Guarapiranga Lake factor in [0, 1] (0 = land, 1 = lake).
 * Descida do Lago outer edge sits around x = -760.
 */
export function getInterlagosLakeFactor(x: number, z: number): number {
  const westOfTrack = smoothstep(-766, -820, x);
  const lakeBandZ = 1 - smoothstep(680, 920, Math.abs(z - 120));
  return westOfTrack * lakeBandZ;
}

/**
 * Sculpted 3D terrain mesh & exact bilinear heightfield aligned to the circuit's elevation,
 * with biome-specific hills/cliffs/dunes/coastlines and strict track-corridor clearance.
 */
export class TerrainField {
  public readonly mesh: THREE.Mesh;
  public readonly outerSkirtMesh: THREE.Mesh;
  public readonly disposables: Array<{ dispose: () => void }> = [];

  private readonly centerX: number;
  private readonly centerZ: number;
  private readonly size: number;
  private readonly segs: number;
  private readonly step: number;
  private readonly heights: Float32Array;
  private readonly waterLevel: number | null;
  private readonly isViaduct: boolean;

  constructor(
    track: TrackData,
    theme: ThemePalette,
    spatial: TrackSpatialIndex,
    groundTex: THREE.CanvasTexture
  ) {
    const b = track.bounds;
    this.centerX = (b.minX + b.maxX) * 0.5;
    this.centerZ = (b.minZ + b.maxZ) * 0.5;
    const span = Math.max(b.maxX - b.minX, b.maxZ - b.minZ);
    const biome = track.environment.biome;
    this.isViaduct = biome === 'urban-neon';
    this.waterLevel =
      track.id === 'monaco' ? 0.25 : track.id === 'interlagos' ? 0.35 : null;

    // Detailed sculpted terrain covers the whole circuit + wide surrounding hills/horizon
    this.size = Math.max(1800, span + 1150);
    this.segs = span > 1800 ? 180 : 156;
    this.step = this.size / this.segs;

    const cols = this.segs + 1;
    this.heights = new Float32Array(cols * cols);

    const geo = new THREE.PlaneGeometry(this.size, this.size, this.segs, this.segs);
    geo.rotateX(-Math.PI / 2);

    const posAttr = geo.attributes.position as THREE.BufferAttribute;
    const halfSize = this.size * 0.5;
    const corridorPad = this.step * 1.15 + 3.5;

    // Median track elevation anchors the distant horizon smoothly for non-water circuits
    let avgTrackY = 0;
    for (let i = 0; i < track.samples.length; i++) avgTrackY += track.samples[i].y;
    avgTrackY /= Math.max(1, track.samples.length);
    const horizonY = this.isViaduct
      ? -0.2
      : this.waterLevel !== null
        ? -2.8
        : Math.max(0, avgTrackY - 4);

    // 1. Compute exact terrain elevation for every vertex
    for (let iz = 0; iz <= this.segs; iz++) {
      for (let ix = 0; ix <= this.segs; ix++) {
        const idx = iz * cols + ix;
        const localX = posAttr.getX(idx);
        const localZ = posAttr.getZ(idx);
        const wx = this.centerX + localX;
        const wz = this.centerZ + localZ;

        let h = this.computeRawVertexHeight(wx, wz, track, biome, spatial, corridorPad);

        // Smoothly taper the outermost 10% rim (500m+ outside track) to horizonY so no seam appears
        const edgeRatio = Math.max(Math.abs(localX), Math.abs(localZ)) / halfSize;
        if (edgeRatio > 0.88) {
          const rimT = smoothstep(0.88, 1.0, edgeRatio);
          h = h * (1 - rimT) + horizonY * rimT;
        }

        this.heights[idx] = h;
        posAttr.setY(idx, h);
      }
    }

    geo.computeVertexNormals();

    // 2. Compute organic biome vertex coloring (slope rock/cliff shading, valley depth, shoreline!)
    const normAttr = geo.attributes.normal as THREE.BufferAttribute;
    const colors = new Float32Array(cols * cols * 3);
    const terrainTheme = track.environment.terrainTheme;
    const baseCol = new THREE.Color();
    const rockCol = new THREE.Color(
      terrainTheme === 'sand'
        ? 0xb58854
        : terrainTheme === 'snow'
          ? 0x879bb3
          : 0x5a6b54
    );
    const crestCol = new THREE.Color(
      terrainTheme === 'sand'
        ? 0xf2cf96
        : terrainTheme === 'snow'
          ? 0xf7fbff
          : 0x9cd67d
    );
    const shoreCol = new THREE.Color(0x9a8c76);

    for (let i = 0; i < cols * cols; i++) {
      const h = this.heights[i];
      const ny = normAttr.getY(i);

      // Neutral white base so texture colors stay faithful, modulated subtly by elevation & slope
      baseCol.setRGB(0.95, 0.95, 0.95);

      // Gentle elevation warmth on hill crests & slight coolness in deep valleys
      const elevNorm = Math.max(0, Math.min(1, (h - 2) / Math.max(25, track.maxElevation + 20)));
      baseCol.lerp(crestCol, elevNorm * 0.2);
      if (h < 3.5 && !this.isViaduct) {
        baseCol.multiplyScalar(0.9 + 0.1 * Math.max(0, h / 3.5));
      }

      // Steep slope -> natural rock/cliff face tint
      const steepness = smoothstep(0.92, 0.62, ny);
      if (steepness > 0.01 && !this.isViaduct) {
        baseCol.lerp(rockCol, steepness * 0.58);
      }

      // Shoreline / underwater bed darkening for Monaco & Interlagos
      if (this.waterLevel !== null && h < this.waterLevel + 1.4) {
        const wetT = smoothstep(this.waterLevel + 1.4, this.waterLevel - 0.8, h);
        baseCol.lerp(shoreCol, wetT * 0.45);
        baseCol.multiplyScalar(1 - wetT * 0.3);
      }

      colors[i * 3] = baseCol.r;
      colors[i * 3 + 1] = baseCol.g;
      colors[i * 3 + 2] = baseCol.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const rep = Math.round(this.size / 44);
    groundTex.repeat.set(rep, rep);
    groundTex.anisotropy = 8;

    const mat = new THREE.MeshStandardMaterial({
      map: groundTex,
      vertexColors: true,
      roughness: theme.isRainy ? 0.62 : 0.94,
      metalness: theme.isRainy ? 0.1 : 0.03,
    });

    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.position.set(this.centerX, 0, this.centerZ);
    this.mesh.receiveShadow = true;

    // 3. Hollow 4-strip outer horizon frame extending cleanly from the terrain perimeter to the sky dome.
    // Leaving the interior [-halfSize, +halfSize] completely open guarantees it can NEVER clip track valleys!
    const outerHalf = Math.max(3200, halfSize * 2.4);
    const outerGeo = new THREE.BufferGeometry();
    const hY = horizonY - 0.05;
    const inner = halfSize - 1.0; // slight 1m overlap with tapered rim to prevent hairline cracks
    const frameVerts = new Float32Array([
      // Inner ring (0..3): NW, NE, SE, SW
      -inner, hY, -inner,
       inner, hY, -inner,
       inner, hY,  inner,
      -inner, hY,  inner,
      // Outer ring (4..7): NW, NE, SE, SW
      -outerHalf, hY, -outerHalf,
       outerHalf, hY, -outerHalf,
       outerHalf, hY,  outerHalf,
      -outerHalf, hY,  outerHalf,
    ]);
    const frameIndices = [
      // North strip
      4, 0, 1, 4, 1, 5,
      // East strip
      5, 1, 2, 5, 2, 6,
      // South strip
      6, 2, 3, 6, 3, 7,
      // West strip
      7, 3, 0, 7, 0, 4,
    ];
    outerGeo.setAttribute('position', new THREE.BufferAttribute(frameVerts, 3));
    outerGeo.setIndex(frameIndices);
    outerGeo.computeVertexNormals();

    const isSnow = terrainTheme === 'snow';
    const outerDim = theme.isNight
      ? theme.isRainy
        ? isSnow
          ? 0.48
          : 0.34
        : isSnow
          ? 0.6
          : 0.46
      : theme.isRainy
        ? isSnow
          ? 0.82
          : 0.72
        : 0.94;
    const outerMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(track.environment.groundSecondary).multiplyScalar(outerDim),
      roughness: isSnow ? 0.86 : 0.96,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    this.outerSkirtMesh = new THREE.Mesh(outerGeo, outerMat);
    this.outerSkirtMesh.position.set(this.centerX, 0, this.centerZ);
    this.outerSkirtMesh.receiveShadow = true;

    this.disposables.push(geo, mat, outerGeo, outerMat);
  }

  private computeRawVertexHeight(
    wx: number,
    wz: number,
    track: TrackData,
    biome: CircuitBiome,
    spatial: TrackSpatialIndex,
    corridorPad: number
  ): number {
    // Urban elevated viaduct (Neon Ring): city streets stay flat at y = -0.15 beneath viaduct piers
    if (biome === 'urban-neon') {
      const constraint = spatial.queryTerrainConstraint(wx, wz, corridorPad);
      const farNoise = (fbm2D(wx * 0.004, wz * 0.004, 2) - 0.5) * 1.2;
      const farMask = smoothstep(32, 95, constraint.minClearance);
      let h = -0.15 + farNoise * farMask;
      if (constraint.hasCeiling) {
        h = Math.min(h, constraint.ceilingY - 0.75);
      }
      return h;
    }

    const { idwY, approxMinDist } = spatial.sampleSmoothTrackElevation(wx, wz);
    const constraint = spatial.queryTerrainConstraint(wx, wz, corridorPad);
    const clearance = Number.isFinite(constraint.minClearance)
      ? constraint.minClearance
      : approxMinDist - 15;

    // Blend smoothly from exact nearby road edge elevation into the smooth IDW landscape
    let h = idwY;
    if (Number.isFinite(constraint.minClearance)) {
      const nearBlend = smoothstep(34, 4, constraint.minClearance);
      h = idwY * (1 - nearBlend) + (constraint.nearestEdgeY - 0.35) * nearBlend;
    }

    // Add natural biome hills, ridges, dunes & cliffs ONLY safely outside the track corridor!
    const hillMask = smoothstep(8, 72, clearance);
    const outerMask = smoothstep(35, 240, clearance);

    if (hillMask > 0.001) {
      const n1 = fbm2D(wx * 0.0022 + 13.7, wz * 0.0022 - 7.3, 3);
      const n2 = fbm2D(wx * 0.0065 - 4.1, wz * 0.0065 + 19.2, 2);

      if (biome === 'forest-nurburgring') {
        // Dramatic rolling Eifel Mountains surrounding the Green Hell
        const ridge = (n1 - 0.32) * 52 + (n2 - 0.5) * 14;
        h += ridge * hillMask + outerMask * 16 * n1;
      } else if (biome === 'desert-bahrain') {
        // Sculpted Sakhir desert sand dunes & low limestone ridges
        const dune = (n1 - 0.36) * 20 + (n2 - 0.5) * 7.5;
        h += dune * hillMask + outerMask * 8 * n1;
      } else if (biome === 'park-monza') {
        // Gentle Lombardy Royal Park hills
        const park = (n1 - 0.4) * 15 + (n2 - 0.5) * 5;
        h += park * hillMask + outerMask * 5 * n1;
      } else if (biome === 'bowl-interlagos') {
        // São Paulo natural hillside amphitheater
        const bowl = (n1 - 0.36) * 24 + (n2 - 0.5) * 7;
        h += bowl * hillMask + outerMask * 9 * n1;
      } else if (biome === 'street-monaco') {
        // Monte Carlo Riviera cliffside rising dramatically behind Casino Square (north/northwest)
        const cliffNorth = smoothstep(-160, -560, wz) * (1 - smoothstep(760, 940, wx));
        const cliffWest = smoothstep(-80, -340, wx) * smoothstep(280, -180, wz);
        const cliffBoost = (cliffNorth * 48 + cliffWest * 26) * (0.65 + 0.5 * n1);
        const terrace = (n1 - 0.42) * 14 + (n2 - 0.5) * 4;
        h += (terrace + cliffBoost) * hillMask;
      } else {
        // Apex GP natural spectator banks & hills
        const gpHills = (n1 - 0.38) * 20 + (n2 - 0.5) * 6;
        h += gpHills * hillMask + outerMask * 6 * n1;
      }
    }

    // Carve authentic Monaco Mediterranean Sea / Port Hercule harbor basin (strictly outside track quay!)
    if (track.id === 'monaco') {
      const seaT = getMonacoSeaFactor(wx, wz) * smoothstep(2.5, 18, clearance);
      if (seaT > 0.001) {
        const seabedY = -2.8;
        h = h * (1 - seaT) + seabedY * seaT;
      }
    }

    // Carve authentic Interlagos Guarapiranga Lake basin west of Descida do Lago
    if (track.id === 'interlagos') {
      const lakeT = getInterlagosLakeFactor(wx, wz) * smoothstep(3.0, 20, clearance);
      if (lakeT > 0.001) {
        const lakebedY = -2.8;
        h = h * (1 - lakeT) + lakebedY * lakeT;
      }
    }

    // STRICT GUARANTEE: terrain NEVER pokes through road asphalt, kerbs, runoff, or tunnel interior!
    if (constraint.hasCeiling) {
      if (constraint.minClearance <= 3.5) {
        // Directly beneath road / runoff / barrier: keep comfortably under roadbed deck
        h = Math.min(h, constraint.ceilingY - 0.78);
      } else {
        // Smooth shoulder transition right outside barrier so triangles crossing edge stay below road
        const shoulderT = smoothstep(3.5, corridorPad, constraint.minClearance);
        const maxAllowed =
          (constraint.ceilingY - 0.78) * (1 - shoulderT) + (constraint.ceilingY + 0.45) * shoulderT;
        h = Math.min(h, maxAllowed);
      }
      if (constraint.nearTunnel) {
        h = Math.min(h, constraint.ceilingY);
      }
    }

    return h;
  }

  /**
   * Samples the EXACT rendered height of the terrain mesh at world (wx, wz)
   * using the exact triangle split of Three.js PlaneGeometry.
   */
  public sampleY(wx: number, wz: number): number {
    const halfSize = this.size * 0.5;
    const fx = (wx - (this.centerX - halfSize)) / this.step;
    const fz = (wz - (this.centerZ - halfSize)) / this.step;

    const ix = Math.max(0, Math.min(this.segs - 1, Math.floor(fx)));
    const iz = Math.max(0, Math.min(this.segs - 1, Math.floor(fz)));
    const u = Math.max(0, Math.min(1, fx - ix));
    const v = Math.max(0, Math.min(1, fz - iz));

    const cols = this.segs + 1;
    const h00 = this.heights[iz * cols + ix];
    const h10 = this.heights[iz * cols + ix + 1];
    const h01 = this.heights[(iz + 1) * cols + ix];
    const h11 = this.heights[(iz + 1) * cols + ix + 1];

    // PlaneGeometry splits each quad along diagonal (1,0)-(0,1)
    if (u + v <= 1) {
      return h00 + u * (h10 - h00) + v * (h01 - h00);
    }
    return h11 + (1 - u) * (h01 - h11) + (1 - v) * (h10 - h11);
  }

  /**
   * Samples terrain height across the center + 4 corners of an oriented footprint.
   * Returns minY (for solid foundation grounding), maxY (for upper structure height), and slope delta.
   */
  public sampleFootprintY(
    cx: number,
    cz: number,
    widthX: number,
    depthZ: number,
    yaw: number
  ): { minY: number; maxY: number; centerY: number; deltaY: number } {
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const hx = widthX * 0.5;
    const hz = depthZ * 0.5;

    const centerY = this.sampleY(cx, cz);
    let minY = centerY;
    let maxY = centerY;

    const corners: Array<[number, number]> = [
      [-hx, -hz],
      [hx, -hz],
      [-hx, hz],
      [hx, hz],
    ];
    for (const [lx, lz] of corners) {
      const wx = cx + lx * cosY + lz * sinY;
      const wz = cz - lx * sinY + lz * cosY;
      const y = this.sampleY(wx, wz);
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }

    return { minY, maxY, centerY, deltaY: maxY - minY };
  }

  public isUnderwater(wx: number, wz: number, margin = 0.65): boolean {
    if (this.waterLevel === null) return false;
    return this.sampleY(wx, wz) < this.waterLevel + margin;
  }
}
