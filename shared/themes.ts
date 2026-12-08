import type { ThemeId } from './types';

export interface ThemePalette {
  id: ThemeId;
  name: string;
  subtitle: string;
  previewGradient: string;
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
  // Environment & track surfaces
  groundPrimary: string;
  groundSecondary: string;
  asphaltBase: string;
  asphaltLine: string;
  asphaltRoughness: number;
  curbA: string;
  curbB: string;
  barrierColor: number;
  neonAccent: number;
  neonSecondary: number;
  headlightsOn: boolean;
  streetLightsOn: boolean;
  underglowOn: boolean;
  propStyle: 'cyber' | 'coastal' | 'gp' | 'arctic';
}

export const THEMES: Record<ThemeId, ThemePalette> = {
  'night-neon': {
    id: 'night-neon',
    name: 'Gece Neon',
    subtitle: 'NFS Underground atmosferi, dinamik farlar & neon ışık kemerleri',
    previewGradient: 'linear-gradient(135deg, #0b0622 0%, #2b0f54 55%, #00e5ff 100%)',
    skyZenith: [0.02, 0.02, 0.08],
    skyHorizon: [0.14, 0.05, 0.28],
    skyGlow: [0.0, 0.78, 1.0],
    sunDirection: [-0.3, 0.35, -0.85],
    sunColor: [0.75, 0.85, 1.0],
    starsIntensity: 1.0,
    auroraIntensity: 0.0,
    fogColor: 0x0b071c,
    fogNear: 95,
    fogFar: 420,
    hemiSky: 0x5c4bb8,
    hemiGround: 0x1b1433,
    hemiIntensity: 1.05,
    dirColor: 0xb8d0ff,
    dirIntensity: 1.05,
    groundPrimary: '#0b0a18',
    groundSecondary: '#15122b',
    asphaltBase: '#1b1d28',
    asphaltLine: '#00f0ff',
    asphaltRoughness: 0.38,
    curbA: '#00f0ff',
    curbB: '#ff2e97',
    barrierColor: 0x1e2036,
    neonAccent: 0x00f0ff,
    neonSecondary: 0xff2e97,
    headlightsOn: true,
    streetLightsOn: true,
    underglowOn: true,
    propStyle: 'cyber',
  },
  'sunset-coast': {
    id: 'sunset-coast',
    name: 'Gün Batımı Sahil',
    subtitle: 'Altın ufuk, sıcak uzun gölgeler & sahil otoyolu',
    previewGradient: 'linear-gradient(135deg, #241242 0%, #d94b5a 55%, #ffb347 100%)',
    skyZenith: [0.12, 0.08, 0.28],
    skyHorizon: [0.95, 0.42, 0.24],
    skyGlow: [1.0, 0.72, 0.28],
    sunDirection: [0.65, 0.14, -0.74],
    sunColor: [1.0, 0.72, 0.35],
    starsIntensity: 0.22,
    auroraIntensity: 0.0,
    fogColor: 0x803744,
    fogNear: 120,
    fogFar: 460,
    hemiSky: 0xff9f68,
    hemiGround: 0x2d1e33,
    hemiIntensity: 0.85,
    dirColor: 0xffa652,
    dirIntensity: 1.55,
    groundPrimary: '#8a5a44',
    groundSecondary: '#6b4238',
    asphaltBase: '#2a2832',
    asphaltLine: '#ffd166',
    asphaltRoughness: 0.55,
    curbA: '#ff6b35',
    curbB: '#fff3d6',
    barrierColor: 0x473847,
    neonAccent: 0xff9e00,
    neonSecondary: 0xff4d6d,
    headlightsOn: true,
    streetLightsOn: true,
    underglowOn: false,
    propStyle: 'coastal',
  },
  'day-gp': {
    id: 'day-gp',
    name: 'Gündüz Grand Prix',
    subtitle: 'Parlak güneş, keskin gölgeler & klasik kırmızı-beyaz F1 pisti',
    previewGradient: 'linear-gradient(135deg, #1b76d1 0%, #6ec6ff 60%, #43a047 100%)',
    skyZenith: [0.12, 0.46, 0.86],
    skyHorizon: [0.66, 0.85, 0.98],
    skyGlow: [1.0, 0.96, 0.84],
    sunDirection: [0.42, 0.74, 0.52],
    sunColor: [1.0, 0.97, 0.88],
    starsIntensity: 0.0,
    auroraIntensity: 0.0,
    fogColor: 0x9ecff0,
    fogNear: 160,
    fogFar: 560,
    hemiSky: 0xdff2ff,
    hemiGround: 0x2f5f2e,
    hemiIntensity: 0.95,
    dirColor: 0xfff8e7,
    dirIntensity: 1.85,
    groundPrimary: '#2f6d31',
    groundSecondary: '#3b823c',
    asphaltBase: '#33373f',
    asphaltLine: '#f5f7fa',
    asphaltRoughness: 0.78,
    curbA: '#e52521',
    curbB: '#f7f7f7',
    barrierColor: 0xd8dde4,
    neonAccent: 0xe52521,
    neonSecondary: 0xffd500,
    headlightsOn: false,
    streetLightsOn: false,
    underglowOn: false,
    propStyle: 'gp',
  },
  'arctic-twilight': {
    id: 'arctic-twilight',
    name: 'Kutup Aurora',
    subtitle: 'Kuzey ışıkları GLSL shader, buzlu asfalt & karlı pist çevresi',
    previewGradient: 'linear-gradient(135deg, #061829 0%, #0b4f6c 55%, #48f5c7 100%)',
    skyZenith: [0.02, 0.08, 0.16],
    skyHorizon: [0.08, 0.28, 0.42],
    skyGlow: [0.22, 0.95, 0.76],
    sunDirection: [-0.5, 0.22, 0.82],
    sunColor: [0.7, 0.95, 1.0],
    starsIntensity: 0.85,
    auroraIntensity: 1.0,
    fogColor: 0x0d2638,
    fogNear: 90,
    fogFar: 400,
    hemiSky: 0x62d9e8,
    hemiGround: 0x233847,
    hemiIntensity: 0.8,
    dirColor: 0xc2f0ff,
    dirIntensity: 1.0,
    groundPrimary: '#c6dce8',
    groundSecondary: '#a9c6d8',
    asphaltBase: '#202b36',
    asphaltLine: '#72efdd',
    asphaltRoughness: 0.3,
    curbA: '#48cae4',
    curbB: '#e0fbfc',
    barrierColor: 0x2a4559,
    neonAccent: 0x48f5c7,
    neonSecondary: 0x4cc9f0,
    headlightsOn: true,
    streetLightsOn: true,
    underglowOn: true,
    propStyle: 'arctic',
  },
};

export const THEME_LIST: ThemePalette[] = Object.values(THEMES);
