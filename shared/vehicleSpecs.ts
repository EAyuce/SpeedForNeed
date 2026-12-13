/**
 * Real-World Formula 1 Hybrid Race Car Telemetry Specs (FIA Technical Regulations)
 * Used by both client physics (force-based acceleration/braking/ERS) and server bot AI.
 */
export const F1_SPECS = {
  /** Minimum car + driver mass (kg) */
  massKg: 798,
  /** Gravity (m/s^2) */
  gravity: 9.81,
  /** Air density at sea level (kg/m^3) */
  airDensity: 1.225,

  /** Internal Combustion Engine peak power at wheels (Watts: ~630 kW / 845 hp) */
  icePowerW: 630_000,
  /** FIA MGU-K Electric ERS deployment boost (Watts: exactly 120 kW / 160 hp) */
  ersDeployPowerW: 120_000,

  /** Aerodynamic drag area Cd * A (m^2) -> balances ~330 km/h ICE, ~352 km/h w/ ERS */
  dragAreaCdA: 1.38,
  /** Aerodynamic downforce area Cl * A (m^2) -> high-speed braking & cornering load */
  downforceAreaClA: 3.35,
  /** Rolling resistance coefficient (slick racing tires) */
  rollingResistanceCrr: 0.015,

  /** Longitudinal tire traction peak coefficient (launch ~1.55 G -> 0-100 in ~2.2s) */
  tireTractionMu: 1.58,
  /** Lateral slick tire grip coefficient for centrifugal force limit (F_grip = muLat * N) */
  tireLateralMu: 1.62,
  /** NFS-inspired smooth progressive GT/Supercar braking grip (~1.4G low speed, ~2.3G high speed) */
  brakeFrictionMu: 1.15,
  /** Maximum smooth hydraulic caliper force (N) -> prevents brick-wall instant stops */
  maxBrakeForceN: 15_500,
  /** Brake pedal hydraulic ramp-up rate (1/s) so short Space taps feather speed smoothly */
  brakePedalRampUp: 3.4,
  /** Brake pedal release rate (1/s) */
  brakePedalRampDown: 8.5,

  /** Top speed caps (m/s) for numerical safety */
  maxReverseSpeedMs: -24, // -86 km/h
  maxForwardSpeedMs: 103, // ~370 km/h absolute cap

  /** F1 Energy Store (ES) Battery Capacity (4.0 MJ per FIA rules) */
  ersMaxEnergyMj: 4.0,
  /** ERS deploy drain rate when holding Shift (MJ/s -> ~14s full boost per full charge) */
  ersDeployRateMjPerSec: 0.28,
  /** MGU-K peak regenerative braking harvest rate (MJ/s under heavy braking) */
  ersMaxBrakeHarvestMjPerSec: 0.52,
  /** MGU-H subtle exhaust thermal harvest rate while at high speed/throttle (MJ/s) */
  ersThermalHarvestMjPerSec: 0.025,

  /** Guardrail barrier scraping physics (allows accelerating along barrier up to a capped wall-ride speed) */
  barrierMaxScrapeSpeedMs: 43.0,     // ~155 km/h maximum speed while continuously riding/scraping the barrier
  barrierLowSpeedDragN: 1_200,       // Mild scraping resistance below cap so car accelerates cleanly along wall
  barrierSteerDragN: 950,            // Extra mild drag when steering directly into the wall below cap
  barrierOverCapMinDecelMs2: 4.5,    // Smooth baseline deceleration (m/s^2) when wall-riding above the speed cap
  barrierOverCapDecelRate: 0.45,     // Additional smooth pull-down rate (1/s) proportional to excess speed over cap
  barrierOverCapMaxDecelMs2: 14.0,   // Max smooth decel (m/s^2) so high-speed wall hits never drop speed brutally
  barrierWallAlignRate: 6.5,         // Smooth heading alignment rate (1/s) guiding the car cleanly along guardrail

  /** Separate Uphill & Downhill slope acceleration formula coefficients */
  uphillClimbLoadFactor: 0.65,   // High-speed grade load amplification while climbing
  uphillDriveLossPerSin: 0.85,   // Climbing resistance proportional to drive force & grade
  downhillDescentBoost: 0.85,    // Gravitational kinetic energy assist factor on descents
  downhillAeroReliefPerSin: 0.8, // Reduced effective aerodynamic penalty going downhill
  slopeRefSpeedMs: 70,

  /** Wet-track & aquaplaning racing sim physics (balanced for responsive F1 wet-tire cornering) */
  aquaplaneOnsetSpeedMs: 52,     // ~187 km/h high-speed standing water onset (keeps corners planted!)
  aquaplaneMaxGripLoss: 0.1,     // Gentle up to 10% extra grip loss only at very high speed
  wetWaterDragCoeff: 0.25,       // Subtle standing water hydrodynamic displacement drag
} as const;

export type OffTrackSurface = 'asphalt' | 'asphalt-runoff' | 'gravel' | 'sand' | 'grass';

