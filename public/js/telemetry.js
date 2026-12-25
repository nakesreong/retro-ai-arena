// Real-Time Combat Telemetry Tracker for Retro AI Arena
// Captures Player 1 button patterns, zero-screenshot fighter-aware special move detection
// (from movelists.js — e.g. Cyrax Green Net, Reptile Acid Spit, Sub-Zero Ice Ball in 0ms!),
// rolling 10s habits, damage swings, corner pressure, and Partner AI outcomes.

import { findFighterByQuery } from "./movelists.js";

const SPECIAL_WINDOW_MS = 680;
const SPECIAL_DEBOUNCE_MS = 700;
const ROLLING_WINDOW_MS = 10000;

function parseMoveNotationTokens(inputStr = "") {
  const tokens = [];
  const raw = String(inputStr || "").replace(/[+,]/g, " ");
  const parts = raw.split(/\s+/).filter(Boolean);
  for (const part of parts) {
    if (part === "→") tokens.push("FWD");
    else if (part === "←") tokens.push("BACK");
    else if (part === "↓") tokens.push("DOWN");
    else if (part === "↑") tokens.push("UP");
    else if (/^(HP|LP|HK|LK|BLK|RUN)$/.test(part)) tokens.push(part);
  }
  return tokens;
}

export class CombatTelemetry {
  constructor() {
    this.heldActions = new Set();
    this.lastActionAt = {};
    this.sessionMode = "fighting_2p";
    this.lastSpecialAt = {};
    this.roundNumber = 1;
    this.wasInMatch = false;
    this.p1FighterId = null;
    this.p1FighterObj = null;
    this.compiledSpecials = [];
    this.p1FacesRight = true;
    this.ramVerifiedMode = false;
    this.inLiveFight = false;
    this.screenStatic = false;
    this.lastP1DamagedAt = -Infinity;
    this.pendingSpecialCandidate = null;
    this.lastRamP1Action = 0;
    this.lastAnyRamSpecialAt = -Infinity;
    this.resetRound();
  }

  setSessionMode(mode) {
    if (mode === "fighting_2p" || mode === "tower_solo" || mode === "coop_2p" || mode === "freehand") {
      this.sessionMode = mode;
      if (mode !== "fighting_2p" && mode !== "tower_solo") {
        this.pendingSpecialCandidate = null;
        this.recentSpecials = [];
      }
    }
  }

  getP1PadSnapshot(now = performance.now()) {
    const held = Array.from(this.heldActions);
    const up = this.heldActions.has("UP");
    const down = this.heldActions.has("DOWN");
    const left = this.heldActions.has("LEFT");
    const right = this.heldActions.has("RIGHT");
    const shoot = this.heldActions.has("HP");     // PS1 Square (Metal Slug shoot / Diablo primary)
    const jump = this.heldActions.has("LP");      // PS1 Cross (Metal Slug jump / Diablo action)
    const grenade = this.heldActions.has("LK");   // PS1 Circle (Metal Slug grenade / Diablo spell)
    const triangle = this.heldActions.has("HK");  // PS1 Triangle
    const msAgo = (k) => (this.lastActionAt[k] !== undefined ? Math.max(0, Math.round(now - this.lastActionAt[k])) : 999999);
    const upShootMs = up && shoot ? 0 : msAgo("UP_SHOOT");
    return {
      held,
      up,
      down,
      left,
      right,
      shoot,
      jump,
      grenade,
      square: shoot,
      cross: jump,
      circle: grenade,
      triangle,
      l1: this.heldActions.has("BLK"),
      l2: this.heldActions.has("RUN"),
      moving: up || down || left || right,
      aimingUp: up && (shoot || msAgo("HP") < 600),
      lastShootMsAgo: msAgo("HP"),
      lastJumpMsAgo: msAgo("LP"),
      lastGrenadeMsAgo: msAgo("LK"),
      lastUpShootMsAgo: upShootMs,
      lastMoveMsAgo: Math.min(msAgo("UP"), msAgo("DOWN"), msAgo("LEFT"), msAgo("RIGHT"))
    };
  }

