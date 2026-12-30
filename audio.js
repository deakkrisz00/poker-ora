// Zero-dependency Web Audio synthesizer engineered for iOS Safari reliability
class SoundEngine {
  constructor() {
    this.ctx = null;
    this.unlocked = false;
  }

  ensureContext() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;

    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }

    // Modern iOS Safari (17+) allows Web Audio to play even with the ring/silent switch on
    try {
      if ("audioSession" in navigator && navigator.audioSession.type !== "playback") {
        navigator.audioSession.type = "playback";
      }
    } catch {
      // Older Safari / non-iOS browsers ignore cleanly
    }

    return this.ctx;
  }

  async unlock() {
    const ctx = this.ensureContext();
    if (!ctx) return false;

    try {
      if (ctx.state === "suspended") {
        await ctx.resume();
      }
      if (!this.unlocked) {
        const buffer = ctx.createBuffer(1, 1, 22050);
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.connect(ctx.destination);
        src.start(0);
        this.unlocked = true;
      }
      return true;
    } catch {
      return false;
    }
  }

  tone(freq, startOffset, duration, gainPeak = 0.25, type = "sine", freqEnd = null) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime + startOffset;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (freqEnd != null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + duration);
    }

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.001, gainPeak), now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.04);
  }

  playLevelUp(style = "gong", volume = 0.9) {
    const v = Math.max(0.05, Math.min(1, volume));
    if (style === "bell") {
      // Bright triple poker-room bell
      this.tone(880, 0, 0.55, 0.34 * v, "triangle");
      this.tone(1320, 0.01, 0.45, 0.16 * v, "sine");
      this.tone(880, 0.28, 0.55, 0.34 * v, "triangle");
      this.tone(1320, 0.29, 0.45, 0.16 * v, "sine");
      this.tone(1174.66, 0.56, 0.95, 0.38 * v, "triangle");
      this.tone(1760, 0.57, 0.8, 0.18 * v, "sine");
      return;
    }

    if (style === "beep") {
      // Crisp assertive electronic triple-double alert
      this.tone(960, 0, 0.14, 0.3 * v, "square");
      this.tone(960, 0.2, 0.14, 0.3 * v, "square");
      this.tone(1280, 0.44, 0.36, 0.34 * v, "square");
      return;
    }

    // Default: warm resonant casino gong/chime (cuts through living room chatter nicely)
    this.tone(220, 0, 1.5, 0.38 * v, "triangle", 196);
    this.tone(440, 0, 1.35, 0.24 * v, "sine", 434);
    this.tone(659.25, 0.02, 1.1, 0.2 * v, "sine");
    this.tone(880, 0.22, 1.25, 0.22 * v, "triangle");
    this.tone(1174.66, 0.42, 1.15, 0.14 * v, "sine");
  }

  playOneMinuteWarning(volume = 0.9) {
    const v = Math.max(0.05, Math.min(1, volume));
    this.tone(660, 0, 0.18, 0.2 * v, "triangle");
    this.tone(880, 0.22, 0.28, 0.22 * v, "triangle");
  }

  playCountdownTick(volume = 0.9, isFinal = false) {
    const v = Math.max(0.05, Math.min(1, volume));
    this.tone(isFinal ? 1046 : 740, 0, isFinal ? 0.14 : 0.07, (isFinal ? 0.2 : 0.13) * v, "sine");
  }

  playPauseToggle(paused, volume = 0.9) {
    const v = Math.max(0.05, Math.min(1, volume));
    if (paused) {
      this.tone(520, 0, 0.12, 0.15 * v, "triangle", 390);
    } else {
      this.tone(420, 0, 0.1, 0.15 * v, "triangle", 580);
    }
  }

  playBreakEnd(volume = 0.9) {
    const v = Math.max(0.05, Math.min(1, volume));
    this.tone(523.25, 0, 0.24, 0.26 * v, "triangle");
    this.tone(659.25, 0.2, 0.24, 0.26 * v, "triangle");
    this.tone(783.99, 0.4, 0.55, 0.3 * v, "triangle");
    this.tone(1046.5, 0.65, 0.6, 0.22 * v, "sine");
  }
}

export const soundEngine = new SoundEngine();

export function vibratePattern(pattern, enabled = true) {
  if (!enabled) return;
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(pattern);
    }
  } catch {
    // iOS Safari ignores vibrate cleanly
  }
}
