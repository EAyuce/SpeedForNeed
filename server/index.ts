import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { WebSocketServer, WebSocket } from 'ws';
import {
  CAR_COLORS,
  CAR_FLAG_BRAKING,
  CAR_FLAG_FINISHED,
  CAR_FLAG_HARVESTING,
  CAR_FLAG_NITRO,
  CAR_FLAG_OFFTRACK,
  CAR_FLAG_SCRAPING,
  MAX_RACERS,
  NET_TICK_RATE_HZ,
  PROTOCOL_VERSION,
  type ClientToServerMessage,
  type PlayerState,
  type RaceConfig,
  type RacePhase,
  type ServerToClientMessage,
} from '../shared/types';
import {
  decodeClientStateBinary,
  encodePlayerRelayBinary,
  packCarFlags,
  PLAYER_RELAY_BYTES,
  SNAPSHOT_HEADER_BYTES,
  SNAPSHOT_RECORD_BYTES,
  writeSnapshotHeader,
  writeSnapshotRecord,
  type BinaryClientStateInput,
  type BinaryPlayerRecord,
} from '../shared/netProtocol';
import { getTrackData, segmentsIntersect, TRACK_DEFINITIONS } from '../shared/track';
import { THEMES } from '../shared/themes';
import { F1_SPECS } from '../shared/vehicleSpecs';
import {
  createPoseMatrix,
  extractForwardAxis,
  localToWorldVelocity,
  worldToLocalVelocity,
} from '../shared/mathMatrix';
import {
  buildRigidCarBody,
  CAR_WHEEL_RADIUS,
  solveCarCarCollision,
  solveTrackBarrierCollision,
} from '../shared/physicsCollision';

const SERVE_DIST = process.argv.includes('--prod') || process.env.SERVE_DIST === '1';
const SERVER_PORT = Number(process.env.PORT || (SERVE_DIST ? 5173 : 8080));
const PUBLIC_PORT = SERVE_DIST ? SERVER_PORT : 5173;
const DIST_DIR = path.resolve(process.cwd(), 'dist');

// 60 Hz binary simulation + instant zero-tick-wait human player relay on LAN!
const TICK_RATE_HZ = Math.max(
  20,
  Math.min(60, Number(process.env.TICK_RATE_HZ) || NET_TICK_RATE_HZ)
);
const TICK_MS = 1000 / TICK_RATE_HZ;
// Tight 16 KB backlog cap prevents lagging Wi-Fi clients from queuing stale snapshots
const MAX_SOCKET_BACKLOG_BYTES = 16 * 1024;

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

interface BotAIState {
  sampleIndex: number;
  laneOffset: number;
  baseSpeed: number;
  prevX: number;
  prevZ: number;
  impactSlideTimer: number;
}

const BOT_NAMES = ['APEX-BOT', 'TURBO-AI', 'DRIFT-X', 'NITRO-V8', 'SHADOW-GT', 'CYBER-RS', 'VOLT-99'];

function getLanUrls(): string[] {
  const virtualPattern = /virtual|vmware|vbox|wsl|hyper-v|vethernet|docker|loopback|bluetooth|tun|tap/i;
  const preferred: string[] = [];
  const secondary: string[] = [];
  const nets = os.networkInterfaces();

  for (const name of Object.keys(nets)) {
    const addrs = nets[name];
    if (!addrs) continue;
    const isVirtualName = virtualPattern.test(name);

    for (const addr of addrs) {
      if (addr.family !== 'IPv4' || addr.internal) continue;
      if (addr.address.startsWith('169.254.')) continue;
      const isVirtualIp = addr.address.startsWith('192.168.56.');
      const url = `http://${addr.address}:${PUBLIC_PORT}`;

      if (!isVirtualName && !isVirtualIp) {
        if (/wi-?fi|wlan|ethernet/i.test(name)) {
          preferred.unshift(url);
        } else {
          preferred.push(url);
        }
      } else {
        secondary.push(url);
      }
    }
  }

  const urls = preferred.length > 0 ? preferred : secondary;
  if (urls.length === 0) {
    urls.push(`http://localhost:${PUBLIC_PORT}`);
  }
  return urls;
}

let nextId = 1;
let nextNetId = 1;
let botCounter = 0;
let botSimClockMs = 0;

function allocNetId(): number {
  const id = nextNetId;
  nextNetId = nextNetId >= 65534 ? 1 : nextNetId + 1;
  return id;
}

// Reusable scratch buffers for zero-allocation binary hot path
const incomingStateScratch: BinaryClientStateInput = {
  seq: 0,
  sampleTimeMs: 0,
  x: 0,
  y: 0,
  z: 0,
  yaw: 0,
  vx: 0,
  vz: 0,
  omega: 0,
  speed: 0,
  steerAngle: 0,
  slope: 0,
  bank: 0,
  nitroAmount: 100,
  flags: 0,
  lap: 1,
  checkpoint: 0,
  totalProgress: 0,
  finishTimeMs: -1,
};

const relayRecScratch: BinaryPlayerRecord = {
  netId: 0,
  seq: 0,
  sampleTimeMs: 0,
  x: 0,
  y: 0,
  z: 0,
  yaw: 0,
  vx: 0,
  vz: 0,
  omega: 0,
  speed: 0,
  steerAngle: 0,
  slope: 0,
  bank: 0,
  nitroAmount: 100,
  flags: 0,
  lap: 1,
  rank: 1,
  finishTimeMs: -1,
};

const relayBuf = new ArrayBuffer(PLAYER_RELAY_BYTES);
const relayView = new DataView(relayBuf);
const relayBytes = new Uint8Array(relayBuf);

