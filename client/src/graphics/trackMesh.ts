import * as THREE from 'three';
import type { TrackData, TrackSample } from '../../../shared/track';
import type { ThemePalette } from '../../../shared/themes';
import {
  createCheckeredTexture,
  createCurbTexture,
  createGroundTexture,
  createRoadTexture,
  createRunoffTexture,
} from './shaders';

const KERB_WIDTH = 1.25;

type OffsetFn = (s: TrackSample) => number;

function bankedY(s: TrackSample, lateralOffset: number, yOffset = 0): number {
  return s.y + lateralOffset * Math.sin(s.bank) + yOffset;
}

/**
 * Builds a closed 3D ribbon BufferGeometry along track samples with variable per-sample
 * lateral offsets AND real-world 3D lateral banking!
 */
function buildVariableTrackRibbon(
  track: TrackData,
  leftOffsetFn: OffsetFn,
  rightOffsetFn: OffsetFn,
  yOffset: number,
  uvRepeatPerMeter: number,
  fixedY?: number
): THREE.BufferGeometry {
  const samples = track.samples;
  const count = samples.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= count; i++) {
    const s = samples[i % count];
    const dist = i === count ? track.totalLength : s.s;
    const v = dist * uvRepeatPerMeter;

    const lo = leftOffsetFn(s);
    const ro = rightOffsetFn(s);
    const yL = fixedY !== undefined ? fixedY : bankedY(s, lo, yOffset);
    const yR = fixedY !== undefined ? fixedY : bankedY(s, ro, yOffset);

    const lx = s.x + s.nx * lo;
    const lz = s.z + s.nz * lo;
    const rx = s.x + s.nx * ro;
    const rz = s.z + s.nz * ro;

    positions.push(lx, yL, lz, rx, yR, rz);
    uvs.push(0, v, 1, v);
  }

  for (let i = 0; i < count; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, b, d, a, d, c);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a closed vertical barrier wall following variable per-sample lateral offsets & road banking.
 */
