import type { ThemeId, TrackId } from './types';
import { THEMES } from './themes';
import {
  computeSlopeAcceleration,
  computeSurfacePhysics,
  F1_SPECS,
  type OffTrackSurface,
} from './vehicleSpecs';

export interface Vec2 {
  x: number;
  y?: number;
  z: number;
  /** Optional local half-width of the racing asphalt (meters) */
  w?: number;
  /** Optional lateral road banking/camber in degrees (+ raises right edge, - raises left edge) */
  bank?: number;
  /** Optional left-side runoff apron width outside kerb before barrier (meters) */
  runL?: number;
  /** Optional right-side runoff apron width outside kerb before barrier (meters) */
  runR?: number;
  tunnel?: boolean;
}

export type CircuitBiome =
  | 'desert-bahrain'
  | 'park-monza'
  | 'street-monaco'
  | 'bowl-interlagos'
  | 'forest-nurburgring'
  | 'urban-neon'
  | 'gp-apex';

export type TerrainTheme = 'green' | 'snow' | 'sand';

export interface TrackEnvironment {
  biome: CircuitBiome;
  terrainTheme: TerrainTheme;
  groundPrimary: string;
  groundSecondary: string;
  curbA: string;
  curbB: string;
  curbC?: string;
  runoffSurface: OffTrackSurface;
  runoffColor: string;
  runoffAccentColor?: string;
  barrierColor: number;
  barrierStripeColor: number;
  hasFloodlights: boolean;
}

export interface BrakingZone {
  brakeStartIndex: number;
  warning50Index: number | null;
  apexIndex: number;
  board50Index: number | null;
  board100Index: number | null;
  board150Index: number | null;
  entrySpeedKmh: number;
  apexSpeedKmh: number;
  brakingDistanceM: number;
  turnDirection: 1 | -1; // +1 right turn (boards on left/outside), -1 left turn (boards on right/outside)
}

export interface TrackSample {
  index: number;
  x: number;
  y: number; // Centerline surface elevation (meters)
  z: number;
  tx: number; // Unit forward tangent in XZ
  tz: number;
  nx: number; // Unit right normal (perpendicular to tangent in XZ plane)
  nz: number;
  slope: number; // Longitudinal grade sin(theta) = dy / ds (+uphill, -downhill)
  bank: number; // Lateral road banking angle in radians (+ raises right edge)
  halfWidth: number; // Local racing asphalt half-width (meters)
  runoffLeft: number; // Runoff apron width beyond left curb (meters)
  runoffRight: number; // Runoff apron width beyond right curb (meters)
  inTunnel: boolean;
  s: number; // Cumulative distance from start (meters)
}

export interface CheckpointGate {
  index: number;
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  cx: number;
  cz: number;
  tx: number;
  tz: number;
}

export interface StartingGridSlot {
  x: number;
  y: number;
  z: number;
  yaw: number;
  slope: number;
  bank: number;
}

export interface TrackData {
  id: TrackId;
  name: string;
  description: string;
  halfWidth: number;
  defaultRunoff: number;
  hasElevation: boolean;
  maxElevation: number;
  tunnelLabel: string;
  tunnelOpenSide: 'right' | 'left' | 'none';
  environment: TrackEnvironment;
  samples: TrackSample[];
  totalLength: number;
  checkpoints: CheckpointGate[];
  startingGrid: StartingGridSlot[];
  /** Physics-calculated target speed (m/s) at each spline sample (accel + brake combined) */
  targetSpeeds: number[];
  /** Pure backward-integrated braking speed curve (m/s) for the dynamic Green/Yellow/Red racing line */
  brakeSpeeds: number[];
  /** Physics-calculated heavy braking zones with exact braking start points & distance boards */
  brakingZones: BrakingZone[];
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}

interface TrackDefinition {
  id: TrackId;
  name: string;
  description: string;
  halfWidth: number;
  defaultRunoff: number;
  scale?: number;
  tunnelLabel?: string;
  tunnelOpenSide?: 'right' | 'left' | 'none';
  environment: TrackEnvironment;
  controlPoints: Vec2[];
}

