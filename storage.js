import { BUILT_IN_STATS, DEFAULT_PRESETS, DEFAULT_SETTINGS, DEFAULT_SETUP } from "./data.js";

const KEYS = {
  presets: "pokerora_presets_v1",
  settings: "pokerora_settings_v1",
  setup: "pokerora_setup_v1",
  stats: "pokerora_stats_v1",
  activeGame: "pokerora_game_v1",
  rotateTipDismissed: "pokerora_rotate_tip_v1",
};

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function loadPresets() {
  const saved = readJson(KEYS.presets, null);
  if (!Array.isArray(saved) || saved.length === 0) {
    return DEFAULT_PRESETS.map((p) => ({ ...p }));
  }
  return saved;
}

export function savePresets(presets) {
  return writeJson(KEYS.presets, presets);
}

export function loadSettings() {
  const saved = readJson(KEYS.settings, null);
  if (!saved || typeof saved !== "object") {
    return { ...DEFAULT_SETTINGS, blinds: DEFAULT_SETTINGS.blinds.map((b) => ({ ...b })) };
  }
  return {
    ...DEFAULT_SETTINGS,
    ...saved,
    blinds:
      Array.isArray(saved.blinds) && saved.blinds.length >= 2
        ? saved.blinds.map((b) => ({ bb: Number(b.bb), sb: Number(b.sb), typicalZone: !!b.typicalZone, rareZone: !!b.rareZone }))
        : DEFAULT_SETTINGS.blinds.map((b) => ({ ...b })),
  };
}

export function saveSettings(settings) {
  return writeJson(KEYS.settings, settings);
}

export function loadSetup() {
  const saved = readJson(KEYS.setup, null);
  if (!saved || typeof saved !== "object") {
    return { ...DEFAULT_SETUP };
  }
  return { ...DEFAULT_SETUP, ...saved };
}

export function saveSetup(setup) {
  return writeJson(KEYS.setup, setup);
}

export function loadStats() {
  const saved = readJson(KEYS.stats, null);
  if (!saved || typeof saved !== "object" || !saved.byPlayerCount) {
    return { ...BUILT_IN_STATS };
  }
  return saved;
}

export function saveStats(stats) {
  return writeJson(KEYS.stats, stats);
}

export function resetStatsToDefault() {
  try {
    localStorage.removeItem(KEYS.stats);
  } catch {
    // ignore
  }
  return { ...BUILT_IN_STATS };
}

export function loadActiveGame() {
  const saved = readJson(KEYS.activeGame, null);
  if (!saved || typeof saved !== "object" || !Array.isArray(saved.blinds)) return null;
  return saved;
}

export function saveActiveGame(game) {
  if (!game) {
    try {
      localStorage.removeItem(KEYS.activeGame);
    } catch {
      // ignore
    }
    return true;
  }
  return writeJson(KEYS.activeGame, game);
}

export function isRotateTipDismissed() {
  try {
    return localStorage.getItem(KEYS.rotateTipDismissed) === "1";
  } catch {
    return false;
  }
}

export function dismissRotateTip() {
  try {
    localStorage.setItem(KEYS.rotateTipDismissed, "1");
  } catch {
    // ignore
  }
}
