import type {
  CarImpulseEvent,
  ClientStatePayload,
  ClientToServerMessage,
  CollisionSparkEvent,
  PlayerState,
  RaceConfig,
  RacePhase,
  ServerToClientMessage,
} from '../../../shared/types';
import { CAR_WHEEL_RADIUS } from '../../../shared/physicsCollision';

export interface RemoteCarInterpolated {
  target: PlayerState;
  display: PlayerState;
  /** Brief window after a local predictive collision push so stale pre-hit server snapshots don't snap it back */
  localHitLockUntil: number;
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

function lerpAngle(a: number, b: number, t: number): number {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

export class LanClient {
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private readonly callbacks: NetworkCallbacks;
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
    };

    this.ws.onclose = () => {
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
        case 'welcome':
          this.playerId = msg.playerId;
          this.syncRemoteTargets(msg.players);
          this.callbacks.onWelcome(
            msg.playerId,
            msg.lanUrls,
            msg.config,
            msg.phase,
            msg.players
          );
          break;
        case 'lobby_update':
          this.syncRemoteTargets(msg.players);
          this.callbacks.onLobbyUpdate(
            msg.config,
            msg.phase,
            msg.players,
            msg.countdownValue
          );
          break;
        case 'world_snapshot':
          this.syncRemoteTargets(msg.players);
          this.callbacks.onWorldSnapshot(
            msg.phase,
            msg.countdownValue,
            msg.elapsedMs,
            msg.players
          );
          break;
        case 'collision_spark':
          this.callbacks.onCollisionSpark(msg.event);
          break;
        case 'apply_impulse':
          this.callbacks.onApplyImpulse(msg.event);
          break;
      }
    };
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null) return;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, 2000);
  }

  private syncRemoteTargets(players: PlayerState[]): void {
    const now = performance.now();
    const seen = new Set<string>();
    for (const p of players) {
      if (p.id === this.playerId) continue;
      seen.add(p.id);
      const existing = this.remoteCars.get(p.id);
      if (!existing) {
        this.remoteCars.set(p.id, {
          target: { ...p },
          display: { ...p },
          localHitLockUntil: 0,
        });
      } else {
        // Ignore 1-2 stale pre-collision server snapshots while our car_impulse is in flight (~90ms)
        if (now < existing.localHitLockUntil) {
          existing.target.lap = p.lap;
          existing.target.rank = p.rank;
          existing.target.finished = p.finished;
          existing.target.finishTimeMs = p.finishTimeMs;
          existing.target.totalProgress = p.totalProgress;
          continue;
        }
        // Snap immediately if teleported far (e.g. race reset to grid)
        const jumpDist = Math.hypot(p.x - existing.display.x, p.z - existing.display.z);
        if (jumpDist > 25) {
          existing.display = { ...p };
        }
        existing.target = { ...p };
      }
    }

    for (const id of Array.from(this.remoteCars.keys())) {
      if (!seen.has(id)) {
        this.remoteCars.delete(id);
      }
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

    for (const state of [entry.display, entry.target]) {
      state.x += ev.pushX;
      state.z += ev.pushZ;
      state.vx += ev.dvx;
      state.vz += ev.dvz;
      state.omega = Math.max(-4.5, Math.min(4.5, (state.omega ?? 0) + ev.dOmega));
      const fx = Math.sin(state.yaw);
      const fz = Math.cos(state.yaw);
      state.speed = state.vx * fx + state.vz * fz;
    }
    // Hold predictive motion for ~110ms while server processes car_impulse & sends updated snapshot
    entry.localHitLockUntil = performance.now() + 110;
  }

  /**
   * Smoothly interpolates + velocity-extrapolates (dead reckoning) remote LAN players
   * and server bots at display frame rate so 20 Hz updates look silky smooth at 60-144 FPS.
   */
  public interpolateRemotes(dt: number): PlayerState[] {
    const alpha = 1 - Math.exp(-dt * 14);
    const result: PlayerState[] = [];

    for (const entry of this.remoteCars.values()) {
      const d = entry.display;
      const t = entry.target;

      // Advance target forward slightly with its velocity (dead reckoning between 20 Hz ticks)
      t.x += t.vx * dt;
      t.z += t.vz * dt;
      t.yaw += (t.omega ?? 0) * dt;

      d.x += (t.x - d.x) * alpha;
      d.y = (d.y ?? 0) + ((t.y ?? 0) - (d.y ?? 0)) * alpha;
      d.z += (t.z - d.z) * alpha;
      d.yaw = lerpAngle(d.yaw, t.yaw, alpha);
      d.slope = (d.slope ?? 0) + ((t.slope ?? 0) - (d.slope ?? 0)) * alpha;
      d.bank = (d.bank ?? 0) + ((t.bank ?? 0) - (d.bank ?? 0)) * alpha;
      d.vx = t.vx;
      d.vz = t.vz;
      d.omega = t.omega ?? 0;
      d.speed = t.speed;
      d.steerAngle += (t.steerAngle - d.steerAngle) * alpha;
      d.wheelSpin += (t.speed * dt) / CAR_WHEEL_RADIUS;
      d.isBraking = t.isBraking;
      d.isHarvesting = t.isHarvesting ?? false;
      d.isUndersteering = t.isUndersteering ?? false;
      d.isAquaplaning = t.isAquaplaning ?? false;
      d.isOffTrack = t.isOffTrack ?? false;
      d.isScrapingWall = t.isScrapingWall ?? false;
      d.isDrifting = false;
      d.isNitro = t.isNitro;
      d.nitroAmount = t.nitroAmount;
      d.longG = t.longG ?? 0;
      d.latG = t.latG ?? 0;
      d.name = t.name;
      d.color = t.color;
      d.lap = t.lap;
      d.rank = t.rank;
      d.finished = t.finished;
      d.finishTimeMs = t.finishTimeMs;
      d.totalProgress = t.totalProgress;

      result.push(d);
    }
    return result;
  }

  public send(msg: ClientToServerMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  public sendState(state: ClientStatePayload): void {
    this.send({ type: 'state_update', state });
  }
}
