// Built-in historical stats extracted from the user's 39 recorded poker nights (2026-05-22 – 2026-12-29)
export const DEFAULT_BLINDS = [
  { bb: 20, sb: 10 },
  { bb: 30, sb: 15 },
  { bb: 40, sb: 20 },
  { bb: 50, sb: 25 },
  { bb: 100, sb: 50 },
  { bb: 150, sb: 75 },
  { bb: 200, sb: 100 },
  { bb: 300, sb: 150 },
  { bb: 400, sb: 200 },
  { bb: 600, sb: 300, typicalZone: true },
  { bb: 800, sb: 400, typicalZone: true },
  { bb: 1000, sb: 500, rareZone: true },
];

export const STARTING_STACK = 1000;
export const REBUY_STACK = 1000;
export const DEFAULT_FINISH_MIN_BB = 600;
export const DEFAULT_FINISH_MAX_BB = 800;

export const BUILT_IN_STATS = {
  sourceLabel: "Beépített történeti adatok (39 parti)",
  dateRange: "2026. 05. 22. – 2026. 12. 29.",
  gamesCount: 39,
  registeredPlayers: 23,
  avgPlayers: 6.82,
  avgRebuys: 4.74,
  rebuyPerPlayer: 0.695,
  recentGamesCount: 15,
  recentAvgPlayers: 7.13,
  recentAvgRebuys: 5.27,
  recentRebuyPerPlayer: 0.738,
  avgTotalChips: 11564,
  dealCount: 13,
  dealRate: 0.333,
  byPlayerCount: {
    4: { games: 2, avgRebuys: 3.5, minRebuys: 3, maxRebuys: 4 },
    5: { games: 4, avgRebuys: 2.25, minRebuys: 0, maxRebuys: 5 },
    6: { games: 11, avgRebuys: 3.82, minRebuys: 0, maxRebuys: 7 },
    7: { games: 10, avgRebuys: 3.8, minRebuys: 1, maxRebuys: 7 },
    8: { games: 6, avgRebuys: 7.5, minRebuys: 4, maxRebuys: 10 },
    9: { games: 6, avgRebuys: 7.33, minRebuys: 2, maxRebuys: 12 },
  },
  // Used for gentle chip-based calibration so 7 players with ~11 564 chips lands right between BB 600 and 800
  targetTotalBbAtFinish: 16.5,
};

export const REBUY_PROFILES = {
  low: { id: "low", label: "Kevés", factor: 0.65, description: "Kevesebb rebuy (kb. 35%-kal kevesebb)" },
  normal: { id: "normal", label: "Szokásos", factor: 1.0, description: "A 39 parti valós átlaga alapján" },
  high: { id: "high", label: "Sok", factor: 1.35, description: "Mozgalmas, sok rebuy-os este" },
};

export const DEFAULT_PRESETS = [
  {
    id: "preset-25h-7",
    name: "2,5 óra · 7 fő",
    totalWindowMin: 150,
    breakBufferMin: 30,
    players: 7,
    levelMinutes: 12,
    rebuyProfile: "normal",
    manualOverride: false,
    builtIn: true,
  },
  {
    id: "preset-3h-7",
    name: "3 óra · 7 fő",
    totalWindowMin: 180,
    breakBufferMin: 30,
    players: 7,
    levelMinutes: 15,
    rebuyProfile: "normal",
    manualOverride: false,
    builtIn: true,
  },
  {
    id: "preset-3h-8",
    name: "3 óra · 8–9 fő",
    totalWindowMin: 180,
    breakBufferMin: 30,
    players: 8,
    levelMinutes: 14,
    rebuyProfile: "normal",
    manualOverride: false,
    builtIn: true,
  },
  {
    id: "preset-35h-7",
    name: "3,5 óra · 7 fő",
    totalWindowMin: 210,
    breakBufferMin: 30,
    players: 7,
    levelMinutes: 18,
    rebuyProfile: "normal",
    manualOverride: false,
    builtIn: true,
  },
  {
    id: "preset-4h-7",
    name: "4 óra · 7 fő",
    totalWindowMin: 240,
    breakBufferMin: 35,
    players: 7,
    levelMinutes: 21,
    rebuyProfile: "normal",
    manualOverride: false,
    builtIn: true,
  },
];

export const DEFAULT_SETTINGS = {
  soundEnabled: true,
  soundStyle: "gong", // "gong" | "bell" | "beep"
  volume: 0.9,
  warnOneMinute: true,
  countdownTenSec: true,
  pauseSounds: true,
  wakeLockEnabled: true,
  showLiveStatsBar: false, // Keep landscape view purely essential by default
  oledDimMode: false,
  vibrateEnabled: true,
  startingStack: STARTING_STACK,
  rebuyStack: REBUY_STACK,
  blinds: DEFAULT_BLINDS.map((b) => ({ ...b })),
};

export const DEFAULT_SETUP = {
  totalWindowMin: 180,
  breakBufferMin: 30,
  players: 7,
  rebuyProfile: "normal",
  levelMinutes: 15,
  manualOverride: false,
  activePresetId: "preset-3h-7",
  startMode: "now", // "now" | "custom"
  customStartTime: "21:00",
};
