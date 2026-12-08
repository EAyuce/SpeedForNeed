import * as THREE from 'three';
import type { TrackData } from '../../../shared/track';
import type { ThemePalette } from '../../../shared/themes';
import {
  createCheckeredTexture,
  createCurbTexture,
  createGroundTexture,
  createRoadTexture,
} from './shaders';

/**
 * Helper to build a closed ribbon BufferGeometry along track samples between
 * lateral offsets [innerOffset, outerOffset] at height y.
 */
function buildTrackRibbon(
  track: TrackData,
  leftOffset: number,
  rightOffset: number,
  y: number,
  uvRepeatPerMeter: number
): THREE.BufferGeometry {
  const samples = track.samples;
  const count = samples.length;
  // +1 duplicate ring at the end to close UV loop seamlessly
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= count; i++) {
    const s = samples[i % count];
    const dist = i === count ? track.totalLength : s.s;
    const v = dist * uvRepeatPerMeter;

    const lx = s.x + s.nx * leftOffset;
    const lz = s.z + s.nz * leftOffset;
    const rx = s.x + s.nx * rightOffset;
    const rz = s.z + s.nz * rightOffset;

    positions.push(lx, y, lz, rx, y, rz);
    normals.push(0, 1, 0, 0, 1, 0);
    uvs.push(0, v, 1, v);
  }

  for (let i = 0; i < count; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    // CCW when viewed from +Y up
    indices.push(a, b, d, a, d, c);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * Helper to build a closed vertical barrier wall along a lateral offset.
 */
function buildBarrierWall(
  track: TrackData,
  offset: number,
  height: number,
  thickness: number
): THREE.BufferGeometry {
  const samples = track.samples;
  const count = samples.length;
  const halfT = thickness / 2;
  const oIn = offset - halfT;
  const oOut = offset + halfT;

  const positions: number[] = [];
  const indices: number[] = [];

  // 4 vertices per cross-section: bottom-in, top-in, top-out, bottom-out
  for (let i = 0; i <= count; i++) {
    const s = samples[i % count];
    const xIn = s.x + s.nx * oIn;
    const zIn = s.z + s.nz * oIn;
    const xOut = s.x + s.nx * oOut;
    const zOut = s.z + s.nz * oOut;

    positions.push(
      xIn, 0, zIn,
      xIn, height, zIn,
      xOut, height, zOut,
      xOut, 0, zOut
    );
  }

  for (let i = 0; i < count; i++) {
    const base = i * 4;
    const next = (i + 1) * 4;
    // Top face (1, 2, next+2, next+1)
    indices.push(base + 1, base + 2, next + 2, base + 1, next + 2, next + 1);
    // Inner face (0, 1, next+1, next+0)
    indices.push(base + 0, base + 1, next + 1, base + 0, next + 1, next + 0);
    // Outer face (2, 3, next+3, next+2)
    indices.push(base + 2, base + 3, next + 3, base + 2, next + 3, next + 2);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function isClearOfTrack(track: TrackData, x: number, z: number, minClearance: number): boolean {
  const minDistSq = minClearance * minClearance;
  for (let i = 0; i < track.samples.length; i += 2) {
    const s = track.samples[i];
    const dx = x - s.x;
    const dz = z - s.z;
    if (dx * dx + dz * dz < minDistSq) return false;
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

    const hw = track.halfWidth;
    const b = track.bounds;
    const centerX = (b.minX + b.maxX) * 0.5;
    const centerZ = (b.minZ + b.maxZ) * 0.5;
    const trackSpan = Math.max(b.maxX - b.minX, b.maxZ - b.minZ);

    // 1. Dynamically sized ground plane centered on the circuit (supports 1km to 8km+ tracks!)
    const groundSize = Math.max(2200, trackSpan * 2.6);
    const groundTex = createGroundTexture(theme);
    const rep = Math.round(groundSize / 48);
    groundTex.repeat.set(rep, rep);
    this.disposables.push(groundTex);
    const groundGeo = new THREE.PlaneGeometry(groundSize, groundSize);
    groundGeo.rotateX(-Math.PI / 2);
    const groundMat = new THREE.MeshStandardMaterial({
      map: groundTex,
      roughness: 0.92,
      metalness: 0.05,
    });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.position.set(centerX, -0.08, centerZ);
    ground.receiveShadow = true;
    this.group.add(ground);
    this.disposables.push(groundGeo, groundMat);

    // 2. Procedural Asphalt Road Ribbon
    const roadTex = createRoadTexture(theme);
    this.disposables.push(roadTex);
    const roadGeo = buildTrackRibbon(track, -hw, hw, 0.01, 0.055);
    const roadMat = new THREE.MeshStandardMaterial({
      map: roadTex,
      roughness: theme.asphaltRoughness,
      metalness: 0.14,
    });
    const roadMesh = new THREE.Mesh(roadGeo, roadMat);
    roadMesh.receiveShadow = true;
    this.group.add(roadMesh);
    this.disposables.push(roadGeo, roadMat);

    // High-contrast Minimap Track Ribbon (width scales with track span so 5-8km circuits stay crisp!)
    const miniHalfW = Math.max(hw * 1.25, trackSpan * 0.017);
    const miniRoadGeo = buildTrackRibbon(track, -miniHalfW, miniHalfW, 12, 0.01);
    const miniRoadMat = new THREE.MeshBasicMaterial({
      color: theme.neonAccent,
      transparent: true,
      opacity: 0.92,
    });
    const miniRoad = new THREE.Mesh(miniRoadGeo, miniRoadMat);
    miniRoad.layers.set(1);
    this.group.add(miniRoad);
    this.disposables.push(miniRoadGeo, miniRoadMat);

    // 3. Procedural Curbs (Left & Right)
    const curbTex = createCurbTexture(theme);
    this.disposables.push(curbTex);
    const curbMat = new THREE.MeshStandardMaterial({
      map: curbTex,
      roughness: 0.55,
      emissive: theme.propStyle === 'cyber' ? new THREE.Color(theme.neonAccent) : new THREE.Color(0x000000),
      emissiveIntensity: theme.propStyle === 'cyber' ? 0.25 : 0,
    });
    const leftCurbGeo = buildTrackRibbon(track, -(hw + 1.4), -hw, 0.05, 0.18);
    const rightCurbGeo = buildTrackRibbon(track, hw, hw + 1.4, 0.05, 0.18);
    const leftCurb = new THREE.Mesh(leftCurbGeo, curbMat);
    const rightCurb = new THREE.Mesh(rightCurbGeo, curbMat);
    leftCurb.receiveShadow = true;
    rightCurb.receiveShadow = true;
    this.group.add(leftCurb, rightCurb);
    this.disposables.push(leftCurbGeo, rightCurbGeo, curbMat);

    // 4. Outer Barriers + Emissive Accent Rail
    const barrierMat = new THREE.MeshStandardMaterial({
      color: theme.barrierColor,
      roughness: 0.6,
      metalness: 0.35,
    });
    const leftWallGeo = buildBarrierWall(track, -(hw + 1.9), 1.35, 0.75);
    const rightWallGeo = buildBarrierWall(track, hw + 1.9, 1.35, 0.75);
    const leftWall = new THREE.Mesh(leftWallGeo, barrierMat);
    const rightWall = new THREE.Mesh(rightWallGeo, barrierMat);
    leftWall.receiveShadow = true;
    rightWall.receiveShadow = true;
    this.group.add(leftWall, rightWall);
    this.disposables.push(leftWallGeo, rightWallGeo, barrierMat);

    // Glowing top rail strip on barriers
    const railMat = new THREE.MeshBasicMaterial({ color: theme.neonAccent });
    const railSecMat = new THREE.MeshBasicMaterial({ color: theme.neonSecondary });
    const leftRailGeo = buildTrackRibbon(track, -(hw + 2.05), -(hw + 1.75), 1.38, 0.02);
    const rightRailGeo = buildTrackRibbon(track, hw + 1.75, hw + 2.05, 1.38, 0.02);
    this.group.add(new THREE.Mesh(leftRailGeo, railMat), new THREE.Mesh(rightRailGeo, railSecMat));
    this.disposables.push(leftRailGeo, rightRailGeo, railMat, railSecMat);

    // 5. Start / Finish Line & Gantry Arch
    this.buildStartGantry(track, theme);

    // 6. Physics-Calculated Braking Zones: Perpendicular Glowing Rings & Monoposto 150/100/50m Boards!
    this.buildBrakingZoneMarkers(track);

    // 7. NFS / F1 Dynamic Green -> Yellow -> Red Asphalt Racing Line (1 GPU draw call!)
    this.buildDynamicRacingLine(track);

    // 8. Theme-Specific Streetlamps & Scenery Props
    this.buildSceneryProps(track, theme);
  }

  private createRacingLineTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, 128, 256);

    // Sleek forward-pointing racing chevron + subtle glow border (white so vertexColors tint it!)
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
    const geo = buildTrackRibbon(track, -1.05, 1.05, 0.048, 0.14);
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

  /**
   * Updates vertex colors of the asphalt racing line in real time based on the player's
   * live speed vs. each track sample's backward-integrated braking speed limit:
   *   vNow << vBrakeLimit -> Green (Full Throttle)
   *   vNow ~= vBrakeLimit -> Yellow (Prepare / Feather)
   *   vNow >  vBrakeLimit -> Bright Red (Brake Now!)
   */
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
      const excess = vNow - vLimit; // >0 means faster than braking curve!

      let r: number;
      let g: number;
      let b: number;

      if (excess <= -7) {
        // Safe full-throttle: Emerald Green
        r = 0.04;
        g = 0.92;
        b = 0.42;
      } else if (excess < 0) {
        // Approaching braking point: Green -> Bright Yellow
        const t = (excess + 7) / 7;
        r = 0.04 + 0.96 * t;
        g = 0.92 - 0.04 * t;
        b = 0.42 * (1 - t);
      } else if (excess < 8) {
        // Inside braking zone: Yellow -> Crimson Red
        const t = excess / 8;
        r = 1.0;
        g = 0.88 * (1 - t) + 0.08 * t;
        b = 0.14 * t;
      } else {
        // Heavy braking required: Hot Red
        r = 1.0;
        g = 0.07;
        b = 0.16;
      }

      const base = i * 6; // 2 vertices (left & right edge) x 3 RGB
      colors[base] = r;
      colors[base + 1] = g;
      colors[base + 2] = b;
      colors[base + 3] = r;
      colors[base + 4] = g;
      colors[base + 5] = b;
    }

    this.racingLineAttr.needsUpdate = true;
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

  /**
   * Places painted ground braking lines at physics-calculated braking points,
   * plus Monoposto-style 150m / 100m / 50m roadside distance boards (no overhead light rings).
   */
  private buildBrakingZoneMarkers(track: TrackData): void {
    const samples = track.samples;
    const hw = track.halfWidth;

    const stripGeo = new THREE.PlaneGeometry(hw * 2, 1.4);
    stripGeo.rotateX(-Math.PI / 2);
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
      stripGeo,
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
      const bx = s.x + s.nx * sideSign * (hw + 2.45);
      const bz = s.z + s.nz * sideSign * (hw + 2.45);
      const faceYaw = Math.atan2(-s.tx, -s.tz);

      const post = new THREE.Mesh(postGeo, postMat);
      post.position.set(bx, 1.6, bz);
      this.group.add(post);

      const board = new THREE.Mesh(boardGeo, mat);
      board.position.set(bx, 3.05, bz);
      board.rotation.y = faceYaw;
      this.group.add(board);
    };

    for (const zone of track.brakingZones) {
      // Painted crimson brake line strip across the asphalt at the exact braking point
      const sStart = samples[zone.brakeStartIndex];
      const roadYaw = Math.atan2(sStart.tx, sStart.tz);
      const strip = new THREE.Mesh(stripGeo, stripMat);
      strip.position.set(sStart.x, 0.04, sStart.z);
      strip.rotation.y = roadYaw;
      this.group.add(strip);

      // Monoposto-style trackside 150m / 100m / 50m boards on the outside of the corner
      const outsideSide = -zone.turnDirection;
      placeBoard(zone.board150Index, outsideSide, mat150);
      placeBoard(zone.board100Index, outsideSide, mat100);
      placeBoard(zone.board50Index, outsideSide, mat50);
    }
  }

  private buildStartGantry(track: TrackData, theme: ThemePalette): void {
    const start = track.samples[0];
    const yaw = Math.atan2(start.tx, start.tz);
    const hw = track.halfWidth;

    const gantry = new THREE.Group();
    gantry.position.set(start.x, 0, start.z);
    gantry.rotation.y = yaw;

    // Checkered road strip
    const checkTex = createCheckeredTexture();
    checkTex.repeat.set(4, 1);
    this.disposables.push(checkTex);

    const lineGeo = new THREE.PlaneGeometry(hw * 2, 3.2);
    lineGeo.rotateX(-Math.PI / 2);
    const lineMat = new THREE.MeshBasicMaterial({ map: checkTex });
    const line = new THREE.Mesh(lineGeo, lineMat);
    line.position.y = 0.04;
    gantry.add(line);
    this.disposables.push(lineGeo, lineMat);

    // Pillar & crossbar frame
    const pillarMat = new THREE.MeshStandardMaterial({
      color: 0x1e2230,
      metalness: 0.65,
      roughness: 0.35,
    });
    const pillarGeo = new THREE.BoxGeometry(1.1, 10.5, 1.4);
    for (const side of [-1, 1]) {
      const p = new THREE.Mesh(pillarGeo, pillarMat);
      p.position.set(side * (hw + 2.2), 5.25, 0);
      p.castShadow = true;
      gantry.add(p);
    }

    const beamGeo = new THREE.BoxGeometry((hw + 2.8) * 2, 2.2, 1.6);
    const beam = new THREE.Mesh(beamGeo, pillarMat);
    beam.position.set(0, 10.2, 0);
    beam.castShadow = true;
    gantry.add(beam);

    // Banner sign on beam
    const bannerGeo = new THREE.PlaneGeometry(hw * 1.6, 1.5);
    const bannerMat = new THREE.MeshBasicMaterial({ map: checkTex, side: THREE.DoubleSide });
    const bannerF = new THREE.Mesh(bannerGeo, bannerMat);
    bannerF.position.set(0, 10.2, -0.84);
    const bannerB = new THREE.Mesh(bannerGeo, bannerMat);
    bannerB.position.set(0, 10.2, 0.84);
    gantry.add(bannerF, bannerB);

    // Glowing accent bar under gantry
    const neonBarGeo = new THREE.BoxGeometry((hw + 2) * 2, 0.28, 0.35);
    const neonBarMat = new THREE.MeshBasicMaterial({ color: theme.neonAccent });
    const neonBar = new THREE.Mesh(neonBarGeo, neonBarMat);
    neonBar.position.set(0, 9.0, 0);
    gantry.add(neonBar);

    this.group.add(gantry);
    this.disposables.push(pillarMat, pillarGeo, beamGeo, bannerGeo, bannerMat, neonBarGeo, neonBarMat);
  }

  private buildSceneryProps(track: TrackData, theme: ThemePalette): void {
    const samples = track.samples;
    const hw = track.halfWidth;
    const dummy = new THREE.Object3D();

    const poleMat = new THREE.MeshStandardMaterial({ color: 0x262c3a, metalness: 0.6, roughness: 0.4 });
    const lampMat = new THREE.MeshBasicMaterial({
      color: theme.streetLightsOn ? theme.neonAccent : 0xdde5ef,
    });
    const archNeonMat = new THREE.MeshBasicMaterial({ color: theme.neonSecondary });
    this.disposables.push(poleMat, lampMat, archNeonMat);

    // Trackside lamp posts via InstancedMesh (capped for fast rendering on 3-8km tracks)
    const lampStride = Math.max(8, Math.floor(samples.length / 56));
    const lampIndices: number[] = [];
    for (let i = 0; i < samples.length; i += lampStride) {
      lampIndices.push(i);
    }
    const poleGeo = new THREE.CylinderGeometry(0.14, 0.2, 8.5, 6);
    const headGeo = new THREE.BoxGeometry(1.6, 0.24, 0.45);
    const poleInst = new THREE.InstancedMesh(poleGeo, poleMat, lampIndices.length);
    const headInst = new THREE.InstancedMesh(headGeo, lampMat, lampIndices.length);
    this.disposables.push(poleGeo, headGeo);

    lampIndices.forEach((sampleIdx, idx) => {
      const s = samples[sampleIdx];
      const side = idx % 2 === 0 ? 1 : -1;
      const px = s.x + s.nx * side * (hw + 3.2);
      const pz = s.z + s.nz * side * (hw + 3.2);
      const yaw = Math.atan2(s.tx, s.tz);

      dummy.position.set(px, 4.25, pz);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poleInst.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(px - s.nx * side * 0.7, 8.4, pz - s.nz * side * 0.7);
      dummy.updateMatrix();
      headInst.setMatrixAt(idx, dummy.matrix);
    });
    poleInst.instanceMatrix.needsUpdate = true;
    headInst.instanceMatrix.needsUpdate = true;
    this.group.add(poleInst, headInst);

    // Deterministic seeded scenery props using InstancedMesh (~4 draw calls instead of 250+)
    let seed = 1337;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    const placements: Array<{ px: number; pz: number; yaw: number; r1: number; r2: number; r3: number; r4: number }> = [];
    const clearance = hw + 11.0;
    const sceneryStride = Math.max(4, Math.floor(samples.length / 96));
    for (let i = 0; i < samples.length; i += sceneryStride) {
      const s = samples[i];
      for (const side of [-1, 1]) {
        const dist = hw + 13 + rand() * 38;
        const px = s.x + s.nx * side * dist + (rand() - 0.5) * 8;
        const pz = s.z + s.nz * side * dist + (rand() - 0.5) * 8;
        const r1 = rand();
        const r2 = rand();
        const r3 = rand();
        const r4 = rand();
        if (!isClearOfTrack(track, px, pz, clearance)) continue;
        placements.push({ px, pz, yaw: Math.atan2(s.tx, s.tz), r1, r2, r3, r4 });
      }
    }

    if (placements.length === 0) return;

    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x6b4423, roughness: 0.9 });
    const leafColor =
      theme.propStyle === 'coastal'
        ? 0x2d9b4e
        : theme.propStyle === 'arctic'
          ? 0xd6eef7
          : 0x247a37;
    const leafMat = new THREE.MeshStandardMaterial({ color: leafColor, roughness: 0.75 });
    const winMatA = new THREE.MeshBasicMaterial({ color: theme.neonAccent });
    const winMatB = new THREE.MeshBasicMaterial({ color: theme.neonSecondary });
    this.disposables.push(trunkMat, leafMat, winMatA, winMatB);

    if (theme.propStyle === 'cyber') {
      const unitBox = new THREE.BoxGeometry(1, 1, 1);
      const bMat = new THREE.MeshStandardMaterial({ color: 0x161830, roughness: 0.5, metalness: 0.4 });
      const bInst = new THREE.InstancedMesh(unitBox, bMat, placements.length);
      const rimAInst = new THREE.InstancedMesh(unitBox, winMatA, placements.length);
      const rimBInst = new THREE.InstancedMesh(unitBox, winMatB, placements.length);
      let countA = 0;
      let countB = 0;

      placements.forEach((p, idx) => {
        const w = 7 + p.r1 * 11;
        const d = 7 + p.r2 * 11;
        const h = 16 + p.r3 * 44;

        dummy.position.set(p.px, h / 2, p.pz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(w, h, d);
        dummy.updateMatrix();
        bInst.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(p.px, h - 0.4, p.pz);
        dummy.scale.set(w + 0.35, 0.55, d + 0.35);
        dummy.updateMatrix();
        if (p.r4 > 0.5) {
          rimAInst.setMatrixAt(countA++, dummy.matrix);
        } else {
          rimBInst.setMatrixAt(countB++, dummy.matrix);
        }
      });

      rimAInst.count = countA;
      rimBInst.count = countB;
      bInst.instanceMatrix.needsUpdate = true;
      rimAInst.instanceMatrix.needsUpdate = true;
      rimBInst.instanceMatrix.needsUpdate = true;
      this.group.add(bInst, rimAInst, rimBInst);
      this.disposables.push(unitBox, bMat);
    } else if (theme.propStyle === 'coastal') {
      const tGeo = new THREE.CylinderGeometry(0.24, 0.42, 1, 6);
      const fGeo = new THREE.ConeGeometry(3.4, 2.2, 6);
      const tInst = new THREE.InstancedMesh(tGeo, trunkMat, placements.length);
      const fInst = new THREE.InstancedMesh(fGeo, leafMat, placements.length);

      placements.forEach((p, idx) => {
        const h = 9 + p.r1 * 6;
        dummy.position.set(p.px, h / 2, p.pz);
        dummy.rotation.set(0, 0, (p.r2 - 0.5) * 0.22);
        dummy.scale.set(1, h, 1);
        dummy.updateMatrix();
        tInst.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(p.px, h + 0.4, p.pz);
        dummy.rotation.set(0, p.r3 * Math.PI, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        fInst.setMatrixAt(idx, dummy.matrix);
      });

      tInst.instanceMatrix.needsUpdate = true;
      fInst.instanceMatrix.needsUpdate = true;
      this.group.add(tInst, fInst);
      this.disposables.push(tGeo, fGeo);
    } else if (theme.propStyle === 'arctic') {
      const pineGeo = new THREE.ConeGeometry(1, 1, 6);
      const cryGeo = new THREE.ConeGeometry(2.2, 1, 5);
      const cryMat = new THREE.MeshStandardMaterial({
        color: 0x72efdd,
        emissive: 0x1b9aaa,
        emissiveIntensity: 0.45,
        roughness: 0.2,
        metalness: 0.3,
      });
      const pineInst = new THREE.InstancedMesh(pineGeo, leafMat, placements.length);
      const cryInst = new THREE.InstancedMesh(cryGeo, cryMat, placements.length);
      let pineCount = 0;
      let cryCount = 0;

      placements.forEach((p) => {
        if (p.r1 > 0.45) {
          const h = 8 + p.r2 * 8;
          const r = 2.8 + p.r3 * 1.4;
          dummy.position.set(p.px, h / 2 + 1.2, p.pz);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(r, h, r);
          dummy.updateMatrix();
          pineInst.setMatrixAt(pineCount++, dummy.matrix);
        } else {
          const h = 10 + p.r2 * 16;
          dummy.position.set(p.px, h / 2, p.pz);
          dummy.rotation.set(0, p.r3 * Math.PI, 0);
          dummy.scale.set(1, h, 1);
          dummy.updateMatrix();
          cryInst.setMatrixAt(cryCount++, dummy.matrix);
        }
      });

      pineInst.count = pineCount;
      cryInst.count = cryCount;
      pineInst.instanceMatrix.needsUpdate = true;
      cryInst.instanceMatrix.needsUpdate = true;
      this.group.add(pineInst, cryInst);
      this.disposables.push(pineGeo, cryGeo, cryMat);
    } else {
      // Grand Prix trees & grandstands via InstancedMesh
      const pineGeo = new THREE.ConeGeometry(1, 1, 7);
      const trGeo = new THREE.CylinderGeometry(0.35, 0.45, 2.2, 6);
      const gGeo = new THREE.BoxGeometry(14, 7, 6);
      const gMat = new THREE.MeshStandardMaterial({ color: 0xe3e7ed, roughness: 0.7 });

      const pineInst = new THREE.InstancedMesh(pineGeo, leafMat, placements.length);
      const trInst = new THREE.InstancedMesh(trGeo, trunkMat, placements.length);
      const standInst = new THREE.InstancedMesh(gGeo, gMat, placements.length);
      let treeCount = 0;
      let standCount = 0;

      placements.forEach((p) => {
        if (p.r1 > 0.2) {
          const h = 7 + p.r2 * 6;
          const r = 2.6 + p.r3 * 1.2;
          dummy.position.set(p.px, h / 2 + 1.6, p.pz);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(r, h, r);
          dummy.updateMatrix();
          pineInst.setMatrixAt(treeCount, dummy.matrix);

          dummy.position.set(p.px, 1.1, p.pz);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          trInst.setMatrixAt(treeCount, dummy.matrix);
          treeCount++;
        } else {
          dummy.position.set(p.px, 3.5, p.pz);
          dummy.rotation.set(0, p.yaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          standInst.setMatrixAt(standCount++, dummy.matrix);
        }
      });

      pineInst.count = treeCount;
      trInst.count = treeCount;
      standInst.count = standCount;
      pineInst.instanceMatrix.needsUpdate = true;
      trInst.instanceMatrix.needsUpdate = true;
      standInst.instanceMatrix.needsUpdate = true;
      this.group.add(pineInst, trInst, standInst);
      this.disposables.push(pineGeo, trGeo, gGeo, gMat);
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
