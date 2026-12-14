import {
  CAR_FLAG_BRAKING,
  CAR_FLAG_FINISHED,
  CAR_FLAG_HARVESTING,
  CAR_FLAG_NITRO,
  CAR_FLAG_OFFTRACK,
  CAR_FLAG_SCRAPING,
  PROTOCOL_VERSION,
  type CarImpulseEvent,
  type ClientStatePayload,
  type ClientToServerMessage,
  type CollisionSparkEvent,
  type CompactClientState,
  type CompactWorldPlayer,
  type PlayerState,
  type RaceConfig,
  type RacePhase,
  type ServerToClientMessage,
} from '../../../shared/types';
import { CAR_WHEEL_RADIUS } from '../../../shared/physicsCollision';

interface PlayerStaticMeta {
  name: string;
  color: string;
  isHost: boolean;
  isBot: boolean;
  ready: boolean;
  gridIndex: number;
}

interface RemoteSample {
  /** Jitter-free playback timestamp on local timeline (senderTimeMs + clockOffsetMs) */
  time: number;
  /** Raw sender monotonic simulation clock (ms) */
  senderTimeMs: number;
  seq: number;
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
  finishTimeMs: number | null;
}

export interface RemoteCarInterpolated {
  display: PlayerState;
  samples: RemoteSample[];
  lastSeq: number;
  /** Maps this car's sender simulation clock into local performance.now() space */
  hasClockSync: boolean;
  clockOffsetMs: number;
  lastRecvMs: number;
  jitterMs: number;
  interpDelayMs: number;
  /** Brief window after a local predictive collision push so stale pre-hit server snapshots don't snap it back */
  localHitLockUntil: number;
  /** Visual error offsets decayed exponentially after collisions / late packets so there is zero pop & zero steady-state lag */
  errX: number;
  errZ: number;
  errYaw: number;
  wasLocked: boolean;
  wasExtrapolating: boolean;
}

export interface NetworkCallbacks {
  onWelcome: (
    playerId: string,
    lanUrls: string[],
    config: RaceConfig,
    phase: RacePhase,
    players: PlayerState[]
  ) => void;
  onLobbyUpdate: (
    config: RaceConfig,
    phase: RacePhase,
    players: PlayerState[],
    countdownValue?: number
  ) => void;
  onWorldSnapshot: (
    phase: RacePhase,
    countdownValue: number,
    elapsedMs: number,
    players: PlayerState[]
  ) => void;
  onCollisionSpark: (event: CollisionSparkEvent) => void;
  onApplyImpulse: (event: CarImpulseEvent) => void;
  onStatusChange: (connected: boolean) => void;
}

