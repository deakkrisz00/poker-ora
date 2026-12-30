import { BUILT_IN_STATS, DEFAULT_BLINDS, REBUY_PROFILES } from "./data.js";
import {
  buildSchedule,
  estimateLiveFinishRange,
  findLevelIndexByBb,
  formatClockTime,
  formatDecimalHu,
  formatDurationHu,
  formatMmSs,
  formatNumberHu,
  getCurrentRemainingMs,
  parseHistoryJson,
  recommendLevelDuration,
  resolveStartTimestamp,
  shiftTimerSeconds,
  syncRunningState,
} from "./engine.js";
import { soundEngine, vibratePattern } from "./audio.js";
import {
  dismissRotateTip,
  isRotateTipDismissed,
  loadActiveGame,
  loadPresets,
  loadSettings,
  loadSetup,
  loadStats,
  resetStatsToDefault,
  saveActiveGame,
  savePresets,
  saveSettings,
  saveSetup,
  saveStats,
} from "./storage.js";

// ==================== STATE ====================
let presets = loadPresets();
let settings = loadSettings();
let setup = loadSetup();
let stats = loadStats();
let game = loadActiveGame();

let wakeLockSentinel = null;
let tickIntervalId = null;
let setupClockIntervalId = null;
let bannerTimeoutId = null;
let toastTimeoutId = null;
let currentRecommendation = null;
let openSheetId = null;
let inTimerView = false;

const $ = (id) => document.getElementById(id);

// ==================== HELPERS ====================
function showToast(message, durationMs = 1900) {
  const el = $("toast");
  el.textContent = message;
  el.classList.remove("hidden");
  clearTimeout(toastTimeoutId);
  toastTimeoutId = setTimeout(() => {
    el.classList.add("hidden");
  }, durationMs);
}

function showFlashBanner(kicker, blindsText, subText, isBreakEnd = false) {
  const banner = $("level-up-banner");
  const card = banner.querySelector(".level-up-card");
  card.classList.toggle("break-end", isBreakEnd);
  $("level-up-kicker").textContent = kicker;
  $("level-up-blinds").textContent = blindsText;
  $("level-up-sub").textContent = subText;
  banner.classList.remove("hidden");
  clearTimeout(bannerTimeoutId);
  bannerTimeoutId = setTimeout(() => {
    banner.classList.add("hidden");
  }, 4400);
}

function hideFlashBanner() {
  clearTimeout(bannerTimeoutId);
  $("level-up-banner").classList.add("hidden");
}

function formatBlindNumber(n) {
  return Number.isInteger(n) ? String(n) : formatDecimalHu(n, 1);
}

function computeSetupRec() {
  return recommendLevelDuration({
    totalWindowMin: setup.totalWindowMin,
    breakBufferMin: setup.breakBufferMin,
    players: setup.players,
    rebuyProfile: setup.rebuyProfile,
    blinds: settings.blinds,
    stats,
    startingStack: settings.startingStack,
    rebuyStack: settings.rebuyStack,
  });
}

function getEffectiveLevelMinutes(rec) {
  return setup.manualOverride ? setup.levelMinutes : rec.recommendedMinutes;
}

// ==================== WAKE LOCK ====================
async function requestWakeLock() {
  if (!settings.wakeLockEnabled || !inTimerView || document.visibilityState !== "visible") {
    return;
  }
  if (!("wakeLock" in navigator)) {
    updateWakeDot();
    return;
  }
  try {
    if (wakeLockSentinel && !wakeLockSentinel.released) {
      updateWakeDot();
      return;
    }
    wakeLockSentinel = await navigator.wakeLock.request("screen");
    wakeLockSentinel.addEventListener("release", () => {
      updateWakeDot();
    });
  } catch {
    wakeLockSentinel = null;
  }
  updateWakeDot();
}

async function releaseWakeLock() {
  if (wakeLockSentinel) {
    try {
      await wakeLockSentinel.release();
    } catch {
      // ignore
    }
    wakeLockSentinel = null;
  }
  updateWakeDot();
}

function updateWakeDot() {
  const active = Boolean(wakeLockSentinel && !wakeLockSentinel.released && settings.wakeLockEnabled);
  $("timer-wake-dot").classList.toggle("hidden", !active);
}

// ==================== MODALS / SHEETS ====================
function openSheet(sheetId) {
  closeAllSheets();
  openSheetId = sheetId;
  $("modal-backdrop").classList.remove("hidden");
  $(sheetId).classList.remove("hidden");

  if (sheetId === "schedule-sheet") renderScheduleSheet();
  if (sheetId === "stats-sheet") renderStatsSheet();
  if (sheetId === "settings-sheet") renderSettingsSheet();
  if (sheetId === "game-menu-sheet") renderGameMenuSheet();
  if (sheetId === "save-preset-sheet") renderSavePresetSheet();
}

function closeAllSheets() {
  $("modal-backdrop").classList.add("hidden");
  document.querySelectorAll(".sheet").forEach((s) => s.classList.add("hidden"));
  $("reset-confirm-row")?.classList.add("hidden");
  openSheetId = null;
}

// ==================== SETUP VIEW RENDERING ====================
function initStaticControls() {
  // Player quick pills (4..10)
  const playerPills = $("players-pills");
  playerPills.innerHTML = "";
  for (let p = 4; p <= 10; p++) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "pill-btn";
    btn.dataset.players = String(p);
    btn.textContent = String(p);
    btn.addEventListener("click", () => {
      setup.players = p;
      setup.activePresetId = null;
      if (!setup.manualOverride) setup.levelMinutes = computeSetupRec().recommendedMinutes;
      saveSetup(setup);
      renderSetup();
    });
    playerPills.appendChild(btn);
  }

  // Total window quick pills
  const windowOptions = [
    { min: 120, label: "2 óra" },
    { min: 150, label: "2,5 ó" },
    { min: 180, label: "3 óra" },
    { min: 210, label: "3,5 ó" },
    { min: 240, label: "4 óra" },
    { min: 270, label: "4,5 ó" },
  ];
  const windowPills = $("window-pills");
  windowPills.innerHTML = "";
  for (const opt of windowOptions) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "pill-btn";
    btn.dataset.window = String(opt.min);
    btn.textContent = opt.label;
    btn.addEventListener("click", () => {
      setup.totalWindowMin = opt.min;
      setup.activePresetId = null;
      if (setup.breakBufferMin > opt.min - 30) {
        setup.breakBufferMin = Math.max(0, opt.min - 30);
      }
      if (!setup.manualOverride) setup.levelMinutes = computeSetupRec().recommendedMinutes;
      saveSetup(setup);
      renderSetup();
    });
    windowPills.appendChild(btn);
  }

  // Break buffer quick pills
  const breakOptions = [0, 15, 30, 45, 60];
  const breakPills = $("break-pills");
  breakPills.innerHTML = "";
  for (const min of breakOptions) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "pill-btn pill-amber-active";
    btn.dataset.break = String(min);
    btn.textContent = `${min} p`;
    btn.addEventListener("click", () => {
      setup.breakBufferMin = Math.min(setup.totalWindowMin - 30, min);
      setup.activePresetId = null;
      if (!setup.manualOverride) setup.levelMinutes = computeSetupRec().recommendedMinutes;
      saveSetup(setup);
      renderSetup();
    });
    breakPills.appendChild(btn);
  }

  // Rebuy profile segmented control
  const seg = $("rebuy-segmented");
  seg.innerHTML = "";
  for (const profile of Object.values(REBUY_PROFILES)) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.dataset.profile = profile.id;
    btn.textContent = profile.label;
    btn.title = profile.description;
    btn.addEventListener("click", () => {
      setup.rebuyProfile = profile.id;
      setup.activePresetId = null;
      if (!setup.manualOverride) setup.levelMinutes = computeSetupRec().recommendedMinutes;
      saveSetup(setup);
      renderSetup();
    });
    seg.appendChild(btn);
  }
}

