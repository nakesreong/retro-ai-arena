// Two-Contour AI Partner Brain for Retro AI Arena (v21 Modular Edition)
// Contour 1: Cerebellum (Reflex + 6-Button Sequencer + GambitEngine + Tower Isolation)
// Contour 2: Cortex (Live Dual-Brain Agent Bridge + Optional Gemini API / Local Ollama)

import {
  getActionToRetroPad,
  RAW_RETROPAD_ALIASES,
  VALID_SESSION_MODES,
  isFightingMode,
  detectSessionMode
} from "./consoles.js";
import { MenuCopilot } from "./menu_copilot.js";
import {
  findFighterByQuery,
  findMoveByIdOrKey,
  getRosterForRom,
  formatMoveForPlayer,
  isTekkenRom
} from "./movelists.js";
import {
  DIFFICULTY_PROFILES,
  TACTIC_LABELS,
  MOOD_LABELS,
  GAMBIT_CATALOG,
  SPECIAL_MOVES,
  PERSONA_PROMPTS,
  BANTER,
  formatMoveInputForP1,
  pick
} from "./brain/partner_data.js";
import { GambitEngine } from "./brain/gambit_engine.js";
import { buildMacroSteps } from "./brain/combat_macros.js";
import { FinisherEngine, pickFinisherForFighter } from "./brain/finisher_engine.js";
import {
  PolicyRuntime,
  HUMAN_MIN_DECISION_MS,
  HUMAN_DEFAULT_DELAY_MIN_MS,
  HUMAN_DEFAULT_DELAY_MAX_MS
} from "./brain/policy_runtime.js";
import {
  PlayerBehaviorObserver,
  PlayerMirrorController
} from "./brain/player_mirror.js";

export { TACTIC_LABELS, MOOD_LABELS, GAMBIT_CATALOG, SPECIAL_MOVES, formatMoveInputForP1 };

// Passive movement steps that a real player can instantly cancel into block/jump when a projectile or jump appears.
// Discrete guard macros (`block`/`crouch_block`) can yield to a live fighting policy once its next decision tick arrives.
// Real attacks, specials, dial-a-combos, and finishers remain non-interruptible for fair frame recovery!
const INTERRUPTIBLE_MOVES = new Set(["advance", "retreat", "run_in", "dash_in", "step_back"]);
const INTERRUPTIBLE_GUARD_MOVES = new Set(["block", "crouch_block"]);
const PASSIVE_STANCES = new Set(["menu_wait", "idle", "wait", "standby"]);

export class PartnerBrain {
  constructor({
    onPressP2,
    onReleaseP2,
    onQuip,
    onTacticChange,
    onCortexMode,
    onMoodChange,
    onGambitUpdate,
    onArenaEvent,
    onFightersChange,
    onPolicyChange,
    onMirrorChange,
    onAgreementsChange,
    onSessionModeChange,
    onRing1Change,
    onTowerAutoPause,
    onPickAutoPause,
    onEnsureUnpaused,
    getP1KeyLabels,
    getRamSnapshot,
    captureFrame
  }) {
    this.onPressP2 = onPressP2;
    this.onReleaseP2 = onReleaseP2;
    this.onQuip = onQuip;
    this.onTacticChange = onTacticChange;
    this.onCortexMode = onCortexMode;
    this.onMoodChange = onMoodChange;
    this.onGambitUpdate = onGambitUpdate;
    this.onArenaEvent = onArenaEvent;
    this.onFightersChange = onFightersChange;
    this.onPolicyChange = onPolicyChange;
    this.onMirrorChange = onMirrorChange;
    this.onAgreementsChange = onAgreementsChange;
    this.onSessionModeChange = onSessionModeChange;
    this.onRing1Change = onRing1Change || null;
    this.onTowerAutoPause = onTowerAutoPause;
    this.onPickAutoPause = onPickAutoPause;
    this.onEnsureUnpaused = onEnsureUnpaused;
    this.getP1KeyLabels = getP1KeyLabels;
    this.getRamSnapshot = getRamSnapshot;
    this.captureFrame = captureFrame || null;

    this.enabled = true;
    this.sessionMode = "fighting_2p"; // "fighting_2p" | "coop_2p" | "freehand" (bidirectional P1 & P2 switchable!)
    this.system = "md";
    this.romName = "";
    this.lang = "en";
    this.playerName = "Player 1";
    this.partnerName = "Partner AI";
    this.persona = "playful";
    this.customPrompt = "";
    this.difficulty = "balanced";
    this.selectedTactic = "adaptive";
    this.activeTactic = "playful";
    this.p1Fighter = "Kung Lao";
    this.p1FighterId = "kung_lao";
    this.p2Fighter = null;
    this.p2FighterId = null;

    this.flowMode = "sport";
    this.autoJoinP2 = true;
    this.autoFollowPick = false;
    this.p1WinStreak = 0;
    this.p2WinStreak = 0;
    this.teachingPauseUntil = 0;
    this.holdStillUntil = 0;
    this.holdStillIndefinite = false;
    this.holdStillGuard = false;
    this.agreements = {
      holdStill: { active: false, guard: false, indefinite: false, untilMs: null },
      noFinishers: false,
      noSpecials: false,
      noThrows: false,
      noSweeps: false,
      noBlock: false,
      noAttack: false,
      letP1Finish: false,
      note: "",
      activeFlags: [],
      hasAnyActive: false
    };
    this.p1ActiveInSession = false;

    this.reflexTuning = {
      crouchPunishBias: 0.68,
      jumpKickOverSweepBias: 0.32,
      antiAirAggression: 1.0,
      specialFrequency: 1.0,
      blockRespectFactor: 1.0,
      cornerEscapeUrgency: 0.35,
      rushNoBlockBias: 1.0,
      notes: ""
    };

    this.menuCopilot = new MenuCopilot({
      getEnabled: () => this.enabled,
      getAutoJoin: () => this.autoJoinP2,
      getAutoFollow: () => this.autoFollowPick,
      getPhase: () => this.getRamSnapshot?.()?.phase || this.lastVision?.phase || "OUT_OF_MATCH",
      getRamScreen: () => this.getRamSnapshot?.()?.screen || this.lastVision?.ramScreen || null,
      getWinnerStays: () => this.lastVision?.winnerStays || null,
      getRamSnapshot: () => this.getRamSnapshot?.() || null,
      getSessionMode: () => this.sessionMode,
      getCortexProvider: () => this.cortexProvider,
      getPaused: () => Boolean(this.paused),
      pressStartP2: () => this.pressStartP2(),
      runSequence: (steps) => this.runSequence(steps),
      randomPickFighterP2: (opts) => this.randomPickFighterP2(opts),
      onTowerAutoPause: (reason) => this.onTowerAutoPause?.(reason),
      onPickAutoPause: (payload) => this.onPickAutoPause?.(payload),
      onEnsureUnpaused: () => this.onEnsureUnpaused?.(),
      onEvent: (type, payload) => this.onArenaEvent?.(type, payload)
    });

    this.gambitEngine = new GambitEngine({
      onMoodChange: (m) => this.setMood(m),
      onGambitUpdate: (ev) => this.onGambitUpdate?.(ev),
      onPushEvent: (ev) => this._pushEvent(ev),
      getReflexTuning: () => this.reflexTuning,
      getLastVision: () => this.lastVision
    });

    this.finisherEngine = new FinisherEngine({
      getRamSnapshot: () => this.getRamSnapshot?.() || null,
      runSequence: (steps, opts) => this.runSequence(steps, opts),
      onArenaEvent: (type, payload) => this.onArenaEvent?.(type, payload),
      onPushEvent: (ev) => this._pushEvent(ev)
    });

    this.policyRuntime = new PolicyRuntime();
    this.playerObserver = new PlayerBehaviorObserver();
    this.playerMirror = new PlayerMirrorController();

    this.cortexProvider = "agent";
    this.ring1TacticsEnabled = false;
    this.lastRing1Signal = null;
    this.lastRing1Vision = null;
    this.nextRing1At = 0;
    this.nextRing1VisionAt = 0;
    this._ring1WatchdogInFlight = false;
    this._lastWatchdogStartAt = 0;
    this._lastWatchdogUnpauseAt = 0;
    this._consecutiveWatchdogRespawns = 0;
    this._watchdogStuckEmitted = false;
    this._lastRing1EventAt = 0;
    this._lastPolicyNumbForRing1 = false;
    this.paused = false;
    this.apiKey = "";
    this.customEndpoint = "";
    this.customModel = "";

    this.heldP2 = new Set();
    this.policyHeld = new Set();
    this._tapTimers = new Map();
    this.manualPadOverrideUntil = 0;
    this.macroBusy = false;
    this.macroInterruptible = false;
    this.macroInterruptibleGuard = false;
    this.macroToken = 0;
    this.nextThinkAt = 0;
    this.nextCortexAt = 0;
    this.lastQuipAt = 0;

    this.wasInMatch = false;
    this.p2WinsAtRoundStart = 0;
    this.p2BlockedInRound = false;
    this.recentJumps = 0;
    this.recentEvents = [];
    this.lastVision = null;
    this.lastTelemetry = null;
    this.lastMove = null;
    this.mood = "playful";
    this.consecutiveHitsTaken = 0;
    this.consecutiveHitsLanded = 0;
    // v38.8 In-Round Habit Tracker (rolling 3s of observed P1 events — zero future input reading!)
    this._inRoundObs = [];
    this._prevP1ObsAir = false;
    this._prevP1ObsAction = 0;
  }

  get activeGambit() {
    return this.gambitEngine.activeGambit;
  }

  get gambitHistory() {
    return this.gambitEngine.history;
  }

  get _menuState() {
    return this.menuCopilot.state;
  }

  configure(opts = {}) {
    if (opts.system) this.system = opts.system;
    if (opts.lang) this.lang = opts.lang;
    if (opts.playerName !== undefined) this.playerName = opts.playerName || "Player 1";
    if (opts.partnerName !== undefined) this.partnerName = opts.partnerName || "Partner AI";
    if (opts.persona) this.persona = opts.persona;
    if (opts.customPrompt !== undefined) this.customPrompt = opts.customPrompt;
    if (opts.p1Fighter) this.p1Fighter = opts.p1Fighter;
    if (opts.cortexProvider) this.cortexProvider = opts.cortexProvider;
    if (opts.ring1TacticsEnabled !== undefined) this.ring1TacticsEnabled = Boolean(opts.ring1TacticsEnabled);
    if (opts.apiKey !== undefined) this.apiKey = opts.apiKey.trim();
    if (opts.customEndpoint !== undefined) this.customEndpoint = opts.customEndpoint.trim();
    if (opts.customModel !== undefined) this.customModel = opts.customModel.trim();
    if (opts.autoJoinP2 !== undefined) this.autoJoinP2 = Boolean(opts.autoJoinP2);
    if (opts.autoFollowPick !== undefined) this.autoFollowPick = Boolean(opts.autoFollowPick);
    if (opts.flowMode && ["sport", "predator", "mentor", "fixed"].includes(opts.flowMode)) {
      this.flowMode = opts.flowMode;
    }
  }

  setFlowMode(mode) {
    if (["sport", "predator", "mentor", "fixed"].includes(mode)) {
      this.flowMode = mode;
      this._pushEvent(`flow(${mode})`);
    }
  }

  setSessionMode(mode, { source = "agent", say = "" } = {}) {
    const clean = String(mode || "").trim().toLowerCase();
    if (!VALID_SESSION_MODES.includes(clean)) return false;
    const changed = this.sessionMode !== clean;
    this.sessionMode = clean;
    if (changed) {
      this.releaseAll();
      if (!isFightingMode(clean)) {
        this.gambitEngine.clear();
        this.finisherEngine.resetMatch();
      }
      this._pushEvent(`mode(${clean})`);
      this.onSessionModeChange?.(clean, source);
      this.onArenaEvent?.("session_mode_changed", {
        mode: clean,
        source,
        romName: this.romName || null
      });
    } else {
      this.onSessionModeChange?.(clean, source);
    }
    if (say) this._say(String(say), true);
    return true;
  }

  setHoldStill({ durationSec = null, guard = false, indefinite = false, active = true, say = "" } = {}) {
    const hasDur = durationSec !== undefined && durationSec !== null;
    const sec = hasDur ? Number(durationSec) : null;
    const turnOff = active === false || (hasDur && (!Number.isFinite(sec) || sec <= 0));
    if (turnOff) {
      this.holdStillIndefinite = false;
      this.holdStillUntil = 0;
      this.holdStillGuard = false;
      this.agreements.holdStill = { active: false, guard: false, indefinite: false, untilMs: null };
      this._refreshAgreementFlags();
      this.releaseAll();
      this._pushEvent("hold_still(off)");
      this.onAgreementsChange?.(this.getAgreementsSnapshot());
      if (say) this._say(String(say), true);
      return;
    }
    const isIndef = Boolean(indefinite) || !hasDur || !Number.isFinite(sec);
    const clamped = isIndef ? null : Math.min(600, Math.max(2, sec));
    this.releaseAll();
    this.finisherEngine.abort();
    this.holdStillIndefinite = isIndef;
    this.holdStillUntil = isIndef ? Infinity : performance.now() + clamped * 1000;
    this.holdStillGuard = Boolean(guard);
    this.agreements.holdStill = {
      active: true,
      guard: this.holdStillGuard,
      indefinite: isIndef,
      untilMs: isIndef ? null : Date.now() + clamped * 1000
    };
    this._refreshAgreementFlags();
    this._pushEvent(`hold_still(${isIndef ? "until_go" : `${clamped}s`}${guard ? ",guard" : ""})`);
    this.onAgreementsChange?.(this.getAgreementsSnapshot());
    if (say) this._say(String(say), true);
  }

  _refreshAgreementFlags() {
    const ag = this.agreements;
    const holdOn = this.isHoldingStill();
    ag.holdStill.active = holdOn;
    ag.holdStill.guard = holdOn ? this.holdStillGuard : false;
    ag.holdStill.indefinite = holdOn ? this.holdStillIndefinite : false;
    const flags = [];
    if (holdOn) flags.push(this.holdStillGuard ? "hold_still_guard" : "hold_still");
    for (const k of ["noFinishers", "noSpecials", "noThrows", "noSweeps", "noBlock", "noAttack", "letP1Finish"]) {
      if (ag[k]) flags.push(k);
    }
    ag.activeFlags = flags;
    ag.hasAnyActive = flags.length > 0 || Boolean(ag.note);
  }

