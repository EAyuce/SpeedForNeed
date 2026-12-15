import * as THREE from 'three';
import { THEMES, type ThemePalette } from '../../../shared/themes';
import type { CarKinematics, ThemeId, TrackId } from '../../../shared/types';
import { findClosestPointOnTrack, getTrackData, type TrackData } from '../../../shared/track';
import { CAR_SCALE } from '../../../shared/physicsCollision';
import { createSkyDomeMaterial, updateSkyDomeTheme } from './shaders';
import { TrackSceneBuilder } from './trackMesh';
import { CarVisual } from './carMesh';
import { ParticleSystem } from './particles';

export type CameraMode = 'chase' | 'cockpit' | 'hood';

export const CAMERA_MODE_LABELS: Record<CameraMode, string> = {
  chase: 'Takip Kamerası',
  cockpit: 'Araç İçi Kamera',
  hood: 'Kaput Kamerası',
};

export const CAMERA_MODE_SHORT_LABELS: Record<CameraMode, string> = {
  chase: 'Takip',
  cockpit: 'Araç İçi',
  hood: 'Kaput',
};

export class GameRenderer {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly minimapCamera: THREE.OrthographicCamera;
  public readonly particles: ParticleSystem;

  private readonly skyMat: THREE.ShaderMaterial;
  private readonly skyMesh: THREE.Mesh;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly dirLight: THREE.DirectionalLight;
  private readonly trackBuilder = new TrackSceneBuilder();
  private readonly cars = new Map<string, CarVisual>();
  private readonly rainLines: THREE.LineSegments;
  private readonly rainPositions: Float32Array;
  private readonly rainOffsets: Float32Array;
  private readonly rainMat: THREE.LineBasicMaterial;
  private readonly rainCount = 1350;
  private minimapBackdrop: THREE.Mesh | null = null;

  private currentTheme: ThemePalette;
  private currentTrack: TrackData;
  private minimapDotScale = 1;
  private cameraMode: CameraMode = 'chase';
  private showDebugOBB = false;
  private showRacingLine = true;
  private shakeIntensity = 0;
  private lobbyOrbitAngle = 0;
  private tunnelLightBlend = 0;
  private lastCameraSampleIndex: number | undefined = undefined;
  private smoothCamPos = new THREE.Vector3(0, 12, -25);
  private smoothCamLook = new THREE.Vector3(0, 2, 0);
  private readonly desiredCamPos = new THREE.Vector3();
  private readonly desiredCamLook = new THREE.Vector3();
  private readonly cockpitEye = new THREE.Vector3();
  private readonly cockpitLook = new THREE.Vector3();
  private readonly cockpitUp = new THREE.Vector3(0, 1, 0);
  private readonly cockpitRight = new THREE.Vector3();
  private cockpitSwayX = 0;
  private cockpitApexYaw = 0;