function renderPresets() {
  const list = $("presets-list");
  list.innerHTML = "";
  for (const preset of presets) {
    const card = document.createElement("div");
    card.className = `preset-card${setup.activePresetId === preset.id ? " active" : ""}`;
    card.setAttribute("role", "button");
    card.tabIndex = 0;

    const nameEl = document.createElement("div");
    nameEl.className = "preset-name";
    nameEl.textContent = preset.name;

    const metaEl = document.createElement("div");
    metaEl.className = "preset-meta";
    metaEl.textContent = `${preset.levelMinutes}p/szint · ${preset.breakBufferMin}p szünet`;

    card.append(nameEl, metaEl);

    if (!preset.builtIn) {
      const del = document.createElement("button");
      del.type = "button";
      del.className = "preset-delete";
      del.setAttribute("aria-label", `${preset.name} törlése`);
      del.textContent = "×";
      del.addEventListener("click", (e) => {
        e.stopPropagation();
        presets = presets.filter((p) => p.id !== preset.id);
        if (setup.activePresetId === preset.id) setup.activePresetId = null;
        savePresets(presets);
        saveSetup(setup);
        renderPresets();
        showToast("Mentett beállítás törölve");
      });
      card.appendChild(del);
    }

    const applyPreset = () => {
      setup.totalWindowMin = preset.totalWindowMin;
      setup.breakBufferMin = preset.breakBufferMin;
      setup.players = preset.players;
      setup.rebuyProfile = preset.rebuyProfile || "normal";
      setup.levelMinutes = preset.levelMinutes;
      setup.manualOverride = Boolean(preset.manualOverride);
      setup.activePresetId = preset.id;
      saveSetup(setup);
      renderSetup();
      showToast(`Kiválasztva: ${preset.name}`);
    };

    card.addEventListener("click", applyPreset);
    card.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        applyPreset();
      }
    });

    list.appendChild(card);
  }
}

function renderResumeBanner() {
  const banner = $("resume-banner");
  if (!game) {
    banner.classList.add("hidden");
    return;
  }
  const now = Date.now();
  const sync = syncRunningState(game, now);
  if (sync.leveledUp || sync.breakFinished) {
    game = sync.state;
    saveActiveGame(game);
  }
  const lvl = game.blinds[game.levelIndex] || game.blinds[0];
  const remMs = getCurrentRemainingMs(game, now);
  const isPaused = game.status === "paused";
  const isFinished = game.status === "finished";

  $("resume-dot").classList.toggle("paused", isPaused || isFinished);
  $("resume-title").textContent = isFinished
    ? "Befejezett parti"
    : isPaused
      ? "Szüneteltetett parti"
      : "Futó parti";
  $("resume-sub").textContent = `Szint ${game.levelIndex + 1}/${game.blinds.length} · ${formatBlindNumber(lvl.sb)}/${formatBlindNumber(lvl.bb)} · ${formatMmSs(remMs)}`;
  banner.classList.remove("hidden");
}

function renderSetup() {
  currentRecommendation = computeSetupRec();
  const rec = currentRecommendation;
  const levelMin = getEffectiveLevelMinutes(rec);

  $("stats-source-badge").textContent = `${stats.gamesCount} parti adata alapján`;
  renderResumeBanner();
  renderPresets();

  // Player controls
  $("players-value").textContent = String(setup.players);
  document.querySelectorAll("#players-pills .pill-btn").forEach((btn) => {
    btn.classList.toggle("active", Number(btn.dataset.players) === setup.players);
  });

  // Total window controls
  $("window-value").textContent = formatDurationHu(setup.totalWindowMin);
  $("window-slider").value = String(setup.totalWindowMin);
  document.querySelectorAll("#window-pills .pill-btn").forEach((btn) => {
    btn.classList.toggle("active", Number(btn.dataset.window) === setup.totalWindowMin);
  });

  // Break buffer controls
  $("break-value").textContent = `${setup.breakBufferMin} perc`;
  $("break-slider").max = String(Math.max(30, Math.min(90, setup.totalWindowMin - 30)));
  $("break-slider").value = String(setup.breakBufferMin);
  document.querySelectorAll("#break-pills .pill-btn").forEach((btn) => {
    btn.classList.toggle("active", Number(btn.dataset.break) === setup.breakBufferMin);
  });

  // Rebuy profile
  document.querySelectorAll("#rebuy-segmented button").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.profile === setup.rebuyProfile);
  });
  const lowR = Math.max(0, Math.floor(rec.expectedRebuys));
  const highR = Math.max(lowR, Math.ceil(rec.expectedRebuys));
  const rebuyRangeStr = lowR === highR ? `~${lowR}` : `~${lowR}–${highR}`;
  $("rebuy-estimate-label").textContent = `${rebuyRangeStr} rebuy · ${formatNumberHu(rec.expectedChips)} zseton`;

  // Start time toggle
  $("start-now-btn").classList.toggle("active", setup.startMode === "now");
  $("start-custom-btn").classList.toggle("active", setup.startMode === "custom");
  $("custom-start-input").classList.toggle("hidden", setup.startMode !== "custom");
  $("custom-start-input").value = setup.customStartTime || "21:00";

  // Recommendation card
  $("rec-minutes").textContent = String(levelMin);
  const badge = $("rec-mode-badge");
  const isManual = setup.manualOverride && setup.levelMinutes !== rec.recommendedMinutes;
  badge.textContent = isManual ? "Kézi beállítás" : "Ajánlott";
  badge.classList.toggle("manual", isManual);
  $("reset-recommended-btn").classList.toggle("hidden", !isManual);
  $("recommended-value-hint").textContent = String(rec.recommendedMinutes);

  const netPct = Math.round((rec.netPlayMin / rec.totalWindowMin) * 100);
  const breakPct = 100 - netPct;
  $("split-net").style.width = `${netPct}%`;
  $("split-break").style.width = `${breakPct}%`;
  $("net-play-label").textContent = formatDurationHu(rec.netPlayMin);
  $("break-legend-label").textContent = `${rec.breakBufferMin} perc`;

  // Schedule & ETAs
  const startTs = resolveStartTimestamp(setup.startMode, setup.customStartTime);
  const schedule = buildSchedule({
    blinds: settings.blinds,
    levelMinutes: levelMin,
    breakBufferMin: setup.breakBufferMin,
    startTimestamp: startTs,
    lvl600Idx: rec.lvl600Idx,
    lvl800Idx: rec.lvl800Idx,
  });

  const s600 = schedule[rec.lvl600Idx];
  const s800 = schedule[rec.lvl800Idx];
  const s1000 = schedule[rec.lvl1000Idx];
  const t600 = s600 ? formatClockTime(s600.wallStartMs) : "--:--";
  const t800 = s800 ? formatClockTime(s800.wallEndMs) : "--:--";
  const t800Start = s800 ? formatClockTime(s800.wallStartMs) : "--:--";
  const t1000 = s1000 ? formatClockTime(s1000.wallStartMs) : "--:--";

  $("eta-range").textContent = `~${t600}–${t800}`;
  $("eta-600").textContent = t600;
  $("eta-800").textContent = t800Start;
  $("eta-1000").textContent = t1000;

  $("rec-insight").textContent =
    `${setup.players} főnél a történeti adatok szerint ${rebuyRangeStr} rebuy várható ` +
    `(kb. ${formatNumberHu(rec.expectedChips)} zseton). BB 600-nál ez ~${formatDecimalHu(rec.totalBbAt600, 1)} BB, ` +
    `BB 800-nál ~${formatDecimalHu(rec.totalBbAt800, 1)} BB összesen az asztalon.`;

  // Blinds preview chips
  const chipsWrap = $("blinds-chips");
  chipsWrap.innerHTML = "";
  settings.blinds.forEach((lvl, idx) => {
    const chip = document.createElement("span");
    const isTypical = idx >= rec.lvl600Idx && idx <= rec.lvl800Idx;
    const isRare = lvl.bb >= 1000;
    chip.className = `blind-chip${isTypical ? " typical" : ""}${isRare ? " rare" : ""}`;
    chip.textContent = `${formatBlindNumber(lvl.sb)}/${formatBlindNumber(lvl.bb)}`;
    chipsWrap.appendChild(chip);
  });
}

