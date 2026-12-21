import {
  CAR_COLORS,
  NET_CLIENT_SEND_HZ,
  type CarKinematics,
  type ClientStatePayload,
  type PlayerState,
  type RaceConfig,
  type RacePhase,
} from '../../shared/types';
import { THEME_LIST, THEMES } from '../../shared/themes';
import { getTrackData, TRACK_LIST } from '../../shared/track';
import { computeF1Gear } from '../../shared/vehicleSpecs';
import { CAR_SCALE } from '../../shared/physicsCollision';
import {
  CAMERA_MODE_LABELS,
  GameRenderer,
} from './graphics/renderer';
import { LocalCarPhysics, type ControlInput } from './physics/carPhysics';
import { LanClient } from './network/lanClient';
import { SoundEngine } from './audio/soundEngine';

// --- DOM Elements ---
const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const lobbyOverlay = document.getElementById('lobby-overlay')!;
const connPill = document.getElementById('conn-pill')!;
const connText = document.getElementById('conn-text')!;
const nameInput = document.getElementById('player-name-input') as HTMLInputElement;
const colorPickerEl = document.getElementById('color-picker')!;
const themeGridEl = document.getElementById('theme-grid')!;
const trackGridEl = document.getElementById('track-grid')!;
const lapButtonsEl = document.getElementById('lap-buttons')!;
const hostOnlyBadge = document.getElementById('host-only-badge')!;
const btnClaimHost = document.getElementById('btn-claim-host') as HTMLButtonElement;
const lanUrlListEl = document.getElementById('lan-url-list')!;
const playerCountEl = document.getElementById('player-count')!;
const playerListEl = document.getElementById('player-list')!;
const botControlsEl = document.getElementById('bot-controls')!;
const btnAddBot = document.getElementById('btn-add-bot') as HTMLButtonElement;
const btnRemoveBot = document.getElementById('btn-remove-bot') as HTMLButtonElement;
const btnReady = document.getElementById('btn-ready') as HTMLButtonElement;
const btnStart = document.getElementById('btn-start') as HTMLButtonElement;

const countdownBanner = document.getElementById('countdown-banner')!;
const countdownText = document.getElementById('countdown-text')!;

const raceHud = document.getElementById('race-hud')!;
const hudRank = document.getElementById('hud-rank')!;
const hudLap = document.getElementById('hud-lap')!;
const hudTime = document.getElementById('hud-time')!;
const hudNet = document.getElementById('hud-net')!;
const hudLeaderboard = document.getElementById('hud-leaderboard')!;
const hudToast = document.getElementById('hud-toast')!;
const hudGear = document.getElementById('hud-gear')!;
const hudSpeed = document.getElementById('hud-speed')!;
const hudNitroPct = document.getElementById('hud-nitro-pct')!;
const hudNitroFill = document.getElementById('hud-nitro-fill')!;
const btnHudLobby = document.getElementById('btn-hud-lobby') as HTMLButtonElement;

const finishOverlay = document.getElementById('finish-overlay')!;
const finishListEl = document.getElementById('finish-list')!;
const btnCloseFinish = document.getElementById('btn-close-finish') as HTMLButtonElement;
const btnReturnLobby = document.getElementById('btn-return-lobby') as HTMLButtonElement;
const waitingHostMsg = document.getElementById('waiting-host-msg')!;

const spectateBar = document.getElementById('spectate-bar')!;
const specTargetName = document.getElementById('spec-target-name')!;
const specTargetMeta = document.getElementById('spec-target-meta')!;
const btnSpecPrev = document.getElementById('btn-spec-prev') as HTMLButtonElement;
const btnSpecNext = document.getElementById('btn-spec-next') as HTMLButtonElement;
const btnSpecResults = document.getElementById('btn-spec-results') as HTMLButtonElement;

// --- Application State ---
let config: RaceConfig = {
  theme: 'night',
  trackId: 'bahrain',
  totalLaps: 3,
};
let phase: RacePhase = 'lobby';
let myId: string | null = null;
let myName = localStorage.getItem('vfs_name') || `Sürücü-${Math.floor(10 + Math.random() * 89)}`;
let myColor = localStorage.getItem('vfs_color') || CAR_COLORS[0].hex;
let myReady = false;
let latestPlayers: PlayerState[] = [];
let lanUrls: string[] = [];
let raceElapsedMs = 0;
let lastCountdownShown = -1;
let collisionFlashTimer = 0;
let toastTimer: number | null = null;
let spectateTargetId: string | null = null;
let localIsSpectator = false;
let localIsHost = false;
let manualResultsOpen = false;
let hudAccum = 0;
let lastLeaderboardKey = '';
let lastSpeedShown = -1;
let lastNitroShown = -1;
let lastLapShown = '';
let lastRankShown = '';

nameInput.value = myName;

// --- Core Subsystems ---
const renderer = new GameRenderer(canvas, config.theme, config.trackId);
const sound = new SoundEngine();
const initialTrack = getTrackData(config.trackId, config.theme);
const physics = new LocalCarPhysics(
  initialTrack.startingGrid[0].x,
  initialTrack.startingGrid[0].z,
  initialTrack.startingGrid[0].yaw,
  initialTrack.startingGrid[0].y,
  initialTrack.startingGrid[0].slope,
  initialTrack.startingGrid[0].bank
);

