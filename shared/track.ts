import type { TrackId } from './types';
import { F1_SPECS } from './vehicleSpecs';

export interface Vec2 {
  x: number;
  z: number;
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
  z: number;
  tx: number; // Unit forward tangent
  tz: number;
  nx: number; // Unit right normal (perpendicular to tangent in XZ plane)
  nz: number;
  s: number;  // Cumulative distance from start (meters)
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
  z: number;
  yaw: number;
}

export interface TrackData {
  id: TrackId;
  name: string;
  description: string;
  halfWidth: number;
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
  scale?: number;
  controlPoints: Vec2[];
}

export const TRACK_DEFINITIONS: Record<TrackId, TrackDefinition> = {
  'neon-ring': {
    id: 'neon-ring',
    name: 'Neon Ring Otoyolu',
    description: '1.0 km · Hızlı şehir ringi & geniş virajlar',
    halfWidth: 12.5,
    controlPoints: [
      { x: 0, z: 0 },
      { x: 0, z: -95 },
      { x: 45, z: -165 },
      { x: 130, z: -175 },
      { x: 195, z: -115 },
      { x: 185, z: -30 },
      { x: 125, z: 15 },
      { x: 155, z: 95 },
      { x: 110, z: 165 },
      { x: 25, z: 155 },
      { x: -35, z: 105 },
      { x: -12, z: 50 },
    ],
  },
  'apex-gp': {
    id: 'apex-gp',
    name: 'Apex Grand Prix',
    description: '1.3 km · Teknik S-şikanlar ve hızlı bitiş düzlüğü',
    halfWidth: 11.5,
    controlPoints: [
      { x: 0, z: 25 },
      { x: 0, z: -110 },
      { x: 65, z: -185 },
      { x: 165, z: -165 },
      { x: 170, z: -85 },
      { x: 118, z: -35 },
      { x: 155, z: 30 },
      { x: 205, z: 105 },
      { x: 140, z: 190 },
      { x: 45, z: 150 },
      { x: -55, z: 185 },
      { x: -120, z: 120 },
      { x: -75, z: 55 },
    ],
  },
  'monoposto-gp': {
    id: 'monoposto-gp',
    name: 'Monoposto GP (4.78 km · F1)',
    description: 'Monoposto tarzı modern F1 pisti · Sert 1. viraj, hızlı S-virajları & arka düzlük',
    halfWidth: 12.0,
    scale: 1.32,
    controlPoints: [
      // ~950m Main ERS Start/Finish Straight heading North (-Z)
      { x: 0, z: 420 },
      { x: 0, z: 60 },
      { x: 0, z: -320 },
      { x: 0, z: -480 },
      // Turn 1-2: Heavy braking tight right-left hairpin (classic Bahrain/Monoposto T1!)
      { x: 75, z: -535 },
      { x: 145, z: -460 },
      { x: 145, z: -345 },
      // Turn 3-5: Flowing high-speed S-curves (Eau Rouge / Esses rhythm)
      { x: 255, z: -260 },
      { x: 390, z: -315 },
      { x: 525, z: -245 },
      // Turn 6-7: Sweeping fast right into long back straight
      { x: 660, z: -135 },
      { x: 720, z: 45 },
      // ~850m Back Straight heading South
      { x: 690, z: 310 },
      { x: 645, z: 545 },
      // Heavy braking double-apex right hairpin (Turn 10)
      { x: 545, z: 645 },
      { x: 405, z: 620 },
      { x: 350, z: 495 },
      // Technical stadium chicane (left-right-left)
      { x: 245, z: 430 },
      { x: 185, z: 545 },
      { x: 105, z: 625 },
      // Wide sweeping final corner onto main straight
      { x: 15, z: 580 },
    ],
  },
  monza: {
    id: 'monza',
    name: 'Monza (5.79 km · İtalya)',
    description: 'Hız Tapınağı · 1.1 km ana düzlük, Rettifilo, Lesmo, Ascari & Parabolica',
    halfWidth: 12.0,
    scale: 1.188,
    controlPoints: [
      // Massive ~1.1 km Rettifilo Start/Finish Straight heading North (-Z)
      { x: 0, z: 560 },
      { x: 0, z: 150 },
      { x: 0, z: -260 },
      { x: 0, z: -560 },
      // Variante del Rettifilo (sharp braking right-left chicane)
      { x: 42, z: -618 },
      { x: 96, z: -610 },
      { x: 138, z: -655 },
      // Curva Biassono (Curva Grande — huge flat-out sweeping right)
      { x: 295, z: -760 },
      { x: 495, z: -815 },
      { x: 680, z: -740 },
      // Variante della Roggia (left-right chicane)
      { x: 760, z: -640 },
      { x: 745, z: -565 },
      { x: 815, z: -510 },
      // Curva di Lesmo 1 (distinct 90° right)
      { x: 945, z: -475 },
      { x: 1030, z: -375 },
      // Curva di Lesmo 2 (second 90° right)
      { x: 1015, z: -200 },
      { x: 940, z: -70 },
      // Curva del Serraglio (long 900m high-speed straight heading South)
      { x: 790, z: 110 },
      { x: 645, z: 315 },
      { x: 525, z: 520 },
      // Variante Ascari (fast left-right-left rhythm chicane)
      { x: 560, z: 615 },
      { x: 485, z: 695 },
      { x: 515, z: 795 },
      // Back straight into Curva Alboreto (Parabolica)
      { x: 435, z: 935 },
      { x: 300, z: 1030 },
      { x: 135, z: 1015 },
      { x: 30, z: 915 },
      { x: 0, z: 760 },
    ],
  },
  monaco: {
    id: 'monaco',
    name: 'Monako (3.34 km · Monte Carlo)',
    description: 'Dar sokak pisti · Sainte Devote, Casino, Fairmont U-Virajı, Tünel & Liman',
    halfWidth: 9.8,
    scale: 1.008,
    controlPoints: [
      // Pit straight -> Sainte Devote tight right
      { x: 0, z: 210 },
      { x: 0, z: -90 },
      { x: 42, z: -185 },
      // Sweeping Beau Rivage climb -> Massenet left
      { x: 165, z: -290 },
      { x: 325, z: -375 },
      { x: 475, z: -435 },
      // Casino Square right -> Mirabeau Haute
      { x: 615, z: -415 },
      { x: 675, z: -315 },
      { x: 625, z: -215 },
      // Fairmont Hairpin (tight switchback safely curved!)
      { x: 525, z: -170 },
      { x: 505, z: -100 },
      { x: 585, z: -55 },
      // Mirabeau Bas -> Portier sweeping right
      { x: 715, z: -15 },
      { x: 775, z: 85 },
      // Long flat-out Harbor Tunnel Straight (curved sweeping right)
      { x: 725, z: 240 },
      { x: 605, z: 385 },
      { x: 455, z: 465 },
      // Nouvelle Chicane (heavy braking left-right)
      { x: 385, z: 410 },
      { x: 315, z: 455 },
      // Tabac fast left -> Swimming Pool S-chicane
      { x: 225, z: 420 },
      { x: 185, z: 490 },
      { x: 105, z: 505 },
      { x: 50, z: 445 },
      // La Rascasse right hairpin -> Antony Noghes onto pit straight
      { x: -35, z: 485 },
      { x: -95, z: 425 },
      { x: -42, z: 335 },
    ],
  },
  interlagos: {
    id: 'interlagos',
    name: 'Interlagos (4.31 km · Brezilya)',
    description: 'Senna S, Reta Oposta düzlüğü, Pinheirinho, Junção & Subida dos Boxes',
    halfWidth: 11.5,
    scale: 1.028,
    controlPoints: [
      // Start/Finish Straight -> S do Senna (left then right!)
      { x: 0, z: 220 },
      { x: 0, z: -165 },
      { x: -62, z: -265 },
      { x: -30, z: -345 },
      // Curva do Sol (sweeping left) -> Long Reta Oposta Back Straight
      { x: -135, z: -445 },
      { x: -315, z: -470 },
      { x: -535, z: -380 },
      { x: -690, z: -210 },
      // Descida do Lago (double-left into long sweep)
      { x: -725, z: -45 },
      { x: -685, z: 165 },
      { x: -610, z: 365 },
      // Ferradura & Laranjinha (curving right into technical infield)
      { x: -475, z: 470 },
      { x: -335, z: 430 },
      { x: -295, z: 285 },
      // Pinheirinho left bend -> Bico de Pato right hairpin
      { x: -410, z: 175 },
      { x: -480, z: 45 },
      { x: -420, z: -90 },
      { x: -295, z: -100 },
      // Mergulho sweeping left -> Junção tight left
      { x: -210, z: 55 },
      { x: -185, z: 245 },
      { x: -170, z: 435 },
      { x: -65, z: 515 },
      // Full-throttle Subida dos Boxes sweeping uphill straight back to start!
      { x: 55, z: 480 },
      { x: 75, z: 365 },
    ],
  },
  nurburgring: {
    id: 'nurburgring',
    name: 'Nürburgring 24h (7.6 km · Birleşik)',
    description: 'GP Arenası + Nordschleife (Karussell, Pflanzgarten) + 1.5 km Döttinger Höhe',
    halfWidth: 11.5,
    scale: 1.24,
    controlPoints: [
      // GP Start/Finish straight -> Turn 1 -> Mercedes Arena
      { x: 0, z: 320 },
      { x: 0, z: -120 },
      { x: 85, z: -225 },
      { x: 225, z: -205 },
      // Ford-Kurve -> Dunlop sweeping hairpin -> Schumacher-S
      { x: 350, z: -280 },
      { x: 315, z: -425 },
      { x: 430, z: -545 },
      { x: 585, z: -610 },
      // Entering Nordschleife: Hatzenbach fast S-bends
      { x: 765, z: -660 },
      { x: 935, z: -595 },
      { x: 1030, z: -455 },
      // Flugplatz -> Schwedenkreuz high-speed blast
      { x: 1215, z: -380 },
      { x: 1385, z: -220 },
      { x: 1415, z: -20 },
      // Aremberg -> Adenauer Forst chicane
      { x: 1320, z: 165 },
      { x: 1425, z: 335 },
      { x: 1350, z: 515 },
      // Ex-Mühle -> Bergwerk -> Long uphill climb to Karussell
      { x: 1165, z: 590 },
      { x: 1045, z: 765 },
      // Iconic Caracciola-Karussell sweeping bowl
      { x: 1140, z: 965 },
      { x: 990, z: 1125 },
      { x: 790, z: 1085 },
      // Hohe Acht -> Brünnchen -> Pflanzgarten fast rhythm turns
      { x: 640, z: 940 },
      { x: 455, z: 995 },
      { x: 285, z: 1120 },
      // Schwalbenschwanz -> Massive ~1.5 km Döttinger Höhe Full-ERS Straight!
      { x: 95, z: 1145 },
      { x: -120, z: 1065 },
      { x: -195, z: 890 },
      { x: -165, z: 640 },
      { x: -130, z: 430 },
      // Tiergarten -> Hohenrain Chicane back onto GP Pit Straight
      { x: -60, z: 375 },
    ],
  },
};

