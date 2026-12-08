import type { CarImpulseEvent, CarKinematics, PlayerState } from '../../../shared/types';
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
import { F1_SPECS } from '../../../shared/vehicleSpecs';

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
  impactIntensity: number;
  impactX: number;
  impactZ: number;
  impactNormalX: number;
  impactNormalZ: number;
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

  constructor(x: number, z: number, yaw: number) {
    this.poseMatrix = createPoseMatrix(x, z, yaw);
    this.state = {
      x,
      z,
      yaw,
      vx: 0,
      vz: 0,
      omega: 0,
      speed: 0,
      steerAngle: 0,
      wheelSpin: 0,
      isBraking: false,
      isHarvesting: false,
      isUndersteering: false,
      isDrifting: false,
      isNitro: false,
      nitroAmount: 100,
      longG: 0,
      latG: 0,
    };
  }

  public resetToGrid(x: number, z: number, yaw: number): void {
    this.poseMatrix = createPoseMatrix(x, z, yaw);
    this.ersEnergyMj = F1_SPECS.ersMaxEnergyMj;
    this.state = {
      x,
      z,
      yaw,
      vx: 0,
      vz: 0,
      omega: 0,
      speed: 0,
      steerAngle: 0,
      wheelSpin: 0,
      isBraking: false,
      isHarvesting: false,
      isUndersteering: false,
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
    this.state.z = info.closestZ;
    this.state.yaw = yaw;
    this.state.vx = 0;
    this.state.vz = 0;
    this.state.omega = 0;
    this.state.speed = 0;
    this.state.longG = 0;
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
    raceElapsedMs: number
  ): PhysicsStepEvents {
    const events: PhysicsStepEvents = {
      collidedWithCar: false,
      collidedWithWall: false,
      impactIntensity: 0,
      impactX: this.state.x,
      impactZ: this.state.z,
      impactNormalX: 0,
      impactNormalZ: 0,
      outgoingImpulses: [],
      lapCompleted: false,
      raceFinished: false,
    };

    const s = this.state;
    const prevX = s.x;
    const prevZ = s.z;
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
      s.vx *= 0.85;
      s.vz *= 0.85;
      s.omega *= 0.8;
      s.speed = 0;
      s.longG = 0;
      s.latG = 0;
      s.isBraking = input.brake > 0.1;
      s.isHarvesting = false;
      s.isUndersteering = false;
      s.isNitro = false;
      this.poseMatrix = createPoseMatrix(s.x, s.z, s.yaw);
      return events;
    }

    // 1. Real F1 Aerodynamics & Centrifugal Force Limit in Corners!
    const {
      massKg,
      gravity,
      airDensity,
      icePowerW,
      ersDeployPowerW,
      dragAreaCdA,
      downforceAreaClA,
      rollingResistanceCrr,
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
    } = F1_SPECS;

    this.poseMatrix = createPoseMatrix(s.x, s.z, s.yaw);
    const prevLocal = worldToLocalVelocity(this.poseMatrix, s.vx, s.vz);
    const prevFwd = prevLocal.forward;
    const speedMag = Math.abs(prevFwd);

    const qPre = 0.5 * airDensity * speedMag * speedMag;
    const preDownforceN = qPre * downforceAreaClA;
    const preNormalLoadN = massKg * gravity + preDownforceN;
    // Maximum lateral force F1 tires can hold before centrifugal force pushes car wide:
    const maxLateralGripN = tireLateralMu * preNormalLoadN;

    // Demanded steering yaw rate (agile in slow Monaco hairpins, physically limited by centrifugal grip!)
    const lowSpeedRamp = Math.min(1, speedMag / 6.0);
    const dirSign = prevFwd >= -0.5 ? 1 : -1;
    const impactSteerScale = this.impactSlideTimer > 0.3 ? 0.55 : 1.0;
    const demandedSteerOmega = s.steerAngle * 2.35 * lowSpeedRamp * dirSign * impactSteerScale;

    // Centrifugal force demanded by steering: F_c = m * v * omega (= m * v^2 / R)
    const demandedCentrifugalN = massKg * speedMag * Math.abs(demandedSteerOmega);

    let effectiveSteerOmega = demandedSteerOmega;
    let centrifugalPushSideAccel = 0;
    let understeerScrubDragN = 0;
    s.isUndersteering = false;

    if (speedMag > 6 && demandedCentrifugalN > maxLateralGripN) {
      // CENTRIFUGAL OVERLOAD: Speed is too high for this turn!
      // 1) Front tire yaw rate saturates at physical grip ceiling (true understeer!)
      const maxPhysicalOmega = maxLateralGripN / (massKg * speedMag);
      effectiveSteerOmega = Math.sign(demandedSteerOmega) * maxPhysicalOmega;

      // 2) Excess centrifugal force pushes the car radially OUTWARD (opposite of turn direction)
      const excessCentrifugalN = demandedCentrifugalN - maxLateralGripN;
      const outwardSign = -Math.sign(demandedSteerOmega); // Turn left (+omega) -> push right (-side)
      centrifugalPushSideAccel = Math.min(26, (excessCentrifugalN / massKg) * 0.42) * outwardSign;

      // 3) Sliding front tires scrub speed slightly (realistic tire slip drag)
      understeerScrubDragN = Math.min(9500, excessCentrifugalN * 0.18);
      s.isUndersteering = excessCentrifugalN > maxLateralGripN * 0.08;
    }

    const actualCentrifugalN = massKg * speedMag * Math.abs(effectiveSteerOmega);
    s.latG = Math.round(((actualCentrifugalN / (massKg * gravity)) * Math.sign(effectiveSteerOmega || 1)) * 10) / 10;
    if (Math.abs(effectiveSteerOmega) < 0.02) s.latG = 0;

    s.yaw += (effectiveSteerOmega + s.omega) * dt;
    // Allow collision-induced spin to play out visibly before tire grip recovers it
    const omegaDamp = this.impactSlideTimer > 0.25 ? 2.1 : 5.4;
    s.omega *= Math.exp(-omegaDamp * dt);
    if (Math.abs(s.omega) < 0.01) s.omega = 0;

    // 2. Transform existing world velocity into updated car frame via R(yaw)^T * v
    this.poseMatrix = createPoseMatrix(s.x, s.z, s.yaw);
    const localVel = worldToLocalVelocity(this.poseMatrix, s.vx, s.vz);
    let vFwd = localVel.forward;
    let vSide = localVel.side + centrifugalPushSideAccel * dt;

    // 3. Real Formula 1 Longitudinal Force Physics (F = m * a)
    const absV = Math.abs(vFwd);
    const qDyn = 0.5 * airDensity * absV * absV;
    const downforceN = qDyn * downforceAreaClA;
    const dragForceN = qDyn * dragAreaCdA + understeerScrubDragN;
    const normalLoadN = massKg * gravity + downforceN;
    const rollingForceN = rollingResistanceCrr * normalLoadN;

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

    // 5. Compute Net Longitudinal Force (N) -> Acceleration a = F_net / m (m/s^2)
    // Smooth NFS-style progressive hydraulic brake pressure ramp (no sudden brick-wall stop!)
    if (input.brake > 0.05 && vFwd > 0.6 && !this.finished) {
      this.brakePressure = Math.min(1, this.brakePressure + brakePedalRampUp * dt);
    } else {
      this.brakePressure = Math.max(0, this.brakePressure - brakePedalRampDown * dt);
    }

    let netForceN = 0;
    s.isBraking = false;

    if (!this.finished) {
      if (input.brake > 0.05 && vFwd > 0.6) {
        // Progressive NFS-style braking: gentle feather on short tap, firm ~2.2G on sustained hold
        s.isBraking = true;
        const maxTireBrakeN = brakeFrictionMu * normalLoadN;
        const effectivePedal = 0.25 + 0.75 * this.brakePressure;
        const brakeForceN = Math.min(maxBrakeForceN, maxTireBrakeN) * input.brake * effectivePedal;
        netForceN -= brakeForceN;

        // MGU-K Regenerative Braking Harvest charges the 4.0 MJ ERS battery!
        if (vFwd > 5 && this.ersEnergyMj < ersMaxEnergyMj) {
          const speedFactor = Math.min(1, vFwd / 45);
          const harvestMj = ersMaxBrakeHarvestMjPerSec * effectivePedal * speedFactor * dt;
          this.ersEnergyMj = Math.min(ersMaxEnergyMj, this.ersEnergyMj + harvestMj);
          s.isHarvesting = true;
        }
      } else if (input.reverse > 0.05 && vFwd <= 0.6) {
        // Reverse gear (S / ArrowDown only — Space never reverses!)
        const revForceN = 5200 * input.reverse;
        netForceN -= revForceN;
      } else if (input.throttle > 0.05) {
        if (vFwd < -0.5) {
          // Braking out of reverse
          s.isBraking = true;
          netForceN += 14000 * input.throttle;
        } else {
          // Real F1 power-curve tractive force: F = min(mu * N, P / max(v, v_min))
          const totalPowerW = icePowerW + (wantsErs ? ersDeployPowerW : 0);
          const powerLimitedForceN = totalPowerW / Math.max(absV, 11.5);
          const tractionLimitedForceN = tireTractionMu * normalLoadN;
          const driveForceN = Math.min(powerLimitedForceN, tractionLimitedForceN) * input.throttle;
          netForceN += driveForceN;

          // Subtle MGU-H exhaust thermal recovery when on throttle without deploying ERS
          if (!wantsErs && vFwd > 25 && this.ersEnergyMj < ersMaxEnergyMj) {
            this.ersEnergyMj = Math.min(
              ersMaxEnergyMj,
              this.ersEnergyMj + ersThermalHarvestMjPerSec * dt
            );
          }
        }
      }
    } else {
      // Smooth engine braking after crossing finish line
      netForceN -= Math.sign(vFwd) * 4200;
    }

    // Apply aerodynamic drag + rolling resistance opposite to motion
    if (absV > 0.05) {
      const resistSign = Math.sign(vFwd);
      netForceN -= resistSign * (dragForceN + rollingForceN);
    }

    const prevVFwd = vFwd;
    const accelMs2 = netForceN / massKg;
    vFwd += accelMs2 * dt;

    // Prevent brake from crossing zero into reverse
    if (s.isBraking && prevVFwd > 0 && vFwd < 0) {
      vFwd = 0;
    }
    if (Math.abs(vFwd) < 0.08 && input.throttle === 0 && input.reverse === 0) {
      vFwd = 0;
    }

    vFwd = Math.max(maxReverseSpeedMs, Math.min(maxForwardSpeedMs, vFwd));
    s.longG = Math.round(((vFwd - prevVFwd) / (dt * gravity)) * 10) / 10;
    s.nitroAmount = (this.ersEnergyMj / ersMaxEnergyMj) * 100;

    // 6. High-Downforce F1 Lateral Grip (drops during car-hit knockback so real players also slide!)
    const downforceGripBonus = (downforceN / (massKg * gravity)) * 2.2;
    const lateralGrip =
      this.impactSlideTimer > 0.25
        ? 2.1
        : this.impactSlideTimer > 0
          ? 5.2
          : s.isUndersteering
            ? 4.6
            : 11.5 + downforceGripBonus;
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

    // 9. Matrix 4-Corner Rigid-Body Track Barrier Collision Solver
    const barrier = solveTrackBarrierCollision(myBody, track, this.lastSampleIndex);
    this.lastSampleIndex = barrier.trackInfo.sampleIndex;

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
          events.impactZ = barrier.contactZ;
          events.impactNormalX = barrier.nx;
          events.impactNormalZ = barrier.nz;
        }
      }
    }

    const fwd = extractForwardAxis(this.poseMatrix);
    const finalPos = extractPosition(this.poseMatrix);
    s.x = finalPos.x;
    s.z = finalPos.z;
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
