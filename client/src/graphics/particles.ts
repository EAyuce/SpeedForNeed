import * as THREE from 'three';

const MAX_PARTICLES = 900;

/**
 * Zero-Allocation Flat-TypedArray GPU Point Cloud Particle System:
 * - Zero JS object allocations, zero Array.shift()/splice() overhead (O(1) swap-remove)
 * - Collision sparks, wet-track water spray rooster-tails, gravel dust, and ERS plasma trail
 */
export class ParticleSystem {
  public readonly points: THREE.Points;
  private count = 0;

  private readonly px = new Float32Array(MAX_PARTICLES);
  private readonly py = new Float32Array(MAX_PARTICLES);
  private readonly pz = new Float32Array(MAX_PARTICLES);
  private readonly groundY = new Float32Array(MAX_PARTICLES);
  private readonly vx = new Float32Array(MAX_PARTICLES);
  private readonly vy = new Float32Array(MAX_PARTICLES);
  private readonly vz = new Float32Array(MAX_PARTICLES);
  private readonly life = new Float32Array(MAX_PARTICLES);
  private readonly maxLife = new Float32Array(MAX_PARTICLES);
  private readonly pr = new Float32Array(MAX_PARTICLES);
  private readonly pg = new Float32Array(MAX_PARTICLES);
  private readonly pb = new Float32Array(MAX_PARTICLES);
  private readonly grav = new Float32Array(MAX_PARTICLES);

  private readonly positions = new Float32Array(MAX_PARTICLES * 3);
  private readonly colors = new Float32Array(MAX_PARTICLES * 3);
  private readonly geometry: THREE.BufferGeometry;
  private readonly posAttr: THREE.BufferAttribute;
  private readonly colAttr: THREE.BufferAttribute;
  private writeCursor = 0;