// ==================== ACTIVE GAME LIFECYCLE ====================
function createAndStartNewGame() {
  const rec = computeSetupRec();
  const levelMin = getEffectiveLevelMinutes(rec);
  const now = Date.now();
  const durationMs = levelMin * 60_000;

  game = {
    id: now,
    status: "running", // "running" | "paused" | "finished"
    blinds: settings.blinds.map((b) => ({ ...b })),
    levelMinutes: levelMin,
    levelDurationMs: durationMs,
    levelIndex: 0,
    levelEndsAt: now + durationMs,
    remainingMs: durationMs,
    gameStartedAt: now,
    pauseStartedAt: null,
    totalPausedMs: 0,
    breakBufferMin: setup.breakBufferMin,
    totalWindowMin: setup.totalWindowMin,
    startingPlayers: setup.players,
    activePlayers: setup.players,
    rebuys: 0,
    startingStack: settings.startingStack,
    rebuyStack: settings.rebuyStack,
    warned60: false,
    lastTickSec: null,
    timedBreak: null,
  };

  saveActiveGame(game);
  enterTimerView();
  if (settings.soundEnabled && settings.pauseSounds) {
    soundEngine.playPauseToggle(false, settings.volume);
  }
}

function enterTimerView() {
  if (!game) return;
  inTimerView = true;
  sessionStorage.setItem("pokerora_in_timer", "1");
  $("setup-view").classList.add("hidden");
  $("timer-view").classList.remove("hidden");
  document.body.classList.add("timer-active");
  document.body.classList.toggle("oled-dim", Boolean(settings.oledDimMode));

  $("rotate-tip").classList.toggle("hidden", isRotateTipDismissed());

  requestWakeLock();
  clearInterval(tickIntervalId);
  tickIntervalId = setInterval(timerTick, 200);
  renderTimer();
}

function exitTimerViewToSetup() {
  inTimerView = false;
  sessionStorage.removeItem("pokerora_in_timer");
  clearInterval(tickIntervalId);
  tickIntervalId = null;
  hideFlashBanner();
  releaseWakeLock();
  document.body.classList.remove("timer-active");
  $("timer-view").classList.add("hidden");
  $("setup-view").classList.remove("hidden");
  renderSetup();
}

function togglePlayPause() {
  if (!game) return;
  const now = Date.now();
  soundEngine.unlock();

  if (game.status === "running") {
    game.remainingMs = getCurrentRemainingMs(game, now);
    game.levelEndsAt = null;
    game.status = "paused";
    game.pauseStartedAt = now;
    saveActiveGame(game);
    if (settings.soundEnabled && settings.pauseSounds) {
      soundEngine.playPauseToggle(true, settings.volume);
    }
    showToast("Óra megállítva (Szünet)");
  } else if (game.status === "paused") {
    // Cancel any active timed break and commit paused time
    if (game.timedBreak) {
      game.timedBreak = null;
    }
    if (game.pauseStartedAt != null) {
      game.totalPausedMs = (game.totalPausedMs || 0) + Math.max(0, now - game.pauseStartedAt);
      game.pauseStartedAt = null;
    }
    const rem = Math.max(1000, game.remainingMs || game.levelDurationMs);
    game.remainingMs = rem;
    game.levelEndsAt = now + rem;
    game.status = "running";
    saveActiveGame(game);
    if (settings.soundEnabled && settings.pauseSounds) {
      soundEngine.playPauseToggle(false, settings.volume);
    }
    requestWakeLock();
    showToast("Óra elindítva");
  } else if (game.status === "finished") {
    // Restart current final level if user hits Play at 00:00
    game.remainingMs = game.levelDurationMs;
    game.levelEndsAt = now + game.levelDurationMs;
    game.status = "running";
    game.warned60 = false;
    game.lastTickSec = null;
    saveActiveGame(game);
    showToast("Utolsó szint újraindítva");
  }

  renderTimer();
}

