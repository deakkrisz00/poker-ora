import { BUILT_IN_STATS, REBUY_PROFILES, STARTING_STACK, REBUY_STACK } from "./data.js";

/**
 * Predict expected rebuys for a given player count using a monotonic blend of the
 * historical bucket averages and the overall rebuy-per-player ratio.
 */
export function estimateRebuys(players, rebuyProfile = "normal", stats = BUILT_IN_STATS) {
  const safePlayers = Math.max(2, Math.round(Number(players) || 7));
  const baseRatio = stats.rebuyPerPlayer || 0.695;
  const bucket = stats.byPlayerCount?.[safePlayers];

  let baseEstimate;
  if (bucket && bucket.games >= 4) {
    // Weight the empirical bucket average by sample confidence against the global ratio
    const confidence = Math.min(0.78, bucket.games / (bucket.games + 4));
    baseEstimate = confidence * bucket.avgRebuys + (1 - confidence) * (safePlayers * baseRatio);
  } else if (bucket && bucket.games > 0) {
    const confidence = bucket.games / (bucket.games + 6);
    baseEstimate = confidence * bucket.avgRebuys + (1 - confidence) * (safePlayers * baseRatio);
  } else if (safePlayers >= 10) {
    baseEstimate = safePlayers * Math.max(baseRatio, 0.78);
  } else {
    baseEstimate = safePlayers * baseRatio;
  }

  const profileFactor = REBUY_PROFILES[rebuyProfile]?.factor ?? 1.0;
  return Math.max(0, Math.round(baseEstimate * profileFactor * 10) / 10);
}

/**
 * Compute continuous level index (1-based: reaching start of level 10 means 9 completed levels)
 * for a given target BB against the active blind ladder.
 */
export function levelProgressForBb(targetBb, blinds) {
  if (!blinds || blinds.length === 0) return 9.5;
  if (targetBb <= blinds[0].bb) return 0.5;
  const lastIdx = blinds.length - 1;
  if (targetBb >= blinds[lastIdx].bb) {
    const ratio = targetBb / blinds[lastIdx].bb;
    return Math.min(lastIdx + 0.9, lastIdx + Math.log2(ratio) * 0.6);
  }
  for (let i = 0; i < lastIdx; i++) {
    const a = blinds[i].bb;
    const b = blinds[i + 1].bb;
    if (targetBb >= a && targetBb <= b) {
      const frac = Math.log(targetBb / a) / Math.log(b / a);
      return i + frac;
    }
  }
  return Math.max(1, lastIdx - 1);
}

/**
 * Find the index of the first level whose BB >= threshold (clamped to valid range).
 */
export function findLevelIndexByBb(blinds, targetBb) {
  const idx = blinds.findIndex((lvl) => lvl.bb >= targetBb);
  return idx === -1 ? blinds.length - 1 : idx;
}

/**
 * Core level duration recommender calibrated to the user's real games:
 * - subtracts break buffer (cigi/pisi/megállás) from total wall-clock window
 * - estimates chips in play from historical rebuy behavior
 * - targets ending in the BB 600–800 zone (rarely BB 1000)
 */
export function recommendLevelDuration({
  totalWindowMin,
  breakBufferMin,
  players,
  rebuyProfile = "normal",
  blinds,
  stats = BUILT_IN_STATS,
  startingStack = STARTING_STACK,
  rebuyStack = REBUY_STACK,
}) {
  const windowMin = Math.max(45, Number(totalWindowMin) || 180);
  const breaksMin = Math.max(0, Math.min(windowMin - 20, Number(breakBufferMin) || 0));
  const netPlayMin = Math.max(20, windowMin - breaksMin);
  const safePlayers = Math.max(2, Number(players) || 7);

  const expectedRebuys = estimateRebuys(safePlayers, rebuyProfile, stats);
  const expectedChips = Math.round(safePlayers * startingStack + expectedRebuys * rebuyStack);

  // At ~11,564 chips and 16.5 BB total left on the table, target BB is ~700 (center of 600–800)
  const targetBbRaw = expectedChips / (stats.targetTotalBbAtFinish || 16.5);
  // Keep finish target anchored realistically around BB 400–1000 (the ladder's endgame)
  const maxBb = blinds[blinds.length - 1].bb;
  const clampedTargetBb = Math.max(blinds[Math.min(8, blinds.length - 1)].bb, Math.min(maxBb * 1.15, targetBbRaw));

  // Add 0.45 so the game ends roughly halfway through the target BB level instead of the very first second
  const completedLevelsToFinish = levelProgressForBb(clampedTargetBb, blinds) + 0.45;
  const rawMinutes = netPlayMin / Math.max(1, completedLevelsToFinish);
  const recommendedMinutes = Math.max(5, Math.min(40, Math.round(rawMinutes)));

  const lvl600Idx = findLevelIndexByBb(blinds, 600);
  const lvl800Idx = findLevelIndexByBb(blinds, 800);
  const lvl1000Idx = findLevelIndexByBb(blinds, 1000);

  return {
    totalWindowMin: windowMin,
    breakBufferMin: breaksMin,
    netPlayMin,
    players: safePlayers,
    expectedRebuys,
    expectedRebuysRounded: Math.round(expectedRebuys),
    expectedChips,
    targetBb: Math.round(clampedTargetBb),
    totalBbAt600: Math.round((expectedChips / 600) * 10) / 10,
    totalBbAt800: Math.round((expectedChips / 800) * 10) / 10,
    completedLevelsToFinish: Math.round(completedLevelsToFinish * 10) / 10,
    recommendedMinutes,
    lvl600Idx,
    lvl800Idx,
    lvl1000Idx,
  };
}