export const TRACK_DEFINITIONS: Record<TrackId, TrackDefinition> = {
  bahrain: {
    id: 'bahrain',
    name: 'Bahreyn GP (5.41 km · Sakhir 1:1)',
    description: '15 viraj · T1 Schumacher, T9-10 ters eğimli iniş, T11-12 yokuş çıkışı, çöl kaçış alanları & Sakhir Kulesi',
    halfWidth: 8.4,
    defaultRunoff: 6.5,
    scale: 1.1488,
    tunnelLabel: 'SAKHIR',
    tunnelOpenSide: 'none',
    environment: {
      biome: 'desert-bahrain',
      terrainTheme: 'sand',
      groundPrimary: '#d8b075',
      groundSecondary: '#c19557',
      curbA: '#d91f26',
      curbB: '#f4f6f8',
      runoffSurface: 'asphalt-runoff',
      runoffColor: '#484d57',
      runoffAccentColor: '#d91f26',
      barrierColor: 0xe6eaf0,
      barrierStripeColor: 0xd91f26,
      hasFloodlights: true,
    },
    controlPoints: [
      // Main Pit / DRS Straight (~1.09 km, 15m wide tarmac, slight uphill toward Turn 1)
      { x: 0, y: 3.0, z: 420, w: 8.8, bank: 0, runL: 4.5, runR: 3.8 },
      { x: 0, y: 4.4, z: 40, w: 8.6, bank: 0, runL: 4.5, runR: 4.5 },
      { x: 0, y: 6.4, z: -360, w: 9.2, bank: 0, runL: 6.5, runR: 5.0 },
      // Turn 1 (Michael Schumacher Corner): heavy braking tight right hairpin, wide entry + massive left runoff
      { x: 10, y: 7.0, z: -510, w: 9.6, bank: -1.5, runL: 15.0, runR: 5.0 },
      { x: 92, y: 5.5, z: -518, w: 8.6, bank: -2.0, runL: 11.0, runR: 5.5 },
      // Turn 2-3: fast left-right kink onto uphill 2nd DRS straight
      { x: 145, y: 5.2, z: -425, w: 8.2, bank: 1.5, runL: 6.5, runR: 9.5 },
      { x: 230, y: 6.2, z: -415, w: 8.2, bank: -1.0, runL: 6.5, runR: 6.5 },
      { x: 435, y: 10.6, z: -460, w: 8.6, bank: 0, runL: 7.0, runR: 6.0 },
      // Turn 4: wide uphill heavy-braking right-hander at hilltop crest (+15m)
      { x: 645, y: 15.0, z: -485, w: 9.4, bank: -1.5, runL: 14.5, runR: 5.5 },
      { x: 715, y: 14.4, z: -405, w: 8.6, bank: -3.0, runL: 12.0, runR: 5.0 },
      // Turns 5-6-7: fast flowing downhill S-bends into the desert valley
      { x: 645, y: 11.4, z: -288, w: 8.0, bank: 2.5, runL: 6.5, runR: 9.0 },
      { x: 565, y: 8.4, z: -208, w: 7.8, bank: -3.0, runL: 9.0, runR: 6.5 },
      { x: 615, y: 5.8, z: -105, w: 7.8, bank: 2.0, runL: 6.5, runR: 9.0 },
      // Turn 8: tight valley right-hand hairpin
      { x: 655, y: 4.0, z: 25, w: 8.8, bank: -2.0, runL: 12.5, runR: 5.5 },
      { x: 585, y: 3.6, z: 95, w: 8.4, bank: -2.0, runL: 11.0, runR: 5.0 },
      // Short climb to Turn 9-10 (most technical corner in F1: downhill OFF-CAMBER double-left!)
      { x: 425, y: 7.8, z: 30, w: 8.0, bank: -1.0, runL: 6.5, runR: 7.0 },
      { x: 305, y: 8.5, z: -22, w: 8.2, bank: -4.5, runL: 5.5, runR: 11.5 },
      { x: 225, y: 2.8, z: 26, w: 8.8, bank: -6.2, runL: 5.0, runR: 15.0 },
      // Back Straight heading SE -> Turn 11 fast uphill left (positive camber!)
      { x: 285, y: 3.2, z: 122, w: 8.2, bank: 0, runL: 6.0, runR: 9.0 },
      { x: 430, y: 5.6, z: 325, w: 8.4, bank: 0, runL: 6.5, runR: 7.0 },
      { x: 545, y: 9.8, z: 528, w: 8.6, bank: 3.8, runL: 5.5, runR: 12.5 },
      // Turn 12 flat-out uphill right & Turn 13 crest (+18.2m highest point!)
      { x: 642, y: 15.8, z: 585, w: 8.4, bank: -4.2, runL: 11.5, runR: 6.0 },
      { x: 705, y: 18.2, z: 685, w: 8.6, bank: -3.0, runL: 12.5, runR: 6.0 },
      // Long downhill Back Straight toward Turn 14
      { x: 610, y: 14.0, z: 775, w: 8.4, bank: 0, runL: 8.0, runR: 6.0 },
      { x: 350, y: 8.0, z: 815, w: 8.4, bank: 0, runL: 7.0, runR: 6.5 },
      // Turn 14 heavy braking 90° right -> Turn 15 onto Main Pit Straight
      { x: 115, y: 4.0, z: 830, w: 9.2, bank: -1.5, runL: 14.5, runR: 5.5 },
      { x: 18, y: 3.2, z: 755, w: 8.8, bank: -2.5, runL: 11.0, runR: 5.0 },
      { x: 0, y: 3.0, z: 615, w: 8.8, bank: 0, runL: 4.5, runR: 3.8 },
    ],
  },
  monza: {
    id: 'monza',
    name: 'Monza (5.79 km · 1:1 Hız Tapınağı)',
    description: 'Rettifilo şikanı, Curva Grande, Lesmo (+20m), Tarihi Oval Köprüsü, Ascari & Parabolica çakıl havuzları',
    halfWidth: 8.0,
    defaultRunoff: 7.5,
    scale: 1.188,
    tunnelLabel: 'OVALE MONZA',
    tunnelOpenSide: 'none',
    environment: {
      biome: 'park-monza',
      terrainTheme: 'green',
      groundPrimary: '#3f8c3d',
      groundSecondary: '#2f702e',
      curbA: '#d92626',
      curbB: '#f4f6f8',
      curbC: '#1f8a42',
      runoffSurface: 'gravel',
      runoffColor: '#b7ab96',
      runoffAccentColor: '#9c907c',
      barrierColor: 0xd6dce4,
      barrierStripeColor: 0x1f8a42,
      hasFloodlights: false,
    },
    controlPoints: [
      // Massive ~1.1 km Rettifilo Start/Finish Straight (14m wide)
      { x: 0, y: 3.5, z: 560, w: 8.6, bank: 0, runL: 4.0, runR: 3.5 },
      { x: 0, y: 4.5, z: 150, w: 8.6, bank: 0, runL: 4.5, runR: 4.5 },
      { x: 0, y: 6.0, z: -260, w: 8.6, bank: 0, runL: 5.5, runR: 5.0 },
      { x: 0, y: 7.4, z: -560, w: 8.8, bank: 0, runL: 13.5, runR: 5.5 },
      // Variante del Rettifilo (narrow technical 9-10m chicane with deep outer gravel/asphalt runoff)
      { x: 42, y: 7.8, z: -618, w: 6.6, bank: 0, runL: 13.0, runR: 6.5 },
      { x: 96, y: 8.2, z: -610, w: 6.6, bank: 0, runL: 7.5, runR: 11.0 },
      { x: 138, y: 8.8, z: -655, w: 7.4, bank: -1.5, runL: 8.5, runR: 6.5 },
      // Curva Biassono (Curva Grande — huge flat-out sweeping right with slight positive camber)
      { x: 295, y: 11.4, z: -760, w: 8.4, bank: -2.2, runL: 12.0, runR: 5.5 },
      { x: 495, y: 14.2, z: -815, w: 8.4, bank: -2.5, runL: 13.0, runR: 5.5 },
      { x: 680, y: 16.2, z: -740, w: 8.2, bank: -1.5, runL: 10.5, runR: 5.5 },
      // Variante della Roggia (narrow left-right chicane)
      { x: 760, y: 17.2, z: -640, w: 6.8, bank: 0, runL: 6.5, runR: 12.5 },
      { x: 745, y: 18.0, z: -565, w: 6.6, bank: 0, runL: 10.5, runR: 7.0 },
      { x: 815, y: 19.2, z: -510, w: 7.4, bank: -1.5, runL: 8.5, runR: 6.5 },
      // Curva di Lesmo 1 & 2 (Royal Park hilltop +20.4m, slight positive camber + deep outside gravel traps!)
      { x: 945, y: 20.4, z: -475, w: 7.5, bank: -3.2, runL: 12.5, runR: 5.0 },
      { x: 1030, y: 20.8, z: -375, w: 7.5, bank: -3.2, runL: 12.5, runR: 5.0 },
      { x: 1015, y: 18.6, z: -200, w: 7.6, bank: -2.8, runL: 12.0, runR: 5.0 },
      { x: 940, y: 14.0, z: -70, w: 8.0, bank: 0, runL: 8.0, runR: 5.5 },
      // Curva del Serraglio passing briefly under the Historic 1955 Monza Banked Oval bridge!
      { x: 820, y: 11.2, z: 70, w: 8.2, bank: 0, runL: 6.0, runR: 6.0 },
      { x: 770, y: 10.2, z: 145, w: 8.2, bank: 0, runL: 3.0, runR: 3.0, tunnel: true },
      { x: 725, y: 9.4, z: 215, w: 8.2, bank: 0, runL: 3.0, runR: 3.0, tunnel: true },
      { x: 645, y: 7.5, z: 320, w: 8.2, bank: 0, runL: 6.5, runR: 6.5 },
      { x: 525, y: 5.5, z: 520, w: 8.4, bank: 0, runL: 8.0, runR: 11.0 },
      // Variante Ascari (fast left-right-left rhythm chicane with gravel traps)
      { x: 560, y: 6.2, z: 615, w: 7.3, bank: 2.0, runL: 6.5, runR: 11.5 },
      { x: 485, y: 7.5, z: 695, w: 7.3, bank: -2.0, runL: 11.5, runR: 6.5 },
      { x: 515, y: 8.8, z: 795, w: 7.8, bank: 1.5, runL: 7.0, runR: 11.0 },
      // Back straight into Curva Alboreto (Parabolica — huge gravel trap on outer left!)
      { x: 435, y: 7.4, z: 935, w: 8.4, bank: 0, runL: 11.0, runR: 5.5 },
      { x: 300, y: 5.0, z: 1030, w: 8.6, bank: -2.8, runL: 15.0, runR: 5.0 },
      { x: 135, y: 3.8, z: 1015, w: 8.6, bank: -2.5, runL: 14.5, runR: 5.0 },
      { x: 30, y: 3.5, z: 915, w: 8.6, bank: -1.0, runL: 9.5, runR: 4.5 },
      { x: 0, y: 3.5, z: 760, w: 8.6, bank: 0, runL: 4.5, runR: 3.8 },
    ],
  },
  monaco: {
    id: 'monaco',
    name: 'Monako GP (3.34 km · 1:1 Monte Carlo)',
    description: 'Dar şehir duvarları (7–10m), Beau Rivage (+41m), Casino, Fairmont U-virajı, Louis II Tüneli & Port Hercule',
    halfWidth: 6.2,
    defaultRunoff: 0.45,
    scale: 1.14,
    tunnelLabel: 'TUNNEL LOUIS II',
    tunnelOpenSide: 'none',
    environment: {
      biome: 'street-monaco',
      terrainTheme: 'green',
      groundPrimary: '#478b43',
      groundSecondary: '#356f33',
      curbA: '#e02424',
      curbB: '#f7f7f7',
      runoffSurface: 'asphalt-runoff',
      runoffColor: '#3f444d',
      barrierColor: 0xe6eaf0,
      barrierStripeColor: 0xe02424,
      hasFloodlights: true,
    },
    controlPoints: [
      // Boulevard Albert 1er — Start/Finish Straight (narrow street circuit, barriers right at kerbs!)
      { x: 0, y: 2.5, z: 110, w: 6.8, bank: 0, runL: 0.5, runR: 0.4 },
      { x: 0, y: 3.4, z: -85, w: 6.8, bank: 0, runL: 0.6, runR: 0.5 },
      // Turn 1: Sainte Devote tight right-hander (tiny escape pocket on left)
      { x: 18, y: 5.0, z: -158, w: 6.2, bank: -1.5, runL: 2.0, runR: 0.4 },
      // Turn 2: Beau Rivage iconic steep uphill climb (+8%..+9.5% grade!)
      { x: 88, y: 12.5, z: -220, w: 6.4, bank: 0, runL: 0.5, runR: 0.5 },
      { x: 165, y: 23.0, z: -305, w: 6.4, bank: 1.0, runL: 0.5, runR: 0.5 },
      { x: 255, y: 34.0, z: -380, w: 6.3, bank: 1.5, runL: 0.5, runR: 0.5 },
      // Turn 3: Massenet sweeping left cresting the hill
      { x: 355, y: 41.5, z: -430, w: 6.2, bank: 1.8, runL: 0.5, runR: 0.6 },
      // Turn 4: Casino Square (43m peak elevation!) -> right turn downhill
      { x: 465, y: 43.0, z: -415, w: 6.4, bank: -2.0, runL: 0.8, runR: 0.5 },
      // Avenue des Spelugues fast downhill straight with natural city road crown
      { x: 540, y: 37.5, z: -345, w: 6.1, bank: 1.2, runL: 0.5, runR: 0.5 },
      // Turn 5: Mirabeau Haute heavy downhill braking right-hander
      { x: 580, y: 30.0, z: -255, w: 6.0, bank: -1.0, runL: 1.4, runR: 0.4 },
      { x: 555, y: 26.0, z: -200, w: 5.8, bank: 0, runL: 0.5, runR: 0.4 },
      // Steep descent into Fairmont (Grand Hotel) 180° Hairpin — tightest corner in F1!
      { x: 475, y: 20.5, z: -165, w: 5.7, bank: 0, runL: 0.5, runR: 0.5 },
      { x: 438, y: 16.5, z: -125, w: 6.0, bank: 2.0, runL: 0.4, runR: 0.6 },
      { x: 475, y: 13.5, z: -85, w: 5.8, bank: 0, runL: 0.5, runR: 0.5 },
      // Turn 7: Mirabeau Bas right-hander continuing downhill
      { x: 565, y: 10.0, z: -65, w: 5.9, bank: -1.5, runL: 0.6, runR: 0.4 },
      { x: 615, y: 7.8, z: -10, w: 6.0, bank: -1.0, runL: 0.6, runR: 0.4 },
      // Turn 8: Portier sweeping right onto Mediterranean waterfront
      { x: 645, y: 7.0, z: 65, w: 6.2, bank: -1.8, runL: 1.2, runR: 0.4 },
      // Turn 9: Tunnel Louis II (~330m curved high-speed fully enclosed tunnel!)
      { x: 615, y: 6.8, z: 135, w: 6.4, bank: -2.0, runL: 0.4, runR: 0.4, tunnel: true },
      { x: 540, y: 6.3, z: 220, w: 6.4, bank: -2.2, runL: 0.4, runR: 0.4, tunnel: true },
      { x: 435, y: 5.5, z: 295, w: 6.4, bank: -1.8, runL: 0.4, runR: 0.4, tunnel: true },
      { x: 345, y: 4.3, z: 332, w: 6.4, bank: -1.0, runL: 0.4, runR: 0.4, tunnel: true },
      // Downhill exit from Tunnel -> heavy braking into Nouvelle Chicane
      { x: 285, y: 2.4, z: 345, w: 6.4, bank: 0, runL: 0.5, runR: 2.0 },
      // Turns 10-11: Nouvelle Chicane on Port Hercule harbor
      { x: 235, y: 2.0, z: 315, w: 5.8, bank: 0, runL: 0.6, runR: 1.4 },
      { x: 185, y: 2.0, z: 345, w: 5.8, bank: 0, runL: 0.5, runR: 0.5 },
      // Quai des Etats-Unis harbor straight
      { x: 95, y: 2.0, z: 360, w: 6.1, bank: 0, runL: 0.5, runR: 0.5 },
      // Turn 12: Tabac ultra-narrow fast left bend along the waterfront
      { x: 15, y: 2.0, z: 385, w: 5.6, bank: 1.2, runL: 0.4, runR: 0.5 },
      // Turns 13-14-15-16: Swimming Pool ultra-tight S-chicanes (barriers inches away!)
      { x: -20, y: 2.0, z: 455, w: 5.6, bank: 0, runL: 0.4, runR: 0.4 },
      { x: -62, y: 2.0, z: 495, w: 5.5, bank: 0, runL: 0.4, runR: 0.4 },
      { x: -105, y: 2.0, z: 465, w: 5.5, bank: 0, runL: 0.4, runR: 0.4 },
      { x: -135, y: 2.0, z: 395, w: 5.8, bank: 0, runL: 0.5, runR: 0.5 },
      // Turn 17: La Rascasse iconic right hairpin
      { x: -118, y: 2.2, z: 325, w: 6.0, bank: -1.0, runL: 0.8, runR: 0.4 },
      { x: -65, y: 2.3, z: 290, w: 6.0, bank: 0, runL: 0.5, runR: 0.4 },
      // Turn 18: Antony Noghes final right onto Pit Straight
      { x: -15, y: 2.4, z: 245, w: 6.4, bank: 0, runL: 0.6, runR: 0.4 },
      { x: 0, y: 2.5, z: 185, w: 6.8, bank: 0, runL: 0.5, runR: 0.4 },
    ],
  },
  interlagos: {
    id: 'interlagos',
    name: 'Interlagos (4.31 km · 1:1 São Paulo)',
    description: 'Senna S (-34m iniş), eğimli Curva do Sol, Mergulho, Junção & Subida dos Boxes (+34m tırmanış)',
    halfWidth: 8.2,
    defaultRunoff: 7.0,
    scale: 1.028,
    tunnelLabel: 'INTERLAGOS',
    tunnelOpenSide: 'none',
    environment: {
      biome: 'bowl-interlagos',
      terrainTheme: 'green',
      groundPrimary: '#418f3f',
      groundSecondary: '#317330',
      curbA: '#009c3b',
      curbB: '#ffdf00',
      curbC: '#ffffff',
      runoffSurface: 'asphalt-runoff',
      runoffColor: '#4b525c',
      runoffAccentColor: '#009c3b',
      barrierColor: 0xdce2e8,
      barrierStripeColor: 0x009c3b,
      hasFloodlights: false,
    },
    controlPoints: [
      // Start/Finish Straight on São Paulo high ridge (+37m!) -> wide pit straight (16m)
      { x: 0, y: 37.0, z: 220, w: 8.8, bank: 1.5, runL: 4.5, runR: 4.5 },
      { x: 0, y: 34.0, z: -165, w: 8.8, bank: 0, runL: 5.5, runR: 12.0 },
      // S do Senna steep downhill left-right plunge!
      { x: -62, y: 25.5, z: -265, w: 8.0, bank: 4.0, runL: 6.0, runR: 12.0 },
      { x: -30, y: 19.5, z: -345, w: 8.0, bank: -3.5, runL: 10.5, runR: 6.5 },
      // Curva do Sol (famous positively banked sweeping downhill left -> Reta Oposta straight!)
      { x: -135, y: 13.5, z: -445, w: 8.6, bank: 5.8, runL: 6.0, runR: 12.5 },
      { x: -315, y: 10.5, z: -470, w: 8.6, bank: 3.5, runL: 6.0, runR: 10.5 },
      { x: -535, y: 8.5, z: -380, w: 8.6, bank: 0, runL: 6.5, runR: 7.5 },
      { x: -690, y: 6.5, z: -210, w: 8.6, bank: 2.0, runL: 6.0, runR: 12.0 },
      // Descida do Lago (open fast sweeping left overlooking Guarapiranga Lake!)
      { x: -725, y: 4.5, z: -45, w: 8.4, bank: 4.2, runL: 6.0, runR: 11.5 },
      { x: -685, y: 3.5, z: 165, w: 8.4, bank: 2.0, runL: 6.0, runR: 9.0 },
      { x: -610, y: 4.5, z: 365, w: 8.2, bank: 2.5, runL: 6.0, runR: 10.5 },
      // Ferradura & Laranjinha (curving uphill into tighter technical infield)
      { x: -475, y: 8.5, z: 470, w: 7.4, bank: 3.5, runL: 5.5, runR: 10.5 },
      { x: -335, y: 13.5, z: 430, w: 7.2, bank: 2.5, runL: 5.5, runR: 9.5 },
      { x: -295, y: 15.5, z: 285, w: 7.2, bank: -3.5, runL: 9.5, runR: 5.5 },
      // Pinheirinho downhill left -> Bico de Pato right hairpin
      { x: -410, y: 12.0, z: 175, w: 7.2, bank: 2.5, runL: 5.5, runR: 9.5 },
      { x: -480, y: 8.5, z: 45, w: 7.4, bank: -4.0, runL: 10.5, runR: 5.5 },
      { x: -420, y: 6.5, z: -90, w: 7.4, bank: -3.5, runL: 10.0, runR: 5.5 },
      { x: -295, y: 5.0, z: -100, w: 7.4, bank: -2.0, runL: 8.5, runR: 5.5 },
      // Mergulho ("The Dive" lowest point +3.2m, banked bowl!) -> Junção tight left
      { x: -210, y: 3.2, z: 55, w: 7.8, bank: 4.8, runL: 5.5, runR: 11.5 },
      { x: -185, y: 4.2, z: 245, w: 7.8, bank: 2.0, runL: 5.5, runR: 8.5 },
      { x: -170, y: 6.5, z: 435, w: 8.0, bank: 4.5, runL: 5.5, runR: 12.5 },
      // Subida dos Boxes: legendary full-throttle banked uphill climb (+30.5m!)
      { x: -65, y: 13.5, z: 515, w: 8.8, bank: 5.5, runL: 5.5, runR: 10.5 },
      { x: 55, y: 23.0, z: 480, w: 8.8, bank: 5.0, runL: 5.0, runR: 9.0 },
      { x: 75, y: 31.5, z: 365, w: 8.8, bank: 3.2, runL: 4.5, runR: 7.5 },
    ],
  },
  nurburgring: {
    id: 'nurburgring',
    name: 'Nürburgring 24h (7.6 km · Karlı Eifel)',
    description: 'GP + Nordschleife · Karlı Eifel dağları, Flugplatz, Fuchsröhre, 16° eğimli Karussell & Hohe Acht (+78m)',
    halfWidth: 7.2,
    defaultRunoff: 3.5,
    scale: 1.24,
    tunnelLabel: 'BILSTEIN BRIDGE',
    tunnelOpenSide: 'none',
    environment: {
      biome: 'forest-nurburgring',
      terrainTheme: 'snow',
      groundPrimary: '#e6eff8',
      groundSecondary: '#cbdcee',
      curbA: '#d92626',
      curbB: '#f2f4f7',
      runoffSurface: 'grass',
      runoffColor: '#dce8f4',
      runoffAccentColor: '#b9cde0',
      barrierColor: 0xcbd5e1,
      barrierStripeColor: 0xd92626,
      hasFloodlights: false,
    },
    controlPoints: [
      // Modern FIA Grade 1 GP-Strecke (wide 14-15m track + generous runoff)
      { x: 0, y: 32.0, z: 320, w: 8.6, bank: 0, runL: 5.0, runR: 4.5 },
      { x: 0, y: 29.0, z: -120, w: 8.8, bank: 0, runL: 11.5, runR: 5.5 },
      { x: 85, y: 25.0, z: -225, w: 8.4, bank: -2.0, runL: 11.0, runR: 6.0 },
      { x: 225, y: 22.0, z: -205, w: 8.2, bank: 0, runL: 8.5, runR: 7.0 },
      // Ford-Kurve -> Dunlop sweeping valley hairpin -> Schumacher-S uphill
      { x: 350, y: 16.0, z: -280, w: 8.0, bank: 2.0, runL: 7.5, runR: 9.5 },
      { x: 315, y: 11.0, z: -425, w: 8.0, bank: -2.5, runL: 10.5, runR: 6.0 },
      { x: 430, y: 19.0, z: -545, w: 7.6, bank: -2.0, runL: 8.0, runR: 6.5 },
      { x: 585, y: 27.0, z: -610, w: 7.4, bank: 0, runL: 6.0, runR: 6.0 },
      // Entering Nordschleife ("Green Hell"): narrow 8-9m historic toll road + tight grass & Armco!
      { x: 765, y: 23.0, z: -660, w: 6.4, bank: -2.5, runL: 3.2, runR: 3.0 },
      { x: 935, y: 18.0, z: -595, w: 6.3, bank: 2.5, runL: 2.8, runR: 3.2 },
      { x: 1030, y: 28.0, z: -455, w: 6.3, bank: -2.0, runL: 3.0, runR: 2.8 },
      // Flugplatz iconic crest (+41m, subtle off-camber!) -> Schwedenkreuz high-speed plunge
      { x: 1215, y: 41.0, z: -380, w: 6.4, bank: -3.2, runL: 3.5, runR: 2.8 },
      { x: 1385, y: 35.0, z: -220, w: 6.4, bank: -2.5, runL: 3.5, runR: 2.8 },
      { x: 1415, y: 22.0, z: -20, w: 6.3, bank: 0, runL: 3.0, runR: 2.8 },
      // Fuchsröhre compression (+11m) -> Adenauer Forst climb
      { x: 1320, y: 11.0, z: 165, w: 6.2, bank: 2.5, runL: 2.6, runR: 3.2 },
      { x: 1425, y: 21.0, z: 335, w: 6.2, bank: -3.0, runL: 3.2, runR: 2.6 },
      { x: 1350, y: 14.0, z: 515, w: 6.2, bank: 2.0, runL: 2.8, runR: 3.0 },
      // Breidscheid / Ex-Mühle lowest valley (+6m) -> Kesselchen & Klostertal steep mountain climb
      { x: 1165, y: 6.0, z: 590, w: 6.2, bank: -2.0, runL: 3.2, runR: 2.6 },
      { x: 1045, y: 24.0, z: 765, w: 6.3, bank: 3.0, runL: 2.8, runR: 3.2 },
      // Caracciola-Karussell: iconic steeply BANKED concrete bowl (+15°..+16° banking!) -> Hohe Acht (+78m!)
      { x: 1140, y: 46.0, z: 965, w: 6.5, bank: -14.5, runL: 3.8, runR: 2.6 },
      { x: 990, y: 65.0, z: 1125, w: 6.5, bank: -16.0, runL: 3.8, runR: 2.6 },
      { x: 790, y: 78.0, z: 1085, w: 6.3, bank: -3.5, runL: 3.2, runR: 2.8 },
      // Brünnchen -> Pflanzgarten thrilling roller-coaster descent with off-camber brows
      { x: 640, y: 66.0, z: 940, w: 6.3, bank: 3.5, runL: 2.8, runR: 3.5 },
      { x: 455, y: 53.0, z: 995, w: 6.3, bank: -2.5, runL: 3.2, runR: 2.8 },
      { x: 285, y: 42.0, z: 1120, w: 6.4, bank: 3.0, runL: 3.0, runR: 3.2 },
      // Schwalbenschwanz (Mini-Karussell +9° bank) -> Massive ~1.5 km Döttinger Höhe Full-ERS Straight!
      { x: 95, y: 34.0, z: 1145, w: 6.5, bank: -8.5, runL: 3.6, runR: 2.8 },
      { x: -120, y: 30.0, z: 1065, w: 6.8, bank: 0, runL: 3.2, runR: 3.2 },
      // Antoniusbuche Bilstein Overpass Bridge (~55m bridge crossing on Döttinger Höhe)
      { x: -195, y: 33.0, z: 890, w: 7.0, bank: 0, runL: 3.0, runR: 3.0 },
      { x: -182, y: 34.5, z: 770, w: 7.0, bank: 0, runL: 2.0, runR: 2.0, tunnel: true },
      { x: -175, y: 35.0, z: 710, w: 7.0, bank: 0, runL: 2.0, runR: 2.0, tunnel: true },
      { x: -165, y: 36.0, z: 620, w: 7.2, bank: 0, runL: 3.5, runR: 3.5 },
      // Tiergarten -> Hohenrain Chicane back onto GP Pit Straight
      { x: -130, y: 35.0, z: 430, w: 7.8, bank: 0, runL: 5.5, runR: 5.5 },
      { x: -60, y: 33.5, z: 375, w: 8.4, bank: 0, runL: 5.0, runR: 4.5 },
    ],
  },
  'neon-ring': {
    id: 'neon-ring',
    name: 'Neon Ring Otoyolu (1.0 km · Karlı Viyadük & Tünel)',
    description: 'Karlı kış otoyolu (+18.5m viyadük), eğimli hızlı virajlar & kapalı otoyol tüneli',
    halfWidth: 9.5,
    defaultRunoff: 1.5,
    tunnelLabel: 'RING TUNNEL',
    tunnelOpenSide: 'none',
    environment: {
      biome: 'urban-neon',
      terrainTheme: 'snow',
      groundPrimary: '#dfe9f5',
      groundSecondary: '#c2d5e8',
      curbA: '#ff6b35',
      curbB: '#f4f6f8',
      runoffSurface: 'asphalt-runoff',
      runoffColor: '#2d323e',
      barrierColor: 0x8e99aa,
      barrierStripeColor: 0x00d4ff,
      hasFloodlights: true,
    },
    controlPoints: [
      { x: 0, y: 2.0, z: 0, w: 9.5, bank: 0, runL: 1.5, runR: 1.5 },
      { x: 0, y: 3.5, z: -95, w: 9.5, bank: -1.5, runL: 1.5, runR: 1.5 },
      { x: 45, y: 8.5, z: -165, w: 9.5, bank: -5.0, runL: 1.8, runR: 1.5 },
      { x: 130, y: 14.5, z: -175, w: 9.5, bank: -5.5, runL: 1.8, runR: 1.5 },
      { x: 195, y: 18.5, z: -115, w: 9.5, bank: -5.0, runL: 1.8, runR: 1.5 },
      { x: 185, y: 16.5, z: -30, w: 9.5, bank: -2.0, runL: 1.5, runR: 1.5 },
      { x: 125, y: 11.5, z: 15, w: 9.2, bank: 4.0, runL: 1.5, runR: 1.8 },
      { x: 155, y: 6.5, z: 95, w: 9.2, bank: -2.5, runL: 1.0, runR: 1.0, tunnel: true },
      { x: 110, y: 3.2, z: 165, w: 9.2, bank: -3.5, runL: 1.0, runR: 1.0, tunnel: true },
      { x: 25, y: 2.2, z: 155, w: 9.2, bank: -2.5, runL: 1.0, runR: 1.0, tunnel: true },
      { x: -35, y: 2.0, z: 105, w: 9.5, bank: -3.0, runL: 1.8, runR: 1.5 },
      { x: -12, y: 2.0, z: 50, w: 9.5, bank: 0, runL: 1.5, runR: 1.5 },
    ],
  },
  'apex-gp': {
    id: 'apex-gp',
    name: 'Apex Grand Prix (1.3 km · Kumlu Çöl & Tünel)',
    description: 'Kumlu çöl tepeleri (+23.5m), inişli teknik S-şikanlar, galeri tüneli & geniş kum kaçış alanları',
    halfWidth: 8.8,
    defaultRunoff: 5.0,
    tunnelLabel: 'APEX GALLERY',
    tunnelOpenSide: 'left',
    environment: {
      biome: 'gp-apex',
      terrainTheme: 'sand',
      groundPrimary: '#d5ab70',
      groundSecondary: '#bc8f53',
      curbA: '#e52521',
      curbB: '#f7f7f7',
      runoffSurface: 'sand',
      runoffColor: '#cfa76e',
      runoffAccentColor: '#b68b52',
      barrierColor: 0xd8dde4,
      barrierStripeColor: 0xe52521,
      hasFloodlights: true,
    },
    controlPoints: [
      { x: 0, y: 3.0, z: 25, w: 9.0, bank: 0, runL: 4.0, runR: 4.0 },
      { x: 0, y: 7.5, z: -110, w: 9.0, bank: 0, runL: 6.5, runR: 4.5 },
      { x: 65, y: 14.5, z: -185, w: 8.8, bank: -4.5, runL: 8.5, runR: 4.5 },
      { x: 165, y: 21.0, z: -165, w: 8.8, bank: -4.5, runL: 8.5, runR: 4.5 },
      { x: 170, y: 23.5, z: -85, w: 8.4, bank: -2.0, runL: 7.5, runR: 5.0 },
      { x: 118, y: 18.0, z: -35, w: 8.2, bank: 3.5, runL: 5.0, runR: 7.5 },
      { x: 155, y: 12.0, z: 30, w: 8.2, bank: -2.5, runL: 6.5, runR: 5.5 },
      { x: 205, y: 6.0, z: 105, w: 8.6, bank: -3.5, runL: 8.5, runR: 4.5 },
      { x: 140, y: 3.5, z: 190, w: 8.8, bank: -4.0, runL: 9.0, runR: 4.5 },
      { x: 45, y: 6.5, z: 150, w: 8.4, bank: 2.0, runL: 1.5, runR: 1.5, tunnel: true },
      { x: -55, y: 9.5, z: 185, w: 8.4, bank: -2.5, runL: 1.5, runR: 1.5, tunnel: true },
      { x: -120, y: 8.5, z: 120, w: 8.4, bank: -3.0, runL: 1.5, runR: 1.5, tunnel: true },
      { x: -75, y: 4.5, z: 55, w: 8.8, bank: 0, runL: 5.0, runR: 4.5 },
    ],
  },
};