export const TRACK_LIST = Object.values(TRACK_DEFINITIONS).map((t) => ({
  id: t.id,
  name: t.name,
  description: t.description,
}));

/**
 * Evaluates a closed Catmull-Rom spline at local parameter t in [0, 1].
 */
function catmullRomPoint(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
  const t2 = t * t;
  const t3 = t2 * t;
  return {
    x:
      0.5 *
      (2 * p1.x +
        (-p0.x + p2.x) * t +
        (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
        (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
    z:
      0.5 *
      (2 * p1.z +
        (-p0.z + p2.z) * t +
        (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 +
        (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3),
  };
}

const trackCache = new Map<TrackId, TrackData>();

export function getTrackData(trackId: TrackId): TrackData {
  const cached = trackCache.get(trackId);
  if (cached) return cached;

  const def = TRACK_DEFINITIONS[trackId];
  const sc = def.scale ?? 1;
  const pts = sc === 1 ? def.controlPoints : def.controlPoints.map((p) => ({ x: p.x * sc, z: p.z * sc }));
  const n = pts.length;
  const rawPoints: Vec2[] = [];

  // Adaptive per-segment subdivision (~10m sample spacing for crisp curves & fast lookup)
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];
    const chord = Math.hypot(p2.x - p1.x, p2.z - p1.z);
    const subdivs = Math.max(14, Math.min(48, Math.round(chord / 10)));
    for (let j = 0; j < subdivs; j++) {
      const t = j / subdivs;
      rawPoints.push(catmullRomPoint(p0, p1, p2, p3, t));
    }
  }

  const count = rawPoints.length;
  const samples: TrackSample[] = [];
  let cumulativeS = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < count; i++) {
    const prev = rawPoints[(i - 1 + count) % count];
    const curr = rawPoints[i];
    const next = rawPoints[(i + 1) % count];

    if (i > 0) {
      cumulativeS += Math.hypot(curr.x - prev.x, curr.z - prev.z);
    }

    const dx = next.x - prev.x;
    const dz = next.z - prev.z;
    const len = Math.hypot(dx, dz) || 1;
    const tx = dx / len;
    const tz = dz / len;
    const nx = -tz;
    const nz = tx;

    samples.push({ index: i, x: curr.x, z: curr.z, tx, tz, nx, nz, s: cumulativeS });

    if (curr.x < minX) minX = curr.x;
    if (curr.x > maxX) maxX = curr.x;
    if (curr.z < minZ) minZ = curr.z;
    if (curr.z > maxZ) maxZ = curr.z;
  }

  const lastToFirst = Math.hypot(
    rawPoints[0].x - rawPoints[count - 1].x,
    rawPoints[0].z - rawPoints[count - 1].z
  );
  const totalLength = cumulativeS + lastToFirst;

  // Build evenly spaced checkpoint gates by distance (~200-350m apart on real-scale circuits)
  const numCheckpoints = Math.max(12, Math.min(28, Math.round(totalLength / 220)));
  const checkpoints: CheckpointGate[] = [];
  const gateHalfWidth = def.halfWidth + 5.0;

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
    checkpoints.push({
      index: c,
      x1: s.x - s.nx * gateHalfWidth,
      z1: s.z - s.nz * gateHalfWidth,
      x2: s.x + s.nx * gateHalfWidth,
      z2: s.z + s.nz * gateHalfWidth,
      cx: s.x,
      cz: s.z,
      tx: s.tx,
      tz: s.tz,
    });
  }

  // Build 8 starting grid positions by exact distance behind Start/Finish line (8m staggered F1 rows!)
  const startingGrid: StartingGridSlot[] = [];
  for (let slot = 0; slot < 8; slot++) {
    const row = Math.floor(slot / 2);
    const side = slot % 2 === 0 ? -1 : 1;
    const metersBack = 10 + row * 12 + (side === 1 ? 4 : 0);
    const targetS = ((totalLength - metersBack) % totalLength + totalLength) % totalLength;

    let idx = count - 1;
    for (let i = count - 1; i >= 0; i--) {
      if (samples[i].s <= targetS) {
        idx = i;
        break;
      }
    }
    const s = samples[idx];
    const lateral = side * Math.min(3.4, def.halfWidth * 0.34);
    const yaw = Math.atan2(s.tx, s.tz);
    startingGrid.push({
      x: s.x + s.nx * lateral,
      z: s.z + s.nz * lateral,
      yaw,
    });
  }

  // Compute exact centrifugal-force safe speed profile & physics braking zones
  const { targetSpeeds, brakeSpeeds, brakingZones } = computeTrackBrakingProfile(samples, totalLength);

  const data: TrackData = {
    id: def.id,
    name: def.name,
    description: def.description,
    halfWidth: def.halfWidth,
    samples,
    totalLength,
    checkpoints,
    startingGrid,
    targetSpeeds,
    brakeSpeeds,
    brakingZones,
    bounds: {
      minX: minX - def.halfWidth - 30,
      maxX: maxX + def.halfWidth + 30,
      minZ: minZ - def.halfWidth - 30,
      maxZ: maxZ + def.halfWidth + 30,
    },
  };

  trackCache.set(trackId, data);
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
 * Physics-based Motorsport Lap Simulation Solver:
 * 1. Computes local corner radius R_i along the track.
 * 2. Solves Centrifugal Force = Max Lateral Tire Grip (with downforce) for v_corner(R_i):
 *      m * v^2 / R = mu_lat * (m*g + 0.5 * rho * ClA * v^2)
 * 3. Runs a backward F1 carbon-ceramic braking pass + forward F1 ICE acceleration pass.
 * 4. Extracts exact Braking Zones (start point, braking distance, warning rings & 150/100/50m boards).
 */
function computeTrackBrakingProfile(
  samples: TrackSample[],
  totalLength: number
): { targetSpeeds: number[]; brakeSpeeds: number[]; brakingZones: BrakingZone[] } {
  const n = samples.length;
  const {
    massKg,
    gravity,
    airDensity,
    icePowerW,
    dragAreaCdA,
    downforceAreaClA,
    rollingResistanceCrr,
    tireTractionMu,
    tireLateralMu,
    brakeFrictionMu,
    maxBrakeForceN,
  } = F1_SPECS;

  const straightCapMs = 110; // High ceiling for pure braking curve so full-ERS straights stay GREEN
  const cornerMax = new Array<number>(n).fill(straightCapMs);
  const signedCurvature = new Array<number>(n).fill(0);

  // 1. Smoothed local curvature radius over ~28m window -> v_corner from F_centrifugal = F_grip
  const aeroLatTerm = 0.5 * tireLateralMu * airDensity * downforceAreaClA;
  const weightLatTerm = tireLateralMu * massKg * gravity;

  for (let i = 0; i < n; i++) {
    const prev = samples[(i - 2 + n) % n];
    const next = samples[(i + 2) % n];
    const chord = Math.hypot(next.x - prev.x, next.z - prev.z) || 1;
    const dot = Math.max(-1, Math.min(1, prev.tx * next.tx + prev.tz * next.tz));
    const cross = prev.tx * next.tz - prev.tz * next.tx;
    const dAngle = Math.acos(dot);
    signedCurvature[i] = Math.sign(cross) * (dAngle / chord);

    if (dAngle > 1e-4) {
      const radius = chord / dAngle;
      const denom = massKg / radius - aeroLatTerm;
      if (denom > 0.1) {
        const vSafe = Math.sqrt(weightLatTerm / denom) * 0.94;
        cornerMax[i] = Math.max(15, Math.min(straightCapMs, vSafe));
      }
    }
  }

  // 2. Backward Braking Pass using our smooth NFS braking deceleration (86% margin for human reaction)
  const brakeLimit = [...cornerMax];
  for (let pass = 0; pass < 2; pass++) {
    for (let i = n - 1; i >= 0; i--) {
      const nextIdx = (i + 1) % n;
      const a = samples[i];
      const b = samples[nextIdx];
      const ds = Math.hypot(b.x - a.x, b.z - a.z);
      const vNext = brakeLimit[nextIdx];
      const q = 0.5 * airDensity * vNext * vNext;
      const normalN = massKg * gravity + q * downforceAreaClA;
      const brakeN = Math.min(maxBrakeForceN, brakeFrictionMu * normalN) * 0.86;
      const dragN = q * dragAreaCdA + rollingResistanceCrr * normalN;
      const decel = (brakeN + dragN) / massKg;
      const vMaxEntry = Math.sqrt(vNext * vNext + 2 * decel * ds);
      if (vMaxEntry < brakeLimit[i]) {
        brakeLimit[i] = vMaxEntry;
      }
    }
  }

  // 3. Forward Acceleration Pass (real approach speed into each corner)
  const nominalStraightCap = 92;
  const profile = brakeLimit.map((v) => Math.min(nominalStraightCap, v));
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) {
      const nextIdx = (i + 1) % n;
      const a = samples[i];
      const b = samples[nextIdx];
      const ds = Math.hypot(b.x - a.x, b.z - a.z);
      const vCur = profile[i];
      const q = 0.5 * airDensity * vCur * vCur;
      const normalN = massKg * gravity + q * downforceAreaClA;
      const driveN = Math.min(tireTractionMu * normalN, icePowerW / Math.max(vCur, 11.5));
      const resistN = q * dragAreaCdA + rollingResistanceCrr * normalN;
      const accel = Math.max(0, (driveN - resistN) / massKg);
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

      // Only create a braking zone ring when the driver genuinely must brake (>= 48 km/h drop)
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

  // Filter out overlapping zones closer than 100m apart (keeps cleanest primary braking point)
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
  closestZ: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
  lateralOffset: number; // Signed distance along right normal
  progress: number;      // Normalized [0, 1) around track
}

/**
 * Finds the exact closest point on the piecewise-linear track centerline.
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
  let cz: number;
  let tx: number;
  let tz: number;
  let sDist: number;

  if (tNext >= 0) {
    tNext = Math.min(1, tNext);
    cx = a.x + abx * tNext;
    cz = a.z + abz * tNext;
    const segLen = Math.sqrt(abLenSq);
    tx = abx / segLen;
    tz = abz / segLen;
    sDist = a.s + segLen * tNext;
  } else {
    const pax = a.x - prev.x;
    const paz = a.z - prev.z;
    const paLenSq = pax * pax + paz * paz || 1;
    const tPrev = Math.max(0, Math.min(1, ((x - prev.x) * pax + (z - prev.z) * paz) / paLenSq));
    cx = prev.x + pax * tPrev;
    cz = prev.z + paz * tPrev;
    const segLen = Math.sqrt(paLenSq);
    tx = pax / segLen;
    tz = paz / segLen;
    sDist = prev.s + segLen * tPrev;
  }

  const nx = -tz;
  const nz = tx;
  const lateralOffset = (x - cx) * nx + (z - cz) * nz;
  const progress = ((sDist % track.totalLength) + track.totalLength) % track.totalLength / track.totalLength;

  return {
    sampleIndex: bestIdx,
    closestX: cx,
    closestZ: cz,
    tx,
    tz,
    nx,
    nz,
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
