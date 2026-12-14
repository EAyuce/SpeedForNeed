import * as THREE from 'three';
import type { CarKinematics } from '../../../shared/types';
import { createPoseMatrix, worldToLocalVelocity } from '../../../shared/mathMatrix';
import { CAR_HALF_L, CAR_HALF_W, CAR_SCALE } from '../../../shared/physicsCollision';
import { createNitroFlameMaterial } from './shaders';

// Physical car dimensions shared with OBB collision engine
export const CAR_HALF_WIDTH = CAR_HALF_W;
export const CAR_HALF_LENGTH = CAR_HALF_L;

const _tmpVelDir = new THREE.Vector3();

interface SharedCarAssets {
  darkTrimMat: THREE.MeshStandardMaterial;
  glassMat: THREE.MeshStandardMaterial;
  stripeMat: THREE.MeshStandardMaterial;
  mirrorGlassMat: THREE.MeshStandardMaterial;
  tireMat: THREE.MeshStandardMaterial;
  rimMat: THREE.MeshStandardMaterial;
  alcantaraMat: THREE.MeshStandardMaterial;
  carbonMat: THREE.MeshStandardMaterial;
  metalAccentMat: THREE.MeshStandardMaterial;
  screenMat: THREE.MeshStandardMaterial;
  topMarkerMat: THREE.MeshStandardMaterial;
  lowerBodyGeo: THREE.BoxGeometry;
  hoodGeo: THREE.BoxGeometry;
  cabinGlassGeo: THREE.BoxGeometry;
  roofGeo: THREE.BoxGeometry;
  hoodStripeGeo: THREE.BoxGeometry;
  roofStripeGeo: THREE.BoxGeometry;
  rearStripeGeo: THREE.BoxGeometry;
  mirrorStalkGeo: THREE.BoxGeometry;
  mirrorHousingGeo: THREE.BoxGeometry;
  mirrorFaceGeo: THREE.PlaneGeometry;
  splitterGeo: THREE.BoxGeometry;
  diffuserGeo: THREE.BoxGeometry;
  skirtGeo: THREE.BoxGeometry;
  wingBladeGeo: THREE.BoxGeometry;
  wingStrutGeo: THREE.BoxGeometry;
  headlightGeo: THREE.BoxGeometry;
  tailBarGeo: THREE.BoxGeometry;
  pipeGeo: THREE.CylinderGeometry;
  flameGeo: THREE.ConeGeometry;
  underglowGeo: THREE.PlaneGeometry;
  tireGeo: THREE.CylinderGeometry;
  rimGeo: THREE.CylinderGeometry;
  spokeGeo: THREE.BoxGeometry;
  spoke2Geo: THREE.BoxGeometry;
  obbGeo: THREE.EdgesGeometry;
}

let sharedCarAssets: SharedCarAssets | null = null;

