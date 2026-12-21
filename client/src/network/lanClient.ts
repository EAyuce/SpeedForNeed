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
  type CompactWorldPlayer,
  type PlayerState,
  type RaceConfig,
  type RacePhase,
  type ServerToClientMessage,
} from '../../../shared/types';
import {
  BIN_PLAYER_RELAY,
  BIN_WORLD_SNAPSHOT,
  CLIENT_STATE_BYTES,
  codeToPhase,
  decodePlayerRelayBinary,
  encodeClientStateBinary,
  packCarFlags,
  readSnapshotRecord,
  SNAPSHOT_HEADER_BYTES,
  SNAPSHOT_RECORD_BYTES,
  type BinaryClientStateInput,
  type BinaryPlayerRecord,
} from '../../../shared/netProtocol';
import { CAR_WHEEL_RADIUS } from '../../../shared/physicsCollision';

interface PlayerStaticMeta {
  id: string;
  netId: number;
  name: string;
  color: string;
  isHost: boolean;
  isBot: boolean;
  isSpectator: boolean;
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
  samplePool: RemoteSample[];
  lastSeq: number;
  /** Maps this car's sender simulation clock into local performance.now() space */
  hasClockSync: boolean;
  clockOffsetMs: number;
  lastRecvMs: number;
  jitterMs: number;
  interpDelayMs: number;
  /** Brief window after a local predictive collision push so stale pre-hit server snapshots don't snap it back */
  localHitLockUntil: number;
  /** Visual error offsets decayed exponentially after collisions / late packets */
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

function createEmptySample(): RemoteSample {
  return {
    time: 0,
    senderTimeMs: 0,
    seq: 0,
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
    finishTimeMs: null,
  };
}

// Tuned for 60 Hz instant-relay binary LAN racing (~28-34ms on clean LAN, gracefully adapts on noisy Wi-Fi!)
const MAX_SAMPLES_PER_CAR = 14;
const MIN_INTERP_DELAY_MS = 22;
const BASE_INTERP_DELAY_MS = 30;
const MAX_INTERP_DELAY_MS = 125;
const MAX_EXTRAPOLATION_SEC = 0.12;

export class LanClient {
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private readonly callbacks: NetworkCallbacks;
  private readonly playerMeta = new Map<string, PlayerStaticMeta>();
  private readonly netIdToPlayerId = new Map<number, string>();
  private readonly snapshotPlayers = new Map<string, PlayerState>();
  private readonly reusableRemoteList: PlayerState[] = [];
  private readonly reusableSnapshotList: PlayerState[] = [];
  private readonly seenScratch = new Set<string>();

