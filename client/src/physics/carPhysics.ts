import type { CarImpulseEvent, CarKinematics, PlayerState, ThemeId } from '../../../shared/types';
import { THEMES } from '../../../shared/themes';
import {
  findClosestPointOnTrack,
  segmentsIntersect,
  type TrackData,
} from '../../../shared/track';
import {
  createPoseMatrix,
  extractForwardAxis,
  extractPosition,
  localToWorldVelocity,
  worldToLocalVelocity,
  type Mat3,
} from '../../../shared/mathMatrix';
import {
  buildRigidCarBody,
  CAR_HALF_L,
  CAR_HALF_W,
  CAR_INV_INERTIA,
  CAR_WHEEL_RADIUS,
  solveCarCarCollision,
  solveTrackBarrierCollision,
} from '../../../shared/physicsCollision';
import { computeSlopeAcceleration, computeSurfacePhysics, F1_SPECS } from '../../../shared/vehicleSpecs';

export interface ControlInput {
  throttle: number; // W / ArrowUp (0..1)
  brake: number;    // Space (primary brake) or S / ArrowDown (0..1)
  reverse: number;  // S / ArrowDown only (allows reversing when stopped)
  steer: number;    // -1 (right) .. +1 (left)
  ersDeploy: boolean; // Shift -> F1 MGU-K +120 kW Electric ERS Deployment
}

export interface PhysicsStepEvents {
  collidedWithCar: boolean;
  collidedWithWall: boolean;
  scrapingWall: boolean;
  impactIntensity: number;
  impactX: number;
  impactY: number;
  impactZ: number;
  impactNormalX: number;
  impactNormalZ: number;
  scrapeX: number;
  scrapeY: number;
  scrapeZ: number;
  outgoingImpulses: CarImpulseEvent[];
  lapCompleted: boolean;
  raceFinished: boolean;
}

export class LocalCarPhysics {
  public state: CarKinematics;
  /** 3x3 Homogeneous Transform Matrix storing car position & rotation in XZ plane */
  public poseMatrix: Mat3;
  public ersEnergyMj: number = F1_SPECS.ersMaxEnergyMj;
  public lap = 1;
  public checkpoint = 0;
  public totalProgress = 0;
  public finished = false;
  public finishTimeMs: number | null = null;
  public lastSampleIndex = 0;

  private impactSlideTimer = 0;
  /** Smooth progressive NFS brake pedal pressure (0..1) so Space taps feather speed naturally */
  private brakePressure = 0;
  /** Prevents multi-frame double impulse against the same car during one contact */
  private carHitCooldowns = new Map<string, number>();

  constructor(x: number, z: number, yaw: number, y = 0, slope = 0, bank = 0) {
    this.poseMatrix = createPoseMatrix(x, z, yaw);
    this.state = {
      x,
      y,
      z,
      yaw,
      slope,
      bank,
      vx: 0,
      vz: 0,
      omega: 0,
      speed: 0,
      steerAngle: 0,
      wheelSpin: 0,
      isBraking: false,
      isHarvesting: false,
      isUndersteering: false,
      isAquaplaning: false,
      isOffTrack: false,
      isScrapingWall: false,
      isDrifting: false,
      isNitro: false,
      nitroAmount: 100,
      longG: 0,
      latG: 0,
    };
  }

  public resetToGrid(x: number, z: number, yaw: number, y = 0, slope = 0, bank = 0): void {
    this.poseMatrix = createPoseMatrix(x, z, yaw);
    this.ersEnergyMj = F1_SPECS.ersMaxEnergyMj;
    this.state = {
      x,
      y,
      z,
      yaw,
      slope,
      bank,
      vx: 0,
      vz: 0,
      omega: 0,
      speed: 0,
      steerAngle: 0,
      wheelSpin: 0,
      isBraking: false,
      isHarvesting: false,
      isUndersteering: false,
      isAquaplaning: false,
      isOffTrack: false,
      isScrapingWall: false,
      isDrifting: false,
      isNitro: false,
      nitroAmount: 100,
      longG: 0,
      latG: 0,
    };
    this.lap = 1;
    this.checkpoint = 0;
    this.totalProgress = 0;
    this.finished = false;
    this.finishTimeMs = null;
    this.lastSampleIndex = 0;
    this.impactSlideTimer = 0;
    this.brakePressure = 0;
    this.carHitCooldowns.clear();
  }