function handleShiftMinutes(deltaSec) {
  if (!game) return;
  const now = Date.now();
  soundEngine.unlock();

  // If timed break is active, adjust the break clock cleanly
  if (game.timedBreak && game.status === "paused" && !game.timedBreak.finished) {
    const newEnds = Math.max(now + 1000, game.timedBreak.endsAt + deltaSec * 1000);
    game.timedBreak.endsAt = newEnds;
    saveActiveGame(game);
    showToast(deltaSec > 0 ? "Szünet +1 perc" : "Szünet −1 perc", 1200);
    renderTimer();
    return;
  }

  const prevLevel = game.levelIndex;
  const res = shiftTimerSeconds(game, deltaSec, now);
  game = res.state;
  saveActiveGame(game);

  if (game.levelIndex !== prevLevel) {
    showToast(`Szint ${game.levelIndex + 1} (${formatBlindNumber(game.blinds[game.levelIndex].sb)}/${formatBlindNumber(game.blinds[game.levelIndex].bb)})`, 1600);
  } else {
    showToast(deltaSec > 0 ? "↺ 1 perc hátra (+01:00)" : "1 perc előre (−01:00) ↻", 1200);
  }

  renderTimer();
}

function jumpToLevel(newIndex) {
  if (!game) return;
  const clamped = Math.max(0, Math.min(game.blinds.length - 1, newIndex));
  const now = Date.now();
  game.levelIndex = clamped;
  game.remainingMs = game.levelDurationMs;
  game.warned60 = false;
  game.lastTickSec = null;
  game.timedBreak = null;
  if (game.status === "finished") {
    game.status = "paused";
    game.pauseStartedAt = now;
    game.levelEndsAt = null;
  } else if (game.status === "running") {
    game.levelEndsAt = now + game.levelDurationMs;
  }
  saveActiveGame(game);
  const lvl = game.blinds[clamped];
  showToast(`Szint ${clamped + 1}: ${formatBlindNumber(lvl.sb)} / ${formatBlindNumber(lvl.bb)}`);
  renderTimer();
}

function startTimedBreak(minutes) {
  if (!game) return;
  const now = Date.now();
  soundEngine.unlock();

  if (game.status === "running") {
    game.remainingMs = getCurrentRemainingMs(game, now);
    game.levelEndsAt = null;
    game.status = "paused";
    game.pauseStartedAt = now;
  } else if (game.pauseStartedAt == null) {
    game.pauseStartedAt = now;
  }

  const durMs = minutes * 60_000;
  game.timedBreak = {
    durationMs: durMs,
    endsAt: now + durMs,
    finished: false,
  };
  saveActiveGame(game);
  closeAllSheets();
  showToast(`${minutes} perces szünet indult`);
  renderTimer();
}

function endTimedBreakAndResume() {
  if (!game) return;
  game.timedBreak = null;
  const now = Date.now();
  if (game.pauseStartedAt != null) {
    game.totalPausedMs = (game.totalPausedMs || 0) + Math.max(0, now - game.pauseStartedAt);
    game.pauseStartedAt = null;
  }
  const rem = Math.max(1000, game.remainingMs || game.levelDurationMs);
  game.remainingMs = rem;
  game.levelEndsAt = now + rem;
  game.status = "running";
  saveActiveGame(game);
  hideFlashBanner();
  closeAllSheets();
  if (settings.soundEnabled && settings.pauseSounds) {
    soundEngine.playPauseToggle(false, settings.volume);
  }
  requestWakeLock();
  showToast("Szünet vége, játék folytatódik");
  renderTimer();
}

function timerTick() {
  if (!game || !inTimerView) return;
  const now = Date.now();

  const sync = syncRunningState(game, now);
  if (sync.leveledUp || sync.breakFinished) {
    game = sync.state;
    saveActiveGame(game);

    if (sync.breakFinished) {
      if (settings.soundEnabled) {
        soundEngine.playBreakEnd(settings.volume);
      }
      vibratePattern([220, 120, 220, 120, 350], settings.vibrateEnabled);
      showFlashBanner("VÉGE A SZÜNETNEK", "00:00", "Koppints a Folytatás gombra", true);
    }

    if (sync.leveledUp) {
      const lvl = game.blinds[game.levelIndex];
      if (settings.soundEnabled) {
        soundEngine.playLevelUp(settings.soundStyle, settings.volume);
      }
      vibratePattern([260, 120, 260, 120, 420], settings.vibrateEnabled);
      if (sync.reachedFinalEnd) {
        showFlashBanner("UTOLSÓ SZINT VÉGE", `${formatBlindNumber(lvl.sb)} / ${formatBlindNumber(lvl.bb)}`, "A nagyvak elérte a végét");
      } else {
        showFlashBanner(
          "ÚJ VAKSZINT",
          `${formatBlindNumber(lvl.sb)} / ${formatBlindNumber(lvl.bb)}`,
          `Szint ${game.levelIndex + 1} / ${game.blinds.length}`
        );
      }
    }
  } else if (game.status === "running") {
    const rem = getCurrentRemainingMs(game, now);
    if (settings.warnOneMinute && !game.warned60 && rem <= 60_000 && rem > 10_500) {
      game.warned60 = true;
      saveActiveGame(game);
      if (settings.soundEnabled) {
        soundEngine.playOneMinuteWarning(settings.volume);
      }
      vibratePattern([140, 80, 140], settings.vibrateEnabled);
      showToast("1 perc van hátra ebből a szintből", 2400);
    } else if (settings.countdownTenSec && rem > 0 && rem <= 10_000) {
      const sec = Math.ceil(rem / 1000);
      if (sec !== game.lastTickSec) {
        game.lastTickSec = sec;
        if (settings.soundEnabled) {
          soundEngine.playCountdownTick(settings.volume, sec === 1);
        }
      }
    }
  }

  renderTimer();
}

