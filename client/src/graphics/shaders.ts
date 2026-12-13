import * as THREE from 'three';
import type { ThemePalette } from '../../../shared/themes';
import type { TrackEnvironment } from '../../../shared/track';

/**
 * Custom GLSL Sky Dome Shader:
 * - Dynamic zenith/horizon/glow color gradient (Night, Morning, Morning Rain, Night Rain)
 * - Procedural sun/moon disk with atmospheric scattering halo
 * - Procedural twinkling starfield (clear night)
 * - Animated layered storm/morning clouds (uClouds)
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
      uClouds: { value: theme.cloudCoverage },
      uIsNight: { value: theme.isNight ? 1.0 : 0.0 },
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
      uniform float uClouds;
      uniform float uIsNight;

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

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p = p * 2.05 + vec2(17.1, 31.7);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = clamp(dir.y, 0.0, 1.0);

        // Smooth sky vertical gradient
        vec3 col = mix(uHorizon, uZenith, pow(h, 0.55));

        // Horizon atmospheric glow band
        float horizonBand = exp(-abs(dir.y) * 8.5);
        col += uGlow * horizonBand * (0.32 * (1.0 - uClouds * 0.55));

        // Sun / Moon disk & halo (attenuated by heavy rain clouds)
        float sunVis = 1.0 - uClouds * 0.85;
        float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
        float sunHalo = pow(sunDot, 10.0) * 0.48 * sunVis;
        float sunDisk = smoothstep(0.9962, 0.9992, sunDot) * 1.45 * max(0.0, 1.0 - uClouds * 1.2);
        col += uSunColor * (sunHalo + sunDisk);

        // Procedural twinkling starfield (visible on clear night)
        if (uStars > 0.01 && dir.y > 0.05) {
          vec2 uv = dir.xz / (dir.y + 0.35) * 48.0;
          vec2 cell = floor(uv);
          vec2 f = fract(uv) - 0.5;
          float rnd = hash(cell);
          if (rnd > 0.964) {
            float d = length(f);
            float twinkle = 0.65 + 0.35 * sin(uTime * 2.8 + rnd * 60.0);
            float star = smoothstep(0.18, 0.02, d) * twinkle * smoothstep(0.05, 0.28, dir.y);
            col += vec3(0.86, 0.92, 1.0) * star * uStars * (1.0 - uClouds * 0.9);
          }
        }

        // Animated volumetric cloud layer (wispy in morning, thick storm deck in rain)
        if (uClouds > 0.04 && dir.y > 0.01) {
          vec2 cUv = dir.xz / (dir.y + 0.22) * 1.35 + vec2(uTime * 0.018, uTime * 0.008);
          float c1 = fbm(cUv * 1.4);
          float c2 = fbm(cUv * 3.1 - vec2(uTime * 0.022, 0.0));
          float cloudDensity = smoothstep(1.0 - uClouds * 0.92, 1.05 - uClouds * 0.35, c1 * 0.72 + c2 * 0.28);
          float fadeHorizon = smoothstep(0.01, 0.24, dir.y);

          vec3 cloudBright = uIsNight > 0.5
            ? vec3(0.11, 0.16, 0.24)
            : mix(vec3(0.95, 0.92, 0.88), vec3(0.54, 0.60, 0.66), uClouds);
          vec3 cloudDark = uIsNight > 0.5
            ? vec3(0.03, 0.05, 0.08)
            : mix(vec3(0.68, 0.73, 0.80), vec3(0.24, 0.29, 0.35), uClouds);
          vec3 cloudCol = mix(cloudDark, cloudBright, smoothstep(0.28, 0.78, c2));

          col = mix(col, cloudCol, clamp(cloudDensity * fadeHorizon * (0.45 + 0.52 * uClouds), 0.0, 0.92));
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
  mat.uniforms.uClouds.value = theme.cloudCoverage;
  mat.uniforms.uIsNight.value = theme.isNight ? 1.0 : 0.0;
}

/**
 * Custom GLSL Nitro / ERS Exhaust Flame Shader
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

function shadeHex(hex: string, factor: number): string {
  const c = new THREE.Color(hex);
  c.multiplyScalar(factor);
  return `#${c.getHexString()}`;
}

/**
 * Procedural asphalt road texture with real FIA white track-limit lines,
 * tire rubber wear tracks, and glossy wet puddle streaks when raining.
 */