  // Pre-allocated zero-GC binary send & decode buffers
  private readonly sendBuf = new ArrayBuffer(CLIENT_STATE_BYTES);
  private readonly sendView = new DataView(this.sendBuf);
  private readonly sendScratch: BinaryClientStateInput = {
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
  private readonly recvRecordScratch: BinaryPlayerRecord = {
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

  private sendSeq = 0;

  public rttMs = 4;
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
      this.ws.binaryType = 'arraybuffer';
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
      // Ultra-fast zero-JSON binary packet path (60 Hz instant relay + snapshots)
      if (ev.data instanceof ArrayBuffer) {
        this.handleBinaryMessage(ev.data);
        return;
      }

      let msg: ServerToClientMessage;
      try {
        msg = JSON.parse(String(ev.data)) as ServerToClientMessage;
      } catch {
        return;
      }

      switch (msg.type) {
        case 'pong': {
          const sampleRtt = Math.max(0.5, Math.min(500, performance.now() - msg.t));
          this.rttMs = this.rttMs * 0.72 + sampleRtt * 0.28;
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

  private handleBinaryMessage(buffer: ArrayBuffer): void {
    if (buffer.byteLength < 4) return;
    const view = new DataView(buffer);
    const opcode = view.getUint8(0);

    if (opcode === BIN_PLAYER_RELAY) {
      if (decodePlayerRelayBinary(view, this.recvRecordScratch)) {
        const rec = this.recvRecordScratch;
        const id = this.netIdToPlayerId.get(rec.netId);
        if (!id || id === this.playerId) return;
        this.ingestSingleRecord(id, rec, performance.now(), false);
      }
      return;
    }

    if (opcode === BIN_WORLD_SNAPSHOT) {
      if (buffer.byteLength < SNAPSHOT_HEADER_BYTES) return;
      const phase = codeToPhase(view.getUint8(1));
      const countdown = view.getUint8(2);
      const count = view.getUint8(3);
      const elapsedMs = view.getUint32(4, true);
      const expectedBytes = SNAPSHOT_HEADER_BYTES + count * SNAPSHOT_RECORD_BYTES;
      if (buffer.byteLength < expectedBytes) return;

      const now = performance.now();
      this.seenScratch.clear();
      this.reusableSnapshotList.length = 0;

      for (let i = 0; i < count; i++) {
        readSnapshotRecord(view, i, this.recvRecordScratch);
        const rec = this.recvRecordScratch;
        const id = this.netIdToPlayerId.get(rec.netId);
        if (!id) continue;
        this.seenScratch.add(id);
        const full = this.ingestSingleRecord(id, rec, now, true);
        if (full) {
          this.reusableSnapshotList.push(full);
        }
      }

      for (const id of this.remoteCars.keys()) {
        if (!this.seenScratch.has(id)) {
          this.remoteCars.delete(id);
        }
      }

      this.callbacks.onWorldSnapshot(phase, countdown, elapsedMs, this.reusableSnapshotList);
    }
  }

  private allocSample(entry: RemoteCarInterpolated): RemoteSample {
    return entry.samplePool.pop() ?? createEmptySample();
  }

  private recycleSample(entry: RemoteCarInterpolated, s: RemoteSample): void {
    if (entry.samplePool.length < MAX_SAMPLES_PER_CAR + 4) {
      entry.samplePool.push(s);
    }
  }

  private clearSamples(entry: RemoteCarInterpolated): void {
    while (entry.samples.length > 0) {
      this.recycleSample(entry, entry.samples.pop()!);
    }
  }

  private ingestSingleRecord(
    id: string,
    rec: BinaryPlayerRecord,
    now: number,
    hasAuthoritativeFinish: boolean
  ): PlayerState | null {
    if (!Number.isFinite(rec.x) || !Number.isFinite(rec.z)) return null;

    const meta = this.playerMeta.get(id);
    const finishTimeMs = rec.finishTimeMs < 0 ? null : rec.finishTimeMs;
    const flags = rec.flags;

    let full = this.snapshotPlayers.get(id);
    if (!full) {
      full = {
        id,
        netId: rec.netId,
        name: meta?.name ?? id,
        color: meta?.color ?? '#00a8ff',
        isHost: meta?.isHost ?? false,
        isBot: meta?.isBot ?? false,
        isSpectator: meta?.isSpectator ?? false,
        ready: meta?.ready ?? true,
        gridIndex: meta?.gridIndex ?? 0,
        x: rec.x,
        y: rec.y,
        z: rec.z,
        yaw: rec.yaw,
        slope: rec.slope,
        bank: rec.bank,
        vx: rec.vx,
        vz: rec.vz,
        omega: rec.omega,
        speed: rec.speed,
        steerAngle: rec.steerAngle,
        wheelSpin: 0,
        isBraking: false,
        isHarvesting: false,
        isUndersteering: false,
        isAquaplaning: false,
        isOffTrack: false,
        isScrapingWall: false,
        isDrifting: false,
        isNitro: false,
        nitroAmount: rec.nitroAmount,
        longG: 0,
        latG: 0,
        lap: rec.lap,
        checkpoint: 0,
        totalProgress: 0,
        finished: false,
        finishTimeMs,
        rank: rec.rank,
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

    full.x = rec.x;
    full.y = rec.y;
    full.z = rec.z;
    full.yaw = rec.yaw;
    full.vx = rec.vx;
    full.vz = rec.vz;
    full.omega = rec.omega;
    full.speed = rec.speed;
    full.steerAngle = rec.steerAngle;
    full.slope = rec.slope;
    full.bank = rec.bank;
    full.nitroAmount = rec.nitroAmount;
    full.isBraking = (flags & CAR_FLAG_BRAKING) !== 0;
    full.isHarvesting = (flags & CAR_FLAG_HARVESTING) !== 0;
    full.isNitro = (flags & CAR_FLAG_NITRO) !== 0;
    full.isOffTrack = (flags & CAR_FLAG_OFFTRACK) !== 0;
    full.isScrapingWall = (flags & CAR_FLAG_SCRAPING) !== 0;
    full.finished = (flags & CAR_FLAG_FINISHED) !== 0;
    full.lap = rec.lap;
    full.rank = rec.rank;
    if (hasAuthoritativeFinish) {
      full.finishTimeMs = finishTimeMs;
    }

    if (id === this.playerId) return full;

    let entry = this.remoteCars.get(id);
    if (!entry) {
      const initSample = createEmptySample();
      this.fillSample(initSample, now, rec.sampleTimeMs, rec, full.finishTimeMs);
      entry = {
        display: { ...full },
        samples: [initSample],
        samplePool: [],
        lastSeq: rec.seq,
        hasClockSync: true,
        clockOffsetMs: now - rec.sampleTimeMs,
        lastRecvMs: now,
        jitterMs: 3,
        interpDelayMs: BASE_INTERP_DELAY_MS,
        localHitLockUntil: 0,
        errX: 0,
        errZ: 0,
        errYaw: 0,
        wasLocked: false,
        wasExtrapolating: false,
      };
      this.remoteCars.set(id, entry);
      return full;
    }

    // Keep race standings & lap metadata fresh immediately
    entry.display.name = full.name;
    entry.display.color = full.color;
    entry.display.isHost = full.isHost;
    entry.display.isBot = full.isBot;
    entry.display.lap = rec.lap;
    entry.display.rank = rec.rank;
    entry.display.finished = full.finished;
    if (hasAuthoritativeFinish) {
      entry.display.finishTimeMs = full.finishTimeMs;
    }

    // Ignore stale pre-collision snapshots while our predictive impulse is in flight
    if (now < entry.localHitLockUntil) {
      return full;
    }

    // Ignore duplicate or out-of-order seqs (e.g. world_snapshot echoing an already-relayed human packet!)
    if (rec.seq <= entry.lastSeq && entry.lastSeq - rec.seq < 10000) {
      return full;
    }
    entry.lastSeq = rec.seq;

    // Smooth deadband clock synchronization -> rock-steady 1.000x playback with zero rubberbanding!
    const observedOffset = now - rec.sampleTimeMs;
    const offsetDiff = observedOffset - entry.clockOffsetMs;
    const clockDomainJumped = !entry.hasClockSync || Math.abs(offsetDiff) > 500;

    if (clockDomainJumped) {
      entry.clockOffsetMs = observedOffset;
      entry.hasClockSync = true;
    } else if (Math.abs(offsetDiff) > 1.5) {
      // Asymmetric gentle tracking: fast packets pull clock slightly earlier, delayed packets don't drag it
      const offsetAlpha = offsetDiff < 0 ? 0.065 : 0.015;
      entry.clockOffsetMs += offsetDiff * offsetAlpha;
    }

    let mappedTime = rec.sampleTimeMs + entry.clockOffsetMs;
    const prevLatest = entry.samples.length > 0 ? entry.samples[entry.samples.length - 1] : null;

    // Adapt this car's interpolation delay tightly to real LAN/Wi-Fi arrival jitter
    if (prevLatest && !clockDomainJumped) {
      const expectedDelta = rec.sampleTimeMs - prevLatest.senderTimeMs;
      const actualDelta = now - entry.lastRecvMs;
      if (expectedDelta > 4 && expectedDelta < 300 && actualDelta >= 0 && actualDelta < 400) {
        const sampleJitter = Math.min(120, Math.abs(actualDelta - expectedDelta));
        const jAlpha = sampleJitter > entry.jitterMs ? 0.24 : 0.035;
        entry.jitterMs += (sampleJitter - entry.jitterMs) * jAlpha;
        const targetDelay = Math.max(
          MIN_INTERP_DELAY_MS,
          Math.min(MAX_INTERP_DELAY_MS, BASE_INTERP_DELAY_MS + entry.jitterMs * 1.9)
        );
        entry.interpDelayMs += (targetDelay - entry.interpDelayMs) * 0.08;
      }
    }
    entry.lastRecvMs = now;

    if (prevLatest && !clockDomainJumped && mappedTime <= prevLatest.time) {
      mappedTime = prevLatest.time + 0.5;
    }

    const jumpDist = prevLatest
      ? Math.hypot(rec.x - prevLatest.x, rec.z - prevLatest.z)
      : 0;
    const idleGap = prevLatest ? now - prevLatest.time > 900 : false;

    if (jumpDist > 25) {
      this.clearSamples(entry);
      const s = this.allocSample(entry);
      this.fillSample(s, mappedTime, rec.sampleTimeMs, rec, full.finishTimeMs);
      entry.samples.push(s);
      entry.display.x = rec.x;
      entry.display.y = rec.y;
      entry.display.z = rec.z;
      entry.display.yaw = rec.yaw;
      entry.errX = 0;
      entry.errZ = 0;
      entry.errYaw = 0;
      return full;
    }

    if (clockDomainJumped || idleGap) {
      this.clearSamples(entry);
    }

    const sample = this.allocSample(entry);
    this.fillSample(sample, mappedTime, rec.sampleTimeMs, rec, full.finishTimeMs);
    entry.samples.push(sample);
    if (entry.samples.length > MAX_SAMPLES_PER_CAR) {
      this.recycleSample(entry, entry.samples.shift()!);
    }

    return full;
  }

  private fillSample(
    out: RemoteSample,
    localTime: number,
    senderTimeMs: number,
    rec: BinaryPlayerRecord,
    finishTimeMs: number | null
  ): void {
    out.time = localTime;
    out.senderTimeMs = senderTimeMs;
    out.seq = rec.seq;
    out.x = rec.x;
    out.y = rec.y;
    out.z = rec.z;
    out.yaw = rec.yaw;
    out.vx = rec.vx;
    out.vz = rec.vz;
    out.omega = rec.omega;
    out.speed = rec.speed;
    out.steerAngle = rec.steerAngle;
    out.slope = rec.slope;
    out.bank = rec.bank;
    out.nitroAmount = rec.nitroAmount;
    out.flags = rec.flags;
    out.lap = rec.lap;
    out.rank = rec.rank;
    out.finishTimeMs = finishTimeMs;
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    this.send({ type: 'ping', t: performance.now() });
    this.pingTimer = window.setInterval(() => {
      this.send({ type: 'ping', t: performance.now() });
    }, 1500);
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
    }, 1500);
  }

  private cacheStaticMeta(players: PlayerState[]): void {
    this.seenScratch.clear();
    this.netIdToPlayerId.clear();
    for (const p of players) {
      this.seenScratch.add(p.id);
      const netId = p.netId ?? 0;
      if (netId > 0) {
        this.netIdToPlayerId.set(netId, p.id);
      }
      this.playerMeta.set(p.id, {
        id: p.id,
        netId,
        name: p.name,
        color: p.color,
        isHost: p.isHost,
        isBot: p.isBot,
        isSpectator: Boolean(p.isSpectator),
        ready: p.ready,
        gridIndex: p.gridIndex,
      });
      this.snapshotPlayers.set(p.id, { ...p });
    }
    for (const id of Array.from(this.playerMeta.keys())) {
      if (!this.seenScratch.has(id)) {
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
    const s = createEmptySample();
    s.time = localTime;
    s.senderTimeMs = senderTimeMs;
    s.seq = seq;
    s.x = p.x;
    s.y = p.y ?? 0;
    s.z = p.z;
    s.yaw = p.yaw;
    s.vx = p.vx;
    s.vz = p.vz;
    s.omega = p.omega ?? 0;
    s.speed = p.speed;
    s.steerAngle = p.steerAngle;
    s.slope = p.slope ?? 0;
    s.bank = p.bank ?? 0;
    s.nitroAmount = p.nitroAmount;
    s.flags = packCarFlags(p);
    s.lap = p.lap;
    s.rank = p.rank;
    s.finishTimeMs = p.finishTimeMs;
    return s;
  }

  private syncFullRemoteStates(players: PlayerState[], phase?: RacePhase): void {
    const now = performance.now();
    this.seenScratch.clear();
    const forceSnap = phase === 'lobby' || phase === 'countdown';
    for (const p of players) {
      if (p.id === this.playerId || p.isSpectator) continue;
      this.seenScratch.add(p.id);
      const existing = this.remoteCars.get(p.id);
      const sample = this.createSampleFromPlayer(p, now, now, existing ? existing.lastSeq : 0);
      if (!existing) {
        this.remoteCars.set(p.id, {
          display: { ...p },
          samples: [sample],
          samplePool: [],
          lastSeq: 0,
          hasClockSync: false,
          clockOffsetMs: 0,
          lastRecvMs: now,
          jitterMs: 3,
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
          this.clearSamples(existing);
          existing.samples.push(sample);
          existing.hasClockSync = false;
          existing.errX = 0;
          existing.errZ = 0;
          existing.errYaw = 0;
        }
      }
    }

    for (const id of Array.from(this.remoteCars.keys())) {
      if (!this.seenScratch.has(id)) {
        this.remoteCars.delete(id);
      }
    }
  }

  private ingestCompactSnapshot(encoded: CompactWorldPlayer[]): PlayerState[] {
    const now = performance.now();
    this.seenScratch.clear();
    this.reusableSnapshotList.length = 0;

    for (const row of encoded) {
      const hasTimestamp = row.length >= 19;
      const id = row[0];
      const o = hasTimestamp ? 1 : 0;
      const rec = this.recvRecordScratch;
      rec.netId = this.playerMeta.get(id)?.netId ?? 0;
      rec.seq = row[1];
      rec.sampleTimeMs = hasTimestamp ? row[2] : now;
      rec.x = row[2 + o] as number;
      rec.y = row[3 + o] as number;
      rec.z = row[4 + o] as number;
      rec.yaw = row[5 + o] as number;
      rec.vx = row[6 + o] as number;
      rec.vz = row[7 + o] as number;
      rec.omega = row[8 + o] as number;
      rec.speed = row[9 + o] as number;
      rec.steerAngle = row[10 + o] as number;
      rec.slope = row[11 + o] as number;
      rec.bank = row[12 + o] as number;
      rec.nitroAmount = row[13 + o] as number;
      rec.flags = row[14 + o] as number;
      rec.lap = row[15 + o] as number;
      rec.rank = row[16 + o] as number;
      rec.finishTimeMs = row[17 + o] as number;

      this.seenScratch.add(id);
      const full = this.ingestSingleRecord(id, rec, now, true);
      if (full) {
        this.reusableSnapshotList.push(full);
      }
    }

    for (const id of Array.from(this.remoteCars.keys())) {
      if (!this.seenScratch.has(id)) {
        this.remoteCars.delete(id);
      }
    }

    return this.reusableSnapshotList;
  }

  /**
   * Immediately applies Newton's 3rd Law reaction locally at 0ms latency on collision.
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

    this.clearSamples(entry);
    entry.errX = 0;
    entry.errZ = 0;
    entry.errYaw = 0;
    entry.wasLocked = true;

    const lockMs = Math.max(55, Math.min(150, this.rttMs + 35));
    entry.localHitLockUntil = performance.now() + lockMs;
  }

  /**
   * Clock-synchronized Cubic Hermite interpolation + curved corner dead-reckoning at display refresh rate.
   */
  public interpolateRemotes(dt: number): PlayerState[] {
    const now = performance.now();
    const errDecay = Math.exp(-dt * 15);

    this.reusableRemoteList.length = 0;

    for (const entry of this.remoteCars.values()) {
      const d = entry.display;
      const renderTime = now - entry.interpDelayMs;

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

      while (samples.length > 2 && samples[1].time <= renderTime) {
        this.recycleSample(entry, samples.shift()!);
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
          const u2 = u * u;
          const u3 = u2 * u;
          const h00 = 2 * u3 - 3 * u2 + 1;
          const h10 = u3 - 2 * u2 + u;
          const h01 = -2 * u3 + 3 * u2;
          const h11 = u3 - u2;
          tx = h00 * a.x + h10 * m0x + h01 * b.x + h11 * m1x;
          tz = h00 * a.z + h10 * m0z + h01 * b.z + h11 * m1z;
        } else {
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
        // Curved corner-aware dead reckoning when a Wi-Fi packet arrives slightly late
        isExtrapolating = true;
        latestMeta = latest;
        const rawExtrap = Math.min(MAX_EXTRAPOLATION_SEC, (renderTime - latest.time) / 1000);
        const effDt = rawExtrap <= 0.055 ? rawExtrap : 0.055 + (rawExtrap - 0.055) * 0.45;
        const halfTurn = latest.omega * effDt * 0.5;
        const cosH = Math.cos(halfTurn);
        const sinH = Math.sin(halfTurn);
        const curvedVx = latest.vx * cosH + latest.vz * sinH;
        const curvedVz = -latest.vx * sinH + latest.vz * cosH;
        tx = latest.x + curvedVx * effDt;
        tz = latest.z + curvedVz * effDt;
        ty = latest.y + latest.slope * latest.speed * effDt;
        tyaw = latest.yaw + latest.omega * effDt;
        tvx = curvedVx;
        tvz = curvedVz;
        tomega = latest.omega;
        tspeed = latest.speed;
        tsteer = latest.steerAngle;
        tslope = latest.slope;
        tbank = latest.bank;
      } else {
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

  /**
   * Encodes and transmits local player kinematics in a fixed 72-byte zero-GC binary frame.
   */
  public sendState(state: ClientStatePayload, sampleTimeMs: number): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    if (this.ws.bufferedAmount > 8192) return;

    const s = this.sendScratch;
    s.seq = ++this.sendSeq;
    s.sampleTimeMs = sampleTimeMs;
    s.x = state.x;
    s.y = state.y;
    s.z = state.z;
    s.yaw = state.yaw;
    s.vx = state.vx;
    s.vz = state.vz;
    s.omega = state.omega;
    s.speed = state.speed;
    s.steerAngle = state.steerAngle;
    s.slope = state.slope;
    s.bank = state.bank;
    s.nitroAmount = state.nitroAmount;
    s.flags = packCarFlags(state);
    s.lap = state.lap;
    s.checkpoint = state.checkpoint;
    s.totalProgress = state.totalProgress;
    s.finishTimeMs = state.finishTimeMs === null ? -1 : Math.round(state.finishTimeMs);

    encodeClientStateBinary(this.sendView, s);
    this.ws.send(this.sendBuf);
  }
}