function renderTimer() {
  if (!game) return;
  const now = Date.now();
  const lvl = game.blinds[game.levelIndex];
  const nextLvl = game.blinds[game.levelIndex + 1] || null;
  const remMs = getCurrentRemainingMs(game, now);
  const inTimedBreak = Boolean(game.timedBreak && game.status === "paused");

  // Level badge & top bar
  $("timer-level-badge").textContent = `SZINT ${game.levelIndex + 1} / ${game.blinds.length}`;
  $("timer-wall-clock").textContent = formatClockTime(now);

  // Live chips bar (optional, keeps display ultra clean by default)
  const totalChips = (game.startingPlayers + game.rebuys) * game.startingStack;
  const avgStack = game.activePlayers > 0 ? Math.round(totalChips / game.activePlayers) : totalChips;
  const avgBb = Math.round(avgStack / Math.max(1, lvl.bb));
  const chipsPill = $("timer-live-chips");
  chipsPill.classList.toggle("hidden", !settings.showLiveStatsBar);
  if (settings.showLiveStatsBar) {
    chipsPill.textContent = `${game.activePlayers}/${game.startingPlayers} fő · ${game.rebuys}R · ${avgBb}BB`;
  }

  // Status badge & view state class
  const viewEl = $("timer-view");
  const statusBadge = $("timer-status-badge");
  viewEl.classList.remove("state-paused", "state-warn", "state-critical", "state-finished");
  statusBadge.classList.remove("hidden", "final");

  if (game.status === "finished") {
    viewEl.classList.add("state-finished");
    statusBadge.textContent = "VÉGE";
    statusBadge.classList.add("final");
  } else if (game.status === "paused") {
    viewEl.classList.add("state-paused");
    statusBadge.textContent = inTimedBreak ? "SZÜNETÓRA" : "SZÜNET";
  } else if (remMs <= 10_000 && remMs > 0) {
    viewEl.classList.add("state-critical");
    statusBadge.textContent = "VÁLTÁS";
    statusBadge.classList.add("final");
  } else if (remMs <= 60_000 && remMs > 0) {
    viewEl.classList.add("state-warn");
    statusBadge.textContent = "1 PERC";
  } else if (lvl.bb >= 1000) {
    statusBadge.textContent = "UTOLSÓ SZINT";
  } else {
    statusBadge.classList.add("hidden");
  }

  // Blinds hero (always show current SB & BB clearly)
  $("timer-sb").textContent = formatBlindNumber(lvl.sb);
  $("timer-bb").textContent = formatBlindNumber(lvl.bb);

  // Countdown digits & progress bar
  if (inTimedBreak) {
    const breakRem = Math.max(0, game.timedBreak.endsAt - now);
    const pct = Math.max(0, Math.min(100, (breakRem / game.timedBreak.durationMs) * 100));
    $("timed-break-caption").classList.remove("hidden");
    $("timed-break-caption").textContent = game.timedBreak.finished
      ? "A SZÜNET LEJÁRT"
      : "SZÜNET VISSZASZÁMLÁLÓ";
    $("timed-break-sub").classList.remove("hidden");
    $("timed-break-sub").textContent = `Főóra megállítva: ${formatMmSs(remMs)}`;
    $("timer-countdown").textContent = formatMmSs(breakRem);
    $("timer-progress-fill").style.width = `${pct}%`;
  } else {
    const pct = Math.max(0, Math.min(100, (remMs / game.levelDurationMs) * 100));
    $("timed-break-caption").classList.add("hidden");
    $("timed-break-sub").classList.add("hidden");
    $("timer-countdown").textContent = formatMmSs(remMs);
    $("timer-progress-fill").style.width = `${pct}%`;
  }

  // Background row: Next level pushed gently into the background + ETA
  if (nextLvl) {
    $("timer-next-wrap").classList.remove("hidden");
    $("timer-next-blinds").textContent = `${formatBlindNumber(nextLvl.sb)} / ${formatBlindNumber(nextLvl.bb)}`;
  } else {
    $("timer-next-wrap").classList.remove("hidden");
    $("timer-next-blinds").textContent = "Nincs több szint";
  }

  const eta = estimateLiveFinishRange(game, now);
  if (game.status === "paused") {
    $("timer-eta-text").textContent =
      `Szünet: ${formatMmSs(eta.currentPauseMs)} · össz. ${formatMmSs(eta.totalPausedMs)} / ${game.breakBufferMin}:00`;
  } else if (game.levelIndex >= findLevelIndexByBb(game.blinds, 800)) {
    $("timer-eta-text").textContent = `Eddigi szünet: ${formatMmSs(eta.totalPausedMs)}`;
  } else {
    $("timer-eta-text").textContent = `BB 600–800: ~${formatClockTime(eta.at600Ms)}–${formatClockTime(eta.end800Ms)}`;
  }

  // Play / Pause button
  const pausedOrDone = game.status === "paused" || game.status === "finished";
  $("icon-pause").classList.toggle("hidden", pausedOrDone);
  $("icon-play").classList.toggle("hidden", !pausedOrDone);
  $("play-pause-label").textContent = game.status === "paused"
    ? "Folytatás"
    : game.status === "finished"
      ? "Újra"
      : "Szünet";

  // Top icon states
  $("timer-mute-btn").classList.toggle("muted", !settings.soundEnabled);
  $("icon-sound-on").classList.toggle("hidden", !settings.soundEnabled);
  $("icon-sound-off").classList.toggle("hidden", settings.soundEnabled);
  $("timer-dim-btn").classList.toggle("dim-active", Boolean(settings.oledDimMode));

  // If game menu sheet is open, keep live counters fresh
  if (openSheetId === "game-menu-sheet") {
    renderGameMenuLiveStats(eta);
  }
}

// ==================== SHEETS RENDERING ====================
function renderGameMenuLiveStats(etaArg = null) {
  if (!game) return;
  const eta = etaArg || estimateLiveFinishRange(game, Date.now());
  $("menu-paused-total").textContent = formatMmSs(eta.totalPausedMs);
  $("menu-paused-budget").textContent = `${game.breakBufferMin} perc`;
  $("menu-eta-600-800").textContent =
    `${formatClockTime(eta.at600Ms)}–${formatClockTime(eta.end800Ms)}`;

  const lvl = game.blinds[game.levelIndex];
  const totalChips = (game.startingPlayers + game.rebuys) * game.startingStack;
  const avgStack = game.activePlayers > 0 ? Math.round(totalChips / game.activePlayers) : totalChips;
  const avgBb = Math.round(avgStack / Math.max(1, lvl.bb));

  $("active-players-val").textContent = `${game.activePlayers} / ${game.startingPlayers}`;
  $("rebuys-val").textContent = String(game.rebuys);
  $("tracker-summary").textContent =
    `Összes zseton: ${formatNumberHu(totalChips)} · Átlag: ${formatNumberHu(avgStack)} (${avgBb} BB)`;
  $("toggle-live-bar-inline").checked = Boolean(settings.showLiveStatsBar);
  $("cancel-timed-break-btn").classList.toggle("hidden", !game.timedBreak);
}

function renderGameMenuSheet() {
  $("reset-confirm-row").classList.add("hidden");
  renderGameMenuLiveStats();
}

function renderSavePresetSheet() {
  const rec = computeSetupRec();
  const lvlMin = getEffectiveLevelMinutes(rec);
  $("preset-name-input").value = `${formatDurationHu(setup.totalWindowMin)} · ${setup.players} fő`;
  $("save-preset-summary").textContent =
    `${lvlMin} perc/szint · ${setup.players} fő · ${formatDurationHu(setup.totalWindowMin)} időkeret ` +
    `(${setup.breakBufferMin} perc szünettel) · Rebuy: ${REBUY_PROFILES[setup.rebuyProfile]?.label || "Szokásos"}`;
  setTimeout(() => $("preset-name-input").focus(), 120);
}