function getSharedCarAssets(): SharedCarAssets {
  if (sharedCarAssets) return sharedCarAssets;

  const pipeGeo = new THREE.CylinderGeometry(0.09, 0.09, 0.24, 10);
  pipeGeo.rotateX(Math.PI / 2);

  const flameGeo = new THREE.ConeGeometry(0.18, 1.75, 12, 1, true);
  flameGeo.rotateX(-Math.PI / 2);
  flameGeo.translate(0, 0, -0.9);

  const tireGeo = new THREE.CylinderGeometry(0.38, 0.38, 0.32, 16);
  tireGeo.rotateZ(Math.PI / 2);

  const rimGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.34, 10);
  rimGeo.rotateZ(Math.PI / 2);

  sharedCarAssets = {
    darkTrimMat: new THREE.MeshStandardMaterial({
      color: 0x161820,
      metalness: 0.4,
      roughness: 0.6,
    }),
    glassMat: new THREE.MeshStandardMaterial({
      color: 0x0b1524,
      metalness: 0.9,
      roughness: 0.1,
    }),
    stripeMat: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      metalness: 0.3,
      roughness: 0.3,
    }),
    mirrorGlassMat: new THREE.MeshStandardMaterial({
      color: 0x89a8c8,
      metalness: 0.95,
      roughness: 0.08,
    }),
    tireMat: new THREE.MeshStandardMaterial({ color: 0x111216, roughness: 0.88, metalness: 0.1 }),
    rimMat: new THREE.MeshStandardMaterial({ color: 0xd4dae2, roughness: 0.25, metalness: 0.85 }),
    alcantaraMat: new THREE.MeshStandardMaterial({
      color: 0x191d27,
      metalness: 0.15,
      roughness: 0.85,
    }),
    carbonMat: new THREE.MeshStandardMaterial({
      color: 0x222836,
      metalness: 0.45,
      roughness: 0.42,
    }),
    metalAccentMat: new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      metalness: 0.85,
      roughness: 0.25,
    }),
    screenMat: new THREE.MeshStandardMaterial({
      color: 0x06101f,
      emissive: 0x0a2540,
      emissiveIntensity: 0.95,
      roughness: 0.2,
    }),
    topMarkerMat: new THREE.MeshStandardMaterial({
      color: 0xff2442,
      emissive: 0xff2442,
      emissiveIntensity: 1.2,
    }),
    lowerBodyGeo: new THREE.BoxGeometry(2.06, 0.56, 4.46),
    hoodGeo: new THREE.BoxGeometry(1.88, 0.22, 1.55),
    cabinGlassGeo: new THREE.BoxGeometry(1.66, 0.52, 1.92),
    roofGeo: new THREE.BoxGeometry(1.56, 0.08, 1.26),
    hoodStripeGeo: new THREE.BoxGeometry(0.28, 0.025, 1.54),
    roofStripeGeo: new THREE.BoxGeometry(0.28, 0.025, 1.24),
    rearStripeGeo: new THREE.BoxGeometry(0.28, 0.025, 1.1),
    mirrorStalkGeo: new THREE.BoxGeometry(0.16, 0.04, 0.06),
    mirrorHousingGeo: new THREE.BoxGeometry(0.18, 0.1, 0.12),
    mirrorFaceGeo: new THREE.PlaneGeometry(0.15, 0.075),
    splitterGeo: new THREE.BoxGeometry(2.14, 0.1, 0.42),
    diffuserGeo: new THREE.BoxGeometry(2.08, 0.16, 0.35),
    skirtGeo: new THREE.BoxGeometry(0.14, 0.16, 2.7),
    wingBladeGeo: new THREE.BoxGeometry(2.04, 0.08, 0.44),
    wingStrutGeo: new THREE.BoxGeometry(0.08, 0.38, 0.22),
    headlightGeo: new THREE.BoxGeometry(0.46, 0.15, 0.08),
    tailBarGeo: new THREE.BoxGeometry(1.88, 0.14, 0.08),
    pipeGeo,
    flameGeo,
    underglowGeo: new THREE.PlaneGeometry(2.6, 5.0),
    tireGeo,
    rimGeo,
    spokeGeo: new THREE.BoxGeometry(0.36, 0.42, 0.08),
    spoke2Geo: new THREE.BoxGeometry(0.36, 0.08, 0.42),
    obbGeo: new THREE.EdgesGeometry(
      new THREE.BoxGeometry(CAR_HALF_WIDTH * 2, 1.35 * CAR_SCALE, CAR_HALF_LENGTH * 2)
    ),
  };

  return sharedCarAssets;
}

export class CarVisual {
  public readonly root: THREE.Group;
  private readonly modelGroup: THREE.Group;
  private readonly chassisGroup: THREE.Group;
  private readonly cabinGlass: THREE.Mesh;
  private cockpitGroup: THREE.Group | null = null;
  private steeringWheelSpin: THREE.Group | null = null;
  private readonly cockpitEyeAnchor: THREE.Object3D;
  private readonly cockpitLookAnchor: THREE.Object3D;
  private readonly cockpitUpAnchor: THREE.Object3D;
  private readonly rpmLedMats: THREE.MeshStandardMaterial[] = [];
  private wheelErsMat: THREE.MeshStandardMaterial | null = null;
  private dashAccentMat: THREE.MeshStandardMaterial | null = null;
  private readonly frontWheelPivots: THREE.Group[] = [];
  private readonly wheelMeshes: THREE.Object3D[] = [];
  private readonly bodyMat: THREE.MeshStandardMaterial;
  private readonly brakeLightMat: THREE.MeshStandardMaterial;
  private readonly headlightMat: THREE.MeshStandardMaterial;
  private readonly underglowMat: THREE.MeshBasicMaterial;
  private readonly underglowMesh: THREE.Mesh;
  private readonly nitroMat: THREE.ShaderMaterial;
  private readonly flameMeshes: THREE.Mesh[] = [];
  private readonly spotLights: THREE.SpotLight[] = [];
  private readonly obbDebugMesh: THREE.LineSegments;
  private readonly velArrow: THREE.ArrowHelper;
  private readonly nameSprite: THREE.Sprite;
  private readonly minimapMarker: THREE.Group;
  private readonly minimapFillMat: THREE.MeshBasicMaterial;
  private readonly minimapHaloMat: THREE.MeshBasicMaterial;
  private readonly ownDisposables: Array<{ dispose(): void }> = [];