function wrapAngleDiff(diff: number): number {
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

function lerpAngle(a: number, b: number, t: number): number {
  return a + wrapAngleDiff(b - a) * t;
}

function r2(n: number): number {
  return Math.round(n * 100) / 100;
}

function r3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

const MAX_SAMPLES_PER_CAR = 12;
const MIN_INTERP_DELAY_MS = 75;
const BASE_INTERP_DELAY_MS = 85;
const MAX_INTERP_DELAY_MS = 165;
const MAX_EXTRAPOLATION_SEC = 0.14;

export class LanClient {
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private readonly callbacks: NetworkCallbacks;
  private readonly playerMeta = new Map<string, PlayerStaticMeta>();
  private readonly snapshotPlayers = new Map<string, PlayerState>();
  private readonly reusableRemoteList: PlayerState[] = [];

  private sendSeq = 0;

  public rttMs = 20;
  public playerId: string | null = null;
  public readonly remoteCars = new Map<string, RemoteCarInterpolated>();

  constructor(callbacks: NetworkCallbacks) {
    this.callbacks = callbacks;
  }

  public connect(): void {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws`;

    try {
      this.ws = new WebSocket(wsUrl);
    } catch {
      this.scheduleReconnect();
      return;
    }

    this.ws.onopen = () => {
      this.callbacks.onStatusChange(true);
      this.startPingLoop();
    };

    this.ws.onclose = () => {
      this.stopPingLoop();
      this.callbacks.onStatusChange(false);
      this.scheduleReconnect();
    };

    this.ws.onerror = () => {
      this.ws?.close();
    };

    this.ws.onmessage = (ev) => {
      let msg: ServerToClientMessage;
      try {
        msg = JSON.parse(String(ev.data)) as ServerToClientMessage;
      } catch {
        return;
      }

      switch (msg.type) {
        case 'pong': {
          const sampleRtt = Math.max(1, Math.min(500, performance.now() - msg.t));
          this.rttMs = this.rttMs * 0.7 + sampleRtt * 0.3;
          break;
        }
        case 'welcome':
          if (msg.v !== undefined && msg.v !== PROTOCOL_VERSION) {
            const reloadKey = `vfs_proto_reload_${msg.v}`;
            if (typeof sessionStorage !== 'undefined' && !sessionStorage.getItem(reloadKey)) {
              sessionStorage.setItem(reloadKey, '1');
              window.location.reload();
              return;
            }
          }
          this.playerId = msg.playerId;
          this.cacheStaticMeta(msg.players);
          this.syncFullRemoteStates(msg.players, msg.phase);
          this.callbacks.onWelcome(
            msg.playerId,
            msg.lanUrls,
            msg.config,
            msg.phase,
            msg.players
          );
          break;
        case 'lobby_update':
          this.cacheStaticMeta(msg.players);
          this.syncFullRemoteStates(msg.players, msg.phase);
          this.callbacks.onLobbyUpdate(
            msg.config,
            msg.phase,
            msg.players,
            msg.countdownValue
          );
          break;
        case 'world_snapshot': {
          if (Array.isArray(msg.p)) {
            const players = this.ingestCompactSnapshot(msg.p);
            this.callbacks.onWorldSnapshot(msg.ph, msg.cd, msg.el, players);
          } else {
            // Backwards-compatible fallback if connected to an older un-restarted server
            const legacy = msg as unknown as {
              phase?: RacePhase;
              countdownValue?: number;
              elapsedMs?: number;
              players?: PlayerState[];
            };
            if (Array.isArray(legacy.players)) {
              this.cacheStaticMeta(legacy.players);
              this.ingestLegacySnapshot(legacy.players);
              this.callbacks.onWorldSnapshot(
                legacy.phase ?? 'lobby',
                legacy.countdownValue ?? 0,
                legacy.elapsedMs ?? 0,
                legacy.players
              );
            }
          }
          break;
        }
        case 'collision_spark':
          this.callbacks.onCollisionSpark(msg.event);
          break;
        case 'apply_impulse':
          this.callbacks.onApplyImpulse(msg.event);
          break;
      }
    };
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    this.send({ type: 'ping', t: performance.now() });
    this.pingTimer = window.setInterval(() => {
      this.send({ type: 'ping', t: performance.now() });
    }, 2000);
  }

  private stopPingLoop(): void {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null) return;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, 2000);
  }

  private cacheStaticMeta(players: PlayerState[]): void {
    const seen = new Set<string>();
    for (const p of players) {
      seen.add(p.id);
      this.playerMeta.set(p.id, {
        name: p.name,
        color: p.color,
        isHost: p.isHost,
        isBot: p.isBot,
        ready: p.ready,
        gridIndex: p.gridIndex,
      });
      this.snapshotPlayers.set(p.id, { ...p });
    }
    for (const id of Array.from(this.playerMeta.keys())) {
      if (!seen.has(id)) {
        this.playerMeta.delete(id);
        this.snapshotPlayers.delete(id);
      }
    }
  }

  private createSampleFromPlayer(
    p: PlayerState,
    localTime: number,
    senderTimeMs: number,
    seq: number
  ): RemoteSample {
    let flags = 0;
    if (p.isBraking) flags |= CAR_FLAG_BRAKING;
    if (p.isHarvesting) flags |= CAR_FLAG_HARVESTING;
    if (p.isNitro) flags |= CAR_FLAG_NITRO;
    if (p.isOffTrack) flags |= CAR_FLAG_OFFTRACK;
    if (p.isScrapingWall) flags |= CAR_FLAG_SCRAPING;
    if (p.finished) flags |= CAR_FLAG_FINISHED;

    return {
      time: localTime,
      senderTimeMs,
      seq,
      x: p.x,
      y: p.y ?? 0,
      z: p.z,
      yaw: p.yaw,
      vx: p.vx,
      vz: p.vz,
      omega: p.omega ?? 0,
      speed: p.speed,
      steerAngle: p.steerAngle,
      slope: p.slope ?? 0,
      bank: p.bank ?? 0,
      nitroAmount: p.nitroAmount,
      flags,
      lap: p.lap,
      rank: p.rank,
      finishTimeMs: p.finishTimeMs,
    };
  }

  private syncFullRemoteStates(players: PlayerState[], phase?: RacePhase): void {
    const now = performance.now();
    const seen = new Set<string>();
    const forceSnap = phase === 'lobby' || phase === 'countdown';
    for (const p of players) {
      if (p.id === this.playerId) continue;
      seen.add(p.id);
      const existing = this.remoteCars.get(p.id);
      const sample = this.createSampleFromPlayer(p, now, now, existing ? existing.lastSeq : -1);
      if (!existing) {
        this.remoteCars.set(p.id, {
          display: { ...p },
          samples: [sample],
          lastSeq: -1,
          hasClockSync: false,
          clockOffsetMs: 0,
          lastRecvMs: now,
          jitterMs: 6,
          interpDelayMs: BASE_INTERP_DELAY_MS,
          localHitLockUntil: 0,
          errX: 0,
          errZ: 0,
          errYaw: 0,
          wasLocked: false,
          wasExtrapolating: false,
        });
      } else {
        existing.display.name = p.name;
        existing.display.color = p.color;
        existing.display.isHost = p.isHost;
        existing.display.isBot = p.isBot;
        existing.display.ready = p.ready;
        existing.display.gridIndex = p.gridIndex;
        const jumpDist = Math.hypot(p.x - existing.display.x, p.z - existing.display.z);
        if (forceSnap || jumpDist > 12) {
          existing.display = { ...p };
          existing.samples = [sample];
          existing.hasClockSync = false;
          existing.errX = 0;
          existing.errZ = 0;
          existing.errYaw = 0;
        }
      }
    }

    for (const id of Array.from(this.remoteCars.keys())) {
      if (!seen.has(id)) {
        this.remoteCars.delete(id);
      }
    }
  }

  private ingestCompactSnapshot(encoded: CompactWorldPlayer[]): PlayerState[] {
    const now = performance.now();
    const seen = new Set<string>();
    const playersOut: PlayerState[] = [];

    for (const row of encoded) {
      const hasTimestamp = row.length >= 19;
      const id = row[0];
      const seq = row[1];
      const senderTimeMs = hasTimestamp ? row[2] : now;
      const o = hasTimestamp ? 1 : 0;
      const x = row[2 + o] as number;
      const y = row[3 + o] as number;
      const z = row[4 + o] as number;
      const yaw = row[5 + o] as number;
      const vx = row[6 + o] as number;
      const vz = row[7 + o] as number;
      const omega = row[8 + o] as number;
      const speed = row[9 + o] as number;
      const steerAngle = row[10 + o] as number;
      const slope = row[11 + o] as number;
      const bank = row[12 + o] as number;
      const nitroAmount = row[13 + o] as number;
      const flags = row[14 + o] as number;
      const lap = row[15 + o] as number;
      const rank = row[16 + o] as number;
      const rawFinish = row[17 + o] as number;
      const finishTimeMs = rawFinish < 0 ? null : rawFinish;

      if (!Number.isFinite(x) || !Number.isFinite(z)) continue;

      seen.add(id);

      const meta = this.playerMeta.get(id);
      let full = this.snapshotPlayers.get(id);
      if (!full) {
        full = {
          id,
          name: meta?.name ?? id,
          color: meta?.color ?? '#00a8ff',
          isHost: meta?.isHost ?? false,
          isBot: meta?.isBot ?? false,
          ready: meta?.ready ?? true,
          gridIndex: meta?.gridIndex ?? 0,
          x,
          y,
          z,
          yaw,
          slope,
          bank,
          vx,
          vz,
          omega,
          speed,
          steerAngle,
          wheelSpin: 0,
          isBraking: false,
          isHarvesting: false,
          isUndersteering: false,
          isAquaplaning: false,
          isOffTrack: false,
          isScrapingWall: false,
          isDrifting: false,
          isNitro: false,
          nitroAmount,
          longG: 0,
          latG: 0,
          lap,
          checkpoint: 0,
          totalProgress: 0,
          finished: false,
          finishTimeMs,
          rank,
        };
        this.snapshotPlayers.set(id, full);
      }

      if (meta) {
        full.name = meta.name;
        full.color = meta.color;
        full.isHost = meta.isHost;
        full.isBot = meta.isBot;
        full.ready = meta.ready;
        full.gridIndex = meta.gridIndex;
      }
      full.x = x;
      full.y = y;
      full.z = z;
      full.yaw = yaw;
      full.vx = vx;
      full.vz = vz;
      full.omega = omega;
      full.speed = speed;
      full.steerAngle = steerAngle;
      full.slope = slope;
      full.bank = bank;
      full.nitroAmount = nitroAmount;
      full.isBraking = (flags & CAR_FLAG_BRAKING) !== 0;
      full.isHarvesting = (flags & CAR_FLAG_HARVESTING) !== 0;
      full.isNitro = (flags & CAR_FLAG_NITRO) !== 0;
      full.isOffTrack = (flags & CAR_FLAG_OFFTRACK) !== 0;
      full.isScrapingWall = (flags & CAR_FLAG_SCRAPING) !== 0;
      full.finished = (flags & CAR_FLAG_FINISHED) !== 0;
      full.lap = lap;
      full.rank = rank;
      full.finishTimeMs = finishTimeMs;

      playersOut.push(full);

      if (id === this.playerId) continue;

      let entry = this.remoteCars.get(id);
      if (!entry) {
        const initSample: RemoteSample = {
          time: now,
          senderTimeMs,
          seq,
          x,
          y,
          z,
          yaw,
          vx,
          vz,
          omega,
          speed,
          steerAngle,
          slope,
          bank,
          nitroAmount,
          flags,
          lap,
          rank,
          finishTimeMs,
        };
        entry = {
          display: { ...full },
          samples: [initSample],
          lastSeq: seq,
          hasClockSync: true,
          clockOffsetMs: now - senderTimeMs,
          lastRecvMs: now,
          jitterMs: 6,
          interpDelayMs: BASE_INTERP_DELAY_MS,
          localHitLockUntil: 0,
          errX: 0,
          errZ: 0,
          errYaw: 0,
          wasLocked: false,
          wasExtrapolating: false,
        };
        this.remoteCars.set(id, entry);
        continue;
      }

      // Always keep non-kinematic race metadata fresh immediately
      entry.display.name = full.name;
      entry.display.color = full.color;
      entry.display.isHost = full.isHost;
      entry.display.isBot = full.isBot;
      entry.display.lap = lap;
      entry.display.rank = rank;
      entry.display.finished = full.finished;
      entry.display.finishTimeMs = finishTimeMs;

      // Ignore stale pre-collision snapshots while our car_impulse is in flight
      if (now < entry.localHitLockUntil) {
        continue;
      }

      // Ignore duplicate server ticks where this player didn't produce a newer state
      if (seq === entry.lastSeq) {
        continue;
      }
      entry.lastSeq = seq;

      // Map sender's uniform simulation clock into local time -> eliminates Wi-Fi slow-down/teleport jitter!
      const observedOffset = now - senderTimeMs;
      const clockDomainJumped =
        !entry.hasClockSync || Math.abs(observedOffset - entry.clockOffsetMs) > 600;

      if (clockDomainJumped) {
        entry.clockOffsetMs = observedOffset;
        entry.hasClockSync = true;
      } else {
        // Faster packets reveal true minimum latency; delayed packets shouldn't drag the clock!
        const offsetAlpha = observedOffset < entry.clockOffsetMs ? 0.14 : 0.025;
        entry.clockOffsetMs += (observedOffset - entry.clockOffsetMs) * offsetAlpha;
      }

      let mappedTime = senderTimeMs + entry.clockOffsetMs;
      const prevLatest = entry.samples[entry.samples.length - 1];

      // Adapt this car's interpolation delay to its real arrival jitter
      if (prevLatest && !clockDomainJumped) {
        const expectedDelta = senderTimeMs - prevLatest.senderTimeMs;
        const actualDelta = now - entry.lastRecvMs;
        if (expectedDelta > 5 && expectedDelta < 400 && actualDelta >= 0 && actualDelta < 500) {
          const sampleJitter = Math.min(180, Math.abs(actualDelta - expectedDelta));
          const jAlpha = sampleJitter > entry.jitterMs ? 0.28 : 0.04;
          entry.jitterMs += (sampleJitter - entry.jitterMs) * jAlpha;
          const targetDelay = Math.max(
            MIN_INTERP_DELAY_MS,
            Math.min(MAX_INTERP_DELAY_MS, BASE_INTERP_DELAY_MS + entry.jitterMs * 1.35)
          );
          entry.interpDelayMs += (targetDelay - entry.interpDelayMs) * 0.08;
        }
      }
      entry.lastRecvMs = now;

      if (prevLatest && !clockDomainJumped && mappedTime <= prevLatest.time) {
        mappedTime = prevLatest.time + 1;
      }

      const sample: RemoteSample = {
        time: mappedTime,
        senderTimeMs,
        seq,
        x,
        y,
        z,
        yaw,
        vx,
        vz,
        omega,
        speed,
        steerAngle,
        slope,
        bank,
        nitroAmount,
        flags,
        lap,
        rank,
        finishTimeMs,
      };

      const jumpDist = prevLatest
        ? Math.hypot(x - prevLatest.x, z - prevLatest.z)
        : 0;
      const idleGap = prevLatest ? now - prevLatest.time > 1000 : false;

      if (jumpDist > 25) {
        entry.samples = [sample];
        entry.display.x = x;
        entry.display.y = y;
        entry.display.z = z;
        entry.display.yaw = yaw;
        entry.errX = 0;
        entry.errZ = 0;
        entry.errYaw = 0;
        continue;
      }

      if (clockDomainJumped || idleGap) {
        entry.samples = [sample];
        continue;
      }

      entry.samples.push(sample);
      if (entry.samples.length > MAX_SAMPLES_PER_CAR) {
        entry.samples.shift();
      }
    }

    for (const id of Array.from(this.remoteCars.keys())) {
      if (!seen.has(id)) {
        this.remoteCars.delete(id);
      }
    }

    return playersOut;
  }

  private ingestLegacySnapshot(players: PlayerState[]): void {
    const now = performance.now();
    const seen = new Set<string>();
    for (const p of players) {
      if (p.id === this.playerId) continue;
      seen.add(p.id);
      let entry = this.remoteCars.get(p.id);
      const sample = this.createSampleFromPlayer(p, now, now, (entry?.lastSeq ?? 0) + 1);
      if (!entry) {
        this.remoteCars.set(p.id, {
          display: { ...p },
          samples: [sample],
          lastSeq: 1,
          hasClockSync: false,
          clockOffsetMs: 0,
          lastRecvMs: now,
          jitterMs: 8,
          interpDelayMs: BASE_INTERP_DELAY_MS,
          localHitLockUntil: 0,
          errX: 0,
          errZ: 0,
          errYaw: 0,
          wasLocked: false,
          wasExtrapolating: false,
        });
        continue;
      }
      entry.display.lap = p.lap;
      entry.display.rank = p.rank;
      entry.display.finished = p.finished;
      entry.display.finishTimeMs = p.finishTimeMs;
      if (now < entry.localHitLockUntil) continue;
      entry.lastSeq += 1;
      entry.samples.push(sample);
      if (entry.samples.length > MAX_SAMPLES_PER_CAR) {
        entry.samples.shift();
      }
    }
    for (const id of Array.from(this.remoteCars.keys())) {
      if (!seen.has(id)) this.remoteCars.delete(id);
    }
  }

  /**
   * Immediately applies the exact Newton's 3rd Law reaction (deltaB) to the struck remote
   * car locally at 0ms latency so:
   *  1. The struck car visibly flies/spins immediately on impact.
   *  2. Both cars separate on Frame 1 -> zero multi-frame bounce-back into reverse!
   */
  public applyPredictiveHit(ev: CarImpulseEvent): void {
    const entry = this.remoteCars.get(ev.targetId);
    if (!entry) return;

    const d = entry.display;
    d.x += ev.pushX;
    d.z += ev.pushZ;
    d.vx += ev.dvx;
    d.vz += ev.dvz;
    d.omega = Math.max(-4.5, Math.min(4.5, (d.omega ?? 0) + ev.dOmega));
    const fx = Math.sin(d.yaw);
    const fz = Math.cos(d.yaw);
    d.speed = d.vx * fx + d.vz * fz;

    // Clear pre-hit snapshots so we seamlessly resume from post-hit server state
    entry.samples.length = 0;
    entry.errX = 0;
    entry.errZ = 0;
    entry.errYaw = 0;
    entry.wasLocked = true;

    // Scale lock window dynamically with live RTT
    const lockMs = Math.max(95, Math.min(220, this.rttMs + 55));
    entry.localHitLockUntil = performance.now() + lockMs;
  }

  /**
   * Clock-synchronized Cubic Hermite interpolation + bounded dead-reckoning at display refresh rate.
   * Plays back each car along its exact sender simulation clock so Wi-Fi jitter never causes
   * slow-down/speed-up bursts or backward snaps!
   */
  public interpolateRemotes(dt: number): PlayerState[] {
    const now = performance.now();
    const errDecay = Math.exp(-dt * 12);

    this.reusableRemoteList.length = 0;

    for (const entry of this.remoteCars.values()) {
      const d = entry.display;
      const renderTime = now - entry.interpDelayMs;

      // During local predictive hit lock, advance display directly with post-impact momentum
      if (now < entry.localHitLockUntil) {
        d.x += d.vx * dt;
        d.z += d.vz * dt;
        d.yaw += (d.omega ?? 0) * dt;
        d.wheelSpin += (d.speed * dt) / CAR_WHEEL_RADIUS;
        this.reusableRemoteList.push(d);
        continue;
      }

      const samples = entry.samples;
      if (samples.length === 0) {
        d.x += d.vx * dt;
        d.z += d.vz * dt;
        d.yaw += (d.omega ?? 0) * dt;
        d.wheelSpin += (d.speed * dt) / CAR_WHEEL_RADIUS;
        this.reusableRemoteList.push(d);
        continue;
      }

      // Drop old snapshots well behind renderTime (keep at least 2 for interpolation bracket)
      while (samples.length > 2 && samples[1].time <= renderTime) {
        samples.shift();
      }

      let tx: number;
      let ty: number;
      let tz: number;
      let tyaw: number;
      let tvx: number;
      let tvz: number;
      let tomega: number;
      let tspeed: number;
      let tsteer: number;
      let tslope: number;
      let tbank: number;
      let latestMeta: RemoteSample;

      const lastIdx = samples.length - 1;
      const latest = samples[lastIdx];
      let isExtrapolating = false;

      if (samples.length >= 2 && renderTime <= latest.time) {
        // Find the bracket [a, b] around renderTime
        let a = samples[0];
        let b = samples[1];
        for (let i = 0; i < lastIdx; i++) {
          if (samples[i].time <= renderTime && renderTime <= samples[i + 1].time) {
            a = samples[i];
            b = samples[i + 1];
            break;
          }
        }
        latestMeta = b;

        const spanMs = Math.max(1, b.time - a.time);
        const u = Math.max(0, Math.min(1, (renderTime - a.time) / spanMs));
        const dtSec = spanMs / 1000;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const dist = Math.hypot(dx, dz);
        const m0x = a.vx * dtSec;
        const m0z = a.vz * dtSec;
        const m1x = b.vx * dtSec;
        const m1z = b.vz * dtSec;
        const tangentLimit = dist * 0.55 + 0.6;
        const tangentsSafe =
          dtSec <= 0.22 &&
          Math.hypot(m0x - dx, m0z - dz) <= tangentLimit &&
          Math.hypot(m1x - dx, m1z - dz) <= tangentLimit;

        if (tangentsSafe) {
          // Monotonic C1-continuous Cubic Hermite spline follows curved racing arcs smoothly
          const u2 = u * u;
          const u3 = u2 * u;
          const h00 = 2 * u3 - 3 * u2 + 1;
          const h10 = u3 - 2 * u2 + u;
          const h01 = -2 * u3 + 3 * u2;
          const h11 = u3 - u2;
          tx = h00 * a.x + h10 * m0x + h01 * b.x + h11 * m1x;
          tz = h00 * a.z + h10 * m0z + h01 * b.z + h11 * m1z;
        } else {
          // Safe linear fallback on sharp crash impulse or large packet gap (never overshoots!)
          tx = a.x + dx * u;
          tz = a.z + dz * u;
        }

        ty = a.y + (b.y - a.y) * u;
        tyaw = lerpAngle(a.yaw, b.yaw, u);
        tvx = a.vx + (b.vx - a.vx) * u;
        tvz = a.vz + (b.vz - a.vz) * u;
        tomega = a.omega + (b.omega - a.omega) * u;
        tspeed = a.speed + (b.speed - a.speed) * u;
        tsteer = a.steerAngle + (b.steerAngle - a.steerAngle) * u;
        tslope = a.slope + (b.slope - a.slope) * u;
        tbank = a.bank + (b.bank - a.bank) * u;
      } else if (renderTime > latest.time) {
        // Bounded dead reckoning when a Wi-Fi packet arrives late
        isExtrapolating = true;
        latestMeta = latest;
        const rawExtrap = Math.min(MAX_EXTRAPOLATION_SEC, (renderTime - latest.time) / 1000);
        const effDt = rawExtrap <= 0.07 ? rawExtrap : 0.07 + (rawExtrap - 0.07) * 0.45;
        tx = latest.x + latest.vx * effDt;
        tz = latest.z + latest.vz * effDt;
        ty = latest.y;
        tyaw = latest.yaw + latest.omega * effDt;
        tvx = latest.vx;
        tvz = latest.vz;
        tomega = latest.omega;
        tspeed = latest.speed;
        tsteer = latest.steerAngle;
        tslope = latest.slope;
        tbank = latest.bank;
      } else {
        // Only 1 sample available (or renderTime precedes first sample)
        const s0 = samples[0];
        latestMeta = s0;
        tx = s0.x;
        ty = s0.y;
        tz = s0.z;
        tyaw = s0.yaw;
        tvx = s0.vx;
        tvz = s0.vz;
        tomega = s0.omega;
        tspeed = s0.speed;
        tsteer = s0.steerAngle;
        tslope = s0.slope;
        tbank = s0.bank;
      }

      // Smoothly absorb any discontinuity when resuming from predictive hit lock or Wi-Fi extrapolation
      if (entry.wasLocked || (entry.wasExtrapolating && !isExtrapolating)) {
        const dx = d.x - tx;
        const dz = d.z - tz;
        if (Math.hypot(dx, dz) < 12) {
          entry.errX = dx;
          entry.errZ = dz;
          entry.errYaw = wrapAngleDiff(d.yaw - tyaw);
        }
      }
      entry.wasLocked = false;
      entry.wasExtrapolating = isExtrapolating;

      // Decay residual visual error offset smoothly to zero (zero steady-state lag!)
      entry.errX *= errDecay;
      entry.errZ *= errDecay;
      entry.errYaw *= errDecay;
      if (Math.abs(entry.errX) < 0.002) entry.errX = 0;
      if (Math.abs(entry.errZ) < 0.002) entry.errZ = 0;
      if (Math.abs(entry.errYaw) < 0.001) entry.errYaw = 0;

      d.x = tx + entry.errX;
      d.y = ty;
      d.z = tz + entry.errZ;
      d.yaw = tyaw + entry.errYaw;
      d.slope = tslope;
      d.bank = tbank;
      d.vx = tvx;
      d.vz = tvz;
      d.omega = tomega;
      d.speed = tspeed;
      d.steerAngle = tsteer;
      d.wheelSpin += (tspeed * dt) / CAR_WHEEL_RADIUS;

      const flags = latestMeta.flags;
      d.isBraking = (flags & CAR_FLAG_BRAKING) !== 0;
      d.isHarvesting = (flags & CAR_FLAG_HARVESTING) !== 0;
      d.isNitro = (flags & CAR_FLAG_NITRO) !== 0;
      d.isOffTrack = (flags & CAR_FLAG_OFFTRACK) !== 0;
      d.isScrapingWall = (flags & CAR_FLAG_SCRAPING) !== 0;
      d.finished = (flags & CAR_FLAG_FINISHED) !== 0;
      d.nitroAmount = latestMeta.nitroAmount;
      d.lap = latestMeta.lap;
      d.rank = latestMeta.rank;
      d.finishTimeMs = latestMeta.finishTimeMs;

      this.reusableRemoteList.push(d);
    }

    return this.reusableRemoteList;
  }

  public send(msg: ClientToServerMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  public sendState(state: ClientStatePayload, sampleTimeMs: number): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    // Don't pile up stale outgoing state updates if the local Wi-Fi link momentarily stalls
    if (this.ws.bufferedAmount > 8192) return;

    let flags = 0;
    if (state.isBraking) flags |= CAR_FLAG_BRAKING;
    if (state.isHarvesting) flags |= CAR_FLAG_HARVESTING;
    if (state.isNitro) flags |= CAR_FLAG_NITRO;
    if (state.isOffTrack) flags |= CAR_FLAG_OFFTRACK;
    if (state.isScrapingWall) flags |= CAR_FLAG_SCRAPING;
    if (state.finished) flags |= CAR_FLAG_FINISHED;

    const compact: CompactClientState = [
      ++this.sendSeq,
      Math.round(sampleTimeMs),
      r2(state.x),
      r2(state.y),
      r2(state.z),
      r3(state.yaw),
      r2(state.vx),
      r2(state.vz),
      r2(state.omega),
      r2(state.speed),
      r2(state.steerAngle),
      r3(state.slope),
      r3(state.bank),
      Math.round(state.nitroAmount),
      flags,
      state.lap,
      state.checkpoint,
      r3(state.totalProgress),
      state.finishTimeMs === null ? -1 : Math.round(state.finishTimeMs),
    ];

    this.ws.send(JSON.stringify({ type: 'state_update', s: compact }));
  }
}