// --- Keyboard Input ---
const keys = new Set<string>();

window.addEventListener('keydown', (e) => {
  if (document.activeElement === nameInput) return;
  if (e.code === 'Space' && phase !== 'lobby') {
    e.preventDefault();
  }
  sound.unlock();
  keys.add(e.code);

  if (e.code === 'KeyC' && phase !== 'lobby') {
    const mode = renderer.cycleCameraMode();
    showToast(`Kamera: ${CAMERA_MODE_LABELS[mode]}`);
  } else if (e.code === 'KeyL' && phase !== 'lobby') {
    const on = renderer.toggleRacingLine();
    showToast(on ? 'Dinamik Yarış Çizgisi Açık' : 'Dinamik Yarış Çizgisi Kapalı');
  } else if (e.code === 'KeyB' && phase !== 'lobby') {
    const on = renderer.toggleDebugOBB();
    showToast(on ? 'SAT / OBB Çarpışma Kutuları Açık' : 'SAT / OBB Çarpışma Kutuları Kapalı');
  } else if (e.code === 'KeyM') {
    toggleMute();
  } else if (e.code === 'KeyR' && phase === 'racing' && !localIsSpectator && !physics.finished) {
    physics.recoverToTrack(getTrackData(config.trackId, config.theme));
    snapRenderStateToPhysics();
    showToast('Piste Geri Döndürüldü');
  } else if ((localIsSpectator || physics.finished) && phase !== 'lobby') {
    if (e.code === 'KeyQ' || e.code === 'ArrowLeft' || e.code === 'KeyA') {
      cycleSpectateTarget(-1);
    } else if (e.code === 'KeyE' || e.code === 'ArrowRight' || e.code === 'KeyD' || e.code === 'Space') {
      cycleSpectateTarget(1);
    }
  }
});

window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
});

function readControls(): ControlInput {
  const throttle = keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0;
  const reverse = keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0;
  // Space is the dedicated high-performance F1 carbon-ceramic brake (S also brakes forward)
  const brake = keys.has('Space') || reverse > 0 ? 1 : 0;
  const left = keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0;
  const right = keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0;
  return {
    throttle,
    brake,
    reverse,
    steer: left - right,
    ersDeploy: keys.has('ShiftLeft') || keys.has('ShiftRight'),
  };
}

function toggleMute(): void {
  const next = !sound.isMuted();
  sound.setMuted(next);
  if (phase !== 'lobby') {
    showToast(next ? 'Ses Kapalı' : 'Ses Açık', 1200);
  }
}

function showToast(text: string, durationMs = 1700): void {
  hudToast.textContent = text;
  hudToast.classList.remove('hidden');
  if (toastTimer !== null) clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    hudToast.classList.add('hidden');
  }, durationMs);
}