  private currentName: string;
  private currentColor: string;
  private isLocal: boolean;
  private isCockpitView = false;
  private minimapDotBaseY = 24;

  constructor(name: string, colorHex: string, isLocal: boolean) {
    this.currentName = name;
    this.currentColor = colorHex;
    this.isLocal = isLocal;

    const shared = getSharedCarAssets();

    this.root = new THREE.Group();
    this.modelGroup = new THREE.Group();
    this.modelGroup.scale.setScalar(CAR_SCALE);
    this.root.add(this.modelGroup);

    this.chassisGroup = new THREE.Group();
    this.modelGroup.add(this.chassisGroup);

    // Metallic clearcoat-style paint material (per car)
    this.bodyMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(colorHex),
      metalness: 0.62,
      roughness: 0.22,
    });
    this.ownDisposables.push(this.bodyMat);

    this.headlightMat = new THREE.MeshStandardMaterial({
      color: 0xeef8ff,
      emissive: 0xd9f2ff,
      emissiveIntensity: 2.2,
    });
    this.ownDisposables.push(this.headlightMat);

    this.brakeLightMat = new THREE.MeshStandardMaterial({
      color: 0xff1e2d,
      emissive: 0xff1122,
      emissiveIntensity: 0.6,
    });
    this.ownDisposables.push(this.brakeLightMat);

    // --- Hierarchical Chassis Geometry (Front is +Z, Rear is -Z) ---
    // Main lower body (only primary hull + cabin cast shadows -> 78% fewer shadow draw calls!)
    const lowerBody = new THREE.Mesh(shared.lowerBodyGeo, this.bodyMat);
    lowerBody.position.set(0, 0.56, 0);
    lowerBody.castShadow = true;
    lowerBody.receiveShadow = true;
    this.chassisGroup.add(lowerBody);

    // Sculpted aerodynamic hood slope
    const hood = new THREE.Mesh(shared.hoodGeo, this.bodyMat);
    hood.position.set(0, 0.84, 1.12);
    hood.rotation.x = 0.09;
    this.chassisGroup.add(hood);

    // Exterior cabin glass shell (hidden while inside cockpit camera)
    this.cabinGlass = new THREE.Mesh(shared.cabinGlassGeo, shared.glassMat);
    this.cabinGlass.position.set(0, 1.08, -0.18);
    this.cabinGlass.castShadow = true;
    this.chassisGroup.add(this.cabinGlass);

    // Roof cap
    const roof = new THREE.Mesh(shared.roofGeo, this.bodyMat);
    roof.position.set(0, 1.36, -0.25);
    this.chassisGroup.add(roof);

    // Racing center stripes (split cleanly across hood, roof & rear deck so cabin interior stays clear)
    const hoodStripe = new THREE.Mesh(shared.hoodStripeGeo, shared.stripeMat);
    hoodStripe.position.set(0, 0.96, 1.12);
    hoodStripe.rotation.x = 0.09;
    this.chassisGroup.add(hoodStripe);

    const roofStripe = new THREE.Mesh(shared.roofStripeGeo, shared.stripeMat);
    roofStripe.position.set(0, 1.408, -0.25);
    this.chassisGroup.add(roofStripe);

    const rearStripe = new THREE.Mesh(shared.rearStripeGeo, shared.stripeMat);
    rearStripe.position.set(0, 0.855, -1.65);
    this.chassisGroup.add(rearStripe);

    // Exterior Side Mirrors (visible both outside and from inside cockpit)
    for (const side of [-1, 1]) {
      const stalk = new THREE.Mesh(shared.mirrorStalkGeo, shared.darkTrimMat);
      stalk.position.set(side * 0.94, 0.92, 0.44);
      this.chassisGroup.add(stalk);

      const housing = new THREE.Mesh(shared.mirrorHousingGeo, this.bodyMat);
      housing.position.set(side * 1.05, 0.94, 0.44);
      this.chassisGroup.add(housing);

      const mirrorFace = new THREE.Mesh(shared.mirrorFaceGeo, shared.mirrorGlassMat);
      mirrorFace.position.set(side * 1.05, 0.94, 0.378);
      mirrorFace.rotation.y = Math.PI;
      this.chassisGroup.add(mirrorFace);
    }

    // Cockpit Camera Anchors attached directly to chassisGroup (zero jitter with body roll/pitch!)
    const driverX = 0.22;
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
    const splitter = new THREE.Mesh(shared.splitterGeo, shared.darkTrimMat);
    splitter.position.set(0, 0.28, 2.15);
    this.chassisGroup.add(splitter);

    const diffuser = new THREE.Mesh(shared.diffuserGeo, shared.darkTrimMat);
    diffuser.position.set(0, 0.3, -2.14);
    this.chassisGroup.add(diffuser);

    // Side skirts
    for (const side of [-1, 1]) {
      const skirt = new THREE.Mesh(shared.skirtGeo, shared.darkTrimMat);
      skirt.position.set(side * 1.05, 0.3, 0);
      this.chassisGroup.add(skirt);
    }

    // Rear GT Wing / Spoiler
    const wingBlade = new THREE.Mesh(shared.wingBladeGeo, shared.darkTrimMat);
    wingBlade.position.set(0, 1.22, -2.02);
    wingBlade.rotation.x = -0.14;
    this.chassisGroup.add(wingBlade);

    for (const side of [-0.68, 0.68]) {
      const strut = new THREE.Mesh(shared.wingStrutGeo, shared.darkTrimMat);
      strut.position.set(side, 1.0, -1.98);
      this.chassisGroup.add(strut);
    }

    // Headlight lenses (+Z)
    for (const side of [-0.72, 0.72]) {
      const hl = new THREE.Mesh(shared.headlightGeo, this.headlightMat);
      hl.position.set(side, 0.64, 2.23);
      this.chassisGroup.add(hl);
    }

    // Full-width LED tail light bar (-Z)
    const tailBar = new THREE.Mesh(shared.tailBarGeo, this.brakeLightMat);
    tailBar.position.set(0, 0.68, -2.23);
    this.chassisGroup.add(tailBar);

    // Dual Exhaust Pipes + GLSL Nitro Flame Cones (hidden when nitro is inactive!)
    this.nitroMat = createNitroFlameMaterial();
    this.ownDisposables.push(this.nitroMat);

    for (const side of [-0.46, 0.46]) {
      const pipe = new THREE.Mesh(shared.pipeGeo, shared.darkTrimMat);
      pipe.position.set(side, 0.34, -2.24);
      this.chassisGroup.add(pipe);

      const flame = new THREE.Mesh(shared.flameGeo, this.nitroMat);
      flame.position.set(side, 0.34, -2.26);
      flame.visible = false;
      this.chassisGroup.add(flame);
      this.flameMeshes.push(flame);
    }

    // Underglow neon plane
    this.underglowMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(colorHex),
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.ownDisposables.push(this.underglowMat);
    this.underglowMesh = new THREE.Mesh(shared.underglowGeo, this.underglowMat);
    this.underglowMesh.rotation.x = -Math.PI / 2;
    this.underglowMesh.position.y = 0.05;
    this.modelGroup.add(this.underglowMesh);

    // --- 4 Hierarchical Wheels (shared geometries & materials) ---
    const wheelPositions: Array<{ x: number; z: number; isFront: boolean }> = [
      { x: 1.04, z: 1.38, isFront: true },
      { x: -1.04, z: 1.38, isFront: true },
      { x: 1.04, z: -1.36, isFront: false },
      { x: -1.04, z: -1.36, isFront: false },
    ];

    for (const wp of wheelPositions) {
      const pivot = new THREE.Group();
      pivot.position.set(wp.x, 0.38, wp.z);

      const wheelGroup = new THREE.Group();
      const tire = new THREE.Mesh(shared.tireGeo, shared.tireMat);
      wheelGroup.add(tire);

      const rim = new THREE.Mesh(shared.rimGeo, shared.rimMat);
      wheelGroup.add(rim);

      const spoke = new THREE.Mesh(shared.spokeGeo, shared.darkTrimMat);
      wheelGroup.add(spoke);
      const spoke2 = new THREE.Mesh(shared.spoke2Geo, shared.darkTrimMat);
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
    const obbMat = new THREE.LineBasicMaterial({ color: 0x00ff88 });
    this.ownDisposables.push(obbMat);
    this.obbDebugMesh = new THREE.LineSegments(shared.obbGeo, obbMat);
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

    // High-visibility multi-layered marker for Orthographic Mini-Map layer (Layer 1)
    this.minimapMarker = new THREE.Group();
    this.minimapMarker.position.y = isLocal ? 26 : 24;
    this.minimapMarker.layers.set(1);

    const makeFlatCircle = (radius: number, segments = 24): THREE.CircleGeometry => {
      const g = new THREE.CircleGeometry(radius, segments);
      g.rotateX(-Math.PI / 2);
      this.ownDisposables.push(g);
      return g;
    };

    const baseRenderOrder = isLocal ? 12 : 9;

    // Soft colored glow halo so player colors pop immediately on the dark minimap
    this.minimapHaloMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(colorHex),
      transparent: true,
      opacity: isLocal ? 0.42 : 0.34,
      depthWrite: false,
      toneMapped: false,
    });
    this.ownDisposables.push(this.minimapHaloMat);
    const haloMesh = new THREE.Mesh(makeFlatCircle(isLocal ? 10.2 : 8.4), this.minimapHaloMat);
    haloMesh.position.y = -0.2;
    haloMesh.renderOrder = baseRenderOrder;
    haloMesh.layers.set(1);
    this.minimapMarker.add(haloMesh);

    // Crisp dark contrast outline ring so dots never blend into the track or each other
    const darkBorderMat = new THREE.MeshBasicMaterial({
      color: 0x050814,
      toneMapped: false,
    });
    this.ownDisposables.push(darkBorderMat);
    const darkBorderMesh = new THREE.Mesh(makeFlatCircle(isLocal ? 8.4 : 6.8), darkBorderMat);
    darkBorderMesh.position.y = 0;
    darkBorderMesh.renderOrder = baseRenderOrder + 1;
    darkBorderMesh.layers.set(1);
    this.minimapMarker.add(darkBorderMesh);

    if (isLocal) {
      // Bright white ring + forward heading arrow to distinguish the local player instantly
      const whiteRingMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        toneMapped: false,
      });
      this.ownDisposables.push(whiteRingMat);

      const whiteRingMesh = new THREE.Mesh(makeFlatCircle(7.3), whiteRingMat);
      whiteRingMesh.position.y = 0.15;
      whiteRingMesh.renderOrder = baseRenderOrder + 2;
      whiteRingMesh.layers.set(1);
      this.minimapMarker.add(whiteRingMesh);

      const arrowShape = new THREE.Shape();
      arrowShape.moveTo(0, -11.4);
      arrowShape.lineTo(4.2, -5.2);
      arrowShape.lineTo(-4.2, -5.2);
      arrowShape.closePath();
      const arrowGeo = new THREE.ShapeGeometry(arrowShape);
      arrowGeo.rotateX(-Math.PI / 2);
      this.ownDisposables.push(arrowGeo);
      const arrowMesh = new THREE.Mesh(arrowGeo, whiteRingMat);
      arrowMesh.position.y = 0.2;
      arrowMesh.renderOrder = baseRenderOrder + 2;
      arrowMesh.layers.set(1);
      this.minimapMarker.add(arrowMesh);
    }

    // Pure un-tonemapped sRGB color fill for maximum color clarity
    this.minimapFillMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(colorHex),
      toneMapped: false,
    });
    this.ownDisposables.push(this.minimapFillMat);
    const fillMesh = new THREE.Mesh(makeFlatCircle(isLocal ? 5.3 : 5.4), this.minimapFillMat);
    fillMesh.position.y = 0.3;
    fillMesh.renderOrder = baseRenderOrder + 3;
    fillMesh.layers.set(1);
    this.minimapMarker.add(fillMesh);

    this.root.add(this.minimapMarker);
  }

  /** Lazily builds the 3D interior cockpit ONLY when cockpit camera is first activated for this car */
  private ensureCockpitBuilt(): void {
    if (this.cockpitGroup) return;

    const shared = getSharedCarAssets();
    const group = new THREE.Group();
    this.cockpitGroup = group;
    this.chassisGroup.add(group);

    this.dashAccentMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(this.currentColor),
      emissive: new THREE.Color(this.currentColor),
      emissiveIntensity: 1.1,
      roughness: 0.3,
    });
    this.ownDisposables.push(this.dashAccentMat);

    const addBox = (
      w: number,
      h: number,
      d: number,
      mat: THREE.Material,
      x: number,
      y: number,
      z: number,
      parent: THREE.Object3D = group
    ): THREE.Mesh => {
      const geo = new THREE.BoxGeometry(w, h, d);
      this.ownDisposables.push(geo);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      parent.add(mesh);
      return mesh;
    };

    const driverX = 0.22;
    addBox(1.62, 0.32, 0.44, shared.alcantaraMat, 0, 0.78, 0.64);
    addBox(1.56, 0.015, 0.024, this.dashAccentMat, 0, 0.925, 0.425);
    addBox(0.42, 0.08, 0.22, shared.carbonMat, driverX, 0.96, 0.58);

    const screen = addBox(0.35, 0.095, 0.02, shared.screenMat, driverX, 0.935, 0.485);
    screen.rotation.x = -0.18;

    const ledGeo = new THREE.BoxGeometry(0.032, 0.014, 0.014);
    this.ownDisposables.push(ledGeo);
    for (let i = 0; i < 7; i++) {
      const ledMat = new THREE.MeshStandardMaterial({
        color: 0x1e293b,
        emissive: 0x111827,
        emissiveIntensity: 0.25,
      });
      this.rpmLedMats.push(ledMat);
      this.ownDisposables.push(ledMat);
      const led = new THREE.Mesh(ledGeo, ledMat);
      const offset = (3 - i) * 0.042;
      led.position.set(driverX + offset, 0.976, 0.472);
      group.add(led);
    }

    const columnGeo = new THREE.CylinderGeometry(0.026, 0.034, 0.22, 10);
    columnGeo.rotateX(Math.PI / 2);
    this.ownDisposables.push(columnGeo);
    const column = new THREE.Mesh(columnGeo, shared.carbonMat);
    column.position.set(driverX, 0.885, 0.47);
    group.add(column);

    const steeringWheelMount = new THREE.Group();
    steeringWheelMount.position.set(driverX, 0.885, 0.37);
    steeringWheelMount.rotation.x = -0.22;
    group.add(steeringWheelMount);

    const spin = new THREE.Group();
    this.steeringWheelSpin = spin;
    steeringWheelMount.add(spin);

    const rimGeo = new THREE.TorusGeometry(0.135, 0.017, 10, 28);
    this.ownDisposables.push(rimGeo);
    spin.add(new THREE.Mesh(rimGeo, shared.alcantaraMat));

    addBox(0.024, 0.038, 0.038, shared.topMarkerMat, 0, 0.135, 0, spin);
    addBox(0.115, 0.022, 0.014, shared.metalAccentMat, 0.065, -0.01, 0, spin);
    addBox(0.115, 0.022, 0.014, shared.metalAccentMat, -0.065, -0.01, 0, spin);
    addBox(0.026, 0.115, 0.014, shared.metalAccentMat, 0, -0.068, 0, spin);

    const hubGeo = new THREE.CylinderGeometry(0.042, 0.046, 0.028, 16);
    hubGeo.rotateX(Math.PI / 2);
    this.ownDisposables.push(hubGeo);
    spin.add(new THREE.Mesh(hubGeo, shared.carbonMat));

    this.wheelErsMat = new THREE.MeshStandardMaterial({
      color: 0x00e5ff,
      emissive: 0x334155,
      emissiveIntensity: 0.4,
    });
    this.ownDisposables.push(this.wheelErsMat);
    addBox(0.058, 0.01, 0.012, this.wheelErsMat, 0, 0.024, -0.012, spin);

    const upAxis = new THREE.Vector3(0, 1, 0);
    for (const side of [-1, 1]) {
      const pBottom = new THREE.Vector3(side * 0.78, 0.92, 0.78);
      const pTop = new THREE.Vector3(side * 0.74, 1.35, 0.38);
      const dir = new THREE.Vector3().subVectors(pTop, pBottom);
      const len = dir.length();
      const pillarGeo = new THREE.BoxGeometry(0.052, len, 0.06);
      this.ownDisposables.push(pillarGeo);
      const pillar = new THREE.Mesh(pillarGeo, shared.alcantaraMat);
      pillar.position.copy(pBottom).addScaledVector(dir, 0.5);
      pillar.quaternion.setFromUnitVectors(upAxis, dir.normalize());
      group.add(pillar);
    }

    addBox(1.52, 0.048, 0.1, shared.alcantaraMat, 0, 1.355, 0.37);
    addBox(1.5, 0.025, 1.2, shared.alcantaraMat, 0, 1.33, -0.25);
    addBox(0.02, 0.06, 0.02, shared.darkTrimMat, 0, 1.325, 0.41);
    addBox(0.18, 0.048, 0.028, shared.alcantaraMat, 0, 1.295, 0.41);

    const rearGlassGeo = new THREE.PlaneGeometry(0.16, 0.036);
    this.ownDisposables.push(rearGlassGeo);
    const rearMirrorGlass = new THREE.Mesh(rearGlassGeo, shared.mirrorGlassMat);
    rearMirrorGlass.position.set(0, 1.295, 0.394);
    rearMirrorGlass.rotation.y = Math.PI;
    group.add(rearMirrorGlass);

    for (const side of [-1, 1]) {
      addBox(0.09, 0.18, 1.25, shared.alcantaraMat, side * 0.81, 0.84, 0.12);
    }
    addBox(0.24, 0.2, 0.92, shared.carbonMat, -0.14, 0.78, 0.16);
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
      if (this.dashAccentMat) {
        this.dashAccentMat.color.set(colorHex);
        this.dashAccentMat.emissive.set(colorHex);
      }
      this.minimapFillMat.color.set(colorHex);
      this.minimapHaloMat.color.set(colorHex);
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
    if (active) {
      this.ensureCockpitBuilt();
    }
    this.cabinGlass.visible = !active;
    if (this.cockpitGroup) {
      this.cockpitGroup.visible = active;
    }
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
    this.minimapMarker.scale.set(scale, 1, scale);
    this.minimapDotBaseY = maxTrackElevation + (this.isLocal ? 26 : 24);
  }

  public updateFromState(state: CarKinematics, timeSec: number): void {
    const carY = state.y ?? 0;
    this.root.position.set(state.x, carY, state.z);
    this.root.rotation.y = state.yaw;
    // Keep minimap marker above the elevated minimap track ribbon
    this.minimapMarker.position.y = this.minimapDotBaseY - carY;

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
        _tmpVelDir.set(lv.side / spd, 0, lv.forward / spd);
        this.velArrow.setDirection(_tmpVelDir);
        this.velArrow.setLength(Math.min(7.5, 1.1 + spd * 0.1), 0.55, 0.35);
      } else {
        _tmpVelDir.set(0, 0, 1);
        this.velArrow.setDirection(_tmpVelDir);
        this.velArrow.setLength(0.8, 0.35, 0.2);
      }
    }

    // Keep chassis flat during turns (zero lateral roll) with subtle braking/nitro pitch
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

    // Cockpit steering wheel & dashboard shift LEDs (only when cockpit is active)
    if (this.isCockpitView && this.steeringWheelSpin && this.wheelErsMat) {
      this.steeringWheelSpin.rotation.z = -state.steerAngle * 1.45;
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

    // Brake light & Nitro GLSL shader uniforms (skip rendering flame cones when idle!)
    this.brakeLightMat.emissiveIntensity = state.isBraking ? 4.0 : 0.7;
    const targetFlame = state.isNitro ? 1.0 : 0.0;
    const nextIntensity =
      this.nitroMat.uniforms.uIntensity.value +
      (targetFlame - this.nitroMat.uniforms.uIntensity.value) * 0.22;
    this.nitroMat.uniforms.uIntensity.value = nextIntensity;
    const showFlame = nextIntensity > 0.02;
    if (showFlame) {
      this.nitroMat.uniforms.uTime.value = timeSec;
    }
    for (const flame of this.flameMeshes) {
      flame.visible = showFlame;
    }
  }

  public dispose(): void {
    this.nameSprite.material.map?.dispose();
    this.nameSprite.material.dispose();
    for (const item of this.ownDisposables) {
      item.dispose();
    }
  }
}