  setFighter(fighterQuery, romName = "") {
    const f = findFighterByQuery(fighterQuery, romName);
    this.p1FighterObj = f || null;
    this.p1FighterId = f ? f.id : fighterQuery || null;
    this.compiledSpecials = [];
    if (!f || !Array.isArray(f.specials)) return;

    for (const sp of f.specials) {
      const rawIn = String(sp.input || "");
      if (/^Air:|release|3s|сек/i.test(rawIn)) continue;
      const holdMatch = rawIn.match(/Hold\s+(HP|LP|HK|LK|BLK|RUN)\s*:/i);
      const holdRequired = holdMatch ? holdMatch[1].toUpperCase() : null;
      const bodyStr = holdMatch ? rawIn.slice(holdMatch[0].length) : rawIn;
      const tokens = parseMoveNotationTokens(bodyStr);
      if (tokens.length >= 2) {
        this.compiledSpecials.push({
          key: sp.key || sp.nameEn,
          nameEn: sp.nameEn,
          nameRu: sp.nameRu || sp.nameEn,
          fighter: f.name,
          fighterRu: f.ru || f.name,
          holdRequired,
          tokens
        });
      }
    }
    // Match longer / more specific sequences before shorter 2-token ones
    this.compiledSpecials.sort((a, b) => b.tokens.length - a.tokens.length);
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
    this.recentSpecials = []; // { name, nameRu, key, fighter, verified, ramAction, at, t }
    this.inputRing = []; // { t, action }
    this.hpHistory = []; // { t, p1Hp, p2Hp }
    this.pendingSpecialCandidate = null;
    this.lastRamP1Action = 0;
    this.lastAnyRamSpecialAt = -Infinity;
    this.roundStartedAt = performance.now();
  }

  _recordConfirmedSpecial(spec, now, verified = "input", ramAction = null) {
    const dedupeKey = spec.key || spec.name;
    const prevAt = this.lastSpecialAt[dedupeKey] ?? -Infinity;
    if (now - prevAt < SPECIAL_DEBOUNCE_MS) return false;
    this.lastSpecialAt[dedupeKey] = now;
    this.stats.specialAttempts++;
    this.recentSpecials.push({
      name: spec.name,
      nameRu: spec.nameRu || null,
      key: spec.key || null,
      fighter: spec.fighter || this.p1FighterObj?.name || null,
      generic: Boolean(spec.generic),
      verified,
      ramAction: ramAction ? `0x${ramAction.toString(16)}` : null,
      at: Math.round((now - (this.roundStartedAt || now)) / 1000),
      t: now
    });
    if (this.recentSpecials.length > 10) this.recentSpecials.shift();
    return true;
  }

  onP1ActionDown(action) {
    if (!action) return;
    const now = performance.now();
    this.heldActions.add(action);
    this.lastActionAt[action] = now;
    if ((action === "HP" && this.heldActions.has("UP")) || (action === "UP" && this.heldActions.has("HP"))) {
      this.lastActionAt.UP_SHOOT = now;
    }
    this.inputRing.push({ t: now, action });
    if (this.inputRing.length > 24) this.inputRing.shift();

    if (action === "HP" || action === "LP") this.stats.punches++;
    else if (action === "HK" || action === "LK") this.stats.kicks++;
    else if (action === "BLK") this.stats.blocks++;
    else if (action === "UP") this.stats.jumps++;
    else if (action === "RUN") this.stats.runs++;

    // v27.1 / v28.0: Never emit phantom fighting special moves during Co-op / Freehand games!
    if (this.sessionMode !== "fighting_2p" && this.sessionMode !== "tower_solo") return;

    const detected = this._detectSpecialAttempt(now);
    if (!detected) return;

    // When live emulator RAM is available, NEVER claim a special executed just from button mashing!
    // Buffer the input candidate and emit ONLY when emulator RAM confirms p1_proc->p_action actually executed it!
    if (this.ramVerifiedMode) {
      if (this.inLiveFight && !this.screenStatic) {
        this.pendingSpecialCandidate = { ...detected, atMs: now };
      }
      return;
    }

    // Fallback (non-RAM ROMs): gate out menu/pause/hitstun mashing so phantom moves stay minimal
    if (this.inLiveFight && !this.screenStatic && now - this.lastP1DamagedAt > 280) {
      this._recordConfirmedSpecial(detected, now, "input", null);
    }
  }

  onP1ActionUp(action) {
    if (!action) return;
    this.heldActions.delete(action);
  }

  clearHeld() {
    this.heldActions.clear();
  }

  _matchCompiledFighterSpecial(recent) {
    if (!this.compiledSpecials.length || recent.length < 2) return null;
    const fwd = this.p1FacesRight ? "RIGHT" : "LEFT";
    const back = this.p1FacesRight ? "LEFT" : "RIGHT";
    const mapTok = (tok) => (tok === "FWD" ? fwd : tok === "BACK" ? back : tok);

    for (const sp of this.compiledSpecials) {
      if (sp.holdRequired && !this.heldActions.has(sp.holdRequired)) continue;
      const seq = sp.tokens.map(mapTok);
      const lastTok = seq[seq.length - 1];
      if (recent[recent.length - 1] !== lastTok) continue;

      // Subsequence match in order over the recent 680ms window (tolerates quick intermediate holds)
      let ri = recent.length - 1;
      let si = seq.length - 1;
      while (ri >= 0 && si >= 0) {
        if (recent[ri] === seq[si]) si--;
        ri--;
      }
      if (si < 0) {
        return {
          key: sp.key,
          name: `${sp.nameEn} (${sp.fighter})`,
          nameRu: `${sp.nameRu} (${sp.fighterRu})`,
          fighter: sp.fighter
        };
      }
    }
    return null;
  }