function formatTime(ms: number): string {
  const totalSec = Math.max(0, ms) / 1000;
  const mins = Math.floor(totalSec / 60);
  const secs = Math.floor(totalSec % 60);
  const tenths = Math.floor((totalSec * 10) % 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

function getSpectateCandidates(remoteCars: PlayerState[]): PlayerState[] {
  // Prefer racers still actively racing; fall back to all remote racers if all finished
  const activeRemotes = remoteCars
    .filter((r) => !r.finished)
    .sort((a, b) => a.rank - b.rank);
  if (activeRemotes.length > 0) return activeRemotes;
  return [...remoteCars].sort((a, b) => a.rank - b.rank);
}

function cycleSpectateTarget(dir: 1 | -1): void {
  const remotes = Array.from(lan.remoteCars.values()).map((e) => e.display);
  const candidates = getSpectateCandidates(remotes);
  if (candidates.length === 0) {
    spectateTargetId = null;
    return;
  }
  const curIdx = candidates.findIndex((c) => c.id === spectateTargetId);
  const nextIdx =
    curIdx === -1
      ? 0
      : (curIdx + dir + candidates.length) % candidates.length;
  spectateTargetId = candidates[nextIdx].id;
  showToast(`İzleniyor: ${candidates[nextIdx].name}`, 1200);
}

function resolveSpectatedCar(remoteCars: PlayerState[]): PlayerState | null {
  if ((!localIsSpectator && !physics.finished) || phase === 'lobby') {
    spectateTargetId = null;
    return null;
  }
  const candidates = getSpectateCandidates(remoteCars);
  if (candidates.length === 0) {
    spectateTargetId = null;
    return null;
  }
  let target = candidates.find((c) => c.id === spectateTargetId);
  if (!target) {
    target = candidates[0];
    spectateTargetId = target.id;
  }
  return target;
}

function syncLocalFlags(players: PlayerState[]): void {
  const me = players.find((p) => p.id === myId);
  if (me) {
    localIsHost = Boolean(me.isHost);
    localIsSpectator = Boolean(me.isSpectator);
  }
}

function isLocalHost(): boolean {
  return localIsHost;
}

// --- LAN Client Setup ---
const lan = new LanClient({
  onStatusChange: (connected) => {
    connPill.classList.toggle('connected', connected);
    connPill.classList.toggle('disconnected', !connected);
    connText.textContent = connected ? 'LAN Sunucusuna Bağlı' : 'Bağlantı koptu, yeniden deneniyor...';
  },
  onWelcome: (playerId, urls, srvConfig, srvPhase, players) => {
    myId = playerId;
    lanUrls = urls;
    latestPlayers = players;
    syncLocalFlags(players);
    applyServerConfig(srvConfig);
    applyPhaseTransition(srvPhase, players);
    lan.send({ type: 'join', name: myName, color: myColor });
    renderLanUrls();
    renderLobbyState();
    if (localIsSpectator) {
      showToast('Oda dolu (8/8) — İzleyici olarak katıldın!', 3400);
    }
  },
  onLobbyUpdate: (srvConfig, srvPhase, players, countdownValue) => {
    const wasSpectator = localIsSpectator;
    latestPlayers = players;
    syncLocalFlags(players);
    applyServerConfig(srvConfig);
    applyPhaseTransition(srvPhase, players, countdownValue);
    renderLobbyState();
    if (wasSpectator && !localIsSpectator && srvPhase === 'lobby') {
      showToast('Boş yer açıldı — Yarışçı olarak alındın!', 2800);
    }
  },
  onWorldSnapshot: (srvPhase, countdownValue, elapsedMs, players) => {
    latestPlayers = players;
    raceElapsedMs = elapsedMs;
    if (srvPhase !== phase) {
      applyPhaseTransition(srvPhase, players, countdownValue);
    } else if (srvPhase === 'countdown') {
      updateCountdownBanner(countdownValue);
    }
    if (srvPhase === 'finished') {
      renderFinishTable(players);
    }
  },
  onCollisionSpark: (ev) => {
    renderer.particles.emitSparks(ev.x, ev.z, 22, ev.intensity);
  },
  onApplyImpulse: (ev) => {
    if (phase !== 'racing') return;
    // Avoid double-impulse if both LAN clients already locally solved this exact collision
    if (ev.sourceId) {
      const lastLocal = lastLocalCarHitAt.get(ev.sourceId) ?? 0;
      if (performance.now() - lastLocal < 240) {
        return;
      }
    }
    physics.applyExternalImpulse(ev);
    collisionFlashTimer = 0.28;
    renderer.particles.emitSparks(ev.contactX, ev.contactZ, 26, ev.intensity);
    renderer.triggerShake(ev.intensity * 0.85);
    sound.playCollision(ev.intensity);
  },
});

function applyServerConfig(nextConfig: RaceConfig): void {
  const changed =
    nextConfig.theme !== config.theme || nextConfig.trackId !== config.trackId;
  config = { ...nextConfig };
  if (changed) {
    renderer.rebuildWorld(config.theme, config.trackId);
  }
}

function applyPhaseTransition(
  nextPhase: RacePhase,
  players: PlayerState[],
  countdownValue?: number
): void {
  const prevPhase = phase;
  phase = nextPhase;

  if (nextPhase === 'lobby') {
    lobbyOverlay.classList.remove('hidden');
    raceHud.classList.add('hidden');
    countdownBanner.classList.add('hidden');
    finishOverlay.classList.add('hidden');
    spectateBar.classList.add('hidden');
    spectateTargetId = null;
    manualResultsOpen = false;
    lastLeaderboardKey = '';
    lastCountdownShown = -1;
    renderer.particles.clear();
    const me = players.find((p) => p.id === myId);
    myReady = Boolean(me?.ready);
  } else if (nextPhase === 'countdown') {
    lobbyOverlay.classList.add('hidden');
    finishOverlay.classList.add('hidden');
    spectateBar.classList.add('hidden');
    raceHud.classList.remove('hidden');
    spectateTargetId = null;
    manualResultsOpen = false;
    lastLeaderboardKey = '';

    if (prevPhase === 'lobby' && !localIsSpectator) {
      const me = players.find((p) => p.id === myId);
      const track = getTrackData(config.trackId, config.theme);
      const slot = track.startingGrid[(me?.gridIndex ?? 0) % track.startingGrid.length];
      physics.resetToGrid(slot.x, slot.z, slot.yaw, slot.y, slot.slope, slot.bank);
      snapRenderStateToPhysics();
      accumulator = 0;
    }
    if (countdownValue !== undefined) {
      updateCountdownBanner(countdownValue);
    }
  } else if (nextPhase === 'racing') {
    lobbyOverlay.classList.add('hidden');
    finishOverlay.classList.add('hidden');
    raceHud.classList.remove('hidden');
    if (prevPhase === 'lobby') {
      if (localIsSpectator) {
        showToast('İzleyici Modu — Q / E ile yarışçı değiştirebilirsin', 3200);
      } else {
        const me = players.find((p) => p.id === myId);
        const track = getTrackData(config.trackId, config.theme);
        const slot = track.startingGrid[(me?.gridIndex ?? 0) % track.startingGrid.length];
        physics.resetToGrid(slot.x, slot.z, slot.yaw, slot.y, slot.slope, slot.bank);
        snapRenderStateToPhysics();
        accumulator = 0;
        showToast('Devam eden yarışa katıldın!');
      }
    } else if (prevPhase === 'countdown') {
      countdownText.textContent = 'BAŞLA!';
      countdownBanner.classList.remove('hidden');
      sound.playCountdownBeep(true);
      window.setTimeout(() => countdownBanner.classList.add('hidden'), 750);
    }
  } else if (nextPhase === 'finished') {
    countdownBanner.classList.add('hidden');
    spectateBar.classList.add('hidden');
    manualResultsOpen = false;
    finishOverlay.classList.remove('hidden');
    renderFinishTable(players);
  }

  btnHudLobby.classList.toggle('hidden', !isLocalHost());
}

function updateCountdownBanner(val: number): void {
  if (val > 0) {
    countdownBanner.classList.remove('hidden');
    if (val !== lastCountdownShown) {
      lastCountdownShown = val;
      countdownText.textContent = String(val);
      sound.playCountdownBeep(false);
    }
  }
}

// --- Static UI Builders ---
function initStaticLobbyControls(): void {
  // Color picker swatches
  colorPickerEl.innerHTML = '';
  for (const preset of CAR_COLORS) {
    const btn = document.createElement('button');
    btn.className = 'color-swatch' + (preset.hex === myColor ? ' active' : '');
    btn.style.background = preset.hex;
    btn.title = preset.name;
    btn.addEventListener('click', () => {
      myColor = preset.hex;
      localStorage.setItem('vfs_color', myColor);
      lan.send({ type: 'update_profile', name: myName, color: myColor });
      for (const el of colorPickerEl.children) {
        el.classList.remove('active');
      }
      btn.classList.add('active');
    });
    colorPickerEl.appendChild(btn);
  }

  // Name input live update
  nameInput.addEventListener('input', () => {
    const val = nameInput.value.trim().slice(0, 16);
    if (val.length > 0) {
      myName = val;
      localStorage.setItem('vfs_name', myName);
      lan.send({ type: 'update_profile', name: myName, color: myColor });
    }
  });

  // Theme cards
  themeGridEl.innerHTML = '';
  for (const t of THEME_LIST) {
    const card = document.createElement('button');
    card.className = 'theme-card';
    card.dataset.themeId = t.id;
    card.innerHTML = `
      <div class="theme-banner" style="background: ${t.previewGradient}"></div>
      <div class="theme-name">${t.name}</div>
      <div class="theme-sub">${t.subtitle}</div>
    `;
    card.addEventListener('click', () => {
      if (!isLocalHost()) return;
      lan.send({ type: 'update_config', config: { theme: t.id } });
    });
    themeGridEl.appendChild(card);
  }

  // Track buttons
  trackGridEl.innerHTML = '';
  for (const tr of TRACK_LIST) {
    const btn = document.createElement('button');
    btn.className = 'track-btn';
    btn.dataset.trackId = tr.id;
    btn.innerHTML = `<strong>${tr.name}</strong><span>${tr.description}</span>`;
    btn.addEventListener('click', () => {
      if (!isLocalHost()) return;
      lan.send({ type: 'update_config', config: { trackId: tr.id } });
    });
    trackGridEl.appendChild(btn);
  }

  // Lap buttons
  lapButtonsEl.querySelectorAll<HTMLButtonElement>('.lap-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!isLocalHost()) return;
      const laps = Number(btn.dataset.laps || 3);
      lan.send({ type: 'update_config', config: { totalLaps: laps } });
    });
  });

  // Action buttons
  btnClaimHost.addEventListener('click', () => lan.send({ type: 'claim_host' }));
  btnAddBot.addEventListener('click', () => lan.send({ type: 'add_bot' }));
  btnRemoveBot.addEventListener('click', () => lan.send({ type: 'remove_bot' }));

  btnReady.addEventListener('click', () => {
    sound.unlock();
    myReady = !myReady;
    lan.send({ type: 'set_ready', ready: myReady });
  });

  btnStart.addEventListener('click', () => {
    sound.unlock();
    lan.send({ type: 'start_race' });
  });

  btnReturnLobby.addEventListener('click', () => {
    lan.send({ type: 'return_lobby' });
  });

  btnCloseFinish.addEventListener('click', () => {
    manualResultsOpen = false;
    finishOverlay.classList.add('hidden');
  });

  btnSpecPrev.addEventListener('click', () => cycleSpectateTarget(-1));
  btnSpecNext.addEventListener('click', () => cycleSpectateTarget(1));
  btnSpecResults.addEventListener('click', () => {
    manualResultsOpen = !manualResultsOpen;
    if (manualResultsOpen) {
      renderFinishTable(latestPlayers);
      finishOverlay.classList.remove('hidden');
    } else {
      finishOverlay.classList.add('hidden');
    }
  });

  btnHudLobby.addEventListener('click', () => {
    lan.send({ type: 'return_lobby' });
  });
}

