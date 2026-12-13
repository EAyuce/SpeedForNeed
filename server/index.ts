import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { WebSocketServer, WebSocket } from 'ws';
import {
  CAR_COLORS,
  type ClientToServerMessage,
  type PlayerState,
  type RaceConfig,
  type RacePhase,
  type ServerToClientMessage,
} from '../shared/types';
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

// 20 Hz network snapshots paired with client dead-reckoning interpolation ->
// ultra-smooth over Wi-Fi with 33% less CPU & packet contention!
const TICK_RATE_HZ = 20;
const TICK_MS = Math.round(1000 / TICK_RATE_HZ);
const MAX_SOCKET_BACKLOG_BYTES = 64 * 1024;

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

function r2(n: number): number {
  return Math.round(n * 100) / 100;
}

function compactPlayer(p: PlayerState): PlayerState {
  return {
    ...p,
    x: r2(p.x),
    y: r2(p.y ?? 0),
    z: r2(p.z),
    yaw: Math.round(p.yaw * 1000) / 1000,
    slope: Math.round((p.slope ?? 0) * 1000) / 1000,
    bank: Math.round((p.bank ?? 0) * 1000) / 1000,
    vx: r2(p.vx),
    vz: r2(p.vz),
    omega: r2(p.omega),
    speed: r2(p.speed),
    steerAngle: r2(p.steerAngle),
    wheelSpin: r2(p.wheelSpin),
    isBraking: p.isBraking,
    isHarvesting: p.isHarvesting ?? false,
    isUndersteering: p.isUndersteering ?? false,
    isAquaplaning: p.isAquaplaning ?? false,
    isOffTrack: p.isOffTrack ?? false,
    isScrapingWall: p.isScrapingWall ?? false,
    isDrifting: false,
    isNitro: p.isNitro,
    nitroAmount: Math.round(p.nitroAmount),
    longG: Math.round((p.longG ?? 0) * 10) / 10,
    latG: Math.round((p.latG ?? 0) * 10) / 10,
    totalProgress: Math.round(p.totalProgress * 1000) / 1000,
  };
}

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
let botCounter = 0;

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

function ensureHostExists(): void {
  const humans = getPlayersArray().filter((p) => !p.isBot);
  if (humans.length === 0) return;
  if (!humans.some((p) => p.isHost)) {
    humans[0].isHost = true;
  }
}

function assignStartingGrid(): void {
  const track = getTrackData(config.trackId, config.theme);
  let idx = 0;
  for (const p of players.values()) {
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
  const list = getPlayersArray();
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
  assignStartingGrid();
  broadcastLobby();
}

/**
 * Steps all AI bots using the shared 3x3 matrix rigid-body dynamics.
 * Bots keep racing until EVERY bot completes all laps (never freeze early when humans finish!).
 */
function stepBots(dt: number, elapsedMs: number): void {
  if (phase !== 'racing' && phase !== 'finished') return;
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
        'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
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
  res.end('VibeCodingNFS LAN Racing Server Active');
});

// Disable Nagle's algorithm on all incoming TCP sockets (eliminates 40-200ms Wi-Fi stutter spikes!)
httpServer.on('connection', (socket) => {
  socket.setNoDelay(true);
});

const wss = new WebSocketServer({
  server: httpServer,
  perMessageDeflate: false,
});
const aliveSockets = new WeakMap<WebSocket, boolean>();