  constructor(canvas: HTMLCanvasElement, initialTheme: ThemeId, initialTrack: TrackId) {
    this.currentTheme = THEMES[initialTheme] ?? THEMES.night;
    this.currentTrack = getTrackData(initialTrack, this.currentTheme.id);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // Update shadow map strictly ONCE per frame on the main pass (never during minimap pass!)
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(
      this.currentTheme.fogColor,
      this.currentTheme.fogNear,
      this.currentTheme.fogFar
    );

    // Main Perspective Camera (sees Layer 0 — tight 0.08m near plane for zero cockpit clipping & 3200m far plane for 3D clouds!)
    this.camera = new THREE.PerspectiveCamera(64, window.innerWidth / window.innerHeight, 0.08, 3200);
    this.camera.layers.set(0);

    // Secondary Orthographic Mini-Map Camera (sees Layer 1 — crisp GPU mini-map!)
    this.minimapCamera = new THREE.OrthographicCamera(-160, 160, 160, -160, 1, 300);
    this.minimapCamera.layers.set(1);
    this.minimapCamera.up.set(0, 0, -1);

    // Custom GLSL Sky Dome
    this.skyMat = createSkyDomeMaterial(this.currentTheme);
    this.skyMesh = new THREE.Mesh(new THREE.SphereGeometry(2100, 32, 20), this.skyMat);
    this.scene.add(this.skyMesh);

    // Lighting Rig
    this.hemiLight = new THREE.HemisphereLight(
      this.currentTheme.hemiSky,
      this.currentTheme.hemiGround,
      this.currentTheme.hemiIntensity
    );
    this.scene.add(this.hemiLight);

    this.dirLight = new THREE.DirectionalLight(
      this.currentTheme.dirColor,
      this.currentTheme.dirIntensity
    );
    this.dirLight.castShadow = true;
    this.dirLight.shadow.mapSize.set(1024, 1024);
    this.dirLight.shadow.camera.near = 10;
    this.dirLight.shadow.camera.far = 280;
    const d = 90;
    this.dirLight.shadow.camera.left = -d;
    this.dirLight.shadow.camera.right = d;
    this.dirLight.shadow.camera.top = d;
    this.dirLight.shadow.camera.bottom = -d;
    this.dirLight.shadow.bias = -0.0006;
    this.scene.add(this.dirLight);
    this.scene.add(this.dirLight.target);

    // Track & Particle System
    this.scene.add(this.trackBuilder.group);
    this.particles = new ParticleSystem();
    this.scene.add(this.particles.points);

    // 3D Camera-Following Rain Streaks System (Morning Rain & Night Rain!)
    this.rainPositions = new Float32Array(this.rainCount * 6);
    this.rainOffsets = new Float32Array(this.rainCount * 3);
    for (let i = 0; i < this.rainCount; i++) {
      this.rainOffsets[i * 3] = (Math.random() - 0.5) * 90;
      this.rainOffsets[i * 3 + 1] = Math.random() * 34;
      this.rainOffsets[i * 3 + 2] = (Math.random() - 0.5) * 90;
    }
    const rainGeo = new THREE.BufferGeometry();
    const rainAttr = new THREE.BufferAttribute(this.rainPositions, 3);
    rainAttr.setUsage(THREE.DynamicDrawUsage);
    rainGeo.setAttribute('position', rainAttr);
    this.rainMat = new THREE.LineBasicMaterial({
      color: 0xcce8ff,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    this.rainLines = new THREE.LineSegments(rainGeo, this.rainMat);
    this.rainLines.frustumCulled = false;
    this.rainLines.visible = false;
    this.scene.add(this.rainLines);

    this.rebuildWorld(initialTheme, initialTrack);
    window.addEventListener('resize', this.handleResize);
  }

  private handleResize = (): void => {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  };

  public rebuildWorld(themeId: ThemeId, trackId: TrackId): void {
    this.currentTheme = THEMES[themeId] ?? THEMES.night;
    this.currentTrack = getTrackData(trackId, this.currentTheme.id);
    this.tunnelLightBlend = 0;
    this.lastCameraSampleIndex = undefined;

    // Update sky shader, fog, exposure & lighting
    updateSkyDomeTheme(this.skyMat, this.currentTheme);
    this.renderer.toneMappingExposure = this.currentTheme.isNight
      ? this.currentTheme.isRainy
        ? 1.08
        : 1.14
      : this.currentTheme.isRainy
        ? 0.96
        : 1.06;

    this.scene.fog = new THREE.Fog(
      this.currentTheme.fogColor,
      this.currentTheme.fogNear * 1.65,
      this.currentTheme.fogFar * 2.0
    );

    this.rainLines.visible = this.currentTheme.isRainy;
    this.rainMat.color.setHex(this.currentTheme.isNight ? 0xb6dcff : 0xdbe7f2);
    this.rainMat.opacity = this.currentTheme.isNight ? 0.48 : 0.38;

    this.hemiLight.color.setHex(this.currentTheme.hemiSky);
    this.hemiLight.groundColor.setHex(this.currentTheme.hemiGround);
    this.hemiLight.intensity = this.currentTheme.hemiIntensity;

    this.dirLight.color.setHex(this.currentTheme.dirColor);
    this.dirLight.intensity = this.currentTheme.dirIntensity;

    // Rebuild procedural track & themed scenery
    this.trackBuilder.build(this.currentTrack, this.currentTheme);

    // Fit orthographic minimap camera to track bounds & scale car dots proportionally
    const b = this.currentTrack.bounds;
    const cx = (b.minX + b.maxX) / 2;
    const cz = (b.minZ + b.maxZ) / 2;
    const span = Math.max(b.maxX - b.minX, b.maxZ - b.minZ) * 0.54;
    const maxElev = this.currentTrack.maxElevation;
    this.minimapDotScale = Math.max(0.85, span / 150);
    this.minimapCamera.left = -span;
    this.minimapCamera.right = span;
    this.minimapCamera.top = span;
    this.minimapCamera.bottom = -span;
    this.minimapCamera.position.set(cx, maxElev + 120, cz);
    this.minimapCamera.lookAt(cx, maxElev, cz);
    this.minimapCamera.updateProjectionMatrix();

    // Rounded dark glass backdrop rendered BEHIND minimap road & car dots (Layer 1)
    if (this.minimapBackdrop) {
      this.scene.remove(this.minimapBackdrop);
      this.minimapBackdrop.geometry.dispose();
      (this.minimapBackdrop.material as THREE.Material).dispose();
      this.minimapBackdrop = null;
    }
    const r = span * 0.155;
    const s = span;
    const bgShape = new THREE.Shape();
    bgShape.moveTo(-s + r, -s);
    bgShape.lineTo(s - r, -s);
    bgShape.quadraticCurveTo(s, -s, s, -s + r);
    bgShape.lineTo(s, s - r);
    bgShape.quadraticCurveTo(s, s, s - r, s);
    bgShape.lineTo(-s + r, s);
    bgShape.quadraticCurveTo(-s, s, -s, s - r);
    bgShape.lineTo(-s, -s + r);
    bgShape.quadraticCurveTo(-s, -s, -s + r, -s);
    const bgGeo = new THREE.ShapeGeometry(bgShape, 10);
    bgGeo.rotateX(-Math.PI / 2);
    const bgMat = new THREE.MeshBasicMaterial({
      color: 0x070c18,
      transparent: true,
      opacity: 0.84,
      depthWrite: false,
      toneMapped: false,
    });
    this.minimapBackdrop = new THREE.Mesh(bgGeo, bgMat);
    this.minimapBackdrop.position.set(cx, maxElev + 14, cz);
    this.minimapBackdrop.renderOrder = 0;
    this.minimapBackdrop.layers.set(1);
    this.scene.add(this.minimapBackdrop);

    // Sync car headlight, underglow, rain wipers & minimap dot scale with active track/theme
    for (const car of this.cars.values()) {
      car.setLightingState(this.currentTheme.headlightsOn, this.currentTheme.underglowOn);
      car.setWeatherState(this.currentTheme.isRainy);
      car.setMinimapDotScale(this.minimapDotScale, maxElev);
    }
  }

  public syncCar(
    id: string,
    name: string,
    color: string,
    isLocal: boolean,
    state: CarKinematics,
    timeSec: number,
    isColliding = false
  ): CarVisual {
    let visual = this.cars.get(id);
    if (!visual) {
      visual = new CarVisual(name, color, isLocal);
      visual.setLightingState(this.currentTheme.headlightsOn, this.currentTheme.underglowOn);
      visual.setWeatherState(this.currentTheme.isRainy);
      visual.setMinimapDotScale(this.minimapDotScale, this.currentTrack.maxElevation);
      this.scene.add(visual.root);
      this.cars.set(id, visual);
    } else {
      visual.setProfile(name, color);
    }

    visual.setDebugOBB(this.showDebugOBB, isColliding);
    visual.updateFromState(state, timeSec);
    return visual;
  }

  public pruneCars(activeIds: Set<string>): void {
    for (const [id, car] of this.cars.entries()) {
      if (!activeIds.has(id)) {
        this.scene.remove(car.root);
        car.dispose();
        this.cars.delete(id);
      }
    }
  }

  public cycleCameraMode(): CameraMode {
    const order: CameraMode[] = ['chase', 'cockpit', 'hood'];
    this.cameraMode = order[(order.indexOf(this.cameraMode) + 1) % order.length];
    return this.cameraMode;
  }

  public getCameraMode(): CameraMode {
    return this.cameraMode;
  }

  public toggleDebugOBB(): boolean {
    this.showDebugOBB = !this.showDebugOBB;
    return this.showDebugOBB;
  }

  public toggleRacingLine(): boolean {
    this.showRacingLine = !this.showRacingLine;
    return this.showRacingLine;
  }

  public triggerShake(amount: number): void {
    this.shakeIntensity = Math.min(1.4, Math.max(this.shakeIntensity, amount));
  }

  public renderFrame(
    dt: number,
    timeSec: number,
    localCar: CarKinematics | null,
    isLobby: boolean,
    showMinimap: boolean,
    cameraTargetId: string | null = null
  ): void {
    this.skyMat.uniforms.uTime.value = timeSec;
    this.particles.update(dt);
    this.trackBuilder.updateRacingLine(
      localCar ? localCar.speed : 0,
      !isLobby && this.showRacingLine
    );

    const activeCockpitId = !isLobby && this.cameraMode === 'cockpit' ? cameraTargetId : null;
    for (const [id, car] of this.cars.entries()) {
      car.setCockpitView(id === activeCockpitId);
    }

    if (isLobby || !localCar) {
      // Smooth cinematic orbit around the start gantry in lobby
      this.lobbyOrbitAngle += dt * 0.22;
      const start = this.currentTrack.samples[0];
      const radius = 38;
      this.camera.fov = 58;
      this.camera.updateProjectionMatrix();
      this.camera.up.set(0, 1, 0);
      this.camera.position.set(
        start.x + Math.cos(this.lobbyOrbitAngle) * radius,
        start.y + 16 + Math.sin(this.lobbyOrbitAngle * 0.7) * 3,
        start.z + Math.sin(this.lobbyOrbitAngle) * radius
      );
      this.camera.lookAt(start.x, start.y + 3.5, start.z);
      this.skyMesh.position.copy(this.camera.position);
      this.updateDirectionalShadowAnchor(start.x, start.y, start.z);
    } else {
      const cockpitVisual = activeCockpitId ? (this.cars.get(activeCockpitId) ?? null) : null;
      this.updateRaceCamera(dt, localCar, cockpitVisual);
      this.skyMesh.position.copy(this.camera.position);
      this.updateDirectionalShadowAnchor(localCar.x, localCar.y ?? 0, localCar.z);
    }

    let inRoofedTunnel = false;
    let inClosedTunnel = false;
    if (!isLobby && localCar) {
      const closest = findClosestPointOnTrack(
        this.currentTrack,
        localCar.x,
        localCar.z,
        this.lastCameraSampleIndex
      );
      this.lastCameraSampleIndex = closest.sampleIndex;
      inRoofedTunnel = closest.inTunnel;
      inClosedTunnel = closest.inTunnel && this.currentTrack.tunnelOpenSide === 'none';
    }

    // Smoothly block outdoor sunlight/skylight inside fully enclosed tunnels (e.g. Monaco Tunnel Louis II)
    const targetTunnelBlend = inClosedTunnel ? 1 : 0;
    this.tunnelLightBlend += (targetTunnelBlend - this.tunnelLightBlend) * Math.min(1, dt * 8);
    const dirScale = 1 - this.tunnelLightBlend * (this.currentTheme.isNight ? 0.65 : 0.88);
    const hemiScale = 1 - this.tunnelLightBlend * (this.currentTheme.isNight ? 0.45 : 0.62);
    this.dirLight.intensity = this.currentTheme.dirIntensity * dirScale;
    this.hemiLight.intensity = this.currentTheme.hemiIntensity * hemiScale;

    this.updateRainSystem(dt, this.camera.position, inRoofedTunnel);

    const w = window.innerWidth;
    const h = window.innerHeight;

    // 1. Primary Full-Screen Perspective Viewport (Single shadow-map refresh per frame)
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, w, h);
    this.renderer.render(this.scene, this.camera);

    // 2. Secondary Orthographic Mini-Map Viewport (Bottom-Left)
    if (showMinimap && !isLobby) {
      const mapSize = Math.max(148, Math.min(200, Math.floor(Math.min(w, h) * 0.23)));
      const pad = 20;
      this.renderer.setScissorTest(true);
      this.renderer.setViewport(pad, pad, mapSize, mapSize);
      this.renderer.setScissor(pad, pad, mapSize, mapSize);
      this.renderer.autoClear = false;
      this.renderer.clearDepth();
      this.renderer.render(this.scene, this.minimapCamera);
      this.renderer.autoClear = true;
      this.renderer.setScissorTest(false);
    }
  }

  private updateRainSystem(dt: number, anchor: THREE.Vector3, inTunnel = false): void {
    if (!this.currentTheme.isRainy || inTunnel) {
      this.rainLines.visible = false;
      return;
    }
    this.rainLines.visible = true;

    const fallSpeed = 34 + this.currentTheme.rainIntensity * 14;
    const windX = 5.5;
    const windZ = 3.2;
    const streakLen = 0.042;
    const boxXZ = 90;
    const halfXZ = boxXZ * 0.5;
    const boxY = 34;

    const pos = this.rainPositions;
    const off = this.rainOffsets;

    for (let i = 0; i < this.rainCount; i++) {
      const i3 = i * 3;
      off[i3] += windX * dt;
      off[i3 + 1] -= fallSpeed * dt;
      off[i3 + 2] += windZ * dt;

      if (off[i3 + 1] < -6) {
        off[i3 + 1] += boxY;
        off[i3] = (Math.random() - 0.5) * boxXZ;
        off[i3 + 2] = (Math.random() - 0.5) * boxXZ;
      }
      if (off[i3] > halfXZ) off[i3] -= boxXZ;
      if (off[i3] < -halfXZ) off[i3] += boxXZ;
      if (off[i3 + 2] > halfXZ) off[i3 + 2] -= boxXZ;
      if (off[i3 + 2] < -halfXZ) off[i3 + 2] += boxXZ;

      const x0 = anchor.x + off[i3];
      const y0 = anchor.y + off[i3 + 1];
      const z0 = anchor.z + off[i3 + 2];

      const i6 = i * 6;
      pos[i6] = x0;
      pos[i6 + 1] = y0;
      pos[i6 + 2] = z0;
      pos[i6 + 3] = x0 - windX * streakLen;
      pos[i6 + 4] = y0 + fallSpeed * streakLen;
      pos[i6 + 5] = z0 - windZ * streakLen;
    }

    (this.rainLines.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }

  private updateDirectionalShadowAnchor(ax: number, ay: number, az: number): void {
    const [sx, sy, sz] = this.currentTheme.sunDirection;
    const dist = 125;
    this.dirLight.position.set(ax + sx * dist, ay + Math.max(40, sy * dist), az + sz * dist);
    this.dirLight.target.position.set(ax, ay, az);
    this.dirLight.target.updateMatrixWorld();
  }

  private updateRaceCamera(dt: number, car: CarKinematics, cockpitVisual: CarVisual | null): void {
    const fwdX = Math.sin(car.yaw);
    const fwdZ = Math.cos(car.yaw);
    const carY = car.y ?? 0;
    const slope = car.slope ?? 0;

    // Dynamic FOV boost with F1 speed (0..355 km/h) & ERS deploy
    const speedRatio = Math.min(1, Math.abs(car.speed) / 96);
    const targetFov =
      this.cameraMode === 'cockpit'
        ? 66 + speedRatio * 9 + (car.isNitro ? 4 : 0)
        : 62 + speedRatio * 15 + (car.isNitro ? 5 : 0);
    if (Math.abs(targetFov - this.camera.fov) > 0.02) {
      this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 6);
      this.camera.updateProjectionMatrix();
    }

    let shakeScale = 1.0;

    if (this.cameraMode === 'cockpit' && cockpitVisual) {
      cockpitVisual.getCockpitCameraPose(this.cockpitEye, this.cockpitLook, this.cockpitUp);

      // Subtle G-force driver head sway & corner apex look-ahead for visceral cockpit feel
      const targetSway = Math.max(-0.045, Math.min(0.045, -car.latG * 0.014));
      const targetApex = car.steerAngle * (1.2 + speedRatio * 1.4);
      const headLerp = 1 - Math.exp(-dt * 9);
      this.cockpitSwayX += (targetSway - this.cockpitSwayX) * headLerp;
      this.cockpitApexYaw += (targetApex - this.cockpitApexYaw) * headLerp;

      this.cockpitRight.set(-fwdZ, 0, fwdX);
      this.cockpitEye.addScaledVector(this.cockpitRight, this.cockpitSwayX);
      this.cockpitLook.addScaledVector(this.cockpitRight, -this.cockpitApexYaw);

      this.smoothCamPos.copy(this.cockpitEye);
      this.smoothCamLook.copy(this.cockpitLook);
      this.camera.up.copy(this.cockpitUp);
      shakeScale = 0.22;
    } else if (this.cameraMode === 'hood') {
      this.camera.up.set(0, 1, 0);
      const hoodZ = 0.92 * CAR_SCALE;
      const hoodY = 1.32 * CAR_SCALE;
      this.desiredCamPos.set(
        car.x + fwdX * hoodZ,
        carY + hoodY + slope * hoodZ,
        car.z + fwdZ * hoodZ
      );
      this.desiredCamLook.set(
        car.x + fwdX * 28,
        carY + 1.05 * CAR_SCALE + slope * 28,
        car.z + fwdZ * 28
      );
      this.smoothCamPos.copy(this.desiredCamPos);
      this.smoothCamLook.copy(this.desiredCamLook);
    } else {
      // Dynamic Chase Camera (follows 3D elevation & slope, stays cleanly below 7.6m tunnel roof!)
      this.camera.up.set(0, 1, 0);
      const backDist = 9.4 + speedRatio * 1.8 + (car.isNitro ? 1.1 : 0);
      const camHeightOffset = Math.min(5.2, Math.max(3.2, 4.25 + speedRatio * 0.4 - slope * backDist * 0.55));
      this.desiredCamPos.set(
        car.x - fwdX * backDist,
        carY + camHeightOffset,
        car.z - fwdZ * backDist
      );
      this.desiredCamLook.set(
        car.x + fwdX * 10,
        carY + 1.45 + slope * 10,
        car.z + fwdZ * 10
      );
      const tPos = 1 - Math.exp(-dt * 8.5);
      const tLook = 1 - Math.exp(-dt * 12);
      this.smoothCamPos.lerp(this.desiredCamPos, tPos);
      this.smoothCamLook.lerp(this.desiredCamLook, tLook);
    }

    // Apply collision camera shake
    let shakeX = 0;
    let shakeY = 0;
    if (this.shakeIntensity > 0.01) {
      shakeX = (Math.random() - 0.5) * this.shakeIntensity * 0.9 * shakeScale;
      shakeY = (Math.random() - 0.5) * this.shakeIntensity * 0.7 * shakeScale;
      this.shakeIntensity *= Math.exp(-dt * 9);
    } else {
      this.shakeIntensity = 0;
    }

    this.camera.position.set(
      this.smoothCamPos.x + shakeX,
      this.smoothCamPos.y + shakeY,
      this.smoothCamPos.z
    );
    this.camera.lookAt(this.smoothCamLook);
  }
}