function renderLanUrls(): void {
  lanUrlListEl.innerHTML = '';
  for (const url of lanUrls) {
    const row = document.createElement('div');
    row.className = 'lan-url-row';
    const span = document.createElement('span');
    span.textContent = url;
    const copy = document.createElement('button');
    copy.className = 'copy-btn';
    copy.textContent = 'Kopyala';
    copy.addEventListener('click', () => {
      void navigator.clipboard?.writeText(url);
      copy.textContent = 'Kopyalandı!';
      window.setTimeout(() => (copy.textContent = 'Kopyala'), 1500);
    });
    row.append(span, copy);
    lanUrlListEl.appendChild(row);
  }
}

function renderLobbyState(): void {
  const host = isLocalHost();

  hostOnlyBadge.textContent = host ? 'Sen Hostsın' : 'Sadece Host Değiştirebilir';
  btnClaimHost.classList.toggle('hidden', host);
  botControlsEl.classList.toggle('hidden', !host);
  btnStart.classList.toggle('hidden', !host);

  themeGridEl.querySelectorAll<HTMLButtonElement>('.theme-card').forEach((card) => {
    card.classList.toggle('active', card.dataset.themeId === config.theme);
    card.disabled = !host;
  });

  trackGridEl.querySelectorAll<HTMLButtonElement>('.track-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.trackId === config.trackId);
    btn.disabled = !host;
  });

  lapButtonsEl.querySelectorAll<HTMLButtonElement>('.lap-btn').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.laps) === config.totalLaps);
    btn.disabled = !host;
  });

  const racers = latestPlayers.filter((p) => !p.isSpectator);
  const spectators = latestPlayers.filter((p) => p.isSpectator);
  playerCountEl.textContent =
    spectators.length > 0 ? `${racers.length} (+${spectators.length} İzleyici)` : String(racers.length);
  playerListEl.innerHTML = '';
  for (const p of latestPlayers) {
    const li = document.createElement('li');
    li.className = 'player-item';
    const tags = [
      p.isHost ? '<span class="player-tag host">HOST</span>' : '',
      p.isBot ? '<span class="player-tag bot">AI BOT</span>' : '',
      p.isSpectator ? '<span class="player-tag spectator">İZLEYİCİ</span>' : '',
      p.id === myId ? '<span class="player-tag">SEN</span>' : '',
    ].join('');
    const statusLabel = p.isSpectator
      ? '👁 İzleyici'
      : p.isBot
        ? 'Hazır'
        : p.isHost
          ? 'Host'
          : p.ready
            ? '✓ Hazır'
            : 'Bekliyor';
    li.innerHTML = `
      <div class="player-left">
        <span class="player-color-dot" style="background:${p.color}"></span>
        <span>${p.name}</span>
        ${tags}
      </div>
      <span class="player-ready ${!p.isSpectator && (p.ready || p.isHost) ? 'yes' : ''}">
        ${statusLabel}
      </span>
    `;
    playerListEl.appendChild(li);
  }

  btnReady.classList.toggle('ready-on', myReady);
  btnReady.textContent = myReady ? '✓ Hazırsın' : 'Hazırım';
  btnReady.classList.toggle('hidden', host || localIsSpectator);
}