export const TRACK_LIST = Object.values(TRACK_DEFINITIONS).map((t) => ({
  id: t.id,
  name: t.name,
  description: t.description,
}));

function crScalar(a: number, b: number, c: number, d: number, t: number, t2: number, t3: number): number {
  return (
    0.5 *
    (2 * b +
      (-a + c) * t +
      (2 * a - 5 * b + 4 * c - d) * t2 +
      (-a + 3 * b - 3 * c + d) * t3)
  );
}

/**
 * Evaluates a closed 3D Catmull-Rom spline (with elevation y, width, banking, and runoff) at t in [0, 1].
 */
function catmullRomPoint(
  p0: Vec2,
  p1: Vec2,
  p2: Vec2,
  p3: Vec2,
  t: number,
  defaultHalfW: number,
  defaultRunoff: number
): {
  x: number;
  y: number;
  z: number;
  halfWidth: number;
  bankRad: number;
  runoffLeft: number;
  runoffRight: number;
  inTunnel: boolean;
} {
  const t2 = t * t;
  const t3 = t2 * t;
  const smoothT = t * t * (3 - 2 * t);

  const w1 = p1.w ?? defaultHalfW;
  const w2 = p2.w ?? defaultHalfW;
  const b1 = p1.bank ?? 0;
  const b2 = p2.bank ?? 0;
  const rl1 = p1.runL ?? defaultRunoff;
  const rl2 = p2.runL ?? defaultRunoff;
  const rr1 = p1.runR ?? defaultRunoff;
  const rr2 = p2.runR ?? defaultRunoff;

  const bankDeg = b1 + (b2 - b1) * smoothT;
  const inTunnel = Boolean(p1.tunnel && p2.tunnel);

  return {
    x: crScalar(p0.x, p1.x, p2.x, p3.x, t, t2, t3),
    y: crScalar(p0.y ?? 0, p1.y ?? 0, p2.y ?? 0, p3.y ?? 0, t, t2, t3),
    z: crScalar(p0.z, p1.z, p2.z, p3.z, t, t2, t3),
    halfWidth: w1 + (w2 - w1) * smoothT,
    bankRad: (Math.max(-22, Math.min(22, bankDeg)) * Math.PI) / 180,
    runoffLeft: inTunnel ? Math.min(1.5, rl1 + (rl2 - rl1) * smoothT) : rl1 + (rl2 - rl1) * smoothT,
    runoffRight: inTunnel ? Math.min(1.5, rr1 + (rr2 - rr1) * smoothT) : rr1 + (rr2 - rr1) * smoothT,
    inTunnel,
  };
}

