import * as THREE from 'three';
import type { CarKinematics } from '../../../shared/types';
import { createPoseMatrix, worldToLocalVelocity } from '../../../shared/mathMatrix';
import { createNitroFlameMaterial } from './shaders';

// Physical car dimensions shared with OBB collision engine
export const CAR_HALF_WIDTH = 1.08;
export const CAR_HALF_LENGTH = 2.32;

export class CarVisual {
  public readonly root: THREE.Group;
  private readonly chassisGroup: THREE.Group;
  private readonly frontWheelPivots: THREE.Group[] = [];
  private readonly wheelMeshes: THREE.Object3D[] = [];
  private readonly bodyMat: THREE.MeshStandardMaterial;
  private readonly brakeLightMat: THREE.MeshStandardMaterial;
  private readonly headlightMat: THREE.MeshStandardMaterial;
  private readonly underglowMat: THREE.MeshBasicMaterial;
  private readonly underglowMesh: THREE.Mesh;
  private readonly nitroMat: THREE.ShaderMaterial;
  private readonly spotLights: THREE.SpotLight[] = [];
  private readonly obbDebugMesh: THREE.LineSegments;
  private readonly velArrow: THREE.ArrowHelper;
  private readonly nameSprite: THREE.Sprite;
  private readonly minimapDot: THREE.Mesh;

  private currentName: string;
  private currentColor: string;
  private isLocal: boolean;

