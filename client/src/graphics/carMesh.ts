import * as THREE from 'three';
import type { CarKinematics } from '../../../shared/types';
import { createPoseMatrix, worldToLocalVelocity } from '../../../shared/mathMatrix';
import { CAR_HALF_L, CAR_HALF_W, CAR_SCALE } from '../../../shared/physicsCollision';
import { createNitroFlameMaterial } from './shaders';

// Physical car dimensions shared with OBB collision engine
export const CAR_HALF_WIDTH = CAR_HALF_W;
export const CAR_HALF_LENGTH = CAR_HALF_L;

export class CarVisual {
  public readonly root: THREE.Group;
  private readonly modelGroup: THREE.Group;
  private readonly chassisGroup: THREE.Group;
  private readonly cabinGlass: THREE.Mesh;
  private readonly cockpitGroup: THREE.Group;
  private readonly steeringWheelSpin: THREE.Group;
  private readonly cockpitEyeAnchor: THREE.Object3D;
  private readonly cockpitLookAnchor: THREE.Object3D;
  private readonly cockpitUpAnchor: THREE.Object3D;
  private readonly rpmLedMats: THREE.MeshStandardMaterial[] = [];
  private readonly wheelErsMat: THREE.MeshStandardMaterial;
  private readonly dashAccentMat: THREE.MeshStandardMaterial;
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
  private isCockpitView = false;
  private minimapDotBaseY = 24;