  public recoverToTrack(track: TrackData): void {
    const info = findClosestPointOnTrack(track, this.state.x, this.state.z, this.lastSampleIndex);
    const yaw = Math.atan2(info.tx, info.tz);
    this.state.x = info.closestX;
    this.state.y = info.closestY;
    this.state.z = info.closestZ;
    this.state.yaw = yaw;
    this.state.slope = info.slope;
    this.state.bank = info.bank;
    this.state.vx = 0;
    this.state.vz = 0;
    this.state.omega = 0;
    this.state.speed = 0;
    this.state.longG = 0;
    this.state.isAquaplaning = false;
    this.state.isOffTrack = false;
    this.state.isScrapingWall = false;
    this.poseMatrix = createPoseMatrix(this.state.x, this.state.z, this.state.yaw);
    this.lastSampleIndex = info.sampleIndex;
    this.impactSlideTimer = 0;
  }

  public applyExternalImpulse(ev: CarImpulseEvent): void {
    const s = this.state;
    s.x += ev.pushX;
    s.z += ev.pushZ;
    s.vx += ev.dvx;
    s.vz += ev.dvz;
    s.omega = Math.max(-4.5, Math.min(4.5, s.omega + ev.dOmega));
    this.poseMatrix = createPoseMatrix(s.x, s.z, s.yaw);
    const slideDur = Math.min(0.9, 0.45 + ev.intensity * 0.28);
    this.impactSlideTimer = Math.max(this.impactSlideTimer, slideDur);
    if (ev.sourceId) {
      this.carHitCooldowns.set(ev.sourceId, 0.16);
    }
  }

