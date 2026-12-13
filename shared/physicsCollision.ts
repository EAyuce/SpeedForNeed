import {
  createCarInvInertia,
  createPoseMatrix,
  crossY,
  extractForwardAxis,
  extractPosition,
  extractSideAxis,
  pointVelocityXZ,
  transformPointMat3,
  type InvInertiaMat3,
  type Mat3,
  type Vec2XZ,
  type VelocityVec3,
} from './mathMatrix';
import { findClosestPointOnTrack, type ClosestTrackInfo, type TrackData } from './track';

export const CAR_SCALE = 1.25;
export const CAR_HALF_W = 1.08 * CAR_SCALE;
export const CAR_HALF_L = 2.32 * CAR_SCALE;
export const CAR_WHEEL_RADIUS = 0.38 * CAR_SCALE;
export const CAR_MASS = 1250; // kg
export const CAR_INV_INERTIA: InvInertiaMat3 = createCarInvInertia(
  CAR_MASS,
  CAR_HALF_W,
  CAR_HALF_L
);

const CAR_BOUNDING_RADIUS = Math.hypot(CAR_HALF_W, CAR_HALF_L);

export interface RigidCarBody {
  pose: Mat3;
  vel: VelocityVec3;
  halfW: number;
  halfL: number;
  invInertia: InvInertiaMat3;
}

export interface SATContact {
  nx: number; // Unit normal pointing from A toward B
  nz: number;
  penetration: number;
  contactX: number;
  contactZ: number;
}

export interface CarCollisionDelta {
  dvx: number;
  dvz: number;
  dOmega: number;
  pushX: number;
  pushZ: number;
}

export interface CarCarResolution {
  contact: SATContact;
  deltaA: CarCollisionDelta;
  deltaB: CarCollisionDelta;
  impactSpeed: number;
  impulseMagnitude: number;
}

export interface BarrierResolution {
  hit: boolean;
  scraping: boolean; // True when car is pressed/rubbing along the barrier face
  wallSide: number;  // +1 right barrier, -1 left barrier, 0 none
  penetration: number;
  contactX: number;
  contactZ: number;
  nx: number; // Inward track normal (pushing car back onto track)
  nz: number;
  tx: number; // Track forward unit tangent along barrier
  tz: number;
  dvx: number;
  dvz: number;
  dOmega: number;
  pushX: number;
  pushZ: number;
  impactSpeed: number;
  trackInfo: ClosestTrackInfo;
}

/**
 * Computes the 4 world-space OBB corners by transforming local vertices through M (3x3).
 */
export function getWorldOBBCorners(pose: Mat3, halfW = CAR_HALF_W, halfL = CAR_HALF_L): Vec2XZ[] {
  return [
    transformPointMat3(pose, +halfW, +halfL), // Front-Left
    transformPointMat3(pose, -halfW, +halfL), // Front-Right
    transformPointMat3(pose, -halfW, -halfL), // Rear-Right
    transformPointMat3(pose, +halfW, -halfL), // Rear-Left
  ];
}

function projectCorners(corners: Vec2XZ[], ax: number, az: number): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < corners.length; i++) {
    const p = corners[i].x * ax + corners[i].z * az;
    if (p < min) min = p;
    if (p > max) max = p;
  }
  return { min, max };
}

/**
 * Matrix-based Broad-Phase (Bounding Circle) + Narrow-Phase (2D SAT over transformed corners).
 * Returns exact MTV normal and deepest contact vertex for rigid-body torque calculation.
 */
