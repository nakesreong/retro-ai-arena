// Real-Time Combat Telemetry Tracker for Retro AI Arena
// Captures Player 1 actual button patterns, special move attempts, damage swings,
// corner pressure, and round statistics into a lightweight JSON packet for AI agents.

const SPECIAL_WINDOW_MS = 650;

export class CombatTelemetry {
  constructor() {
    this.resetRound();
    this.heldActions = new Set();
    this.inputRing = []; // { t, action }
    this.hpHistory = []; // { t, p1Hp, p2Hp }
    this.roundNumber = 1;
    this.roundStartedAt = null;
    this.wasInMatch = false;
  }

  resetRound() {
    this.stats = {
      punches: 0,
      kicks: 0,
      blocks: 0,
      jumps: 0,
      runs: 0,
      specialAttempts: 0
    };
    this.recentSpecials = [];
    this.inputRing = [];
    this.hpHistory = [];
    this.roundStartedAt = performance.now();
  }

  onP1ActionDown(action) {
    if (!action) return;
    const now = performance.now();
    this.heldActions.add(action);
    this.inputRing.push({ t: now, action });
    if (this.inputRing.length > 20) this.inputRing.shift();

    if (action === "HP" || action === "LP") this.stats.punches++;
    else if (action === "HK" || action === "LK") this.stats.kicks++;
    else if (action === "BLK") this.stats.blocks++;
    else if (action === "UP") this.stats.jumps++;
    else if (action === "RUN") this.stats.runs++;

    const detected = this._detectSpecialAttempt(now);
    if (detected) {
      this.stats.specialAttempts++;
      this.recentSpecials.push({ name: detected, at: Math.round((now - (this.roundStartedAt || now)) / 1000) });
      if (this.recentSpecials.length > 6) this.recentSpecials.shift();
    }
  }

  onP1ActionUp(action) {
    if (!action) return;
    this.heldActions.delete(action);
  }

  clearHeld() {
    this.heldActions.clear();
  }

  _detectSpecialAttempt(now) {
    const recent = this.inputRing.filter((x) => now - x.t <= SPECIAL_WINDOW_MS).map((x) => x.action);
    const n = recent.length;
    if (n < 2) return null;
    const last = recent[n - 1];
    const prev = recent[n - 2];
    const prev2 = n >= 3 ? recent[n - 3] : null;

    if (last === "HP" && (prev === "DOWN" || this.heldActions.has("DOWN"))) return "uppercut";
    if (last === "LK" && (this.heldActions.has("LEFT") || this.heldActions.has("RIGHT"))) return "sweep";
    if (last === "UP" && prev === "DOWN") return "teleport_down_up";
    if (last === "LP" && prev2 === "DOWN" && (prev === "RIGHT" || prev === "LEFT")) return "projectile_down_fwd_lp";
    if (last === "LP" && ((prev2 === "LEFT" && prev === "RIGHT") || (prev2 === "RIGHT" && prev === "LEFT"))) {
      return "hat_or_back_fwd_lp";
    }
    if (last === "LP" && prev2 === prev && (prev === "LEFT" || prev === "RIGHT")) return "spear_back_back_lp";
    if (last === "HP" && prev2 === prev && (prev === "LEFT" || prev === "RIGHT")) return "shadow_toss_fwd_fwd_hp";
    return null;
  }

  update(vision, partner) {
    const now = performance.now();

    if (vision.inMatch && !this.wasInMatch) {
      this.wasInMatch = true;
      this.resetRound();
    } else if (!vision.inMatch && this.wasInMatch) {
      this.wasInMatch = false;
      this.roundNumber++;
    }

    if (vision.inMatch) {
      this.hpHistory.push({ t: now, p1Hp: vision.p1Hp, p2Hp: vision.p2Hp });
      while (this.hpHistory.length > 0 && now - this.hpHistory[0].t > 3200) {
        this.hpHistory.shift();
      }
    }

    const oldest = this.hpHistory[0];
    const p1Dmg3s = oldest ? Math.max(0, oldest.p1Hp - vision.p1Hp) : 0;
    const p2Dmg3s = oldest ? Math.max(0, oldest.p2Hp - vision.p2Hp) : 0;

    let cornered = "center";
    if (vision.p1X < 0.17) cornered = "p1_left_corner";
    else if (vision.p1X > 0.83) cornered = "p1_right_corner";
    else if (vision.p2X > 0.83) cornered = "p2_right_corner";
    else if (vision.p2X < 0.17) cornered = "p2_left_corner";

    const recentActions = this.inputRing.slice(-8).map((x) => x.action);
    const totalPresses = this.stats.punches + this.stats.kicks + this.stats.blocks + this.stats.jumps;

    return {
      inMatch: vision.inMatch,
      round: this.roundNumber,
      roundSec: vision.inMatch && this.roundStartedAt ? Math.round((now - this.roundStartedAt) / 1000) : 0,
      p1Hp: vision.p1Hp,
      p2Hp: vision.p2Hp,
      hpLeadP2: vision.p2Hp - vision.p1Hp,
      p1DmgTaken3s: p1Dmg3s,
      p2DmgTaken3s: p2Dmg3s,
      distance: vision.distance,
      p1X: vision.p1X,
      p2X: vision.p2X,
      cornered,
      p1BlockingNow: this.heldActions.has("BLK"),
      p1RunningNow: this.heldActions.has("RUN"),
      p1JumpedRecently: this.inputRing.some((x) => x.action === "UP" && now - x.t < 1200),
      p1RecentInputs: recentActions,
      p1SpecialsSeen: this.recentSpecials.slice(-4),
      p1Stats: {
        ...this.stats,
        blockRatio: totalPresses > 0 ? Number((this.stats.blocks / totalPresses).toFixed(2)) : 0
      },
      p2Tactic: partner.activeTactic,
      p2Difficulty: partner.difficulty,
      p2Enabled: partner.enabled,
      p2RecentEvents: partner.recentEvents.slice(-5)
    };
  }
}