  public step(
    dt: number,
    input: ControlInput,
    track: TrackData,
    otherPlayers: PlayerState[],
    canMove: boolean,
    totalLaps: number,
    raceElapsedMs: number,
    themeId: ThemeId = 'night'
  ): PhysicsStepEvents {
    const events: PhysicsStepEvents = {
      collidedWithCar: false,
      collidedWithWall: false,
      scrapingWall: false,
      impactIntensity: 0,
      impactX: this.state.x,
      impactY: this.state.y,
      impactZ: this.state.z,
      impactNormalX: 0,
      impactNormalZ: 0,
      scrapeX: this.state.x,
      scrapeY: this.state.y,
      scrapeZ: this.state.z,
      outgoingImpulses: [],
      lapCompleted: false,
      raceFinished: false,
    };

    const s = this.state;
    const prevX = s.x;
    const prevZ = s.z;
    const preStepVx = s.vx;
    const preStepVz = s.vz;
    s.isDrifting = false; // Drift mechanic disabled — pure high-downforce racing grip

    if (this.impactSlideTimer > 0) {
      this.impactSlideTimer = Math.max(0, this.impactSlideTimer - dt);
    }
    for (const [cid, rem] of this.carHitCooldowns.entries()) {
      if (rem <= dt) this.carHitCooldowns.delete(cid);
      else this.carHitCooldowns.set(cid, rem - dt);
    }

    const targetSteer = canMove ? input.steer : 0;
    s.steerAngle += (targetSteer - s.steerAngle) * Math.min(1, dt * 7.8);

    if (!canMove) {
      const preTrackInfo = findClosestPointOnTrack(track, s.x, s.z, this.lastSampleIndex);
      s.y = preTrackInfo.surfaceY;
      s.slope = preTrackInfo.slope;
      s.bank = preTrackInfo.bank;
      s.vx *= 0.85;
      s.vz *= 0.85;
      s.omega *= 0.8;
      s.speed = 0;
      s.longG = 0;
      s.latG = 0;
      s.isBraking = input.brake > 0.1;
      s.isHarvesting = false;
      s.isUndersteering = false;
      s.isAquaplaning = false;
      s.isOffTrack = preTrackInfo.isOffTrack;
      s.isScrapingWall = false;
      s.isNitro = false;
      this.poseMatrix = createPoseMatrix(s.x, s.z, s.yaw);
      return events;
    }

    // Sample current track elevation, longitudinal slope, lateral banking & off-track runoff surface
    const theme = THEMES[themeId] ?? THEMES.night;
    const preTrackInfo = findClosestPointOnTrack(track, s.x, s.z, this.lastSampleIndex);
    this.lastSampleIndex = preTrackInfo.sampleIndex;
    const preFwdAxis = extractForwardAxis(createPoseMatrix(s.x, s.z, s.yaw));
    const headingAlign = preFwdAxis.x * preTrackInfo.tx + preFwdAxis.z * preTrackInfo.tz;
    const carSlopeSin = preTrackInfo.slope * headingAlign;
    const carBankRad = preTrackInfo.bank * (headingAlign >= 0 ? 1 : -1);
    const slopeCos = Math.sqrt(Math.max(0.5, 1 - carSlopeSin * carSlopeSin));
    const bankCos = Math.cos(carBankRad);
    s.y = preTrackInfo.surfaceY;
    s.slope = carSlopeSin;
    s.bank = carBankRad;
    s.isOffTrack = preTrackInfo.isOffTrack;

    // 1. Real F1 Aerodynamics, Wet-Track Grip, Aquaplaning & Banked Corner Centrifugal Limit!
    const {
      massKg,
      gravity,
      airDensity,
      icePowerW,
      ersDeployPowerW,
      downforceAreaClA,
      tireTractionMu,
      tireLateralMu,
      brakeFrictionMu,
      maxBrakeForceN,
      brakePedalRampUp,
      brakePedalRampDown,
      maxReverseSpeedMs,
      maxForwardSpeedMs,
      ersMaxEnergyMj,
      ersDeployRateMjPerSec,
      ersMaxBrakeHarvestMjPerSec,
      ersThermalHarvestMjPerSec,
      barrierMaxScrapeSpeedMs,
      barrierLowSpeedDragN,
      barrierSteerDragN,
      barrierOverCapMinDecelMs2,
      barrierOverCapDecelRate,
      barrierOverCapMaxDecelMs2,
      barrierWallAlignRate,
    } = F1_SPECS;

    this.poseMatrix = createPoseMatrix(s.x, s.z, s.yaw);
    const prevLocal = worldToLocalVelocity(this.poseMatrix, s.vx, s.vz);
    const prevFwd = prevLocal.forward;
    const speedMag = Math.abs(prevFwd);

    const activeSurface = preTrackInfo.isOffTrack ? track.environment.runoffSurface : 'asphalt';
    const surf = computeSurfacePhysics({
      rainIntensity: theme.rainIntensity,
      gripMultiplier: theme.gripMultiplier,
      brakeGripMultiplier: theme.brakeGripMultiplier,
      tractionGripMultiplier: theme.tractionGripMultiplier,
      lateralDampingMultiplier: theme.lateralDampingMultiplier,
      speedMs: speedMag,
      surface: activeSurface,
      inTunnel: preTrackInfo.inTunnel,
    });

    const qPre = 0.5 * airDensity * speedMag * speedMag;
    const preDownforceN = qPre * downforceAreaClA;
    const preNormalLoadN = massKg * gravity * slopeCos * bankCos + preDownforceN;
    // Maximum lateral force tires can hold (reduced in rain, aquaplaning & off-track gravel/grass!)
    const maxLateralGripN = tireLateralMu * surf.lateralMuScale * preNormalLoadN;

    // Demanded steering yaw rate (physically limited by wet/dry tire grip + road banking!)
    const lowSpeedRamp = Math.min(1, speedMag / 6.0);
    const dirSign = prevFwd >= -0.5 ? 1 : -1;
    const impactSteerScale = this.impactSlideTimer > 0.3 ? 0.55 : 1.0;
    const wetSteerResponse = 1 - surf.aquaplaneIntensity * 0.08;
    const demandedSteerOmega =
      s.steerAngle * 2.35 * lowSpeedRamp * dirSign * impactSteerScale * wetSteerResponse;

    // Centrifugal force demanded by steering: F_c = m * v * omega
    const demandedCentrifugalN = massKg * speedMag * Math.abs(demandedSteerOmega);
    const turnSign = demandedSteerOmega >= 0 ? 1 : -1;
    // Road banking gravitational component: positive bank (+right edge up) assists left turns (+turnSign)
    const bankAssistN =
      Math.abs(demandedSteerOmega) > 0.01
        ? massKg * gravity * Math.sin(carBankRad) * turnSign
        : 0;
    const requiredTireLatN = Math.max(0, demandedCentrifugalN - bankAssistN);

    let effectiveSteerOmega = demandedSteerOmega;
    let centrifugalPushSideAccel = 0;
    let understeerScrubDragN = 0;
    s.isUndersteering = false;

    if (speedMag > 5.5 && requiredTireLatN > maxLateralGripN) {
      // CENTRIFUGAL OVERLOAD: Speed exceeds wet/dry tire lateral grip (or off-camber corner limit!)
      const maxPhysicalOmega = Math.max(0.14, (maxLateralGripN + bankAssistN) / (massKg * speedMag));
      effectiveSteerOmega = turnSign * maxPhysicalOmega;

      const excessCentrifugalN = requiredTireLatN - maxLateralGripN;
      const outwardSign = -turnSign;
      const slideFactor = theme.isRainy ? 0.4 : 0.42;
      centrifugalPushSideAccel = Math.min(24, (excessCentrifugalN / massKg) * slideFactor) * outwardSign;

      // Sliding tires naturally scrub speed to help recover the apex cleanly
      understeerScrubDragN = Math.min(9500, excessCentrifugalN * 0.19);
      s.isUndersteering = excessCentrifugalN > maxLateralGripN * 0.1;
    }

    s.isAquaplaning =
      surf.aquaplaneIntensity > 0.35 &&
      (s.isUndersteering || Math.abs(s.steerAngle) > 0.2 || input.brake > 0.25 || surf.aquaplaneIntensity > 0.72);

    const actualCentrifugalN = massKg * speedMag * Math.abs(effectiveSteerOmega);
    s.latG = Math.round(((actualCentrifugalN / (massKg * gravity)) * Math.sign(effectiveSteerOmega || 1)) * 10) / 10;
    if (Math.abs(effectiveSteerOmega) < 0.02) s.latG = 0;

    s.yaw += (effectiveSteerOmega + s.omega) * dt;
    const omegaDamp =
      (this.impactSlideTimer > 0.25 ? 2.1 : 5.4) * (theme.isRainy ? 0.92 : 1.0);
    s.omega *= Math.exp(-omegaDamp * dt);
    if (Math.abs(s.omega) < 0.01) s.omega = 0;

    // 2. Transform existing world velocity into updated car frame via R(yaw)^T * v
    this.poseMatrix = createPoseMatrix(s.x, s.z, s.yaw);
    const localVel = worldToLocalVelocity(this.poseMatrix, s.vx, s.vz);
    let vFwd = localVel.forward;
    // Lateral gravity pull from road camber/banking (subtle pull down banking bowl or off-camber drop)
    const bankSlideAccel = gravity * Math.sin(carBankRad) * (theme.isRainy ? 0.22 : 0.18);
    let vSide = localVel.side + (centrifugalPushSideAccel + bankSlideAccel) * dt;

    // 3. Real Formula 1 Longitudinal Force Physics with Dedicated Uphill / Downhill & Wet-Track Formulas
    const absV = Math.abs(vFwd);
    const qDyn = 0.5 * airDensity * absV * absV;
    const downforceN = qDyn * downforceAreaClA;
    const normalLoadN = massKg * gravity * slopeCos * bankCos + downforceN;

    // 4. F1 ERS Battery System (Shift = +120 kW MGU-K Deploy | Space/S Braking = MGU-K Regen Harvest)
    const wantsErs =
      input.ersDeploy &&
      this.ersEnergyMj > 0.02 &&
      input.throttle > 0.1 &&
      input.brake < 0.1 &&
      !this.finished;

    s.isNitro = wantsErs;
    s.isHarvesting = false;

    if (wantsErs) {
      this.ersEnergyMj = Math.max(0, this.ersEnergyMj - ersDeployRateMjPerSec * dt);
    }

    // 5. Compute Pedal Forces + Wet/Dry Tire Friction Limits
    if (input.brake > 0.05 && vFwd > 0.6 && !this.finished) {
      this.brakePressure = Math.min(1, this.brakePressure + brakePedalRampUp * dt);
    } else {
      this.brakePressure = Math.max(0, this.brakePressure - brakePedalRampDown * dt);
    }

    let driveForceN = 0;
    let brakeForceN = 0;
    let reverseForceN = 0;
    s.isBraking = false;

    if (!this.finished) {
      if (input.brake > 0.05 && vFwd > 0.6) {
        s.isBraking = true;
        // Wet braking reduces tire grip ceiling (~33-42% longer braking distance in rain!)
        const maxTireBrakeN = brakeFrictionMu * surf.brakeMuScale * normalLoadN;
        const effectivePedal = 0.25 + 0.75 * this.brakePressure;
        brakeForceN = Math.min(maxBrakeForceN, maxTireBrakeN) * input.brake * effectivePedal;

        // MGU-K Regenerative Braking Harvest charges the 4.0 MJ ERS battery!
        if (vFwd > 5 && this.ersEnergyMj < ersMaxEnergyMj) {
          const speedFactor = Math.min(1, vFwd / 45);
          const harvestMj = ersMaxBrakeHarvestMjPerSec * effectivePedal * speedFactor * dt;
          this.ersEnergyMj = Math.min(ersMaxEnergyMj, this.ersEnergyMj + harvestMj);
          s.isHarvesting = true;
        }
      } else if (input.reverse > 0.05 && vFwd <= 0.6) {
        reverseForceN = 5200 * surf.tractionMuScale * input.reverse;
      } else if (input.throttle > 0.05) {
        if (vFwd < -0.5) {
          s.isBraking = true;
          driveForceN = 14000 * surf.brakeMuScale * input.throttle;
        } else {
          // Real F1 power-curve tractive force limited by wet/dry tire grip:
          const totalPowerW = icePowerW + (wantsErs ? ersDeployPowerW : 0);
          const powerLimitedForceN = totalPowerW / Math.max(absV, 11.5);
          const tractionLimitedForceN = tireTractionMu * surf.tractionMuScale * normalLoadN;
          driveForceN = Math.min(powerLimitedForceN, tractionLimitedForceN) * input.throttle;

          // Subtle wet-weather rear wheelspin feedback only under aggressive ERS/full-lock exit
          if (theme.isRainy && powerLimitedForceN > tractionLimitedForceN * 1.15 && Math.abs(s.steerAngle) > 0.3 && absV > 12 && absV < 50) {
            const excessRatio = Math.min(1, (powerLimitedForceN - tractionLimitedForceN) / tractionLimitedForceN);
            const slipKick = excessRatio * theme.rainIntensity * Math.abs(s.steerAngle) * (wantsErs ? 0.75 : 0.35);
            vSide += -Math.sign(s.steerAngle) * slipKick * 1.4 * dt;
            s.omega = Math.max(-1.0, Math.min(1.0, s.omega + Math.sign(s.steerAngle) * slipKick * 0.2 * dt));
          }

          if (!wantsErs && vFwd > 25 && this.ersEnergyMj < ersMaxEnergyMj) {
            this.ersEnergyMj = Math.min(
              ersMaxEnergyMj,
              this.ersEnergyMj + ersThermalHarvestMjPerSec * dt
            );
          }
        }
      }
    } else {
      if (vFwd > 0.1) brakeForceN = 4200 * surf.brakeMuScale;
      else if (vFwd < -0.1) driveForceN = 4200 * surf.brakeMuScale;
    }

    const slopeAccel = computeSlopeAcceleration({
      vFwd,
      slopeSin: carSlopeSin,
      driveForceN,
      brakeForceN,
      reverseForceN,
      extraDragN: understeerScrubDragN + surf.hydroDragN,
      extraRollCrr: surf.extraRollCrr,
    });

    const prevVFwd = vFwd;
    vFwd += slopeAccel.accelMs2 * dt;

    if (s.isBraking && prevVFwd > 0 && vFwd < 0) {
      vFwd = 0;
    }
    if (
      Math.abs(vFwd) < 0.08 &&
      Math.abs(carSlopeSin) < 0.01 &&
      input.throttle === 0 &&
      input.reverse === 0
    ) {
      vFwd = 0;
    }

    vFwd = Math.max(maxReverseSpeedMs, Math.min(maxForwardSpeedMs, vFwd));
    s.longG = Math.round(((vFwd - prevVFwd) / (dt * gravity)) * 10) / 10;
    s.nitroAmount = (this.ersEnergyMj / ersMaxEnergyMj) * 100;

    // 6. High-Downforce Lateral Grip (scaled by wet rain film, aquaplaning & off-track surface!)
    const downforceGripBonus = (downforceN / (massKg * gravity)) * 2.2;
    const baseLateralGrip =
      this.impactSlideTimer > 0.25
        ? 2.1
        : this.impactSlideTimer > 0
          ? 5.2
          : s.isUndersteering
            ? 4.6
            : 11.5 + downforceGripBonus;
    const lateralGrip = Math.max(1.4, baseLateralGrip * surf.lateralDampingScale);
    vSide *= Math.exp(-lateralGrip * dt);

    // 7. Reconstruct world velocity vector via rotation matrix R(yaw) * v_local
    const worldVel = localToWorldVelocity(this.poseMatrix, vSide, vFwd);
    s.vx = worldVel.x;
    s.vz = worldVel.z;

    s.x += s.vx * dt;
    s.z += s.vz * dt;
    this.poseMatrix = createPoseMatrix(s.x, s.z, s.yaw);

    // 8. Matrix Rigid-Body Car-to-Car SAT/OBB Collision Solver
    const myBody = {
      pose: this.poseMatrix,
      vel: { vx: s.vx, vz: s.vz, omega: s.omega },
      halfW: CAR_HALF_W,
      halfL: CAR_HALF_L,
      invInertia: CAR_INV_INERTIA,
    };

    for (const other of otherPlayers) {
      const otherBody = buildRigidCarBody(
        other.x,
        other.z,
        other.yaw,
        other.vx,
        other.vz,
        other.omega ?? 0
      );

      const res = solveCarCarCollision(myBody, otherBody);
      if (!res) continue;

      events.collidedWithCar = true;

      // Always separate overlap immediately on BOTH cars so they never clip
      s.x += res.deltaA.pushX;
      s.z += res.deltaA.pushZ;
      other.x += res.deltaB.pushX;
      other.z += res.deltaB.pushZ;

      const onCooldown = this.carHitCooldowns.has(other.id);
      if (!onCooldown && res.impactSpeed > 0.6) {
        // Apply exact single-impact momentum & torque transfer to BOTH cars!
        s.vx += res.deltaA.dvx;
        s.vz += res.deltaA.dvz;
        s.omega = Math.max(-3.2, Math.min(3.2, s.omega + res.deltaA.dOmega));

        // Update local predictive copy of struck car right away so Frame 2 doesn't re-collide!
        other.vx += res.deltaB.dvx;
        other.vz += res.deltaB.dvz;
        other.omega = Math.max(-4.5, Math.min(4.5, (other.omega ?? 0) + res.deltaB.dOmega));

        this.carHitCooldowns.set(other.id, 0.16);
        const intensity = Math.min(2.2, res.impactSpeed / 12);
        const slideDur = Math.min(0.85, 0.4 + intensity * 0.25);
        this.impactSlideTimer = Math.max(this.impactSlideTimer, slideDur);
        if (intensity > events.impactIntensity) {
          events.impactIntensity = intensity;
          events.impactX = res.contact.contactX;
          events.impactY = s.y;
          events.impactZ = res.contact.contactZ;
          events.impactNormalX = -res.contact.nx;
          events.impactNormalZ = -res.contact.nz;
        }

        // Send full energetic reaction impulse to server for the struck bot/LAN player!
        events.outgoingImpulses.push({
          targetId: other.id,
          dvx: res.deltaB.dvx * 1.15,
          dvz: res.deltaB.dvz * 1.15,
          dOmega: Math.max(-4.2, Math.min(4.2, res.deltaB.dOmega * 1.35)),
          pushX: res.deltaB.pushX * 1.2,
          pushZ: res.deltaB.pushZ * 1.2,
          contactX: res.contact.contactX,
          contactZ: res.contact.contactZ,
          intensity,
        });
      }

      this.poseMatrix = createPoseMatrix(s.x, s.z, s.yaw);
      myBody.pose = this.poseMatrix;
      myBody.vel.vx = s.vx;
      myBody.vel.vz = s.vz;
      myBody.vel.omega = s.omega;
    }

    // 9. Matrix 4-Corner Rigid-Body Track Barrier Collision + Continuous Barrier Scraping Friction
    const barrier = solveTrackBarrierCollision(myBody, track, this.lastSampleIndex);
    this.lastSampleIndex = barrier.trackInfo.sampleIndex;
    s.y = barrier.trackInfo.surfaceY;
    s.isOffTrack = barrier.trackInfo.isOffTrack;
    s.isScrapingWall = false;

    if (barrier.hit) {
      s.x += barrier.pushX;
      s.z += barrier.pushZ;
      s.vx += barrier.dvx;
      s.vz += barrier.dvz;
      s.omega = Math.max(-1.8, Math.min(1.8, s.omega + barrier.dOmega));
      this.poseMatrix = createPoseMatrix(s.x, s.z, s.yaw);

      if (barrier.impactSpeed > 1.4) {
        events.collidedWithWall = true;
        this.impactSlideTimer = Math.max(this.impactSlideTimer, 0.14);
        const intensity = Math.min(1.6, barrier.impactSpeed / 18);
        if (intensity > events.impactIntensity) {
          events.impactIntensity = intensity;
          events.impactX = barrier.contactX;
          events.impactY = s.y;
          events.impactZ = barrier.contactZ;
          events.impactNormalX = barrier.nx;
          events.impactNormalZ = barrier.nz;
        }
      }
    }

    // Arcade-sim Guardrail Wall-Riding Physics:
    // - Smoothly guides nose along the barrier so the car never wedges to a stop
    // - Allows accelerating cleanly along the barrier up to barrierMaxScrapeSpeedMs (~155 km/h)
    // - Smoothly decelerates high-speed wall-riding down toward the cap instead of brutal instant drops
    if (barrier.hit || barrier.scraping) {
      // steer = +1 left, -1 right; wallSide = -1 left barrier, +1 right barrier
      const steerIntoWall = Math.max(0, -input.steer * barrier.wallSide);
      const steerAwayFromWall = Math.max(0, input.steer * barrier.wallSide);

      let vTan = s.vx * barrier.tx + s.vz * barrier.tz;
      const preStepAbsVTan = Math.abs(preStepVx * barrier.tx + preStepVz * barrier.tz);

      // 1. Gently align car heading along the barrier tangent when nose points into the wall
      //    (unless the driver is actively steering away from the wall to rejoin the track)
      const curFwd = extractForwardAxis(this.poseMatrix);
      const fwdDotInwardN = curFwd.x * barrier.nx + curFwd.z * barrier.nz;
      if (steerAwayFromWall < 0.15 && fwdDotInwardN < -0.02) {
        const alignSign = curFwd.x * barrier.tx + curFwd.z * barrier.tz >= 0 ? 1 : -1;
        const wallYaw = Math.atan2(barrier.tx * alignSign, barrier.tz * alignSign);
        let yawDiff = wallYaw - s.yaw;
        while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
        while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
        if (Math.abs(yawDiff) < Math.PI * 0.48) {
          s.yaw += yawDiff * Math.min(1, dt * barrierWallAlignRate);
          s.omega *= Math.exp(-8 * dt);
          this.poseMatrix = createPoseMatrix(s.x, s.z, s.yaw);
        }
      }

      // Remove any residual velocity pushing straight into the barrier so car glides smoothly along it
      const vIntoN = s.vx * barrier.nx + s.vz * barrier.nz;
      if (vIntoN < 0) {
        s.vx -= barrier.nx * vIntoN;
        s.vz -= barrier.nz * vIntoN;
      }

      vTan = s.vx * barrier.tx + s.vz * barrier.tz;
      const absVTan = Math.abs(vTan);
      if (absVTan > 0.25) {
        s.isScrapingWall = true;
        events.scrapingWall = true;
        events.scrapeX = barrier.contactX;
        events.scrapeY = s.y;
        events.scrapeZ = barrier.contactZ;

        const tanSign = Math.sign(vTan);
        const cap = barrierMaxScrapeSpeedMs;

        if (absVTan > cap) {
          if (preStepAbsVTan <= cap + 0.35) {
            // Accelerating along the barrier reached the wall-ride speed cap -> hold cleanly at cap
            const drop = absVTan - cap;
            s.vx -= barrier.tx * drop * tanSign;
            s.vz -= barrier.tz * drop * tanSign;
          } else {
            // Hit/scraping above the cap -> prevent further acceleration past pre-step speed
            // and smoothly pull speed down toward the wall-ride cap
            const baseOverSpeed = Math.min(absVTan, preStepAbsVTan);
            const excess = Math.max(0, baseOverSpeed - cap);
            const decelMs2 = Math.min(
              barrierOverCapMaxDecelMs2,
              barrierOverCapMinDecelMs2 + excess * barrierOverCapDecelRate
            );
            const targetAbsVTan = Math.max(cap, baseOverSpeed - decelMs2 * dt);
            const drop = Math.max(0, absVTan - targetAbsVTan);
            s.vx -= barrier.tx * drop * tanSign;
            s.vz -= barrier.tz * drop * tanSign;
          }
        } else {
          // Below wall-ride cap: mild scraping drag so car still accelerates cleanly along the barrier
          const dragForceN = barrierLowSpeedDragN + steerIntoWall * barrierSteerDragN;
          const dvTan = Math.min(absVTan, (dragForceN / massKg) * dt);
          s.vx -= barrier.tx * dvTan * tanSign;
          s.vz -= barrier.tz * dvTan * tanSign;
        }
      }
    }

    const fwd = extractForwardAxis(this.poseMatrix);
    const finalPos = extractPosition(this.poseMatrix);
    s.x = finalPos.x;
    s.z = finalPos.z;
    const finalAlign = fwd.x * barrier.trackInfo.tx + fwd.z * barrier.trackInfo.tz;
    s.slope = barrier.trackInfo.slope * finalAlign;
    s.bank = barrier.trackInfo.bank * (finalAlign >= 0 ? 1 : -1);
    s.speed = s.vx * fwd.x + s.vz * fwd.z;
    s.wheelSpin += (s.speed * dt) / CAR_WHEEL_RADIUS;

    // 10. Sequential Checkpoint & Lap Progression
    if (!this.finished) {
      const numCP = track.checkpoints.length;
      const nextCPIdx = (this.checkpoint + 1) % numCP;
      const nextGate = track.checkpoints[nextCPIdx];

      if (
        segmentsIntersect(
          prevX,
          prevZ,
          s.x,
          s.z,
          nextGate.x1,
          nextGate.z1,
          nextGate.x2,
          nextGate.z2
        )
      ) {
        this.checkpoint = nextCPIdx;
        if (nextCPIdx === 0) {
          if (this.lap >= totalLaps) {
            this.finished = true;
            this.finishTimeMs = raceElapsedMs;
            events.raceFinished = true;
          } else {
            this.lap += 1;
            events.lapCompleted = true;
          }
        }
      }

      const cpFraction = this.checkpoint / numCP;
      let trackProg = barrier.trackInfo.progress;
      if (this.checkpoint === 0 && trackProg > 0.8) {
        trackProg = 0;
      }
      this.totalProgress =
        (this.lap - 1) + Math.max(cpFraction, Math.min(cpFraction + 1.5 / numCP, trackProg));
    } else {
      this.totalProgress = totalLaps + 1;
    }

    return events;
  }
}