/**
 * Compute full blind schedule with net start time and estimated wall-clock time (spreading break buffer proportionally).
 */
export function buildSchedule({
  blinds,
  levelMinutes,
  breakBufferMin,
  startTimestamp,
  lvl600Idx,
  lvl800Idx,
}) {
  const safeLvlMin = Math.max(1, Number(levelMinutes) || 15);
  const safeBreak = Math.max(0, Number(breakBufferMin) || 0);
  const finishSpanLevels = Math.max(1, (lvl800Idx ?? findLevelIndexByBb(blinds, 800)) + 0.5);
  const totalNetToTypicalEnd = finishSpanLevels * safeLvlMin;

  return blinds.map((lvl, index) => {
    const netStartMin = index * safeLvlMin;
    const netEndMin = (index + 1) * safeLvlMin;
    // Spread expected pauses proportionally across typical active play time
    const breakShare =
      totalNetToTypicalEnd > 0
        ? Math.min(safeBreak * 1.25, (netStartMin / totalNetToTypicalEnd) * safeBreak)
        : 0;
    const wallStartMs = startTimestamp + Math.round((netStartMin + breakShare) * 60_000);
    const wallEndMs =
      startTimestamp +
      Math.round(
        (netEndMin +
          (totalNetToTypicalEnd > 0
            ? Math.min(safeBreak * 1.25, (netEndMin / totalNetToTypicalEnd) * safeBreak)
            : 0)) *
          60_000
      );

    return {
      index,
      levelNumber: index + 1,
      sb: lvl.sb,
      bb: lvl.bb,
      netStartMin,
      netEndMin,
      wallStartMs,
      wallEndMs,
      isTypicalZone: index >= (lvl600Idx ?? 9) && index <= (lvl800Idx ?? 10),
      isRareZone: lvl.bb >= 1000,
    };
  });
}

/**
 * Resolve start timestamp (epoch ms) from setup config ("now" or HH:MM custom string).
 */
export function resolveStartTimestamp(startMode, customStartTime, nowMs = Date.now()) {
  if (startMode !== "custom" || !customStartTime || !/^\d{1,2}:\d{2}$/.test(customStartTime)) {
    return nowMs;
  }
  const [hStr, mStr] = customStartTime.split(":");
  const d = new Date(nowMs);
  d.setHours(Number(hStr), Number(mStr), 0, 0);
  // If chosen time is more than 6h in the past (e.g. setting 21:00 at 23:00? keep today; setting 01:00 at 22:00? roll to tomorrow)
  if (d.getTime() < nowMs - 12 * 3600_000) {
    d.setDate(d.getDate() + 1);
  }
  return d.getTime();
}

/**
 * Estimate live remaining wall-clock finish times for BB 600 and BB 800 from the active timer state.
 */
