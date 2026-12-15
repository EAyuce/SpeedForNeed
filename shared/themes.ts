import type { ThemeId } from './types';

export interface ThemePalette {
  id: ThemeId;
  name: string;
  subtitle: string;
  previewGradient: string;
  // Weather & surface physics
  isNight: boolean;
  isRainy: boolean;
  rainIntensity: number; // 0 (dry) .. 1 (heavy downpour)
  cloudCoverage: number; // 0 (clear) .. 1 (thick storm overcast)
  gripMultiplier: number; // Lateral cornering tire grip multiplier vs dry
  brakeGripMultiplier: number; // Braking tire grip multiplier vs dry
  tractionGripMultiplier: number; // Acceleration traction multiplier vs dry
  lateralDampingMultiplier: number; // Lateral slip recovery rate vs dry
  // Sky GLSL shader colors
  skyZenith: [number, number, number];
  skyHorizon: [number, number, number];
  skyGlow: [number, number, number];
  sunDirection: [number, number, number];
  sunColor: [number, number, number];
  starsIntensity: number;
  auroraIntensity: number;
  // Fog & lighting
  fogColor: number;
  fogNear: number;
  fogFar: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  dirColor: number;
  dirIntensity: number;
  // Environment & track surfaces (base modifiers, circuits override biome colors)
  groundPrimary: string;
  groundSecondary: string;
  asphaltBase: string;
  asphaltLine: string;
  asphaltRoughness: number;
  asphaltMetalness: number;
  curbA: string;
  curbB: string;
  barrierColor: number;
  neonAccent: number;
  neonSecondary: number;
  headlightsOn: boolean;
  streetLightsOn: boolean;
  underglowOn: boolean;
  propStyle: 'night' | 'morning' | 'rain';
}

