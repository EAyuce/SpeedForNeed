import * as THREE from 'three';

interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  r: number;
  g: number;
  b: number;
  gravity: number;
}

const MAX_PARTICLES = 600;

/**
 * Lightweight GPU-friendly Point Cloud Particle System:
 * - Collision sparks (orange-yellow ballistic sparks)
 * - Drift tire smoke (rising translucent puffs)
 * - Nitro plasma trail (cyan-violet stream)
 */
export class ParticleSystem {
  public readonly points: THREE.Points;
  private readonly particles: Particle[] = [];
  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  private readonly geometry: THREE.BufferGeometry;

  constructor() {
    this.positions = new Float32Array(MAX_PARTICLES * 3);
    this.colors = new Float32Array(MAX_PARTICLES * 3);
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setAttribute('color', new THREE.BufferAttribute(this.colors, 3));
    this.geometry.setDrawRange(0, 0);

    const sparkCanvas = document.createElement('canvas');
    sparkCanvas.width = 64;
    sparkCanvas.height = 64;
    const sctx = sparkCanvas.getContext('2d')!;
    const grad = sctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
    grad.addColorStop(0.35, 'rgba(255, 230, 140, 0.9)');
    grad.addColorStop(1, 'rgba(255, 160, 40, 0)');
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

  public emitSparks(x: number, z: number, count = 24, intensity = 1): void {
    for (let i = 0; i < count; i++) {
      if (this.particles.length >= MAX_PARTICLES) this.particles.shift();
      const angle = Math.random() * Math.PI * 2;
      const spd = (5 + Math.random() * 14) * Math.min(1.8, Math.max(0.6, intensity));
      this.particles.push({
        x,
        y: 0.55 + Math.random() * 0.4,
        z,
        vx: Math.cos(angle) * spd,
        vy: 3.5 + Math.random() * 7.5,
        vz: Math.sin(angle) * spd,
        life: 0,
        maxLife: 0.25 + Math.random() * 0.35,
        r: 1.0,
        g: 0.6 + Math.random() * 0.35,
        b: 0.12,
        gravity: 19,
      });
    }
  }

  public emitDriftSmoke(x: number, z: number, vx: number, vz: number): void {
    if (this.particles.length >= MAX_PARTICLES) this.particles.shift();
    this.particles.push({
      x: x + (Math.random() - 0.5) * 0.45,
      y: 0.22,
      z: z + (Math.random() - 0.5) * 0.45,
      vx: vx * 0.15 + (Math.random() - 0.5) * 1.8,
      vy: 1.2 + Math.random() * 1.4,
      vz: vz * 0.15 + (Math.random() - 0.5) * 1.8,
      life: 0,
      maxLife: 0.45 + Math.random() * 0.3,
      r: 0.62,
      g: 0.66,
      b: 0.72,
      gravity: -0.6,
    });
  }

  public emitNitroTrail(x: number, z: number, backX: number, backZ: number): void {
    if (this.particles.length >= MAX_PARTICLES) this.particles.shift();
    this.particles.push({
      x: x + (Math.random() - 0.5) * 0.35,
      y: 0.36 + (Math.random() - 0.5) * 0.12,
      z: z + (Math.random() - 0.5) * 0.35,
      vx: backX * (8 + Math.random() * 6) + (Math.random() - 0.5) * 1.2,
      vy: (Math.random() - 0.3) * 1.0,
      vz: backZ * (8 + Math.random() * 6) + (Math.random() - 0.5) * 1.2,
      life: 0,
      maxLife: 0.18 + Math.random() * 0.16,
      r: 0.15,
      g: 0.85,
      b: 1.0,
      gravity: 0,
    });
  }

  public update(dt: number): void {
    let writeIdx = 0;
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.particles.splice(i, 1);
        continue;
      }
      p.vy -= p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.y < 0.08) {
        p.y = 0.08;
        p.vy *= -0.35;
      }

      const fade = 1 - p.life / p.maxLife;
      const i3 = writeIdx * 3;
      this.positions[i3] = p.x;
      this.positions[i3 + 1] = p.y;
      this.positions[i3 + 2] = p.z;
      this.colors[i3] = p.r * fade;
      this.colors[i3 + 1] = p.g * fade;
      this.colors[i3 + 2] = p.b * fade;
      writeIdx++;
    }

    this.geometry.setDrawRange(0, writeIdx);
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.color.needsUpdate = true;
  }

  public clear(): void {
    this.particles.length = 0;
    this.geometry.setDrawRange(0, 0);
  }
}