// Pre-sized snapshot buffer for up to 16 racers (16 + 16 * 72 = 1168 bytes)
const MAX_BIN_PLAYERS = 16;
const snapshotBuf = new ArrayBuffer(
  SNAPSHOT_HEADER_BYTES + MAX_BIN_PLAYERS * SNAPSHOT_RECORD_BYTES
);
const snapshotView = new DataView(snapshotBuf);
const snapshotBytes = new Uint8Array(snapshotBuf);

let config: RaceConfig = {
  theme: 'night',
  trackId: 'bahrain',
  totalLaps: 3,
};

let phase: RacePhase = 'lobby';
let countdownValue = 3;
let raceStartTime = 0;
let countdownTimer: NodeJS.Timeout | null = null;

const players = new Map<string, PlayerState>();
const sockets = new Map<string, WebSocket>();
const botStates = new Map<string, BotAIState>();
/** Monotonic per-player revision incremented ONLY when a car's state actually updates */
const playerSeq = new Map<string, number>();
/** Sender-side monotonic simulation clock (ms) for jitter-free client playback */
const playerSampleTimeMs = new Map<string, number>();

function bumpPlayerSeq(id: string, sampleTimeMs?: number): number {
  const next = (playerSeq.get(id) ?? 0) + 1;
  playerSeq.set(id, next);
  playerSampleTimeMs.set(id, sampleTimeMs !== undefined ? sampleTimeMs : performance.now());
  return next;
}

function broadcastBinary(
  bytes: Uint8Array,
  excludeId?: string,
  dropIfBacklogged = true
): void {
  for (const [id, ws] of sockets.entries()) {
    if (id === excludeId) continue;
    if (ws.readyState !== WebSocket.OPEN) continue;
    if (dropIfBacklogged && ws.bufferedAmount > MAX_SOCKET_BACKLOG_BYTES) continue;
    ws.send(bytes, { binary: true });
  }
}

function relayHumanStateImmediate(player: PlayerState, seq: number, sampleTimeMs: number): void {
  if (sockets.size <= 1) return;
  relayRecScratch.netId = player.netId ?? 0;
  relayRecScratch.seq = seq;
  relayRecScratch.sampleTimeMs = sampleTimeMs;
  relayRecScratch.x = player.x;
  relayRecScratch.y = player.y ?? 0;
  relayRecScratch.z = player.z;
  relayRecScratch.yaw = player.yaw;
  relayRecScratch.vx = player.vx;
  relayRecScratch.vz = player.vz;
  relayRecScratch.omega = player.omega;
  relayRecScratch.speed = player.speed;
  relayRecScratch.steerAngle = player.steerAngle;
  relayRecScratch.slope = player.slope ?? 0;
  relayRecScratch.bank = player.bank ?? 0;
  relayRecScratch.nitroAmount = player.nitroAmount;
  relayRecScratch.flags = packCarFlags(player);
  relayRecScratch.lap = player.lap;
  relayRecScratch.rank = player.rank;
  relayRecScratch.finishTimeMs = player.finishTimeMs === null ? -1 : Math.round(player.finishTimeMs);

  encodePlayerRelayBinary(relayView, relayRecScratch);
  broadcastBinary(relayBytes, player.id, true);
}