export interface SurfaceGripModifiers {
  lateralMuScale: number;
  brakeMuScale: number;
  tractionMuScale: number;
  lateralDampingScale: number;
  extraRollCrr: number;
  hydroDragN: number;
  aquaplaneIntensity: number; // 0..1
}

/**
 * Computes combined real-world tire-surface grip & drag modifiers from:
 * 1. Weather/rain water film (lubrication + cooling + speed-dependent aquaplaning wedge)
 * 2. Off-track surface (tarmac runoff, gravel trap, desert sand, or grass verge)
 */
export function computeSurfacePhysics(params: {
  rainIntensity: number;
  gripMultiplier: number;
  brakeGripMultiplier: number;
  tractionGripMultiplier: number;
  lateralDampingMultiplier: number;
  speedMs: number;
  surface: OffTrackSurface;
  inTunnel?: boolean;
}): SurfaceGripModifiers {
  const effectiveRain = params.inTunnel ? params.rainIntensity * 0.15 : params.rainIntensity;
  const absV = Math.abs(params.speedMs);

  // Speed-dependent aquaplaning wedge when tires cannot pump standing water fast enough
  let aquaplaneIntensity = 0;
  if (effectiveRain > 0.05 && absV > F1_SPECS.aquaplaneOnsetSpeedMs) {
    const speedRatio = Math.min(1, (absV - F1_SPECS.aquaplaneOnsetSpeedMs) / 56);
    aquaplaneIntensity = effectiveRain * Math.pow(speedRatio, 1.55);
  }
  const hydroGripFactor = 1 - aquaplaneIntensity * F1_SPECS.aquaplaneMaxGripLoss;

  // Base weather multipliers (blended toward dry inside dry roofed tunnels)
  const blend = params.rainIntensity > 0 ? effectiveRain / params.rainIntensity : 0;
  let lateralMuScale = (1 + (params.gripMultiplier - 1) * blend) * hydroGripFactor;
  let brakeMuScale = (1 + (params.brakeGripMultiplier - 1) * blend) * hydroGripFactor;
  let tractionMuScale = (1 + (params.tractionGripMultiplier - 1) * blend) * (1 - aquaplaneIntensity * 0.08);
  let lateralDampingScale = (1 + (params.lateralDampingMultiplier - 1) * blend) * (1 - aquaplaneIntensity * 0.1);

  // Standing water hydrodynamic resistance (pulls car down slightly in deep rain)
  const hydroDragN = effectiveRain * F1_SPECS.wetWaterDragCoeff * absV * absV;

  // Off-track surface penalties (gravel traps slow runaway cars; Bahrain tarmac runoff stays drivable)
  let extraRollCrr = 0;
  if (params.surface === 'asphalt-runoff') {
    lateralMuScale *= 0.88;
    brakeMuScale *= 0.88;
    tractionMuScale *= 0.86;
    extraRollCrr = 0.025;
  } else if (params.surface === 'gravel') {
    lateralMuScale *= 0.46;
    brakeMuScale *= 0.56;
    tractionMuScale *= 0.42;
    lateralDampingScale *= 0.65;
    extraRollCrr = 0.28;
  } else if (params.surface === 'sand') {
    lateralMuScale *= 0.5;
    brakeMuScale *= 0.58;
    tractionMuScale *= 0.45;
    lateralDampingScale *= 0.68;
    extraRollCrr = 0.24;
  } else if (params.surface === 'grass') {
    const wetGrassPenalty = effectiveRain > 0.1 ? 0.72 : 1.0;
    lateralMuScale *= 0.52 * wetGrassPenalty;
    brakeMuScale *= 0.54 * wetGrassPenalty;
    tractionMuScale *= 0.48 * wetGrassPenalty;
    lateralDampingScale *= 0.58;
    extraRollCrr = 0.13;
  }

  return {
    lateralMuScale,
    brakeMuScale,
    tractionMuScale,
    lateralDampingScale,
    extraRollCrr,
    hydroDragN,
    aquaplaneIntensity,
  };
}

export interface SlopeAccelInput {
  /** Signed forward speed along the road (m/s) */
  vFwd: number;
  /** Road longitudinal slope sin(theta) = dy/ds (+uphill, -downhill in forward direction) */
  slopeSin: number;
  /** Positive tractive drive force applied by engine/ERS (N), 0 if braking/coasting */
  driveForceN: number;
  /** Positive braking force magnitude (N), 0 if not braking */
  brakeForceN: number;
  /** Reverse drive force magnitude (N), 0 if not reversing */
  reverseForceN: number;
  /** Extra understeer tire scrub or hydrodynamic standing-water drag (N) */
  extraDragN?: number;
  /** Extra rolling resistance coefficient from gravel/sand/grass runoff */
  extraRollCrr?: number;
}