function renderFinishTable(players: PlayerState[]): void {
  const sorted = players.filter((p) => !p.isSpectator).sort((a, b) => a.rank - b.rank);
  finishListEl.innerHTML = '';
  sorted.forEach((p, idx) => {
    const li = document.createElement('li');
    li.className = 'finish-row' + (idx === 0 ? ' gold' : '');
    const timeStr = p.finishTimeMs !== null ? formatTime(p.finishTimeMs) : 'Yarışta';
    li.innerHTML = `
      <div class="player-left">
        <strong>#${p.rank}</strong>
        <span class="player-color-dot" style="background:${p.color}"></span>
        <span>${p.name}${p.id === myId ? ' (Sen)' : ''}</span>
      </div>
      <span class="mono">${timeStr}</span>
    `;
    finishListEl.appendChild(li);
  });

  const host = isLocalHost();
  btnCloseFinish.classList.toggle('hidden', phase !== 'racing');
  btnReturnLobby.classList.toggle('hidden', !host);
  waitingHostMsg.classList.toggle('hidden', host);
}

function updateRaceHud(remoteCars: PlayerState[], spectated: PlayerState | null): void {
  const s = spectated ?? physics.state;
  const kmhSigned = s.speed * 3.6;
  const kmh = Math.round(Math.abs(kmhSigned));
  if (kmh !== lastSpeedShown) {
    lastSpeedShown = kmh;
    hudSpeed.textContent = String(kmh);
    const gear = kmh < 2 ? 'N' : kmhSigned < -1 ? 'R' : String(computeF1Gear(kmh));
    hudGear.textContent = gear;
  }

  const nitroPct = Math.round(s.nitroAmount);
  if (nitroPct !== lastNitroShown) {
    lastNitroShown = nitroPct;
    hudNitroPct.textContent = `${nitroPct}%`;
    hudNitroFill.style.width = `${nitroPct}%`;
  }
  hudNitroFill.classList.toggle('charging', Boolean(s.isHarvesting));

  const shownLap = spectated ? spectated.lap : physics.lap;
  const lapStr = `${Math.min(shownLap, config.totalLaps)} / ${config.totalLaps}`;
  if (lapStr !== lastLapShown) {
    lastLapShown = lapStr;
    hudLap.textContent = lapStr;
  }

  hudTime.textContent = formatTime(raceElapsedMs);
  btnHudLobby.classList.toggle('hidden', !isLocalHost());

  const shownRank = spectated
    ? spectated.rank
    : (latestPlayers.find((p) => p.id === myId)?.rank ?? 1);
  const totalRacers = Math.max(1, remoteCars.length + (localIsSpectator ? 0 : 1));
  const rankKey = `${shownRank}/${totalRacers}`;
  if (rankKey !== lastRankShown) {
    lastRankShown = rankKey;
    hudRank.innerHTML = `${shownRank}<small>/${totalRacers}</small>`;
  }

  // Update Spectate bar visibility & target info
  const showSpec =
    (localIsSpectator || physics.finished) &&
    (phase === 'racing' || phase === 'countdown') &&
    spectated !== null;
  spectateBar.classList.toggle('hidden', !showSpec);
  if (showSpec && spectated) {
    specTargetName.textContent = spectated.name + (spectated.isBot ? ' (BOT)' : '');
    specTargetMeta.textContent = `${spectated.rank}. Sıra · Tur ${Math.min(spectated.lap, config.totalLaps)}/${config.totalLaps} · ${kmh} KM/H`;
  }

  // Only rebuild leaderboard DOM when rankings/laps/finished flags actually change!
  const sorted = latestPlayers.filter((p) => !p.isSpectator).sort((a, b) => a.rank - b.rank);
  const lbKey = sorted
    .map((p) => `${p.id}:${p.rank}:${p.lap}:${p.finished ? 1 : 0}:${spectated?.id === p.id ? 1 : 0}`)
    .join('|');

  if (lbKey !== lastLeaderboardKey) {
    lastLeaderboardKey = lbKey;
    const frag = document.createDocumentFragment();
    for (const p of sorted) {
      const li = document.createElement('li');
      const isWatched = spectated?.id === p.id;
      li.className = 'lb-row' + (p.id === myId || isWatched ? ' me' : '');
      const statusText = p.finished ? '✓' : `T${Math.min(p.lap, config.totalLaps)}`;
      li.innerHTML = `
        <span class="lb-name">
          <strong>${p.rank}.</strong>
          <span class="player-color-dot" style="background:${p.color}"></span>
          ${isWatched ? '👁 ' : ''}${p.name}
        </span>
        <span class="mono">${statusText}</span>
      `;
      frag.appendChild(li);
    }
    hudLeaderboard.replaceChildren(frag);
  }

  if (manualResultsOpen && phase === 'racing') {
    renderFinishTable(latestPlayers);
  }
}