function sendTo(ws: WebSocket, msg: ServerToClientMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

function broadcast(msg: ServerToClientMessage, excludeId?: string, dropIfBacklogged = false): void {
  const raw = JSON.stringify(msg);
  for (const [id, ws] of sockets.entries()) {
    if (id === excludeId) continue;
    if (ws.readyState !== WebSocket.OPEN) continue;
    // Prevent one slow Wi-Fi client from causing memory/event-loop lag for everyone
    if (dropIfBacklogged && ws.bufferedAmount > MAX_SOCKET_BACKLOG_BYTES) continue;
    ws.send(raw);
  }
}

function getPlayersArray(): PlayerState[] {
  return Array.from(players.values());
}

function getRacersArray(): PlayerState[] {
  return getPlayersArray().filter((p) => !p.isSpectator);
}

function promoteSpectatorsIfSlotOpen(): void {
  if (phase !== 'lobby') return;
  let racerCount = getRacersArray().length;
  if (racerCount >= MAX_RACERS) return;
  for (const p of players.values()) {
    if (p.isSpectator && racerCount < MAX_RACERS) {
      p.isSpectator = false;
      p.ready = false;
      racerCount++;
    }
  }
}

function ensureHostExists(): void {
  const humanRacers = getPlayersArray().filter((p) => !p.isBot && !p.isSpectator);
  const allHumans = getPlayersArray().filter((p) => !p.isBot);
  if (allHumans.length === 0) return;
  if (!allHumans.some((p) => p.isHost)) {
    const nextHost = humanRacers[0] ?? allHumans[0];
    nextHost.isHost = true;
  }
}

function assignStartingGrid(): void {
  const track = getTrackData(config.trackId, config.theme);
  let idx = 0;
  for (const p of players.values()) {
    if (p.isSpectator) {
      p.gridIndex = -1;
      p.vx = 0;
      p.vz = 0;
      p.omega = 0;
      p.speed = 0;
      p.lap = 1;
      p.checkpoint = 0;
      p.totalProgress = 0;
      p.finished = false;
      p.finishTimeMs = null;
      p.rank = 0;
      continue;
    }
    const slot = track.startingGrid[idx % track.startingGrid.length];
    p.gridIndex = idx;
    p.x = slot.x;
    p.y = slot.y;
    p.z = slot.z;
    p.yaw = slot.yaw;
    p.slope = slot.slope;
    p.bank = slot.bank;
    p.vx = 0;
    p.vz = 0;
    p.omega = 0;
    p.speed = 0;
    p.steerAngle = 0;
    p.wheelSpin = 0;
    p.isBraking = false;
    p.isHarvesting = false;
    p.isUndersteering = false;
    p.isAquaplaning = false;
    p.isOffTrack = false;
    p.isScrapingWall = false;
    p.isDrifting = false;
    p.isNitro = false;
    p.nitroAmount = 100;
    p.longG = 0;
    p.latG = 0;
    p.lap = 1;
    p.checkpoint = 0;
    p.totalProgress = 0;
    p.finished = false;
    p.finishTimeMs = null;
    p.rank = idx + 1;

    if (p.isBot) {
      const botAI = botStates.get(p.id);
      if (botAI) {
        botAI.sampleIndex = (track.samples.length - 4 - idx * 2 + track.samples.length) % track.samples.length;
        botAI.prevX = slot.x;
        botAI.prevZ = slot.z;
        botAI.impactSlideTimer = 0;
      }
    }
    bumpPlayerSeq(p.id);
    idx++;
  }
}

function broadcastLobby(): void {
  broadcast({
    type: 'lobby_update',
    config,
    phase,
    players: getPlayersArray(),
    countdownValue,
    raceStartTime,
  });
}

function updateRankings(): void {
  const list = getRacersArray();
  list.sort((a, b) => {
    if (a.finished && b.finished) {
      return (a.finishTimeMs ?? Infinity) - (b.finishTimeMs ?? Infinity);
    }
    if (a.finished) return -1;
    if (b.finished) return 1;
    return b.totalProgress - a.totalProgress;
  });
  list.forEach((p, idx) => {
    p.rank = idx + 1;
  });
  for (const p of players.values()) {
    if (p.isSpectator) p.rank = 0;
  }
}

function startRaceSequence(): void {
  if (phase !== 'lobby') return;
  if (countdownTimer) clearInterval(countdownTimer);

  assignStartingGrid();
  phase = 'countdown';
  countdownValue = 3;
  broadcastLobby();

  countdownTimer = setInterval(() => {
    countdownValue -= 1;
    if (countdownValue <= 0) {
      if (countdownTimer) clearInterval(countdownTimer);
      countdownTimer = null;
      phase = 'racing';
      countdownValue = 0;
      raceStartTime = Date.now();
      broadcastLobby();
    } else {
      broadcastLobby();
    }
  }, 1000);
}

function returnToLobby(): void {
  if (countdownTimer) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }
  phase = 'lobby';
  countdownValue = 3;
  for (const p of players.values()) {
    if (!p.isBot) p.ready = false;
  }
  promoteSpectatorsIfSlotOpen();
  assignStartingGrid();
  broadcastLobby();
}

/**
 * Steps all AI bots using the shared 3x3 matrix rigid-body dynamics.
 * Bots keep racing until EVERY bot completes all laps (never freeze early when humans finish!).
 */