export interface SlopeAccelResult {
  /** Final longitudinal acceleration a = F_net / m (m/s^2) */
  accelMs2: number;
  /** Effective normal load N = m*g*cos(theta) + downforce (N) */
  normalLoadN: number;
  /** Pure grade/slope force contribution (N, negative uphill, positive downhill) */
  gradeForceN: number;
  /** Active slope regime */
  regime: 'uphill' | 'downhill' | 'flat';
}

/**
 * Dedicated Uphill & Downhill Longitudinal Acceleration Formula:
 *
 * - Normal load adjusts for incline angle: N = m*g*cos(theta) + 0.5*rho*ClA*v^2
 * - UPHILL (sin(theta) > 0):
 *     Applies gravity rollback (-m*g*sin(theta)) amplified by speed-dependent climbing load
 *     plus uphill drivetrain grade resistance:
 *       F_uphill = -m*g*sin(theta)*(1 + k_climb*(|v|/v_ref)) - k_driveLoss*sin(theta)*F_drive
 *       a_uphill = (F_drive - F_brake - F_drag - F_roll + F_uphill) / m
 * - DOWNHILL (sin(theta) < 0):
 *     Applies gravitational downhill acceleration boost with reduced effective aero penalty,
 *     accelerating descents and lengthening downhill braking distances:
 *       F_downhill = +m*g*|sin(theta)|*(1 + k_descent*(1 + 0.5*|v|/v_ref))
 *       F_drag_eff = F_drag * (1 - k_aeroRelief*|sin(theta)|)
 *       a_downhill = (F_drive - F_brake - F_drag_eff - F_roll + F_downhill) / m
 * - FLAT (|sin(theta)| <= 0.001):
 *     Standard level-ground force balance.
 */
export function computeSlopeAcceleration(input: SlopeAccelInput): SlopeAccelResult {
  const {
    massKg,
    gravity,
    airDensity,
    dragAreaCdA,
    downforceAreaClA,
    rollingResistanceCrr,
    uphillClimbLoadFactor,
    uphillDriveLossPerSin,
    downhillDescentBoost,
    downhillAeroReliefPerSin,
    slopeRefSpeedMs,
  } = F1_SPECS;

  const sinTheta = Math.max(-0.35, Math.min(0.35, input.slopeSin));
  const cosTheta = Math.sqrt(Math.max(0.5, 1 - sinTheta * sinTheta));
  const absV = Math.abs(input.vFwd);
  const speedRatio = absV / slopeRefSpeedMs;

  const qDyn = 0.5 * airDensity * absV * absV;
  const downforceN = qDyn * downforceAreaClA;
  const normalLoadN = massKg * gravity * cosTheta + downforceN;
  const baseDragN = qDyn * dragAreaCdA + (input.extraDragN ?? 0);
  const rollingForceN = (rollingResistanceCrr + (input.extraRollCrr ?? 0)) * normalLoadN;

  // Base longitudinal forces from pedals
  let netForceN = input.driveForceN - input.brakeForceN - input.reverseForceN;

  // Determine active slope formula
  let gradeForceN = 0;
  let effectiveDragN = baseDragN;
  let regime: 'uphill' | 'downhill' | 'flat' = 'flat';

  if (sinTheta > 0.001) {
    // --- UPHILL ACCELERATION FORMULA (Yokuş Yukarı) ---
    regime = 'uphill';
    const climbFactor = 1 + uphillClimbLoadFactor * speedRatio;
    const gravityRollbackN = massKg * gravity * sinTheta * climbFactor;
    const driveGradePenaltyN = input.driveForceN * sinTheta * uphillDriveLossPerSin;
    gradeForceN = -(gravityRollbackN + driveGradePenaltyN);
  } else if (sinTheta < -0.001) {
    // --- DOWNHILL ACCELERATION FORMULA (Yokuş Aşağı) ---
    regime = 'downhill';
    const absSin = -sinTheta;
    const descentFactor = 1 + downhillDescentBoost * (1 + 0.5 * speedRatio);
    gradeForceN = massKg * gravity * absSin * descentFactor;
    effectiveDragN = baseDragN * Math.max(0.65, 1 - downhillAeroReliefPerSin * absSin);
  }

  netForceN += gradeForceN;

  // Aerodynamic drag & rolling resistance always oppose current direction of travel
  if (absV > 0.05) {
    netForceN -= Math.sign(input.vFwd) * (effectiveDragN + rollingForceN);
  }

  return {
    accelMs2: netForceN / massKg,
    normalLoadN,
    gradeForceN,
    regime,
  };
}

/**
 * Computes realistic 8-speed F1 gearbox gear (1..8) from forward speed in km/h.
 */
export function computeF1Gear(speedKmh: number): number {
  if (speedKmh < 0) return 0; // R
  if (speedKmh < 82) return 1;
  if (speedKmh < 128) return 2;
  if (speedKmh < 168) return 3;
  if (speedKmh < 208) return 4;
  if (speedKmh < 248) return 5;
  if (speedKmh < 285) return 6;
  if (speedKmh < 318) return 7;
  return 8;
}