// --- Main Fixed-Timestep Simulation + Alpha-Interpolated Render Loop ---
const FIXED_DT = 1 / 60;
const FIXED_DT_MS = FIXED_DT * 1000;
const PHYSICS_STEPS_PER_SEND = Math.max(1, Math.round(60 / NET_CLIENT_SEND_HZ));
let accumulator = 0;
let lastFrameTime = performance.now();
let physicsStepCount = 0;
let simTimeMs = performance.now();
let fpsSmooth = 60;
let netHudAccum = 0;
const lastImpulseSentAt = new Map<string, number>();
const lastLocalCarHitAt = new Map<string, number>();
const activeIds = new Set<string>();

// Pre-allocated kinematic state snapshots for 0-GC physics-to-render interpolation (buttery 60-240 Hz!)
const prevPhysicsState: CarKinematics = { ...physics.state };
const renderLocalState: CarKinematics = { ...physics.state };
const lobbyPreviewState: CarKinematics = { ...physics.state };
const sendPayloadScratch: ClientStatePayload = {
  ...physics.state,
  lap: 1,
  checkpoint: 0,
  totalProgress: 0,
  finished: false,
  finishTimeMs: null,
};

function copyKinematics(dst: CarKinematics, src: CarKinematics): void {
  dst.x = src.x;
  dst.y = src.y;
  dst.z = src.z;
  dst.yaw = src.yaw;
  dst.slope = src.slope;
  dst.bank = src.bank;
  dst.vx = src.vx;
  dst.vz = src.vz;
  dst.omega = src.omega;
  dst.speed = src.speed;
  dst.steerAngle = src.steerAngle;
  dst.wheelSpin = src.wheelSpin;
  dst.isBraking = src.isBraking;
  dst.isHarvesting = src.isHarvesting;
  dst.isUndersteering = src.isUndersteering;
  dst.isAquaplaning = src.isAquaplaning;
  dst.isOffTrack = src.isOffTrack;
  dst.isScrapingWall = src.isScrapingWall;
  dst.isDrifting = src.isDrifting;
  dst.isNitro = src.isNitro;
  dst.nitroAmount = src.nitroAmount;
  dst.longG = src.longG;
  dst.latG = src.latG;
}

function snapRenderStateToPhysics(): void {
  copyKinematics(prevPhysicsState, physics.state);
  copyKinematics(renderLocalState, physics.state);
}

