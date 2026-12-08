import * as THREE from 'three';
import type { ThemePalette } from '../../../shared/themes';

/**
 * Custom GLSL Sky Dome Shader:
 * - Dynamic zenith/horizon/glow color gradient
 * - Procedural sun/moon disk with atmospheric scattering halo
 * - Procedural night starfield
 * - Animated Aurora Borealis bands for Arctic theme
 */
export function createSkyDomeMaterial(theme: ThemePalette): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uZenith: { value: new THREE.Vector3(...theme.skyZenith) },
      uHorizon: { value: new THREE.Vector3(...theme.skyHorizon) },
      uGlow: { value: new THREE.Vector3(...theme.skyGlow) },
      uSunDir: { value: new THREE.Vector3(...theme.sunDirection).normalize() },
      uSunColor: { value: new THREE.Vector3(...theme.sunColor) },
      uStars: { value: theme.starsIntensity },
      uAurora: { value: theme.auroraIntensity },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uZenith;
      uniform vec3 uHorizon;
      uniform vec3 uGlow;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform float uStars;
      uniform float uAurora;

      varying vec3 vWorldDir;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash(i);
        float b = hash(i + vec2(1.0, 0.0));
        float c = hash(i + vec2(0.0, 1.0));
        float d = hash(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = clamp(dir.y, 0.0, 1.0);

        // Smooth sky vertical gradient
        vec3 col = mix(uHorizon, uZenith, pow(h, 0.55));

        // Horizon atmospheric glow band
        float horizonBand = exp(-abs(dir.y) * 9.0);
        col += uGlow * horizonBand * 0.32;

        // Sun / Moon disk & halo
        float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
        float sunHalo = pow(sunDot, 12.0) * 0.45;
        float sunDisk = smoothstep(0.9965, 0.9992, sunDot) * 1.4;
        col += uSunColor * (sunHalo + sunDisk);

        // Procedural twinkling starfield
        if (uStars > 0.01 && dir.y > 0.05) {
          vec2 uv = dir.xz / (dir.y + 0.35) * 48.0;
          vec2 cell = floor(uv);
          vec2 f = fract(uv) - 0.5;
          float rnd = hash(cell);
          if (rnd > 0.965) {
            float d = length(f);
            float twinkle = 0.65 + 0.35 * sin(uTime * 3.0 + rnd * 60.0);
            float star = smoothstep(0.18, 0.02, d) * twinkle * smoothstep(0.05, 0.28, dir.y);
            col += vec3(0.85, 0.92, 1.0) * star * uStars;
          }
        }

        // Animated Aurora Borealis waves (Arctic Twilight theme)
        if (uAurora > 0.01 && dir.y > 0.08) {
          vec2 aUv = vec2(atan(dir.x, dir.z) * 1.8, dir.y * 5.0);
          float wave1 = sin(aUv.x * 2.4 + uTime * 0.35 + noise(aUv * 1.5) * 2.2);
          float wave2 = sin(aUv.x * 4.1 - uTime * 0.25 + noise(aUv * 2.5) * 1.8);
          float ribbon = exp(-pow((dir.y - 0.32 - wave1 * 0.08 - wave2 * 0.04) * 9.0, 2.0));
          float shimmer = 0.65 + 0.35 * noise(vec2(aUv.x * 8.0, uTime * 0.6));
          vec3 auroraCol = mix(vec3(0.1, 0.95, 0.65), vec3(0.45, 0.25, 0.95), smoothstep(0.22, 0.48, dir.y));
          col += auroraCol * ribbon * shimmer * uAurora * 0.85;
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

export function updateSkyDomeTheme(mat: THREE.ShaderMaterial, theme: ThemePalette): void {
  mat.uniforms.uZenith.value.set(...theme.skyZenith);
  mat.uniforms.uHorizon.value.set(...theme.skyHorizon);
  mat.uniforms.uGlow.value.set(...theme.skyGlow);
  mat.uniforms.uSunDir.value.set(...theme.sunDirection).normalize();
  mat.uniforms.uSunColor.value.set(...theme.sunColor);
  mat.uniforms.uStars.value = theme.starsIntensity;
  mat.uniforms.uAurora.value = theme.auroraIntensity;
}

/**
 * Custom GLSL Nitro Exhaust Flame Shader:
 * Flickering vertex displacement + plasma core-to-tip gradient.
 */
export function createNitroFlameMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 0 },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uIntensity;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec3 p = position;
        // Cone stretches along -Z with flickering wave
        float flicker = sin(uTime * 55.0 + p.z * 8.0) * 0.06 * (1.0 - uv.y);
        p.x += flicker;
        p.y += cos(uTime * 48.0 + p.z * 7.0) * 0.05 * (1.0 - uv.y);
        p.z *= (0.4 + uIntensity * 1.15);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uIntensity;
      varying vec2 vUv;
      void main() {
        float core = smoothstep(0.0, 0.85, vUv.y);
        float pulse = 0.85 + 0.15 * sin(uTime * 60.0 + vUv.y * 12.0);
        vec3 outerCol = vec3(0.0, 0.72, 1.0);
        vec3 innerCol = vec3(0.95, 0.98, 1.0);
        vec3 tipCol = vec3(0.55, 0.18, 1.0);
        vec3 col = mix(tipCol, outerCol, smoothstep(0.0, 0.5, vUv.y));
        col = mix(col, innerCol, smoothstep(0.55, 1.0, vUv.y));
        float alpha = core * pulse * uIntensity;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/**
 * Procedural asphalt road texture with lane markings and grain.
 */
export function createRoadTexture(theme: ThemePalette): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = theme.asphaltBase;
  ctx.fillRect(0, 0, 512, 512);

  // Fine asphalt mineral grain
  for (let i = 0; i < 9000; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const v = Math.random() > 0.5 ? 255 : 0;
    ctx.fillStyle = `rgba(${v},${v},${v},${0.03 + Math.random() * 0.05})`;
    ctx.fillRect(x, y, 2, 2);
  }

  // Tire rubber wear bands
  ctx.fillStyle = 'rgba(0,0,0,0.16)';
  ctx.fillRect(92, 0, 54, 512);
  ctx.fillRect(366, 0, 54, 512);

  // Outer solid shoulder lines
  ctx.fillStyle = theme.asphaltLine;
  ctx.globalAlpha = 0.85;
  ctx.fillRect(16, 0, 10, 512);
  ctx.fillRect(486, 0, 10, 512);

  // Center dashed line
  ctx.globalAlpha = 0.9;
  for (let y = 24; y < 512; y += 128) {
    ctx.fillRect(250, y, 12, 68);
  }
  ctx.globalAlpha = 1.0;

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Procedural red/white or neon alternating curb texture.
 */
export function createCurbTexture(theme: ThemePalette): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = theme.curbA;
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = theme.curbB;
  ctx.fillRect(0, 128, 128, 128);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Procedural ground terrain texture matching the active theme.
 */
export function createGroundTexture(theme: ThemePalette): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = theme.groundPrimary;
  ctx.fillRect(0, 0, 512, 512);

  // Subtle checkerboard/grid or natural patches
  if (theme.propStyle === 'cyber') {
    ctx.strokeStyle = 'rgba(0, 240, 255, 0.14)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= 512; i += 64) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 512);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(512, i);
      ctx.stroke();
    }
  } else {
    ctx.fillStyle = theme.groundSecondary;
    for (let i = 0; i < 700; i++) {
      const x = Math.random() * 512;
      const y = Math.random() * 512;
      const r = 4 + Math.random() * 14;
      ctx.globalAlpha = 0.25;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1.0;
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(36, 36);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Procedural Start/Finish checkered banner texture.
 */
export function createCheckeredTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  const sq = 16;
  for (let y = 0; y < 64; y += sq) {
    for (let x = 0; x < 256; x += sq) {
      ctx.fillStyle = ((x / sq + y / sq) % 2 === 0) ? '#ffffff' : '#111111';
      ctx.fillRect(x, y, sq, sq);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