function buildVariableBarrierWall(
  track: TrackData,
  offsetFn: OffsetFn,
  height: number,
  thickness: number
): THREE.BufferGeometry {
  const samples = track.samples;
  const count = samples.length;
  const halfT = thickness / 2;

  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= count; i++) {
    const s = samples[i % count];
    const off = offsetFn(s);
    const oIn = off - halfT;
    const oOut = off + halfT;
    const baseY = bankedY(s, off, -0.04);

    const xIn = s.x + s.nx * oIn;
    const zIn = s.z + s.nz * oIn;
    const xOut = s.x + s.nx * oOut;
    const zOut = s.z + s.nz * oOut;

    positions.push(
      xIn, baseY, zIn,
      xIn, baseY + height, zIn,
      xOut, baseY + height, zOut,
      xOut, baseY, zOut
    );
  }

  for (let i = 0; i < count; i++) {
    const base = i * 4;
    const next = (i + 1) * 4;
    indices.push(base + 1, base + 2, next + 2, base + 1, next + 2, next + 1);
    indices.push(base + 0, base + 1, next + 1, base + 0, next + 1, next + 0);
    indices.push(base + 2, base + 3, next + 3, base + 2, next + 3, next + 2);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds solid retaining walls from elevated roadbed & outer runoff edges down to baseY (-1.5m).
 */
function buildVariableEmbankmentSkirt(
  track: TrackData,
  offsetFn: OffsetFn,
  baseY: number,
  flipSide: boolean
): THREE.BufferGeometry {
  const samples = track.samples;
  const count = samples.length;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= count; i++) {
    const s = samples[i % count];
    const off = offsetFn(s);
    const x = s.x + s.nx * off;
    const z = s.z + s.nz * off;
    const topY = bankedY(s, off, 0.04);
    positions.push(x, topY, z, x, baseY, z);
  }

  for (let i = 0; i < count; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    if (flipSide) {
      indices.push(a, c, d, a, d, b);
    } else {
      indices.push(a, b, d, a, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds an open-ended 3D extruded ribbon along a subset of samples [startIdx..endIdx].
 */
function buildSegmentRibbon(
  track: TrackData,
  startIdx: number,
  endIdx: number,
  offsetAFn: OffsetFn,
  heightA: number,
  offsetBFn: OffsetFn,
  heightB: number,
  doubleSidedWinding = false
): THREE.BufferGeometry {
  const samples = track.samples;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = startIdx; i <= endIdx; i++) {
    const s = samples[i % samples.length];
    const oA = offsetAFn(s);
    const oB = offsetBFn(s);
    const ax = s.x + s.nx * oA;
    const az = s.z + s.nz * oA;
    const bx = s.x + s.nx * oB;
    const bz = s.z + s.nz * oB;
    positions.push(ax, bankedY(s, oA, heightA), az, bx, bankedY(s, oB, heightB), bz);
  }

  const segCount = endIdx - startIdx;
  for (let i = 0; i < segCount; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, b, d, a, d, c);
    if (doubleSidedWinding) {
      indices.push(a, d, b, a, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function isClearOfTrack(track: TrackData, x: number, z: number, extraMargin: number): boolean {
  for (let i = 0; i < track.samples.length; i += 2) {
    const s = track.samples[i];
    const maxEdge = s.halfWidth + KERB_WIDTH + Math.max(s.runoffLeft, s.runoffRight) + extraMargin;
    const dx = x - s.x;
    const dz = z - s.z;
    if (dx * dx + dz * dz < maxEdge * maxEdge) return false;
  }
  return true;
}

export class TrackSceneBuilder {
  public readonly group = new THREE.Group();
  private disposables: Array<{ dispose: () => void }> = [];
  private racingLineMesh: THREE.Mesh | null = null;
  private racingLineColors: Float32Array | null = null;
  private racingLineAttr: THREE.BufferAttribute | null = null;
  private activeTrack: TrackData | null = null;

  public build(track: TrackData, theme: ThemePalette): void {
    this.clear();
    this.activeTrack = track;

    const env = track.environment;
    const b = track.bounds;
    const centerX = (b.minX + b.maxX) * 0.5;
    const centerZ = (b.minZ + b.maxZ) * 0.5;
    const trackSpan = Math.max(b.maxX - b.minX, b.maxZ - b.minZ);

    const leftWallCenter: OffsetFn = (s) => -(s.halfWidth + KERB_WIDTH + s.runoffLeft + 0.35);
    const rightWallCenter: OffsetFn = (s) => +(s.halfWidth + KERB_WIDTH + s.runoffRight + 0.35);

    // 1. Dynamically sized biome ground plane centered on the circuit
    const groundSize = Math.max(2400, trackSpan * 2.8);
    const groundTex = createGroundTexture(env, theme);
    const rep = Math.round(groundSize / 48);
    groundTex.repeat.set(rep, rep);
    this.disposables.push(groundTex);
    const groundGeo = new THREE.PlaneGeometry(groundSize, groundSize);
    groundGeo.rotateX(-Math.PI / 2);
    const groundMat = new THREE.MeshStandardMaterial({
      map: groundTex,
      roughness: theme.isRainy ? 0.65 : 0.94,
      metalness: theme.isRainy ? 0.12 : 0.03,
    });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.position.set(centerX, -0.08, centerZ);
    ground.receiveShadow = true;
    this.group.add(ground);
    this.disposables.push(groundGeo, groundMat);

    // 2. Variable-Width, 3D-Banked Asphalt Racing Surface Ribbon
    const roadTex = createRoadTexture(theme);
    this.disposables.push(roadTex);
    const roadGeo = buildVariableTrackRibbon(
      track,
      (s) => -s.halfWidth,
      (s) => s.halfWidth,
      0.02,
      0.055
    );
    const roadMat = new THREE.MeshStandardMaterial({
      map: roadTex,
      roughness: theme.asphaltRoughness,
      metalness: theme.asphaltMetalness,
    });
    const roadMesh = new THREE.Mesh(roadGeo, roadMat);
    roadMesh.receiveShadow = true;
    this.group.add(roadMesh);
    this.disposables.push(roadGeo, roadMat);

    // 2b. Nürburgring Caracciola-Karussell iconic concrete inner banking slabs!
    if (track.id === 'nurburgring') {
      this.buildKarussellConcreteSlabs(track, theme);
    }

    // High-contrast Minimap Track Ribbon (placed above maxElevation so hills never clip minimap!)
    const miniHalfW = Math.max(track.halfWidth * 1.45, trackSpan * 0.017);
    const miniY = track.maxElevation + 18;
    const miniRoadGeo = buildVariableTrackRibbon(
      track,
      () => -miniHalfW,
      () => miniHalfW,
      0,
      0.01,
      miniY
    );
    const miniRoadMat = new THREE.MeshBasicMaterial({
      color: theme.isRainy ? 0x38bdf8 : theme.isNight ? 0xffd166 : 0xe52521,
      transparent: true,
      opacity: 0.94,
    });
    const miniRoad = new THREE.Mesh(miniRoadGeo, miniRoadMat);
    miniRoad.layers.set(1);
    this.group.add(miniRoad);
    this.disposables.push(miniRoadGeo, miniRoadMat);

    // 3. Real-World Circuit Kerbs (Left & Right, following exact variable width & banking)
    const curbTex = createCurbTexture(env, theme);
    this.disposables.push(curbTex);
    const curbMat = new THREE.MeshStandardMaterial({
      map: curbTex,
      roughness: theme.isRainy ? 0.28 : 0.58,
      metalness: theme.isRainy ? 0.2 : 0.05,
    });
    const leftCurbGeo = buildVariableTrackRibbon(
      track,
      (s) => -(s.halfWidth + KERB_WIDTH),
      (s) => -s.halfWidth,
      0.05,
      0.16
    );
    const rightCurbGeo = buildVariableTrackRibbon(
      track,
      (s) => s.halfWidth,
      (s) => s.halfWidth + KERB_WIDTH,
      0.05,
      0.16
    );
    const leftCurb = new THREE.Mesh(leftCurbGeo, curbMat);
    const rightCurb = new THREE.Mesh(rightCurbGeo, curbMat);
    leftCurb.receiveShadow = true;
    rightCurb.receiveShadow = true;
    this.group.add(leftCurb, rightCurb);
    this.disposables.push(leftCurbGeo, rightCurbGeo, curbMat);

    // 3b. Real-World Outer Runoff Zones (Bahrain striped tarmac, Monza gravel traps, Interlagos tarmac, Eifel grass!)
    const runoffTex = createRunoffTexture(env, theme);
    this.disposables.push(runoffTex);
    const runoffMat = new THREE.MeshStandardMaterial({
      map: runoffTex,
      roughness:
        env.runoffSurface === 'asphalt-runoff'
          ? theme.isRainy
            ? 0.25
            : 0.8
          : theme.isRainy
            ? 0.72
            : 0.95,
      metalness: env.runoffSurface === 'asphalt-runoff' && theme.isRainy ? 0.25 : 0.04,
    });
    const leftRunoffGeo = buildVariableTrackRibbon(
      track,
      (s) => -(s.halfWidth + KERB_WIDTH + s.runoffLeft + 0.2),
      (s) => -(s.halfWidth + KERB_WIDTH),
      0.014,
      0.05
    );
    const rightRunoffGeo = buildVariableTrackRibbon(
      track,
      (s) => s.halfWidth + KERB_WIDTH,
      (s) => s.halfWidth + KERB_WIDTH + s.runoffRight + 0.2,
      0.014,
      0.05
    );
    const leftRunoff = new THREE.Mesh(leftRunoffGeo, runoffMat);
    const rightRunoff = new THREE.Mesh(rightRunoffGeo, runoffMat);
    leftRunoff.receiveShadow = true;
    rightRunoff.receiveShadow = true;
    this.group.add(leftRunoff, rightRunoff);
    this.disposables.push(leftRunoffGeo, rightRunoffGeo, runoffMat);

    // 4. Real-World Outer Safety Barriers (FIA Concrete/Tecpro/Armco at exact outer edge of runoff!)
    const barrierTint = new THREE.Color(env.barrierColor);
    if (theme.isNight) barrierTint.multiplyScalar(theme.isRainy ? 0.62 : 0.74);
    else if (theme.isRainy) barrierTint.multiplyScalar(0.84);

    const barrierMat = new THREE.MeshStandardMaterial({
      color: barrierTint,
      roughness: theme.isRainy ? 0.36 : 0.58,
      metalness: env.biome === 'forest-nurburgring' ? 0.55 : 0.25,
    });
    const leftWallGeo = buildVariableBarrierWall(track, leftWallCenter, 1.32, 0.7);
    const rightWallGeo = buildVariableBarrierWall(track, rightWallCenter, 1.32, 0.7);
    const leftWall = new THREE.Mesh(leftWallGeo, barrierMat);
    const rightWall = new THREE.Mesh(rightWallGeo, barrierMat);
    leftWall.receiveShadow = true;
    rightWall.receiveShadow = true;
    this.group.add(leftWall, rightWall);
    this.disposables.push(leftWallGeo, rightWallGeo, barrierMat);

    // Circuit-authentic top safety rail / Tecpro stripe
    const railColor = new THREE.Color(env.barrierStripeColor);
    if (theme.isNight && env.biome !== 'urban-neon') railColor.multiplyScalar(0.85);
    const railMat = new THREE.MeshBasicMaterial({ color: railColor });
    const leftRailGeo = buildVariableTrackRibbon(
      track,
      (s) => leftWallCenter(s) - 0.16,
      (s) => leftWallCenter(s) + 0.16,
      1.34,
      0.02
    );
    const rightRailGeo = buildVariableTrackRibbon(
      track,
      (s) => rightWallCenter(s) - 0.16,
      (s) => rightWallCenter(s) + 0.16,
      1.34,
      0.02
    );
    this.group.add(new THREE.Mesh(leftRailGeo, railMat), new THREE.Mesh(rightRailGeo, railMat));
    this.disposables.push(leftRailGeo, rightRailGeo, railMat);

    // 4b. Retaining Wall Embankments for 3D elevated circuits
    if (track.hasElevation) {
      this.buildRoadEmbankments(track, theme, leftWallCenter, rightWallCenter);
    }

    // 4c. 3D Enclosed Tunnel / Historic Overpass Structures (Monaco Louis II, Monza Oval, etc.)
    this.buildTunnelStructures(track, theme);

    // 4d. Circuit-Specific Real-World Landmarks!
    if (track.id === 'bahrain') {
      this.buildBahrainLandmarks(track, theme);
    } else if (track.id === 'monaco') {
      this.buildMonacoHarbor(track, theme);
    } else if (track.id === 'interlagos') {
      this.buildInterlagosLake(track, theme);
    }

    // 5. Start / Finish Line & Gantry Arch
    this.buildStartGantry(track, theme);

    // 6. Physics-Calculated Braking Zones & 150/100/50m Distance Boards
    this.buildBrakingZoneMarkers(track);

    // 7. Dynamic Green -> Yellow -> Red Asphalt Racing Line
    this.buildDynamicRacingLine(track);

    // 8. Circuit-Authentic Floodlights, Forest / Desert / City Scenery & Grandstands
    this.buildSceneryProps(track, theme);
  }

  private buildKarussellConcreteSlabs(track: TrackData, theme: ThemePalette): void {
    const samples = track.samples;
    const runs: Array<{ start: number; end: number }> = [];
    let i = 0;
    while (i < samples.length) {
      if (Math.abs(samples[i].bank) > 0.12) {
        const start = i;
        while (i < samples.length && Math.abs(samples[i].bank) > 0.12) i++;
        runs.push({ start, end: Math.min(samples.length - 1, i) });
      } else {
        i++;
      }
    }
    if (runs.length === 0) return;

    const concreteColor = theme.isNight ? 0x626870 : theme.isRainy ? 0x7b828a : 0xaab0b6;
    const slabMat = new THREE.MeshStandardMaterial({
      color: concreteColor,
      roughness: theme.isRainy ? 0.24 : 0.85,
      metalness: theme.isRainy ? 0.22 : 0.05,
    });
    this.disposables.push(slabMat);

    for (const r of runs) {
      // Inner banked concrete groove of Caracciola-Karussell
      const geo = buildSegmentRibbon(
        track,
        r.start,
        r.end,
        (s) => s.halfWidth * 0.12,
        0.036,
        (s) => s.halfWidth - 0.15,
        0.036,
        false
      );
      const mesh = new THREE.Mesh(geo, slabMat);
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.disposables.push(geo);
    }
  }

  private buildRoadEmbankments(
    track: TrackData,
    theme: ThemePalette,
    leftWallCenter: OffsetFn,
    rightWallCenter: OffsetFn
  ): void {
    const biome = track.environment.biome;
    let baseHex = 0x7c7a72;
    if (biome === 'desert-bahrain') baseHex = 0xa88659;
    else if (biome === 'forest-nurburgring' || biome === 'bowl-interlagos' || biome === 'park-monza')
      baseHex = 0x3b5836;
    else if (biome === 'urban-neon') baseHex = 0x2b3242;

    const col = new THREE.Color(baseHex);
    if (theme.isNight) col.multiplyScalar(theme.isRainy ? 0.36 : 0.48);
    else if (theme.isRainy) col.multiplyScalar(0.74);

    const skirtMat = new THREE.MeshStandardMaterial({
      color: col,
      roughness: 0.9,
      metalness: 0.06,
      side: THREE.DoubleSide,
    });
    const leftSkirtGeo = buildVariableEmbankmentSkirt(
      track,
      (s) => leftWallCenter(s) - 0.35,
      -1.5,
      false
    );
    const rightSkirtGeo = buildVariableEmbankmentSkirt(
      track,
      (s) => rightWallCenter(s) + 0.35,
      -1.5,
      true
    );
    const underDeckGeo = buildVariableTrackRibbon(
      track,
      (s) => leftWallCenter(s) - 0.35,
      (s) => rightWallCenter(s) + 0.35,
      -0.4,
      0.02
    );
    const leftSkirt = new THREE.Mesh(leftSkirtGeo, skirtMat);
    const rightSkirt = new THREE.Mesh(rightSkirtGeo, skirtMat);
    const underDeck = new THREE.Mesh(underDeckGeo, skirtMat);
    leftSkirt.receiveShadow = true;
    rightSkirt.receiveShadow = true;
    this.group.add(leftSkirt, rightSkirt, underDeck);
    this.disposables.push(leftSkirtGeo, rightSkirtGeo, underDeckGeo, skirtMat);
  }

  private buildTunnelStructures(track: TrackData, theme: ThemePalette): void {
    const samples = track.samples;
    const count = samples.length;

    const runs: Array<{ start: number; end: number }> = [];
    let i = 0;
    while (i < count) {
      if (samples[i].inTunnel) {
        const start = i;
        while (i < count && samples[i].inTunnel) i++;
        runs.push({ start, end: i - 1 });
      } else {
        i++;
      }
    }
    if (runs.length === 0) return;

    const tunnelH = 7.6;
    const innerLeft: OffsetFn = (s) => -(s.halfWidth + KERB_WIDTH + s.runoffLeft + 0.7);
    const innerRight: OffsetFn = (s) => +(s.halfWidth + KERB_WIDTH + s.runoffRight + 0.7);
    const outerLeft: OffsetFn = (s) => innerLeft(s) - 1.2;
    const outerRight: OffsetFn = (s) => innerRight(s) + 1.2;

    const concreteMat = new THREE.MeshStandardMaterial({
      color: 0x3b414c,
      roughness: 0.84,
      metalness: 0.12,
      side: THREE.DoubleSide,
    });
    const hotelMat = new THREE.MeshStandardMaterial({
      color: theme.isNight ? 0x262c3b : 0xd8cfc0,
      roughness: 0.72,
      metalness: 0.12,
      side: THREE.DoubleSide,
    });
    const wallStripeMat = new THREE.MeshBasicMaterial({
      color: 0xffb347,
      side: THREE.DoubleSide,
    });
    const ceilLightMat = new THREE.MeshBasicMaterial({
      color: 0xfff4d6,
    });
    const portalMat = new THREE.MeshStandardMaterial({
      color: 0x262c38,
      roughness: 0.55,
      metalness: 0.4,
    });
    const portalSignTex = this.createTunnelPortalTexture(track.tunnelLabel, '#131926', '#ffd166');
    const portalSignMat = new THREE.MeshBasicMaterial({ map: portalSignTex, side: THREE.DoubleSide });
    this.disposables.push(
      concreteMat,
      hotelMat,
      wallStripeMat,
      ceilLightMat,
      portalMat,
      portalSignTex,
      portalSignMat
    );

    const pillarGeo = new THREE.BoxGeometry(1.15, tunnelH, 1.35);
    const lightFixtureGeo = new THREE.BoxGeometry(0.95, 0.22, 4.6);
    const portalSignGeo = new THREE.PlaneGeometry(12.2, 1.55);
    this.disposables.push(pillarGeo, lightFixtureGeo, portalSignGeo);

    const openSide = track.tunnelOpenSide;

    for (const run of runs) {
      const s0 = run.start;
      const s1 = Math.min(count - 1, run.end + 1);

      if (openSide === 'left') {
        const leftLowerGeo = buildSegmentRibbon(track, s0, s1, innerLeft, 0, innerLeft, 1.9, true);
        const leftUpperGeo = buildSegmentRibbon(track, s0, s1, innerLeft, tunnelH - 1.5, innerLeft, tunnelH, true);
        this.group.add(new THREE.Mesh(leftLowerGeo, concreteMat), new THREE.Mesh(leftUpperGeo, concreteMat));
        this.disposables.push(leftLowerGeo, leftUpperGeo);
      } else {
        const leftWallGeo = buildSegmentRibbon(track, s0, s1, innerLeft, 0, innerLeft, tunnelH, true);
        this.group.add(new THREE.Mesh(leftWallGeo, concreteMat));
        this.disposables.push(leftWallGeo);
      }
      const leftStripeGeo = buildSegmentRibbon(
        track,
        s0,
        s1,
        (s) => innerLeft(s) + 0.08,
        1.45,
        (s) => innerLeft(s) + 0.08,
        1.72,
        true
      );
      this.group.add(new THREE.Mesh(leftStripeGeo, wallStripeMat));
      this.disposables.push(leftStripeGeo);

      if (openSide === 'right') {
        const rightLowerGeo = buildSegmentRibbon(track, s0, s1, innerRight, 0, innerRight, 1.9, true);
        const rightUpperGeo = buildSegmentRibbon(track, s0, s1, innerRight, tunnelH - 1.5, innerRight, tunnelH, true);
        this.group.add(new THREE.Mesh(rightLowerGeo, concreteMat), new THREE.Mesh(rightUpperGeo, concreteMat));
        this.disposables.push(rightLowerGeo, rightUpperGeo);
      } else {
        const rightWallGeo = buildSegmentRibbon(track, s0, s1, innerRight, 0, innerRight, tunnelH, true);
        this.group.add(new THREE.Mesh(rightWallGeo, concreteMat));
        this.disposables.push(rightWallGeo);
      }
      const rightStripeGeo = buildSegmentRibbon(
        track,
        s0,
        s1,
        (s) => innerRight(s) - 0.08,
        1.45,
        (s) => innerRight(s) - 0.08,
        1.72,
        true
      );
      this.group.add(new THREE.Mesh(rightStripeGeo, wallStripeMat));
      this.disposables.push(rightStripeGeo);

      const ceilingGeo = buildSegmentRibbon(track, s0, s1, outerLeft, tunnelH, outerRight, tunnelH, true);
      const roofTopGeo = buildSegmentRibbon(track, s0, s1, outerLeft, tunnelH + 8.0, outerRight, tunnelH + 8.0, true);
      const outerSideL = buildSegmentRibbon(track, s0, s1, outerLeft, tunnelH, outerLeft, tunnelH + 8.0, true);
      const outerSideR = buildSegmentRibbon(track, s0, s1, outerRight, tunnelH, outerRight, tunnelH + 8.0, true);
      this.group.add(
        new THREE.Mesh(ceilingGeo, concreteMat),
        new THREE.Mesh(roofTopGeo, hotelMat),
        new THREE.Mesh(outerSideL, hotelMat),
        new THREE.Mesh(outerSideR, hotelMat)
      );
      this.disposables.push(ceilingGeo, roofTopGeo, outerSideL, outerSideR);

      const lightStride = Math.max(8, Math.ceil((s1 - s0 + 1) / 5));
      for (let idx = s0; idx <= s1; idx += 2) {
        const s = samples[idx % count];
        const yaw = Math.atan2(s.tx, s.tz);

        if (openSide === 'right' || openSide === 'none') {
          const rOff = innerRight(s) + 0.45;
          const pillarR = new THREE.Mesh(pillarGeo, concreteMat);
          pillarR.position.set(s.x + s.nx * rOff, bankedY(s, rOff, tunnelH * 0.5), s.z + s.nz * rOff);
          pillarR.rotation.y = yaw;
          this.group.add(pillarR);
        }
        if (openSide === 'left' || openSide === 'none') {
          const lOff = innerLeft(s) - 0.45;
          const pillarL = new THREE.Mesh(pillarGeo, concreteMat);
          pillarL.position.set(s.x + s.nx * lOff, bankedY(s, lOff, tunnelH * 0.5), s.z + s.nz * lOff);
          pillarL.rotation.y = yaw;
          this.group.add(pillarL);
        }

        const lightBar = new THREE.Mesh(lightFixtureGeo, ceilLightMat);
        lightBar.position.set(s.x, s.y + tunnelH - 0.14, s.z);
        lightBar.rotation.order = 'YXZ';
        lightBar.rotation.y = yaw;
        lightBar.rotation.x = -Math.asin(Math.max(-0.3, Math.min(0.3, s.slope)));
        this.group.add(lightBar);

        if ((idx - s0) % lightStride === 2) {
          const pl = new THREE.PointLight(0xffdfb0, 26, 40, 1.5);
          pl.position.set(s.x, s.y + tunnelH - 1.0, s.z);
          this.group.add(pl);
        }
      }

      for (const endSampleIdx of [s0, s1]) {
        const s = samples[endSampleIdx % count];
        const yaw = Math.atan2(s.tx, s.tz);
        const spanW = outerRight(s) - outerLeft(s) + 1.2;
        const portalBeamGeo = new THREE.BoxGeometry(spanW, 1.9, 1.8);
        this.disposables.push(portalBeamGeo);

        const portal = new THREE.Group();
        portal.position.set(s.x, s.y, s.z);
        portal.rotation.y = yaw;

        const beam = new THREE.Mesh(portalBeamGeo, portalMat);
        beam.position.set(0, tunnelH + 0.85, 0);
        portal.add(beam);

        const sign = new THREE.Mesh(portalSignGeo, portalSignMat);
        sign.position.set(0, tunnelH + 0.85, endSampleIdx === s0 ? -0.95 : 0.95);
        if (endSampleIdx === s0) sign.rotation.y = Math.PI;
        portal.add(sign);

        this.group.add(portal);
      }
    }
  }

  /**
   * Authentic Bahrain International Circuit (Sakhir) landmarks:
   * - Iconic Sakhir VIP Tower (tall white sculpted spire with illuminated night glass rings)
   * - Main Grandstand with white desert-sail tensile canopy roofs along the pit straight
   * - Modern F1 Pit Lane & Team Garages on the inside of the Start/Finish straight
   * - Sakhir Desert Stadium Floodlight illumination on the pit straight at night!
   */
  private buildBahrainLandmarks(track: TrackData, theme: ThemePalette): void {
    const start = track.samples[0];
    const dim = theme.isNight ? 0.78 : theme.isRainy ? 0.86 : 1.0;

    const whiteArchMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0xf1f4f8).multiplyScalar(dim),
      roughness: 0.42,
      metalness: 0.18,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: theme.isNight ? 0x1d3557 : 0x457b9d,
      emissive: theme.isNight ? 0x1e4e79 : 0x000000,
      emissiveIntensity: theme.isNight ? 0.75 : 0,
      roughness: 0.18,
      metalness: 0.72,
    });
    const redAccentMat = new THREE.MeshStandardMaterial({
      color: 0xd91f26,
      emissive: theme.isNight ? 0x801216 : 0x000000,
      emissiveIntensity: theme.isNight ? 0.65 : 0,
      roughness: 0.45,
    });
    const canopyMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0xfafcff).multiplyScalar(dim),
      roughness: 0.52,
      side: THREE.DoubleSide,
    });
    this.disposables.push(whiteArchMat, glassMat, redAccentMat, canopyMat);

    // 1. Iconic Sakhir VIP Tower (located on the east/right paddock side of the main straight)
    const towerX = 56;
    const towerZ = start.z - 190;
    if (isClearOfTrack(track, towerX, towerZ, 12)) {
      const tower = new THREE.Group();
      tower.position.set(towerX, start.y - 0.5, towerZ);

      const baseGeo = new THREE.CylinderGeometry(11, 14, 14, 12);
      const midGeo = new THREE.CylinderGeometry(8.5, 11, 22, 12);
      const upperGeo = new THREE.CylinderGeometry(6.8, 9.2, 20, 12);
      const crownGeo = new THREE.ConeGeometry(8.5, 16, 12);
      const ringGeo = new THREE.TorusGeometry(9.6, 0.55, 8, 24);
      ringGeo.rotateX(Math.PI / 2);
      this.disposables.push(baseGeo, midGeo, upperGeo, crownGeo, ringGeo);

      const base = new THREE.Mesh(baseGeo, whiteArchMat);
      base.position.y = 7;
      const mid = new THREE.Mesh(midGeo, glassMat);
      mid.position.set(1.2, 24, 0);
      mid.rotation.z = -0.05;
      const upper = new THREE.Mesh(upperGeo, whiteArchMat);
      upper.position.set(2.4, 44, 0);
      upper.rotation.z = -0.04;
      const crown = new THREE.Mesh(crownGeo, glassMat);
      crown.position.set(3.2, 61, 0);
      const ring1 = new THREE.Mesh(ringGeo, redAccentMat);
      ring1.position.set(1.2, 34, 0);
      const ring2 = new THREE.Mesh(ringGeo, redAccentMat);
      ring2.scale.setScalar(0.84);
      ring2.position.set(2.4, 53, 0);

      tower.add(base, mid, upper, crown, ring1, ring2);
      this.group.add(tower);
    }

    // 2. Bahrain Main Grandstand with Iconic White Desert-Sail Tensile Canopies (west/left of Pit Straight!)
    const standGeo = new THREE.BoxGeometry(16, 11, 220);
    const tierGeo = new THREE.BoxGeometry(8, 5, 218);
    const tentGeo = new THREE.ConeGeometry(16, 8.5, 4);
    this.disposables.push(standGeo, tierGeo, tentGeo);

    const grandX = -32;
    const grandZ = start.z - 120;
    if (isClearOfTrack(track, grandX, grandZ, 6)) {
      const stand = new THREE.Group();
      stand.position.set(grandX, start.y, grandZ);
      const body = new THREE.Mesh(standGeo, whiteArchMat);
      body.position.set(-4, 5.5, 0);
      const seats = new THREE.Mesh(tierGeo, redAccentMat);
      seats.position.set(3, 3.2, 0);
      stand.add(body, seats);

      // 8 peaked white tensile sail canopies along the roof
      for (let k = -3.5; k <= 3.5; k += 1) {
        const sail = new THREE.Mesh(tentGeo, canopyMat);
        sail.position.set(-1, 14.5, k * 28);
        sail.rotation.y = Math.PI / 4;
        stand.add(sail);
      }
      this.group.add(stand);
    }

    // 3. F1 Pit Garage Complex (east/right of Start/Finish straight)
    const pitGeo = new THREE.BoxGeometry(14, 7.5, 190);
    const pitGlassGeo = new THREE.BoxGeometry(14.3, 2.4, 186);
    this.disposables.push(pitGeo, pitGlassGeo);
    const pitX = 28;
    const pitZ = start.z - 110;
    if (isClearOfTrack(track, pitX, pitZ, 4)) {
      const pit = new THREE.Group();
      pit.position.set(pitX, start.y, pitZ);
      const pitBox = new THREE.Mesh(pitGeo, whiteArchMat);
      pitBox.position.y = 3.75;
      const pitWin = new THREE.Mesh(pitGlassGeo, glassMat);
      pitWin.position.y = 5.4;
      pit.add(pitBox, pitWin);
      this.group.add(pit);
    }

    // 4. Warm Stadium Floodlight Pools on Start/Finish & Turn 1 during Night / Night-Rain!
    if (theme.isNight) {
      const floodZPositions = [start.z + 60, start.z - 60, start.z - 220, start.z - 450];
      for (const fz of floodZPositions) {
        const pl = new THREE.PointLight(0xfff2dc, theme.isRainy ? 55 : 70, 120, 1.35);
        pl.position.set(0, start.y + 22, fz);
        this.group.add(pl);
      }
    }
  }

  private buildMonacoHarbor(track: TrackData, theme: ThemePalette): void {
    const b = track.bounds;
    const cx = (b.minX + b.maxX) * 0.5;
    const cz = (b.minZ + b.maxZ) * 0.5;

    const waterColor = theme.isNight
      ? theme.isRainy
        ? 0x071321
        : 0x0a1c33
      : theme.isRainy
        ? 0x2a4e64
        : 0x0d72a6;
    const waterGeo = new THREE.PlaneGeometry(1800, 1400);
    waterGeo.rotateX(-Math.PI / 2);
    const waterMat = new THREE.MeshStandardMaterial({
      color: waterColor,
      roughness: theme.isRainy ? 0.25 : 0.14,
      metalness: 0.62,
    });
    const water = new THREE.Mesh(waterGeo, waterMat);
    water.position.set(cx + 220, 0.2, cz + 460);
    water.receiveShadow = true;
    this.group.add(water);
    this.disposables.push(waterGeo, waterMat);

    const hullMat = new THREE.MeshStandardMaterial({ color: 0xf4f7fb, roughness: 0.3, metalness: 0.25 });
    const deckMat = new THREE.MeshStandardMaterial({ color: 0x1c2838, roughness: 0.35, metalness: 0.55 });
    const hullGeo = new THREE.BoxGeometry(5.5, 2.2, 22);
    const cabinGeo = new THREE.BoxGeometry(4.2, 2.4, 11);
    this.disposables.push(hullMat, deckMat, hullGeo, cabinGeo);

    const yachtSpots: Array<[number, number, number]> = [
      [140, 480, 0.35],
      [215, 455, 0.25],
      [285, 485, 0.55],
      [355, 445, 0.45],
      [85, 535, 0.15],
      [430, 485, 0.65],
      [560, 410, 0.8],
      [675, 290, 1.05],
    ];
    for (const [yx, yz, yYaw] of yachtSpots) {
      if (!isClearOfTrack(track, yx, yz, 16)) continue;
      const yacht = new THREE.Group();
      yacht.position.set(yx, 0.9, yz);
      yacht.rotation.y = yYaw;
      const hull = new THREE.Mesh(hullGeo, hullMat);
      const cabin = new THREE.Mesh(cabinGeo, deckMat);
      cabin.position.set(0, 2.0, -1.5);
      yacht.add(hull, cabin);
      this.group.add(yacht);
    }
  }

  private buildInterlagosLake(track: TrackData, theme: ThemePalette): void {
    const waterColor = theme.isNight
      ? 0x091a2e
      : theme.isRainy
        ? 0x2c4b5c
        : 0x0f6d9a;
    const waterGeo = new THREE.PlaneGeometry(1150, 1500);
    waterGeo.rotateX(-Math.PI / 2);
    const waterMat = new THREE.MeshStandardMaterial({
      color: waterColor,
      roughness: 0.2,
      metalness: 0.55,
    });
    const water = new THREE.Mesh(waterGeo, waterMat);
    water.position.set(-1285, 0.2, 110);
    water.receiveShadow = true;
    this.group.add(water);
    this.disposables.push(waterGeo, waterMat);

    const hullMat = new THREE.MeshStandardMaterial({ color: 0xf4f7fb, roughness: 0.35, metalness: 0.2 });
    const deckMat = new THREE.MeshStandardMaterial({ color: 0x243447, roughness: 0.4, metalness: 0.45 });
    const hullGeo = new THREE.BoxGeometry(4.2, 1.6, 15);
    const cabinGeo = new THREE.BoxGeometry(3.2, 1.8, 7.5);
    this.disposables.push(hullMat, deckMat, hullGeo, cabinGeo);

    const boatSpots: Array<[number, number, number]> = [
      [-835, -90, 0.2],
      [-860, 45, -0.15],
      [-815, 195, 0.35],
      [-790, 325, 0.5],
      [-920, 130, 0.1],
    ];
    for (const [bx, bz, bYaw] of boatSpots) {
      if (!isClearOfTrack(track, bx, bz, 16)) continue;
      const boat = new THREE.Group();
      boat.position.set(bx, 0.75, bz);
      boat.rotation.y = bYaw;
      const hull = new THREE.Mesh(hullGeo, hullMat);
      const cabin = new THREE.Mesh(cabinGeo, deckMat);
      cabin.position.set(0, 1.5, -1.0);
      boat.add(hull, cabin);
      this.group.add(boat);
    }
  }

  private createRacingLineTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, 128, 256);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.fillRect(46, 0, 36, 256);

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(64, 20);
    ctx.lineTo(116, 118);
    ctx.lineTo(90, 118);
    ctx.lineTo(64, 68);
    ctx.lineTo(38, 118);
    ctx.lineTo(12, 118);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(64, 148);
    ctx.lineTo(116, 246);
    ctx.lineTo(90, 246);
    ctx.lineTo(64, 196);
    ctx.lineTo(38, 246);
    ctx.lineTo(12, 246);
    ctx.closePath();
    ctx.fill();

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 4;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private buildDynamicRacingLine(track: TrackData): void {
    const geo = buildVariableTrackRibbon(
      track,
      () => -1.05,
      () => 1.05,
      0.056,
      0.14
    );
    const vertCount = (track.samples.length + 1) * 2;
    const colors = new Float32Array(vertCount * 3);
    for (let i = 0; i < vertCount; i++) {
      colors[i * 3] = 0.0;
      colors[i * 3 + 1] = 0.92;
      colors[i * 3 + 2] = 0.45;
    }
    const colorAttr = new THREE.BufferAttribute(colors, 3);
    colorAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('color', colorAttr);

    const tex = this.createRacingLineTexture();
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      vertexColors: true,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 2;
    this.group.add(mesh);

    this.racingLineMesh = mesh;
    this.racingLineColors = colors;
    this.racingLineAttr = colorAttr;
    this.disposables.push(geo, tex, mat);
  }

  public updateRacingLine(carSpeedMs: number, visible: boolean): void {
    if (!this.racingLineMesh || !this.racingLineColors || !this.racingLineAttr || !this.activeTrack) {
      return;
    }
    this.racingLineMesh.visible = visible;
    if (!visible) return;

    const brakeSpeeds = this.activeTrack.brakeSpeeds;
    const count = brakeSpeeds.length;
    const colors = this.racingLineColors;
    const vNow = Math.max(12, Math.abs(carSpeedMs));

    for (let i = 0; i <= count; i++) {
      const vLimit = brakeSpeeds[i % count];
      const excess = vNow - vLimit;

      let r: number;
      let g: number;
      let b: number;

      if (excess <= -7) {
        r = 0.04;
        g = 0.92;
        b = 0.42;
      } else if (excess < 0) {
        const t = (excess + 7) / 7;
        r = 0.04 + 0.96 * t;
        g = 0.92 - 0.04 * t;
        b = 0.42 * (1 - t);
      } else if (excess < 8) {
        const t = excess / 8;
        r = 1.0;
        g = 0.88 * (1 - t) + 0.08 * t;
        b = 0.14 * t;
      } else {
        r = 1.0;
        g = 0.07;
        b = 0.16;
      }

      const base = i * 6;
      colors[base] = r;
      colors[base + 1] = g;
      colors[base + 2] = b;
      colors[base + 3] = r;
      colors[base + 4] = g;
      colors[base + 5] = b;
    }

    this.racingLineAttr.needsUpdate = true;
  }

  private createTunnelPortalTexture(label: string, accentBg: string, textColor: string): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = accentBg;
    ctx.fillRect(0, 0, 512, 128);
    ctx.strokeStyle = textColor;
    ctx.lineWidth = 6;
    ctx.strokeRect(6, 6, 500, 116);

    ctx.fillStyle = textColor;
    ctx.font = '900 54px Consolas, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 256, 66, 464);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createBoardTexture(label: string, accentBg: string, textColor: string): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = accentBg;
    ctx.fillRect(0, 0, 256, 128);
    ctx.strokeStyle = '#111520';
    ctx.lineWidth = 10;
    ctx.strokeRect(5, 5, 246, 118);

    ctx.fillStyle = textColor;
    ctx.font = '900 68px Consolas, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 128, 68);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private buildBrakingZoneMarkers(track: TrackData): void {
    const samples = track.samples;

    const stripMat = new THREE.MeshBasicMaterial({
      color: 0xff2244,
      transparent: true,
      opacity: 0.72,
    });
    const postGeo = new THREE.CylinderGeometry(0.12, 0.14, 3.2, 6);
    const postMat = new THREE.MeshStandardMaterial({ color: 0x202634, roughness: 0.5 });
    const boardGeo = new THREE.PlaneGeometry(2.8, 1.45);
    const tex50 = this.createBoardTexture('50', '#ffffff', '#111111');
    const tex100 = this.createBoardTexture('100', '#ffffff', '#111111');
    const tex150 = this.createBoardTexture('150', '#ffffff', '#111111');
    const mat50 = new THREE.MeshBasicMaterial({ map: tex50, side: THREE.DoubleSide });
    const mat100 = new THREE.MeshBasicMaterial({ map: tex100, side: THREE.DoubleSide });
    const mat150 = new THREE.MeshBasicMaterial({ map: tex150, side: THREE.DoubleSide });

    this.disposables.push(
      stripMat,
      postGeo,
      postMat,
      boardGeo,
      tex50,
      tex100,
      tex150,
      mat50,
      mat100,
      mat150
    );

    const placeBoard = (sampleIdx: number | null, sideSign: number, mat: THREE.Material) => {
      if (sampleIdx === null) return;
      const s = samples[sampleIdx];
      if (s.inTunnel) return;
      const runoff = sideSign < 0 ? s.runoffLeft : s.runoffRight;
      const lat = sideSign * (s.halfWidth + KERB_WIDTH + Math.min(runoff, 4.5) + 0.85);
      const bx = s.x + s.nx * lat;
      const bz = s.z + s.nz * lat;
      const by = bankedY(s, lat, 0);
      const faceYaw = Math.atan2(-s.tx, -s.tz);

      const post = new THREE.Mesh(postGeo, postMat);
      post.position.set(bx, by + 1.6, bz);
      this.group.add(post);

      const board = new THREE.Mesh(boardGeo, mat);
      board.position.set(bx, by + 3.05, bz);
      board.rotation.y = faceYaw;
      this.group.add(board);
    };

    for (const zone of track.brakingZones) {
      const sStart = samples[zone.brakeStartIndex];
      const stripGeo = new THREE.PlaneGeometry(sStart.halfWidth * 2, 1.35);
      stripGeo.rotateX(-Math.PI / 2);
      this.disposables.push(stripGeo);

      const roadYaw = Math.atan2(sStart.tx, sStart.tz);
      const strip = new THREE.Mesh(stripGeo, stripMat);
      strip.position.set(sStart.x, sStart.y + 0.06, sStart.z);
      strip.rotation.order = 'YXZ';
      strip.rotation.y = roadYaw;
      strip.rotation.x = -Math.asin(Math.max(-0.3, Math.min(0.3, sStart.slope)));
      strip.rotation.z = -sStart.bank;
      this.group.add(strip);

      const outsideSide = -zone.turnDirection;
      placeBoard(zone.board150Index, outsideSide, mat150);
      placeBoard(zone.board100Index, outsideSide, mat100);
      placeBoard(zone.board50Index, outsideSide, mat50);
    }
  }

  private buildStartGantry(track: TrackData, theme: ThemePalette): void {
    const start = track.samples[0];
    const yaw = Math.atan2(start.tx, start.tz);
    const hw = start.halfWidth;
    const leftSpan = hw + KERB_WIDTH + Math.min(start.runoffLeft, 4.5) + 1.1;
    const rightSpan = hw + KERB_WIDTH + Math.min(start.runoffRight, 4.5) + 1.1;
    const totalSpan = leftSpan + rightSpan;
    const centerShift = (rightSpan - leftSpan) * 0.5;

    const gantry = new THREE.Group();
    gantry.position.set(start.x, start.y, start.z);
    gantry.rotation.y = yaw;

    // Checkered Start/Finish line strip flush with asphalt
    const checkTex = createCheckeredTexture();
    checkTex.repeat.set(4, 1);
    this.disposables.push(checkTex);

    const lineGeo = new THREE.PlaneGeometry(hw * 2, 3.0);
    lineGeo.rotateX(-Math.PI / 2);
    const lineMat = new THREE.MeshBasicMaterial({ map: checkTex });
    const line = new THREE.Mesh(lineGeo, lineMat);
    line.position.y = 0.048;
    line.rotation.z = -start.bank;
    gantry.add(line);
    this.disposables.push(lineGeo, lineMat);

    // Painted F1 starting grid boxes behind the start line
    const gridMat = new THREE.MeshBasicMaterial({ color: 0xf4f7fa });
    const boxEdgeGeo = new THREE.PlaneGeometry(3.2, 0.22);
    boxEdgeGeo.rotateX(-Math.PI / 2);
    this.disposables.push(gridMat, boxEdgeGeo);
    for (let slot = 0; slot < Math.min(8, track.startingGrid.length); slot++) {
      const g = track.startingGrid[slot];
      const box = new THREE.Mesh(boxEdgeGeo, gridMat);
      box.position.set(g.x + Math.sin(g.yaw) * 2.8, g.y + 0.042, g.z + Math.cos(g.yaw) * 2.8);
      box.rotation.y = g.yaw;
      this.group.add(box);
    }

    const pillarMat = new THREE.MeshStandardMaterial({
      color: 0x1e2230,
      metalness: 0.65,
      roughness: 0.35,
    });
    const pillarGeo = new THREE.BoxGeometry(1.1, 10.5, 1.4);
    const pLeft = new THREE.Mesh(pillarGeo, pillarMat);
    pLeft.position.set(-leftSpan, 5.25, 0);
    pLeft.castShadow = true;
    const pRight = new THREE.Mesh(pillarGeo, pillarMat);
    pRight.position.set(rightSpan, 5.25, 0);
    pRight.castShadow = true;
    gantry.add(pLeft, pRight);

    const beamGeo = new THREE.BoxGeometry(totalSpan + 1.4, 2.2, 1.6);
    const beam = new THREE.Mesh(beamGeo, pillarMat);
    beam.position.set(centerShift, 10.2, 0);
    beam.castShadow = true;
    gantry.add(beam);

    const bannerGeo = new THREE.PlaneGeometry(hw * 1.6, 1.5);
    const bannerMat = new THREE.MeshBasicMaterial({ map: checkTex, side: THREE.DoubleSide });
    const bannerF = new THREE.Mesh(bannerGeo, bannerMat);
    bannerF.position.set(0, 10.2, -0.84);
    const bannerB = new THREE.Mesh(bannerGeo, bannerMat);
    bannerB.position.set(0, 10.2, 0.84);
    gantry.add(bannerF, bannerB);

    // F1 5-red-light gantry strip!
    const lightBarColor = theme.isNight ? 0xffd166 : track.environment.barrierStripeColor;
    const neonBarGeo = new THREE.BoxGeometry(totalSpan, 0.28, 0.35);
    const neonBarMat = new THREE.MeshBasicMaterial({ color: lightBarColor });
    const neonBar = new THREE.Mesh(neonBarGeo, neonBarMat);
    neonBar.position.set(centerShift, 9.0, 0);
    gantry.add(neonBar);

    this.group.add(gantry);
    this.disposables.push(pillarMat, pillarGeo, beamGeo, bannerGeo, bannerMat, neonBarGeo, neonBarMat);
  }

  private buildSceneryProps(track: TrackData, theme: ThemePalette): void {
    const samples = track.samples;
    const env = track.environment;
    const biome = env.biome;
    const dummy = new THREE.Object3D();

    // 1. Trackside Floodlight Towers (Bahrain iconic tall stadium floodlights, or circuit streetlamps)
    const isBahrain = biome === 'desert-bahrain';
    const lightsLit = theme.streetLightsOn || (theme.isNight && env.hasFloodlights);
    const poleH = isBahrain ? 15.5 : 8.5;
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x262c3a, metalness: 0.6, roughness: 0.4 });
    const lampMat = new THREE.MeshBasicMaterial({
      color: lightsLit ? (isBahrain ? 0xfff4de : 0xeef6ff) : 0x9aa4b2,
    });
    this.disposables.push(poleMat, lampMat);

    const lampStride = Math.max(7, Math.floor(samples.length / (isBahrain ? 76 : 54)));
    const lampIndices: number[] = [];
    for (let i = 0; i < samples.length; i += lampStride) {
      if (!samples[i].inTunnel) lampIndices.push(i);
    }

    const poleGeo = new THREE.CylinderGeometry(isBahrain ? 0.22 : 0.14, isBahrain ? 0.34 : 0.2, poleH, 6);
    const headGeo = isBahrain
      ? new THREE.BoxGeometry(3.6, 1.15, 0.8)
      : new THREE.BoxGeometry(1.6, 0.24, 0.45);
    const poleInst = new THREE.InstancedMesh(poleGeo, poleMat, Math.max(1, lampIndices.length));
    const headInst = new THREE.InstancedMesh(headGeo, lampMat, Math.max(1, lampIndices.length));
    this.disposables.push(poleGeo, headGeo);

    lampIndices.forEach((sampleIdx, idx) => {
      const s = samples[sampleIdx];
      const side = idx % 2 === 0 ? 1 : -1;
      const runoff = side < 0 ? s.runoffLeft : s.runoffRight;
      const lat = side * (s.halfWidth + KERB_WIDTH + runoff + 2.2);
      const px = s.x + s.nx * lat;
      const pz = s.z + s.nz * lat;
      const by = bankedY(s, lat, 0);
      const yaw = Math.atan2(s.tx, s.tz);

      dummy.position.set(px, by + poleH * 0.5, pz);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poleInst.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(px - s.nx * side * (isBahrain ? 1.1 : 0.7), by + poleH - 0.1, pz - s.nz * side * (isBahrain ? 1.1 : 0.7));
      dummy.rotation.set(0, yaw, side * (isBahrain ? 0.25 : 0));
      dummy.updateMatrix();
      headInst.setMatrixAt(idx, dummy.matrix);
    });
    poleInst.count = lampIndices.length;
    headInst.count = lampIndices.length;
    poleInst.instanceMatrix.needsUpdate = true;
    headInst.instanceMatrix.needsUpdate = true;
    this.group.add(poleInst, headInst);

    // 2. Deterministic Circuit-Specific Exterior Scenery (outside real-world runoff & barriers!)
    let seed = 1337;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    const placements: Array<{
      px: number;
      py: number;
      pz: number;
      yaw: number;
      r1: number;
      r2: number;
      r3: number;
      r4: number;
    }> = [];

    const densityDiv = biome === 'forest-nurburgring' || biome === 'park-monza' ? 140 : 96;
    const sceneryStride = Math.max(3, Math.floor(samples.length / densityDiv));
    for (let i = 0; i < samples.length; i += sceneryStride) {
      const s = samples[i];
      if (s.inTunnel) continue;
      for (const side of [-1, 1]) {
        const runoff = side < 0 ? s.runoffLeft : s.runoffRight;
        const baseOut = s.halfWidth + KERB_WIDTH + runoff + 6.5;
        const dist = baseOut + rand() * (biome === 'desert-bahrain' ? 55 : 38);
        const px = s.x + s.nx * side * dist + (rand() - 0.5) * 9;
        const pz = s.z + s.nz * side * dist + (rand() - 0.5) * 9;
        const r1 = rand();
        const r2 = rand();
        const r3 = rand();
        const r4 = rand();
        if (track.id === 'monaco' && pz > 350 && px > 40) continue;
        if (track.id === 'interlagos' && px < -750) continue;
        if (track.id === 'bahrain' && Math.abs(px) < 75 && pz > -250 && pz < 520) continue;
        if (!isClearOfTrack(track, px, pz, 5.5)) continue;
        placements.push({
          px,
          py: Math.max(0, s.y - 0.6),
          pz,
          yaw: Math.atan2(s.tx, s.tz),
          r1,
          r2,
          r3,
          r4,
        });
      }
    }

    if (placements.length === 0) return;

    const dim = theme.isNight ? (theme.isRainy ? 0.38 : 0.5) : theme.isRainy ? 0.76 : 1.0;

    if (biome === 'desert-bahrain') {
      // Sakhir desert: sand-dune rocky outcrops, oasis date palms, and white modern Bahrain grandstands!
      const duneGeo = new THREE.ConeGeometry(1, 1, 7);
      const duneMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(0xc99f6b).multiplyScalar(dim),
        roughness: 0.96,
      });
      const trunkGeo = new THREE.CylinderGeometry(0.22, 0.38, 1, 6);
      const trunkMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(0x7c5737).multiplyScalar(dim),
        roughness: 0.9,
      });
      const palmGeo = new THREE.ConeGeometry(3.2, 2.0, 6);
      const palmMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(0x367d39).multiplyScalar(dim),
        roughness: 0.78,
      });
      const standGeo = new THREE.BoxGeometry(16, 7.5, 7);
      const standMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(0xeaeef4).multiplyScalar(dim),
        roughness: 0.6,
      });

      const duneInst = new THREE.InstancedMesh(duneGeo, duneMat, placements.length);
      const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, placements.length);
      const palmInst = new THREE.InstancedMesh(palmGeo, palmMat, placements.length);
      const standInst = new THREE.InstancedMesh(standGeo, standMat, placements.length);
      let dCount = 0;
      let pCount = 0;
      let sCount = 0;

      for (const p of placements) {
        if (p.r1 < 0.56) {
          // Low sculpted desert sand dune / limestone mound
          const rx = 11 + p.r2 * 18;
          const ry = 2.5 + p.r3 * 6.5;
          dummy.position.set(p.px, p.py + ry * 0.35, p.pz);
          dummy.rotation.set(0, p.r4 * Math.PI, 0);
          dummy.scale.set(rx, ry, rx * (0.7 + p.r4 * 0.5));
          dummy.updateMatrix();
          duneInst.setMatrixAt(dCount++, dummy.matrix);
        } else if (p.r1 < 0.86) {
          // Sakhir oasis palm tree
          const h = 8 + p.r2 * 5.5;
          dummy.position.set(p.px, p.py + h * 0.5, p.pz);
          dummy.rotation.set(0, 0, (p.r3 - 0.5) * 0.18);
          dummy.scale.set(1, h, 1);
          dummy.updateMatrix();
          trunkInst.setMatrixAt(pCount, dummy.matrix);

          dummy.position.set(p.px, p.py + h + 0.3, p.pz);
          dummy.rotation.set(0, p.r4 * Math.PI, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          palmInst.setMatrixAt(pCount, dummy.matrix);
          pCount++;
        } else {
          // Desert trackside spectator grandstand
          dummy.position.set(p.px, p.py + 3.75, p.pz);
          dummy.rotation.set(0, p.yaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          standInst.setMatrixAt(sCount++, dummy.matrix);
        }
      }

      duneInst.count = dCount;
      trunkInst.count = pCount;
      palmInst.count = pCount;
      standInst.count = sCount;
      duneInst.instanceMatrix.needsUpdate = true;
      trunkInst.instanceMatrix.needsUpdate = true;
      palmInst.instanceMatrix.needsUpdate = true;
      standInst.instanceMatrix.needsUpdate = true;
      this.group.add(duneInst, trunkInst, palmInst, standInst);
      this.disposables.push(duneGeo, duneMat, trunkGeo, trunkMat, palmGeo, palmMat, standGeo, standMat);
    } else if (biome === 'street-monaco') {
      // Monte Carlo Riviera terraced Mediterranean buildings + waterfront palms!
      const unitBox = new THREE.BoxGeometry(1, 1, 1);
      const bldgMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(0xdccbb8).multiplyScalar(dim),
        roughness: 0.72,
      });
      const roofMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(0xb85c42).multiplyScalar(dim),
        roughness: 0.78,
      });
      const winLitMat = new THREE.MeshBasicMaterial({
        color: theme.isNight ? 0xffe4a8 : 0x5c7c99,
      });
      const bInst = new THREE.InstancedMesh(unitBox, bldgMat, placements.length);
      const rInst = new THREE.InstancedMesh(unitBox, roofMat, placements.length);
      const wInst = new THREE.InstancedMesh(unitBox, winLitMat, placements.length);

      placements.forEach((p, idx) => {
        const w = 10 + p.r1 * 12;
        const d = 10 + p.r2 * 10;
        const h = 14 + p.r3 * 28;
        dummy.position.set(p.px, p.py + h * 0.5, p.pz);
        dummy.rotation.set(0, p.yaw, 0);
        dummy.scale.set(w, h, d);
        dummy.updateMatrix();
        bInst.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(p.px, p.py + h + 0.45, p.pz);
        dummy.scale.set(w + 0.4, 0.9, d + 0.4);
        dummy.updateMatrix();
        rInst.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(p.px, p.py + h * 0.65, p.pz);
        dummy.scale.set(w + 0.25, 1.4, d + 0.25);
        dummy.updateMatrix();
        wInst.setMatrixAt(idx, dummy.matrix);
      });
      bInst.instanceMatrix.needsUpdate = true;
      rInst.instanceMatrix.needsUpdate = true;
      wInst.instanceMatrix.needsUpdate = true;
      this.group.add(bInst, rInst, wInst);
      this.disposables.push(unitBox, bldgMat, roofMat, winLitMat);
    } else if (biome === 'urban-neon') {
      // Urban viaduct skyline buildings
      const unitBox = new THREE.BoxGeometry(1, 1, 1);
      const bMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(0x283244).multiplyScalar(dim),
        roughness: 0.55,
        metalness: 0.35,
      });
      const winMat = new THREE.MeshBasicMaterial({
        color: theme.isNight ? 0xffd166 : 0x7da2c2,
      });
      const bInst = new THREE.InstancedMesh(unitBox, bMat, placements.length);
      const wInst = new THREE.InstancedMesh(unitBox, winMat, placements.length);
      placements.forEach((p, idx) => {
        const w = 8 + p.r1 * 12;
        const d = 8 + p.r2 * 12;
        const h = 16 + p.r3 * 40;
        dummy.position.set(p.px, p.py + h * 0.5, p.pz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(w, h, d);
        dummy.updateMatrix();
        bInst.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(p.px, p.py + h - 0.5, p.pz);
        dummy.scale.set(w + 0.35, 0.6, d + 0.35);
        dummy.updateMatrix();
        wInst.setMatrixAt(idx, dummy.matrix);
      });
      bInst.instanceMatrix.needsUpdate = true;
      wInst.instanceMatrix.needsUpdate = true;
      this.group.add(bInst, wInst);
      this.disposables.push(unitBox, bMat, winMat);
    } else {
      // Monza Royal Park, Interlagos São Paulo Bowl, Nürburgring Eifel Forest & Apex GP
      const isDarkForest = biome === 'forest-nurburgring';
      const pineGeo = new THREE.ConeGeometry(1, 1, 7);
      const trGeo = new THREE.CylinderGeometry(0.35, 0.48, 2.4, 6);
      const gGeo = new THREE.BoxGeometry(16, 7.5, 6.5);

      const leafBase = isDarkForest ? 0x1c5928 : biome === 'bowl-interlagos' ? 0x2c8239 : 0x247332;
      const leafMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(leafBase).multiplyScalar(dim),
        roughness: 0.82,
      });
      const trunkMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(0x5e3c20).multiplyScalar(dim),
        roughness: 0.92,
      });
      const gMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(0xe3e7ed).multiplyScalar(dim),
        roughness: 0.68,
      });

      const pineInst = new THREE.InstancedMesh(pineGeo, leafMat, placements.length);
      const trInst = new THREE.InstancedMesh(trGeo, trunkMat, placements.length);
      const standInst = new THREE.InstancedMesh(gGeo, gMat, placements.length);
      let treeCount = 0;
      let standCount = 0;

      const standChance = isDarkForest ? 0.08 : biome === 'bowl-interlagos' ? 0.28 : 0.18;
      for (const p of placements) {
        if (p.r1 > standChance) {
          const h = (isDarkForest ? 10 : 7.5) + p.r2 * 7.5;
          const r = 2.6 + p.r3 * 1.6;
          dummy.position.set(p.px, p.py + h * 0.5 + 1.8, p.pz);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(r, h, r);
          dummy.updateMatrix();
          pineInst.setMatrixAt(treeCount, dummy.matrix);

          dummy.position.set(p.px, p.py + 1.2, p.pz);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          trInst.setMatrixAt(treeCount, dummy.matrix);
          treeCount++;
        } else {
          dummy.position.set(p.px, p.py + 3.75, p.pz);
          dummy.rotation.set(0, p.yaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          standInst.setMatrixAt(standCount++, dummy.matrix);
        }
      }

      pineInst.count = treeCount;
      trInst.count = treeCount;
      standInst.count = standCount;
      pineInst.instanceMatrix.needsUpdate = true;
      trInst.instanceMatrix.needsUpdate = true;
      standInst.instanceMatrix.needsUpdate = true;
      this.group.add(pineInst, trInst, standInst);
      this.disposables.push(pineGeo, trGeo, gGeo, leafMat, trunkMat, gMat);
    }
  }

  public clear(): void {
    while (this.group.children.length > 0) {
      this.group.remove(this.group.children[0]);
    }
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables = [];
    this.racingLineMesh = null;
    this.racingLineColors = null;
    this.racingLineAttr = null;
  }
}