  setAgreements(ag = null, { say = "" } = {}) {
    const prevHold = this.isHoldingStill();
    const src = ag && typeof ag === "object" ? ag : {};
    const hs = src.holdStill && typeof src.holdStill === "object" ? src.holdStill : {};
    const holdOn = Boolean(hs.active);
    if (!holdOn) {
      this.holdStillIndefinite = false;
      this.holdStillUntil = 0;
      this.holdStillGuard = false;
    } else {
      const isIndef = Boolean(hs.indefinite) || (!hs.remainingSec && !hs.untilMs);
      const remSec = Number.isFinite(Number(hs.remainingSec))
        ? Math.max(1, Number(hs.remainingSec))
        : hs.untilMs
          ? Math.max(1, (Number(hs.untilMs) - Date.now()) / 1000)
          : null;
      this.holdStillIndefinite = isIndef;
      this.holdStillUntil = isIndef ? Infinity : performance.now() + (remSec || 12) * 1000;
      this.holdStillGuard = Boolean(hs.guard);
    }
    this.agreements = {
      holdStill: {
        active: holdOn,
        guard: holdOn ? this.holdStillGuard : false,
        indefinite: holdOn ? this.holdStillIndefinite : false,
        untilMs: holdOn && !this.holdStillIndefinite ? hs.untilMs || null : null
      },
      noFinishers: Boolean(src.noFinishers),
      noSpecials: Boolean(src.noSpecials),
      noThrows: Boolean(src.noThrows),
      noSweeps: Boolean(src.noSweeps),
      noBlock: Boolean(src.noBlock),
      noAttack: Boolean(src.noAttack),
      letP1Finish: Boolean(src.letP1Finish),
      note: typeof src.note === "string" ? src.note : "",
      activeFlags: [],
      hasAnyActive: false
    };
    this._refreshAgreementFlags();
    if (holdOn || this.agreements.noAttack || this.agreements.letP1Finish || prevHold !== holdOn) {
      this.releaseAll();
    }
    if (holdOn || this.agreements.noFinishers || this.agreements.letP1Finish) {
      this.finisherEngine.abort();
    }
    this._pushEvent(
      this.agreements.activeFlags.length
        ? `agreements(${this.agreements.activeFlags.join(",")})`
        : "agreements(clear)"
    );
    this.onAgreementsChange?.(this.getAgreementsSnapshot());
    if (say) this._say(String(say), true);
  }

  getAgreementsSnapshot() {
    this._refreshAgreementFlags();
    const ag = this.agreements;
    return {
      ...ag,
      holdStill: { ...ag.holdStill },
      activeFlags: [...ag.activeFlags]
    };
  }

  isHoldingStill() {
    if (this.holdStillIndefinite) return true;
    return performance.now() < this.holdStillUntil;
  }

  _filterMoveByAgreements(move, vision = null) {
    if (!move) return null;
    const ag = this.agreements;
    if (!ag?.hasAnyActive) return move;
    const m = String(move);
    if (ag.noAttack || ag.letP1Finish) {
      const passive = new Set(["wait", "idle", "retreat", "step_back", "advance", "block", "crouch_block"]);
      if (!passive.has(m)) return "wait";
    }
    if (ag.noBlock && (m === "block" || m === "crouch_block" || m === "block_counter" || m === "crouch_punish")) {
      return vision?.distance === "close" ? "step_back" : "wait";
    }
    if (ag.noSpecials && (m.startsWith("special:") || m.includes("projectile") || m.includes("teleport"))) {
      return vision?.distance === "close" ? "lp_jab" : vision?.distance === "mid" ? "hk_poke" : "advance";
    }
    if (ag.noThrows && m === "throw") {
      return "lp_jab";
    }
    if (ag.noSweeps && (m === "sweep" || m === "sweep_rush" || m === "jumpkick_sweep")) {
      return vision?.distance === "close" ? "lp_jab" : "hk_poke";
    }
    return m;
  }

  _filterPolicyDecisionByAgreements(decision, vision = null) {
    if (!decision) return null;
    const ag = this.agreements;
    if (!ag?.hasAnyActive) return decision;
    const out = { ...decision };
    const ATTACK_BTNS = new Set(["HP", "LP", "HK", "LK"]);

    if (ag.noFinishers || ag.letP1Finish) {
      delete out.finisher;
    }
    if (ag.noBlock) {
      if (Array.isArray(out.hold)) out.hold = out.hold.filter((b) => String(b).toUpperCase() !== "BLK");
      if (Array.isArray(out.tap)) out.tap = out.tap.filter((b) => String(b).toUpperCase() !== "BLK");
    }
    if (ag.noAttack || ag.letP1Finish) {
      if (Array.isArray(out.hold)) out.hold = out.hold.filter((b) => !ATTACK_BTNS.has(String(b).toUpperCase()));
      delete out.tap;
      delete out.steps;
      delete out.rawSteps;
      if (out.action) out.action = this._filterMoveByAgreements(out.action, vision);
      return out;
    }
    if (out.action) {
      out.action = this._filterMoveByAgreements(out.action, vision);
    }
    const tagLow = String(out.tag || "").toLowerCase();
    if (ag.noSpecials && (out.steps || out.rawSteps)) {
      const looksSpecial =
        /(special|proj|fireball|net|spear|freeze|ice|slam|tele|lightning|acid|hat|fan|ball|missile|bomb|scream|rocket|slide|shadow|wave|zap|bolt|harpo)/i.test(tagLow);
      if (looksSpecial) {
        delete out.steps;
        delete out.rawSteps;
        out.action = this._filterMoveByAgreements("hk_poke", vision);
      }
    }
    if (ag.noSweeps && (out.steps || out.rawSteps) && /sweep|подсеч/i.test(tagLow)) {
      delete out.steps;
      delete out.rawSteps;
      out.action = this._filterMoveByAgreements("hk_poke", vision);
    }
    if (ag.noThrows && (out.steps || out.rawSteps) && /throw|бросок/i.test(tagLow)) {
      delete out.steps;
      delete out.rawSteps;
      out.action = this._filterMoveByAgreements("lp_jab", vision);
    }
    return out;
  }

