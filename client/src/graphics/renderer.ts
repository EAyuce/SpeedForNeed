import * as THREE from 'three';
import { THEMES, type ThemePalette } from '../../../shared/themes';
import type { CarKinematics, ThemeId, TrackId } from '../../../shared/types';
import { getTrackData, type TrackData } from '../../../shared/track';
import { CAR_SCALE } from '../../../shared/physicsCollision';
import { createSkyDomeMaterial, updateSkyDomeTheme } from './shaders';
import { TrackSceneBuilder } from './trackMesh';
import { CarVisual } from './carMesh';
import { ParticleSystem } from './particles';

export type CameraMode = 'chase' | 'cockpit' | 'hood' | 'overhead';

export const CAMERA_MODE_LABELS: Record<CameraMode, string> = {
  chase: 'Takip Kamerası',
  cockpit: 'Araç İçi Kamera',
  hood: 'Kaput Kamerası',
  overhead: 'Kuşbakışı',
};

export const CAMERA_MODE_SHORT_LABELS: Record<CameraMode, string> = {
  chase: 'Takip',
  cockpit: 'Araç İçi',
  hood: 'Kaput',
  overhead: 'Kuşbakışı',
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

  private currentTheme: ThemePalette;
  private currentTrack: TrackData;
  private minimapDotScale = 1;
  private cameraMode: CameraMode = 'chase';
  private showDebugOBB = false;
  private showRacingLine = true;
  private shakeIntensity = 0;
  private lobbyOrbitAngle = 0;
  private smoothCamPos = new THREE.Vector3(0, 12, -25);
  private smoothCamLook = new THREE.Vector3(0, 2, 0);
  private readonly cockpitEye = new THREE.Vector3();
  private readonly cockpitLook = new THREE.Vector3();
  private readonly cockpitUp = new THREE.Vector3(0, 1, 0);

  constructor(canvas: HTMLCanvasElement, initialTheme: ThemeId, initialTrack: TrackId) {
    this.currentTheme = THEMES[initialTheme];
    this.currentTrack = getTrackData(initialTrack);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(
      this.currentTheme.fogColor,
      this.currentTheme.fogNear,
      this.currentTheme.fogFar
    );

    // Main Perspective Camera (sees Layer 0 — close near plane for cockpit & extended far plane for 1.5km F1 straights!)
    this.camera = new THREE.PerspectiveCamera(64, window.innerWidth / window.innerHeight, 0.15, 2600);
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

    this.rebuildWorld(initialTheme, initialTrack);
    window.addEventListener('resize', this.handleResize);
  }

  private handleResize = (): void => {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  };

  public rebuildWorld(themeId: ThemeId, trackId: TrackId): void {
    this.currentTheme = THEMES[themeId];
    this.currentTrack = getTrackData(trackId);

    // Update sky shader, fog & lighting (extended visibility for real-scale straights)
    updateSkyDomeTheme(this.skyMat, this.currentTheme);
    this.scene.fog = new THREE.Fog(
      this.currentTheme.fogColor,
      this.currentTheme.fogNear * 1.8,
      this.currentTheme.fogFar * 2.1
    );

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
    this.minimapDotScale = Math.max(1, span / 170);
    this.minimapCamera.left = -span;
    this.minimapCamera.right = span;
    this.minimapCamera.top = span;
    this.minimapCamera.bottom = -span;
    this.minimapCamera.position.set(cx, 120, cz);
    this.minimapCamera.lookAt(cx, 0, cz);
    this.minimapCamera.updateProjectionMatrix();

    // Sync car headlight, underglow & minimap dot scale with active track/theme
    for (const car of this.cars.values()) {
      car.setLightingState(this.currentTheme.headlightsOn, this.currentTheme.underglowOn);
      car.setMinimapDotScale(this.minimapDotScale);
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
      visual.setMinimapDotScale(this.minimapDotScale);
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
    const order: CameraMode[] = ['chase', 'cockpit', 'hood', 'overhead'];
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
        16 + Math.sin(this.lobbyOrbitAngle * 0.7) * 3,
        start.z + Math.sin(this.lobbyOrbitAngle) * radius
      );
      this.camera.lookAt(start.x, 3.5, start.z);
      this.skyMesh.position.copy(this.camera.position);
      this.updateDirectionalShadowAnchor(start.x, start.z);
    } else {
      const cockpitVisual = activeCockpitId ? (this.cars.get(activeCockpitId) ?? null) : null;
      this.updateRaceCamera(dt, localCar, cockpitVisual);
      this.skyMesh.position.copy(this.camera.position);
      this.updateDirectionalShadowAnchor(localCar.x, localCar.z);
    }

    const w = window.innerWidth;
    const h = window.innerHeight;

    // 1. Primary Full-Screen Perspective Viewport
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

  private updateDirectionalShadowAnchor(ax: number, az: number): void {
    const [sx, sy, sz] = this.currentTheme.sunDirection;
    const dist = 125;
    this.dirLight.position.set(ax + sx * dist, Math.max(40, sy * dist), az + sz * dist);
    this.dirLight.target.position.set(ax, 0, az);
    this.dirLight.target.updateMatrixWorld();
  }

  private updateRaceCamera(dt: number, car: CarKinematics, cockpitVisual: CarVisual | null): void {
    const fwdX = Math.sin(car.yaw);
    const fwdZ = Math.cos(car.yaw);

    // Dynamic FOV boost with F1 speed (0..355 km/h) & ERS deploy
    const speedRatio = Math.min(1, Math.abs(car.speed) / 96);
    const targetFov =
      this.cameraMode === 'overhead'
        ? 54
        : this.cameraMode === 'cockpit'
          ? 68 + speedRatio * 10 + (car.isNitro ? 4 : 0)
          : 62 + speedRatio * 15 + (car.isNitro ? 5 : 0);
    this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 6);
    this.camera.updateProjectionMatrix();

    let desiredPos: THREE.Vector3;
    let desiredLook: THREE.Vector3;
    let shakeScale = 1.0;

    if (this.cameraMode === 'cockpit' && cockpitVisual) {
      cockpitVisual.getCockpitCameraPose(this.cockpitEye, this.cockpitLook, this.cockpitUp);
      this.smoothCamPos.copy(this.cockpitEye);
      this.smoothCamLook.copy(this.cockpitLook);
      this.camera.up.copy(this.cockpitUp);
      shakeScale = 0.25;
    } else if (this.cameraMode === 'hood') {
      this.camera.up.set(0, 1, 0);
      const hoodZ = 0.92 * CAR_SCALE;
      const hoodY = 1.32 * CAR_SCALE;
      desiredPos = new THREE.Vector3(car.x + fwdX * hoodZ, hoodY, car.z + fwdZ * hoodZ);
      desiredLook = new THREE.Vector3(car.x + fwdX * 28, 1.05 * CAR_SCALE, car.z + fwdZ * 28);
      this.smoothCamPos.copy(desiredPos);
      this.smoothCamLook.copy(desiredLook);
    } else if (this.cameraMode === 'overhead') {
      this.camera.up.set(0, 1, 0);
      desiredPos = new THREE.Vector3(car.x - fwdX * 14, 34, car.z - fwdZ * 14);
      desiredLook = new THREE.Vector3(car.x + fwdX * 10, 0, car.z + fwdZ * 10);
      const t = 1 - Math.exp(-dt * 8);
      this.smoothCamPos.lerp(desiredPos, t);
      this.smoothCamLook.lerp(desiredLook, t);
    } else {
      // Dynamic Chase Camera
      this.camera.up.set(0, 1, 0);
      const backDist = 9.4 + speedRatio * 1.8 + (car.isNitro ? 1.1 : 0);
      desiredPos = new THREE.Vector3(car.x - fwdX * backDist, 4.25 + speedRatio * 0.4, car.z - fwdZ * backDist);
      desiredLook = new THREE.Vector3(car.x + fwdX * 10, 1.45, car.z + fwdZ * 10);
      const tPos = 1 - Math.exp(-dt * 8.5);
      const tLook = 1 - Math.exp(-dt * 12);
      this.smoothCamPos.lerp(desiredPos, tPos);
      this.smoothCamLook.lerp(desiredLook, tLook);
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
