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
} as const;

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