  constructor() {
    this.geometry = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.positions, 3);
    this.colAttr = new THREE.BufferAttribute(this.colors, 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.colAttr.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('position', this.posAttr);
    this.geometry.setAttribute('color', this.colAttr);
    this.geometry.setDrawRange(0, 0);

    const sparkCanvas = document.createElement('canvas');
    sparkCanvas.width = 64;
    sparkCanvas.height = 64;
    const sctx = sparkCanvas.getContext('2d')!;
    const grad = sctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
    grad.addColorStop(0.4, 'rgba(245, 250, 255, 0.72)');
    grad.addColorStop(1, 'rgba(230, 240, 255, 0)');
    sctx.fillStyle = grad;
    sctx.fillRect(0, 0, 64, 64);
    const sparkTex = new THREE.CanvasTexture(sparkCanvas);

    const mat = new THREE.PointsMaterial({
      size: 0.42,
      map: sparkTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.points = new THREE.Points(this.geometry, mat);
    this.points.frustumCulled = false;
  }

  private spawn(
    x: number,
    y: number,
    z: number,
    gY: number,
    vx: number,
    vy: number,
    vz: number,
    maxL: number,
    r: number,
    g: number,
    b: number,
    gravity: number
  ): void {
    let idx: number;
    if (this.count < MAX_PARTICLES) {
      idx = this.count++;
    } else {
      idx = this.writeCursor;
      this.writeCursor = (this.writeCursor + 1) % MAX_PARTICLES;
    }
    this.px[idx] = x;
    this.py[idx] = y;
    this.pz[idx] = z;
    this.groundY[idx] = gY;
    this.vx[idx] = vx;
    this.vy[idx] = vy;
    this.vz[idx] = vz;
    this.life[idx] = 0;
    this.maxLife[idx] = maxL;
    this.pr[idx] = r;
    this.pg[idx] = g;
    this.pb[idx] = b;
    this.grav[idx] = gravity;
  }

  public emitSparks(x: number, z: number, count = 24, intensity = 1, baseY = 0): void {
    const scale = Math.min(1.8, Math.max(0.6, intensity));
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const spd = (5 + Math.random() * 14) * scale;
      this.spawn(
        x,
        baseY + 0.55 + Math.random() * 0.4,
        z,
        baseY + 0.08,
        Math.cos(angle) * spd,
        3.5 + Math.random() * 7.5,
        Math.sin(angle) * spd,
        0.25 + Math.random() * 0.35,
        1.0,
        0.6 + Math.random() * 0.35,
        0.12,
        19
      );
    }
  }

  public emitDriftSmoke(x: number, z: number, vx: number, vz: number, baseY = 0): void {
    this.spawn(
      x + (Math.random() - 0.5) * 0.45,
      baseY + 0.22,
      z + (Math.random() - 0.5) * 0.45,
      baseY + 0.08,
      vx * 0.15 + (Math.random() - 0.5) * 1.8,
      1.2 + Math.random() * 1.4,
      vz * 0.15 + (Math.random() - 0.5) * 1.8,
      0.45 + Math.random() * 0.3,
      0.62,
      0.66,
      0.72,
      -0.6
    );
  }

  public emitNitroTrail(x: number, z: number, backX: number, backZ: number, baseY = 0): void {
    const spd = 8 + Math.random() * 6;
    this.spawn(
      x + (Math.random() - 0.5) * 0.35,
      baseY + 0.42 + (Math.random() - 0.5) * 0.12,
      z + (Math.random() - 0.5) * 0.35,
      baseY + 0.08,
      backX * spd + (Math.random() - 0.5) * 1.2,
      (Math.random() - 0.3) * 1.0,
      backZ * spd + (Math.random() - 0.5) * 1.2,
      0.18 + Math.random() * 0.16,
      0.15,
      0.85,
      1.0,
      0
    );
  }

  public emitRainSpray(
    x: number,
    z: number,
    backX: number,
    backZ: number,
    speedMs: number,
    baseY = 0,
    isNight = false
  ): void {
    const num = speedMs > 45 ? 3 : 2;
    const speedRatio = Math.min(1.4, speedMs / 55);
    const bright = isNight ? 0.45 : 0.62;
    const r = bright * 0.85;
    const g = bright * 0.94;
    const b = bright * 1.05;
    for (let i = 0; i < num; i++) {
      const spd = (4 + Math.random() * 7) * speedRatio;
      this.spawn(
        x + (Math.random() - 0.5) * 0.75,
        baseY + 0.25 + Math.random() * 0.35,
        z + (Math.random() - 0.5) * 0.75,
        baseY + 0.05,
        backX * spd + (Math.random() - 0.5) * 2.2,
        (1.5 + Math.random() * 2.8) * speedRatio,
        backZ * spd + (Math.random() - 0.5) * 2.2,
        0.24 + Math.random() * 0.24,
        r,
        g,
        b,
        5.5
      );
    }
  }

  public emitGravelDust(x: number, z: number, backX: number, backZ: number, baseY = 0): void {
    const spd = 3 + Math.random() * 4;
    this.spawn(
      x + (Math.random() - 0.5) * 0.9,
      baseY + 0.22 + Math.random() * 0.2,
      z + (Math.random() - 0.5) * 0.9,
      baseY + 0.05,
      backX * spd + (Math.random() - 0.5) * 2.5,
      1.4 + Math.random() * 2.2,
      backZ * spd + (Math.random() - 0.5) * 2.5,
      0.34 + Math.random() * 0.25,
      0.58,
      0.5,
      0.36,
      4.5
    );
  }

  public update(dt: number): void {
    let n = this.count;
    if (n === 0) {
      if (this.geometry.drawRange.count !== 0) {
        this.geometry.setDrawRange(0, 0);
      }
      return;
    }

    const px = this.px;
    const py = this.py;
    const pz = this.pz;
    const groundY = this.groundY;
    const vx = this.vx;
    const vy = this.vy;
    const vz = this.vz;
    const life = this.life;
    const maxLife = this.maxLife;
    const pr = this.pr;
    const pg = this.pg;
    const pb = this.pb;
    const grav = this.grav;
    const positions = this.positions;
    const colors = this.colors;

    let i = 0;
    while (i < n) {
      const nextLife = life[i] + dt;
      if (nextLife >= maxLife[i]) {
        // O(1) swap-remove with last active slot
        n--;
        if (i < n) {
          px[i] = px[n];
          py[i] = py[n];
          pz[i] = pz[n];
          groundY[i] = groundY[n];
          vx[i] = vx[n];
          vy[i] = vy[n];
          vz[i] = vz[n];
          life[i] = life[n];
          maxLife[i] = maxLife[n];
          pr[i] = pr[n];
          pg[i] = pg[n];
          pb[i] = pb[n];
          grav[i] = grav[n];
        }
        continue;
      }

      life[i] = nextLife;
      vy[i] -= grav[i] * dt;
      px[i] += vx[i] * dt;
      py[i] += vy[i] * dt;
      pz[i] += vz[i] * dt;
      if (py[i] < groundY[i]) {
        py[i] = groundY[i];
        vy[i] *= -0.35;
      }

      const fade = 1 - nextLife / maxLife[i];
      const i3 = i * 3;
      positions[i3] = px[i];
      positions[i3 + 1] = py[i];
      positions[i3 + 2] = pz[i];
      colors[i3] = pr[i] * fade;
      colors[i3 + 1] = pg[i] * fade;
      colors[i3 + 2] = pb[i] * fade;
      i++;
    }

    this.count = n;
    this.geometry.setDrawRange(0, n);
    if (n > 0) {
      this.posAttr.needsUpdate = true;
      this.colAttr.needsUpdate = true;
    }
  }

  public clear(): void {
    this.count = 0;
    this.writeCursor = 0;
    this.geometry.setDrawRange(0, 0);
  }
}