export function estimateLiveFinishRange(state, nowMs = Date.now()) {
  if (!state) return null;
  const lvlMs = state.levelDurationMs;
  const remainingMs = getCurrentRemainingMs(state, nowMs);
  const currentPauseExtra =
    state.status === "paused" && state.pauseStartedAt ? Math.max(0, nowMs - state.pauseStartedAt) : 0;
  const totalPausedSoFar = (state.totalPausedMs || 0) + currentPauseExtra;
  const plannedBreakMs = (state.breakBufferMin || 0) * 60_000;
  const remainingPlannedBreakMs = Math.max(0, plannedBreakMs - totalPausedSoFar);

  const lvl600Idx = findLevelIndexByBb(state.blinds, 600);
  const lvl800Idx = findLevelIndexByBb(state.blinds, 800);
  const lvl1000Idx = findLevelIndexByBb(state.blinds, 1000);

  // Estimate net ms until start of target level (or midpoint of 600–800)
  const netMsToLevel = (targetIdx) => {
    if (state.levelIndex > targetIdx) return 0;
    if (state.levelIndex === targetIdx) return 0;
    const fullLevelsBetween = targetIdx - state.levelIndex - 1;
    return remainingMs + fullLevelsBetween * lvlMs;
  };

  const netTo600 = netMsToLevel(lvl600Idx);
  const netTo800 = netMsToLevel(lvl800Idx);
  const netToEnd800 = state.levelIndex > lvl800Idx ? 0 : remainingMs + (lvl800Idx - state.levelIndex) * lvlMs;
  const netTo1000 = netMsToLevel(lvl1000Idx);

  // Remaining break share spread linearly up to end of BB 800
  const share = (netMs) => {
    if (netToEnd800 <= 0) return remainingPlannedBreakMs;
    return Math.min(remainingPlannedBreakMs, (netMs / netToEnd800) * remainingPlannedBreakMs);
  };

  return {
    at600Ms: nowMs + netTo600 + share(netTo600),
    at800Ms: nowMs + netTo800 + share(netTo800),
    end800Ms: nowMs + netToEnd800 + remainingPlannedBreakMs,
    at1000Ms: nowMs + netTo1000 + remainingPlannedBreakMs,
    totalPausedMs: totalPausedSoFar,
    remainingPlannedBreakMs,
    currentPauseMs: currentPauseExtra,
  };
}

/**
 * Pure remaining ms calculation (drift-free across iOS background / sleep).
 */
export function getCurrentRemainingMs(state, nowMs = Date.now()) {
  if (!state) return 0;
  if (state.status === "running" && state.levelEndsAt != null) {
    return Math.max(0, state.levelEndsAt - nowMs);
  }
  return Math.max(0, state.remainingMs ?? state.levelDurationMs);
}

/**
 * Advance game state if running and one or more levels expired while in background.
 * Returns { state, leveledUp: boolean, reachedFinalEnd: boolean, breakFinished: boolean }.
 */
export function syncRunningState(state, nowMs = Date.now()) {
  let leveledUp = false;
  let reachedFinalEnd = false;
  let breakFinished = false;
  const next = { ...state };

  if (next.timedBreak && next.timedBreak.endsAt != null && nowMs >= next.timedBreak.endsAt) {
    // Keep paused so players can tap resume when seated, but mark alert fired
    if (!next.timedBreak.finished) {
      next.timedBreak = { ...next.timedBreak, finished: true };
      breakFinished = true;
    }
  }

  if (next.status !== "running" || next.levelEndsAt == null) {
    return { state: next, leveledUp, reachedFinalEnd, breakFinished };
  }

  if (nowMs < next.levelEndsAt) {
    return { state: next, leveledUp, reachedFinalEnd, breakFinished };
  }

  const lastIdx = next.blinds.length - 1;
  while (nowMs >= next.levelEndsAt) {
    if (next.levelIndex < lastIdx) {
      next.levelIndex += 1;
      next.levelEndsAt += next.levelDurationMs;
      next.warned60 = false;
      next.lastTickSec = null;
      leveledUp = true;
    } else {
      next.levelEndsAt = null;
      next.remainingMs = 0;
      next.status = "finished";
      next.pauseStartedAt = null;
      reachedFinalEnd = true;
      leveledUp = true;
      break;
    }
  }

  return { state: next, leveledUp, reachedFinalEnd, breakFinished };
}

/**
 * Adjust timer clock backward (deltaSec > 0 -> more remaining time, "1 perc hátra")
 * or forward (deltaSec < 0 -> less remaining time, "1 perc előre"), seamlessly crossing levels.
 */
export function shiftTimerSeconds(state, deltaSec, nowMs = Date.now()) {
  const next = { ...state };
  const lastIdx = next.blinds.length - 1;
  let rem = getCurrentRemainingMs(next, nowMs) + deltaSec * 1000;
  let levelChanged = false;

  if (deltaSec > 0) {
    // Rewinding backward in game elapsed time
    while (rem > next.levelDurationMs && next.levelIndex > 0) {
      rem -= next.levelDurationMs;
      next.levelIndex -= 1;
      levelChanged = true;
    }
    if (next.levelIndex === 0 && rem > next.levelDurationMs) {
      rem = next.levelDurationMs;
    }
    // If game was finished at final 00:00 and user gives back time, put it cleanly into paused
    if (next.status === "finished" && rem > 0) {
      next.status = "paused";
      next.pauseStartedAt = nowMs;
    }
  } else if (deltaSec < 0) {
    // Fast-forwarding in game elapsed time
    while (rem <= 0 && next.levelIndex < lastIdx) {
      rem += next.levelDurationMs;
      next.levelIndex += 1;
      levelChanged = true;
    }
    if (rem <= 0) {
      rem = 0;
      if (next.levelIndex === lastIdx && next.status === "running") {
        next.status = "finished";
        next.levelEndsAt = null;
        next.pauseStartedAt = null;
      }
    }
  }

  rem = Math.max(0, Math.round(rem));
  next.remainingMs = rem;
  if (next.status === "running") {
    next.levelEndsAt = nowMs + rem;
  }

  // Re-arm alerts cleanly if we scrubbed back past thresholds
  if (rem > 61_000) next.warned60 = false;
  else if (rem <= 59_000) next.warned60 = true;

  if (rem > 10_500) next.lastTickSec = null;

  return { state: next, levelChanged };
}