const trackCache = new Map<string, TrackData>();

export function getTrackData(trackId: TrackId, themeId: ThemeId = 'night'): TrackData {
  const theme = THEMES[themeId] ?? THEMES.night;
  const rainKey = Math.round(theme.rainIntensity * 10);
  const cacheKey = `${trackId}:${rainKey}`;
  const cached = trackCache.get(cacheKey);
  if (cached) return cached;

  const def = TRACK_DEFINITIONS[trackId] ?? TRACK_DEFINITIONS.bahrain;
  const sc = def.scale ?? 1;
  // Scale XZ footprint while preserving real-world elevation y, width, bank & runoff in exact meters
  const pts =
    sc === 1
      ? def.controlPoints
      : def.controlPoints.map((p) => ({
          ...p,
          x: p.x * sc,
          y: p.y ?? 0,
          z: p.z * sc,
        }));
  const n = pts.length;
  const rawPoints: Array<{
    x: number;
    y: number;
    z: number;
    halfWidth: number;
    bankRad: number;
    runoffLeft: number;
    runoffRight: number;
    inTunnel: boolean;
  }> = [];

  // Adaptive per-segment subdivision (~10m sample spacing for crisp curves, banking & smooth slopes)
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];
    const chord = Math.hypot(p2.x - p1.x, p2.z - p1.z);
    const subdivs = Math.max(14, Math.min(48, Math.round(chord / 10)));
    for (let j = 0; j < subdivs; j++) {
      const t = j / subdivs;
      rawPoints.push(catmullRomPoint(p0, p1, p2, p3, t, def.halfWidth, def.defaultRunoff));
    }
  }

  const count = rawPoints.length;
  const samples: TrackSample[] = [];
  let cumulativeS = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let maxElevation = 0;

  for (let i = 0; i < count; i++) {
    const prev = rawPoints[(i - 1 + count) % count];
    const curr = rawPoints[i];
    const next = rawPoints[(i + 1) % count];

    if (i > 0) {
      cumulativeS += Math.hypot(curr.x - prev.x, curr.y - prev.y, curr.z - prev.z);
    }

    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const dz = next.z - prev.z;
    const lenXZ = Math.hypot(dx, dz) || 1;
    const len3D = Math.hypot(dx, dy, dz) || 1;
    const tx = dx / lenXZ;
    const tz = dz / lenXZ;
    const nx = -tz;
    const nz = tx;
    const slope = Math.max(-0.3, Math.min(0.3, dy / len3D));

    samples.push({
      index: i,
      x: curr.x,
      y: curr.y,
      z: curr.z,
      tx,
      tz,
      nx,
      nz,
      slope,
      bank: curr.bankRad,
      halfWidth: curr.halfWidth,
      runoffLeft: curr.runoffLeft,
      runoffRight: curr.runoffRight,
      inTunnel: curr.inTunnel,
      s: cumulativeS,
    });

    if (curr.x < minX) minX = curr.x;
    if (curr.x > maxX) maxX = curr.x;
    if (curr.z < minZ) minZ = curr.z;
    if (curr.z > maxZ) maxZ = curr.z;
    if (curr.y > maxElevation) maxElevation = curr.y;
  }

  const lastToFirst = Math.hypot(
    rawPoints[0].x - rawPoints[count - 1].x,
    rawPoints[0].y - rawPoints[count - 1].y,
    rawPoints[0].z - rawPoints[count - 1].z
  );
  const totalLength = cumulativeS + lastToFirst;

  // Build evenly spaced checkpoint gates by distance (~200-350m apart on real-scale circuits)
  const numCheckpoints = Math.max(12, Math.min(28, Math.round(totalLength / 220)));
  const checkpoints: CheckpointGate[] = [];

  for (let c = 0; c < numCheckpoints; c++) {
    const targetDist = (c / numCheckpoints) * totalLength;
    let sampleIdx = 0;
    for (let i = 0; i < count; i++) {
      if (samples[i].s >= targetDist) {
        sampleIdx = i;
        break;
      }
    }
    const s = samples[sampleIdx];
    const gateLeft = s.halfWidth + s.runoffLeft + 5.0;
    const gateRight = s.halfWidth + s.runoffRight + 5.0;
    checkpoints.push({
      index: c,
      x1: s.x - s.nx * gateLeft,
      z1: s.z - s.nz * gateLeft,
      x2: s.x + s.nx * gateRight,
      z2: s.z + s.nz * gateRight,
      cx: s.x,
      cz: s.z,
      tx: s.tx,
      tz: s.tz,
    });
  }

  // Build 8 starting grid positions by exact distance behind Start/Finish line (staggered F1 rows!)
  const startingGrid: StartingGridSlot[] = [];
  for (let slot = 0; slot < 8; slot++) {
    const row = Math.floor(slot / 2);
    const side = slot % 2 === 0 ? -1 : 1;
    const metersBack = 10 + row * 12 + (side === 1 ? 4 : 0);
    const targetS = (((totalLength - metersBack) % totalLength) + totalLength) % totalLength;

    let idx = count - 1;
    for (let i = count - 1; i >= 0; i--) {
      if (samples[i].s <= targetS) {
        idx = i;
        break;
      }
    }
    const s = samples[idx];
    const lateral = side * Math.min(3.1, Math.max(2.05, s.halfWidth * 0.34));
    const yaw = Math.atan2(s.tx, s.tz);
    startingGrid.push({
      x: s.x + s.nx * lateral,
      y: s.y + lateral * Math.sin(s.bank),
      z: s.z + s.nz * lateral,
      yaw,
      slope: s.slope,
      bank: s.bank,
    });
  }

  // Compute exact centrifugal-force, banking & wet-weather speed profile + braking zones
  const { targetSpeeds, brakeSpeeds, brakingZones } = computeTrackBrakingProfile(
    samples,
    totalLength,
    theme
  );

  const data: TrackData = {
    id: def.id,
    name: def.name,
    description: def.description,
    halfWidth: def.halfWidth,
    defaultRunoff: def.defaultRunoff,
    hasElevation: maxElevation > 0.5,
    maxElevation,
    tunnelLabel: def.tunnelLabel ?? 'TUNNEL',
    tunnelOpenSide: def.tunnelOpenSide ?? 'none',
    environment: def.environment,
    samples,
    totalLength,
    checkpoints,
    startingGrid,
    targetSpeeds,
    brakeSpeeds,
    brakingZones,
    bounds: {
      minX: minX - def.halfWidth - def.defaultRunoff - 35,
      maxX: maxX + def.halfWidth + def.defaultRunoff + 35,
      minZ: minZ - def.halfWidth - def.defaultRunoff - 35,
      maxZ: maxZ + def.halfWidth + def.defaultRunoff + 35,
    },
  };

  trackCache.set(cacheKey, data);
  return data;
}