  _detectSpecialAttempt(now) {
    const recent = this.inputRing.filter((x) => now - x.t <= SPECIAL_WINDOW_MS).map((x) => x.action);
    const n = recent.length;
    if (n < 2) return null;

    // 1. Exact fighter-specific special move from movelists.js (zero-screenshot move feed!)
    const exact = this._matchCompiledFighterSpecial(recent);
    if (exact) return exact;

    // 2. Universal arcade normals (canonical casing so JSON keys never collide on PowerShell ConvertFrom-Json!)
    const last = recent[n - 1];
    const prev = recent[n - 2];
    const prev2 = n >= 3 ? recent[n - 3] : null;

    if (last === "HP" && (prev === "DOWN" || this.heldActions.has("DOWN"))) {
      return { name: "Uppercut", nameRu: "Апперкот", key: "uppercut" };
    }
    if (last === "LK" && (this.heldActions.has("LEFT") || this.heldActions.has("RIGHT"))) {
      return { name: "Sweep", nameRu: "Подсечка", key: "sweep" };
    }
    // Only emit generic arcade special fallbacks when no fighter-specific movelist is loaded (prevents polluting PlayerMirror!)
    if (this.compiledSpecials.length > 0) return null;

    if (last === "UP" && prev === "DOWN") return { name: "teleport_down_up", key: "teleport_down_up", generic: true };
    if (last === "LP" && prev2 === "DOWN" && (prev === "RIGHT" || prev === "LEFT")) {
      return { name: "projectile_down_fwd_lp", key: "projectile_down_fwd_lp", generic: true };
    }
    if (last === "LP" && ((prev2 === "LEFT" && prev === "RIGHT") || (prev2 === "RIGHT" && prev === "LEFT"))) {
      return { name: "hat_or_back_fwd_lp", key: "hat_or_back_fwd_lp", generic: true };
    }
    if (last === "LP" && prev2 === prev && (prev === "LEFT" || prev === "RIGHT")) {
      return { name: "spear_back_back_lp", key: "spear_back_back_lp", generic: true };
    }
    if (last === "LK" && prev2 === prev && (prev === "LEFT" || prev === "RIGHT")) {
      return { name: "net_or_dash_lk", key: "net_or_dash_lk", generic: true };
    }
    if (last === "HP" && prev2 === prev && (prev === "LEFT" || prev === "RIGHT")) {
      return { name: "shadow_toss_fwd_fwd_hp", key: "shadow_toss_fwd_fwd_hp", generic: true };
    }
    return null;
  }