/**
 * Parse a user's exported poker ledger JSON file and recompute empirical stats cleanly.
 */
export function parseHistoryJson(rawText) {
  const data = JSON.parse(rawText);
  if (!data || !Array.isArray(data.history)) {
    throw new Error("Nem található 'history' tömb a JSON fájlban.");
  }

  const fullGames = data.history.filter(
    (g) => !g.manual && Array.isArray(g.players) && g.players.length >= 2 && typeof g.rebuys === "number"
  );
  if (fullGames.length === 0) {
    throw new Error("Nem található teljes, rebuy-adattal rendelkező parti a JSON-ban.");
  }

  const sorted = [...fullGames].sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
  const n = sorted.length;
  const totalPlayers = sorted.reduce((s, g) => s + g.players.length, 0);
  const totalRebuys = sorted.reduce((s, g) => s + g.rebuys, 0);
  const dealCount = sorted.filter((g) => (Array.isArray(g.winners) ? g.winners.length > 1 : false)).length;

  const recent = sorted.slice(0, Math.min(15, n));
  const recentPlayers = recent.reduce((s, g) => s + g.players.length, 0);
  const recentRebuys = recent.reduce((s, g) => s + g.rebuys, 0);

  const byPlayerCount = {};
  for (const g of sorted) {
    const k = g.players.length;
    if (!byPlayerCount[k]) byPlayerCount[k] = { games: 0, sum: 0, minRebuys: Infinity, maxRebuys: -Infinity };
    byPlayerCount[k].games += 1;
    byPlayerCount[k].sum += g.rebuys;
    byPlayerCount[k].minRebuys = Math.min(byPlayerCount[k].minRebuys, g.rebuys);
    byPlayerCount[k].maxRebuys = Math.max(byPlayerCount[k].maxRebuys, g.rebuys);
  }
  const finalizedBuckets = {};
  for (const [k, b] of Object.entries(byPlayerCount)) {
    finalizedBuckets[k] = {
      games: b.games,
      avgRebuys: Math.round((b.sum / b.games) * 100) / 100,
      minRebuys: b.minRebuys,
      maxRebuys: b.maxRebuys,
    };
  }

  const oldest = String(sorted[sorted.length - 1].date || "").slice(0, 10).replaceAll("-", ". ");
  const newest = String(sorted[0].date || "").slice(0, 10).replaceAll("-", ". ");

  return {
    sourceLabel: `Importált adatok (${n} parti)`,
    dateRange: oldest && newest ? `${oldest}. – ${newest}.` : "Importált időszak",
    gamesCount: n,
    registeredPlayers: Array.isArray(data.players) ? data.players.length : 0,
    avgPlayers: Math.round((totalPlayers / n) * 100) / 100,
    avgRebuys: Math.round((totalRebuys / n) * 100) / 100,
    rebuyPerPlayer: Math.round((totalRebuys / Math.max(1, totalPlayers)) * 1000) / 1000,
    recentGamesCount: recent.length,
    recentAvgPlayers: Math.round((recentPlayers / recent.length) * 100) / 100,
    recentAvgRebuys: Math.round((recentRebuys / recent.length) * 100) / 100,
    recentRebuyPerPlayer: Math.round((recentRebuys / Math.max(1, recentPlayers)) * 1000) / 1000,
    avgTotalChips: Math.round(((totalPlayers + totalRebuys) / n) * STARTING_STACK),
    dealCount,
    dealRate: Math.round((dealCount / n) * 1000) / 1000,
    byPlayerCount: finalizedBuckets,
    targetTotalBbAtFinish: BUILT_IN_STATS.targetTotalBbAtFinish,
  };
}

export function formatMmSs(ms) {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function formatDurationHu(minutes) {
  const rounded = Math.max(0, Math.round(minutes));
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  if (h === 0) return `${m} perc`;
  if (m === 0) return `${h} óra`;
  return `${h} óra ${m} p`;
}

export function formatClockTime(epochMs) {
  const d = new Date(epochMs);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function formatNumberHu(n) {
  return Math.round(Number(n) || 0)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}

export function formatDecimalHu(n, digits = 1) {
  return Number(n || 0)
    .toFixed(digits)
    .replace(".", ",");
}