  constructor(name: string, colorHex: string, isLocal: boolean) {
    this.currentName = name;
    this.currentColor = colorHex;
    this.isLocal = isLocal;

    this.root = new THREE.Group();
    this.modelGroup = new THREE.Group();
    this.modelGroup.scale.setScalar(CAR_SCALE);
    this.root.add(this.modelGroup);

    this.chassisGroup = new THREE.Group();
    this.modelGroup.add(this.chassisGroup);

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

    // Exterior cabin glass shell (hidden while inside cockpit camera)
    this.cabinGlass = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.52, 1.92), glassMat);
    this.cabinGlass.position.set(0, 1.08, -0.18);
    this.cabinGlass.castShadow = true;
    this.chassisGroup.add(this.cabinGlass);

    // Roof cap
    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.08, 1.26), this.bodyMat);
    roof.position.set(0, 1.36, -0.25);
    roof.castShadow = true;
    this.chassisGroup.add(roof);

    // Racing center stripes (split cleanly across hood, roof & rear deck so cabin interior stays clear)
    const stripeMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      metalness: 0.3,
      roughness: 0.3,
    });
    const hoodStripe = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.025, 1.54), stripeMat);
    hoodStripe.position.set(0, 0.96, 1.12);
    hoodStripe.rotation.x = 0.09;
    this.chassisGroup.add(hoodStripe);

    const roofStripe = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.025, 1.24), stripeMat);
    roofStripe.position.set(0, 1.408, -0.25);
    this.chassisGroup.add(roofStripe);

    const rearStripe = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.025, 1.1), stripeMat);
    rearStripe.position.set(0, 0.855, -1.65);
    this.chassisGroup.add(rearStripe);

    // Exterior Side Mirrors (visible both outside and from inside cockpit)
    const mirrorGlassMat = new THREE.MeshStandardMaterial({
      color: 0x89a8c8,
      metalness: 0.95,
      roughness: 0.08,
    });
    for (const side of [-1, 1]) {
      const stalk = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.04, 0.06), darkTrimMat);
      stalk.position.set(side * 0.94, 0.92, 0.44);
      this.chassisGroup.add(stalk);

      const housing = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.1, 0.12), this.bodyMat);
      housing.position.set(side * 1.05, 0.94, 0.44);
      this.chassisGroup.add(housing);

      const mirrorFace = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 0.075), mirrorGlassMat);
      mirrorFace.position.set(side * 1.05, 0.94, 0.378);
      mirrorFace.rotation.y = Math.PI;
      this.chassisGroup.add(mirrorFace);
    }

    // --- Detailed 3D Interior Cockpit (shown when Cockpit Camera is active) ---
    this.cockpitGroup = new THREE.Group();
    this.cockpitGroup.visible = false;
    this.chassisGroup.add(this.cockpitGroup);

    const alcantaraMat = new THREE.MeshStandardMaterial({
      color: 0x191d27,
      metalness: 0.15,
      roughness: 0.85,
    });
    const carbonMat = new THREE.MeshStandardMaterial({
      color: 0x222836,
      metalness: 0.45,
      roughness: 0.42,
    });
    const metalAccentMat = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      metalness: 0.85,
      roughness: 0.25,
    });
    this.dashAccentMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(colorHex),
      emissive: new THREE.Color(colorHex),
      emissiveIntensity: 1.1,
      roughness: 0.3,
    });

    // Main Dashboard & Lower Interior Skirt (covers lowerBody paint inside cabin)
    const dashBody = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.32, 0.44), alcantaraMat);
    dashBody.position.set(0, 0.78, 0.64);
    this.cockpitGroup.add(dashBody);

    const dashTrim = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.015, 0.024), this.dashAccentMat);
    dashTrim.position.set(0, 0.925, 0.425);
    this.cockpitGroup.add(dashTrim);

    // Instrument Binnacle Hood (left-hand drive position x = +0.22)
    const driverX = 0.22;
    const binnacle = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.08, 0.22), carbonMat);
    binnacle.position.set(driverX, 0.96, 0.58);
    this.cockpitGroup.add(binnacle);

    // Digital Instrument Cluster Screen
    const screenMat = new THREE.MeshStandardMaterial({
      color: 0x06101f,
      emissive: 0x0a2540,
      emissiveIntensity: 0.95,
      roughness: 0.2,
    });
    const screen = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.095, 0.02), screenMat);
    screen.position.set(driverX, 0.935, 0.485);
    screen.rotation.x = -0.18;
    this.cockpitGroup.add(screen);

    // 7 Dynamic RPM / Speed / ERS Shift LEDs across top of gauge cluster
    const ledCount = 7;
    for (let i = 0; i < ledCount; i++) {
      const ledMat = new THREE.MeshStandardMaterial({
        color: 0x1e293b,
        emissive: 0x111827,
        emissiveIntensity: 0.25,
      });
      this.rpmLedMats.push(ledMat);
      const led = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.014, 0.014), ledMat);
      // Local +X is left, so low-RPM LED starts on left (+X) and sweeps right (-X)
      const offset = (3 - i) * 0.042;
      led.position.set(driverX + offset, 0.976, 0.472);
      this.cockpitGroup.add(led);
    }

    // Steering Column & Tilted Rotating Steering Wheel
    const columnGeo = new THREE.CylinderGeometry(0.026, 0.034, 0.22, 10);
    columnGeo.rotateX(Math.PI / 2);
    const column = new THREE.Mesh(columnGeo, carbonMat);
    column.position.set(driverX, 0.885, 0.47);
    this.cockpitGroup.add(column);

    const steeringWheelMount = new THREE.Group();
    steeringWheelMount.position.set(driverX, 0.885, 0.37);
    steeringWheelMount.rotation.x = -0.22;
    this.cockpitGroup.add(steeringWheelMount);

    this.steeringWheelSpin = new THREE.Group();
    steeringWheelMount.add(this.steeringWheelSpin);

    const wheelRim = new THREE.Mesh(
      new THREE.TorusGeometry(0.135, 0.017, 10, 28),
      alcantaraMat
    );
    this.steeringWheelSpin.add(wheelRim);

    // 12-o'clock red racing top marker
    const topMarkerMat = new THREE.MeshStandardMaterial({
      color: 0xff2442,
      emissive: 0xff2442,
      emissiveIntensity: 1.2,
    });
    const topMarker = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.038, 0.038), topMarkerMat);
    topMarker.position.set(0, 0.135, 0);
    this.steeringWheelSpin.add(topMarker);

    // 3 Steering Wheel Spokes
    const leftSpoke = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.022, 0.014), metalAccentMat);
    leftSpoke.position.set(0.065, -0.01, 0);
    this.steeringWheelSpin.add(leftSpoke);

    const rightSpoke = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.022, 0.014), metalAccentMat);
    rightSpoke.position.set(-0.065, -0.01, 0);
    this.steeringWheelSpin.add(rightSpoke);

    const bottomSpoke = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.115, 0.014), metalAccentMat);
    bottomSpoke.position.set(0, -0.068, 0);
    this.steeringWheelSpin.add(bottomSpoke);

    // Center Steering Hub + ERS Status LED Bar
    const hubGeo = new THREE.CylinderGeometry(0.042, 0.046, 0.028, 16);
    hubGeo.rotateX(Math.PI / 2);
    const hub = new THREE.Mesh(hubGeo, carbonMat);
    this.steeringWheelSpin.add(hub);

    this.wheelErsMat = new THREE.MeshStandardMaterial({
      color: 0x00e5ff,
      emissive: 0x334155,
      emissiveIntensity: 0.4,
    });
    const hubLed = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.01, 0.012), this.wheelErsMat);
    hubLed.position.set(0, 0.024, -0.012);
    this.steeringWheelSpin.add(hubLed);

    // Windshield A-Pillars connecting dash corners up to roof header
    const upAxis = new THREE.Vector3(0, 1, 0);
    for (const side of [-1, 1]) {
      const pBottom = new THREE.Vector3(side * 0.78, 0.92, 0.78);
      const pTop = new THREE.Vector3(side * 0.74, 1.35, 0.38);
      const dir = new THREE.Vector3().subVectors(pTop, pBottom);
      const len = dir.length();
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.052, len, 0.06), alcantaraMat);
      pillar.position.copy(pBottom).addScaledVector(dir, 0.5);
      pillar.quaternion.setFromUnitVectors(upAxis, dir.clone().normalize());
      this.cockpitGroup.add(pillar);
    }

    // Roof Front Header & Dark Headliner
    const roofHeader = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.048, 0.1), alcantaraMat);
    roofHeader.position.set(0, 1.355, 0.37);
    this.cockpitGroup.add(roofHeader);

    const headliner = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.025, 1.2), alcantaraMat);
    headliner.position.set(0, 1.33, -0.25);
    this.cockpitGroup.add(headliner);

    // Interior Rear-View Mirror
    const mirrorStem = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.06, 0.02), darkTrimMat);
    mirrorStem.position.set(0, 1.325, 0.41);
    this.cockpitGroup.add(mirrorStem);

    const rearMirrorBody = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.048, 0.028), alcantaraMat);
    rearMirrorBody.position.set(0, 1.295, 0.41);
    this.cockpitGroup.add(rearMirrorBody);

    const rearMirrorGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.036), mirrorGlassMat);
    rearMirrorGlass.position.set(0, 1.295, 0.394);
    rearMirrorGlass.rotation.y = Math.PI;
    this.cockpitGroup.add(rearMirrorGlass);

    // Interior Door Sills & Center Console
    for (const side of [-1, 1]) {
      const doorSill = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.18, 1.25), alcantaraMat);
      doorSill.position.set(side * 0.81, 0.84, 0.12);
      this.cockpitGroup.add(doorSill);
    }

    const centerConsole = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.2, 0.92), carbonMat);
    centerConsole.position.set(-0.14, 0.78, 0.16);
    this.cockpitGroup.add(centerConsole);

    // Cockpit Camera Anchors attached directly to chassisGroup (zero jitter with body roll/pitch!)
    this.cockpitEyeAnchor = new THREE.Object3D();
    this.cockpitEyeAnchor.position.set(driverX, 1.13, 0.04);
    this.chassisGroup.add(this.cockpitEyeAnchor);

    this.cockpitLookAnchor = new THREE.Object3D();
    this.cockpitLookAnchor.position.set(driverX, 1.07, 26.0);
    this.chassisGroup.add(this.cockpitLookAnchor);

    this.cockpitUpAnchor = new THREE.Object3D();
    this.cockpitUpAnchor.position.set(driverX, 2.13, 0.04);
    this.chassisGroup.add(this.cockpitUpAnchor);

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
    this.modelGroup.add(this.underglowMesh);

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
      this.modelGroup.add(pivot);

      if (wp.isFront) {
        this.frontWheelPivots.push(pivot);
      }
      this.wheelMeshes.push(wheelGroup);
    }

    // Real dynamic SpotLights for local player's headlights
    if (isLocal) {
      for (const side of [-0.7, 0.7]) {
        const spot = new THREE.SpotLight(0xdff4ff, 65, 76, Math.PI / 5.2, 0.52, 1.35);
        spot.position.set(side, 0.75, 2.2);
        const target = new THREE.Object3D();
        target.position.set(side * 1.4, 0.0, 26);
        this.modelGroup.add(target);
        spot.target = target;
        this.modelGroup.add(spot);
        this.spotLights.push(spot);
      }
    }

    // --- OBB Collision Wireframe Box (toggleable with 'B' for CG presentation!) ---
    const obbGeo = new THREE.EdgesGeometry(
      new THREE.BoxGeometry(CAR_HALF_WIDTH * 2, 1.35 * CAR_SCALE, CAR_HALF_LENGTH * 2)
    );
    const obbMat = new THREE.LineBasicMaterial({ color: 0x00ff88 });
    this.obbDebugMesh = new THREE.LineSegments(obbGeo, obbMat);
    this.obbDebugMesh.position.y = 0.72 * CAR_SCALE;
    this.obbDebugMesh.visible = false;
    this.root.add(this.obbDebugMesh);

    // Live 3D Velocity Vector Arrow (visible in OBB Debug Mode)
    this.velArrow = new THREE.ArrowHelper(
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(0, 1.55 * CAR_SCALE, 0),
      2,
      0x00e5ff,
      0.55,
      0.35
    );
    this.velArrow.visible = false;
    this.root.add(this.velArrow);

    // Floating player name badge
    this.nameSprite = this.createNameSprite(name, colorHex);
    this.nameSprite.position.set(0, 2.35 * CAR_SCALE, 0);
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
      this.dashAccentMat.color.set(colorHex);
      this.dashAccentMat.emissive.set(colorHex);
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
      next.position.set(0, 2.35 * CAR_SCALE, 0);
      next.visible = !this.isLocal && !this.isCockpitView;
      (this as unknown as { nameSprite: THREE.Sprite }).nameSprite = next;
      this.root.add(next);
    }
  }

  public setCockpitView(active: boolean): void {
    if (this.isCockpitView === active) return;
    this.isCockpitView = active;
    this.cabinGlass.visible = !active;
    this.cockpitGroup.visible = active;
    this.nameSprite.visible = !this.isLocal && !active;
  }

  public getCockpitCameraPose(
    outEye: THREE.Vector3,
    outLook: THREE.Vector3,
    outUp: THREE.Vector3
  ): void {
    this.root.updateMatrixWorld(true);
    this.cockpitEyeAnchor.getWorldPosition(outEye);
    this.cockpitLookAnchor.getWorldPosition(outLook);
    this.cockpitUpAnchor.getWorldPosition(outUp);
    outUp.sub(outEye).normalize();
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

  public setMinimapDotScale(scale: number, maxTrackElevation = 0): void {
    this.minimapDot.scale.set(scale, 1, scale);
    this.minimapDotBaseY = maxTrackElevation + 24;
  }

  public updateFromState(state: CarKinematics, timeSec: number): void {
    const carY = state.y ?? 0;
    this.root.position.set(state.x, carY, state.z);
    this.root.rotation.y = state.yaw;
    // Keep minimap dot above the elevated minimap track ribbon
    this.minimapDot.position.y = this.minimapDotBaseY - carY;

    // Align entire vehicle (wheels + chassis + cockpit) to 3D road incline AND lateral road banking!
    const clampedSlope = Math.max(-0.35, Math.min(0.35, state.slope ?? 0));
    const targetSlopePitch = -Math.asin(clampedSlope);
    const clampedBank = Math.max(-0.4, Math.min(0.4, state.bank ?? 0));
    const targetBankRoll = -clampedBank;
    this.modelGroup.rotation.x += (targetSlopePitch - this.modelGroup.rotation.x) * 0.24;
    this.modelGroup.rotation.z += (targetBankRoll - this.modelGroup.rotation.z) * 0.24;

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

    // Keep chassis flat during turns (zero lateral roll) with subtle braking/ERS pitch
    const targetPitch = state.isBraking ? 0.035 : state.isNitro ? -0.035 : 0;
    this.chassisGroup.rotation.z = 0;
    this.chassisGroup.rotation.x += (targetPitch - this.chassisGroup.rotation.x) * 0.14;

    // Hierarchical wheel steering (Y) and rolling (X)
    for (const pivot of this.frontWheelPivots) {
      pivot.rotation.y = state.steerAngle * 0.65;
    }
    for (const wheel of this.wheelMeshes) {
      wheel.rotation.x = state.wheelSpin;
    }

    // Cockpit steering wheel & dashboard shift LEDs
    this.steeringWheelSpin.rotation.z = -state.steerAngle * 1.45;
    if (this.isCockpitView) {
      const speedRatio = Math.min(1, Math.abs(state.speed) / 96);
      const litCount = Math.round(speedRatio * this.rpmLedMats.length);
      for (let i = 0; i < this.rpmLedMats.length; i++) {
        const mat = this.rpmLedMats[i];
        if (state.isNitro) {
          mat.emissive.setHex(0x00e5ff);
          mat.emissiveIntensity = 2.6;
        } else if (i < litCount) {
          const hex = i < 3 ? 0x00e676 : i < 5 ? 0xffca28 : 0xff2442;
          mat.emissive.setHex(hex);
          mat.emissiveIntensity = 2.1;
        } else {
          mat.emissive.setHex(0x111827);
          mat.emissiveIntensity = 0.25;
        }
      }
      this.wheelErsMat.emissive.setHex(
        state.isNitro ? 0x00e5ff : state.isHarvesting ? 0x00e676 : 0x334155
      );
      this.wheelErsMat.emissiveIntensity = state.isNitro ? 2.8 : state.isHarvesting ? 1.8 : 0.4;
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