  update(vision, partner, ram = null) {
    const now = performance.now();
    const nextMode = partner?.sessionMode || vision?.sessionMode || this.sessionMode || "fighting_2p";
    if (nextMode !== this.sessionMode) this.setSessionMode(nextMode);
    this.p1FacesRight = vision.p2FacesLeft !== false;
    this.ramVerifiedMode = Boolean(ram?.supported);
    this.inLiveFight = Boolean(ram?.supported ? ram.inFight : vision.inMatch);
    this.screenStatic = Boolean(vision.screenStatic);
    if (vision.p1DeltaHp <= -2) this.lastP1DamagedAt = now;

    if (vision.roundReset) {
      this.roundNumber++;
      this.resetRound();
    } else if (vision.inMatch && !this.wasInMatch) {
      this.wasInMatch = true;
      this.resetRound();
    } else if (vision.phase === "OUT_OF_MATCH" && this.wasInMatch) {
      this.wasInMatch = false;
      const dur = now - (this.roundStartedAt || now);
      if (dur >= 4000) this.roundNumber++;
    }

    // Direct Emulator RAM Verification: confirm P1 (or CPU opponent in tower_solo) specials ONLY when p1_proc->p_action actually executes!
    const isFighting = this.sessionMode === "fighting_2p" || this.sessionMode === "tower_solo";
    const trackOpponent = Boolean(ram?.p1Human || (this.sessionMode === "tower_solo" && ram?.p2Human));
    if (isFighting && ram?.supported && ram.inFight && !vision.screenStatic && trackOpponent) {
      const act = ram.p1Action || 0;
      const actInfo = ram.p1ActionInfo;
      if (this.pendingSpecialCandidate && now - this.pendingSpecialCandidate.atMs > 540) {
        this.pendingSpecialCandidate = null;
      }
      if (act !== this.lastRamP1Action) {
        this.lastRamP1Action = act;
        if (actInfo?.isSpecial || actInfo?.isFinisher) {
          // Deduplicate multi-action bursts: allow input-verified named specials quickly (550ms),
          // but throttle anonymous RAM sub-action codes (`ram_act_1xx`) to 1800ms so they never spam the bus!
          const cand = this.pendingSpecialCandidate;
          const isNamedCand = Boolean(cand && !cand.generic && cand.key !== "sweep" && cand.key !== "uppercut");
          const minGapMs = isNamedCand ? 550 : 1800;
          if (now - this.lastAnyRamSpecialAt >= minGapMs) {
            let recorded = false;
            if (isNamedCand) {
              recorded = this._recordConfirmedSpecial(cand, now, "ram", act);
              this.pendingSpecialCandidate = null;
            } else {
              const fName = this.p1FighterObj?.name || ram.p1FighterId || "P1";
              const fRu = this.p1FighterObj?.ru || fName;
              const labelEn = actInfo.isFinisher ? `Finisher (${fName})` : `${fName} Special`;
              const labelRu = actInfo.isFinisher ? `Добивание (${fRu})` : `Спецприём (${fRu})`;
              recorded = this._recordConfirmedSpecial(
                { name: labelEn, nameRu: labelRu, key: `ram_act_${act.toString(16)}`, fighter: fName },
                now,
                "ram",
                act
              );
            }
            if (recorded) this.lastAnyRamSpecialAt = now;
          }
        } else if (actInfo?.isUppercut) {
          this._recordConfirmedSpecial({ name: "Uppercut", nameRu: "Апперкот", key: "uppercut" }, now, "ram", act);
          if (this.pendingSpecialCandidate?.key === "uppercut") this.pendingSpecialCandidate = null;
        } else if (actInfo?.isSweep) {
          this._recordConfirmedSpecial({ name: "Sweep", nameRu: "Подсечка", key: "sweep" }, now, "ram", act);
          if (this.pendingSpecialCandidate?.key === "sweep") this.pendingSpecialCandidate = null;
        }
      }
    } else if (!ram?.inFight) {
      this.lastRamP1Action = 0;
    }

    if (vision.inMatch && !vision.screenStatic) {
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

    // Rolling 10-second habit counters (used by honest past-window adaptation & AI agent)
    const winSpecials = this.recentSpecials.filter((s) => now - s.t <= ROLLING_WINDOW_MS);
    const sweeps10s = winSpecials.filter((s) => String(s.name || "").toLowerCase() === "sweep" || s.key === "sweep").length;
    const uppercuts10s = winSpecials.filter((s) => String(s.name || "").toLowerCase() === "uppercut" || s.key === "uppercut").length;
    const jumps10s = this.inputRing.filter((x) => x.action === "UP" && now - x.t <= ROLLING_WINDOW_MS).length;

    return {
      inMatch: vision.inMatch,
      phase: vision.phase || (vision.inMatch ? "IN_ROUND" : "OUT_OF_MATCH"),
      screenStatic: Boolean(vision.screenStatic),
      ramActive: Boolean(ram?.supported),
      ramScreen: ram?.supported ? ram.screen : null,
      matchMode: ram?.supported ? ram.matchMode : null,
      p1Action: ram?.supported ? `0x${(ram.p1Action || 0).toString(16)}` : null,
      p2Action: ram?.supported ? `0x${(ram.p2Action || 0).toString(16)}` : null,
      round: this.roundNumber,
      roundSec: vision.inMatch && this.roundStartedAt ? Math.round((now - this.roundStartedAt) / 1000) : 0,
      roundEnded: Boolean(vision.roundEnded),
      roundWinner: vision.roundWinner || null,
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
      p1Pad: this.getP1PadSnapshot(now),
      p1RecentInputs: recentActions,
      p1SpecialsSeen: this.recentSpecials.slice(-4).map(({ name, nameRu, key, fighter, generic, verified, ramAction, at }) => ({
        name,
        nameRu,
        key,
        fighter,
        ...(generic ? { generic: true } : {}),
        verified,
        ramAction,
        at
      })),
      p1Habits10s: {
        sweeps: sweeps10s,
        uppercuts: uppercuts10s,
        jumps: jumps10s
      },
      p1Stats: {
        ...this.stats,
        blockRatio: totalPresses > 0 ? Number((this.stats.blocks / totalPresses).toFixed(2)) : 0
      },
      p2Tactic: partner.activeTactic,
      p2Difficulty: partner.difficulty,
      p2Mood: partner.mood || "playful",
      p2LastMove: partner.lastMove || null,
      p2ActiveGambit: partner.getActiveGambitSummary ? partner.getActiveGambitSummary() : null,
      p2GambitHistory: partner.gambitHistory ? partner.gambitHistory.slice(-4) : [],
      p2Enabled: partner.enabled,
      p2RecentEvents: partner.recentEvents.slice(-6)
    };
  }
}
