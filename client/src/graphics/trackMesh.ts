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
import {
  bankedY,
  KERB_WIDTH,
  TerrainField,
  TrackSpatialIndex,
} from './trackTerrain';

type OffsetFn = (s: TrackSample) => number;

function finalizeInstancedMesh(inst: THREE.InstancedMesh, count: number): void {
  inst.count = count;
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) {
    inst.instanceColor.needsUpdate = true;
  }
  if (count > 0) {
    inst.computeBoundingSphere();
  }
  // Prevent Three.js from frustum-culling distant track scenery using unit-mesh bounds at (0,0,0)
  inst.frustumCulled = false;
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
 * Builds a sloped retaining embankment shoulder from the outer barrier edge smoothly into the 3D terrain.
 */
function buildTerrainStitchedEmbankment(
  track: TrackData,
  offsetFn: OffsetFn,
  outwardSign: -1 | 1,
  shoulderSpread: number,
  terrain: TerrainField,
  isViaduct: boolean
): THREE.BufferGeometry {
  const samples = track.samples;
  const count = samples.length;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= count; i++) {
    const s = samples[i % count];
    const topOff = offsetFn(s);
    const botOff = topOff + outwardSign * (isViaduct ? 0.25 : shoulderSpread);

    const topX = s.x + s.nx * topOff;
    const topZ = s.z + s.nz * topOff;
    const topY = bankedY(s, topOff, 0.03);

    const botX = s.x + s.nx * botOff;
    const botZ = s.z + s.nz * botOff;
    const botY = isViaduct
      ? topY - 1.55
      : Math.min(topY - 2.6, terrain.sampleY(botX, botZ) - 2.4);

    positions.push(topX, topY, topZ, botX, botY, botZ);
  }

  const flipSide = outwardSign > 0;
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

/**
 * Builds a watertight, bank-matched inverted-U portal end-cap at sample `s`
 * sealing left jamb, right jamb, and top lintel between the inner opening and outer concrete shell.
 */