export function detectOBBCollisionMat3(a: RigidCarBody, b: RigidCarBody): SATContact | null {
  const posA = extractPosition(a.pose);
  const posB = extractPosition(b.pose);
  const dx = posB.x - posA.x;
  const dz = posB.z - posA.z;

  // 1. Broad Phase: Bounding Circle test
  const maxDist = CAR_BOUNDING_RADIUS * 2;
  if (dx * dx + dz * dz > maxDist * maxDist) {
    return null;
  }

  // 2. Transform local OBB corners using 3x3 model matrices
  const cornersA = getWorldOBBCorners(a.pose, a.halfW, a.halfL);
  const cornersB = getWorldOBBCorners(b.pose, b.halfW, b.halfL);

  // 3. Extract the 4 orthonormal separating axes directly from the matrix columns
  const aF = extractForwardAxis(a.pose);
  const aS = extractSideAxis(a.pose);
  const bF = extractForwardAxis(b.pose);
  const bS = extractSideAxis(b.pose);

  const axes: Vec2XZ[] = [aF, aS, bF, bS];

  let minOverlap = Infinity;
  let bestNx = 0;
  let bestNz = 0;

  for (let i = 0; i < axes.length; i++) {
    const ax = axes[i].x;
    const az = axes[i].z;
    const projA = projectCorners(cornersA, ax, az);
    const projB = projectCorners(cornersB, ax, az);
    const overlap = Math.min(projA.max, projB.max) - Math.max(projA.min, projB.min);
    if (overlap <= 0) {
      return null; // Separating axis found
    }
    if (overlap < minOverlap) {
      minOverlap = overlap;
      bestNx = ax;
      bestNz = az;
    }
  }

  // Orient normal consistently from A -> B
  if (dx * bestNx + dz * bestNz < 0) {
    bestNx = -bestNx;
    bestNz = -bestNz;
  }

  // 4. Compute exact 2D contact manifold midpoint by intersecting both boxes along
  //    the collision tangent so off-center impacts produce realistic torque on BOTH cars!
  const tx = -bestNz;
  const tz = bestNx;
  const tanA = projectCorners(cornersA, tx, tz);
  const tanB = projectCorners(cornersB, tx, tz);
  const tanMid = 0.5 * (Math.max(tanA.min, tanB.min) + Math.min(tanA.max, tanB.max));

  const normA = projectCorners(cornersA, bestNx, bestNz);
  const normB = projectCorners(cornersB, bestNx, bestNz);
  const normMid = 0.5 * (Math.max(normA.min, normB.min) + Math.min(normA.max, normB.max));

  const contactX = normMid * bestNx + tanMid * tx;
  const contactZ = normMid * bestNz + tanMid * tz;

  return {
    nx: bestNx,
    nz: bestNz,
    penetration: minOverlap,
    contactX,
    contactZ,
  };
}

/**
 * Full 2D Rigid-Body Car-to-Car Collision Impulse Solver (Linear + Angular Momentum + Coulomb Friction).
 *
 * Uses vector-matrix inverse inertia M^-1 = diag(1/m, 1/m, 1/I):
 *   deltaV_A = -M_A^-1 * [Jx, Jz, (rA x J)_y]^T
 *   deltaV_B = +M_B^-1 * [Jx, Jz, (rB x J)_y]^T
 */
export function solveCarCarCollision(
  a: RigidCarBody,
  b: RigidCarBody
): CarCarResolution | null {
  const contact = detectOBBCollisionMat3(a, b);
  if (!contact) return null;

  const posA = extractPosition(a.pose);
  const posB = extractPosition(b.pose);

  // Lever arms from each car's center of mass to contact point
  const rAx = contact.contactX - posA.x;
  const rAz = contact.contactZ - posA.z;
  const rBx = contact.contactX - posB.x;
  const rBz = contact.contactZ - posB.z;

  // Point velocities including angular velocity: v_p = v + omega x r
  const vpA = pointVelocityXZ(a.vel, rAx, rAz);
  const vpB = pointVelocityXZ(b.vel, rBx, rBz);

  // Relative velocity of B with respect to A
  const rvX = vpB.x - vpA.x;
  const rvZ = vpB.z - vpA.z;
  const velAlongNormal = rvX * contact.nx + rvZ * contact.nz;

  // Positional separation (Baumgarte-style depenetration) proportional to inverse mass
  const invMassSum = a.invInertia.invMass + b.invInertia.invMass;
  const sepSlop = 0.01;
  const sepDepth = Math.max(0, contact.penetration - sepSlop) * 1.05;
  const pushRatioA = a.invInertia.invMass / invMassSum;
  const pushRatioB = b.invInertia.invMass / invMassSum;

  const deltaA: CarCollisionDelta = {
    dvx: 0,
    dvz: 0,
    dOmega: 0,
    pushX: -contact.nx * sepDepth * pushRatioA,
    pushZ: -contact.nz * sepDepth * pushRatioA,
  };
  const deltaB: CarCollisionDelta = {
    dvx: 0,
    dvz: 0,
    dOmega: 0,
    pushX: +contact.nx * sepDepth * pushRatioB,
    pushZ: +contact.nz * sepDepth * pushRatioB,
  };

  if (velAlongNormal >= 0) {
    // Already separating — only resolve overlap cleanly
    return {
      contact,
      deltaA,
      deltaB,
      impactSpeed: 0,
      impulseMagnitude: 0,
    };
  }

  // Effective mass denominator including rotational inertia terms
  const rACrossN = crossY(rAx, rAz, contact.nx, contact.nz);
  const rBCrossN = crossY(rBx, rBz, contact.nx, contact.nz);
  const denomN =
    invMassSum +
    rACrossN * rACrossN * a.invInertia.invInertia +
    rBCrossN * rBCrossN * b.invInertia.invInertia;

  // Elastic restitution (firm, controlled racing bump without trampoline flinging)
  const restitution = 0.38;
  const jn = (-(1 + restitution) * velAlongNormal) / denomN;

  // Tangential Coulomb friction impulse
  const tx = -contact.nz;
  const tz = contact.nx;
  const velAlongTangent = rvX * tx + rvZ * tz;
  const rACrossT = crossY(rAx, rAz, tx, tz);
  const rBCrossT = crossY(rBx, rBz, tx, tz);
  const denomT =
    invMassSum +
    rACrossT * rACrossT * a.invInertia.invInertia +
    rBCrossT * rBCrossT * b.invInertia.invInertia;

  const mu = 0.2;
  const jtRaw = -velAlongTangent / denomT;
  const jt = Math.max(-mu * Math.abs(jn), Math.min(mu * Math.abs(jn), jtRaw));

  // Total 2D impulse vector J = jn * n + jt * t
  const jx = jn * contact.nx + jt * tx;
  const jz = jn * contact.nz + jt * tz;

  // Torque scalars tau_y = (r x J)_y
  const tauA = crossY(rAx, rAz, jx, jz);
  const tauB = crossY(rBx, rBz, jx, jz);

  // Matrix-vector velocity updates: dV = +/- M^-1 * [Jx, Jz, tau_y]^T
  const spinDamp = 0.35;
  deltaA.dvx = -a.invInertia.invMass * jx;
  deltaA.dvz = -a.invInertia.invMass * jz;
  deltaA.dOmega = Math.max(-2.6, Math.min(2.6, -a.invInertia.invInertia * tauA * spinDamp));

  deltaB.dvx = +b.invInertia.invMass * jx;
  deltaB.dvz = +b.invInertia.invMass * jz;
  deltaB.dOmega = Math.max(-2.6, Math.min(2.6, +b.invInertia.invInertia * tauB * spinDamp));

  return {
    contact,
    deltaA,
    deltaB,
    impactSpeed: Math.abs(velAlongNormal),
    impulseMagnitude: Math.hypot(jx, jz),
  };
}