function stepBots(dt: number, elapsedMs: number): void {
  if (phase !== 'racing' && phase !== 'finished') return;
  botSimClockMs += dt * 1000;
  const theme = THEMES[config.theme] ?? THEMES.night;
  const track = getTrackData(config.trackId, config.theme);
  const samples = track.samples;
  const count = samples.length;
  const botEntries = Array.from(botStates.entries());

  for (const [id, botAI] of botEntries) {
    const p = players.get(id);
    if (!p) continue;

    if (botAI.impactSlideTimer > 0) {
      botAI.impactSlideTimer = Math.max(0, botAI.impactSlideTimer - dt);
    }

    p.omega = p.omega ?? 0;

    if (p.finished) {
      p.vx *= Math.exp(-dt * 2);
      p.vz *= Math.exp(-dt * 2);
      p.omega *= Math.exp(-dt * 4);
      p.x += p.vx * dt;
      p.z += p.vz * dt;
      p.yaw += p.omega * dt;
      p.speed = Math.hypot(p.vx, p.vz);
      p.isNitro = false;
      if (p.speed > 0.05) bumpPlayerSeq(id, botSimClockMs);
      continue;
    }

    botAI.prevX = p.x;
    botAI.prevZ = p.z;

    let pose = createPoseMatrix(p.x, p.z, p.yaw);
    const localVel = worldToLocalVelocity(pose, p.vx, p.vz);
    let vFwd = localVel.forward;
    let vSide = localVel.side;

    // Follow the exact physics-calculated centrifugal speed profile (track.targetSpeeds)!
    const targetIdx = (botAI.sampleIndex + 3) % count;
    const lookSpeedIdx = (botAI.sampleIndex + 1) % count;
    const targetSample = samples[targetIdx];

    const safeLaneOffset = Math.max(
      -targetSample.halfWidth * 0.28,
      Math.min(targetSample.halfWidth * 0.28, botAI.laneOffset)
    );
    const tx = targetSample.x + targetSample.nx * safeLaneOffset;
    const tz = targetSample.z + targetSample.nz * safeLaneOffset;

    const dx = tx - p.x;
    const dz = tz - p.z;
    const desiredYaw = Math.atan2(dx, dz);

    let angleDiff = desiredYaw - p.yaw;
    while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;
    while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;

    const steer = Math.max(-1, Math.min(1, angleDiff * 2.5));
    p.steerAngle = steer;

    // During an impact knockback, autopilot yields to real Newton's laws of motion
    // so the struck bot visibly slides sideways, spins, and loses speed before recovering!
    const isStunned = botAI.impactSlideTimer > 0.35;
    const steerAuthority = isStunned ? 0.1 : botAI.impactSlideTimer > 0 ? 0.45 : 1.0;
    const botYawRate = steer * 3.1 * steerAuthority;
    p.yaw += (botYawRate + p.omega) * dt;
    // Slower spin damping while sliding from impact so spin is clearly visible!
    const omegaDamp = isStunned ? 1.8 : 4.2;
    p.omega *= Math.exp(-omegaDamp * dt);
    if (Math.abs(p.omega) < 0.01) p.omega = 0;

    // Physics speed target scaled by each bot's individual skill factor (0.98..1.08)
    const botSkill = Math.min(1.08, Math.max(0.96, botAI.baseSpeed / 86));
    const physicsLimitV = Math.min(
      track.targetSpeeds[botAI.sampleIndex],
      track.targetSpeeds[lookSpeedIdx]
    );
    const useErs =
      physicsLimitV > 66 &&
      vFwd > 32 &&
      p.nitroAmount > 14 &&
      botAI.impactSlideTimer <= 0;
    p.isNitro = useErs;
    if (useErs) {
      p.nitroAmount = Math.max(0, p.nitroAmount - 6.5 * dt);
    }

    const targetSpeed = Math.min(
      F1_SPECS.maxForwardSpeedMs,
      physicsLimitV * botSkill * (useErs ? 1.09 : 1.0)
    );
    const prevBotV = vFwd;

    if (isStunned) {
      // Coast purely on post-collision momentum + light rolling drag (don't erase the hit!)
      p.isBraking = false;
      p.isHarvesting = false;
      vFwd *= Math.exp(-0.9 * dt);
    } else if (targetSpeed < vFwd - 1.5) {
      p.isBraking = true;
      p.isHarvesting = p.nitroAmount < 100;
      const brakeDecel = (16.5 + (vFwd / 90) * 14.5) * theme.brakeGripMultiplier;
      vFwd = Math.max(targetSpeed, vFwd - brakeDecel * dt);
      p.nitroAmount = Math.min(100, p.nitroAmount + 15.0 * dt);
    } else {
      p.isBraking = false;
      p.isHarvesting = false;
      const accelRate =
        Math.max(6.2, 20.5 - vFwd * 0.145) *
        (useErs ? 1.22 : 1.0) *
        (0.72 + 0.28 * theme.tractionGripMultiplier);
      vFwd = Math.min(targetSpeed, vFwd + accelRate * dt);
      if (!useErs) {
        p.nitroAmount = Math.min(100, p.nitroAmount + 1.2 * dt);
      }
    }

    p.longG = Math.round(((vFwd - prevBotV) / (dt * 9.81)) * 10) / 10;
    p.latG = Math.round(((vFwd * botYawRate) / 9.81) * 10) / 10;
    p.isUndersteering = isStunned;
    p.isAquaplaning = theme.isRainy && vFwd > 48 && Math.abs(steer) > 0.25;
    p.isDrifting = false;

    // Low lateral grip during knockback or rain lets cars visibly slide sideways!
    const latGrip =
      (isStunned ? 1.45 : botAI.impactSlideTimer > 0 ? 3.8 : 13.0) *
      theme.lateralDampingMultiplier;
    vSide *= Math.exp(-latGrip * dt);

    pose = createPoseMatrix(p.x, p.z, p.yaw);
    const wVel = localToWorldVelocity(pose, vSide, vFwd);
    p.vx = wVel.x;
    p.vz = wVel.z;

    p.x += p.vx * dt;
    p.z += p.vz * dt;

    const botBody = buildRigidCarBody(p.x, p.z, p.yaw, p.vx, p.vz, p.omega);
    const barrier = solveTrackBarrierCollision(botBody, track, botAI.sampleIndex);
    p.y = barrier.trackInfo.surfaceY;
    p.isOffTrack = barrier.trackInfo.isOffTrack;
    p.isScrapingWall = false;
    if (barrier.hit) {
      p.x += barrier.pushX;
      p.z += barrier.pushZ;
      p.vx += barrier.dvx;
      p.vz += barrier.dvz;
      p.omega = Math.max(-2.5, Math.min(2.5, p.omega + barrier.dOmega));
      if (barrier.impactSpeed > 2.2) {
        botAI.impactSlideTimer = Math.max(botAI.impactSlideTimer, 0.22);
      }
    }

    if (barrier.hit || barrier.scraping) {
      const vTan = p.vx * barrier.tx + p.vz * barrier.tz;
      const absVTan = Math.abs(vTan);
      if (absVTan > 0.4) {
        p.isScrapingWall = true;
        const tanSign = Math.sign(vTan);
        const cap = F1_SPECS.barrierMaxScrapeSpeedMs;
        if (absVTan > cap) {
          const excess = absVTan - cap;
          const decelMs2 = Math.min(
            F1_SPECS.barrierOverCapMaxDecelMs2,
            F1_SPECS.barrierOverCapMinDecelMs2 + excess * F1_SPECS.barrierOverCapDecelRate
          );
          const drop = Math.min(excess, decelMs2 * dt);
          p.vx -= barrier.tx * drop * tanSign;
          p.vz -= barrier.tz * drop * tanSign;
        } else {
          const dvTan = Math.min(absVTan, (F1_SPECS.barrierLowSpeedDragN / F1_SPECS.massKg) * dt);
          p.vx -= barrier.tx * dvTan * tanSign;
          p.vz -= barrier.tz * dvTan * tanSign;
        }
      }
    }

    const finalPose = createPoseMatrix(p.x, p.z, p.yaw);
    const fwd = extractForwardAxis(finalPose);
    const botAlign = fwd.x * barrier.trackInfo.tx + fwd.z * barrier.trackInfo.tz;
    p.slope = barrier.trackInfo.slope * botAlign;
    p.bank = barrier.trackInfo.bank * (botAlign >= 0 ? 1 : -1);
    p.speed = p.vx * fwd.x + p.vz * fwd.z;
    p.wheelSpin += (p.speed * dt) / CAR_WHEEL_RADIUS;

    botAI.sampleIndex = barrier.trackInfo.sampleIndex;

    const numCP = track.checkpoints.length;
    const nextCPIdx = (p.checkpoint + 1) % numCP;
    const gate = track.checkpoints[nextCPIdx];
    if (
      segmentsIntersect(
        botAI.prevX,
        botAI.prevZ,
        p.x,
        p.z,
        gate.x1,
        gate.z1,
        gate.x2,
        gate.z2
      )
    ) {
      p.checkpoint = nextCPIdx;
      if (nextCPIdx === 0) {
        if (p.lap >= config.totalLaps) {
          p.finished = true;
          p.finishTimeMs = elapsedMs;
        } else {
          p.lap += 1;
        }
      }
    }

    const splineProg = botAI.sampleIndex / count;
    const cpProg = p.checkpoint / numCP;
    p.totalProgress = p.finished
      ? config.totalLaps + 1
      : (p.lap - 1) + Math.max(cpProg, p.checkpoint === 0 && splineProg > 0.8 ? 0 : splineProg);
    bumpPlayerSeq(id, botSimClockMs);
  }

  // Bot-vs-Bot SAT collisions
  for (let i = 0; i < botEntries.length; i++) {
    const [idA, aiA] = botEntries[i];
    const pA = players.get(idA);
    if (!pA || pA.finished) continue;

    for (let j = i + 1; j < botEntries.length; j++) {
      const [idB, aiB] = botEntries[j];
      const pB = players.get(idB);
      if (!pB || pB.finished) continue;

      const bodyA = buildRigidCarBody(pA.x, pA.z, pA.yaw, pA.vx, pA.vz, pA.omega);
      const bodyB = buildRigidCarBody(pB.x, pB.z, pB.yaw, pB.vx, pB.vz, pB.omega);
      const res = solveCarCarCollision(bodyA, bodyB);
      if (!res) continue;

      pA.x += res.deltaA.pushX;
      pA.z += res.deltaA.pushZ;
      pA.vx += res.deltaA.dvx;
      pA.vz += res.deltaA.dvz;
      pA.omega = Math.max(-3.0, Math.min(3.0, pA.omega + res.deltaA.dOmega));

      pB.x += res.deltaB.pushX;
      pB.z += res.deltaB.pushZ;
      pB.vx += res.deltaB.dvx;
      pB.vz += res.deltaB.dvz;
      pB.omega = Math.max(-3.0, Math.min(3.0, pB.omega + res.deltaB.dOmega));

      if (res.impactSpeed > 1.5) {
        aiA.impactSlideTimer = Math.max(aiA.impactSlideTimer, 0.25);
        aiB.impactSlideTimer = Math.max(aiB.impactSlideTimer, 0.25);
      }
    }
  }
}

