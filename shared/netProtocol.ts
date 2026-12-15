import {
  CAR_FLAG_BRAKING,
  CAR_FLAG_FINISHED,
  CAR_FLAG_HARVESTING,
  CAR_FLAG_NITRO,
  CAR_FLAG_OFFTRACK,
  CAR_FLAG_SCRAPING,
  type RacePhase,
} from './types';

export const BIN_CLIENT_STATE = 0x01;
export const BIN_PLAYER_RELAY = 0x02;
export const BIN_WORLD_SNAPSHOT = 0x03;

export const CLIENT_STATE_BYTES = 72;
export const PLAYER_RELAY_BYTES = 64;
export const SNAPSHOT_HEADER_BYTES = 16;
export const SNAPSHOT_RECORD_BYTES = 72;

const PHASE_TO_CODE: Record<RacePhase, number> = {
  lobby: 0,
  countdown: 1,
  racing: 2,
  finished: 3,
};

const CODE_TO_PHASE: RacePhase[] = ['lobby', 'countdown', 'racing', 'finished'];

export function phaseToCode(phase: RacePhase): number {
  return PHASE_TO_CODE[phase] ?? 0;
}

export function codeToPhase(code: number): RacePhase {
  return CODE_TO_PHASE[code] ?? 'lobby';
}

export function packCarFlags(s: {
  isBraking: boolean;
  isHarvesting: boolean;
  isNitro: boolean;
  isOffTrack: boolean;
  isScrapingWall: boolean;
  finished: boolean;
}): number {
  let flags = 0;
  if (s.isBraking) flags |= CAR_FLAG_BRAKING;
  if (s.isHarvesting) flags |= CAR_FLAG_HARVESTING;
  if (s.isNitro) flags |= CAR_FLAG_NITRO;
  if (s.isOffTrack) flags |= CAR_FLAG_OFFTRACK;
  if (s.isScrapingWall) flags |= CAR_FLAG_SCRAPING;
  if (s.finished) flags |= CAR_FLAG_FINISHED;
  return flags;
}

export interface BinaryClientStateInput {
  seq: number;
  sampleTimeMs: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
  omega: number;
  speed: number;
  steerAngle: number;
  slope: number;
  bank: number;
  nitroAmount: number;
  flags: number;
  lap: number;
  checkpoint: number;
  totalProgress: number;
  finishTimeMs: number; // -1 if null
}

export interface BinaryPlayerRecord {
  netId: number;
  seq: number;
  sampleTimeMs: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
  omega: number;
  speed: number;
  steerAngle: number;
  slope: number;
  bank: number;
  nitroAmount: number;
  flags: number;
  lap: number;
  rank: number;
  finishTimeMs: number; // -1 if null
}

export function encodeClientStateBinary(
  view: DataView,
  s: BinaryClientStateInput
): void {
  view.setUint8(0, BIN_CLIENT_STATE);
  view.setUint8(1, s.flags & 0xff);
  view.setUint8(2, s.lap & 0xff);
  view.setUint8(3, s.checkpoint & 0xff);
  view.setUint32(4, s.seq >>> 0, true);
  view.setFloat64(8, s.sampleTimeMs, true);
  view.setFloat32(16, s.x, true);
  view.setFloat32(20, s.y, true);
  view.setFloat32(24, s.z, true);
  view.setFloat32(28, s.yaw, true);
  view.setFloat32(32, s.vx, true);
  view.setFloat32(36, s.vz, true);
  view.setFloat32(40, s.omega, true);
  view.setFloat32(44, s.speed, true);
  view.setFloat32(48, s.steerAngle, true);
  view.setFloat32(52, s.slope, true);
  view.setFloat32(56, s.bank, true);
  view.setFloat32(60, s.totalProgress, true);
  view.setInt32(64, s.finishTimeMs | 0, true);
  view.setUint8(68, Math.max(0, Math.min(100, Math.round(s.nitroAmount))));
  view.setUint8(69, 0);
  view.setUint16(70, 0, true);
}

export function decodeClientStateBinary(
  view: DataView,
  out: BinaryClientStateInput
): boolean {
  if (view.byteLength < CLIENT_STATE_BYTES || view.getUint8(0) !== BIN_CLIENT_STATE) {
    return false;
  }
  out.flags = view.getUint8(1);
  out.lap = view.getUint8(2);
  out.checkpoint = view.getUint8(3);
  out.seq = view.getUint32(4, true);
  out.sampleTimeMs = view.getFloat64(8, true);
  out.x = view.getFloat32(16, true);
  out.y = view.getFloat32(20, true);
  out.z = view.getFloat32(24, true);
  out.yaw = view.getFloat32(28, true);
  out.vx = view.getFloat32(32, true);
  out.vz = view.getFloat32(36, true);
  out.omega = view.getFloat32(40, true);
  out.speed = view.getFloat32(44, true);
  out.steerAngle = view.getFloat32(48, true);
  out.slope = view.getFloat32(52, true);
  out.bank = view.getFloat32(56, true);
  out.totalProgress = view.getFloat32(60, true);
  out.finishTimeMs = view.getInt32(64, true);
  out.nitroAmount = view.getUint8(68);
  return true;
}