wss.on('connection', (ws, req) => {
  req.socket.setNoDelay(true);
  aliveSockets.set(ws, true);
  ws.on('pong', () => aliveSockets.set(ws, true));

  const playerId = `p${nextId++}`;
  const defaultColor = CAR_COLORS[players.size % CAR_COLORS.length].hex;
  const track = getTrackData(config.trackId, config.theme);
  const slot = track.startingGrid[players.size % track.startingGrid.length];
  const isFirstHuman = getPlayersArray().filter((p) => !p.isBot).length === 0;

  const newPlayer: PlayerState = {
    id: playerId,
    name: `Sürücü ${nextId - 1}`,
    color: defaultColor,
    isHost: isFirstHuman,
    isBot: false,
    ready: false,
    gridIndex: players.size,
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
    rank: players.size + 1,
  };

  players.set(playerId, newPlayer);
  sockets.set(playerId, ws);

  sendTo(ws, {
    type: 'welcome',
    playerId,
    lanUrls: getLanUrls(),
    config,
    phase,
    players: getPlayersArray(),
  });
  broadcastLobby();

  ws.on('message', (data) => {
    let msg: ClientToServerMessage;
    try {
      msg = JSON.parse(data.toString()) as ClientToServerMessage;
    } catch {
      return;
    }

    const player = players.get(playerId);
    if (!player) return;

    switch (msg.type) {
      case 'join':
      case 'update_profile': {
        player.name = (msg.name || player.name).trim().slice(0, 16) || player.name;
        player.color = msg.color || player.color;
        broadcastLobby();
        break;
      }
      case 'set_ready': {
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
        if (players.size >= 8) return;
        const botId = `bot${++botCounter}`;
        const botName = BOT_NAMES[(botCounter - 1) % BOT_NAMES.length];
        const botColor = CAR_COLORS[(players.size + 2) % CAR_COLORS.length].hex;
        const slotB = getTrackData(config.trackId, config.theme).startingGrid[players.size % 8];

        players.set(botId, {
          id: botId,
          name: botName,
          color: botColor,
          isHost: false,
          isBot: true,
          ready: true,
          gridIndex: players.size,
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
      case 'state_update': {
        if (phase !== 'racing' && phase !== 'finished') return;
        Object.assign(player, msg.state);
        break;
      }
      case 'collision_impact': {
        broadcast({ type: 'collision_spark', event: msg.event }, playerId, true);
        break;
      }
      case 'car_impulse': {
        if (phase !== 'racing') return;
        const ev = msg.event;
        const target = players.get(ev.targetId);
        if (!target) return;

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
    ensureHostExists();

    const remainingHumans = getPlayersArray().filter((p) => !p.isBot);
    if (remainingHumans.length === 0) {
      for (const bId of Array.from(botStates.keys())) {
        players.delete(bId);
        botStates.delete(bId);
      }
      returnToLobby();
    } else {
      broadcastLobby();
    }
  });
});

// 20 Hz simulation + compact world snapshot broadcast
setInterval(() => {
  if (sockets.size === 0) return;
  const now = Date.now();
  const elapsedMs = phase === 'racing' || phase === 'finished' ? now - raceStartTime : 0;

  if (phase === 'racing' || phase === 'finished') {
    stepBots(1 / TICK_RATE_HZ, elapsedMs);
    updateRankings();

    // Only end the whole race automatically once EVERY racer (humans + bots) has finished!
    if (phase === 'racing') {
      const allRacers = getPlayersArray();
      if (allRacers.length > 0 && allRacers.every((p) => p.finished)) {
        phase = 'finished';
        broadcastLobby();
      }
    }
  }

  broadcast(
    {
      type: 'world_snapshot',
      serverTime: now,
      phase,
      countdownValue,
      elapsedMs,
      players: getPlayersArray().map(compactPlayer),
    },
    undefined,
    true
  );
}, TICK_MS);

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
  console.log('  VibeCodingNFS — LAN Çok Oyunculu Yarış Sunucusu');
  console.log('======================================================');
  if (SERVE_DIST) {
    console.log(`  Mod            : DOĞRUDAN LAN SUNUCUSU (Sıfır Proxy, TCP_NODELAY)`);
    console.log(`  Port           : http://0.0.0.0:${SERVER_PORT} (HTTP + /ws)`);
  } else {
    console.log(`  Mod            : Geliştirme (Vite Proxy :${PUBLIC_PORT} -> WS :${SERVER_PORT})`);
  }
  console.log('  LAN Oyun Adresleri (Aynı ağdaki arkadaşlarınla paylaş):');
  for (const url of getLanUrls()) {
    console.log(`    -> ${url}`);
  }
  console.log('======================================================\n');
});