// HTTP Server (direct static dist/ serving in --prod LAN mode for ZERO proxy latency!)
const httpServer = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const urlPath = (req.url || '/').split('?')[0];

  if (urlPath === '/api/info') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ lanUrls: getLanUrls(), players: players.size, phase }));
    return;
  }

  if (SERVE_DIST) {
    const safeRel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    const fullPath = path.resolve(DIST_DIR, safeRel);
    if (fullPath.startsWith(DIST_DIR) && fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
      const ext = path.extname(fullPath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': ext === '.html' ? 'no-store, no-cache, must-revalidate' : 'public, max-age=3600',
      });
      fs.createReadStream(fullPath).pipe(res);
      return;
    }
    const indexFallback = path.join(DIST_DIR, 'index.html');
    if (fs.existsSync(indexFallback)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      fs.createReadStream(indexFallback).pipe(res);
      return;
    }
  }

  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('SpeedForNeed LAN Racing Server Active');
});

// Disable Nagle's algorithm & enable TCP keepalive on all incoming sockets (zero Wi-Fi stall!)
httpServer.on('connection', (socket) => {
  socket.setNoDelay(true);
  socket.setKeepAlive(true, 10000);
});

const wss = new WebSocketServer({
  server: httpServer,
  perMessageDeflate: false,
});
const aliveSockets = new WeakMap<WebSocket, boolean>();