export function createRoadTexture(theme: ThemePalette): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = theme.asphaltBase;
  ctx.fillRect(0, 0, 512, 512);

  // Fine asphalt mineral aggregate grain
  for (let i = 0; i < 9500; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const v = Math.random() > 0.5 ? 255 : 0;
    ctx.fillStyle = `rgba(${v},${v},${v},${0.028 + Math.random() * 0.045})`;
    ctx.fillRect(x, y, 2, 2);
  }

  // Rubbered-in racing line tracks
  ctx.fillStyle = theme.isRainy ? 'rgba(6, 10, 18, 0.28)' : 'rgba(0, 0, 0, 0.15)';
  ctx.fillRect(92, 0, 56, 512);
  ctx.fillRect(364, 0, 56, 512);

  // Subtle glossy standing-water sheen bands in rainy weather
  if (theme.isRainy) {
    for (let i = 0; i < 24; i++) {
      const px = 40 + Math.random() * 432;
      const py = Math.random() * 512;
      const rw = 24 + Math.random() * 56;
      const rh = 60 + Math.random() * 140;
      const grad = ctx.createRadialGradient(px, py, 2, px, py, Math.max(rw, rh) * 0.5);
      grad.addColorStop(0, 'rgba(180, 215, 245, 0.16)');
      grad.addColorStop(1, 'rgba(180, 215, 245, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(px - rw, py - rh, rw * 2, rh * 2);
    }
  }

  // Crisp FIA solid white outer track-limit lines
  ctx.fillStyle = theme.asphaltLine;
  ctx.globalAlpha = theme.isRainy ? 0.78 : 0.92;
  ctx.fillRect(14, 0, 10, 512);
  ctx.fillRect(488, 0, 10, 512);
  ctx.globalAlpha = 1.0;

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Procedural circuit-authentic FIA kerb texture (2-color red/white or 3-color national kerbs!).
 */
export function createCurbTexture(env: TrackEnvironment, theme: ThemePalette): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 384;
  const ctx = canvas.getContext('2d')!;

  const dim = theme.isRainy ? 0.82 : theme.isNight ? 0.9 : 1.0;
  const colA = shadeHex(env.curbA, dim);
  const colB = shadeHex(env.curbB, dim);

  if (env.curbC) {
    const colC = shadeHex(env.curbC, dim);
    ctx.fillStyle = colA;
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = colB;
    ctx.fillRect(0, 128, 128, 128);
    ctx.fillStyle = colC;
    ctx.fillRect(0, 256, 128, 128);
  } else {
    ctx.fillStyle = colA;
    ctx.fillRect(0, 0, 128, 192);
    ctx.fillStyle = colB;
    ctx.fillRect(0, 192, 128, 192);
  }

  // Subtle ridged concrete kerb grooves
  ctx.fillStyle = 'rgba(0, 0, 0, 0.14)';
  for (let y = 0; y < 384; y += 16) {
    ctx.fillRect(0, y, 128, 3);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Procedural runoff texture matching each real-world circuit:
 * - Bahrain: FIA dark tarmac runoff with iconic painted crimson-white diagonal stripes!
 * - Monza: Realistic pea-gravel trap texture with raked safety grooves!
 * - Interlagos / Monaco / Nürburgring: Asphalt runoff or Eifel grass verge!
 */
export function createRunoffTexture(env: TrackEnvironment, theme: ThemePalette): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  const dim = theme.isNight ? (theme.isRainy ? 0.45 : 0.58) : theme.isRainy ? 0.72 : 1.0;
  ctx.fillStyle = shadeHex(env.runoffColor, dim);
  ctx.fillRect(0, 0, 512, 512);

  if (env.biome === 'desert-bahrain') {
    // Iconic Bahrain International Circuit crimson & white striped tarmac runoff!
    const stripeRed = shadeHex(env.runoffAccentColor ?? '#d91f26', dim);
    const stripeWhite = shadeHex('#e6e9ef', dim * 0.9);
    ctx.save();
    ctx.strokeStyle = stripeRed;
    ctx.lineWidth = 34;
    for (let i = -512; i < 1024; i += 116) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + 240, 512);
      ctx.stroke();
    }
    ctx.strokeStyle = stripeWhite;
    ctx.lineWidth = 10;
    for (let i = -512 + 24; i < 1024; i += 116) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + 240, 512);
      ctx.stroke();
    }
    ctx.restore();
    // Subtle blown Sakhir desert sand dusting along outer edge
    const sandGrad = ctx.createLinearGradient(0, 0, 512, 0);
    sandGrad.addColorStop(0, 'rgba(198, 158, 107, 0.0)');
    sandGrad.addColorStop(0.75, 'rgba(198, 158, 107, 0.14)');
    sandGrad.addColorStop(1, 'rgba(198, 158, 107, 0.35)');
    ctx.fillStyle = sandGrad;
    ctx.fillRect(0, 0, 512, 512);
  } else if (env.runoffSurface === 'gravel') {
    // Raked FIA gravel trap stones & longitudinal drag grooves
    for (let x = 0; x < 512; x += 24) {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.09)';
      ctx.fillRect(x, 0, 6, 512);
    }
    for (let i = 0; i < 11000; i++) {
      const x = Math.random() * 512;
      const y = Math.random() * 512;
      const v = Math.random() > 0.5 ? 235 : 40;
      ctx.fillStyle = `rgba(${v},${v},${v - 10},${0.06 + Math.random() * 0.12})`;
      ctx.fillRect(x, y, 3, 3);
    }
  } else if (env.runoffSurface === 'sand') {
    // Raked desert sand runoff trap with wind grooves & fine golden grain
    for (let x = 0; x < 512; x += 22) {
      ctx.fillStyle = 'rgba(130, 88, 42, 0.11)';
      ctx.fillRect(x, 0, 7, 512);
    }
    for (let i = 0; i < 9500; i++) {
      const x = Math.random() * 512;
      const y = Math.random() * 512;
      ctx.fillStyle =
        Math.random() > 0.5
          ? `rgba(255,235,195,${0.06 + Math.random() * 0.1})`
          : `rgba(110,75,35,${0.05 + Math.random() * 0.1})`;
      ctx.fillRect(x, y, 3, 3);
    }
  } else if (env.runoffSurface === 'grass') {
    if (env.terrainTheme === 'snow') {
      // Compacted snow-covered winter verge with subtle frost drifts & ice sparkle
      for (let y = 0; y < 512; y += 26) {
        ctx.fillStyle = 'rgba(145, 175, 210, 0.14)';
        ctx.fillRect(0, y, 512, 10);
      }
      for (let i = 0; i < 5500; i++) {
        const x = Math.random() * 512;
        const y = Math.random() * 512;
        ctx.fillStyle =
          Math.random() > 0.45 ? 'rgba(255, 255, 255, 0.22)' : 'rgba(140, 170, 205, 0.14)';
        ctx.fillRect(x, y, 3, 3);
      }
    } else {
      // Grass verge with mowed texture
      for (let i = 0; i < 4000; i++) {
        const x = Math.random() * 512;
        const y = Math.random() * 512;
        ctx.fillStyle = Math.random() > 0.5 ? 'rgba(90, 150, 70, 0.14)' : 'rgba(15, 35, 15, 0.18)';
        ctx.fillRect(x, y, 4, 8);
      }
    }
  } else {
    // Painted FIA asphalt runoff (Interlagos / Monaco / Neon Ring)
    for (let i = 0; i < 5000; i++) {
      const x = Math.random() * 512;
      const y = Math.random() * 512;
      const v = Math.random() > 0.5 ? 255 : 0;
      ctx.fillStyle = `rgba(${v},${v},${v},0.04)`;
      ctx.fillRect(x, y, 2, 2);
    }
    if (env.runoffAccentColor) {
      ctx.fillStyle = shadeHex(env.runoffAccentColor, dim * 0.85);
      ctx.globalAlpha = 0.35;
      for (let y = 0; y < 512; y += 64) {
        ctx.fillRect(0, y, 512, 24);
      }
      ctx.globalAlpha = 1.0;
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Procedural ground terrain texture matching the circuit's real-world biome,
 * naturally shaded for Night, Morning, Morning Rain, and Night Rain.
 */
export function createGroundTexture(env: TrackEnvironment, theme: ThemePalette): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  const isSnow = env.terrainTheme === 'snow';
  const dim = theme.isNight
    ? theme.isRainy
      ? isSnow
        ? 0.5
        : 0.36
      : isSnow
        ? 0.62
        : 0.48
    : theme.isRainy
      ? isSnow
        ? 0.84
        : 0.76
      : 1.0;

  ctx.fillStyle = shadeHex(env.groundPrimary, dim);
  ctx.fillRect(0, 0, 512, 512);

  if (env.terrainTheme === 'sand') {
    // Wind-swept desert sand ripples & golden dune shading
    ctx.fillStyle = shadeHex(env.groundSecondary, dim);
    for (let y = 0; y < 512; y += 18) {
      ctx.globalAlpha = 0.24;
      ctx.beginPath();
      ctx.moveTo(0, y);
      for (let x = 0; x <= 512; x += 64) {
        ctx.lineTo(x, y + Math.sin(x * 0.025 + y * 0.08) * 6);
      }
      ctx.lineTo(512, y + 10);
      ctx.lineTo(0, y + 10);
      ctx.closePath();
      ctx.fill();
    }
    ctx.globalAlpha = 1.0;
    for (let i = 0; i < 5500; i++) {
      const x = Math.random() * 512;
      const y = Math.random() * 512;
      ctx.fillStyle = Math.random() > 0.5 ? 'rgba(255,235,195,0.08)' : 'rgba(95,62,28,0.09)';
      ctx.fillRect(x, y, 2, 2);
    }
  } else if (env.terrainTheme === 'snow') {
    // Soft wind-drifted snow waves, cool glacial shadow pockets & fine crystalline sparkle
    ctx.fillStyle = shadeHex(env.groundSecondary, dim);
    for (let y = 0; y < 512; y += 22) {
      ctx.globalAlpha = 0.28;
      ctx.beginPath();
      ctx.moveTo(0, y);
      for (let x = 0; x <= 512; x += 64) {
        ctx.lineTo(x, y + Math.sin(x * 0.02 + y * 0.06) * 7);
      }
      ctx.lineTo(512, y + 12);
      ctx.lineTo(0, y + 12);
      ctx.closePath();
      ctx.fill();
    }
    ctx.globalAlpha = 0.22;
    for (let i = 0; i < 420; i++) {
      const x = Math.random() * 512;
      const y = Math.random() * 512;
      const r = 8 + Math.random() * 20;
      ctx.fillStyle = Math.random() > 0.5 ? '#ffffff' : shadeHex(env.groundSecondary, dim * 0.94);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1.0;
    for (let i = 0; i < 6000; i++) {
      const x = Math.random() * 512;
      const y = Math.random() * 512;
      ctx.fillStyle = Math.random() > 0.35 ? 'rgba(255,255,255,0.16)' : 'rgba(130,165,205,0.12)';
      ctx.fillRect(x, y, 2, 2);
    }
  } else {
    // Lush green grass meadow patches & fine organic grass texture
    ctx.fillStyle = shadeHex(env.groundSecondary, dim);
    for (let i = 0; i < 820; i++) {
      const x = Math.random() * 512;
      const y = Math.random() * 512;
      const r = 6 + Math.random() * 18;
      ctx.globalAlpha = 0.26;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1.0;
    for (let i = 0; i < 5200; i++) {
      const x = Math.random() * 512;
      const y = Math.random() * 512;
      ctx.fillStyle = Math.random() > 0.5 ? 'rgba(165,230,120,0.08)' : 'rgba(18,52,20,0.09)';
      ctx.fillRect(x, y, 2, 4);
    }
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
      ctx.fillStyle = (x / sq + y / sq) % 2 === 0 ? '#ffffff' : '#111111';
      ctx.fillRect(x, y, sq, sq);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