/**
 * Matrix-based 4-Corner Rigid-Body Track Barrier Collision Solver:
 * - Transforms all 4 OBB corners using the car's 3x3 pose matrix.
 * - Detects exact bumper/corner contact against the guardrail.
 * - Applies elastic wall rebound (restitution) + torque deflection along track + low Coulomb friction
 *   so grazing a guardrail bounces realistically WITHOUT slamming the car to a sudden stop!
 */
export function solveTrackBarrierCollision(
  body: RigidCarBody,
  track: TrackData,
  hintIndex?: number
): BarrierResolution {
  const pos = extractPosition(body.pose);
  const centerInfo = findClosestPointOnTrack(track, pos.x, pos.z, hintIndex);
  const corners = getWorldOBBCorners(body.pose, body.halfW, body.halfL);

  // Per-sample barrier inner face limits (matches variable asphalt width + 1.25m kerb + real-world runoff!)
  let maxPenetration = 0;
  let hitSide = 0; // +1 for right barrier, -1 for left barrier
  let scraping = false;
  let scrapeSide = 0;
  let scrapeX = pos.x;
  let scrapeZ = pos.z;
  let maxScrapeExcess = -Infinity;

  // Measure exact lateral offset of every transformed OBB corner against the curved spline
  const cornerPenetrations: Array<{
    corner: Vec2XZ;
    pen: number;
    side: number;
    nx: number;
    nz: number;
    tx: number;
    tz: number;
  }> = [];

  for (const c of corners) {
    const cInfo = findClosestPointOnTrack(track, c.x, c.z, centerInfo.sampleIndex);
    const side = Math.sign(cInfo.lateralOffset) || 1;
    const wallLimit = side < 0 ? cInfo.wallLimitLeft : cInfo.wallLimitRight;
    const scrapeZoneLimit = wallLimit - 0.16;
    const absLat = Math.abs(cInfo.lateralOffset);
    if (absLat > scrapeZoneLimit && absLat - scrapeZoneLimit > maxScrapeExcess) {
      maxScrapeExcess = absLat - scrapeZoneLimit;
      scraping = true;
      scrapeSide = side;
      scrapeX = c.x;
      scrapeZ = c.z;
    }
    if (absLat > wallLimit) {
      const pen = absLat - wallLimit;
      cornerPenetrations.push({
        corner: c,
        pen,
        side,
        nx: cInfo.nx,
        nz: cInfo.nz,
        tx: cInfo.tx,
        tz: cInfo.tz,
      });
      if (pen > maxPenetration) {
        maxPenetration = pen;
        hitSide = side;
      }
    }
  }

  if (cornerPenetrations.length === 0) {
    return {
      hit: false,
      scraping,
      wallSide: scrapeSide,
      penetration: 0,
      contactX: scraping ? scrapeX : pos.x,
      contactZ: scraping ? scrapeZ : pos.z,
      nx: scraping ? -centerInfo.nx * scrapeSide : 0,
      nz: scraping ? -centerInfo.nz * scrapeSide : 0,
      tx: centerInfo.tx,
      tz: centerInfo.tz,
      dvx: 0,
      dvz: 0,
      dOmega: 0,
      pushX: 0,
      pushZ: 0,
      impactSpeed: 0,
      trackInfo: centerInfo,
    };
  }

  // Average the deepest contacting corner(s) and their exact local barrier normal
  let contactX = 0;
  let contactZ = 0;
  let avgNx = 0;
  let avgNz = 0;
  let avgTx = 0;
  let avgTz = 0;
  let count = 0;
  for (const cp of cornerPenetrations) {
    if (cp.side === hitSide && cp.pen >= maxPenetration - 0.15) {
      contactX += cp.corner.x;
      contactZ += cp.corner.z;
      avgNx += -cp.nx * hitSide;
      avgNz += -cp.nz * hitSide;
      avgTx += cp.tx;
      avgTz += cp.tz;
      count++;
    }
  }
  const invCount = 1 / Math.max(1, count);
  contactX *= invCount;
  contactZ *= invCount;

  const nLen = Math.hypot(avgNx, avgNz) || 1;
  const nx = avgNx / nLen;
  const nz = avgNz / nLen;
  const tLen = Math.hypot(avgTx, avgTz) || 1;
  const tx = avgTx / tLen;
  const tz = avgTz / tLen;

  // Exact depenetration back to barrier surface (no extra teleport jump)
  const pushX = nx * maxPenetration;
  const pushZ = nz * maxPenetration;

  // Lever arm r = p_contact - p_center
  const rx = contactX - pos.x;
  const rz = contactZ - pos.z;

  // Velocity of the hitting bumper corner: v_p = v + omega x r
  const vp = pointVelocityXZ(body.vel, rx, rz);
  // Velocity along inward normal (negative means moving INTO the barrier)
  const vDotN = vp.x * nx + vp.z * nz;

  let dvx = 0;
  let dvz = 0;
  let dOmega = 0;
  let impactSpeed = 0;

  if (vDotN < 0) {
    impactSpeed = Math.abs(vDotN);

    const rCrossN = crossY(rx, rz, nx, nz);
    const denomN =
      body.invInertia.invMass + rCrossN * rCrossN * body.invInertia.invInertia;

    // Subtle crisp guardrail rebound without flinging across the road
    const restitution = impactSpeed > 4.5 ? 0.16 : 0.06;
    const jn = (-(1 + restitution) * vDotN) / denomN;

    // Gentle guardrail sliding friction on impact (preserves momentum on glancing hits;
    // continuous wall-ride speed cap is handled smoothly in car physics)
    const vDotT = vp.x * tx + vp.z * tz;
    const muWall = 0.06;
    const jtRaw = -vDotT / body.invInertia.invMass;
    const jt = Math.max(-muWall * Math.abs(jn), Math.min(muWall * Math.abs(jn), jtRaw));

    const jx = jn * nx + jt * tx;
    const jz = jn * nz + jt * tz;
    const tauY = crossY(rx, rz, jx, jz);

    // Matrix-vector impulse update: dV = M^-1 * [Jx, Jz, tauY]^T
    dvx = body.invInertia.invMass * jx;
    dvz = body.invInertia.invMass * jz;
    // Controlled rotational deflection aligning nose gently along the guardrail
    dOmega = Math.max(-1.1, Math.min(1.1, body.invInertia.invInertia * tauY * 0.18));
  }

  return {
    hit: true,
    scraping: true,
    wallSide: hitSide,
    penetration: maxPenetration,
    contactX,
    contactZ,
    nx,
    nz,
    tx,
    tz,
    dvx,
    dvz,
    dOmega,
    pushX,
    pushZ,
    impactSpeed,
    trackInfo: centerInfo,
  };
}

/**
 * Convenience builder to construct a RigidCarBody from kinematic scalars.
 */
export function buildRigidCarBody(
  x: number,
  z: number,
  yaw: number,
  vx: number,
  vz: number,
  omega: number
): RigidCarBody {
  return {
    pose: createPoseMatrix(x, z, yaw),
    vel: { vx, vz, omega },
    halfW: CAR_HALF_W,
    halfL: CAR_HALF_L,
    invInertia: CAR_INV_INERTIA,
  };
}