function renderScheduleSheet() {
  const usingGame = inTimerView && game;
  const blinds = usingGame ? game.blinds : settings.blinds;
  const lvlMin = usingGame ? game.levelMinutes : getEffectiveLevelMinutes(computeSetupRec());
  const breakMin = usingGame ? game.breakBufferMin : setup.breakBufferMin;
  const startTs = usingGame
    ? game.gameStartedAt + (game.totalPausedMs || 0)
    : resolveStartTimestamp(setup.startMode, setup.customStartTime);

  const lvl600Idx = findLevelIndexByBb(blinds, 600);
  const lvl800Idx = findLevelIndexByBb(blinds, 800);
  const schedule = buildSchedule({
    blinds,
    levelMinutes: lvlMin,
    breakBufferMin: breakMin,
    startTimestamp: usingGame ? game.gameStartedAt : startTs,
    lvl600Idx,
    lvl800Idx,
  });

  $("schedule-subtitle").textContent =
    `${lvlMin} perc/szint · ${breakMin} perc tervezett szünet elosztva · arany jelölés = szokásos befejezési zóna (BB 600–800).`;

  const container = $("schedule-list");
  container.innerHTML = "";
  for (const row of schedule) {
    const el = document.createElement("div");
    const isCurrent = usingGame && row.index === game.levelIndex;
    const isPast = usingGame && row.index < game.levelIndex;
    el.className = `schedule-row${isCurrent ? " current" : row.isTypicalZone ? " typical" : ""}${isPast ? " past" : ""}`;

    const lvlEl = document.createElement("div");
    lvlEl.className = "sch-lvl";
    lvlEl.textContent = `${row.levelNumber}.`;

    const blindsEl = document.createElement("div");
    blindsEl.className = "sch-blinds";
    blindsEl.textContent = `${formatBlindNumber(row.sb)} / ${formatBlindNumber(row.bb)}`;

    const tagEl = document.createElement("div");
    if (isCurrent) {
      tagEl.className = "sch-tag";
      tagEl.textContent = "Most";
    } else if (row.isTypicalZone) {
      tagEl.className = "sch-tag";
      tagEl.textContent = "Szokásos vég";
    } else if (row.isRareZone) {
      tagEl.className = "sch-tag";
      tagEl.style.opacity = "0.65";
      tagEl.textContent = "Ritka";
    }

    const timeEl = document.createElement("div");
    timeEl.className = "sch-time";
    timeEl.textContent = `~${formatClockTime(row.wallStartMs)} (+${row.netStartMin}p)`;

    el.append(lvlEl, blindsEl, tagEl, timeEl);
    container.appendChild(el);
  }
}

function renderStatsSheet() {
  $("stats-meta-note").textContent = `${stats.sourceLabel} · ${stats.dateRange}. Ezekből számolja az app a várható rebuy-t és a zsetonmennyiséget.`;

  const kpis = [
    { label: "Partik száma", value: String(stats.gamesCount) },
    { label: "Átlag játékos", value: `${formatDecimalHu(stats.avgPlayers, 1)} fő` },
    { label: "Átlag rebuy", value: `${formatDecimalHu(stats.avgRebuys, 1)} db` },
    { label: "Rebuy / fő", value: formatDecimalHu(stats.rebuyPerPlayer, 2) },
    { label: "Átlag összzseton", value: formatNumberHu(stats.avgTotalChips) },
    { label: "Osztás (deal)", value: `${Math.round(stats.dealRate * 100)}%` },
  ];

  const kpiGrid = $("stats-kpi-grid");
  kpiGrid.innerHTML = "";
  for (const k of kpis) {
    const card = document.createElement("div");
    card.className = "stats-kpi";
    card.innerHTML = `<div class="stats-kpi-label">${k.label}</div><div class="stats-kpi-value">${k.value}</div>`;
    kpiGrid.appendChild(card);
  }

  const bars = $("stats-bars");
  bars.innerHTML = "";
  const entries = Object.entries(stats.byPlayerCount)
    .map(([players, info]) => ({ players: Number(players), ...info }))
    .sort((a, b) => a.players - b.players);
  const maxAvg = Math.max(1, ...entries.map((e) => e.avgRebuys));

  for (const e of entries) {
    const row = document.createElement("div");
    row.className = "bar-row";
    const pct = Math.max(4, Math.round((e.avgRebuys / maxAvg) * 100));
    row.innerHTML = `
      <span><strong>${e.players}</strong> fő</span>
      <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
      <span class="bar-val">${formatDecimalHu(e.avgRebuys, 1)} db <small style="color:var(--text-muted)">(${e.games})</small></span>
    `;
    bars.appendChild(row);
  }
  $("import-feedback").classList.add("hidden");
}

function renderSettingsSheet() {
  $("setting-sound-enabled").checked = Boolean(settings.soundEnabled);
  document.querySelectorAll("#sound-style-seg button").forEach((b) => {
    b.classList.toggle("active", b.dataset.style === settings.soundStyle);
  });
  const volPct = Math.round((settings.volume ?? 0.9) * 100);
  $("setting-volume").value = String(volPct);
  $("setting-volume-val").textContent = `${volPct}%`;
  $("setting-warn-60").checked = Boolean(settings.warnOneMinute);
  $("setting-countdown-10").checked = Boolean(settings.countdownTenSec);
  $("setting-pause-sounds").checked = Boolean(settings.pauseSounds);
  $("setting-wakelock").checked = Boolean(settings.wakeLockEnabled);
  $("setting-live-bar").checked = Boolean(settings.showLiveStatsBar);
  $("setting-oled-dim").checked = Boolean(settings.oledDimMode);
  $("blinds-csv-input").value = settings.blinds.map((b) => b.bb).join(", ");
  $("blinds-editor-error").classList.add("hidden");
}