/**
 * Finds the sample index located `metersBack` behind `fromIdx` along the closed track.
 */
function stepIndexBackByMeters(
  samples: TrackSample[],
  totalLength: number,
  fromIdx: number,
  metersBack: number
): number {
  const count = samples.length;
  const targetS = (((samples[fromIdx].s - metersBack) % totalLength) + totalLength) % totalLength;
  let best = fromIdx;
  let bestDiff = Infinity;
  for (let i = 0; i < count; i++) {
    let diff = Math.abs(samples[i].s - targetS);
    if (diff > totalLength * 0.5) diff = totalLength - diff;
    if (diff < bestDiff) {
      bestDiff = diff;
      best = i;
    }
  }
  return best;
}

/**
 * Physics-based Motorsport Lap Simulation Solver (supports elevation, lateral banking & rain grip!):
 * 1. Computes local corner radius R_i along the track.
 * 2. Solves Centrifugal Force = Lateral Tire Grip (with downforce + wet grip + road banking):
 *      m * v^2 / R = mu_lat_eff * (m*g*cos(bank) + 0.5 * rho * ClA * v^2) + m*g*sin(bank_assist)
 * 3. Runs a backward braking pass + forward ICE acceleration pass with wet-track & slope physics.
 * 4. Extracts exact Braking Zones (start point, braking distance, & 150/100/50m distance boards).
 */
