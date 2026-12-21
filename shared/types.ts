export type ThemeId = 'night' | 'morning' | 'morning-rain' | 'night-rain';

export type TrackId =
  | 'bahrain'
  | 'monza'
  | 'monaco'
  | 'interlagos'
  | 'nurburgring'
  | 'neon-ring'
  | 'apex-gp';

export type RacePhase = 'lobby' | 'countdown' | 'racing' | 'finished';

/** Wire protocol version — mismatched cached browsers auto-reload cleanly */
export const PROTOCOL_VERSION = 4;

/** Maximum active racers on track; additional players join as spectators */
export const MAX_RACERS = 8;

/** Client state send rate (Hz) synced to 60 Hz physics for ultra-low-latency LAN racing */
export const NET_CLIENT_SEND_HZ = 60;
/** Server simulation & binary snapshot tick rate (Hz) */
export const NET_TICK_RATE_HZ = 60;

/** Compact bitmask flags packed into world_snapshot & state_update packets */
export const CAR_FLAG_BRAKING = 1 << 0;
export const CAR_FLAG_HARVESTING = 1 << 1;
export const CAR_FLAG_NITRO = 1 << 2;
export const CAR_FLAG_OFFTRACK = 1 << 3;
export const CAR_FLAG_SCRAPING = 1 << 4;
export const CAR_FLAG_FINISHED = 1 << 5;

/**
 * Ultra-compact per-player kinematic tuple (~86 bytes vs ~510 bytes full JSON):
 * [id, seq, sampleTimeMs, x, y, z, yaw, vx, vz, omega, speed, steer, slope, bank, nitro, flags, lap, rank, finishTimeMs(-1 if null)]
 */
export type CompactWorldPlayer = [
  id: string,
  seq: number,
  sampleTimeMs: number,
  x: number,
  y: number,
  z: number,
  yaw: number,
  vx: number,
  vz: number,
  omega: number,
  speed: number,
  steer: number,
  slope: number,
  bank: number,
  nitro: number,
  flags: number,
  lap: number,
  rank: number,
  finishTimeMs: number,
];

/**
 * Ultra-compact client->server state tuple:
 * [seq, sampleTimeMs, x, y, z, yaw, vx, vz, omega, speed, steer, slope, bank, nitro, flags, lap, checkpoint, totalProgress, finishTimeMs(-1 if null)]
 */
export type CompactClientState = [
  seq: number,
  sampleTimeMs: number,
  x: number,
  y: number,
  z: number,
  yaw: number,
  vx: number,
  vz: number,
  omega: number,
  speed: number,
  steer: number,
  slope: number,
  bank: number,
  nitro: number,
  flags: number,
  lap: number,
  checkpoint: number,
  totalProgress: number,
  finishTimeMs: number,
];

export interface CarColorPreset {
  id: string;
  name: string;
  hex: string;
  accent: string;
}

export const CAR_COLORS: CarColorPreset[] = [
  { id: 'crimson', name: 'Kızıl Alev', hex: '#ff2442', accent: '#ff9040' },
  { id: 'cyber-blue', name: 'Elektrik Mavi', hex: '#00a8ff', accent: '#00f5d4' },
  { id: 'emerald', name: 'Zümrüt Neon', hex: '#00e676', accent: '#b9f6ca' },
  { id: 'solar', name: 'Altın Sarısı', hex: '#ffca28', accent: '#fff176' },
  { id: 'violet', name: 'Siber Mor', hex: '#b347ff', accent: '#ff47da' },
  { id: 'tangerine', name: 'Turuncu GT', hex: '#ff6d00', accent: '#ffd180' },
  { id: 'pearl', name: 'İnci Beyazı', hex: '#edf2f4', accent: '#00d4ff' },
];

export interface RaceConfig {
  theme: ThemeId;
  trackId: TrackId;
  totalLaps: number;
}

export interface CarKinematics {
  x: number;
  y: number; // Track surface elevation (meters)
  z: number;
  yaw: number;
  slope: number; // Road grade sin(theta) = dy / ds (+uphill, -downhill)
  bank: number;  // Road lateral camber/banking angle in radians (+ raises right edge)
  vx: number;
  vz: number;
  omega: number;
  speed: number;
  steerAngle: number;
  wheelSpin: number;
  isBraking: boolean;
  isHarvesting: boolean;
  isUndersteering: boolean; // True when centrifugal force exceeds tire lateral grip!
  isAquaplaning: boolean;   // True when wet standing water film reduces high-speed grip
  isOffTrack: boolean;      // True when tires leave the racing asphalt onto runoff/gravel/grass
  isScrapingWall: boolean; // True when pressed/scraping along track barrier
  isDrifting: boolean;
  isNitro: boolean; // True when F1 ERS battery deployment (Shift) is active
  nitroAmount: number; // ERS battery charge percentage (0..100 -> 0..4.0 MJ)
  longG: number; // Longitudinal G-force (+accel / -braking)
  latG: number;  // Lateral centrifugal G-force in corners
}

export interface PlayerState extends CarKinematics {
  id: string;
  netId?: number;
  name: string;
  color: string;
  isHost: boolean;
  isBot: boolean;
  isSpectator: boolean;
  ready: boolean;
  gridIndex: number;
  lap: number;
  checkpoint: number;
  totalProgress: number;
  finished: boolean;
  finishTimeMs: number | null;
  rank: number;
}

export interface ClientStatePayload extends CarKinematics {
  lap: number;
  checkpoint: number;
  totalProgress: number;
  finished: boolean;
  finishTimeMs: number | null;
}

export interface CollisionSparkEvent {
  x: number;
  z: number;
  intensity: number;
}

export interface CarImpulseEvent {
  sourceId?: string;
  targetId: string;
  dvx: number;
  dvz: number;
  dOmega: number;
  pushX: number;
  pushZ: number;
  contactX: number;
  contactZ: number;
  intensity: number;
}

export type ClientToServerMessage =
  | { type: 'join'; name: string; color: string }
  | { type: 'update_profile'; name: string; color: string }
  | { type: 'set_ready'; ready: boolean }
  | { type: 'update_config'; config: Partial<RaceConfig> }
  | { type: 'add_bot' }
  | { type: 'remove_bot' }
  | { type: 'start_race' }
  | { type: 'return_lobby' }
  | { type: 'claim_host' }
  | { type: 'state_update'; s: CompactClientState }
  | { type: 'ping'; t: number }
  | { type: 'collision_impact'; event: CollisionSparkEvent }
  | { type: 'car_impulse'; event: CarImpulseEvent };

export type ServerToClientMessage =
  | {
      type: 'welcome';
      v?: number;
      playerId: string;
      lanUrls: string[];
      config: RaceConfig;
      phase: RacePhase;
      players: PlayerState[];
    }
  | {
      type: 'lobby_update';
      config: RaceConfig;
      phase: RacePhase;
      players: PlayerState[];
      countdownValue?: number;
      raceStartTime?: number;
    }
  | {
      type: 'world_snapshot';
      t: number; // serverTime ms
      ph: RacePhase;
      cd: number;
      el: number; // elapsedMs
      p: CompactWorldPlayer[];
    }
  | {
      type: 'pong';
      t: number;
    }
  | {
      type: 'collision_spark';
      event: CollisionSparkEvent;
    }
  | {
      type: 'apply_impulse';
      event: CarImpulseEvent;
    };