  constructor(name: string, colorHex: string, isLocal: boolean) {
    this.currentName = name;
    this.currentColor = colorHex;
    this.isLocal = isLocal;

    this.root = new THREE.Group();
    this.chassisGroup = new THREE.Group();
    this.root.add(this.chassisGroup);

    // Metallic clearcoat-style paint material
    this.bodyMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(colorHex),
      metalness: 0.62,
      roughness: 0.22,
    });

    const darkTrimMat = new THREE.MeshStandardMaterial({
      color: 0x161820,
      metalness: 0.4,
      roughness: 0.6,
    });

    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x0b1524,
      metalness: 0.9,
      roughness: 0.1,
    });

    this.headlightMat = new THREE.MeshStandardMaterial({
      color: 0xeef8ff,
      emissive: 0xd9f2ff,
      emissiveIntensity: 2.2,
    });

    this.brakeLightMat = new THREE.MeshStandardMaterial({
      color: 0xff1e2d,
      emissive: 0xff1122,
      emissiveIntensity: 0.6,
    });

    // --- Hierarchical Chassis Geometry (Front is +Z, Rear is -Z) ---
    // Main lower body
    const lowerBody = new THREE.Mesh(new THREE.BoxGeometry(2.06, 0.56, 4.46), this.bodyMat);
    lowerBody.position.set(0, 0.56, 0);
    lowerBody.castShadow = true;
    lowerBody.receiveShadow = true;
    this.chassisGroup.add(lowerBody);

    // Sculpted aerodynamic hood slope
    const hood = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.22, 1.55), this.bodyMat);
    hood.position.set(0, 0.84, 1.12);
    hood.rotation.x = 0.09;
    hood.castShadow = true;
    this.chassisGroup.add(hood);

    // Cabin / cockpit
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.52, 1.92), glassMat);
    cabin.position.set(0, 1.08, -0.18);
    cabin.castShadow = true;
    this.chassisGroup.add(cabin);

    // Roof cap
    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.08, 1.24), this.bodyMat);
    roof.position.set(0, 1.36, -0.25);
    roof.castShadow = true;
    this.chassisGroup.add(roof);

    // Racing center stripe
    const stripeMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      metalness: 0.3,
      roughness: 0.3,
    });
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.03, 4.38), stripeMat);
    stripe.position.set(0, 0.86, 0.02);
    this.chassisGroup.add(stripe);

    // Front splitter & rear diffuser
    const splitter = new THREE.Mesh(new THREE.BoxGeometry(2.14, 0.1, 0.42), darkTrimMat);
    splitter.position.set(0, 0.28, 2.15);
    this.chassisGroup.add(splitter);

    const diffuser = new THREE.Mesh(new THREE.BoxGeometry(2.08, 0.16, 0.35), darkTrimMat);
    diffuser.position.set(0, 0.3, -2.14);
    this.chassisGroup.add(diffuser);

    // Side skirts
    for (const side of [-1, 1]) {
      const skirt = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.16, 2.7), darkTrimMat);
      skirt.position.set(side * 1.05, 0.3, 0);
      this.chassisGroup.add(skirt);
    }

    // Rear GT Wing / Spoiler
    const wingBlade = new THREE.Mesh(new THREE.BoxGeometry(2.04, 0.08, 0.44), darkTrimMat);
    wingBlade.position.set(0, 1.22, -2.02);
    wingBlade.rotation.x = -0.14;
    wingBlade.castShadow = true;
    this.chassisGroup.add(wingBlade);

    for (const side of [-0.68, 0.68]) {
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.38, 0.22), darkTrimMat);
      strut.position.set(side, 1.0, -1.98);
      this.chassisGroup.add(strut);
    }

    // Headlight lenses (+Z)
    for (const side of [-0.72, 0.72]) {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.15, 0.08), this.headlightMat);
      hl.position.set(side, 0.64, 2.23);
      this.chassisGroup.add(hl);
    }

    // Full-width LED tail light bar (-Z)
    const tailBar = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.14, 0.08), this.brakeLightMat);
    tailBar.position.set(0, 0.68, -2.23);
    this.chassisGroup.add(tailBar);

    // Dual Exhaust Pipes + GLSL Nitro Flame Cones
    this.nitroMat = createNitroFlameMaterial();
    const pipeGeo = new THREE.CylinderGeometry(0.09, 0.09, 0.24, 10);
    pipeGeo.rotateX(Math.PI / 2);
    const flameGeo = new THREE.ConeGeometry(0.18, 1.75, 12, 1, true);
    // Point cone tip along -Z
    flameGeo.rotateX(-Math.PI / 2);
    flameGeo.translate(0, 0, -0.9);

    for (const side of [-0.46, 0.46]) {
      const pipe = new THREE.Mesh(pipeGeo, darkTrimMat);
      pipe.position.set(side, 0.34, -2.24);
      this.chassisGroup.add(pipe);

      const flame = new THREE.Mesh(flameGeo, this.nitroMat);
      flame.position.set(side, 0.34, -2.26);
      this.chassisGroup.add(flame);
    }

    // Underglow neon plane
    this.underglowMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(colorHex),
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.underglowMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 5.0), this.underglowMat);
    this.underglowMesh.rotation.x = -Math.PI / 2;
    this.underglowMesh.position.y = 0.05;
    this.root.add(this.underglowMesh);

    // --- 4 Hierarchical Wheels (Front steer around Y, all 4 roll around X) ---
    const wheelPositions: Array<{ x: number; z: number; isFront: boolean }> = [
      { x: 1.04, z: 1.38, isFront: true },   // Front Left
      { x: -1.04, z: 1.38, isFront: true },  // Front Right
      { x: 1.04, z: -1.36, isFront: false }, // Rear Left
      { x: -1.04, z: -1.36, isFront: false },// Rear Right
    ];

    const tireMat = new THREE.MeshStandardMaterial({ color: 0x111216, roughness: 0.88, metalness: 0.1 });
    const rimMat = new THREE.MeshStandardMaterial({ color: 0xd4dae2, roughness: 0.25, metalness: 0.85 });

    for (const wp of wheelPositions) {
      const pivot = new THREE.Group();
      pivot.position.set(wp.x, 0.38, wp.z);

      const wheelGroup = new THREE.Group();
      const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.32, 18), tireMat);
      tire.rotation.z = Math.PI / 2;
      tire.castShadow = true;
      wheelGroup.add(tire);

      const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.34, 12), rimMat);
      rim.rotation.z = Math.PI / 2;
      wheelGroup.add(rim);

      // Spoke bar so wheel rolling is clearly visible!
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.42, 0.08), darkTrimMat);
      wheelGroup.add(spoke);
      const spoke2 = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.08, 0.42), darkTrimMat);
      wheelGroup.add(spoke2);

      pivot.add(wheelGroup);
      this.root.add(pivot);

      if (wp.isFront) {
        this.frontWheelPivots.push(pivot);
      }
      this.wheelMeshes.push(wheelGroup);
    }

    // Real dynamic SpotLights for local player's headlights
    if (isLocal) {
      for (const side of [-0.7, 0.7]) {
        const spot = new THREE.SpotLight(0xdff4ff, 65, 68, Math.PI / 5.2, 0.52, 1.35);
        spot.position.set(side, 0.75, 2.2);
        const target = new THREE.Object3D();
        target.position.set(side * 1.4, 0.0, 26);
        this.root.add(target);
        spot.target = target;
        this.root.add(spot);
        this.spotLights.push(spot);
      }
    }

    // --- OBB Collision Wireframe Box (toggleable with 'B' for CG presentation!) ---
    const obbGeo = new THREE.EdgesGeometry(
      new THREE.BoxGeometry(CAR_HALF_WIDTH * 2, 1.35, CAR_HALF_LENGTH * 2)
    );
    const obbMat = new THREE.LineBasicMaterial({ color: 0x00ff88 });
    this.obbDebugMesh = new THREE.LineSegments(obbGeo, obbMat);
    this.obbDebugMesh.position.y = 0.72;
    this.obbDebugMesh.visible = false;
    this.root.add(this.obbDebugMesh);

    // Live 3D Velocity Vector Arrow (visible in OBB Debug Mode)
    this.velArrow = new THREE.ArrowHelper(
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(0, 1.55, 0),
      2,
      0x00e5ff,
      0.55,
      0.35
    );
    this.velArrow.visible = false;
    this.root.add(this.velArrow);

    // Floating player name badge
    this.nameSprite = this.createNameSprite(name, colorHex);
    this.nameSprite.position.set(0, 2.35, 0);
    this.nameSprite.visible = !isLocal;
    this.root.add(this.nameSprite);

    // High-visibility marker for Orthographic Mini-Map layer (Layer 1)
    const dotGeo = new THREE.CircleGeometry(isLocal ? 5.2 : 4.2, 16);
    dotGeo.rotateX(-Math.PI / 2);
    const dotMat = new THREE.MeshBasicMaterial({
      color: isLocal ? 0xffffff : new THREE.Color(colorHex),
    });
    this.minimapDot = new THREE.Mesh(dotGeo, dotMat);
    this.minimapDot.position.y = 18;
    this.minimapDot.layers.set(1);
    this.root.add(this.minimapDot);
  }

  private createNameSprite(name: string, colorHex: string): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, 256, 64);

    ctx.fillStyle = 'rgba(10, 14, 26, 0.78)';
    ctx.strokeStyle = colorHex;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(12, 10, 232, 44, 12);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 24px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(name.slice(0, 14), 128, 33);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(3.4, 0.85, 1);
    return sprite;
  }

  public setProfile(name: string, colorHex: string): void {
    if (this.currentColor !== colorHex) {
      this.currentColor = colorHex;
      this.bodyMat.color.set(colorHex);
      this.underglowMat.color.set(colorHex);
      if (!this.isLocal) {
        (this.minimapDot.material as THREE.MeshBasicMaterial).color.set(colorHex);
      }
    }
    if (this.currentName !== name) {
      this.currentName = name;
      this.root.remove(this.nameSprite);
      this.nameSprite.material.map?.dispose();
      this.nameSprite.material.dispose();
      const next = this.createNameSprite(name, colorHex);
      next.position.set(0, 2.35, 0);
      next.visible = !this.isLocal;
      (this as unknown as { nameSprite: THREE.Sprite }).nameSprite = next;
      this.root.add(next);
    }
  }

  public setLightingState(headlightsOn: boolean, underglowOn: boolean): void {
    this.headlightMat.emissiveIntensity = headlightsOn ? 2.6 : 0.4;
    for (const s of this.spotLights) {
      s.visible = headlightsOn;
    }
    this.underglowMesh.visible = underglowOn;
  }

  public setDebugOBB(visible: boolean, colliding = false): void {
    this.obbDebugMesh.visible = visible;
    this.velArrow.visible = visible;
    (this.obbDebugMesh.material as THREE.LineBasicMaterial).color.set(
      colliding ? 0xff2a4b : 0x00ff88
    );
  }

  public setMinimapDotScale(scale: number): void {
    this.minimapDot.scale.set(scale, 1, scale);
  }

  public updateFromState(state: CarKinematics, timeSec: number): void {
    this.root.position.set(state.x, 0, state.z);
    this.root.rotation.y = state.yaw;

    // Update local-space velocity vector arrow using R^T * v from our 3x3 pose matrix
    if (this.velArrow.visible) {
      const spd = Math.hypot(state.vx, state.vz);
      if (spd > 0.3) {
        const pose = createPoseMatrix(state.x, state.z, state.yaw);
        const lv = worldToLocalVelocity(pose, state.vx, state.vz);
        this.velArrow.setDirection(new THREE.Vector3(lv.side / spd, 0, lv.forward / spd));
        this.velArrow.setLength(Math.min(7.5, 1.1 + spd * 0.1), 0.55, 0.35);
      } else {
        this.velArrow.setDirection(new THREE.Vector3(0, 0, 1));
        this.velArrow.setLength(0.8, 0.35, 0.2);
      }
    }

    // Suspension pitch & body roll for dynamic arcade feel
    const targetRoll = -state.steerAngle * Math.min(1, Math.abs(state.speed) / 35) * 0.18;
    const targetPitch = state.isBraking ? 0.045 : state.isNitro ? -0.045 : 0;
    this.chassisGroup.rotation.z += (targetRoll - this.chassisGroup.rotation.z) * 0.16;
    this.chassisGroup.rotation.x += (targetPitch - this.chassisGroup.rotation.x) * 0.14;

    // Hierarchical wheel steering (Y) and rolling (X)
    for (const pivot of this.frontWheelPivots) {
      pivot.rotation.y = state.steerAngle * 0.65;
    }
    for (const wheel of this.wheelMeshes) {
      wheel.rotation.x = state.wheelSpin;
    }

    // Brake light & Nitro GLSL shader uniforms
    this.brakeLightMat.emissiveIntensity = state.isBraking ? 4.0 : 0.7;
    this.nitroMat.uniforms.uTime.value = timeSec;
    const targetFlame = state.isNitro ? 1.0 : 0.0;
    this.nitroMat.uniforms.uIntensity.value +=
      (targetFlame - this.nitroMat.uniforms.uIntensity.value) * 0.22;
  }

  public dispose(): void {
    this.nameSprite.material.map?.dispose();
    this.nameSprite.material.dispose();
  }
}