function computeTrackBrakingProfile(
  samples: TrackSample[],
  totalLength: number,
  theme: (typeof THEMES)[ThemeId]
): { targetSpeeds: number[]; brakeSpeeds: number[]; brakingZones: BrakingZone[] } {
  const n = samples.length;
  const {
    massKg,
    gravity,
    airDensity,
    icePowerW,
    downforceAreaClA,
    tireTractionMu,
    tireLateralMu,
    brakeFrictionMu,
    maxBrakeForceN,
  } = F1_SPECS;

  const straightCapMs = 110;
  const cornerMax = new Array<number>(n).fill(straightCapMs);
  const signedCurvature = new Array<number>(n).fill(0);

  // 1. Smoothed local curvature radius over ~28m window -> v_corner with banking & wet grip
  for (let i = 0; i < n; i++) {
    const prev = samples[(i - 2 + n) % n];
    const curr = samples[i];
    const next = samples[(i + 2) % n];
    const chord = Math.hypot(next.x - prev.x, next.z - prev.z) || 1;
    const dot = Math.max(-1, Math.min(1, prev.tx * next.tx + prev.tz * next.tz));
    // cross > 0 => turning RIGHT (+n); cross < 0 => turning LEFT (-n)
    const cross = prev.tx * next.tz - prev.tz * next.tx;
    const dAngle = Math.acos(dot);
    const turnDir = cross >= 0 ? 1 : -1;
    signedCurvature[i] = turnDir * (dAngle / chord);

    if (dAngle > 1e-4) {
      const radius = chord / dAngle;
      // Positive banking assists turn: right turn (+1) assisted by bank < 0; left turn (-1) assisted by bank > 0
      const bankAssistSin = Math.sin(curr.bank) * -turnDir;
      const bankCos = Math.cos(curr.bank);

      // Iterate twice so speed-dependent aquaplaning enters corner speed accurately
      let vEst = 45;
      for (let iter = 0; iter < 2; iter++) {
        const surf = computeSurfacePhysics({
          rainIntensity: theme.rainIntensity,
          gripMultiplier: theme.gripMultiplier,
          brakeGripMultiplier: theme.brakeGripMultiplier,
          tractionGripMultiplier: theme.tractionGripMultiplier,
          lateralDampingMultiplier: theme.lateralDampingMultiplier,
          speedMs: vEst,
          surface: 'asphalt',
          inTunnel: curr.inTunnel,
        });
        const effLatMu = tireLateralMu * surf.lateralMuScale;
        const aeroLatTerm = 0.5 * effLatMu * airDensity * downforceAreaClA;
        const weightLatTerm = Math.max(
          massKg * gravity * 0.25,
          massKg * gravity * (effLatMu * bankCos + bankAssistSin)
        );
        const denom = massKg / radius - aeroLatTerm;
        if (denom > 0.1) {
          vEst = Math.sqrt(weightLatTerm / denom) * 0.94;
        } else {
          vEst = straightCapMs;
        }
      }
      cornerMax[i] = Math.max(13, Math.min(straightCapMs, vEst));
    }
  }

  // 2. Backward Braking Pass using wet-adjusted braking friction + slope gravity
  const brakeLimit = [...cornerMax];
  for (let pass = 0; pass < 2; pass++) {
    for (let i = n - 1; i >= 0; i--) {
      const nextIdx = (i + 1) % n;
      const a = samples[i];
      const b = samples[nextIdx];
      const ds = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
      const vNext = brakeLimit[nextIdx];
      const slopeSin = 0.5 * (a.slope + b.slope);
      const cosTheta = Math.sqrt(Math.max(0.5, 1 - slopeSin * slopeSin));
      const q = 0.5 * airDensity * vNext * vNext;
      const normalN = massKg * gravity * cosTheta + q * downforceAreaClA;

      const surf = computeSurfacePhysics({
        rainIntensity: theme.rainIntensity,
        gripMultiplier: theme.gripMultiplier,
        brakeGripMultiplier: theme.brakeGripMultiplier,
        tractionGripMultiplier: theme.tractionGripMultiplier,
        lateralDampingMultiplier: theme.lateralDampingMultiplier,
        speedMs: vNext,
        surface: 'asphalt',
        inTunnel: a.inTunnel,
      });

      const brakeN =
        Math.min(maxBrakeForceN, brakeFrictionMu * surf.brakeMuScale * normalN) * 0.86;
      const slopeRes = computeSlopeAcceleration({
        vFwd: vNext,
        slopeSin,
        driveForceN: 0,
        brakeForceN: brakeN,
        reverseForceN: 0,
        extraDragN: surf.hydroDragN,
      });
      const decel = Math.max(2.8, -slopeRes.accelMs2);
      const vMaxEntry = Math.sqrt(vNext * vNext + 2 * decel * ds);
      if (vMaxEntry < brakeLimit[i]) {
        brakeLimit[i] = vMaxEntry;
      }
    }
  }

  // 3. Forward Acceleration Pass using wet-adjusted traction + slope formulas
  const nominalStraightCap = theme.isRainy ? 88 : 92;
  const profile = brakeLimit.map((v) => Math.min(nominalStraightCap, v));
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) {
      const nextIdx = (i + 1) % n;
      const a = samples[i];
      const b = samples[nextIdx];
      const ds = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
      const vCur = profile[i];
      const slopeSin = 0.5 * (a.slope + b.slope);
      const cosTheta = Math.sqrt(Math.max(0.5, 1 - slopeSin * slopeSin));
      const q = 0.5 * airDensity * vCur * vCur;
      const normalN = massKg * gravity * cosTheta + q * downforceAreaClA;

      const surf = computeSurfacePhysics({
        rainIntensity: theme.rainIntensity,
        gripMultiplier: theme.gripMultiplier,
        brakeGripMultiplier: theme.brakeGripMultiplier,
        tractionGripMultiplier: theme.tractionGripMultiplier,
        lateralDampingMultiplier: theme.lateralDampingMultiplier,
        speedMs: vCur,
        surface: 'asphalt',
        inTunnel: a.inTunnel,
      });

      const driveN = Math.min(
        tireTractionMu * surf.tractionMuScale * normalN,
        icePowerW / Math.max(vCur, 11.5)
      );
      const slopeRes = computeSlopeAcceleration({
        vFwd: vCur,
        slopeSin,
        driveForceN: driveN,
        brakeForceN: 0,
        reverseForceN: 0,
        extraDragN: surf.hydroDragN,
      });
      const accel = Math.max(0, slopeRes.accelMs2);
      const vReach = Math.sqrt(vCur * vCur + 2 * accel * ds);
      if (vReach < profile[nextIdx]) {
        profile[nextIdx] = vReach;
      }
    }
  }

  // 4. Detect distinct Braking Zones where speed drops sharply into a corner apex
  const rawZones: BrakingZone[] = [];
  const isDecel = new Array<boolean>(n).fill(false);
  for (let i = 0; i < n; i++) {
    const nextIdx = (i + 1) % n;
    isDecel[i] = profile[nextIdx] < profile[i] - 0.35;
  }

  let i = 0;
  while (i < n) {
    const prevIdx = (i - 1 + n) % n;
    if (isDecel[i] && !isDecel[prevIdx]) {
      const startIdx = i;
      let cur = i;
      let steps = 0;
      let minV = profile[cur];
      let minIdx = cur;

      while (steps < n && (isDecel[cur] || profile[(cur + 1) % n] < minV + 1.5)) {
        const nxt = (cur + 1) % n;
        if (profile[nxt] < minV) {
          minV = profile[nxt];
          minIdx = nxt;
        }
        cur = nxt;
        steps++;
        if (!isDecel[cur] && profile[cur] > minV + 3.0) break;
      }

      const entryV = profile[startIdx];
      const speedDropMs = entryV - minV;

      if (speedDropMs >= 13.5) {
        let brakeDist = samples[minIdx].s - samples[startIdx].s;
        if (brakeDist < 0) brakeDist += totalLength;

        const turnDir: 1 | -1 = signedCurvature[minIdx] >= 0 ? 1 : -1;
        const warning50Index =
          speedDropMs >= 26
            ? stepIndexBackByMeters(samples, totalLength, startIdx, 50)
            : null;
        const board50Index =
          brakeDist >= 55
            ? stepIndexBackByMeters(samples, totalLength, minIdx, 50)
            : null;
        const board100Index =
          brakeDist >= 95
            ? stepIndexBackByMeters(samples, totalLength, minIdx, 100)
            : null;
        const board150Index =
          brakeDist >= 140
            ? stepIndexBackByMeters(samples, totalLength, minIdx, 150)
            : null;

        rawZones.push({
          brakeStartIndex: startIdx,
          warning50Index,
          apexIndex: minIdx,
          board50Index,
          board100Index,
          board150Index,
          entrySpeedKmh: Math.round(entryV * 3.6),
          apexSpeedKmh: Math.round(minV * 3.6),
          brakingDistanceM: Math.round(brakeDist),
          turnDirection: turnDir,
        });
      }

      i = startIdx + Math.max(1, steps);
    } else {
      i++;
    }
  }

  const brakingZones: BrakingZone[] = [];
  for (const z of rawZones) {
    const prev = brakingZones[brakingZones.length - 1];
    if (prev) {
      let sep = Math.abs(samples[z.brakeStartIndex].s - samples[prev.brakeStartIndex].s);
      if (sep > totalLength * 0.5) sep = totalLength - sep;
      if (sep < 95) continue;
    }
    brakingZones.push(z);
  }

  return { targetSpeeds: profile, brakeSpeeds: brakeLimit, brakingZones };
}