// ==================== EVENT WIRING ====================
function bindEvents() {
  // Setup header
  $("open-stats-btn").addEventListener("click", () => openSheet("stats-sheet"));
  $("open-settings-btn").addEventListener("click", () => openSheet("settings-sheet"));
  $("open-schedule-btn").addEventListener("click", () => openSheet("schedule-sheet"));
  $("save-preset-open-btn").addEventListener("click", () => openSheet("save-preset-sheet"));

  // Resume banner
  $("resume-game-btn").addEventListener("click", () => {
    soundEngine.unlock();
    enterTimerView();
  });
  $("discard-game-btn").addEventListener("click", () => {
    game = null;
    saveActiveGame(null);
    renderResumeBanner();
    showToast("Futó parti törölve");
  });

  // Players steppers
  $("players-dec").addEventListener("click", () => {
    setup.players = Math.max(2, setup.players - 1);
    setup.activePresetId = null;
    if (!setup.manualOverride) setup.levelMinutes = computeSetupRec().recommendedMinutes;
    saveSetup(setup);
    renderSetup();
  });
  $("players-inc").addEventListener("click", () => {
    setup.players = Math.min(20, setup.players + 1);
    setup.activePresetId = null;
    if (!setup.manualOverride) setup.levelMinutes = computeSetupRec().recommendedMinutes;
    saveSetup(setup);
    renderSetup();
  });

  // Window slider
  $("window-slider").addEventListener("input", (e) => {
    setup.totalWindowMin = Number(e.target.value);
    setup.activePresetId = null;
    if (setup.breakBufferMin > setup.totalWindowMin - 30) {
      setup.breakBufferMin = Math.max(0, setup.totalWindowMin - 30);
    }
    if (!setup.manualOverride) setup.levelMinutes = computeSetupRec().recommendedMinutes;
    saveSetup(setup);
    renderSetup();
  });

  // Break slider
  $("break-slider").addEventListener("input", (e) => {
    setup.breakBufferMin = Number(e.target.value);
    setup.activePresetId = null;
    if (!setup.manualOverride) setup.levelMinutes = computeSetupRec().recommendedMinutes;
    saveSetup(setup);
    renderSetup();
  });

  // Start time toggle
  $("start-now-btn").addEventListener("click", () => {
    setup.startMode = "now";
    saveSetup(setup);
    renderSetup();
  });
  $("start-custom-btn").addEventListener("click", () => {
    setup.startMode = "custom";
    saveSetup(setup);
    renderSetup();
  });
  $("custom-start-input").addEventListener("input", (e) => {
    setup.customStartTime = e.target.value || "21:00";
    saveSetup(setup);
    renderSetup();
  });

  // Level minutes override steppers
  $("level-min-dec").addEventListener("click", () => {
    const base = getEffectiveLevelMinutes(computeSetupRec());
    setup.levelMinutes = Math.max(3, base - 1);
    setup.manualOverride = true;
    setup.activePresetId = null;
    saveSetup(setup);
    renderSetup();
  });
  $("level-min-inc").addEventListener("click", () => {
    const base = getEffectiveLevelMinutes(computeSetupRec());
    setup.levelMinutes = Math.min(60, base + 1);
    setup.manualOverride = true;
    setup.activePresetId = null;
    saveSetup(setup);
    renderSetup();
  });
  $("reset-recommended-btn").addEventListener("click", () => {
    setup.manualOverride = false;
    setup.levelMinutes = computeSetupRec().recommendedMinutes;
    setup.activePresetId = null;
    saveSetup(setup);
    renderSetup();
  });

  // Start game CTA
  $("start-game-btn").addEventListener("click", async () => {
    await soundEngine.unlock();
    createAndStartNewGame();
  });

  // Timer controls
  $("play-pause-btn").addEventListener("click", togglePlayPause);
  $("rewind-min-btn").addEventListener("click", () => handleShiftMinutes(+60));
  $("forward-min-btn").addEventListener("click", () => handleShiftMinutes(-60));
  $("level-up-banner").addEventListener("click", hideFlashBanner);

  $("timer-mute-btn").addEventListener("click", () => {
    settings.soundEnabled = !settings.soundEnabled;
    saveSettings(settings);
    if (settings.soundEnabled) soundEngine.unlock();
    renderTimer();
    showToast(settings.soundEnabled ? "Hang bekapcsolva" : "Hang elnémítva");
  });

  $("timer-dim-btn").addEventListener("click", () => {
    settings.oledDimMode = !settings.oledDimMode;
    saveSettings(settings);
    document.body.classList.toggle("oled-dim", settings.oledDimMode);
    renderTimer();
    showToast(settings.oledDimMode ? "Extra sötét OLED mód" : "Normál fényerő");
  });

  $("timer-menu-btn").addEventListener("click", () => openSheet("game-menu-sheet"));

  $("rotate-tip-close").addEventListener("click", () => {
    dismissRotateTip();
    $("rotate-tip").classList.add("hidden");
  });

  // Game menu sheet controls
  $("prev-level-btn").addEventListener("click", () => jumpToLevel(game.levelIndex - 1));
  $("restart-level-btn").addEventListener("click", () => jumpToLevel(game.levelIndex));
  $("next-level-btn").addEventListener("click", () => jumpToLevel(game.levelIndex + 1));

  document.querySelectorAll(".timed-break-btn").forEach((btn) => {
    btn.addEventListener("click", () => startTimedBreak(Number(btn.dataset.minutes)));
  });
  $("cancel-timed-break-btn").addEventListener("click", endTimedBreakAndResume);

  $("toggle-live-bar-inline").addEventListener("change", (e) => {
    settings.showLiveStatsBar = e.target.checked;
    saveSettings(settings);
    renderTimer();
  });

  $("active-players-dec").addEventListener("click", () => {
    if (!game) return;
    game.activePlayers = Math.max(1, game.activePlayers - 1);
    saveActiveGame(game);
    renderGameMenuLiveStats();
    renderTimer();
  });
  $("active-players-inc").addEventListener("click", () => {
    if (!game) return;
    game.activePlayers = Math.min(game.startingPlayers + 5, game.activePlayers + 1);
    saveActiveGame(game);
    renderGameMenuLiveStats();
    renderTimer();
  });
  $("rebuys-dec").addEventListener("click", () => {
    if (!game) return;
    game.rebuys = Math.max(0, game.rebuys - 1);
    saveActiveGame(game);
    renderGameMenuLiveStats();
    renderTimer();
  });
  $("rebuys-inc").addEventListener("click", () => {
    if (!game) return;
    game.rebuys += 1;
    saveActiveGame(game);
    renderGameMenuLiveStats();
    renderTimer();
  });

  $("menu-open-schedule-btn").addEventListener("click", () => openSheet("schedule-sheet"));
  $("menu-open-settings-btn").addEventListener("click", () => openSheet("settings-sheet"));
  $("back-to-setup-btn").addEventListener("click", () => {
    closeAllSheets();
    exitTimerViewToSetup();
  });

  $("reset-game-btn").addEventListener("click", () => {
    $("reset-confirm-row").classList.remove("hidden");
  });
  $("reset-cancel-btn").addEventListener("click", () => {
    $("reset-confirm-row").classList.add("hidden");
  });
  $("reset-confirm-btn").addEventListener("click", () => {
    game = null;
    saveActiveGame(null);
    closeAllSheets();
    exitTimerViewToSetup();
    showToast("Parti nullázva");
  });

  // Save preset sheet
  $("confirm-save-preset-btn").addEventListener("click", () => {
    const rawName = $("preset-name-input").value.trim();
    const rec = computeSetupRec();
    const lvlMin = getEffectiveLevelMinutes(rec);
    const name = rawName || `${formatDurationHu(setup.totalWindowMin)} · ${lvlMin}p`;
    const newPreset = {
      id: `custom-${Date.now()}`,
      name,
      totalWindowMin: setup.totalWindowMin,
      breakBufferMin: setup.breakBufferMin,
      players: setup.players,
      levelMinutes: lvlMin,
      rebuyProfile: setup.rebuyProfile,
      manualOverride: setup.manualOverride && lvlMin !== rec.recommendedMinutes,
      builtIn: false,
    };
    presets.unshift(newPreset);
    setup.activePresetId = newPreset.id;
    savePresets(presets);
    saveSetup(setup);
    closeAllSheets();
    renderPresets();
    showToast(`Mentve: ${name}`);
  });

  // Stats JSON import
  $("import-json-input").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const feedback = $("import-feedback");
    try {
      const text = await file.text();
      stats = parseHistoryJson(text);
      saveStats(stats);
      if (!setup.manualOverride) setup.levelMinutes = computeSetupRec().recommendedMinutes;
      saveSetup(setup);
      renderSetup();
      renderStatsSheet();
      feedback.textContent = `Sikeresen betöltve: ${stats.gamesCount} parti (${stats.dateRange}).`;
      feedback.classList.remove("hidden", "error");
    } catch (err) {
      feedback.textContent = err?.message || "Hiba a JSON beolvasásakor.";
      feedback.classList.remove("hidden");
      feedback.classList.add("error");
    } finally {
      e.target.value = "";
    }
  });

  $("reset-stats-btn").addEventListener("click", () => {
    stats = resetStatsToDefault();
    if (!setup.manualOverride) setup.levelMinutes = computeSetupRec().recommendedMinutes;
    saveSetup(setup);
    renderSetup();
    renderStatsSheet();
    showToast("Visszaállítva a beépített 39 partira");
  });

  // Settings sheet
  $("setting-sound-enabled").addEventListener("change", (e) => {
    settings.soundEnabled = e.target.checked;
    saveSettings(settings);
    if (settings.soundEnabled) soundEngine.unlock();
    if (inTimerView) renderTimer();
  });

  document.querySelectorAll("#sound-style-seg button").forEach((btn) => {
    btn.addEventListener("click", async () => {
      settings.soundStyle = btn.dataset.style;
      saveSettings(settings);
      renderSettingsSheet();
      await soundEngine.unlock();
      soundEngine.playLevelUp(settings.soundStyle, settings.volume);
    });
  });

  $("setting-volume").addEventListener("input", (e) => {
    const pct = Number(e.target.value);
    settings.volume = pct / 100;
    $("setting-volume-val").textContent = `${pct}%`;
    saveSettings(settings);
  });

  $("test-level-sound-btn").addEventListener("click", async () => {
    await soundEngine.unlock();
    soundEngine.playLevelUp(settings.soundStyle, settings.volume);
    showToast("Szintváltás hang lejátszva");
  });

  $("test-warn-sound-btn").addEventListener("click", async () => {
    await soundEngine.unlock();
    soundEngine.playOneMinuteWarning(settings.volume);
    showToast("1 perces jelzés lejátszva");
  });

  $("setting-warn-60").addEventListener("change", (e) => {
    settings.warnOneMinute = e.target.checked;
    saveSettings(settings);
  });
  $("setting-countdown-10").addEventListener("change", (e) => {
    settings.countdownTenSec = e.target.checked;
    saveSettings(settings);
  });
  $("setting-pause-sounds").addEventListener("change", (e) => {
    settings.pauseSounds = e.target.checked;
    saveSettings(settings);
  });
  $("setting-wakelock").addEventListener("change", (e) => {
    settings.wakeLockEnabled = e.target.checked;
    saveSettings(settings);
    if (e.target.checked && inTimerView) requestWakeLock();
    else releaseWakeLock();
  });
  $("setting-live-bar").addEventListener("change", (e) => {
    settings.showLiveStatsBar = e.target.checked;
    saveSettings(settings);
    if (inTimerView) renderTimer();
  });
  $("setting-oled-dim").addEventListener("change", (e) => {
    settings.oledDimMode = e.target.checked;
    saveSettings(settings);
    document.body.classList.toggle("oled-dim", Boolean(settings.oledDimMode && inTimerView));
    if (inTimerView) renderTimer();
  });

  // Blind editor
  $("toggle-blind-editor-btn").addEventListener("click", () => {
    $("blind-editor-wrap").classList.toggle("hidden");
  });
  $("reset-blinds-btn").addEventListener("click", () => {
    settings.blinds = DEFAULT_BLINDS.map((b) => ({ ...b }));
    saveSettings(settings);
    $("blinds-csv-input").value = settings.blinds.map((b) => b.bb).join(", ");
    $("blinds-editor-error").classList.add("hidden");
    renderSetup();
    showToast("Alap vakok visszaállítva");
  });
  $("save-blinds-btn").addEventListener("click", () => {
    const raw = $("blinds-csv-input").value;
    const nums = raw
      .split(/[\s,;]+/)
      .map((s) => Number(s))
      .filter((n) => Number.isFinite(n) && n > 0);
    const errEl = $("blinds-editor-error");
    if (nums.length < 2) {
      errEl.textContent = "Legalább 2 pozitív nagyvak értéket adj meg.";
      errEl.classList.remove("hidden");
      return;
    }
    const sorted = [...new Set(nums)].sort((a, b) => a - b);
    settings.blinds = sorted.map((bb) => ({
      bb,
      sb: bb / 2,
      typicalZone: bb >= 600 && bb <= 800,
      rareZone: bb >= 1000,
    }));
    saveSettings(settings);
    errEl.classList.add("hidden");
    renderSetup();
    showToast("Vakstruktúra frissítve");
  });

  // Closing sheets
  $("modal-backdrop").addEventListener("click", closeAllSheets);
  document.querySelectorAll(".sheet-close").forEach((btn) => {
    btn.addEventListener("click", closeAllSheets);
  });

  // Keyboard shortcuts (nice for testing on desktop too!)
  window.addEventListener("keydown", (e) => {
    if (openSheetId) {
      if (e.key === "Escape") closeAllSheets();
      return;
    }
    if (!inTimerView) return;
    if (e.code === "Space") {
      e.preventDefault();
      togglePlayPause();
    } else if (e.key === "ArrowLeft") {
      handleShiftMinutes(+60);
    } else if (e.key === "ArrowRight") {
      handleShiftMinutes(-60);
    }
  });

  // Re-sync clock & wake lock on iOS app resume / tab switch
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      if (inTimerView) {
        timerTick();
        requestWakeLock();
      } else {
        renderSetup();
      }
    }
  });
}

// ==================== BOOT ====================
function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  if (location.protocol !== "https:" && location.protocol !== "http:") return;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {
      // Non-fatal offline registration error
    });
  });
}

function boot() {
  initStaticControls();
  bindEvents();
  renderSetup();

  // Keep "Most" ETA clock gently updated while idling on setup screen
  setupClockIntervalId = setInterval(() => {
    if (!inTimerView && setup.startMode === "now") {
      renderSetup();
    }
  }, 30_000);

  // If the user refreshed Safari while already inside the live timer, restore straight into it
  if (game && sessionStorage.getItem("pokerora_in_timer") === "1") {
    const sync = syncRunningState(game, Date.now());
    game = sync.state;
    saveActiveGame(game);
    enterTimerView();
  }

  registerServiceWorker();
}

boot();
