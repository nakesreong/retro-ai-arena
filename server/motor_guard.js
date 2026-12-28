// Foundation Motor & Routing Guards (Stage 2):
//   1. Single-Active-Tab WebSocket Command Router (eliminates multi-tab `delivered: 2` storms!)
//   2. Atomic Motor Anti-Echo Mutex for START presses across dual-cortex / Ring 1 Watchdog
//   3. Reafference Pause Detector (`world_shift` meanLuma drop >= 35% right after our own START press!)
//   4. FileChangeTracker (`mtimeMs:size` guard against spurious Windows `fs.watch` reloads of stale policy files)
//   5. Passive/Active Stance classifier (auto-clear stale `holdStill` when switching into an active combat/co-op stance)

const fs = require("fs");

const PASSIVE_STANCES = new Set(["menu_wait", "idle", "wait", "standby"]);

function isPassiveStance(stance) {
  return PASSIVE_STANCES.has(String(stance || "").trim().toLowerCase());
}

class FileChangeTracker {
  constructor({ statFn = null } = {}) {
    this.statFn = statFn;
    this.signatures = new Map();
  }

  _getSig(filePath) {
    try {
      const st = this.statFn ? this.statFn(filePath) : fs.statSync(filePath);
      if (!st) return null;
      return `${Math.round(Number(st.mtimeMs || 0))}:${Number(st.size || 0)}`;
    } catch {
      return null;
    }
  }

  seed(filePaths = []) {
    for (const p of filePaths) {
      if (!p) continue;
      const sig = this._getSig(p);
      if (sig !== null) this.signatures.set(p, sig);
      else this.signatures.delete(p);
    }
  }

  hasChanged(filePath) {
    const nextSig = this._getSig(filePath);
    const prevSig = this.signatures.get(filePath) ?? null;
    if (nextSig === null) {
      if (prevSig === null) return false;
      this.signatures.delete(filePath);
      return true;
    }
    if (prevSig === nextSig) return false;
    this.signatures.set(filePath, nextSig);
    return true;
  }
}

function selectActiveWsClients(wsClients, { activeTabId = null, broadcastAll = false } = {}) {
  const open = [];
  for (const ws of wsClients || []) {
    if (ws && ws.readyState === 1) open.push(ws);
  }
  if (open.length <= 1 || broadcastAll) return open;

  if (activeTabId) {
    const exact = open.filter((ws) => ws._tabId === activeTabId);
    if (exact.length > 0) return [exact[exact.length - 1]];
  }

  // Fallback: prefer the single most recently active open tab (highest _lastSeenMs) instead of blasting zombie tabs!
  let best = open[open.length - 1];
  let bestTs = Number(best._lastSeenMs || 0);
  for (const ws of open) {
    const ts = Number(ws._lastSeenMs || 0);
    if (ts >= bestTs) {
      bestTs = ts;
      best = ws;
    }
  }
  return [best];
}

class MotorStartGuard {
  constructor({ debounceMs = 5500, reafferenceWindowMs = 6000, lumaDropRatio = 0.65, minPrevLuma = 45, nowFn = () => Date.now() } = {}) {
    this.debounceMs = debounceMs;
    this.reafferenceWindowMs = reafferenceWindowMs;
    this.lumaDropRatio = lumaDropRatio;
    this.minPrevLuma = minPrevLuma;
    this.nowFn = nowFn;

    this.lastStartPressMs = 0;
    this.lastStartPressBy = null;
    this.pauseReafferenceSuspected = false;
    this.lastPauseReafference = null;
  }

  evaluateStartPress({ source = "agent", force = false, debounceMs = null } = {}) {
    const now = this.nowFn();
    const ageMs = this.lastStartPressMs ? now - this.lastStartPressMs : Infinity;
    const effectiveDebounceMs =
      debounceMs !== null && Number.isFinite(Number(debounceMs))
        ? Math.max(0, Number(debounceMs))
        : this.debounceMs;

    // Allow immediate unpause if reafference just detected that our previous START accidentally paused the game!
    if (force || this.pauseReafferenceSuspected) {
      const wasUnpauseRecovery = Boolean(this.pauseReafferenceSuspected);
      this.pauseReafferenceSuspected = false;
      this.lastStartPressMs = now;
      this.lastStartPressBy = String(source || "agent");
      return {
        allowed: true,
        reason: wasUnpauseRecovery ? "pause_reafference_recovery" : "forced",
        ageMs: Number.isFinite(ageMs) ? ageMs : null
      };
    }

    if (ageMs < effectiveDebounceMs) {
      return {
        allowed: false,
        reason: "start_motor_debounce",
        ageMs,
        prevBy: this.lastStartPressBy,
        waitRemainingMs: Math.max(0, effectiveDebounceMs - ageMs)
      };
    }

    this.lastStartPressMs = now;
    this.lastStartPressBy = String(source || "agent");
    return { allowed: true, reason: "ok", ageMs: Number.isFinite(ageMs) ? ageMs : null };
  }

  noteExternalStart({ source = "watchdog" } = {}) {
    this.lastStartPressMs = this.nowFn();
    this.lastStartPressBy = String(source || "watchdog");
  }

  observeWorldShift({ meanLuma, prevLuma, sessionMode = "coop_2p" } = {}) {
    const now = this.nowFn();
    const isFighting = sessionMode === "fighting_2p" || sessionMode === "tower_solo";
    const cur = Number(meanLuma);
    const prev = Number(prevLuma);
    if (isFighting || !Number.isFinite(cur) || !Number.isFinite(prev)) {
      return { suspectedPause: false, recoveredFromPause: false };
    }

    // Detect brightness restoration after a suspected accidental pause
    if (this.pauseReafferenceSuspected && prev > 0 && cur >= prev * 1.35) {
      this.pauseReafferenceSuspected = false;
      return { suspectedPause: false, recoveredFromPause: true, meanLuma: cur, prevLuma: prev };
    }

    const startAgeMs = this.lastStartPressMs ? now - this.lastStartPressMs : Infinity;
    if (startAgeMs <= this.reafferenceWindowMs && prev >= this.minPrevLuma && cur <= prev * this.lumaDropRatio) {
      this.pauseReafferenceSuspected = true;
      const dropPct = Math.round((1 - cur / prev) * 100);
      this.lastPauseReafference = {
        at: new Date(now).toISOString(),
        startAgeMs,
        startBy: this.lastStartPressBy,
        prevLuma: prev,
        meanLuma: cur,
        dropPct
      };
      return { suspectedPause: true, recoveredFromPause: false, ...this.lastPauseReafference };
    }

    return { suspectedPause: false, recoveredFromPause: false };
  }

  getStatus() {
    return {
      lastStartPressMs: this.lastStartPressMs || null,
      lastStartPressBy: this.lastStartPressBy,
      pauseReafferenceSuspected: this.pauseReafferenceSuspected,
      lastPauseReafference: this.lastPauseReafference
    };
  }
}

module.exports = {
  selectActiveWsClients,
  MotorStartGuard,
  FileChangeTracker,
  PASSIVE_STANCES,
  isPassiveStance
};