wss.on('connection', (ws, req) => {
  req.socket.setNoDelay(true);
  req.socket.setKeepAlive(true, 10000);
  aliveSockets.set(ws, true);
  ws.on('pong', () => aliveSockets.set(ws, true));

  const playerId = `p${nextId++}`;
  const netId = allocNetId();
  const currentRacers = getRacersArray();
  const isSpectator = currentRacers.length >= MAX_RACERS;
  const defaultColor = CAR_COLORS[players.size % CAR_COLORS.length].hex;
  const track = getTrackData(config.trackId, config.theme);
  const slot = track.startingGrid[currentRacers.length % track.startingGrid.length];
  const isFirstHuman = getPlayersArray().filter((p) => !p.isBot).length === 0;

  const newPlayer: PlayerState = {
    id: playerId,
    netId,
    name: `Sürücü ${nextId - 1}`,
    color: defaultColor,
    isHost: isFirstHuman,
    isBot: false,
    isSpectator,
    ready: false,
    gridIndex: isSpectator ? -1 : currentRacers.length,
    x: slot.x,
    y: slot.y,
    z: slot.z,
    yaw: slot.yaw,
    slope: slot.slope,
    bank: slot.bank,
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
    lap: 1,
    checkpoint: 0,
    totalProgress: 0,
    finished: false,
    finishTimeMs: null,
    rank: isSpectator ? 0 : currentRacers.length + 1,
  };

  players.set(playerId, newPlayer);
  sockets.set(playerId, ws);

  sendTo(ws, {
    type: 'welcome',
    v: PROTOCOL_VERSION,
    playerId,
    lanUrls: getLanUrls(),
    config,
    phase,
    players: getPlayersArray(),
  });
  broadcastLobby();

  ws.on('message', (data, isBinary) => {
    const player = players.get(playerId);
    if (!player) return;

    // Ultra-fast zero-JSON binary hot path for 60 Hz client kinematic state updates + INSTANT LAN relay!
    if (isBinary) {
      if (player.isSpectator || (phase !== 'racing' && phase !== 'finished')) return;
      const buf = Buffer.isBuffer(data)
        ? data
        : Array.isArray(data)
          ? Buffer.concat(data)
          : Buffer.from(data as ArrayBuffer);
      const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
      if (decodeClientStateBinary(view, incomingStateScratch)) {
        const s = incomingStateScratch;
        player.x = s.x;
        player.y = s.y;
        player.z = s.z;
        player.yaw = s.yaw;
        player.vx = s.vx;
        player.vz = s.vz;
        player.omega = s.omega;
        player.speed = s.speed;
        player.steerAngle = s.steerAngle;
        player.slope = s.slope;
        player.bank = s.bank;
        player.nitroAmount = s.nitroAmount;
        player.isBraking = (s.flags & CAR_FLAG_BRAKING) !== 0;
        player.isHarvesting = (s.flags & CAR_FLAG_HARVESTING) !== 0;
        player.isNitro = (s.flags & CAR_FLAG_NITRO) !== 0;
        player.isOffTrack = (s.flags & CAR_FLAG_OFFTRACK) !== 0;
        player.isScrapingWall = (s.flags & CAR_FLAG_SCRAPING) !== 0;
        player.finished = (s.flags & CAR_FLAG_FINISHED) !== 0;
        player.lap = s.lap;
        player.checkpoint = s.checkpoint;
        player.totalProgress = s.totalProgress;
        player.finishTimeMs = s.finishTimeMs < 0 ? null : s.finishTimeMs;
        const seq = bumpPlayerSeq(playerId, s.sampleTimeMs);
        relayHumanStateImmediate(player, seq, s.sampleTimeMs);
      }
      return;
    }

    let msg: ClientToServerMessage;
    try {
      msg = JSON.parse(data.toString()) as ClientToServerMessage;
    } catch {
      return;
    }

    switch (msg.type) {
      case 'join':
      case 'update_profile': {
        player.name = (msg.name || player.name).trim().slice(0, 16) || player.name;
        player.color = msg.color || player.color;
        broadcastLobby();
        break;
      }
      case 'set_ready': {
        if (player.isSpectator) return;
        player.ready = Boolean(msg.ready);
        broadcastLobby();
        break;
      }
      case 'update_config': {
        if (!player.isHost || phase !== 'lobby') return;
        const nextTheme =
          msg.config.theme && msg.config.theme in THEMES ? msg.config.theme : config.theme;
        const nextTrack =
          msg.config.trackId && msg.config.trackId in TRACK_DEFINITIONS
            ? msg.config.trackId
            : config.trackId;
        config = {
          theme: nextTheme,
          trackId: nextTrack,
          totalLaps: Math.max(1, Math.min(5, msg.config.totalLaps ?? config.totalLaps)),
        };
        assignStartingGrid();
        broadcastLobby();
        break;
      }
      case 'add_bot': {
        if (!player.isHost || phase !== 'lobby') return;
        const racerCount = getRacersArray().length;
        if (racerCount >= MAX_RACERS) return;
        const botId = `bot${++botCounter}`;
        const botName = BOT_NAMES[(botCounter - 1) % BOT_NAMES.length];
        const botColor = CAR_COLORS[(racerCount + 2) % CAR_COLORS.length].hex;
        const slotB = getTrackData(config.trackId, config.theme).startingGrid[racerCount % MAX_RACERS];

        players.set(botId, {
          id: botId,
          netId: allocNetId(),
          name: botName,
          color: botColor,
          isHost: false,
          isBot: true,
          isSpectator: false,
          ready: true,
          gridIndex: racerCount,
          x: slotB.x,
          y: slotB.y,
          z: slotB.z,
          yaw: slotB.yaw,
          slope: slotB.slope,
          bank: slotB.bank,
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
          lap: 1,
          checkpoint: 0,
          totalProgress: 0,
          finished: false,
          finishTimeMs: null,
          rank: players.size + 1,
        });

        botStates.set(botId, {
          sampleIndex: 0,
          laneOffset: ((botCounter % 3) - 1) * 3.8,
          baseSpeed: 84 + (botCounter % 4) * 3.2, // Competitive F1 pace (skill 0.98..1.08, ERS up to 356 km/h)
          prevX: slotB.x,
          prevZ: slotB.z,
          impactSlideTimer: 0,
        });

        assignStartingGrid();
        broadcastLobby();
        break;
      }
      case 'remove_bot': {
        if (!player.isHost || phase !== 'lobby') return;
        const bots = getPlayersArray().filter((p) => p.isBot);
        if (bots.length === 0) return;
        const lastBot = bots[bots.length - 1];
        players.delete(lastBot.id);
        botStates.delete(lastBot.id);
        playerSeq.delete(lastBot.id);
        playerSampleTimeMs.delete(lastBot.id);
        promoteSpectatorsIfSlotOpen();
        assignStartingGrid();
        broadcastLobby();
        break;
      }
      case 'start_race': {
        if (!player.isHost) return;
        startRaceSequence();
        break;
      }
      case 'return_lobby': {
        if (!player.isHost) return;
        returnToLobby();
        break;
      }
      case 'claim_host': {
        if (player.isBot) return;
        for (const p of players.values()) {
          p.isHost = p.id === player.id;
        }
        broadcastLobby();
        break;
      }
      case 'ping': {
        sendTo(ws, { type: 'pong', t: msg.t });
        break;
      }
      case 'state_update': {
        if (player.isSpectator || (phase !== 'racing' && phase !== 'finished')) return;
        const s = (msg as { s?: unknown; state?: Partial<PlayerState> }).s;
        if (Array.isArray(s) && s.length >= 19) {
          const sampleTime = s[1] as number;
          const flags = s[14] as number;
          player.x = s[2] as number;
          player.y = s[3] as number;
          player.z = s[4] as number;
          player.yaw = s[5] as number;
          player.vx = s[6] as number;
          player.vz = s[7] as number;
          player.omega = s[8] as number;
          player.speed = s[9] as number;
          player.steerAngle = s[10] as number;
          player.slope = s[11] as number;
          player.bank = s[12] as number;
          player.nitroAmount = s[13] as number;
          player.isBraking = (flags & CAR_FLAG_BRAKING) !== 0;
          player.isHarvesting = (flags & CAR_FLAG_HARVESTING) !== 0;
          player.isNitro = (flags & CAR_FLAG_NITRO) !== 0;
          player.isOffTrack = (flags & CAR_FLAG_OFFTRACK) !== 0;
          player.isScrapingWall = (flags & CAR_FLAG_SCRAPING) !== 0;
          player.finished = (flags & CAR_FLAG_FINISHED) !== 0;
          player.lap = s[15] as number;
          player.checkpoint = s[16] as number;
          player.totalProgress = s[17] as number;
          player.finishTimeMs = (s[18] as number) < 0 ? null : (s[18] as number);
          const seq = bumpPlayerSeq(playerId, sampleTime);
          relayHumanStateImmediate(player, seq, sampleTime);
        } else if (Array.isArray(s) && s.length >= 18) {
          // Backwards-compatible fallback for previous 18-element compact format
          const flags = s[13] as number;
          player.x = s[1] as number;
          player.y = s[2] as number;
          player.z = s[3] as number;
          player.yaw = s[4] as number;
          player.vx = s[5] as number;
          player.vz = s[6] as number;
          player.omega = s[7] as number;
          player.speed = s[8] as number;
          player.steerAngle = s[9] as number;
          player.slope = s[10] as number;
          player.bank = s[11] as number;
          player.nitroAmount = s[12] as number;
          player.isBraking = (flags & CAR_FLAG_BRAKING) !== 0;
          player.isHarvesting = (flags & CAR_FLAG_HARVESTING) !== 0;
          player.isNitro = (flags & CAR_FLAG_NITRO) !== 0;
          player.isOffTrack = (flags & CAR_FLAG_OFFTRACK) !== 0;
          player.isScrapingWall = (flags & CAR_FLAG_SCRAPING) !== 0;
          player.finished = (flags & CAR_FLAG_FINISHED) !== 0;
          player.lap = s[14] as number;
          player.checkpoint = s[15] as number;
          player.totalProgress = s[16] as number;
          player.finishTimeMs = (s[17] as number) < 0 ? null : (s[17] as number);
          bumpPlayerSeq(playerId);
        } else {
          // Backwards-compatible fallback for any browser tab still running cached legacy client JS
          const legacy = (msg as { state?: Partial<PlayerState> }).state;
          if (legacy && typeof legacy === 'object') {
            Object.assign(player, legacy);
            bumpPlayerSeq(playerId);
          }
        }
        break;
      }
      case 'collision_impact': {
        if (player.isSpectator) return;
        broadcast({ type: 'collision_spark', event: msg.event }, playerId, true);
        break;
      }
      case 'car_impulse': {
        if (player.isSpectator || phase !== 'racing') return;
        const ev = msg.event;
        const target = players.get(ev.targetId);
        if (!target || target.isSpectator) return;

        const clampV = (v: number) => Math.max(-42, Math.min(42, v));
        const safeEv = {
          ...ev,
          sourceId: playerId,
          dvx: clampV(ev.dvx),
          dvz: clampV(ev.dvz),
          dOmega: Math.max(-4.5, Math.min(4.5, ev.dOmega)),
          pushX: Math.max(-3.0, Math.min(3.0, ev.pushX)),
          pushZ: Math.max(-3.0, Math.min(3.0, ev.pushZ)),
        };

        if (target.isBot) {
          target.x += safeEv.pushX;
          target.z += safeEv.pushZ;
          target.vx += safeEv.dvx;
          target.vz += safeEv.dvz;
          target.omega = Math.max(-4.5, Math.min(4.5, (target.omega ?? 0) + safeEv.dOmega));
          const botAI = botStates.get(target.id);
          if (botAI) {
            const stunDur = Math.min(1.15, 0.55 + safeEv.intensity * 0.35);
            botAI.impactSlideTimer = Math.max(botAI.impactSlideTimer, stunDur);
          }
          const botSeq = bumpPlayerSeq(target.id, botSimClockMs);
          relayHumanStateImmediate(target, botSeq, botSimClockMs);
        } else {
          const targetWs = sockets.get(target.id);
          if (targetWs) {
            sendTo(targetWs, { type: 'apply_impulse', event: safeEv });
          }
        }

        broadcast(
          {
            type: 'collision_spark',
            event: { x: safeEv.contactX, z: safeEv.contactZ, intensity: safeEv.intensity },
          },
          playerId,
          true
        );
        break;
      }
    }
  });

  ws.on('close', () => {
    players.delete(playerId);
    sockets.delete(playerId);
    playerSeq.delete(playerId);
    playerSampleTimeMs.delete(playerId);
    ensureHostExists();

    const remainingHumans = getPlayersArray().filter((p) => !p.isBot);
    if (remainingHumans.length === 0) {
      for (const bId of Array.from(botStates.keys())) {
        players.delete(bId);
        botStates.delete(bId);
        playerSeq.delete(bId);
        playerSampleTimeMs.delete(bId);
      }
      returnToLobby();
    } else {
      promoteSpectatorsIfSlotOpen();
      if (phase === 'lobby') {
        assignStartingGrid();
      }
      broadcastLobby();
    }
  });
});