function lerpAngleShort(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

function interpolateLocalRenderState(alpha: number): void {
  const a = prevPhysicsState;
  const b = physics.state;
  copyKinematics(renderLocalState, b);
  renderLocalState.x = a.x + (b.x - a.x) * alpha;
  renderLocalState.y = a.y + (b.y - a.y) * alpha;
  renderLocalState.z = a.z + (b.z - a.z) * alpha;
  renderLocalState.yaw = lerpAngleShort(a.yaw, b.yaw, alpha);
  renderLocalState.slope = a.slope + (b.slope - a.slope) * alpha;
  renderLocalState.bank = a.bank + (b.bank - a.bank) * alpha;
  renderLocalState.speed = a.speed + (b.speed - a.speed) * alpha;
  renderLocalState.steerAngle = a.steerAngle + (b.steerAngle - a.steerAngle) * alpha;
  renderLocalState.wheelSpin = a.wheelSpin + (b.wheelSpin - a.wheelSpin) * alpha;
}

function gameLoop(nowMs: number): void {
  requestAnimationFrame(gameLoop);

  const frameElapsedMs = Math.max(0.5, nowMs - lastFrameTime);
  const rawDt = Math.min(0.05, frameElapsedMs / 1000);
  lastFrameTime = nowMs;
  const timeSec = nowMs / 1000;

  const instFps = 1000 / frameElapsedMs;
  fpsSmooth += (instFps - fpsSmooth) * 0.1;

  // Interpolate remote LAN cars & server bots smoothly every display frame
  const remoteCars = lan.interpolateRemotes(rawDt);

  if (collisionFlashTimer > 0) {
    collisionFlashTimer = Math.max(0, collisionFlashTimer - rawDt);
  }

  const activeTheme = THEMES[config.theme] ?? THEMES.night;
  const activeTrack = getTrackData(config.trackId, config.theme);

  // Fixed-timestep physics update (60 Hz) with zero-stutter render alpha interpolation
  if (phase === 'countdown' || phase === 'racing' || phase === 'finished') {
    if (phase === 'racing') {
      raceElapsedMs += rawDt * 1000;
    }

    if (!localIsSpectator) {
      accumulator += rawDt;
      const input = readControls();
      let shouldSendState = false;

      while (accumulator >= FIXED_DT) {
        copyKinematics(prevPhysicsState, physics.state);

        const ev = physics.step(
          FIXED_DT,
          input,
          activeTrack,
          remoteCars,
          phase === 'racing',
          config.totalLaps,
          raceElapsedMs,
          config.theme
        );

        if (ev.collidedWithCar || ev.collidedWithWall) {
          collisionFlashTimer = 0.28;
          if (ev.impactIntensity > 0.14) {
            renderer.particles.emitSparks(ev.impactX, ev.impactZ, 26, ev.impactIntensity, ev.impactY);
            renderer.triggerShake(ev.impactIntensity * 0.85);
            sound.playCollision(ev.impactIntensity);
            lan.send({
              type: 'collision_impact',
              event: { x: ev.impactX, z: ev.impactZ, intensity: ev.impactIntensity },
            });
          }
        } else if (ev.scrapingWall && Math.abs(physics.state.speed) > 5) {
          // Continuous barrier scraping sparks while grinding along guardrail
          renderer.particles.emitSparks(ev.scrapeX, ev.scrapeZ, 3, 0.55, ev.scrapeY);
        }

        // Immediately predict hit reaction locally (0ms) + send to server for bot/LAN player!
        for (const imp of ev.outgoingImpulses) {
          lastLocalCarHitAt.set(imp.targetId, nowMs);
          lan.applyPredictiveHit(imp);
          const lastSent = lastImpulseSentAt.get(imp.targetId) ?? 0;
          if (nowMs - lastSent > 65) {
            lastImpulseSentAt.set(imp.targetId, nowMs);
            lan.send({ type: 'car_impulse', event: imp });
          }
        }

        if (ev.lapCompleted) {
          showToast(`TUR ${physics.lap} / ${config.totalLaps}`);
        }
        if (ev.raceFinished) {
          const hasActiveOthers = remoteCars.some((r) => !r.finished);
          showToast(
            hasActiveOthers
              ? `YARIŞI BİTİRDİN! (${formatTime(physics.finishTimeMs ?? raceElapsedMs)}) — İzleme Modu (Q / E)`
              : `YARIŞ BİTTİ! Süre: ${formatTime(physics.finishTimeMs ?? raceElapsedMs)}`,
            3400
          );
        }

        accumulator -= FIXED_DT;
        physicsStepCount++;
        simTimeMs += FIXED_DT_MS;

        if (physicsStepCount % PHYSICS_STEPS_PER_SEND === 0) {
          shouldSendState = true;
        }
      }

      // Keep monotonic simulation clock gently locked to wall clock (survives tab backgrounding)
      const clockDrift = performance.now() - simTimeMs;
      if (Math.abs(clockDrift) > 250) {
        simTimeMs = performance.now();
      } else {
        simTimeMs += clockDrift * 0.02;
      }

      // Transmit ONE clean 72-byte binary packet per frame with exact latest physics state & uniform simTimeMs
      if (shouldSendState) {
        copyKinematics(sendPayloadScratch, physics.state);
        sendPayloadScratch.lap = physics.lap;
        sendPayloadScratch.checkpoint = physics.checkpoint;
        sendPayloadScratch.totalProgress = physics.totalProgress;
        sendPayloadScratch.finished = physics.finished;
        sendPayloadScratch.finishTimeMs = physics.finishTimeMs;
        lan.sendState(sendPayloadScratch, simTimeMs);
      }

      // Compute exact sub-frame interpolated local car pose for buttery-smooth 60-240 Hz rendering!
      const alpha = Math.max(0, Math.min(1, accumulator / FIXED_DT));
      interpolateLocalRenderState(alpha);

      // Emit electric ERS boost plasma trail, wet-track rooster-tail water spray, & off-track gravel dust!
      const s = renderLocalState;
      const fwdX = Math.sin(s.yaw);
      const fwdZ = Math.cos(s.yaw);
      const absSpd = Math.abs(s.speed);

      if (s.isNitro) {
        const exhaustBack = 2.4 * CAR_SCALE;
        renderer.particles.emitNitroTrail(
          s.x - fwdX * exhaustBack,
          s.z - fwdZ * exhaustBack,
          -fwdX,
          -fwdZ,
          s.y
        );
      }

      if (activeTheme.isRainy && absSpd > 14) {
        const sprayBack = 2.2 * CAR_SCALE;
        renderer.particles.emitRainSpray(
          s.x - fwdX * sprayBack,
          s.z - fwdZ * sprayBack,
          -fwdX,
          -fwdZ,
          absSpd,
          s.y,
          activeTheme.isNight
        );
      }

      if (s.isOffTrack && absSpd > 8 && activeTrack.environment.runoffSurface !== 'asphalt-runoff') {
        const dustBack = 2.1 * CAR_SCALE;
        renderer.particles.emitGravelDust(
          s.x - fwdX * dustBack,
          s.z - fwdZ * dustBack,
          -fwdX,
          -fwdZ,
          s.y
        );
      }
    }

    const spectated = resolveSpectatedCar(remoteCars);
    sound.updateEngine(
      spectated ? spectated.speed : (localIsSpectator ? 0 : renderLocalState.speed),
      spectated ? spectated.isNitro : (localIsSpectator ? false : renderLocalState.isNitro),
      phase === 'racing' && (!localIsSpectator || spectated !== null)
    );
    sound.updateRainAmbience(activeTheme.rainIntensity, true);

    // Throttle DOM HUD updates to 10 Hz (eliminates 60-144 FPS DOM thrashing!)
    hudAccum += rawDt;
    if (hudAccum >= 0.1) {
      hudAccum = 0;
      updateRaceHud(remoteCars, spectated);
    }

    // Update FPS / LAN Ping pill every 350ms
    netHudAccum += rawDt;
    if (netHudAccum >= 0.35) {
      netHudAccum = 0;
      const pingMs = Math.max(1, Math.round(lan.rttMs));
      const fpsVal = Math.round(fpsSmooth);
      hudNet.textContent = `${fpsVal} FPS · ${pingMs}ms`;
      hudNet.classList.toggle('warn', pingMs >= 20 && pingMs < 55);
      hudNet.classList.toggle('bad', pingMs >= 55 || fpsVal < 35);
    }
  } else {
    sound.updateEngine(0, false, false);
    sound.updateRainAmbience(activeTheme.rainIntensity * 0.4, false);
  }

  // Sync 3D Car Meshes (Local + Remotes) with zero-allocation states
  activeIds.clear();
  if (myId && (!localIsSpectator || phase === 'lobby')) {
    activeIds.add(myId);
    let localState: CarKinematics;
    if (phase === 'lobby') {
      const grid0 = activeTrack.startingGrid[0];
      copyKinematics(lobbyPreviewState, physics.state);
      lobbyPreviewState.x = grid0.x;
      lobbyPreviewState.y = grid0.y;
      lobbyPreviewState.z = grid0.z;
      lobbyPreviewState.yaw = grid0.yaw;
      lobbyPreviewState.slope = grid0.slope;
      lobbyPreviewState.bank = grid0.bank;
      localState = lobbyPreviewState;
    } else {
      localState = renderLocalState;
    }
    renderer.syncCar(
      myId,
      myName,
      myColor,
      true,
      localState,
      timeSec,
      collisionFlashTimer > 0 || physics.state.isScrapingWall
    );
  }

  for (const r of remoteCars) {
    activeIds.add(r.id);
    renderer.syncCar(r.id, r.name, r.color, false, r, timeSec, false);
    if (phase === 'racing') {
      const fx = Math.sin(r.yaw);
      const fz = Math.cos(r.yaw);
      if (r.isNitro) {
        const exhaustBack = 2.4 * CAR_SCALE;
        renderer.particles.emitNitroTrail(r.x - fx * exhaustBack, r.z - fz * exhaustBack, -fx, -fz, r.y ?? 0);
      }
      if (activeTheme.isRainy && Math.abs(r.speed) > 16) {
        const sprayBack = 2.2 * CAR_SCALE;
        renderer.particles.emitRainSpray(
          r.x - fx * sprayBack,
          r.z - fz * sprayBack,
          -fx,
          -fz,
          Math.abs(r.speed),
          r.y ?? 0,
          activeTheme.isNight
        );
      }
    }
  }
  renderer.pruneCars(activeIds);

  const spectatedForCam = phase === 'lobby' ? null : resolveSpectatedCar(remoteCars);
  const cameraTarget =
    phase === 'lobby'
      ? null
      : localIsSpectator
        ? spectatedForCam
        : (spectatedForCam ?? renderLocalState);
  const cameraTargetId =
    phase === 'lobby'
      ? null
      : localIsSpectator
        ? (spectatedForCam?.id ?? null)
        : (spectatedForCam?.id ?? myId);

  renderer.renderFrame(
    rawDt,
    timeSec,
    cameraTarget,
    phase === 'lobby',
    phase !== 'lobby',
    cameraTargetId
  );
}

// --- Bootstrap ---
initStaticLobbyControls();
lan.connect();
requestAnimationFrame(gameLoop);
