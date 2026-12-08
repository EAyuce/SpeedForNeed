/**
 * 2D Homogeneous Matrix (3x3) & Vector-Matrix Rigid Body Math (XZ Ground Plane)
 *
 * Coordinate convention matching Three.js right-handed Y-up space:
 *   - Local +Z = Car Forward  -> World (sin(yaw), cos(yaw))
 *   - Local +X = Car Left     -> World (cos(yaw), -sin(yaw))
 *   - Positive yaw (omega > 0) rotates +Z toward +X (counter-clockwise from +Y)
 *
 * 3x3 Homogeneous Model Matrix (row-major 9-element tuple):
 *   [  cos(yaw)   sin(yaw)   tx ]   [ xL ]   [ cos*xL + sin*zL + tx ]
 *   [ -sin(yaw)   cos(yaw)   tz ] * [ zL ] = [ -sin*xL + cos*zL + tz ]
 *   [     0           0       1 ]   [  1 ]   [           1          ]
 */

export type Mat3 = [
  number, number, number,
  number, number, number,
  number, number, number
];

export interface Vec2XZ {
  x: number;
  z: number;
}

/** 3x1 Rigid Body Velocity State Vector: [vx, vz, omega]^T */
export interface VelocityVec3 {
  vx: number;
  vz: number;
  omega: number; // Angular velocity around +Y axis (rad/s)
}

/** 3x1 Generalized Impulse Vector: [Jx, Jz, tauY]^T */
export interface ImpulseVec3 {
  jx: number;
  jz: number;
  tauY: number;
}

/** Diagonal 3x3 Inverse Mass-Inertia Matrix: diag(1/m, 1/m, 1/I) */
export interface InvInertiaMat3 {
  invMass: number;
  invInertia: number;
}

/**
 * Builds the 3x3 homogeneous transformation matrix M = T(x, z) * R(yaw).
 */
export function createPoseMatrix(x: number, z: number, yaw: number): Mat3 {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [
    c, s, x,
    -s, c, z,
    0, 0, 1,
  ];
}

/**
 * Extracts world translation vector (x, z) from column 3 of the 3x3 matrix.
 */
export function extractPosition(m: Mat3): Vec2XZ {
  return { x: m[2], z: m[5] };
}

/**
 * Extracts unit local +X (side) axis from column 1 of the 3x3 matrix.
 */
export function extractSideAxis(m: Mat3): Vec2XZ {
  return { x: m[0], z: m[3] };
}

/**
 * Extracts unit local +Z (forward) axis from column 2 of the 3x3 matrix.
 */
export function extractForwardAxis(m: Mat3): Vec2XZ {
  return { x: m[1], z: m[4] };
}

/**
 * Extracts yaw angle from the rotation sub-matrix.
 */
export function extractYaw(m: Mat3): number {
  return Math.atan2(m[1], m[4]);
}

/**
 * Multiplies two 3x3 matrices: C = A * B.
 */
export function multiplyMat3(a: Mat3, b: Mat3): Mat3 {
  return [
    a[0] * b[0] + a[1] * b[3] + a[2] * b[6],
    a[0] * b[1] + a[1] * b[4] + a[2] * b[7],
    a[0] * b[2] + a[1] * b[5] + a[2] * b[8],

    a[3] * b[0] + a[4] * b[3] + a[5] * b[6],
    a[3] * b[1] + a[4] * b[4] + a[5] * b[7],
    a[3] * b[2] + a[4] * b[5] + a[5] * b[8],

    a[6] * b[0] + a[7] * b[3] + a[8] * b[6],
    a[6] * b[1] + a[7] * b[4] + a[8] * b[7],
    a[6] * b[2] + a[7] * b[5] + a[8] * b[8],
  ];
}

/**
 * Transforms a local 2D point (xL, zL, 1)^T to world XZ coordinates via M * p.
 */
export function transformPointMat3(m: Mat3, xL: number, zL: number): Vec2XZ {
  return {
    x: m[0] * xL + m[1] * zL + m[2],
    z: m[3] * xL + m[4] * zL + m[5],
  };
}

/**
 * Transforms a world velocity vector (vx, vz) into local car basis using R^T * v.
 * Returns { side (local +X), forward (local +Z) }.
 */
export function worldToLocalVelocity(m: Mat3, vx: number, vz: number): { side: number; forward: number } {
  return {
    side: m[0] * vx + m[3] * vz,
    forward: m[1] * vx + m[4] * vz,
  };
}

/**
 * Transforms a local velocity vector (side, forward) back to world space using R * v_local.
 */
export function localToWorldVelocity(m: Mat3, side: number, forward: number): Vec2XZ {
  return {
    x: m[0] * side + m[1] * forward,
    z: m[3] * side + m[4] * forward,
  };
}

/**
 * Computes rigid-body point velocity at lever arm r = p_contact - p_center:
 *   v_p = v + omega x r  (in Y-up XZ plane: omega x r = (+omega * r.z, -omega * r.x))
 */
export function pointVelocityXZ(vel: VelocityVec3, rx: number, rz: number): Vec2XZ {
  return {
    x: vel.vx + vel.omega * rz,
    z: vel.vz - vel.omega * rx,
  };
}

/**
 * Computes Y-axis scalar torque from lever arm r and 2D force/impulse F in XZ plane:
 *   (r x F)_y = r.z * F.x - r.x * F.z
 */
export function crossY(rx: number, rz: number, fx: number, fz: number): number {
  return rz * fx - rx * fz;
}

/**
 * Computes rotational moment of inertia for a rectangular car body:
 *   I = (1/12) * m * (W^2 + L^2)
 */
export function createCarInvInertia(mass: number, halfW: number, halfL: number): InvInertiaMat3 {
  const width = halfW * 2;
  const length = halfL * 2;
  const inertia = (mass * (width * width + length * length)) / 12;
  return {
    invMass: 1 / mass,
    invInertia: 1 / inertia,
  };
}

/**
 * Matrix-vector impulse update: V_next = V + M^-1 * J
 */
export function applyImpulseMatrix(
  vel: VelocityVec3,
  invM: InvInertiaMat3,
  impulse: ImpulseVec3
): void {
  vel.vx += invM.invMass * impulse.jx;
  vel.vz += invM.invMass * impulse.jz;
  vel.omega += invM.invInertia * impulse.tauY;
}