// Drift-compensated 30 Hz simulation + ultra-compact world snapshot broadcast
let lastTickPerfMs = performance.now();
let nextTickTargetMs = lastTickPerfMs + TICK_MS;

function runServerTick(): void {
  const perfNow = performance.now();
  const dt = Math.max(0.005, Math.min(0.05, (perfNow - lastTickPerfMs) / 1000));
  lastTickPerfMs = perfNow;

  if (sockets.size > 0 && phase !== 'lobby') {
    const now = Date.now();
    const elapsedMs = phase === 'racing' || phase === 'finished' ? now - raceStartTime : 0;

    if (phase === 'racing' || phase === 'finished') {
      stepBots(dt, elapsedMs);
      updateRankings();

      // Only end the whole race automatically once EVERY racer (humans + bots) has finished!
      if (phase === 'racing') {
        const allRacers = getRacersArray();
        if (allRacers.length > 0 && allRacers.every((p) => p.finished)) {
          phase = 'finished';
          broadcastLobby();
        }
      }
    }

    const fallbackSampleMs = perfNow;
    const activeRacers = getRacersArray();
    const count = Math.min(MAX_BIN_PLAYERS, activeRacers.length);
    writeSnapshotHeader(snapshotView, phase, countdownValue, count, elapsedMs, now);
    let idx = 0;
    for (const p of activeRacers) {
      if (idx >= count) break;
      relayRecScratch.netId = p.netId ?? 0;
      relayRecScratch.seq = playerSeq.get(p.id) ?? 0;
      relayRecScratch.sampleTimeMs = playerSampleTimeMs.get(p.id) ?? fallbackSampleMs;
      relayRecScratch.x = p.x;
      relayRecScratch.y = p.y ?? 0;
      relayRecScratch.z = p.z;
      relayRecScratch.yaw = p.yaw;
      relayRecScratch.vx = p.vx;
      relayRecScratch.vz = p.vz;
      relayRecScratch.omega = p.omega;
      relayRecScratch.speed = p.speed;
      relayRecScratch.steerAngle = p.steerAngle;
      relayRecScratch.slope = p.slope ?? 0;
      relayRecScratch.bank = p.bank ?? 0;
      relayRecScratch.nitroAmount = p.nitroAmount;
      relayRecScratch.flags = packCarFlags(p);
      relayRecScratch.lap = p.lap;
      relayRecScratch.rank = p.rank;
      relayRecScratch.finishTimeMs = p.finishTimeMs === null ? -1 : Math.round(p.finishTimeMs);
      writeSnapshotRecord(snapshotView, idx, relayRecScratch);
      idx++;
    }

    const byteLen = SNAPSHOT_HEADER_BYTES + idx * SNAPSHOT_RECORD_BYTES;
    broadcastBinary(snapshotBytes.subarray(0, byteLen), undefined, true);
  }

  nextTickTargetMs += TICK_MS;
  if (nextTickTargetMs < perfNow - TICK_MS * 2) {
    nextTickTargetMs = perfNow + TICK_MS;
  }
  const delay = Math.max(1, Math.round(nextTickTargetMs - performance.now()));
  setTimeout(runServerTick, delay);
}