function buildTunnelPortalCap(
  s: TrackSample,
  outerL: number,
  innerL: number,
  innerR: number,
  outerR: number,
  yBot: number,
  yCeil: number,
  yTop: number
): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];

  const addQuad = (o1: number, h1: number, o2: number, h2: number) => {
    const base = positions.length / 3;
    const x1 = s.x + s.nx * o1;
    const z1 = s.z + s.nz * o1;
    const x2 = s.x + s.nx * o2;
    const z2 = s.z + s.nz * o2;
    positions.push(
      x1, bankedY(s, o1, h1), z1,
      x2, bankedY(s, o2, h1), z2,
      x2, bankedY(s, o2, h2), z2,
      x1, bankedY(s, o1, h2), z1
    );
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };

  // Left concrete jamb (full height from deep foundation to top of tunnel roof)
  addQuad(outerL, yBot, innerL, yTop);
  // Right concrete jamb (full height from deep foundation to top of tunnel roof)
  addQuad(innerR, yBot, outerR, yTop);
  // Top concrete lintel sealing the full roof slab thickness above the tunnel ceiling
  addQuad(innerL, yCeil, innerR, yTop);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export class TrackSceneBuilder {
  public readonly group = new THREE.Group();
  private disposables: Array<{ dispose: () => void }> = [];
  private racingLineMesh: THREE.Mesh | null = null;
  private racingLineMat: THREE.ShaderMaterial | null = null;

  public build(track: TrackData, theme: ThemePalette): void {
    this.clear();

    const env = track.environment;
    const b = track.bounds;
    const trackSpan = Math.max(b.maxX - b.minX, b.maxZ - b.minZ);

    const leftWallCenter: OffsetFn = (s) => -(s.halfWidth + KERB_WIDTH + s.runoffLeft + 0.35);
    const rightWallCenter: OffsetFn = (s) => +(s.halfWidth + KERB_WIDTH + s.runoffRight + 0.35);

    // 0. Exact Track Spatial Index & Sculpted 3D Biome Terrain Mesh
    const spatial = new TrackSpatialIndex(track);
    const groundTex = createGroundTexture(env, theme);
    this.disposables.push(groundTex);

    const terrain = new TerrainField(track, theme, spatial, groundTex);
    this.group.add(terrain.mesh, terrain.outerSkirtMesh);
    this.disposables.push(...terrain.disposables);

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

    // 2b. NÃ¼rburgring Caracciola-Karussell iconic concrete inner banking slabs!
    if (track.id === 'nurburgring') {
      this.buildKarussellConcreteSlabs(track, theme);
    }

    // Neutral High-Contrast Minimap Track Ribbon (placed above maxElevation so hills never clip minimap!)
    // Neutral dark asphalt + crisp silver edge ensures every player color stands out vividly!
    const miniHalfW = Math.max(track.halfWidth * 1.45, trackSpan * 0.017);
    const miniY = track.maxElevation + 18;

    const miniBorderGeo = buildVariableTrackRibbon(
      track,
      () => -miniHalfW * 1.24,
      () => miniHalfW * 1.24,
      0,
      0.01,
      miniY
    );
    const miniBorderMat = new THREE.MeshBasicMaterial({
      color: 0x94a3b8,
      transparent: true,
      opacity: 0.82,
      toneMapped: false,
    });
    const miniBorder = new THREE.Mesh(miniBorderGeo, miniBorderMat);
    miniBorder.renderOrder = 1;
    miniBorder.layers.set(1);
    this.group.add(miniBorder);
    this.disposables.push(miniBorderGeo, miniBorderMat);

    const miniRoadGeo = buildVariableTrackRibbon(
      track,
      () => -miniHalfW * 0.9,
      () => miniHalfW * 0.9,
      0,
      0.01,
      miniY + 0.4
    );
    const miniRoadMat = new THREE.MeshBasicMaterial({
      color: 0x1e293b,
      transparent: true,
      opacity: 0.96,
      toneMapped: false,
    });
    const miniRoad = new THREE.Mesh(miniRoadGeo, miniRoadMat);
    miniRoad.renderOrder = 2;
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

    // 4b. Terrain-Stitched Road Embankments (or Viaduct Girder + Grounded Concrete Piers for Neon Ring)
    this.buildRoadEmbankments(track, theme, leftWallCenter, rightWallCenter, terrain);

    // 4c. 3D Enclosed Tunnel / Historic Overpass Structures (Monaco Louis II, Monza Oval, etc.)
    this.buildTunnelStructures(track, theme);

    // 4d. Circuit-Specific Water & Night Lighting Features (no outer buildings or trees)
    if (track.id === 'bahrain') {
      this.buildBahrainNightLights(track, theme);
    } else if (track.id === 'monaco') {
      this.buildMonacoHarbor(track, theme, spatial, terrain);
    } else if (track.id === 'interlagos') {
      this.buildInterlagosLake(track, theme, spatial, terrain);
    }

    // 5. Start / Finish Line & Terrain-Grounded Gantry Arch
    this.buildStartGantry(track, theme, leftWallCenter, rightWallCenter, terrain);

    // 6. Physics-Calculated Braking Zones & Grounded 150/100/50m Distance Boards
    this.buildBrakingZoneMarkers(track, spatial, terrain);

    // 7. Dynamic Green -> Yellow -> Red Asphalt Racing Line
    this.buildDynamicRacingLine(track);

    // 8. Grounded, Track-Clear Floodlights & Natural Desert Outcrops (no outer trees or buildings)
    this.buildSceneryProps(
      track,
      theme,
      leftWallCenter,
      rightWallCenter,
      spatial,
      terrain
    );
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
    rightWallCenter: OffsetFn,
    terrain: TerrainField
  ): void {
    const biome = track.environment.biome;
    const terrainTheme = track.environment.terrainTheme;
    const isViaduct = biome === 'urban-neon';

    let baseHex = 0x3b7637;
    if (isViaduct) baseHex = 0x3b4456;
    else if (terrainTheme === 'sand') baseHex = 0xc49a62;
    else if (terrainTheme === 'snow') baseHex = 0xd5e3f0;

    const isSnowBank = !isViaduct && terrainTheme === 'snow';
    const col = new THREE.Color(baseHex);
    if (theme.isNight) {
      col.multiplyScalar(theme.isRainy ? (isSnowBank ? 0.5 : 0.42) : isSnowBank ? 0.62 : 0.56);
    } else if (theme.isRainy) {
      col.multiplyScalar(isSnowBank ? 0.84 : 0.76);
    }

    const skirtMat = new THREE.MeshStandardMaterial({
      color: col,
      roughness: isViaduct ? 0.68 : 0.92,
      metalness: isViaduct ? 0.18 : 0.04,
      side: THREE.DoubleSide,
    });

    const shoulderSpread = biome === 'street-monaco' ? 2.4 : 4.6;
    const leftSkirtGeo = buildTerrainStitchedEmbankment(
      track,
      (s) => leftWallCenter(s) - 0.35,
      -1,
      shoulderSpread,
      terrain,
      isViaduct
    );
    const rightSkirtGeo = buildTerrainStitchedEmbankment(
      track,
      (s) => rightWallCenter(s) + 0.35,
      1,
      shoulderSpread,
      terrain,
      isViaduct
    );
    const underDeckGeo = buildVariableTrackRibbon(
      track,
      (s) => leftWallCenter(s) - 0.35,
      (s) => rightWallCenter(s) + 0.35,
      isViaduct ? -1.55 : -0.45,
      0.02
    );

    const leftSkirt = new THREE.Mesh(leftSkirtGeo, skirtMat);
    const rightSkirt = new THREE.Mesh(rightSkirtGeo, skirtMat);
    const underDeck = new THREE.Mesh(underDeckGeo, skirtMat);
    leftSkirt.receiveShadow = true;
    rightSkirt.receiveShadow = true;
    this.group.add(leftSkirt, rightSkirt, underDeck);
    this.disposables.push(leftSkirtGeo, rightSkirtGeo, underDeckGeo, skirtMat);

    // Concrete viaduct support piers grounding the elevated highway on Neon Ring!
    if (isViaduct) {
      const samples = track.samples;
      const pierIndices: number[] = [];
      let lastS = -999;
      for (let i = 0; i < samples.length; i++) {
        const s = samples[i];
        if (s.inTunnel) continue;
        if (s.s - lastS >= 28 && s.y > 2.3) {
          pierIndices.push(i);
          lastS = s.s;
        }
      }

      if (pierIndices.length > 0) {
        const pierMat = new THREE.MeshStandardMaterial({
          color: new THREE.Color(0x465064).multiplyScalar(theme.isNight ? 0.65 : 0.95),
          roughness: 0.72,
          metalness: 0.16,
        });
        const colGeo = new THREE.BoxGeometry(2.6, 1, 2.2);
        const capGeo = new THREE.BoxGeometry(14.5, 1.15, 2.8);
        const colInst = new THREE.InstancedMesh(colGeo, pierMat, pierIndices.length * 2);
        const capInst = new THREE.InstancedMesh(capGeo, pierMat, pierIndices.length);
        const dummy = new THREE.Object3D();
        let colCount = 0;
        let capCount = 0;

        for (const idx of pierIndices) {
          const s = samples[idx];
          const yaw = Math.atan2(s.tx, s.tz);
          const deckBottom = s.y - 1.45;

          // Crosshead cap beam underneath viaduct deck
          dummy.position.set(s.x, deckBottom - 0.55, s.z);
          dummy.rotation.set(0, yaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          capInst.setMatrixAt(capCount++, dummy.matrix);

          // Twin vertical support columns grounded deep into the city floor
          for (const side of [-1, 1]) {
            const off = side * 5.2;
            const px = s.x + s.nx * off;
            const pz = s.z + s.nz * off;
            const groundY = terrain.sampleY(px, pz) - 1.0;
            const topY = deckBottom - 0.8;
            const h = topY - groundY;
            if (h <= 0.4) continue;

            dummy.position.set(px, groundY + h * 0.5, pz);
            dummy.rotation.set(0, yaw, 0);
            dummy.scale.set(1, h, 1);
            dummy.updateMatrix();
            colInst.setMatrixAt(colCount++, dummy.matrix);
          }
        }

        finalizeInstancedMesh(colInst, colCount);
        finalizeInstancedMesh(capInst, capCount);
        this.group.add(colInst, capInst);
        this.disposables.push(pierMat, colGeo, capGeo);
      }
    }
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
    const roofThickness = 2.6;
    const wallThickness = 1.25;
    const innerBottomY = -0.65;
    const outerBottomY = -7.5;
    const innerLeft: OffsetFn = (s) => -(s.halfWidth + KERB_WIDTH + s.runoffLeft + 0.7);
    const innerRight: OffsetFn = (s) => +(s.halfWidth + KERB_WIDTH + s.runoffRight + 0.7);
    const outerLeft: OffsetFn = (s) => innerLeft(s) - wallThickness;
    const outerRight: OffsetFn = (s) => innerRight(s) + wallThickness;

    const shellDim = theme.isNight ? (theme.isRainy ? 0.52 : 0.68) : theme.isRainy ? 0.82 : 1.0;

    // Darker architectural concrete inside the tunnel so daylight feels genuinely blocked like real Monaco Louis II
    const innerConcreteMat = new THREE.MeshStandardMaterial({
      color: 0x2a2f39,
      roughness: 0.88,
      metalness: 0.08,
      side: THREE.DoubleSide,
    });
    const outerConcreteMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0x525864).multiplyScalar(shellDim),
      roughness: 0.82,
      metalness: 0.1,
      side: THREE.DoubleSide,
    });
    const wallStripeMat = new THREE.MeshBasicMaterial({
      color: 0xffb347,
      side: THREE.DoubleSide,
    });
    const ceilLightMat = new THREE.MeshBasicMaterial({
      color: 0xfff5db,
    });
    const portalTrimMat = new THREE.MeshStandardMaterial({
      color: 0x1e2430,
      roughness: 0.55,
      metalness: 0.35,
      side: THREE.DoubleSide,
    });
    const portalSignTex = this.createTunnelPortalTexture(track.tunnelLabel, '#131926', '#ffd166');
    const portalSignMat = new THREE.MeshBasicMaterial({ map: portalSignTex, side: THREE.DoubleSide });
    this.disposables.push(
      innerConcreteMat,
      outerConcreteMat,
      wallStripeMat,
      ceilLightMat,
      portalTrimMat,
      portalSignTex,
      portalSignMat
    );

    const pillarGeo = new THREE.BoxGeometry(0.55, tunnelH + 0.6, 0.95);
    const openSidePillarGeo = new THREE.BoxGeometry(1.15, tunnelH + 0.6, 1.35);
    const ribGeo = new THREE.BoxGeometry(1, 0.36, 0.65);
    const lightFixtureGeo = new THREE.BoxGeometry(0.52, 0.18, 4.8);
    const portalSignGeo = new THREE.PlaneGeometry(11.6, 1.5);
    this.disposables.push(pillarGeo, openSidePillarGeo, ribGeo, lightFixtureGeo, portalSignGeo);

    const openSide = track.tunnelOpenSide;

    const addTunnelMesh = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      castShadow = true
    ): void => {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.disposables.push(geo);
    };

    for (const run of runs) {
      const s0 = run.start;
      const s1 = Math.min(count - 1, run.end + 1);

      // 1. Left inner & outer tunnel walls
      if (openSide === 'left') {
        addTunnelMesh(
          buildSegmentRibbon(track, s0, s1, innerLeft, innerBottomY, innerLeft, 1.9, true),
          innerConcreteMat
        );
        addTunnelMesh(
          buildSegmentRibbon(track, s0, s1, innerLeft, tunnelH - 1.5, innerLeft, tunnelH + 0.08, true),
          innerConcreteMat
        );
        addTunnelMesh(
          buildSegmentRibbon(track, s0, s1, outerLeft, outerBottomY, outerLeft, 1.9, true),
          outerConcreteMat
        );
        addTunnelMesh(
          buildSegmentRibbon(track, s0, s1, outerLeft, tunnelH - 1.5, outerLeft, tunnelH + roofThickness, true),
          outerConcreteMat
        );
      } else {
        addTunnelMesh(
          buildSegmentRibbon(track, s0, s1, innerLeft, innerBottomY, innerLeft, tunnelH + 0.08, true),
          innerConcreteMat
        );
        addTunnelMesh(
          buildSegmentRibbon(track, s0, s1, outerLeft, outerBottomY, outerLeft, tunnelH + roofThickness, true),
          outerConcreteMat
        );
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

      // 2. Right inner & outer tunnel walls
      if (openSide === 'right') {
        addTunnelMesh(
          buildSegmentRibbon(track, s0, s1, innerRight, innerBottomY, innerRight, 1.9, true),
          innerConcreteMat
        );
        addTunnelMesh(
          buildSegmentRibbon(track, s0, s1, innerRight, tunnelH - 1.5, innerRight, tunnelH + 0.08, true),
          innerConcreteMat
        );
        addTunnelMesh(
          buildSegmentRibbon(track, s0, s1, outerRight, outerBottomY, outerRight, 1.9, true),
          outerConcreteMat
        );
        addTunnelMesh(
          buildSegmentRibbon(track, s0, s1, outerRight, tunnelH - 1.5, outerRight, tunnelH + roofThickness, true),
          outerConcreteMat
        );
      } else {
        addTunnelMesh(
          buildSegmentRibbon(track, s0, s1, innerRight, innerBottomY, innerRight, tunnelH + 0.08, true),
          innerConcreteMat
        );
        addTunnelMesh(
          buildSegmentRibbon(track, s0, s1, outerRight, outerBottomY, outerRight, tunnelH + roofThickness, true),
          outerConcreteMat
        );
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

      // 3. Solid inner ceiling & outer concrete roof deck (overlaps inner walls cleanly so zero light leaks!)
      addTunnelMesh(
        buildSegmentRibbon(
          track,
          s0,
          s1,
          (s) => innerLeft(s) - 0.12,
          tunnelH,
          (s) => innerRight(s) + 0.12,
          tunnelH,
          true
        ),
        innerConcreteMat
      );
      addTunnelMesh(
        buildSegmentRibbon(
          track,
          s0,
          s1,
          outerLeft,
          tunnelH + roofThickness,
          outerRight,
          tunnelH + roofThickness,
          true
        ),
        outerConcreteMat
      );

      // 4. Interior structural ribs, wall pilasters, dual-row ceiling light fixtures & point lights
      const runLen = Math.max(1, s1 - s0);
      const targetLights = Math.max(2, Math.min(8, Math.round(runLen / 4)));
      const lightStep = runLen / (targetLights + 1);
      const lightIndices = new Set<number>();
      for (let k = 1; k <= targetLights; k++) {
        lightIndices.add(Math.round(s0 + k * lightStep));
      }

      for (let idx = s0; idx <= s1; idx++) {
        const s = samples[idx % count];
        const yaw = Math.atan2(s.tx, s.tz);
        const pitch = -Math.asin(Math.max(-0.3, Math.min(0.3, s.slope)));
        const iL = innerLeft(s);
        const iR = innerRight(s);
        const midOff = (iL + iR) * 0.5;
        const innerSpan = iR - iL;

        if ((idx - s0) % 2 === 0 && idx > s0 && idx < s1) {
          // Wall structural pilasters (flush with closed walls, full columns on open gallery side)
          const rOff = openSide === 'right' ? iR + 0.45 : iR - 0.12;
          const pillarR = new THREE.Mesh(
            openSide === 'right' ? openSidePillarGeo : pillarGeo,
            innerConcreteMat
          );
          pillarR.position.set(s.x + s.nx * rOff, bankedY(s, rOff, tunnelH * 0.5 - 0.15), s.z + s.nz * rOff);
          pillarR.rotation.y = yaw;
          this.group.add(pillarR);

          const lOff = openSide === 'left' ? iL - 0.45 : iL + 0.12;
          const pillarL = new THREE.Mesh(
            openSide === 'left' ? openSidePillarGeo : pillarGeo,
            innerConcreteMat
          );
          pillarL.position.set(s.x + s.nx * lOff, bankedY(s, lOff, tunnelH * 0.5 - 0.15), s.z + s.nz * lOff);
          pillarL.rotation.y = yaw;
          this.group.add(pillarL);

          // Overhead ceiling cross-rib connecting left and right pilasters
          const rib = new THREE.Mesh(ribGeo, innerConcreteMat);
          rib.scale.set(innerSpan + 0.2, 1, 1);
          rib.position.set(s.x + s.nx * midOff, bankedY(s, midOff, tunnelH - 0.18), s.z + s.nz * midOff);
          rib.rotation.order = 'YXZ';
          rib.rotation.y = yaw;
          rib.rotation.x = pitch;
          rib.rotation.z = -s.bank;
          this.group.add(rib);
        }

        // Dual-row overhead ceiling light strips (authentic Monaco Tunnel Louis II ceiling lighting!)
        if ((idx - s0) % 2 === 1 && idx < s1) {
          const lightSpread = Math.min(3.2, innerSpan * 0.22);
          for (const sideSign of [-1, 1]) {
            const lLat = midOff + sideSign * lightSpread;
            const lightBar = new THREE.Mesh(lightFixtureGeo, ceilLightMat);
            lightBar.position.set(
              s.x + s.nx * lLat,
              bankedY(s, lLat, tunnelH - 0.12),
              s.z + s.nz * lLat
            );
            lightBar.rotation.order = 'YXZ';
            lightBar.rotation.y = yaw;
            lightBar.rotation.x = pitch;
            lightBar.rotation.z = -s.bank;
            this.group.add(lightBar);
          }
        }

        if (lightIndices.has(idx)) {
          const pl = new THREE.PointLight(0xffe4b8, 38, 60, 1.35);
          pl.position.set(s.x + s.nx * midOff, bankedY(s, midOff, tunnelH - 1.15), s.z + s.nz * midOff);
          this.group.add(pl);
        }
      }

      // 5. Watertight bank-matched entry & exit portal end-caps + TUNNEL label signs
      for (const endSampleIdx of [s0, s1]) {
        const s = samples[endSampleIdx % count];
        const yaw = Math.atan2(s.tx, s.tz);
        const iL = innerLeft(s);
        const iR = innerRight(s);
        const oL = outerLeft(s);
        const oR = outerRight(s);
        const midOff = (iL + iR) * 0.5;
        const isEntry = endSampleIdx === s0;

        // Watertight concrete portal facade sealing the full outer-to-inner shell thickness
        const capGeo = buildTunnelPortalCap(
          s,
          oL,
          iL,
          iR,
          oR,
          outerBottomY,
          tunnelH,
          tunnelH + roofThickness
        );
        addTunnelMesh(capGeo, portalTrimMat, true);

        // Portal name sign mounted cleanly on the outer face of the lintel
        const faceSign = isEntry ? -1 : 1;
        const sign = new THREE.Mesh(portalSignGeo, portalSignMat);
        sign.position.set(
          s.x + s.nx * midOff + s.tx * faceSign * 0.14,
          bankedY(s, midOff, tunnelH + roofThickness * 0.5),
          s.z + s.nz * midOff + s.tz * faceSign * 0.14
        );
        sign.rotation.order = 'YXZ';
        sign.rotation.y = isEntry ? yaw + Math.PI : yaw;
        sign.rotation.z = isEntry ? s.bank : -s.bank;
        this.group.add(sign);
      }
    }
  }

  /**
   * Warm stadium floodlight pools along Bahrain's Start/Finish straight during Night / Night-Rain.
   */
  private buildBahrainNightLights(track: TrackData, theme: ThemePalette): void {
    if (!theme.isNight) return;
    const start = track.samples[0];
    const floodZPositions = [start.z + 60, start.z - 60, start.z - 220, start.z - 450];
    for (const fz of floodZPositions) {
      const pl = new THREE.PointLight(0xfff2dc, theme.isRainy ? 55 : 70, 130, 1.35);
      pl.position.set(0, start.y + 22, fz);
      this.group.add(pl);
    }
  }

  private buildMonacoHarbor(
    track: TrackData,
    theme: ThemePalette,
    spatial: TrackSpatialIndex,
    terrain: TerrainField
  ): void {
    const b = track.bounds;
    const cx = (b.minX + b.maxX) * 0.5;
    const cz = (b.minZ + b.maxZ) * 0.5;

    const waterColor = theme.isNight
      ? theme.isRainy
        ? 0x071321
        : 0x0b223e
      : theme.isRainy
        ? 0x2a4e64
        : 0x0d72a6;

    // Water sits cleanly at y = 0.25m; land terrain stays >= 1.35m everywhere on land,
    // so water appears ONLY in the carved Port Hercule harbor & Mediterranean Sea!
    const waterGeo = new THREE.PlaneGeometry(3400, 2600);
    waterGeo.rotateX(-Math.PI / 2);
    const waterMat = new THREE.MeshStandardMaterial({
      color: waterColor,
      roughness: theme.isRainy ? 0.25 : 0.14,
      metalness: 0.62,
    });
    const water = new THREE.Mesh(waterGeo, waterMat);
    water.position.set(cx + 380, 0.25, cz + 680);
    water.receiveShadow = true;
    this.group.add(water);
    this.disposables.push(waterGeo, waterMat);

    const hullMat = new THREE.MeshStandardMaterial({ color: 0xf4f7fb, roughness: 0.3, metalness: 0.25 });
    const deckMat = new THREE.MeshStandardMaterial({ color: 0x1c2838, roughness: 0.35, metalness: 0.55 });
    const hullGeo = new THREE.BoxGeometry(5.5, 2.2, 22);
    const cabinGeo = new THREE.BoxGeometry(4.2, 2.4, 11);
    this.disposables.push(hullMat, deckMat, hullGeo, cabinGeo);

    const yachtSpots: Array<[number, number, number]> = [
      [115, 505, 0.25],
      [195, 495, 0.35],
      [275, 520, 0.45],
      [355, 485, 0.55],
      [65, 565, 0.15],
      [445, 505, 0.65],
      [565, 445, 0.8],
      [690, 320, 1.05],
      [170, 585, 0.22],
      [310, 610, 0.48],
    ];
    for (const [yx, yz, yYaw] of yachtSpots) {
      if (terrain.sampleY(yx, yz) > -0.35) continue;
      if (!spatial.isCircleClear(yx, yz, 13, 6.0)) continue;
      const yacht = new THREE.Group();
      yacht.position.set(yx, 0.65, yz);
      yacht.rotation.y = yYaw;
      const hull = new THREE.Mesh(hullGeo, hullMat);
      const cabin = new THREE.Mesh(cabinGeo, deckMat);
      cabin.position.set(0, 2.0, -1.5);
      yacht.add(hull, cabin);
      this.group.add(yacht);
    }
  }

  private buildInterlagosLake(
    _track: TrackData,
    theme: ThemePalette,
    spatial: TrackSpatialIndex,
    terrain: TerrainField
  ): void {
    const waterColor = theme.isNight
      ? 0x091a2e
      : theme.isRainy
        ? 0x2c4b5c
        : 0x0f6d9a;
    const waterGeo = new THREE.PlaneGeometry(1600, 1900);
    waterGeo.rotateX(-Math.PI / 2);
    const waterMat = new THREE.MeshStandardMaterial({
      color: waterColor,
      roughness: 0.2,
      metalness: 0.55,
    });
    const water = new THREE.Mesh(waterGeo, waterMat);
    water.position.set(-1540, 0.35, 120);
    water.receiveShadow = true;
    this.group.add(water);
    this.disposables.push(waterGeo, waterMat);

    const hullMat = new THREE.MeshStandardMaterial({ color: 0xf4f7fb, roughness: 0.35, metalness: 0.2 });
    const deckMat = new THREE.MeshStandardMaterial({ color: 0x243447, roughness: 0.4, metalness: 0.45 });
    const hullGeo = new THREE.BoxGeometry(4.2, 1.6, 15);
    const cabinGeo = new THREE.BoxGeometry(3.2, 1.8, 7.5);
    this.disposables.push(hullMat, deckMat, hullGeo, cabinGeo);

    const boatSpots: Array<[number, number, number]> = [
      [-855, -90, 0.2],
      [-885, 45, -0.15],
      [-845, 195, 0.35],
      [-835, 325, 0.5],
      [-945, 130, 0.1],
    ];
    for (const [bx, bz, bYaw] of boatSpots) {
      if (terrain.sampleY(bx, bz) > -0.35) continue;
      if (!spatial.isCircleClear(bx, bz, 9, 6.0)) continue;
      const boat = new THREE.Group();
      boat.position.set(bx, 0.6, bz);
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
    const brakeSpeeds = track.brakeSpeeds;
    const count = brakeSpeeds.length;
    const brakeLimits = new Float32Array((count + 1) * 2);
    for (let i = 0; i <= count; i++) {
      const lim = brakeSpeeds[i % count];
      brakeLimits[i * 2] = lim;
      brakeLimits[i * 2 + 1] = lim;
    }
    geo.setAttribute('aBrakeSpeed', new THREE.BufferAttribute(brakeLimits, 1));

    const tex = this.createRacingLineTexture();
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: tex },
        uCarSpeed: { value: 12.0 },
        uOpacity: { value: 0.88 },
      },
      vertexShader: /* glsl */ `
        attribute float aBrakeSpeed;
        uniform float uCarSpeed;
        varying vec2 vUv;
        varying vec3 vColor;

        void main() {
          vUv = uv;
          float excess = uCarSpeed - aBrakeSpeed;
          vec3 col;
          if (excess <= -7.0) {
            col = vec3(0.04, 0.92, 0.42);
          } else if (excess < 0.0) {
            float t = (excess + 7.0) / 7.0;
            col = vec3(0.04 + 0.96 * t, 0.92 - 0.04 * t, 0.42 * (1.0 - t));
          } else if (excess < 8.0) {
            float t = excess / 8.0;
            col = vec3(1.0, 0.88 * (1.0 - t) + 0.08 * t, 0.14 * t);
          } else {
            col = vec3(1.0, 0.07, 0.16);
          }
          vColor = col;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        uniform float uOpacity;
        varying vec2 vUv;
        varying vec3 vColor;

        void main() {
          vec4 texel = texture2D(uMap, vUv);
          float alpha = texel.a * uOpacity;
          if (alpha < 0.02) discard;
          gl_FragColor = vec4(texel.rgb * vColor, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 2;
    this.group.add(mesh);

    this.racingLineMesh = mesh;
    this.racingLineMat = mat;
    this.disposables.push(geo, tex, mat);
  }

  public updateRacingLine(carSpeedMs: number, visible: boolean): void {
    if (!this.racingLineMesh || !this.racingLineMat) return;
    this.racingLineMesh.visible = visible;
    if (!visible) return;
    this.racingLineMat.uniforms.uCarSpeed.value = Math.max(12, Math.abs(carSpeedMs));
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

  private buildBrakingZoneMarkers(
    track: TrackData,
    spatial: TrackSpatialIndex,
    terrain: TerrainField
  ): void {
    const samples = track.samples;
    const isViaduct = track.environment.biome === 'urban-neon';

    const stripMat = new THREE.MeshBasicMaterial({
      color: 0xff2244,
      transparent: true,
      opacity: 0.72,
    });
    const postGeo = new THREE.CylinderGeometry(0.12, 0.14, 1, 6);
    const postMat = new THREE.MeshStandardMaterial({ color: 0x202634, roughness: 0.5 });
    const boardGeo = new THREE.PlaneGeometry(3.1, 1.55);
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
      // Mount cleanly on outer parapet on viaducts, or safely behind the barrier wall on circuits
      const lat = isViaduct
        ? sideSign * (s.halfWidth + KERB_WIDTH + runoff + 0.55)
        : sideSign * (s.halfWidth + KERB_WIDTH + runoff + 1.65);
      const bx = s.x + s.nx * lat;
      const bz = s.z + s.nz * lat;
      if (!isViaduct && !spatial.isCircleClear(bx, bz, 0.15, 0.05)) return;

      const roadEdgeY = bankedY(s, lat, 0);
      const topY = roadEdgeY + 3.25;
      const baseY = isViaduct
        ? roadEdgeY + 1.2
        : Math.min(roadEdgeY, terrain.sampleY(bx, bz)) - 1.2;
      const postH = Math.max(1.5, topY - baseY);
      const faceYaw = Math.atan2(-s.tx, -s.tz);

      const post = new THREE.Mesh(postGeo, postMat);
      post.position.set(bx, baseY + postH * 0.5, bz);
      post.scale.set(1, postH, 1);
      this.group.add(post);

      const board = new THREE.Mesh(boardGeo, mat);
      board.position.set(bx, topY, bz);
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

  private buildStartGantry(
    track: TrackData,
    theme: ThemePalette,
    leftWallCenter: OffsetFn,
    rightWallCenter: OffsetFn,
    terrain: TerrainField
  ): void {
    const start = track.samples[0];
    const yaw = Math.atan2(start.tx, start.tz);
    const hw = start.halfWidth;
    const isViaduct = track.environment.biome === 'urban-neon';

    // Place gantry legs cleanly outside the left & right safety barriers
    const leftLat = leftWallCenter(start) - (isViaduct ? 0.0 : 0.95);
    const rightLat = rightWallCenter(start) + (isViaduct ? 0.0 : 0.95);
    const totalSpan = rightLat - leftLat;
    const centerShift = (leftLat + rightLat) * 0.5;
    const beamY = 10.4;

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

    // Note: in gantry local space (rotation.y = yaw), local +X maps to (-nx, -nz),
    // so world offset `s.x + s.nx * lat` corresponds to local x = -lat.
    const buildGroundedPillar = (lat: number) => {
      const wx = start.x + start.nx * lat;
      const wz = start.z + start.nz * lat;
      const roadEdgeY = bankedY(start, lat, 0);
      const groundY = isViaduct
        ? roadEdgeY - 0.1
        : Math.min(roadEdgeY, terrain.sampleY(wx, wz)) - 2.0;
      const topWorldY = start.y + beamY + 0.4;
      const h = Math.max(4, topWorldY - groundY);
      const geo = new THREE.BoxGeometry(1.15, h, 1.45);
      this.disposables.push(geo);
      const mesh = new THREE.Mesh(geo, pillarMat);
      mesh.position.set(-lat, groundY - start.y + h * 0.5, 0);
      mesh.castShadow = true;
      gantry.add(mesh);
    };
    buildGroundedPillar(leftLat);
    buildGroundedPillar(rightLat);

    const beamGeo = new THREE.BoxGeometry(totalSpan + 1.5, 2.2, 1.6);
    const beam = new THREE.Mesh(beamGeo, pillarMat);
    beam.position.set(-centerShift, beamY, 0);
    beam.castShadow = true;
    gantry.add(beam);

    const bannerGeo = new THREE.PlaneGeometry(hw * 1.6, 1.5);
    const bannerMat = new THREE.MeshBasicMaterial({ map: checkTex, side: THREE.DoubleSide });
    const bannerF = new THREE.Mesh(bannerGeo, bannerMat);
    bannerF.position.set(0, beamY, -0.84);
    const bannerB = new THREE.Mesh(bannerGeo, bannerMat);
    bannerB.position.set(0, beamY, 0.84);
    gantry.add(bannerF, bannerB);

    const lightBarColor = theme.isNight ? 0xffd166 : track.environment.barrierStripeColor;
    const neonBarGeo = new THREE.BoxGeometry(totalSpan, 0.28, 0.35);
    const neonBarMat = new THREE.MeshBasicMaterial({ color: lightBarColor });
    const neonBar = new THREE.Mesh(neonBarGeo, neonBarMat);
    neonBar.position.set(-centerShift, beamY - 1.2, 0);
    gantry.add(neonBar);

    this.group.add(gantry);
    this.disposables.push(pillarMat, beamGeo, bannerGeo, bannerMat, neonBarGeo, neonBarMat);
  }

  private buildSceneryProps(
    track: TrackData,
    theme: ThemePalette,
    leftWallCenter: OffsetFn,
    rightWallCenter: OffsetFn,
    spatial: TrackSpatialIndex,
    terrain: TerrainField
  ): void {
    const samples = track.samples;
    const env = track.environment;
    const biome = env.biome;
    const isViaduct = biome === 'urban-neon';
    const dummy = new THREE.Object3D();

    // Trackside Floodlight Towers / Streetlamps (grounded to terrain or barrier top, no outer trees/buildings)
    const isBahrain = biome === 'desert-bahrain';
    const lightsLit = theme.streetLightsOn || (theme.isNight && env.hasFloodlights);
    const poleH = isBahrain ? 16.5 : 9.0;
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x262c3a, metalness: 0.6, roughness: 0.4 });
    const lampMat = new THREE.MeshBasicMaterial({
      color: lightsLit ? (isBahrain ? 0xfff4de : 0xeef6ff) : 0x9aa4b2,
    });
    this.disposables.push(poleMat, lampMat);

    const lampStride = Math.max(6, Math.floor(samples.length / (isBahrain ? 82 : 58)));
    const lampSpots: Array<{
      px: number;
      pz: number;
      baseY: number;
      topY: number;
      yaw: number;
      nx: number;
      nz: number;
      side: number;
    }> = [];

    for (let i = 0, nIdx = 0; i < samples.length; i += lampStride, nIdx++) {
      const s = samples[i];
      if (s.inTunnel) continue;
      const side = nIdx % 2 === 0 ? 1 : -1;
      const wallLat = side < 0 ? leftWallCenter(s) : rightWallCenter(s);
      const lat = isViaduct ? wallLat + side * 0.25 : wallLat + side * 1.5;
      const px = s.x + s.nx * lat;
      const pz = s.z + s.nz * lat;

      if (!isViaduct) {
        if (!spatial.isCircleClear(px, pz, 0.35, 0.2)) continue;
        if (terrain.isUnderwater(px, pz, 0.2)) continue;
      }

      const roadEdgeY = bankedY(s, lat, 0);
      const baseY = isViaduct
        ? roadEdgeY + 1.15
        : Math.min(roadEdgeY, terrain.sampleY(px, pz)) - 1.4;
      const topY = roadEdgeY + poleH;

      lampSpots.push({
        px,
        pz,
        baseY,
        topY,
        yaw: Math.atan2(s.tx, s.tz),
        nx: s.nx,
        nz: s.nz,
        side,
      });
    }

    if (lampSpots.length > 0) {
      const poleGeo = new THREE.CylinderGeometry(isBahrain ? 0.22 : 0.14, isBahrain ? 0.36 : 0.22, 1, 6);
      const headGeo = isBahrain
        ? new THREE.BoxGeometry(3.8, 1.2, 0.85)
        : new THREE.BoxGeometry(1.7, 0.26, 0.48);
      const poleInst = new THREE.InstancedMesh(poleGeo, poleMat, lampSpots.length);
      const headInst = new THREE.InstancedMesh(headGeo, lampMat, lampSpots.length);
      this.disposables.push(poleGeo, headGeo);

      lampSpots.forEach((p, idx) => {
        const h = Math.max(2, p.topY - p.baseY);
        dummy.position.set(p.px, p.baseY + h * 0.5, p.pz);
        dummy.rotation.set(0, p.yaw, 0);
        dummy.scale.set(1, h, 1);
        dummy.updateMatrix();
        poleInst.setMatrixAt(idx, dummy.matrix);

        const armReach = isBahrain ? 1.25 : 0.78;
        dummy.position.set(p.px - p.nx * p.side * armReach, p.topY - 0.1, p.pz - p.nz * p.side * armReach);
        dummy.rotation.set(0, p.yaw, p.side * (isBahrain ? 0.24 : 0));
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        headInst.setMatrixAt(idx, dummy.matrix);
      });

      finalizeInstancedMesh(poleInst, lampSpots.length);
      finalizeInstancedMesh(headInst, lampSpots.length);
      this.group.add(poleInst, headInst);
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
    this.racingLineMat = null;
  }
}