export interface ClosestTrackInfo {
  sampleIndex: number;
  closestX: number;
  closestY: number;
  closestZ: number;
  /** Exact 3D banked surface elevation at the queried (x, z) lateral offset */
  surfaceY: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
  slope: number; // Interpolated longitudinal road grade sin(theta) along forward tangent
  bank: number; // Interpolated lateral road banking angle in radians (+ raises right edge)
  halfWidth: number; // Interpolated racing asphalt half-width at this point
  runoffLeft: number; // Interpolated left runoff width
  runoffRight: number; // Interpolated right runoff width
  wallLimitLeft: number; // Exact distance from centerline to left outer barrier inner face
  wallLimitRight: number; // Exact distance from centerline to right outer barrier inner face
  isOffTrack: boolean; // True when lateral offset exceeds asphalt + kerb edge
  inTunnel: boolean;
  lateralOffset: number; // Signed distance along right normal
  progress: number; // Normalized [0, 1) around track
}

/**
 * Finds the exact closest point on the piecewise-linear track centerline,
 * including local width, banking angle, banked surface height, and outer barrier limits.
 */
export function findClosestPointOnTrack(
  track: TrackData,
  x: number,
  z: number,
  hintIndex?: number
): ClosestTrackInfo {
  const samples = track.samples;
  const count = samples.length;

  let bestIdx = 0;
  let bestDistSq = Infinity;

  if (hintIndex !== undefined && hintIndex >= 0 && hintIndex < count) {
    const window = 28;
    for (let offset = -window; offset <= window; offset++) {
      const i = (hintIndex + offset + count) % count;
      const dx = x - samples[i].x;
      const dz = z - samples[i].z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestIdx = i;
      }
    }
  }

  if (bestDistSq > 1600 || hintIndex === undefined) {
    bestDistSq = Infinity;
    for (let i = 0; i < count; i++) {
      const dx = x - samples[i].x;
      const dz = z - samples[i].z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestIdx = i;
      }
    }
  }

  const a = samples[bestIdx];
  const b = samples[(bestIdx + 1) % count];
  const prev = samples[(bestIdx - 1 + count) % count];

  const abx = b.x - a.x;
  const abz = b.z - a.z;
  const abLenSq = abx * abx + abz * abz || 1;
  let tNext = ((x - a.x) * abx + (z - a.z) * abz) / abLenSq;

  let cx: number;
  let cy: number;
  let cz: number;
  let tx: number;
  let tz: number;
  let slope: number;
  let bank: number;
  let halfWidth: number;
  let runoffLeft: number;
  let runoffRight: number;
  let inTunnel: boolean;
  let sDist: number;

  if (tNext >= 0) {
    tNext = Math.min(1, tNext);
    cx = a.x + abx * tNext;
    cy = a.y + (b.y - a.y) * tNext;
    cz = a.z + abz * tNext;
    const segLen = Math.sqrt(abLenSq);
    tx = abx / segLen;
    tz = abz / segLen;
    slope = a.slope + (b.slope - a.slope) * tNext;
    bank = a.bank + (b.bank - a.bank) * tNext;
    halfWidth = a.halfWidth + (b.halfWidth - a.halfWidth) * tNext;
    runoffLeft = a.runoffLeft + (b.runoffLeft - a.runoffLeft) * tNext;
    runoffRight = a.runoffRight + (b.runoffRight - a.runoffRight) * tNext;
    inTunnel = tNext < 0.5 ? a.inTunnel : b.inTunnel;
    sDist = a.s + segLen * tNext;
  } else {
    const pax = a.x - prev.x;
    const paz = a.z - prev.z;
    const paLenSq = pax * pax + paz * paz || 1;
    const tPrev = Math.max(0, Math.min(1, ((x - prev.x) * pax + (z - prev.z) * paz) / paLenSq));
    cx = prev.x + pax * tPrev;
    cy = prev.y + (a.y - prev.y) * tPrev;
    cz = prev.z + paz * tPrev;
    const segLen = Math.sqrt(paLenSq);
    tx = pax / segLen;
    tz = paz / segLen;
    slope = prev.slope + (a.slope - prev.slope) * tPrev;
    bank = prev.bank + (a.bank - prev.bank) * tPrev;
    halfWidth = prev.halfWidth + (a.halfWidth - prev.halfWidth) * tPrev;
    runoffLeft = prev.runoffLeft + (a.runoffLeft - prev.runoffLeft) * tPrev;
    runoffRight = prev.runoffRight + (a.runoffRight - prev.runoffRight) * tPrev;
    inTunnel = tPrev < 0.5 ? prev.inTunnel : a.inTunnel;
    sDist = prev.s + segLen * tPrev;
  }

  const nx = -tz;
  const nz = tx;
  const lateralOffset = (x - cx) * nx + (z - cz) * nz;
  const progress =
    (((sDist % track.totalLength) + track.totalLength) % track.totalLength) / track.totalLength;

  // Barrier sits at halfWidth + kerb(1.2m) + runoff + 0.1m (matching rendered inner face of barrier wall)
  const wallLimitLeft = halfWidth + 1.25 + runoffLeft;
  const wallLimitRight = halfWidth + 1.25 + runoffRight;
  const clampedBankLat = Math.max(-wallLimitLeft, Math.min(wallLimitRight, lateralOffset));
  const surfaceY = cy + clampedBankLat * Math.sin(bank);
  const isOffTrack = Math.abs(lateralOffset) > halfWidth + 1.15;

  return {
    sampleIndex: bestIdx,
    closestX: cx,
    closestY: cy,
    closestZ: cz,
    surfaceY,
    tx,
    tz,
    nx,
    nz,
    slope,
    bank,
    halfWidth,
    runoffLeft,
    runoffRight,
    wallLimitLeft,
    wallLimitRight,
    isOffTrack,
    inTunnel,
    lateralOffset,
    progress,
  };
}

/**
 * 2D line segment intersection test (for checkpoint gates & finish line).
 */
export function segmentsIntersect(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
  dx: number,
  dz: number
): boolean {
  const cross = (ux: number, uz: number, vx: number, vz: number) => ux * vz - uz * vx;
  const rX = bx - ax;
  const rZ = bz - az;
  const sX = dx - cx;
  const sZ = dz - cz;
  const denom = cross(rX, rZ, sX, sZ);
  if (Math.abs(denom) < 1e-8) return false;
  const qpX = cx - ax;
  const qpZ = cz - az;
  const t = cross(qpX, qpZ, sX, sZ) / denom;
  const u = cross(qpX, qpZ, rX, rZ) / denom;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1;
}