setTimeout(runServerTick, Math.round(TICK_MS));

// 10s WebSocket keepalive heartbeat
setInterval(() => {
  for (const ws of wss.clients) {
    if (aliveSockets.get(ws) === false) {
      ws.terminate();
      continue;
    }
    aliveSockets.set(ws, false);
    ws.ping();
  }
}, 10000);

httpServer.listen(SERVER_PORT, '0.0.0.0', () => {
  console.log('\n======================================================');
  console.log('  SpeedForNeed — LAN Çok Oyunculu Yarış Sunucusu');
  console.log('======================================================');
  if (SERVE_DIST) {
    console.log(`  Mod            : DOĞRUDAN LAN SUNUCUSU (Sıfır Proxy, TCP_NODELAY, ${TICK_RATE_HZ} Hz)`);
    console.log(`  Port           : http://0.0.0.0:${SERVER_PORT} (HTTP + /ws)`);
  } else {
    console.log(`  Mod            : Geliştirme (Vite Proxy :${PUBLIC_PORT} -> WS :${SERVER_PORT}, ${TICK_RATE_HZ} Hz)`);
  }
  console.log('  LAN Oyun Adresleri (Aynı ağdaki arkadaşlarınla paylaş):');
  for (const url of getLanUrls()) {
    console.log(`    -> ${url}`);
  }
  console.log('======================================================\n');
});