export function encodePlayerRelayBinary(
  view: DataView,
  rec: BinaryPlayerRecord
): void {
  view.setUint8(0, BIN_PLAYER_RELAY);
  view.setUint8(1, rec.flags & 0xff);
  view.setUint16(2, rec.netId & 0xffff, true);
  view.setUint32(4, rec.seq >>> 0, true);
  view.setFloat64(8, rec.sampleTimeMs, true);
  view.setFloat32(16, rec.x, true);
  view.setFloat32(20, rec.y, true);
  view.setFloat32(24, rec.z, true);
  view.setFloat32(28, rec.yaw, true);
  view.setFloat32(32, rec.vx, true);
  view.setFloat32(36, rec.vz, true);
  view.setFloat32(40, rec.omega, true);
  view.setFloat32(44, rec.speed, true);
  view.setFloat32(48, rec.steerAngle, true);
  view.setFloat32(52, rec.slope, true);
  view.setFloat32(56, rec.bank, true);
  view.setUint8(60, Math.max(0, Math.min(100, Math.round(rec.nitroAmount))));
  view.setUint8(61, rec.lap & 0xff);
  view.setUint8(62, rec.rank & 0xff);
  view.setUint8(63, 0);
}

export function decodePlayerRelayBinary(
  view: DataView,
  out: BinaryPlayerRecord
): boolean {
  if (view.byteLength < PLAYER_RELAY_BYTES || view.getUint8(0) !== BIN_PLAYER_RELAY) {
    return false;
  }
  out.flags = view.getUint8(1);
  out.netId = view.getUint16(2, true);
  out.seq = view.getUint32(4, true);
  out.sampleTimeMs = view.getFloat64(8, true);
  out.x = view.getFloat32(16, true);
  out.y = view.getFloat32(20, true);
  out.z = view.getFloat32(24, true);
  out.yaw = view.getFloat32(28, true);
  out.vx = view.getFloat32(32, true);
  out.vz = view.getFloat32(36, true);
  out.omega = view.getFloat32(40, true);
  out.speed = view.getFloat32(44, true);
  out.steerAngle = view.getFloat32(48, true);
  out.slope = view.getFloat32(52, true);
  out.bank = view.getFloat32(56, true);
  out.nitroAmount = view.getUint8(60);
  out.lap = view.getUint8(61);
  out.rank = view.getUint8(62);
  out.finishTimeMs = -1;
  return true;
}

export function writeSnapshotHeader(
  view: DataView,
  phase: RacePhase,
  countdownValue: number,
  playerCount: number,
  elapsedMs: number,
  serverTimeMs: number
): void {
  view.setUint8(0, BIN_WORLD_SNAPSHOT);
  view.setUint8(1, phaseToCode(phase));
  view.setUint8(2, Math.max(0, Math.min(255, countdownValue)));
  view.setUint8(3, Math.max(0, Math.min(255, playerCount)));
  view.setUint32(4, Math.max(0, Math.round(elapsedMs)) >>> 0, true);
  view.setFloat64(8, serverTimeMs, true);
}

export function writeSnapshotRecord(
  view: DataView,
  index: number,
  rec: BinaryPlayerRecord
): void {
  const off = SNAPSHOT_HEADER_BYTES + index * SNAPSHOT_RECORD_BYTES;
  view.setUint16(off, rec.netId & 0xffff, true);
  view.setUint8(off + 2, rec.flags & 0xff);
  view.setUint8(off + 3, Math.max(0, Math.min(100, Math.round(rec.nitroAmount))));
  view.setUint8(off + 4, rec.lap & 0xff);
  view.setUint8(off + 5, rec.rank & 0xff);
  view.setUint16(off + 6, 0, true);
  view.setUint32(off + 8, rec.seq >>> 0, true);
  view.setInt32(off + 12, rec.finishTimeMs | 0, true);
  view.setFloat64(off + 16, rec.sampleTimeMs, true);
  view.setFloat32(off + 24, rec.x, true);
  view.setFloat32(off + 28, rec.y, true);
  view.setFloat32(off + 32, rec.z, true);
  view.setFloat32(off + 36, rec.yaw, true);
  view.setFloat32(off + 40, rec.vx, true);
  view.setFloat32(off + 44, rec.vz, true);
  view.setFloat32(off + 48, rec.omega, true);
  view.setFloat32(off + 52, rec.speed, true);
  view.setFloat32(off + 56, rec.steerAngle, true);
  view.setFloat32(off + 60, rec.slope, true);
  view.setFloat32(off + 64, rec.bank, true);
  view.setUint32(off + 68, 0, true);
}

export function readSnapshotRecord(
  view: DataView,
  index: number,
  out: BinaryPlayerRecord
): void {
  const off = SNAPSHOT_HEADER_BYTES + index * SNAPSHOT_RECORD_BYTES;
  out.netId = view.getUint16(off, true);
  out.flags = view.getUint8(off + 2);
  out.nitroAmount = view.getUint8(off + 3);
  out.lap = view.getUint8(off + 4);
  out.rank = view.getUint8(off + 5);
  out.seq = view.getUint32(off + 8, true);
  out.finishTimeMs = view.getInt32(off + 12, true);
  out.sampleTimeMs = view.getFloat64(off + 16, true);
  out.x = view.getFloat32(off + 24, true);
  out.y = view.getFloat32(off + 28, true);
  out.z = view.getFloat32(off + 32, true);
  out.yaw = view.getFloat32(off + 36, true);
  out.vx = view.getFloat32(off + 40, true);
  out.vz = view.getFloat32(off + 44, true);
  out.omega = view.getFloat32(off + 48, true);
  out.speed = view.getFloat32(off + 52, true);
  out.steerAngle = view.getFloat32(off + 56, true);
  out.slope = view.getFloat32(off + 60, true);
  out.bank = view.getFloat32(off + 64, true);
}