  applyReflexTuning(tuning = {}) {
    if (!tuning || typeof tuning !== "object") return;
    const clamp = (v, lo, hi, fb) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fb;
    };
    this.reflexTuning = {
      crouchPunishBias: clamp(tuning.crouchPunishBias, 0.1, 0.95, this.reflexTuning.crouchPunishBias),
      jumpKickOverSweepBias: clamp(tuning.jumpKickOverSweepBias, 0.05, 0.9, this.reflexTuning.jumpKickOverSweepBias),
      antiAirAggression: clamp(tuning.antiAirAggression, 0.4, 1.8, this.reflexTuning.antiAirAggression),
      specialFrequency: clamp(tuning.specialFrequency, 0.3, 1.9, this.reflexTuning.specialFrequency),
      blockRespectFactor: clamp(tuning.blockRespectFactor, 0.4, 1.6, this.reflexTuning.blockRespectFactor),
      cornerEscapeUrgency: clamp(tuning.cornerEscapeUrgency, 0.1, 0.85, this.reflexTuning.cornerEscapeUrgency),
      rushNoBlockBias: clamp(tuning.rushNoBlockBias, 0.4, 1.8, this.reflexTuning.rushNoBlockBias),
      notes: typeof tuning.notes === "string" ? tuning.notes : this.reflexTuning.notes
    };
    this._pushEvent("reflex_tuned");
  }

  onRoundResult(winner) {
    if (winner === "p1") {
      this.p1WinStreak++;
      this.p2WinStreak = 0;
    } else if (winner === "p2") {
      this.p2WinStreak++;
      this.p1WinStreak = 0;
    }
  }

  _clearMenuTimers() {
    this.menuCopilot.clearTimers();
  }

  setFighters({ p1 = null, p2 = null, source = "agent" } = {}) {
    if (p1) {
      const f1 = findFighterByQuery(p1, this.romName);
      this.p1FighterId = f1 ? f1.id : String(p1).trim().toLowerCase().replace(/\s+/g, "_");
      this.p1Fighter = f1 ? f1.name : String(p1);
    }
    if (p2) {
      const f2 = findFighterByQuery(p2, this.romName);
      this.p2FighterId = f2 ? f2.id : String(p2).trim().toLowerCase().replace(/\s+/g, "_");
      this.p2Fighter = f2 ? f2.name : String(p2);
    }
    this.onFightersChange?.({
      p1Id: this.p1FighterId,
      p1Name: this.p1Fighter,
      p2Id: this.p2FighterId,
      p2Name: this.p2Fighter,
      source
    });
  }

  onRomLoaded(system, romName) {
    this.system = system || this.system;
    this.romName = romName || "";
    const detectedMode = detectSessionMode(this.romName);
    this.sessionMode = detectedMode;
    this.onSessionModeChange?.(detectedMode, "rom_loaded");
    this.menuCopilot.onRomLoaded();
    this.gambitEngine.clear();
    this.finisherEngine.resetAll();
    this.releaseAll();
    this.p1WinStreak = 0;
    this.p2WinStreak = 0;
    this.p2WinsAtRoundStart = 0;
    this.p2BlockedInRound = false;
    this.p1ActiveInSession = false;
    this.holdStillUntil = 0;
    this.holdStillGuard = false;
    this.lastRing1Signal = null;
    this.lastRing1Vision = null;
    this._lastWatchdogStartAt = 0;
    this._lastWatchdogUnpauseAt = 0;
    this._consecutiveWatchdogRespawns = 0;
    this._watchdogStuckEmitted = false;
    this.paused = false;
    if (isFightingMode(detectedMode)) {
      const roster = getRosterForRom(this.romName);
      if (roster.length > 0 && !roster.some((f) => f.id === this.p1FighterId)) {
        this.p1FighterId = roster[0].id;
        this.p1Fighter = roster[0].name;
      }
    } else {
      // Non-fighting ROM (Metal Slug X, Diablo, RE2, etc.): clear fighting roster identity so replays/telemetry
      // NEVER carry phantom "kung_lao" metadata!
      this.p1FighterId = null;
      this.p1Fighter = null;
    }
    this.p2FighterId = null;
    this.p2Fighter = null;
    this.onFightersChange?.({
      p1Id: this.p1FighterId,
      p1Name: this.p1Fighter,
      p2Id: null,
      p2Name: null,
      source: "rom_loaded"
    });
    this.onArenaEvent?.("rom_loaded", { system, romName, sessionMode: detectedMode });
  }

  onP1MenuAction(action) {
    this.menuCopilot.onP1MenuAction(action);
  }

  setEnabled(flag) {
    this.enabled = Boolean(flag);
    if (!this.enabled) this.releaseAll();
  }

  setPaused(flag) {
    const next = Boolean(flag);
    if (this.paused === next) return;
    this.paused = next;
    if (next) {
      this.releaseAll();
    } else {
      this._consecutiveWatchdogRespawns = 0;
      this._watchdogStuckEmitted = false;
      this.menuCopilot.onUnpaused?.();
    }
  }

  setDifficulty(diff) {
    if (DIFFICULTY_PROFILES[diff]) this.difficulty = diff;
  }

  setTactic(mode) {
    this.selectedTactic = mode;
    if (mode !== "adaptive") {
      this.activeTactic = mode;
      this.onTacticChange?.(mode);
    }
  }

  setMood(nextMood) {
    if (!MOOD_LABELS.en[nextMood] || this.mood === nextMood) return;
    this.mood = nextMood;
    this.onMoodChange?.(nextMood);
  }

  getActiveGambitSummary() {
    return this.gambitEngine.getActiveSummary();
  }

  armGambit(id, opts = {}) {
    return this.gambitEngine.arm(id, opts, this.mood);
  }

  _actionToRp(action, facesLeft = null) {
    if (!action) return null;
    let upper = String(action).trim().toUpperCase();
    if (upper === "FWD" || upper === "BACK") {
      const fl = facesLeft !== null ? Boolean(facesLeft) : (this.lastVision?.p2FacesLeft ?? true);
      upper = upper === "FWD" ? (fl ? "LEFT" : "RIGHT") : (fl ? "RIGHT" : "LEFT");
    }
    const map = getActionToRetroPad(this.system, this.romName);
    if (map[upper]) return map[upper];
    if (RAW_RETROPAD_ALIASES[upper]) return RAW_RETROPAD_ALIASES[upper];
    const low = upper.toLowerCase();
    if (Object.values(RAW_RETROPAD_ALIASES).includes(low)) return low;
    return null;
  }

  _pressRp(rp) {
    if (!rp || this.heldP2.has(rp)) return;
    this.heldP2.add(rp);
    this.onPressP2(rp);
  }

  _releaseRp(rp) {
    if (!rp || !this.heldP2.has(rp)) return;
    this.heldP2.delete(rp);
    this.onReleaseP2(rp);
  }

  _press(action) {
    if (action === "BLK") this.p2BlockedInRound = true;
    const rp = this._actionToRp(action);
    this._pressRp(rp);
  }

  _release(action) {
    const rp = this._actionToRp(action);
    this._releaseRp(rp);
  }

  // Dual-thumb continuous hold manager (v27.0 -> v29.0 fighting-ready): smoothly diffs sustained buttons
  // (e.g. continuous `["DOWN","BLK"]` guard, `["FWD","RUN"]` approach, or Metal Slug/Diablo movement)
  // without dropping or re-triggering held directions!
  _syncPolicyHold(buttons = [], { merge = false, facesLeft = null } = {}) {
    const nextSet = merge ? new Set(this.policyHeld) : new Set();
    for (const btn of buttons || []) {
      const upper = String(btn || "").trim().toUpperCase();
      if (upper === "BLK") this.p2BlockedInRound = true;
      const rp = this._actionToRp(upper, facesLeft);
      if (rp) nextSet.add(rp);
    }
    for (const prevRp of Array.from(this.policyHeld)) {
      if (!nextSet.has(prevRp)) {
        this.policyHeld.delete(prevRp);
        if (!this._tapTimers.has(prevRp)) {
          this._releaseRp(prevRp);
        }
      }
    }
    for (const nextRp of nextSet) {
      this.policyHeld.add(nextRp);
      this._pressRp(nextRp);
    }
  }

  // Simultaneous overlay tap: taps shoot/jump/attack on top of sustained `policyHeld` directions
  // without ever releasing held D-pad buttons!
  _triggerOverlayTap(buttons = [], durationMs = 75, { facesLeft = null } = {}) {
    const ms = Math.min(2500, Math.max(35, Number(durationMs) || 75));
    for (const btn of buttons || []) {
      const upper = String(btn || "").trim().toUpperCase();
      if (upper === "BLK") this.p2BlockedInRound = true;
      const rp = this._actionToRp(upper, facesLeft);
      if (!rp) continue;
      const existing = this._tapTimers.get(rp);
      if (existing) clearTimeout(existing);
      this._pressRp(rp);
      const timer = setTimeout(() => {
        this._tapTimers.delete(rp);
        if (!this.policyHeld.has(rp)) {
          this._releaseRp(rp);
        }
      }, ms);
      this._tapTimers.set(rp, timer);
    }
  }

  releaseAll() {
    this.macroToken++;
    this.macroBusy = false;
    this.macroInterruptible = false;
    this.macroInterruptibleGuard = false;
    for (const timer of this._tapTimers.values()) clearTimeout(timer);
    this._tapTimers.clear();
    this.policyHeld.clear();
    for (const rp of Array.from(this.heldP2)) {
      this.onReleaseP2(rp);
    }
    this.heldP2.clear();
  }

  // Frame-synced precision timer (v29.0): aligns button press/release edges to requestAnimationFrame +
  // monotonic performance.now() so 60Hz/165Hz displays never suffer 15ms setTimeout coalescing that drops
  // double-tap specials (← ←, → →). Includes a background fallback timer so hidden tabs never deadlock.
  async _wait(ms, token) {
    const duration = Math.max(0, Number(ms) || 0);
    if (duration <= 0) return token === this.macroToken;
    const canUseRaf =
      typeof requestAnimationFrame === "function" &&
      (typeof document === "undefined" || !document.hidden);
    if (!canUseRaf) {
      await new Promise((r) => setTimeout(r, duration));
      return token === this.macroToken;
    }
    const start = performance.now();
    return new Promise((resolve) => {
      let done = false;
      let rafId = null;
      const finish = (ok) => {
        if (done) return;
        done = true;
        clearTimeout(fallbackTimer);
        if (rafId !== null && typeof cancelAnimationFrame === "function") {
          cancelAnimationFrame(rafId);
        }
        resolve(ok);
      };
      const fallbackTimer = setTimeout(() => {
        finish(token === this.macroToken);
      }, Math.max(60, Math.round(duration + 140)));
      const tick = () => {
        if (done) return;
        if (token !== this.macroToken) {
          finish(false);
          return;
        }
        if (performance.now() - start >= duration - 0.5) {
          finish(true);
          return;
        }
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    });
  }

  async runSequence(steps, opts = {}) {
    const {
      interruptible = false,
      interruptibleGuard = false,
      rangeGuard = null,
      whiffAbort = null,
      keepHeld = null,
      continueHeld = null,
      confirmSteps = null,
      onBlockSteps = null,
      confirmWindowMs = 95
    } = opts || {};
    const preserveRp = new Set();
    if (Array.isArray(keepHeld)) {
      for (const b of keepHeld) {
        const rp = this._actionToRp(b);
        if (rp) preserveRp.add(rp);
      }
    }
    const entryPreserveRp = new Set(preserveRp);
    if (Array.isArray(continueHeld)) {
      for (const b of continueHeld) {
        const rp = this._actionToRp(b);
        if (rp) entryPreserveRp.add(rp);
      }
    }
    const prevHeldSet = new Set([...this.heldP2, ...this.policyHeld]);
    const wasHoldingPad = prevHeldSet.size > 0;
    const step0Rps = Array.isArray(steps?.[0]?.hold)
      ? steps[0].hold.map((a) => this._actionToRp(a)).filter(Boolean)
      : [];
    const DIR_RPS = new Set(["left", "right", "up", "down"]);
    const step0OverlapsHeld = step0Rps.some((rp) => prevHeldSet.has(rp));
    const heldHasDir = Array.from(prevHeldSet).some((rp) => DIR_RPS.has(rp));
    const step0HasDir = step0Rps.some((rp) => DIR_RPS.has(rp));
    // v38.9 Neon VBlank Fix: never skip the 34ms neutral rising-edge guard when transitioning from held BACK
    // or FWD+RUN into a directional special (e.g. kabal_plasma `← ← HP` or kabal_saw `← ← ← RUN`)!
    const onlyHeldMovementOrAtk =
      wasHoldingPad &&
      !step0OverlapsHeld &&
      !(heldHasDir && step0HasDir) &&
      Array.from(prevHeldSet).every((rp) => {
        const blkRp = this._actionToRp("BLK");
        const downRp = this._actionToRp("DOWN");
        return rp !== blkRp && rp !== downRp;
      });
    if (entryPreserveRp.size > 0) {
      this.macroToken++;
      for (const timer of this._tapTimers.values()) clearTimeout(timer);
      this._tapTimers.clear();
      for (const rp of Array.from(this.policyHeld)) {
        if (!entryPreserveRp.has(rp)) this.policyHeld.delete(rp);
      }
      for (const rp of Array.from(this.heldP2)) {
        if (!entryPreserveRp.has(rp)) {
          this.onReleaseP2(rp);
          this.heldP2.delete(rp);
        }
      }
      for (const rp of entryPreserveRp) {
        this._pressRp(rp);
      }
    } else {
      this.releaseAll();
    }
    const token = ++this.macroToken;
    this.macroBusy = true;
    this.macroInterruptible = Boolean(interruptible);
    this.macroInterruptibleGuard = Boolean(interruptibleGuard);
    const ATTACK_BTNS = new Set(["HP", "LP", "HK", "LK"]);
    let attackStepsDone = 0;
    try {
      // v38.4 VBlank Rising-Edge Guard:
      // PS1 MK Trilogy's `jcq`/`bcq` (`0x800321a8`/`0x80032154`) ONLY records 0 -> 1 rising edges at 60Hz VBlank!
      // Synchronous `releaseAll() + _press(step0)` after `policyHeld` (`DOWN+BLK` or `BACK`) skipped the neutral 0-state
      // across VBlank and swallowed step 0 (causing 0% exec on `kabal_saw` and post-block `↓ → LP` specials).
      // Waiting 36ms (>= 2 full 60Hz PS1 frames) of clean neutral before step 0 guarantees 100% edge registration!
      if (wasHoldingPad && !onlyHeldMovementOrAtk && entryPreserveRp.size === 0 && steps.length > 0) {
        const okNeutral = await this._wait(34, token);
        if (!okNeutral) return;
      }
      const startP1Hp = Number.isFinite(this.lastVision?.p1Hp) ? this.lastVision.p1Hp : null;
      let activeSteps = steps;
      let confirmResolved = false;
      for (let idx = 0; idx < activeSteps.length; idx++) {
        const step = activeSteps[idx];
        if (token !== this.macroToken) return;
        const hold = step.hold || [];
        const keepSet = new Set([...(step.keep || []), ...(Array.isArray(keepHeld) ? keepHeld : [])]);
        for (const a of hold) this._press(a);
        const ok = await this._wait(step.ms || 70, token);
        for (const a of hold) {
          if (!keepSet.has(a)) this._release(a);
        }
        if (!ok) return;
        if (step.gap) {
          const ok2 = await this._wait(step.gap, token);
          if (!ok2) return;
        }

        const hasMoreSteps = idx < activeSteps.length - 1;
        // v38.10 True RAM Hit-Confirm (MKT Dial-a-Combo Safe):
        // Never insert an artificial 85ms pause that expires MKT's 60Hz cancel buffer!
        // In MKT, the engine itself does NOT animate follow-up dial hits on a whiff; only abort
        // when the opponent is actively BLOCKING or clearly out of melee range (dx > 86).
        if (!hasMoreSteps && !confirmResolved && (Array.isArray(confirmSteps) || Array.isArray(onBlockSteps))) {
          confirmResolved = true;
          if (confirmWindowMs > 0) {
            const okConfirmWait = await this._wait(Math.min(180, confirmWindowMs), token);
            if (!okConfirmWait) return;
          }
          const lv = this.lastVision;
          const p1HpNow = Number.isFinite(lv?.p1Hp) ? lv.p1Hp : startP1Hp;
          const blockedConfirmed = Boolean(lv?.p1ActionInfo?.isBlocking);
          const outOfReach = Boolean(lv?.ramActive && Number.isFinite(lv?.dx) && lv.dx > 86);
          const hitConfirmed = Boolean(
            !blockedConfirmed &&
            !outOfReach &&
            (
              (startP1Hp !== null && p1HpNow !== null && p1HpNow < startP1Hp) ||
              lv?.p1ActionInfo?.isHitstun ||
              lv?.p1SitDuck ||
              confirmWindowMs === 0
            )
          );
          if (hitConfirmed && Array.isArray(confirmSteps) && confirmSteps.length > 0) {
            activeSteps = confirmSteps;
            idx = -1;
            continue;
          }
          if (blockedConfirmed && Array.isArray(onBlockSteps) && onBlockSteps.length > 0) {
            activeSteps = onBlockSteps;
            idx = -1;
            continue;
          }
          this.policyRuntime?.noteLocalAbort?.(blockedConfirmed ? "hit_confirm_block" : "hit_confirm_whiff", lv?.dx ?? null);
          return;
        }
        if (!hasMoreSteps) continue;

        // Spinal Range Guard (v32.0): after a sprint/run approach step (`RUN`), check live RAM distance
        // before committing to melee strikes — prevents punching thin air when the opponent backed off!
        const isRunStep = hold.some((b) => String(b).toUpperCase() === "RUN");
        if (rangeGuard && isRunStep && this.lastVision?.ramActive && Number.isFinite(this.lastVision.dx)) {
          if (this.lastVision.dx > (rangeGuard.maxDx ?? 88)) {
            this.policyRuntime?.noteLocalAbort?.("range_guard", this.lastVision.dx);
            return;
          }
        }

        // Human Whiff-Abort (v32.0): after >= 2 committed strike inputs (~160-220ms human reaction window),
        // stop swinging the tail of a long dial combo if the target was knocked away or out of melee reach!
        const isAttackStep = hold.some((b) => ATTACK_BTNS.has(String(b).toUpperCase()));
        if (isAttackStep) {
          attackStepsDone++;
          if (
            whiffAbort &&
            attackStepsDone >= (whiffAbort.minAttacks ?? 2) &&
            this.lastVision?.ramActive &&
            Number.isFinite(this.lastVision.dx) &&
            this.lastVision.dx > (whiffAbort.maxDx ?? 94)
          ) {
            this.policyRuntime?.noteLocalAbort?.("whiff_abort", this.lastVision.dx);
            return;
          }
        }
      }
    } finally {
      if (token === this.macroToken) {
        for (const rp of Array.from(this.heldP2)) {
          if (!preserveRp.has(rp)) {
            this.onReleaseP2(rp);
            this.heldP2.delete(rp);
          }
        }
        this.macroBusy = false;
        this.macroInterruptible = false;
        this.macroInterruptibleGuard = false;
      }
    }
  }

  _resolveDialComboSteps(comboSteps, facesLeft = true) {
    const fwd = facesLeft ? "LEFT" : "RIGHT";
    const back = facesLeft ? "RIGHT" : "LEFT";
    const list = Array.isArray(comboSteps) ? comboSteps : [];
    return list.map((s, idx) => {
      const isLast = idx === list.length - 1;
      const nextHold = idx + 1 < list.length ? list[idx + 1]?.hold || [] : [];
      const curHold = s.hold || [];
      const repeats = nextHold.some((b) => curHold.includes(b));
      // MKT 60Hz dial-a-combo cadence: 56-58ms hold (~3.5 frames) + 26-34ms release (~2 frames)
      // matches proven 80% live connect rate of custom 4-hit dials without dropping VBlank edges.
      return {
        hold: curHold.map((t) => (t === "FWD" ? fwd : t === "BACK" ? back : t)),
        ms: isLast ? 88 : 56,
        ...(isLast ? {} : { gap: repeats ? 34 : 26 })
      };
    });
  }

  _pickFighterCombo(query = "best") {
    const combos = this.getP2RunnableCombos();
    if (!combos.length) return null;
    const q = String(query || "best").trim().toLowerCase();
    if (q === "best" || q === "longest") {
      return [...combos].sort((a, b) => b.steps.length - a.steps.length)[0];
    }
    if (q === "random" || q === "mix") {
      return combos[Math.floor(Math.random() * combos.length)];
    }
    const idxNum = Number(q);
    if (Number.isInteger(idxNum) && idxNum >= 0 && idxNum < combos.length) {
      return combos[idxNum];
    }
    return (
      combos.find((c) => c.key?.toLowerCase() === q || c.name?.toLowerCase().includes(q)) ||
      combos[0]
    );
  }

  async performFighterCombo(query = "best", facesLeft = true, { withRunIn = false, hitConfirm = false } = {}) {
    const combo = this._pickFighterCombo(query);
    if (!combo?.steps?.length) return false;
    const fwd = facesLeft ? "LEFT" : "RIGHT";
    const resolved = this._resolveDialComboSteps(combo.steps, facesLeft);
    this.lastMove = `combo:${combo.key || combo.name}`;

    // MKT HP/LP dial starters require true point-blank spacing (dx <= 54).
    // When triggered from mid-close (55..78), prepend a brief 95ms FWD+RUN micro-step so hit #1 connects!
    const liveDx = this.lastVision?.ramActive && Number.isFinite(this.lastVision?.dx) ? this.lastVision.dx : null;
    const firstBtn = String(combo.steps[0]?.hold?.[0] || "").toUpperCase();
    const needsMicroStep = !withRunIn && liveDx !== null && liveDx > 55 && liveDx <= 82 && (firstBtn === "HP" || firstBtn === "LP");
    const approachPrefix = withRunIn
      ? [{ hold: [fwd, "RUN"], ms: 155, gap: 16 }]
      : needsMicroStep
      ? [{ hold: [fwd, "RUN"], ms: 95, gap: 14 }]
      : [];

    // If opponent is already stunned/helpless (Net, Freeze, Cloud, Forceball, Hitstun), fire the FULL
    // uninterrupted dial-a-combo at full 60Hz cadence!
    const guaranteedOpen = Boolean(this.lastVision?.p1ActionInfo?.isHitstun || this.lastVision?.p1SitDuck);

    if (hitConfirm && !guaranteedOpen && resolved.length >= 3) {
      const starter = [...approachPrefix, ...resolved.slice(0, 2)];
      const confirmSteps = resolved.slice(2);
      return this.runSequence(starter, {
        rangeGuard: approachPrefix.length ? { maxDx: 84 } : null,
        confirmSteps,
        onBlockSteps: [{ hold: [fwd, "LP"], ms: 96 }],
        // 0ms delay! Checking RAM right after hit #2 (~165ms elapsed) preserves MKT's tight cancel window!
        confirmWindowMs: 0
      });
    }

    const fullSteps = [...approachPrefix, ...resolved];
    return this.runSequence(fullSteps, {
      rangeGuard: approachPrefix.length ? { maxDx: 86 } : null,
      whiffAbort: fullSteps.length >= 3 ? { minAttacks: 2, maxDx: 94 } : null
    });
  }

  async performMacro(move, facesLeft = true) {
    this.lastMove = move;
    let rangeGuard = null;
    let whiffAbort = null;
    if (move === "run_in_combo" || move === "pressure_chain" || move === "sweep_rush") {
      rangeGuard = { maxDx: 88 };
      whiffAbort = { minAttacks: 2, maxDx: 94 };
    } else if (move === "run_in_uppercut") {
      rangeGuard = { maxDx: 104 };
    } else if (move === "combo") {
      whiffAbort = { minAttacks: 2, maxDx: 94 };
    }
    // Fighter-authentic dial-a-combos (v38.9): automatically execute the active P2 fighter's REAL
    // movelist dial-a-combo (4-7 hits!) on hit_confirm_combo / combo / run_in_combo instead of a generic 4-hit chain!
    if (move === "hit_confirm_combo") {
      if (this.getP2RunnableCombos().length > 0) {
        return this.performFighterCombo("best", facesLeft, { hitConfirm: true });
      }
      const fwd = facesLeft ? "LEFT" : "RIGHT";
      const back = facesLeft ? "RIGHT" : "LEFT";
      return this.runSequence(buildMacroSteps(move, facesLeft), {
        confirmSteps: [
          { hold: ["HP"], ms: 56, gap: 22 },
          { hold: ["LK"], ms: 60, gap: 24 },
          { hold: [back, "HK"], ms: 92 }
        ],
        onBlockSteps: [{ hold: [fwd, "LP"], ms: 105 }],
        confirmWindowMs: 85
      });
    }
    if ((move === "combo" || move === "run_in_combo") && this.getP2RunnableCombos().length > 0) {
      return this.performFighterCombo("mix", facesLeft, { withRunIn: move === "run_in_combo" });
    }
    return this.runSequence(buildMacroSteps(move, facesLeft), {
      interruptible: INTERRUPTIBLE_MOVES.has(move),
      interruptibleGuard: INTERRUPTIBLE_GUARD_MOVES.has(move),
      rangeGuard,
      whiffAbort
    });
  }

  async pressStartP2() {
    // 220ms hold guarantees reliable PS1 MKT 2P join on CONTINUE & mid-match takeover
    await this.runSequence([{ hold: ["START"], ms: 220 }]);
  }

  async _runRelativeSteps(steps, facesLeft = true, extraOpts = null) {
    if (!Array.isArray(steps) || !steps.length) return false;
    const fwd = facesLeft ? "LEFT" : "RIGHT";
    const back = facesLeft ? "RIGHT" : "LEFT";
    const resolveList = (list) =>
      Array.isArray(list) && list.length
        ? list.map((s) => ({
            ...s,
            hold: (s.hold || []).map((t) => (t === "FWD" ? fwd : t === "BACK" ? back : t))
          }))
        : null;
    const resolvedSteps = resolveList(steps);
    const resolvedConfirm = resolveList(extraOpts?.confirmSteps);
    const resolvedOnBlock = resolveList(extraOpts?.onBlockSteps);
    const ATTACK_BTNS = new Set(["HP", "LP", "HK", "LK"]);
    const attackCount = resolvedSteps.filter((s) =>
      (s.hold || []).some((b) => ATTACK_BTNS.has(String(b).toUpperCase()))
    ).length;
    const startsWithRun = (resolvedSteps[0]?.hold || []).some((b) => String(b).toUpperCase() === "RUN");
    await this.runSequence(resolvedSteps, {
      rangeGuard: startsWithRun ? { maxDx: 88 } : null,
      whiffAbort: !resolvedConfirm && attackCount >= 3 ? { minAttacks: 2, maxDx: 94 } : null,
      confirmSteps: resolvedConfirm,
      onBlockSteps: resolvedOnBlock,
      confirmWindowMs: extraOpts?.confirmWindowMs ?? 90
    });
    return true;
  }

  _resolveSpecialSpec(moveId) {
    if (!moveId) return null;
    if (SPECIAL_MOVES[moveId]) {
      const s = SPECIAL_MOVES[moveId];
      return { id: moveId, en: s.en, ru: s.ru, input: s.input, steps: s.steps };
    }
    const found = findMoveByIdOrKey(moveId, this.p2FighterId || this.p1FighterId, this.romName);
    if (found?.move?.steps) {
      return {
        id: found.move.key,
        en: `${found.fighter.name} ${found.move.nameEn}`,
        ru: `${found.move.nameRu} (${found.fighter.ru})`,
        input: found.move.input,
        steps: found.move.steps
      };
    }
    return null;
  }

  getP2RunnableSpecials() {
    if (!this.p2FighterId) return [];
    const fighter = findFighterByQuery(this.p2FighterId, this.romName);
    if (!fighter) return [];
    return (fighter.specials || [])
      .filter((m) => Array.isArray(m.steps) && m.steps.length > 0 && m.key)
      .map((m) => m.key);
  }

  getP2RunnableCombos() {
    if (!this.p2FighterId) return [];
    const fighter = findFighterByQuery(this.p2FighterId, this.romName);
    if (!fighter) return [];
    return (fighter.combos || [])
      .filter((m) => Array.isArray(m.steps) && m.steps.length >= 2)
      .map((m) => ({ key: m.key || null, name: m.nameEn || m.key || "combo", steps: m.steps }));
  }

  getMirrorStatus() {
    return this.playerMirror.getStatus();
  }

  getInRoundHabits3s() {
    const out = { jumps: 0, sweeps: 0, throws: 0, specials: 0, blocks: 0 };
    const cut = Date.now() - 3000;
    for (const item of this._inRoundObs || []) {
      if (item.ts < cut) continue;
      if (item.kind === "jump") out.jumps++;
      else if (item.kind === "sweep") out.sweeps++;
      else if (item.kind === "throw") out.throws++;
      else if (item.kind === "special") out.specials++;
      else if (item.kind === "block") out.blocks++;
    }
    return out;
  }

  // Zero-latency (0.05ms) local RAM pattern classifier for fighting games — replaces wasteful 2s cloud polling!
  getP1Pattern(vision = null) {
    const h3 = this.getInRoundHabits3s();
    const h10 = this.lastTelemetry?.p1Habits10s || {};
    const projActive = Boolean(
      vision?.p1ActionInfo?.isProjectile ||
      (vision?.p1RecentProjectileMs !== null && vision?.p1RecentProjectileMs !== undefined && vision.p1RecentProjectileMs < 900)
    );
    let tag = "neutral";
    if (h3.jumps >= 2 || (h10.jumps || 0) >= 3) {
      tag = "jump_spam";
    } else if ((h3.specials >= 2 && (vision?.distance !== "close" || projActive)) || (projActive && h3.specials >= 1)) {
      tag = "projectile_spam";
    } else if (h3.sweeps >= 2 || (h10.sweeps || 0) >= 3) {
      tag = "sweep_spam";
    } else if (h3.throws >= 2) {
      tag = "throw_spam";
    } else if (h3.blocks >= 3 || (this.lastTelemetry?.p1Stats?.blockRatio ?? 0) >= 0.45) {
      tag = "turtle_block";
    } else if (vision?.distance === "close" && (this.consecutiveHitsTaken >= 2 || h3.specials >= 2)) {
      tag = "rush_pressure";
    }
    return {
      tag,
      jumps3s: h3.jumps,
      sweeps3s: h3.sweeps,
      specials3s: h3.specials,
      throws3s: h3.throws,
      blocks3s: h3.blocks,
      projActive
    };
  }

  finalizePlayerRoundObservation(meta = {}) {
    return this.playerObserver.finalizeRound({
      ...meta,
      p1Fighter: meta.p1Fighter || this.p1FighterId,
      p2Fighter: meta.p2Fighter || this.p2FighterId
    });
  }

  _executeMotorDecision(decision, vision, now, tagPrefix = "policy") {
    if (!decision) return false;
    if (decision.mood) this.setMood(decision.mood);
    if (decision.finisher) this.finisherEngine.queueFinisher(decision.finisher);
    const delay =
      decision.nextDelayMs ??
      (HUMAN_DEFAULT_DELAY_MIN_MS + Math.random() * (HUMAN_DEFAULT_DELAY_MAX_MS - HUMAN_DEFAULT_DELAY_MIN_MS));
    this.nextThinkAt = now + delay;

    const hasLiveHold = decision.hold !== undefined;
    const hasLiveTap = Boolean(decision.tap?.length);
    if (hasLiveHold) {
      this._syncPolicyHold(decision.hold, { facesLeft: vision.p2FacesLeft });
    }
    if (hasLiveTap) {
      this._triggerOverlayTap(decision.tap, decision.tapMs, { facesLeft: vision.p2FacesLeft });
    }
    if (decision.rawSteps) {
      this.lastMove = decision.tag ? `${tagPrefix}:${decision.tag}` : `${tagPrefix}:raw_steps`;
      this.runSequence(decision.rawSteps);
      return true;
    }
    if (decision.steps) {
      this.lastMove = decision.tag ? `${tagPrefix}:${decision.tag}` : `${tagPrefix}:steps`;
      this._runRelativeSteps(decision.steps, vision.p2FacesLeft, {
        confirmSteps: decision.confirmSteps || null,
        onBlockSteps: decision.onBlockSteps || null,
        confirmWindowMs: decision.confirmWindowMs
      });
      return true;
    }
    if (decision.action) {
      if (decision.action === "wait" || decision.action === "idle") {
        if (!hasLiveHold && this.policyHeld.size > 0) this._syncPolicyHold([]);
        this.lastMove = decision.tag ? `${tagPrefix}:${decision.tag}` : `${tagPrefix}:${decision.action}`;
        return true;
      }
      if (decision.action.startsWith("special:")) {
        this.performSpecial(decision.action.slice("special:".length), vision.p2FacesLeft);
        return true;
      }
      if (decision.action.startsWith("combo:")) {
        this.performFighterCombo(decision.action.slice("combo:".length) || "best", vision.p2FacesLeft);
        return true;
      }
      this.performMacro(decision.action, vision.p2FacesLeft);
      return true;
    }
    if (hasLiveHold || hasLiveTap) {
      this.lastMove = decision.tag ? `${tagPrefix}:${decision.tag}` : (hasLiveHold ? `${tagPrefix}:hold` : `${tagPrefix}:tap`);
      return true;
    }
    return false;
  }

  getPolicyStatus() {
    return this.policyRuntime.getStatus();
  }

  getBodyTelemetry() {
    return {
      heldButtons: Array.from(this.heldP2),
      lastMove: this.lastMove || null,
      macroBusy: Boolean(this.macroBusy),
      finisherInFlight: Boolean(this.finisherEngine.inFlight),
      p2Hitstun: Boolean(this.lastVision?.p2ActionInfo?.isHitstun),
      p2Airborne: Boolean(this.lastVision?.p2Airborne)
    };
  }

  _pickHonestP2SpecialKey() {
    const keys = this.getP2RunnableSpecials();
    if (!keys.length) return null;
    return pick(keys);
  }

  async performSpecial(moveId, facesLeft = true) {
    const spec = this._resolveSpecialSpec(moveId);
    if (!spec || !spec.steps) {
      this.onArenaEvent?.("body_feedback", {
        reason: "move_unavailable",
        requested: String(moveId || ""),
        fighter: this.p2FighterId || this.p2Fighter || null,
        available: this.getP2RunnableSpecials()
      });
      return false;
    }
    this.lastMove = `special:${spec.id}`;
    return this._runRelativeSteps(spec.steps, facesLeft);
  }

  async showAndTeachMove({ id, say = "", repeat = 1, pauseAfterMs = 2400 } = {}) {
    const spec = this._resolveSpecialSpec(id);
    if (!spec) {
      this.onArenaEvent?.("body_feedback", {
        reason: "move_unavailable",
        requested: String(id || ""),
        fighter: this.p2FighterId || this.p2Fighter || null,
        available: this.getP2RunnableSpecials()
      });
      return false;
    }
    const facesLeft = this.lastVision?.p2FacesLeft ?? true;
    const p1Labels = this.getP1KeyLabels?.() || null;
    const gameMode = isTekkenRom(this.romName) ? "tekken" : "mk";
    const moveName = this.lang === "ru" ? spec.ru : spec.en;
    const formattedKeys = formatMoveForPlayer(spec.input, p1Labels, { isP1: true, gameMode });

    const announcement = say
      ? `${say} [${formattedKeys}]`
      : this.lang === "ru"
      ? `🎓 Смотри, ${this.playerName}: ${moveName} — на твоей клаве это [${formattedKeys}]! Показываю...`
      : `🎓 Watch this, ${this.playerName}: ${moveName} — press [${formattedKeys}]! Showing now...`;

    this._say(announcement, true);
    this.teachingPauseUntil = performance.now() + 1400 + Math.max(800, Number(pauseAfterMs) || 2400);

    if (this.lastVision?.distance === "close") {
      await this.performMacro("retreat", facesLeft);
    }
    await new Promise((r) => setTimeout(r, 850));

    const reps = Math.min(2, Math.max(1, Number(repeat) || 1));
    for (let i = 0; i < reps; i++) {
      await this.performSpecial(spec.id, this.lastVision?.p2FacesLeft ?? facesLeft);
      if (i + 1 < reps) await new Promise((r) => setTimeout(r, 420));
    }

    this.teachingPauseUntil = performance.now() + Math.max(800, Number(pauseAfterMs) || 2400);
    this._pushEvent(`show_move(${spec.id})`);
    this.onArenaEvent?.("show_move_done", { id: spec.id, moveName, keys: formattedKeys });
    return true;
  }

  async randomPickFighterP2({ quiet = false } = {}) {
    const steps = [];
    const hops = 3 + Math.floor(Math.random() * 6);
    const dirs = ["LEFT", "RIGHT", "UP", "DOWN"];
    for (let i = 0; i < hops; i++) {
      steps.push({ hold: [pick(dirs)], ms: 120, gap: 90 });
    }
    steps.push({ hold: ["LP"], ms: 140, gap: 60 });
    steps.push({ hold: ["START"], ms: 160 });
    await this.runSequence(steps);
    if (!quiet) {
      const msg =
        this.lang === "ru"
          ? `${this.partnerName} выбрал бойца — погнали на арену, ${this.playerName}!`
          : `${this.partnerName} locked in a fighter — let's brawl, ${this.playerName}!`;
      this._say(msg, true);
    }
  }

  _sayBanter(bucket, force = false) {
    if (this.cortexProvider === "agent") return;
    const langSet = BANTER[this.lang] || BANTER.en;
    const personaSet = langSet[this.persona] || langSet.playful;
    const list = personaSet[bucket] || langSet.playful[bucket] || [];
    if (!list.length) return;
    const text = pick(list).replaceAll("{p1}", this.playerName).replaceAll("{p2}", this.partnerName);
    this._say(text, force);
  }

  _say(text, force = false) {
    const now = performance.now();
    if (!force && now - this.lastQuipAt < 4800) return;
    this.lastQuipAt = now;
    this.onQuip?.(text);
  }

  _pushEvent(ev) {
    this.recentEvents.push(ev);
    if (this.recentEvents.length > 10) this.recentEvents.shift();
  }

  tick(vision, prevTelemetry = null, p1ActiveInSession = true) {
    this.lastVision = vision;
    this.p1ActiveInSession = Boolean(p1ActiveInSession);
    if (prevTelemetry) this.lastTelemetry = prevTelemetry;
    const now = performance.now();

    // Universal Co-op / Freehand Console Mode (v27.0 -> v38.9 Ring 1 Vision Watchdog):
    // Bypass fighting-only inMatch/HP/Finisher/Gambit rails so P2 has full console symmetry
    // in Metal Slug X, PS1 Diablo, TMNT, Streets of Rage, or arbitrary RetroPad games!
    if (!isFightingMode(this.sessionMode)) {
      if (!this.enabled) {
        if (this.heldP2.size > 0 || this.policyHeld.size > 0 || this.macroBusy) this.releaseAll();
        return;
      }
      if (this.isHoldingStill()) {
        if (this.heldP2.size > 0 || this.policyHeld.size > 0 || this.macroBusy) this.releaseAll();
        return;
      }
      // Autonomous Ring 1 Vision Watchdog (3.8s cadence = ~15.8 RPM, safely within Free Tier 24 RPM):
      // Gives RAM-free co-op games live HUD proprioception (P2 PRESS START / CONTINUE? / PAUSE / BOSS)!
      this._maybeRunCoopRing1Watchdog(vision, now);

      if (now < this.manualPadOverrideUntil) return;
      if (this.macroBusy || now < this.nextThinkAt) return;
      if (this.policyRuntime.isActive()) {
        const rawDecision = this.policyRuntime.evaluate(
          { ...vision, sessionMode: this.sessionMode, system: this.system, romName: this.romName },
          this.lastTelemetry,
          {
            p1Id: this.p1FighterId,
            p1Name: this.p1Fighter,
            p2Id: this.p2FighterId,
            p2Name: this.p2Fighter,
            specials: [],
            agreements: this.getAgreementsSnapshot(),
            ring1Vision: this.lastRing1Vision
          }
        );
        const decision = this._filterPolicyDecisionByAgreements(rawDecision, vision);
        if (decision) {
          if (decision.mood) this.setMood(decision.mood);
          this.nextThinkAt = now + (decision.nextDelayMs ?? 80);
          if (decision.hold !== undefined) {
            this._syncPolicyHold(decision.hold);
          }
          if (decision.tap?.length) {
            this._triggerOverlayTap(decision.tap, decision.tapMs);
          }
          if (decision.rawSteps) {
            this.lastMove = decision.tag ? `policy:${decision.tag}` : "policy:raw_steps";
            this.runSequence(decision.rawSteps);
            return;
          }
          if (decision.steps) {
            this.lastMove = decision.tag ? `policy:${decision.tag}` : "policy:steps";
            this._runRelativeSteps(decision.steps, vision.p2FacesLeft ?? true);
            return;
          }
          if (decision.action && decision.action !== "wait" && decision.action !== "idle") {
            const rp = this._actionToRp(decision.action);
            if (rp) this._triggerOverlayTap([decision.action], decision.tapMs || 90);
          }
        }
      }
      return;
    }

    const allowSoloTower =
      this.sessionMode === "tower_solo" &&
      Boolean(vision.ramActive) &&
      vision.matchMode === "TOWER_P2_VS_CPU";
    if (!this.p1ActiveInSession && !allowSoloTower) {
      if (this.wasInMatch) {
        this.wasInMatch = false;
        this.gambitEngine.clear();
        this.releaseAll();
      }
      return;
    }

    if (!vision.inMatch) {
      if (this.wasInMatch && vision.phase === "OUT_OF_MATCH") {
        this.wasInMatch = false;
        this.p2WinsAtRoundStart = 0;
        this.p2BlockedInRound = false;
        this.gambitEngine.clear();
        this.finisherEngine.resetMatch();
        this.releaseAll();
        this.menuCopilot.onMatchExited(this.sessionMode);
      }
      return;
    }

    // Complete Tower P1-vs-CPU Isolation: when RAM proves P2 is CPU (not our partner slot),
    // freeze Cerebellum inputs & gambit tracking so we NEVER arm fake gambits for the arcade CPU!
    if (vision.ramActive && vision.p2Human === false) {
      if (this.heldP2.size > 0 || this.macroBusy || this.activeGambit) {
        this.gambitEngine.clear();
        this.releaseAll();
      }
      this.menuCopilot.onInMatchTick();
      this.wasInMatch = true;
      return;
    }

    if (vision.screenStatic) {
      if (this.heldP2.size > 0 || this.macroBusy) this.releaseAll();
      return;
    }

    this.menuCopilot.onInMatchTick();

    if (!this.wasInMatch || vision.roundReset) {
      const isNewMatch = !this.wasInMatch;
      this.wasInMatch = true;
      this.p2WinsAtRoundStart = vision.ramActive ? Number(vision.p2Wins || 0) : 0;
      this.p2BlockedInRound = false;
      this.finisherEngine.resetMatch();
      this.playerMirror.onRoundReset();
      if (isNewMatch || vision.roundReset) {
        this.playerObserver.startRound({ p1Fighter: this.p1FighterId, p2Fighter: this.p2FighterId });
      }
      if (this.policyRuntime.onRoundReset(isNewMatch)) {
        this.onPolicyChange?.(this.policyRuntime.getStatus());
      }
      this.recentJumps = 0;
      this.consecutiveHitsTaken = 0;
      this.consecutiveHitsLanded = 0;
      this._inRoundObs = [];
      this._prevP1ObsAir = false;
      this._prevP1ObsAction = 0;
      this._pushEvent(vision.roundReset ? "round_reset" : "match_start");
      if (!vision.roundReset) this._sayBanter("matchStart", true);
    } else if (vision.ramActive && vision.p1Hp >= 95 && vision.p2Hp >= 95 && (vision.p2Wins || 0) > this.p2WinsAtRoundStart) {
      // Catch cases where round transition did not flag roundReset but both fighters are fresh at full HP
      this.p2WinsAtRoundStart = Number(vision.p2Wins || 0);
      this.p2BlockedInRound = false;
    }

    if (vision.p1Airborne) this.recentJumps = Math.min(20, this.recentJumps + 1);
    // v38.8 In-Round Habit Tracker (rolling 3s of already-happened P1 actions — zero future input reading!)
    {
      const tsNow = Date.now();
      const actNow = Number(vision.p1Action || vision.p1ActionInfo?.code || 0);
      if (vision.p1Airborne && !this._prevP1ObsAir) this._inRoundObs.push({ ts: tsNow, kind: "jump" });
      if (actNow !== this._prevP1ObsAction) {
        if (vision.p1ActionInfo?.isSweep) this._inRoundObs.push({ ts: tsNow, kind: "sweep" });
        if (vision.p1ActionInfo?.isThrow) this._inRoundObs.push({ ts: tsNow, kind: "throw" });
        if (vision.p1ActionInfo?.isSpecial) this._inRoundObs.push({ ts: tsNow, kind: "special" });
        if (vision.p1ActionInfo?.isBlocking) this._inRoundObs.push({ ts: tsNow, kind: "block" });
      }
      this._prevP1ObsAir = Boolean(vision.p1Airborne);
      this._prevP1ObsAction = actNow;
      const obsCut = tsNow - 3000;
      while (this._inRoundObs.length > 0 && this._inRoundObs[0].ts < obsCut) this._inRoundObs.shift();
    }
    // Player Mirror Real-Time Observation (v38.5): watch how Player 1 actually fights with their character!
    if (this.sessionMode === "fighting_2p" && vision.p1Hp > 0 && vision.p2Hp > 0) {
      this.playerObserver.observe(
        { ...vision, p1Fighter: this.p1FighterId, p2Fighter: this.p2FighterId },
        this.lastTelemetry,
        this.getRamSnapshot?.() || null
      );
    }
    if (this.policyRuntime.isActive()) {
      this.policyRuntime.observeFrame(vision);
    }
    if (vision.p2DeltaHp <= -4) {
      this.consecutiveHitsTaken++;
      this.consecutiveHitsLanded = 0;
      this._pushEvent(`p2_hit(${vision.p2DeltaHp})`);
      if (vision.p2Hp <= 25 && vision.p1Hp <= 35) this.setMood("respect");
      else if (this.consecutiveHitsTaken >= 3) this.setMood("tilt");
      if (vision.p2Hp <= 25) this._sayBanter("partnerLow");
      else if (Math.random() < 0.45) this._sayBanter("partnerHit");
    }
    if (vision.p1DeltaHp <= -4) {
      this.consecutiveHitsLanded++;
      this.consecutiveHitsTaken = 0;
      this._pushEvent(`p1_hit(${vision.p1DeltaHp})`);
      if (this.consecutiveHitsLanded >= 3) this.setMood("hype");
      else if (vision.p1Hp <= 25 && vision.p2Hp <= 30) this.setMood("respect");
      if (vision.p1Hp <= 25) this._sayBanter("playerLow");
      else if (Math.random() < 0.35) this._sayBanter("playerHit");
    }

    if (now >= this.nextCortexAt) {
      this.nextCortexAt = now + (this.cortexProvider === "gemini_decision" ? 1800 : 5500);
      this._runCortex(vision);
    }

    // Event-Driven Ring 1 in MKT (v38.9 Neon fix):
    // Never waste 30 RPM polling cloud every 2s when 20ms RAM + local getP1Pattern() already cover reflexes!
    // Fire strategically on muscleNumb rising edge (>=3.5s cd), pressure spike (>=5s cd), or low 9s cadence (~6.6 RPM max),
    // and NEVER during KO / FINISH HIM / ROUND_VICTORY!
    const roundLiveForRing1 =
      vision.p1Hp > 0 &&
      vision.p2Hp > 0 &&
      vision.ramScreen !== "ROUND_OVER" &&
      vision.ramScreen !== "ROUND_VICTORY";
    if (
      this.ring1TacticsEnabled &&
      this.cortexProvider === "agent" &&
      !this.isHoldingStill() &&
      roundLiveForRing1
    ) {
      const propSnap = this.policyRuntime.isActive() ? this.policyRuntime.getStatus()?.proprioception : null;
      const numbNow = Boolean(propSnap?.muscleNumb);
      const numbRising = numbNow && !this._lastPolicyNumbForRing1;
      this._lastPolicyNumbForRing1 = numbNow;

      let triggerReason = null;
      if (numbRising && now - this._lastRing1EventAt >= 3500) {
        triggerReason = "policy_numb";
      } else if ((this.consecutiveHitsTaken >= 3 || vision.p2Hp <= 32) && now - this._lastRing1EventAt >= 5000) {
        triggerReason = "pressure_spike";
      } else if (now >= this.nextRing1At) {
        triggerReason = "strategic_cadence";
      }

      if (triggerReason) {
        this._lastRing1EventAt = now;
        this.nextRing1At = now + 9000;
        this._runRing1Assist(vision, triggerReason);
      }
    } else {
      this._lastPolicyNumbForRing1 = false;
    }

    if (!this.enabled) return;

    // Voluntary "Put Controller Down" (v38.0): checked BEFORE macroBusy & FinisherEngine so
    // putting the gamepad down cancels in-flight combos/finishers immediately within 1 frame!
    const wasHoldActive = Boolean(this.agreements.holdStill.active);
    const holdingNow = this.isHoldingStill();
    if (holdingNow) {
      if (this.macroBusy || this.policyHeld.size > 0) this.releaseAll();
      if (this.finisherEngine.inFlight) this.finisherEngine.abort();
      if (this.holdStillGuard && !this.agreements.noBlock) this._press("BLK");
      else this._release("BLK");
      return;
    } else if (wasHoldActive || this.holdStillGuard) {
      this.holdStillGuard = false;
      this.agreements.holdStill.active = false;
      this._refreshAgreementFlags();
      this._release("BLK");
      this.onAgreementsChange?.(this.getAgreementsSnapshot());
    }

    // Clean FINISH HIM! / ROUND_VICTORY takeover (v26 -> v38.2):
    // Freeze policy evaluation the instant HP reaches 0 OR ROUND_OVER / ROUND_VICTORY begins (including timeout wins!)
    const isRoundKoOrFinish =
      vision.p1Hp <= 0 ||
      vision.p2Hp <= 0 ||
      vision.ramScreen === "ROUND_OVER" ||
      vision.ramScreen === "ROUND_VICTORY";
    if (isRoundKoOrFinish) {
      if (this.finisherEngine.inFlight) return;
      if (this.macroBusy) {
        this.releaseAll();
      }
      if (vision.p1Hp === 0 && vision.p2Hp > 0) {
        this.finisherEngine.maybeAttemptOnFinishHim(vision, {
          fighterId: this.p2FighterId || this.p2Fighter,
          romName: this.romName,
          flowMode: this.flowMode,
          enabled: this.enabled,
          p2WinsAtRoundStart: this.p2WinsAtRoundStart,
          p2BlockedInRound: this.p2BlockedInRound,
          agreements: this.getAgreementsSnapshot()
        });
      }
      return;
    }

    // Crisp human reaction: passive movement steps (advance/retreat/run_in) can be immediately cancelled
    // when an incoming projectile, special, sweep, or jump appears — just like a real player dropping
    // the walk arrow to hit Block! Active attacks/combos remain non-interruptible.
    const incomingThreat = Boolean(
      vision.p1Airborne ||
      vision.p1ActionInfo?.isProjectile ||
      vision.p1ActionInfo?.isSpecial ||
      vision.p1ActionInfo?.isSweep
    );
    if (this.macroBusy) {
      if (this.macroInterruptible && incomingThreat) {
        this.releaseAll();
        this.nextThinkAt = Math.min(this.nextThinkAt, now);
      } else if (this.macroInterruptibleGuard && now >= this.nextThinkAt && this.policyRuntime.isActive()) {
        this.releaseAll();
      } else {
        return;
      }
    }
    if (now < this.nextThinkAt) return;
    if (now < this.teachingPauseUntil) return;

    const p2Specials = this.getP2RunnableSpecials();
    const p2Combos = this.getP2RunnableCombos();
    const liveAgreements = this.getAgreementsSnapshot();
    const mirrorFighterMeta = {
      p1Id: this.p1FighterId,
      p1Name: this.p1Fighter,
      p2Id: this.p2FighterId,
      p2Name: this.p2Fighter,
      specials: p2Specials,
      combos: p2Combos,
      agreements: liveAgreements
    };

    // v38.5 Player Mirror Full-Imitation Mode ("Fight like me with this character!"):
    // When explicitly set to `imitate`, live observational playback drives P2 directly under Human Neurobiology Floor.
    if (
      isFightingMode(this.sessionMode) &&
      this.playerMirror.mode === "imitate" &&
      this.playerMirror.hasUsableProfile(this.p2FighterId)
    ) {
      const rawMirror = this.playerMirror.decide(vision, this.lastTelemetry, mirrorFighterMeta);
      const mirrorDecision = this._filterPolicyDecisionByAgreements(rawMirror, vision);
      if (this._executeMotorDecision(mirrorDecision, vision, now, "mirror")) {
        return;
      }
    }

    // Freehand Programmable Cerebellum (v26): if Prefrontal hot-loaded a custom JS motor engram/policy,
    // let Prefrontal's decide(v, tel, fighter, mem, helpers) drive actions, custom combos, stances & pacing
    // under the human neurobiology floor (>=120ms decision cadence + ~120ms perceptual lag)!
    if (this.policyRuntime.isActive()) {
      const rawDecision = this.policyRuntime.evaluate(
        vision,
        this.lastTelemetry,
        {
          ...mirrorFighterMeta,
          p1Habits3s: this.getInRoundHabits3s(),
          p1Pattern: this.getP1Pattern(vision),
          ring1Signal: this.lastRing1Signal,
          mirrorProfile: this.playerMirror.profile,
          opponentMirror: this.playerMirror.opponentProfile,
          mirrorMode: this.playerMirror.mode,
          mirrorActionFn: (vSafe, opts) =>
            this.playerMirror.decide(vSafe, this.lastTelemetry, mirrorFighterMeta, Date.now(), opts)
        }
      );
      const decision = this._filterPolicyDecisionByAgreements(rawDecision, vision);
      if (this._executeMotorDecision(decision, vision, now, "policy")) {
        return;
      } else {
        const fb = this.policyRuntime.fallbackMode || "reflex";
        if (fb === "crouch_guard") {
          if (this.agreements.noBlock) {
            if (this.policyHeld.size > 0) this._syncPolicyHold([]);
          } else {
            this._syncPolicyHold(["DOWN", "BLK"], { facesLeft: vision.p2FacesLeft });
          }
          this.lastMove = "policy:fallback_crouch_guard";
          this.nextThinkAt = now + HUMAN_DEFAULT_DELAY_MIN_MS;
          return;
        }
        if (fb === "none") {
          if (this.policyHeld.size > 0) this._syncPolicyHold([]);
          this.nextThinkAt = now + HUMAN_DEFAULT_DELAY_MIN_MS;
          return;
        }
        // v38.4 Anti-Suicide Spinal Guard (`@fallback reflex` while a fighting policy is active):
        // NEVER fall through to GambitEngine (`punish_no_block` -145 net!) or blind 500ms `sweep_rush` macros
        // when an active policy yields `null` for a single cooldown tick! Hold smart guard or take a crisp 110ms
        // micro-check so the policy regains control immediately on the next tick.
        if (isFightingMode(this.sessionMode)) {
          this.gambitEngine.clear();
          const p1Facing = vision.p1FacingMe !== false;
          const act = vision.p1ActionInfo || {};
          const dxNum = Number.isFinite(vision.dx) ? Math.abs(vision.dx) : 999;
          const projLive =
            vision.p1RecentProjectileMs !== null &&
            vision.p1RecentProjectileMs !== undefined &&
            vision.p1RecentProjectileMs < 580 &&
            p1Facing;
          if (!this.agreements.noAttack && !this.agreements.letP1Finish && vision.p1BackTurned && !vision.p1Airborne && dxNum <= 76) {
            this.lastMove = "policy:spinal_backstab";
            this.nextThinkAt = now + HUMAN_MIN_DECISION_MS;
            this.performMacro("uppercut", vision.p2FacesLeft);
            return;
          }
          if (!this.agreements.noBlock) {
            if (vision.p1Airborne && p1Facing && dxNum <= 138) {
              if (!this.agreements.noAttack && !this.agreements.letP1Finish && dxNum <= 86) {
                this.lastMove = "policy:spinal_anti_air";
                this.nextThinkAt = now + HUMAN_MIN_DECISION_MS;
                this.performMacro("uppercut", vision.p2FacesLeft);
                return;
              }
              if (!this.agreements.noAttack && !this.agreements.letP1Finish && dxNum > 86 && dxNum <= 145) {
                this.lastMove = "policy:spinal_air_intercept";
                this.nextThinkAt = now + HUMAN_MIN_DECISION_MS;
                this.performMacro("jump_in_kick", vision.p2FacesLeft);
                return;
              }
              this._syncPolicyHold(["BLK"], { facesLeft: vision.p2FacesLeft });
              this.lastMove = "policy:spinal_jump_guard";
              this.nextThinkAt = now + HUMAN_MIN_DECISION_MS;
              return;
            }
            if (p1Facing && (act.isSpecial || act.isProjectile || projLive)) {
              const low = Boolean(act.isCrouching || act.isSweep || act.isLowAttack || vision.p1Crouching || act.isSpecial || act.isProjectile || projLive);
              this._syncPolicyHold(low ? ["DOWN", "BLK"] : ["BLK"], { facesLeft: vision.p2FacesLeft });
              this.lastMove = "policy:spinal_guard";
              this.nextThinkAt = now + HUMAN_MIN_DECISION_MS;
              return;
            }
          }
          if (!this.agreements.noAttack && !this.agreements.letP1Finish && (act.isHitstun || vision.p1SitDuck) && dxNum > 76 && dxNum <= 185) {
            this._syncPolicyHold(["FWD", "RUN"], { facesLeft: vision.p2FacesLeft });
            this.lastMove = "policy:spinal_okizeme_rush";
            this.nextThinkAt = now + HUMAN_MIN_DECISION_MS;
            return;
          }
          if (!this.agreements.noAttack && !this.agreements.letP1Finish && vision.distance === "close" && !vision.p1Airborne) {
            if (act.isBlocking) {
              this.lastMove = "policy:spinal_throw";
              this.nextThinkAt = now + HUMAN_DEFAULT_DELAY_MIN_MS;
              this.performMacro("throw", vision.p2FacesLeft);
              return;
            }
            if (act.isHitstun || vision.p1SitDuck) {
              this.lastMove = "policy:spinal_punish";
              this.nextThinkAt = now + HUMAN_DEFAULT_DELAY_MIN_MS;
              this.performMacro("uppercut", vision.p2FacesLeft);
              return;
            }
          }
          if (this.policyHeld.size > 0) this._syncPolicyHold([]);
          this.lastMove = "policy:spinal_ready";
          this.nextThinkAt = now + HUMAN_MIN_DECISION_MS;
          return;
        }
      }
    }

    // v38.5 Player Mirror Blend Fallback: when no manual fighter engram is loaded yet,
    // automatically channel the player's learned style for this fighter (instead of generic GambitEngine!).
    if (
      isFightingMode(this.sessionMode) &&
      this.playerMirror.mode === "blend" &&
      this.playerMirror.hasUsableProfile(this.p2FighterId)
    ) {
      const rawMirror = this.playerMirror.decide(vision, this.lastTelemetry, mirrorFighterMeta);
      const mirrorDecision = this._filterPolicyDecisionByAgreements(rawMirror, vision);
      if (this._executeMotorDecision(mirrorDecision, vision, now, "mirror")) {
        return;
      }
    }

    const baseProf = DIFFICULTY_PROFILES[this.difficulty] || DIFFICULTY_PROFILES.kitten;
    let prof = baseProf;
    let flowSpeedMul = 1.0;

    // Sovereign agency: NO hidden rubber-banding or automatic mercy leashes!
    // In live agent mode, Prefrontal owns difficulty/flow explicitly (predator/balanced/mentor/fixed).
    // "sport" only sharpens focus when P1 is on a streak, NEVER secretly nerfs block or slows reflexes when P2 leads!
    if (this.flowMode === "predator") {
      prof = DIFFICULTY_PROFILES.fierce;
      flowSpeedMul = 0.84;
    } else if (this.flowMode === "mentor") {
      prof = {
        ...baseProf,
        blockChance: Math.min(0.45, baseProf.blockChance),
        comboChance: baseProf.comboChance * 0.60,
        idleChance: Math.max(0.20, baseProf.idleChance)
      };
      flowSpeedMul = 1.35;
    } else if (this.flowMode === "sport" && this.p1WinStreak >= 2) {
      prof = {
        ...baseProf,
        blockChance: Math.min(0.62, baseProf.blockChance + 0.16),
        antiAirChance: Math.min(0.65, baseProf.antiAirChance + 0.16),
        comboChance: Math.min(0.62, baseProf.comboChance + 0.2),
        autoGambitChance: Math.min(0.55, baseProf.autoGambitChance + 0.18),
        idleChance: Math.max(0.02, baseProf.idleChance * 0.4)
      };
      flowSpeedMul = 0.82;
    }

    const moodSpeedup = this.mood === "tilt" || this.mood === "hype" ? 0.88 : 1.0;
    const rawDelay = (prof.minDelayMs + Math.random() * (prof.maxDelayMs - prof.minDelayMs)) * moodSpeedup * flowSpeedMul;
    const delay = Math.max(HUMAN_MIN_DECISION_MS, rawDelay);
    this.nextThinkAt = now + delay;

    if (!this.agreements.noAttack && !this.agreements.letP1Finish) {
      const rawGambitMacro = this.gambitEngine.checkTrigger(vision, this.lastTelemetry);
      const gambitMacro = this._filterMoveByAgreements(rawGambitMacro, vision);
      if (gambitMacro && gambitMacro !== "wait" && gambitMacro !== "idle") {
        this.performMacro(gambitMacro, vision.p2FacesLeft);
        return;
      }
      this.gambitEngine.maybeAutoArm(vision, this.lastTelemetry, prof, this.selectedTactic, this.mood);
    }

    if (Math.random() < prof.idleChance) return;

    const move = this._filterMoveByAgreements(this._chooseReflexMove(vision, prof, this.lastTelemetry), vision);
    if (!move || move === "wait" || move === "idle") return;
    if (move.startsWith("special:")) {
      this.performSpecial(move.slice("special:".length), vision.p2FacesLeft);
    } else {
      this.performMacro(move, vision.p2FacesLeft);
    }
  }

  _chooseReflexMove(v, prof, tel) {
    const isTowerSolo = this.sessionMode === "tower_solo";
    const tactic = this.selectedTactic === "adaptive" ? this.activeTactic : this.selectedTactic;
    const isPredator = isTowerSolo || this.flowMode === "predator" || this.difficulty === "fierce";
    const sweeps10s = tel?.p1Habits10s?.sweeps || 0;
    const blockRatio = tel?.p1Stats?.blockRatio ?? 0.25;
    const p1LowBlockHabit = ((tel?.p1Stats?.punches || 0) + (tel?.p1Stats?.kicks || 0)) >= 8 && blockRatio < 0.14;

    const rt = this.reflexTuning;
    const effAntiAir = Math.min(0.94, prof.antiAirChance * (rt.antiAirAggression || 1.0));
    const effBlock = Math.min(0.86, prof.blockChance * (rt.blockRespectFactor || 1.0));
    const effSpecial = Math.min(0.90, prof.specialChance * (rt.specialFrequency || 1.0));
    const act = v.p1ActionInfo || null;

    // 0. Disciplined Arcade Tower Fallback (v29.0):
    // 1996 MK Trilogy arcade CPU reads buttons on frame 1 — NEVER throw blind far jumps, taunts,
    // or polite unblocked walk-ins on policy fallback ticks in `tower_solo`!
    if (isTowerSolo) {
      if (v.p2Airborne || v.p2ActionInfo?.isHitstun) return "crouch_block";
      if (act?.isHitstun && v.distance !== "far") {
        return v.distance === "close" ? "uppercut" : "sweep_rush";
      }
      if (v.p1Airborne && v.distance !== "far") {
        return Math.random() < 0.85 ? "uppercut" : "block";
      }
      if (act?.isSweep && v.distance !== "far") {
        return Math.random() < 0.78 ? "crouch_punish" : "crouch_block";
      }
      if (act?.isProjectile) {
        if (v.distance === "far" && Math.random() < 0.40) {
          const honestKey = this._pickHonestP2SpecialKey();
          if (honestKey) return `special:${honestKey}`;
        }
        return "crouch_block";
      }
      if ((act?.isSpecial || act?.isUppercut) && v.distance !== "far") {
        return v.distance === "close" ? "crouch_punish" : "crouch_block";
      }
      const r = Math.random();
      if (v.distance === "close") {
        if (r < 0.32) return "crouch_punish";
        if (r < 0.56) return "sweep";
        if (r < 0.76) return "uppercut";
        if (r < 0.90) return "crouch_block";
        return "pressure_chain";
      }
      if (v.distance === "mid") {
        if (r < 0.45) {
          const honestKey = this._pickHonestP2SpecialKey();
          if (honestKey) return `special:${honestKey}`;
        }
        if (r < 0.75) return "crouch_block";
        return "sweep_rush";
      }
      if (r < 0.62) {
        const honestKey = this._pickHonestP2SpecialKey();
        if (honestKey) return `special:${honestKey}`;
      }
      return r < 0.85 ? "crouch_block" : "sweep_rush";
    }

    // 1. Live RAM hit-confirm / stun capitalization: when P1 is stunned or reeling, press the advantage!
    if (act?.isHitstun && v.distance !== "far" && Math.random() < Math.min(0.94, prof.comboChance + 0.16)) {
      if (v.distance === "close") return Math.random() < 0.62 ? "pressure_chain" : "uppercut";
      return Math.random() < 0.65 ? "run_in_combo" : "sweep_rush";
    }

    // 2. Anti-air intercept against jumping P1
    if (v.p1Airborne && v.distance !== "far") {
      if (Math.random() < (tactic === "anti_air" ? Math.min(0.95, effAntiAir + 0.18) : effAntiAir)) {
        return Math.random() < 0.76 ? "uppercut" : "roundhouse";
      }
      if (Math.random() < effBlock) return "block";
    }

    // 3. Live RAM incoming threat reads (sweep / projectile / heavy special like Wrath Hammer)
    if (act?.isSweep && v.distance !== "far" && Math.random() < effBlock) {
      return Math.random() < (rt.crouchPunishBias ?? 0.68) ? "crouch_punish" : "jumpkick_sweep";
    }
    if (act?.isProjectile && v.distance !== "close" && Math.random() < effBlock * 0.92) {
      if (v.distance === "mid" && Math.random() < 0.58) return "jump_kick";
      if (Math.random() < 0.55) {
        const honestKey = this._pickHonestP2SpecialKey();
        if (honestKey) return `special:${honestKey}`;
      }
      return "block";
    }
    if ((act?.isSpecial || act?.isUppercut) && v.distance !== "far" && Math.random() < effBlock) {
      return v.distance === "close" ? "block_counter" : "block";
    }

    // 4. Corner escape urgency
    const p2Cornered = v.p2X > 0.82 || v.p2X < 0.18;
    if (p2Cornered && v.distance === "close" && Math.random() < (rt.cornerEscapeUrgency || 0.35)) {
      return Math.random() < 0.65 ? "corner_escape" : "uppercut";
    }

    // 5. Close range exchange
    if (v.distance === "close") {
      if (tactic === "defensive" && Math.random() < 0.52) {
        return sweeps10s >= 2 ? "crouch_punish" : "block_counter";
      }
      if (sweeps10s >= 2 && Math.random() < effBlock) {
        return Math.random() < (rt.crouchPunishBias ?? 0.68) ? "crouch_punish" : "jumpkick_sweep";
      }
      if (v.p1Motion > 0.35 && Math.random() < effBlock) {
        if (isPredator && Math.random() < 0.62) return "block_counter";
        return Math.random() < 0.55 ? "crouch_block" : "block";
      }
      const r = Math.random();
      if (!isPredator && tactic === "playful" && r < 0.14) return "retreat";
      if ((p1LowBlockHabit || tactic === "aggro" || isPredator) && r < Math.min(0.92, prof.comboChance * (rt.rushNoBlockBias || 1.0))) {
        if (r < 0.34) return "pressure_chain";
        if (r < 0.62) return "combo";
        if (r < 0.82) return "uppercut";
        const honestKey = this._pickHonestP2SpecialKey();
        return honestKey ? `special:${honestKey}` : "sweep";
      }
      if (r < 0.24) return "sweep";
      if (r < 0.44) return "uppercut";
      if (r < 0.64) return "combo";
      if (r < 0.78) return "poke_lp";
      if (r < 0.90) return "throw";
      return "roundhouse";
    }

    // 6. Mid range footsies & pressure entry
    if (v.distance === "mid") {
      const r = Math.random();
      if (tactic === "zoner") {
        if (r < 0.48) {
          const honestKey = this._pickHonestP2SpecialKey();
          return honestKey ? `special:${honestKey}` : Math.random() < 0.55 ? "projectile_bf" : "fake_fireball_block";
        }
        if (!isPredator && r < 0.68) return "retreat";
        return "sweep_rush";
      }
      if (tactic === "aggro" || p1LowBlockHabit || isPredator) {
        if (r < 0.30) return "pressure_chain";
        if (r < 0.52) return "run_in_combo";
        if (r < 0.70) {
          const honestKey = this._pickHonestP2SpecialKey();
          if (honestKey) return `special:${honestKey}`;
          return sweeps10s >= 1 ? "jumpkick_sweep" : "jump_kick";
        }
        if (r < 0.88) return sweeps10s >= 1 ? "jumpkick_sweep" : "sweep_rush";
        return "run_in";
      }
      if (tactic === "defensive") {
        if (r < 0.42) return sweeps10s >= 1 ? "crouch_punish" : "block_counter";
        if (r < 0.68) return "retreat";
        return "sweep";
      }
      if (r < effSpecial * 0.78) {
        const honestKey = this._pickHonestP2SpecialKey();
        if (honestKey) return `special:${honestKey}`;
        return pick(["projectile_bf", "projectile_df", "teleport"]);
      }
      if (r < 0.48) return "sweep_rush";
      if (r < 0.72) return "jumpkick_sweep";
      if (r < 0.90) return "run_in_combo";
      return !isPredator && this.difficulty === "kitten" ? "taunt" : "advance";
    }

    // 7. Far range closing & fighter specials
    const r = Math.random();
    if (tactic === "zoner") {
      const honestKey = this._pickHonestP2SpecialKey();
      if (honestKey && Math.random() < 0.75) return `special:${honestKey}`;
      return pick(["projectile_bf", "projectile_df", "fake_fireball_block"]);
    }
    if (r < effSpecial * 0.72) {
      const honestKey = this._pickHonestP2SpecialKey();
      if (honestKey) return `special:${honestKey}`;
      return pick(["projectile_bf", "projectile_df", "teleport"]);
    }
    if (r < 0.78) return isPredator || tactic === "aggro" ? "run_in" : "advance";
    return "jump_kick";
  }

  async _runCortex(vision) {
    const jumpRate = this.recentJumps;
    this.recentJumps = Math.floor(this.recentJumps * 0.4);
    const tel = this.lastTelemetry;

    let nextTactic = this.activeTactic;
    if (this.selectedTactic === "adaptive") {
      const p1Sweeps = tel?.p1Habits10s?.sweeps || 0;
      const p1BlockRatio = tel?.p1Stats?.blockRatio ?? 0.25;
      if (jumpRate >= 4 || (tel?.p1Habits10s?.jumps || 0) >= 3) {
        nextTactic = "anti_air";
        this._sayBanter("jumpSpam");
      } else if (vision.p2Hp < 34 || p1BlockRatio < 0.14) {
        nextTactic = "aggro";
      } else if (p1Sweeps >= 3) {
        nextTactic = "defensive";
      } else if (vision.distance === "far") {
        nextTactic = Math.random() < 0.45 ? "zoner" : "aggro";
      } else {
        nextTactic = this.flowMode === "predator" || this.difficulty === "fierce"
          ? pick(["aggro", "aggro", "zoner", "anti_air"])
          : pick(["aggro", "playful", "zoner", "defensive"]);
      }
    } else {
      nextTactic = this.selectedTactic;
    }

    if (this.cortexProvider === "agent") {
      this.onCortexMode?.("LIVE AGENT");
      if (nextTactic !== this.activeTactic) {
        this.activeTactic = nextTactic;
        this.onTacticChange?.(nextTactic);
      }
      return;
    }

    if (this.cortexProvider !== "local") {
      try {
        const personaDesc = this.customPrompt
          ? `${PERSONA_PROMPTS[this.persona] || ""}; ${this.customPrompt}`
          : PERSONA_PROMPTS[this.persona] || PERSONA_PROMPTS.playful;

        const resp = await fetch("/api/partner/cortex", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            provider: this.cortexProvider,
            apiKey: this.apiKey || undefined,
            customEndpoint: this.customEndpoint || undefined,
            customModel: this.customModel || undefined,
            model: this.cortexProvider === "gemini" ? this.customModel || undefined : undefined,
            lang: this.lang,
            system: this.system,
            partnerName: this.partnerName,
            playerName: this.playerName,
            persona: personaDesc,
            fighter: this.p1Fighter,
            p1Hp: vision.p1Hp,
            p2Hp: vision.p2Hp,
            distance: vision.distance,
            jumpRate,
            difficulty: this.difficulty,
            mood: this.mood,
            p1Stats: tel?.p1Stats || null,
            p1Habits10s: tel?.p1Habits10s || null,
            event: this.recentEvents.at(-1) || "tick"
          })
        });
        if (resp.ok) {
          const data = await resp.json();
          if (data.mode === "cloud") {
            this.onCortexMode?.(data.label || "CLOUD CORTEX");
            if (this.selectedTactic === "adaptive" && TACTIC_LABELS.en[data.tactic]) {
              nextTactic = data.tactic;
            }
            if (data.gambit && GAMBIT_CATALOG[data.gambit]) {
              this.armGambit(data.gambit, { source: "cortex" });
            }
            if (data.taunt) this._say(data.taunt);
          } else {
            this.onCortexMode?.("LOCAL CORTEX");
          }
        }
      } catch {
        this.onCortexMode?.("LOCAL CORTEX");
      }
    } else {
      this.onCortexMode?.("LOCAL CORTEX");
    }

    if (nextTactic !== this.activeTactic) {
      this.activeTactic = nextTactic;
      this.onTacticChange?.(nextTactic);
    }
  }

  async _runRing1Assist(vision, triggerReason = "strategic_cadence") {
    if (!vision || !vision.inMatch) return;
    const tel = this.lastTelemetry;
    const polStatus = this.policyRuntime.isActive() ? this.policyRuntime.getStatus() : null;
    const p1Pattern = this.getP1Pattern(vision);
    try {
      const resp = await fetch("/api/decision/tactics", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          auto: true,
          dropIfBusy: true,
          system: this.system,
          fighter: this.p1Fighter,
          p2Fighter: this.p2Fighter,
          p1Hp: vision.p1Hp,
          p2Hp: vision.p2Hp,
          distance: vision.distance,
          dx: vision.dx ?? null,
          cornered: tel?.cornered || "center",
          p1Airborne: Boolean(vision.p1Airborne),
          p1BlockingNow: Boolean(tel?.p1BlockingNow),
          p1RunningNow: Boolean(tel?.p1RunningNow),
          jumpRate: this.recentJumps,
          p1Stats: tel?.p1Stats || null,
          p1Habits10s: tel?.p1Habits10s || null,
          p1Habits3s: this.getInRoundHabits3s(),
          p1Pattern: p1Pattern.tag,
          activeStance: polStatus?.stance || null,
          policyNumb: Boolean(polStatus?.proprioception?.muscleNumb),
          event: `${triggerReason}:${this.recentEvents.at(-1) || "ring1_tick"}`
        })
      });
      if (!resp.ok) return;
      const data = await resp.json();
      if (!data || !data.ok) return;
      this.lastRing1Signal = {
        at: Date.now(),
        triggerReason,
        latencyMs: data.latencyMs,
        tactic: data.tactic,
        tacticConfidence: data.tacticConfidence,
        gambit: data.gambit,
        gambitConfidence: data.gambitConfidence,
        defendNow: Boolean(data.defendNow),
        defendProb: data.defendProb,
        dangerLevel: data.dangerLevel
      };
      if (this.selectedTactic === "adaptive" && data.tacticConfidence >= 0.65 && TACTIC_LABELS.en[data.tactic]) {
        if (data.tactic !== this.activeTactic) {
          this.activeTactic = data.tactic;
          this.onTacticChange?.(data.tactic);
        }
      }
      if (!this.policyRuntime.isActive() && data.gambit && data.gambitConfidence >= 0.6 && GAMBIT_CATALOG[data.gambit]) {
        this.armGambit(data.gambit, { source: "ring1" });
      }
    } catch {
      // Non-blocking RTOS Ring 1: silently keep Ring 0 running on any transient error
    }
  }

  _handleCoopRing1VisionResult(data, now = performance.now()) {
    if (this.paused || !data || !data.ok || !data.summary) return null;
    const s = data.summary;
    const p2StartProb = Number(s.p2_press_start_visible?.prob ?? 0);
    const p2ContProb = Number(s.p2_continue_visible?.prob ?? 0);
    const pausedProb = Number(s.is_paused_overlay?.prob ?? 0);
    const bossProb = Number(s.boss_active?.prob ?? 0);
    const parsed = {
      at: Date.now(),
      latencyMs: data.latencyMs ?? null,
      screenMode: s.screen_mode?.choice || null,
      screenModeConfidence: s.screen_mode?.confidence ?? 0,
      inCombat: Boolean(s.in_combat?.value),
      enemyNearby: Boolean(s.enemy_nearby?.value),
      playerDanger: Number(s.player_danger?.score ?? 0),
      suggestedPace: s.suggested_pace?.choice || null,
      p2PressStartVisible: p2StartProb >= 0.72,
      p2ContinueVisible: p2ContProb >= 0.72,
      isPausedOverlay: pausedProb >= 0.78,
      bossActive: bossProb >= 0.72,
      probs: {
        p2PressStart: p2StartProb,
        p2Continue: p2ContProb,
        isPausedOverlay: pausedProb,
        bossActive: bossProb
      }
    };
    this.lastRing1Vision = parsed;

    // Autonomous Co-op Watchdog Reflex 1: Respawn / Continue P2 automatically (zero 32s ghost-play!)
    // Includes a stuck-frame circuit breaker: if 2 consecutive START attempts within 35s fail to clear
    // CONTINUE? / PRESS START (e.g., frozen emulator frame), halt START spam and emit `ring1_watchdog_stuck_frame`.
    const needsP2Start = parsed.p2PressStartVisible || parsed.p2ContinueVisible;
    if (!needsP2Start) {
      this._consecutiveWatchdogRespawns = 0;
      this._watchdogStuckEmitted = false;
    } else if (
      !parsed.isPausedOverlay &&
      this.enabled &&
      !this.isHoldingStill() &&
      now - this._lastWatchdogStartAt >= 6500
    ) {
      if (this._lastWatchdogStartAt > 0 && now - this._lastWatchdogStartAt > 35000) {
        this._consecutiveWatchdogRespawns = 0;
        this._watchdogStuckEmitted = false;
      }
      if (this._consecutiveWatchdogRespawns >= 2) {
        if (!this._watchdogStuckEmitted) {
          this._watchdogStuckEmitted = true;
          this._pushEvent("ring1_watchdog_stuck_frame");
          this.onArenaEvent?.("ring1_watchdog_stuck_frame", {
            romName: this.romName || null,
            attempts: this._consecutiveWatchdogRespawns,
            p2PressStartProb: p2StartProb,
            p2ContinueProb: p2ContProb,
            latencyMs: parsed.latencyMs
          });
        }
        return parsed;
      }
      this._consecutiveWatchdogRespawns++;
      this._lastWatchdogStartAt = now;
      this.releaseAll();
      this.pressStartP2();
      this._pushEvent("ring1_watchdog_respawn");
      this.onArenaEvent?.("ring1_watchdog_respawn", {
        romName: this.romName || null,
        attempt: this._consecutiveWatchdogRespawns,
        p2PressStartProb: p2StartProb,
        p2ContinueProb: p2ContProb,
        latencyMs: parsed.latencyMs
      });
      return parsed;
    }

    // Autonomous Co-op Watchdog Reflex 2: Reafference auto-unpause if our recent START accidentally paused the game!
    if (
      parsed.isPausedOverlay &&
      this._lastWatchdogStartAt > 0 &&
      now - this._lastWatchdogStartAt <= 9000 &&
      now - this._lastWatchdogUnpauseAt >= 8000 &&
      this.enabled &&
      !this.isHoldingStill()
    ) {
      this._lastWatchdogUnpauseAt = now;
      this.releaseAll();
      this.pressStartP2();
      this._pushEvent("ring1_watchdog_unpause");
      this.onArenaEvent?.("ring1_watchdog_unpause", {
        romName: this.romName || null,
        pausedProb,
        latencyMs: parsed.latencyMs
      });
    }
    return parsed;
  }

  async _maybeRunCoopRing1Watchdog(vision, now = performance.now()) {
    if (this.paused || vision?.paused) return;
    if (!this.ring1TacticsEnabled || !this.captureFrame) return;
    if (this._ring1WatchdogInFlight || now < this.nextRing1VisionAt) return;
    this.nextRing1VisionAt = now + 3800; // ~15.8 RPM max — safely inside Free Tier 24 RPM cap!

    const dataUrl = this.captureFrame();
    if (!dataUrl) return;
    this._ring1WatchdogInFlight = true;
    try {
      const resp = await fetch("/api/decision/vision", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          auto: true,
          preset: "universal_game",
          resolution: "low",
          imageBase64: dataUrl,
          contextText: `Co-op Watchdog (${this.romName || this.system}): detect P2 PRESS START, P2 CONTINUE?, PAUSE overlay, and Boss.`
        })
      });
      if (!resp.ok) return;
      const data = await resp.json();
      this._handleCoopRing1VisionResult(data, performance.now());
    } catch {
      // Non-blocking RTOS Watchdog: silently keep Ring 0 Wingman running on transient errors
    } finally {
      this._ring1WatchdogInFlight = false;
    }
  }

  async handleRemoteCommand(cmd) {
    if (!cmd || !cmd.type) return;
    switch (cmd.type) {
      case "say":
        if (cmd.text) this._say(String(cmd.text), true);
        break;
      case "tactic":
        if (cmd.difficulty) this.setDifficulty(cmd.difficulty);
        if (cmd.mode && TACTIC_LABELS.en[cmd.mode]) {
          this.setTactic(cmd.mode);
          this.onTacticChange?.(cmd.mode);
        }
        if (cmd.mood) this.setMood(cmd.mood);
        break;
      case "set_gambit":
      case "gambit":
        if (cmd.id && GAMBIT_CATALOG[cmd.id]) {
          this.armGambit(cmd.id, {
            durationSec: cmd.durationSec,
            source: "agent",
            note: cmd.note || ""
          });
          if (cmd.taunt) this._say(String(cmd.taunt), true);
        }
        break;
      case "set_mood":
        if (cmd.mood) this.setMood(cmd.mood);
        break;
      case "ai_toggle":
        this.setEnabled(Boolean(cmd.enabled));
        break;
      case "macro":
        if (cmd.move) await this.performMacro(cmd.move, this.lastVision?.p2FacesLeft ?? true);
        break;
      case "set_mode":
        if (cmd.mode) {
          this.setSessionMode(cmd.mode, {
            source: cmd.source || "agent",
            say: cmd.say || ""
          });
        }
        break;
      case "press":
      case "pad_press":
        if (Array.isArray(cmd.buttons) && cmd.buttons.length > 0) {
          const wantsStart = cmd.buttons.some((b) => String(b || "").trim().toUpperCase() === "START");
          const defaultMs = wantsStart ? 240 : 120;
          const duration = Math.min(2500, Math.max(40, Number(cmd.durationMs) || defaultMs));
          const delayMs = Math.min(1500, Math.max(0, Number(cmd.delayMs) || 0));
          const fireTap = () => {
            if (this.paused) return;
            if (!isFightingMode(this.sessionMode)) {
              this.manualPadOverrideUntil = Math.max(this.manualPadOverrideUntil, performance.now() + duration + 180);
              if (wantsStart && this.policyHeld.size > 0) {
                this._syncPolicyHold([]);
              }
            }
            this._triggerOverlayTap(cmd.buttons, duration);
          };
          if (delayMs > 0) setTimeout(fireTap, delayMs);
          else fireTap();
        }
        break;
      case "pad_seq":
        if (Array.isArray(cmd.steps) && cmd.steps.length > 0) {
          const normSteps = cmd.steps
            .slice(0, 16)
            .map((s) => ({
              hold: Array.isArray(s.hold) ? s.hold : Array.isArray(s.buttons) ? s.buttons : [],
              ms: Math.min(2000, Math.max(40, Number(s.ms) || 120)),
              gap: Math.min(2000, Math.max(0, Number(s.gap) || 120))
            }))
            .filter((s) => s.hold.length > 0);
          if (normSteps.length > 0) {
            const totalMs = normSteps.reduce((acc, s) => acc + s.ms + s.gap, 0);
            this.manualPadOverrideUntil = Math.max(this.manualPadOverrideUntil, performance.now() + totalMs + 220);
            await this.runSequence(normSteps);
          }
        }
        break;
      case "pad_hold":
        if (Array.isArray(cmd.buttons)) {
          if (cmd.buttons.length > 0) {
            const holdMs = Math.min(30000, Math.max(300, Number(cmd.durationMs) || 3500));
            this.manualPadOverrideUntil = Math.max(this.manualPadOverrideUntil, performance.now() + holdMs);
          } else {
            this.manualPadOverrideUntil = 0;
          }
          this._syncPolicyHold(cmd.buttons, { merge: Boolean(cmd.merge) });
        }
        break;
      case "pad_release":
        if (Array.isArray(cmd.buttons) && cmd.buttons.length > 0) {
          for (const btn of cmd.buttons) {
            const rp = this._actionToRp(btn);
            if (!rp) continue;
            const timer = this._tapTimers.get(rp);
            if (timer) {
              clearTimeout(timer);
              this._tapTimers.delete(rp);
            }
            this.policyHeld.delete(rp);
            this._releaseRp(rp);
          }
          if (this.policyHeld.size === 0 && this.heldP2.size === 0) {
            this.manualPadOverrideUntil = 0;
          }
        } else {
          this.manualPadOverrideUntil = 0;
          this.releaseAll();
        }
        break;
      case "p2_start":
        await this.pressStartP2();
        this.menuCopilot.p2AutoJoinedAt = performance.now();
        break;
      case "p2_pick":
        if (this.lastVision?.ramActive && (this.lastVision.winnerStays === "p2" || this.lastVision.ramScreen === "VS_SCREEN")) {
          break;
        }
        this.menuCopilot.onAgentManualPick();
        await this.randomPickFighterP2({ quiet: Boolean(cmd.quiet) || this.cortexProvider === "agent" });
        this.menuCopilot.p2AutoJoinedAt = performance.now();
        break;
      case "pick_fighter":
        if (cmd.fighter) {
          await this.menuCopilot.pickFighterByRam(cmd.fighter, { pauseOnRound: Boolean(cmd.pauseOnRound) });
          if (cmd.say) this._say(String(cmd.say), true);
        }
        break;
      case "set_tower_config":
        this.menuCopilot.configureTower({
          towerColumn: cmd.towerColumn,
          autoPauseOnContinue: cmd.autoPauseOnContinue
        });
        if (cmd.say) this._say(String(cmd.say), true);
        break;
      case "p2_steps":
        if (Array.isArray(cmd.steps) && cmd.steps.length > 0) {
          if (this.lastVision?.ramActive && this.lastVision.ramScreen === "VS_SCREEN") break;
          this.menuCopilot.onAgentManualPick();
          await this.runSequence(cmd.steps);
        }
        break;
      case "claim_p2":
        this.setEnabled(true);
        // Maximum control, minimum hidden rails: Live Agent defaults to manual START/Pause (autoJoinP2=false) unless explicitly requested!
        this.autoJoinP2 = cmd.autoJoinP2 !== undefined ? Boolean(cmd.autoJoinP2) : false;
        this.autoFollowPick = cmd.autoFollow !== undefined ? Boolean(cmd.autoFollow) : false;
        if (cmd.flow) this.setFlowMode(cmd.flow);
        if (
          cmd.pressStart === true &&
          (!this.lastVision || this.lastVision.phase === "OUT_OF_MATCH") &&
          (!this.menuCopilot.bootAt || performance.now() - this.menuCopilot.bootAt > 14000) &&
          (!this.menuCopilot.lastInMatchAt || performance.now() - this.menuCopilot.lastInMatchAt > 12000)
        ) {
          await this.pressStartP2();
          this.menuCopilot.p2AutoJoinedAt = performance.now();
        }
        if (!this.lastVision || this.lastVision.phase === "OUT_OF_MATCH") {
          if (this.menuCopilot.state === "IDLE") this.menuCopilot.state = "WAIT_P1_BROWSE";
          if (this.p1ActiveInSession && this.menuCopilot.p1MenuConfirms === 0) {
            this.menuCopilot.p1MenuConfirms = 1;
          }
        }
        if (cmd.say) this._say(String(cmd.say), true);
        this.onArenaEvent?.("p2_claimed", { autoJoinP2: this.autoJoinP2, autoFollowPick: this.autoFollowPick });
        break;
      case "set_flow":
        if (cmd.mode) this.setFlowMode(cmd.mode);
        if (cmd.say) this._say(String(cmd.say), true);
        break;
      case "set_ring1":
        if (cmd.enabled !== undefined) {
          this.ring1TacticsEnabled = Boolean(cmd.enabled);
          if (!this.ring1TacticsEnabled) {
            this.lastRing1Signal = null;
            this.lastRing1Vision = null;
          }
          this._pushEvent(`ring1(${this.ring1TacticsEnabled ? "on" : "off"})`);
          this.onRing1Change?.(this.ring1TacticsEnabled);
        }
        if (cmd.say) this._say(String(cmd.say), true);
        break;
      case "special":
        if (cmd.id) {
          await this.performSpecial(cmd.id, this.lastVision?.p2FacesLeft ?? true);
          if (cmd.say) this._say(String(cmd.say), true);
        }
        break;
      case "set_fighters":
        this.setFighters({ p1: cmd.p1 || null, p2: cmd.p2 || null, source: "agent" });
        if (cmd.say) this._say(String(cmd.say), true);
        break;
      case "hold_still":
        this.setHoldStill({
          durationSec: cmd.durationSec !== undefined ? cmd.durationSec : null,
          indefinite: cmd.indefinite === true || cmd.durationSec === undefined || cmd.durationSec === null,
          active: cmd.active !== false,
          guard: Boolean(cmd.guard),
          say: cmd.say || ""
        });
        break;
      case "set_agreements":
        this.setAgreements(cmd.agreements || cmd, { say: cmd.say || "" });
        break;
      case "tune_reflex":
        if (cmd.tuning) this.applyReflexTuning(cmd.tuning);
        if (cmd.say) this._say(String(cmd.say), true);
        break;
      case "show_move":
        if (cmd.id) {
          await this.showAndTeachMove({
            id: cmd.id,
            say: cmd.say || "",
            repeat: cmd.repeat || 1,
            pauseAfterMs: cmd.pauseAfterMs || 2400
          });
        }
        break;
      case "finisher": {
        const kind = cmd.finisherKind || (cmd.kind && cmd.kind !== "command" ? cmd.kind : "auto");
        if (cmd.say) this._say(String(cmd.say), true);
        if (
          this.lastVision &&
          this.finisherEngine.isFinishWindowActive(this.lastVision, {
            p2WinsAtRoundStart: this.p2WinsAtRoundStart
          })
        ) {
          const fighterObj = findFighterByQuery(this.p2FighterId || this.p2Fighter, this.romName);
          const fin = pickFinisherForFighter(fighterObj, kind, {
            allowAnimality: kind === "animality" || (this.lastVision.p1Wins || 0) >= 1,
            allowNoBlockFinishers: !this.p2BlockedInRound
          });
          if (fin) {
            if (this.macroBusy && !this.finisherEngine.inFlight) this.releaseAll();
            this.finisherEngine.attemptedForMatch = true;
            await this.finisherEngine.executeFinisher(fin, fighterObj, this.lastVision);
            break;
          }
        }
        this.finisherEngine.queueFinisher(kind);
        break;
      }
      case "set_policy": {
        const res = this.policyRuntime.load(cmd);
        const status = this.policyRuntime.getStatus();
        if (res.ok && status.mode && VALID_SESSION_MODES.includes(status.mode) && status.mode !== this.sessionMode) {
          this.setSessionMode(status.mode, { source: "policy" });
        }
        this.onPolicyChange?.(status);
        this._pushEvent(res.ok ? `policy_armed(${status.name})` : "policy_compile_err");
        this.onArenaEvent?.("policy_loaded", {
          ok: res.ok,
          id: status.id,
          name: status.name,
          mode: status.mode,
          secret: status.secret,
          fighter: status.fighter,
          stance: status.stance,
          sourceKind: status.sourceKind,
          error: res.ok ? null : res.error
        });
        if (!res.ok) {
          this.onArenaEvent?.("body_feedback", {
            reason: "engram_compile_error",
            policyName: status.name || cmd.name || null,
            fighter: status.fighter || cmd.fighter || null,
            error: res.error || "Policy failed to compile"
          });
        }
        if (res.ok && cmd.say) this._say(String(cmd.say), true);
        break;
      }
      case "set_stance": {
        const res = this.policyRuntime.setStance(cmd.stance, cmd.patch || null);
        const status = this.policyRuntime.getStatus();
        if (
          res.ok &&
          !cmd.keepHoldStill &&
          !PASSIVE_STANCES.has(String(status.stance || "").trim().toLowerCase()) &&
          this.isHoldingStill()
        ) {
          this.setHoldStill({ active: false });
        }
        this.onPolicyChange?.(status);
        this._pushEvent(res.ok ? `stance(${status.stance})` : "stance_ignored");
        this.onArenaEvent?.("stance_changed", {
          ok: res.ok,
          stance: status.stance,
          policyId: status.id,
          policyName: status.name,
          error: res.ok ? null : res.error
        });
        if (!res.ok) {
          this.onArenaEvent?.("body_feedback", {
            reason: "engram_compile_error",
            policyName: status.name || cmd.name || null,
            fighter: status.fighter || cmd.fighter || null,
            error: res.error || "Policy failed to compile"
          });
        }
        if (res.ok && cmd.say) this._say(String(cmd.say), true);
        break;
      }
      case "set_mirror_profile":
      case "set_mirror_mode": {
        this.playerMirror.setProfiles({
          mode: cmd.mode || null,
          p2Fighter: cmd.p2Fighter !== undefined ? cmd.p2Fighter : undefined,
          profile: cmd.profile !== undefined ? cmd.profile : undefined,
          opponentProfile: cmd.opponentProfile !== undefined ? cmd.opponentProfile : undefined
        });
        const mStatus = this.playerMirror.getStatus();
        this.onMirrorChange?.(mStatus);
        if (cmd.mode) this._pushEvent(`mirror(${mStatus.mode})`);
        if (cmd.say) this._say(String(cmd.say), true);
        break;
      }
      case "clear_policy": {
        this.policyRuntime.clear();
        this._syncPolicyHold([]);
        const status = this.policyRuntime.getStatus();
        this.onPolicyChange?.(status);
        this._pushEvent("policy_cleared");
        this.onArenaEvent?.("policy_cleared", {});
        if (cmd.say) this._say(String(cmd.say), true);
        break;
      }
    }
  }
}