export const THEMES: Record<ThemeId, ThemePalette> = {
  night: {
    id: 'night',
    name: '🌙 Gece',
    subtitle: 'Projektörlü kuru gece yarışı · Tam slick lastik tutuşu (%100)',
    previewGradient: 'linear-gradient(135deg, #060918 0%, #132248 58%, #ffd166 100%)',
    isNight: true,
    isRainy: false,
    rainIntensity: 0,
    cloudCoverage: 0.24,
    gripMultiplier: 1.0,
    brakeGripMultiplier: 1.0,
    tractionGripMultiplier: 1.0,
    lateralDampingMultiplier: 1.0,
    skyZenith: [0.012, 0.02, 0.06],
    skyHorizon: [0.06, 0.09, 0.19],
    skyGlow: [0.22, 0.34, 0.56],
    sunDirection: [-0.35, 0.42, -0.84],
    sunColor: [0.78, 0.86, 1.0],
    starsIntensity: 1.0,
    auroraIntensity: 0.0,
    fogColor: 0x090f20,
    fogNear: 130,
    fogFar: 520,
    hemiSky: 0x4b6399,
    hemiGround: 0x161926,
    hemiIntensity: 0.92,
    dirColor: 0xcfe0ff,
    dirIntensity: 1.05,
    groundPrimary: '#19221d',
    groundSecondary: '#1f2b24',
    asphaltBase: '#23262e',
    asphaltLine: '#e8edf5',
    asphaltRoughness: 0.72,
    asphaltMetalness: 0.12,
    curbA: '#e52521',
    curbB: '#f5f7fa',
    barrierColor: 0xc2c8d2,
    neonAccent: 0xffd166,
    neonSecondary: 0x38bdf8,
    headlightsOn: true,
    streetLightsOn: true,
    underglowOn: false,
    propStyle: 'night',
  },
  morning: {
    id: 'morning',
    name: '🌅 Sabah',
    subtitle: 'Berrak sabah güneşi & uzun gölgeler · Tam kuru pist tutuşu (%100)',
    previewGradient: 'linear-gradient(135deg, #2563a6 0%, #7ec2f0 55%, #ffd28a 100%)',
    isNight: false,
    isRainy: false,
    rainIntensity: 0,
    cloudCoverage: 0.36,
    gripMultiplier: 1.0,
    brakeGripMultiplier: 1.0,
    tractionGripMultiplier: 1.0,
    lateralDampingMultiplier: 1.0,
    skyZenith: [0.14, 0.42, 0.78],
    skyHorizon: [0.88, 0.78, 0.64],
    skyGlow: [1.0, 0.82, 0.52],
    sunDirection: [0.74, 0.28, -0.61],
    sunColor: [1.0, 0.88, 0.66],
    starsIntensity: 0.0,
    auroraIntensity: 0.0,
    fogColor: 0xc9d6e4,
    fogNear: 180,
    fogFar: 640,
    hemiSky: 0xdbeeff,
    hemiGround: 0x4a483d,
    hemiIntensity: 1.02,
    dirColor: 0xffe8c2,
    dirIntensity: 1.9,
    groundPrimary: '#366f34',
    groundSecondary: '#43843e',
    asphaltBase: '#343840',
    asphaltLine: '#f6f8fa',
    asphaltRoughness: 0.78,
    asphaltMetalness: 0.1,
    curbA: '#e52521',
    curbB: '#f7f7f7',
    barrierColor: 0xd6dce4,
    neonAccent: 0xe52521,
    neonSecondary: 0xffc83d,
    headlightsOn: false,
    streetLightsOn: false,
    underglowOn: false,
    propStyle: 'morning',
  },
  'morning-rain': {
    id: 'morning-rain',
    name: '🌧️ Sabah Yağmurlu',
    subtitle: 'Kapalı yağmurlu sabah · Islak asfalt (%85 tutuş) & daha uzun fren mesafesi',
    previewGradient: 'linear-gradient(135deg, #354759 0%, #5c758c 55%, #93b0c4 100%)',
    isNight: false,
    isRainy: true,
    rainIntensity: 0.82,
    cloudCoverage: 0.92,
    gripMultiplier: 0.85,
    brakeGripMultiplier: 0.82,
    tractionGripMultiplier: 0.84,
    lateralDampingMultiplier: 0.86,
    skyZenith: [0.22, 0.27, 0.34],
    skyHorizon: [0.46, 0.53, 0.6],
    skyGlow: [0.58, 0.64, 0.7],
    sunDirection: [0.52, 0.42, -0.74],
    sunColor: [0.76, 0.82, 0.88],
    starsIntensity: 0.0,
    auroraIntensity: 0.0,
    fogColor: 0x677786,
    fogNear: 75,
    fogFar: 330,
    hemiSky: 0x9cb1c4,
    hemiGround: 0x2c343b,
    hemiIntensity: 0.92,
    dirColor: 0xc2d2e0,
    dirIntensity: 0.82,
    groundPrimary: '#294c2c',
    groundSecondary: '#2f5932',
    asphaltBase: '#1d2129',
    asphaltLine: '#dce4ee',
    asphaltRoughness: 0.2,
    asphaltMetalness: 0.36,
    curbA: '#c9211e',
    curbB: '#d8dee6',
    barrierColor: 0xa2adb8,
    neonAccent: 0x38bdf8,
    neonSecondary: 0xf59e0b,
    headlightsOn: true,
    streetLightsOn: true,
    underglowOn: false,
    propStyle: 'rain',
  },
  'night-rain': {
    id: 'night-rain',
    name: '⛈️ Gece Yağmurlu',
    subtitle: 'Sağanak gece yarışı · Islak zemin (%80 tutuş) & su spreyi',
    previewGradient: 'linear-gradient(135deg, #050a14 0%, #162a42 55%, #38bdf8 100%)',
    isNight: true,
    isRainy: true,
    rainIntensity: 1.0,
    cloudCoverage: 0.98,
    gripMultiplier: 0.8,
    brakeGripMultiplier: 0.78,
    tractionGripMultiplier: 0.8,
    lateralDampingMultiplier: 0.82,
    skyZenith: [0.015, 0.025, 0.045],
    skyHorizon: [0.07, 0.11, 0.17],
    skyGlow: [0.16, 0.28, 0.42],
    sunDirection: [-0.3, 0.38, -0.87],
    sunColor: [0.55, 0.68, 0.85],
    starsIntensity: 0.0,
    auroraIntensity: 0.0,
    fogColor: 0x0b1522,
    fogNear: 58,
    fogFar: 265,
    hemiSky: 0x3b5878,
    hemiGround: 0x101822,
    hemiIntensity: 0.84,
    dirColor: 0x99bce0,
    dirIntensity: 0.72,
    groundPrimary: '#121c18',
    groundSecondary: '#18241f',
    asphaltBase: '#141922',
    asphaltLine: '#c8d6e5',
    asphaltRoughness: 0.14,
    asphaltMetalness: 0.46,
    curbA: '#b81d1a',
    curbB: '#c9d2dc',
    barrierColor: 0x7b8796,
    neonAccent: 0x38bdf8,
    neonSecondary: 0xffb703,
    headlightsOn: true,
    streetLightsOn: true,
    underglowOn: false,
    propStyle: 'rain',
  },
};

export const THEME_LIST: ThemePalette[] = Object.values(THEMES);
