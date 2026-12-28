// Freehand Programmable Cerebellum Runtime for Retro AI Arena (v26.1)
// Compiles and executes hot-loaded pure JS combat engrams authored by Tier 2 Prefrontal.
// Features:
//   - Helper functions & constants allowed above `function decide(...)`
//   - Human Neurobiology Floor: >=110ms inter-decision cadence + ~95ms perceptual lag on new p1Action transitions
//     (combined with 50ms tick loop = ~120-145ms crisp trained-player reaction; combo `steps` stay frame-accurate!)
//   - Real-millisecond cooldown helpers: `helpers.cdReady(key, ms)`, `helpers.cdMark(key)`, `helpers.takeCd(key, ms)`
//   - Cerebellum Proprioception: rolling 3.5s `muscleNumb` detection + per-branch КПД (`branchStats`: uses, dmgDealt, dmgTaken, net)
//   - Zero-latency mid-round `setStance(stance, patch)` without JS recompilation
//   - Zero DOM / zero network / zero eval access with safe fallback + `lastError` self-repair telemetry

export const BUILTIN_MACROS = Object.freeze([
  "uppercut",
  "run_in_uppercut",
  "dash_in",
  "step_back",
  "jump_in_kick",
  "crossup_escape",
  "crouch_punish",
  "block_counter",
  "pressure_chain",
  "hit_confirm_combo",
  "sweep",
  "sweep_rush",
  "roundhouse",
  "poke_lp",
  "poke_lk",
  "throw",
  "combo",
  "run_in_combo",
  "jump_kick",
  "jumpkick_sweep",
  "jump_back",
  "projectile_bf",
  "projectile_df",
  "fake_fireball_block",
  "teleport",
  "corner_escape",
  "block",
  "crouch_block",
  "advance",
  "run_in",
  "retreat",
  "taunt"
]);

export const HUMAN_MIN_DECISION_MS = 50;
export const HUMAN_MAX_DECISION_MS = 650;
export const HUMAN_DEFAULT_DELAY_MIN_MS = 50;
export const HUMAN_DEFAULT_DELAY_MAX_MS = 75;
export const HUMAN_DEFAULT_PERCEPTUAL_LAG_MS = 16;

const VALID_FINISHERS = new Set(["fatality", "brutality", "friendship", "babality", "animality", "mercy", "stage", "auto"]);
const VALID_MOODS = new Set(["playful", "hunter", "hype", "tilt", "respect"]);
const VALID_MODES = new Set(["fighting_2p", "tower_solo", "coop_2p", "freehand"]);
const VALID_FALLBACK_MODES = new Set(["reflex", "crouch_guard", "none"]);
const MOOD_ALIASES = { focused: "hunter", predator: "hunter", aggro: "hype", calm: "playful" };
const VALID_BUTTONS = new Set([
  "UP", "DOWN", "LEFT", "RIGHT", "FWD", "BACK",
  "HP", "LP", "HK", "LK", "BLK", "RUN",
  "A", "B", "X", "Y",
  "CIRCLE", "CROSS", "TRIANGLE", "SQUARE",
  "L", "L1", "R", "R1", "L2", "R2", "L3", "R3",
  "START", "SELECT", "MODE"
]);
const RESERVED_MEM_KEYS = new Set(["ticks", "round", "roundTicks", "__proto__", "constructor", "prototype"]);
const PROP_WINDOW_MS = 3500;
const BRANCH_ATTR_WINDOW_MS = 1400;
const SPECIAL_VERIFY_MIN_MS = 40;
const SPECIAL_VERIFY_MAX_MS = 850;
const SPECIAL_DROP_WINDOW_MS = 8000;

function parseHeaderFallbackMode(rawCode) {
  const lines = String(rawCode || "").split(/\r?\n/).slice(0, 32);
  for (const line of lines) {
    const m = line.match(/^\s*\/\/\s*@fallback\s+([a-z_]+)\s*$/i);
    if (m) {
      const val = m[1].toLowerCase();
      if (VALID_FALLBACK_MODES.has(val)) return val;
    }
  }
  return null;
}

function parseHeaderMode(rawCode) {
  const lines = String(rawCode || "").split(/\r?\n/).slice(0, 32);
  for (const line of lines) {
    const m = line.match(/^\s*\/\/\s*@mode\s+([a-z0-9_]+)\s*$/i);
    if (m) {
      const val = m[1].toLowerCase();
      if (VALID_MODES.has(val)) return val;
    }
  }
  return null;
}

function sanitizeButtonList(rawList) {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set();
  const out = [];
  for (const item of rawList.slice(0, 10)) {
    const b = String(item || "").trim().toUpperCase();
    if (VALID_BUTTONS.has(b) && !seen.has(b)) {
      seen.add(b);
      out.push(b);
    }
  }
  return out;
}

function clampNum(v, lo, hi, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
}

function sanitizeSteps(rawSteps) {
  if (!Array.isArray(rawSteps) || rawSteps.length === 0) return null;
  const out = [];
  for (const s of rawSteps.slice(0, 12)) {
    if (!s || !Array.isArray(s.hold)) continue;
    const hold = s.hold
      .map((b) => String(b || "").trim().toUpperCase())
      .filter((b) => VALID_BUTTONS.has(b));
    if (!hold.length) continue;
    // Memorized muscle-memory button strings (dial-a-combos & specials) keep frame-accurate speed!
    const step = {
      hold,
      ms: clampNum(s.ms, 30, 450, 72)
    };
    if (s.gap !== undefined) step.gap = clampNum(s.gap, 0, 300, 20);
    if (Array.isArray(s.keep)) {
      const keep = s.keep
        .map((b) => String(b || "").trim().toUpperCase())
        .filter((b) => VALID_BUTTONS.has(b));
      if (keep.length) step.keep = keep;
    }
    out.push(step);
  }
  return out.length ? out : null;
}

export function compilePolicySource(rawCode) {
  const code = String(rawCode || "").trim();
  if (!code) throw new Error("Empty policy code");
  if (code.length > 24000) throw new Error("Policy code exceeds 24KB limit");

  // Strip optional leading line/block comments and ESM/CJS exports before detecting function style
  const withoutLeadingComments = code
    .replace(/^(?:\s*(?:\/\/[^\r\n]*\r?\n|\/\*[\s\S]*?\*\/\s*))+/g, "")
    .trim();
  const cleaned = withoutLeadingComments
    .replace(/^\s*export\s+default\s+/, "")
    .replace(/^\s*module\.exports\s*=\s*/, "")
    .trim();

  if (/\beval\s*\(/.test(cleaned)) {
    throw new Error("eval() is not permitted inside combat policies");
  }

  let body;
  if (/^(?:async\s+)?function\s*\(/.test(cleaned) || /^(?:async\s+)?(?:\([^)]*\)|[a-zA-Z_$][\w$]*)\s*=>/.test(cleaned)) {
    body = `"use strict";\nconst __decide = (${cleaned});\nreturn __decide(v, tel, fighter, mem, helpers);`;
  } else if (/\b(?:async\s+)?function\s+decide\b/.test(cleaned)) {
    body = `"use strict";\n${cleaned}\nreturn decide(v, tel, fighter, mem, helpers);`;
  } else if (/(?:^|[;\r\n])\s*(?:const|let|var)\s+decide\s*=/.test(cleaned)) {
    body = `"use strict";\n${cleaned}\nreturn decide(v, tel, fighter, mem, helpers);`;
  } else {
    body = `"use strict";\n${cleaned}`;
  }

  // Shadow browser/global APIs so the policy runs strictly as a pure combat decision function
  return new Function(
    "v",
    "tel",
    "fighter",
    "mem",
    "helpers",
    "window",
    "document",
    "fetch",
    "WebSocket",
    "localStorage",
    "sessionStorage",
    "globalThis",
    "self",
    "Function",
    body
  );
}

export class PolicyRuntime {
  constructor() {
    this.clear();
  }

  clear() {
    this.active = false;
    this.id = null;
    this.name = "";
    this.intent = "";
    this.archetype = "";
    this.gameplan = "";
    this.voiceMask = null;
    this.stances = [];
    this.stance = "default";
    this.sourceKind = null;
    this.mode = null; // optional "fighting_2p" | "tower_solo" | "coop_2p" | "freehand"
    this.fallbackMode = "reflex"; // "reflex" | "crouch_guard" | "none"
    this.alwaysOn = false;
    this.secret = true;
    this.fighter = null;
    this.ttlRounds = null;
    this.roundsRemaining = null;
    this.armedAt = 0;
    this.perceptualLagMs = HUMAN_DEFAULT_PERCEPTUAL_LAG_MS;
    this.fn = null;
    this.mem = { ticks: 0, round: 1, roundTicks: 0, stance: "default" };
    this.ticks = 0;
    this.customActions = 0;
    this.fallbacks = 0;
    this.errorCount = 0;
    this.consecutiveErrors = 0;
    this.lastError = null;
    this.lastAction = null;
    this.lastTag = null;
    this._resetPerceptionAndProprioception();
  }

  _resetPerceptionAndProprioception() {
    this._perceptionHistory = [];
    this._propWindow = [];
    this._cooldowns = {};
    this._roundStartMs = null;
    this._lastActiveBranch = null;
    this._lastIntentEntry = null;
    this._pendingSpecial = null;
    this._recentDroppedSpecialAt = [];
    this.intentTrace = [];
    this.specialAttempts = 0;
    this.specialConfirmed = 0;
    this.droppedSpecials = 0;
    this.branchCounts = {};
    this.branchStats = {};
    this.whiffStreak = 0;
    this._lastEvalP1Hp = null;
    this._lastEvalP2Hp = null;
    this._prevP1Stunned = false;
    this._lastPropSnapshot = {
      actions3s: 0,
      dmgDealt3s: 0,
      dmgTaken3s: 0,
      whiffStreak: 0,
      muscleNumb: false,
      specialAttempts: 0,
      specialConfirmed: 0,
      droppedSpecials: 0,
      specialExecRate: null,
      branchCounts3s: {},
      topBranches: [],
      branchStats: [],
      recentIntents: []
    };
  }

  load(spec = {}) {
    const id = String(spec.id || `pol_${Date.now()}`);
    const name = String(spec.name || "Live Policy").trim().slice(0, 80);
    const intent = String(spec.intent || "").trim().slice(0, 320);
    const archetype = String(spec.archetype || "").trim().slice(0, 80);
    const gameplan = String(spec.gameplan || "").trim().slice(0, 320);
    const voiceMask = spec.voiceMask ? String(spec.voiceMask).trim().slice(0, 160) : null;
    const stances = Array.isArray(spec.stances)
      ? spec.stances.map((s) => String(s).trim()).filter(Boolean).slice(0, 8)
      : [];
    const initialStance = String(spec.stance || stances[0] || "default").trim().slice(0, 40) || "default";
    const secret = spec.secret !== undefined ? Boolean(spec.secret) : true;
    const rawMode = spec.mode ? String(spec.mode).trim().toLowerCase() : parseHeaderMode(spec.code);
    const mode = rawMode && VALID_MODES.has(rawMode) ? rawMode : null;
    const rawFallback = spec.fallbackMode
      ? String(spec.fallbackMode).trim().toLowerCase()
      : parseHeaderFallbackMode(spec.code);
    const fallbackMode = rawFallback && VALID_FALLBACK_MODES.has(rawFallback) ? rawFallback : "reflex";
    const alwaysOn = spec.alwaysOn !== undefined ? Boolean(spec.alwaysOn) : mode === "coop_2p" || mode === "freehand";
    const fighter = spec.fighter ? String(spec.fighter).trim().toLowerCase() : null;
    const ttl = Number(spec.ttlRounds);
    const ttlRounds = Number.isFinite(ttl) && ttl > 0 ? Math.min(20, Math.round(ttl)) : null;
    const perceptualLagMs = clampNum(
      spec.perceptualLagMs,
      0,
      260,
      HUMAN_DEFAULT_PERCEPTUAL_LAG_MS
    );

    try {
      const fn = compilePolicySource(spec.code);
      this.active = true;
      this.id = id;
      this.name = name;
      this.intent = intent;
      this.archetype = archetype;
      this.gameplan = gameplan;
      this.voiceMask = voiceMask;
      this.stances = stances;
      this.stance = initialStance;
      this.sourceKind = spec.sourceKind ? String(spec.sourceKind) : "override";
      this.mode = mode;
      this.fallbackMode = fallbackMode;
      this.alwaysOn = alwaysOn;
      this.secret = secret;
      this.fighter = fighter;
      this.ttlRounds = ttlRounds;
      this.roundsRemaining = ttlRounds;
      this.armedAt = Date.now();
      this.perceptualLagMs = perceptualLagMs;
      this.fn = fn;
      this.mem = { ticks: 0, round: 1, roundTicks: 0, stance: initialStance };
      this.ticks = 0;
      this.customActions = 0;
      this.fallbacks = 0;
      this.errorCount = 0;
      this.consecutiveErrors = 0;
      this.lastError = null;
      this.lastAction = null;
      this.lastTag = null;
      this._resetPerceptionAndProprioception();
      return { ok: true, status: this.getStatus() };
    } catch (err) {
      this.lastError = `Compile error: ${err?.message || String(err)}`;
      this.errorCount++;
      return { ok: false, error: this.lastError, status: this.getStatus() };
    }
  }

  // Zero-latency mid-round tactical stance hot-switch (no JS recompilation!)
  setStance(stance, patch = null) {
    if (!this.active) {
      return { ok: false, error: "No active policy", status: this.getStatus() };
    }
    const cleanStance = String(stance || "").trim().slice(0, 40);
    if (cleanStance) {
      this.stance = cleanStance;
      this.mem.stance = cleanStance;
    }
    if (patch && typeof patch === "object" && !Array.isArray(patch)) {
      for (const [k, val] of Object.entries(patch)) {
        if (RESERVED_MEM_KEYS.has(k)) continue;
        if (typeof val === "function") continue;
        this.mem[k] = val;
      }
    }
    return { ok: true, stance: this.mem.stance, status: this.getStatus() };
  }

  isActive() {
    return Boolean(this.active && this.fn && this.consecutiveErrors < 5);
  }

  onRoundReset(isNewMatch = false) {
    if (!this.active) return false;
    this.mem.round = isNewMatch ? 1 : (this.mem.round || 0) + 1;
    this.mem.roundTicks = 0;
    // Reset short-term perception, cooldowns & rolling damage window at round start
    this._perceptionHistory = [];
    this._propWindow = [];
    this._cooldowns = {};
    this._roundStartMs = null;
    this._lastActiveBranch = null;
    this._lastIntentEntry = null;
    this._pendingSpecial = null;
    this._recentDroppedSpecialAt = [];
    this.whiffStreak = 0;
    this._lastEvalP1Hp = null;
    this._lastEvalP2Hp = null;
    this._prevP1Stunned = false;
    if (isNewMatch) {
      this.branchCounts = {};
      this.branchStats = {};
      this.intentTrace = [];
      this.specialAttempts = 0;
      this.specialConfirmed = 0;
      this.droppedSpecials = 0;
    }
    if (this.roundsRemaining !== null && !isNewMatch) {
      this.roundsRemaining--;
      if (this.roundsRemaining <= 0) {
        this.clear();
        return true; // expired
      }
    }
    return false;
  }

  // Human visual-motor perception buffer: newly initiated opponent attacks / jumps / specials
  // become visible to `decide()` only after `perceptualLagMs` (~95ms + 50ms tick loop = ~120-145ms total).
  _samplePerceivedOpponent(vision, nowMs) {
    const cur = {
      ts: nowMs,
      p1Action: vision.p1Action || 0,
      p1ActionInfo: vision.p1ActionInfo ? { ...vision.p1ActionInfo } : null,
      p1Airborne: Boolean(vision.p1Airborne),
      p1Motion: Number(vision.p1Motion || 0),
      p1FacesLeft: Boolean(vision.p1FacesLeft),
      p1FacingMe: vision.p1FacingMe !== undefined ? Boolean(vision.p1FacingMe) : true,
      p1BackTurned: Boolean(vision.p1BackTurned),
      p1Vx: Number(vision.p1Vx || 0),
      p1Vy: Number(vision.p1Vy || 0),
      p1SitDuck: Boolean(vision.p1SitDuck),
      p1Crouching: Boolean(vision.p1Crouching || vision.p1ActionInfo?.isCrouching),
      p1ActionMs: Number(vision.p1ActionMs || 0),
      p1RecentProjectileMs: vision.p1RecentProjectileMs ?? null
    };
    this._perceptionHistory.push(cur);
    const cutoff = nowMs - 1200;
    while (this._perceptionHistory.length > 32 || (this._perceptionHistory.length > 2 && this._perceptionHistory[0].ts < cutoff)) {
      this._perceptionHistory.shift();
    }

    if (this.perceptualLagMs <= 0) {
      return cur;
    }

    const targetTs = nowMs - this.perceptualLagMs;
    let chosen = null;
    for (let i = this._perceptionHistory.length - 1; i >= 0; i--) {
      if (this._perceptionHistory[i].ts <= targetTs) {
        chosen = this._perceptionHistory[i];
        break;
      }
    }
    if (!chosen) {
      return {
        p1Action: 0,
        p1ActionInfo: null,
        p1Airborne: false,
        p1Motion: 0,
        p1FacesLeft: false,
        p1FacingMe: true,
        p1BackTurned: false,
        p1Vx: 0,
        p1Vy: 0,
        p1SitDuck: false,
        p1Crouching: false,
        p1ActionMs: 0,
        p1RecentProjectileMs: null
      };
    }
    return chosen;
  }

  _ensureBranchStat(tag) {
    if (!this.branchStats[tag]) {
      this.branchStats[tag] = {
        uses: 0,
        hits: 0,
        dmgDealt: 0,
        dmgTaken: 0,
        net: 0,
        airWhiffs: 0,
        specialAttempts: 0,
        specialConfirmed: 0,
        specialDropped: 0
      };
    }
    return this.branchStats[tag];
  }

  _finalizeIntentEntry(entry) {
    if (!entry || entry._finalized) return;
    entry._finalized = true;
    if (entry.dmgDealt === 0 && entry.p1Air) {
      entry.airWhiff = true;
      this._ensureBranchStat(entry.tag).airWhiffs++;
    }
  }

  _formatBranchStats() {
    return Object.entries(this.branchStats)
      .sort((a, b) => b[1].uses - a[1].uses)
      .slice(0, 10)
      .map(([k, s]) => {
        const entry = {
          tag: k,
          uses: s.uses,
          hits: s.hits,
          hitRate: s.uses > 0 ? Math.round((s.hits / s.uses) * 100) : 0,
          dmgDealt: s.dmgDealt,
          dmgTaken: s.dmgTaken,
          net: s.net,
          avgDmg: s.uses > 0 ? Number((s.dmgDealt / s.uses).toFixed(1)) : 0,
          avgNet: s.uses > 0 ? Number((s.net / s.uses).toFixed(1)) : 0
        };
        if (s.airWhiffs > 0) entry.airWhiffs = s.airWhiffs;
        if (s.specialAttempts > 0) {
          entry.specialAttempts = s.specialAttempts;
          entry.specialConfirmed = s.specialConfirmed;
          entry.execRate = Math.round((s.specialConfirmed / s.specialAttempts) * 100);
        }
        return entry;
      });
  }

  _formatRecentIntents(limit = 16) {
    return this.intentTrace.slice(-limit).map((e) => ({
      tSec: e.tSec,
      tag: e.tag,
      action: e.action,
      dist: e.dist,
      dx: e.dx,
      p1Air: e.p1Air,
      p1YRel: e.p1YRel,
      ...(e.p1Back ? { p1Back: true } : {}),
      p2Corner: e.p2Corner,
      ramExec: e.ramExec,
      ...(e.ramCode ? { ramCode: e.ramCode } : {}),
      dmgDealt: e.dmgDealt,
      dmgTaken: e.dmgTaken,
      ...(e.p1AirAfter ? { p1AirAfter: true } : {}),
      ...(e.airWhiff ? { airWhiff: true } : {}),
      ...(e.localAbort ? { localAbort: e.localAbort } : {}),
      ...(e.prevTag ? { prevTag: e.prevTag, dtPrevMs: e.dtPrevMs } : {})
    }));
  }

  noteLocalAbort(reason = "whiff_abort", dx = null, nowMs = Date.now()) {
    if (!this.active || !this._lastIntentEntry) return;
    // Never overwrite a previous special-move trace entry with a later macro/fallback abort!
    if (
      this._lastIntentEntry._finalized ||
      this._lastIntentEntry.ramExec !== "macro" ||
      nowMs - this._lastIntentEntry.ts > 750
    ) {
      return;
    }
    this._lastIntentEntry.localAbort = dx !== null ? `${reason}@dx${Math.round(dx)}` : String(reason);
    this._lastPropSnapshot.recentIntents = this._formatRecentIntents(16);
  }

  _beginPendingSpecial(tag, key, nowMs, traceEntry = null) {
    if (this._pendingSpecial && !this._pendingSpecial.confirmed) {
      const prevAge = nowMs - this._pendingSpecial.sentAt;
      if (prevAge >= 120) {
        this._markPendingSpecialDropped(nowMs);
      }
    }
    const rec = this._ensureBranchStat(tag);
    rec.specialAttempts++;
    this.specialAttempts++;
    this._pendingSpecial = { tag, key, sentAt: nowMs, confirmed: false, traceEntry };
    this._syncSpecialFieldsToSnapshot(nowMs);
  }

  _markPendingSpecialDropped(nowMs) {
    if (!this._pendingSpecial || this._pendingSpecial.confirmed) return;
    const rec = this._ensureBranchStat(this._pendingSpecial.tag);
    rec.specialDropped++;
    this.droppedSpecials++;
    if (this._pendingSpecial.traceEntry) {
      this._pendingSpecial.traceEntry.ramExec = "dropped";
    }
    this._recentDroppedSpecialAt.push(nowMs);
    this._pendingSpecial = null;
    this._syncSpecialFieldsToSnapshot(nowMs);
  }

  _syncSpecialFieldsToSnapshot(nowMs) {
    const dropCutoff = nowMs - SPECIAL_DROP_WINDOW_MS;
    while (this._recentDroppedSpecialAt.length > 0 && this._recentDroppedSpecialAt[0] < dropCutoff) {
      this._recentDroppedSpecialAt.shift();
    }
    this._lastPropSnapshot.specialAttempts = this.specialAttempts;
    this._lastPropSnapshot.specialConfirmed = this.specialConfirmed;
    this._lastPropSnapshot.droppedSpecials = this.droppedSpecials;
    this._lastPropSnapshot.specialExecRate =
      this.specialAttempts > 0 ? Math.round((this.specialConfirmed / this.specialAttempts) * 100) : null;
    this._lastPropSnapshot.branchStats = this._formatBranchStats();
    this._lastPropSnapshot.recentIntents = this._formatRecentIntents(16);
    if (this._recentDroppedSpecialAt.length >= 3) {
      this._lastPropSnapshot.muscleNumb = true;
    }
  }

  // Called on every 50ms RAM vision tick (even during macroBusy!) AND at the start of evaluate()
  // so honest RAM verification catches every special execution window and detects dropped inputs!
  observeFrame(vision, nowMs = Date.now()) {
    if (!this.active || !vision?.ramActive) return;
    if (this._lastIntentEntry && !this._lastIntentEntry._finalized) {
      const ageIntent = nowMs - this._lastIntentEntry.ts;
      if (vision.p1Airborne && ageIntent >= 80 && ageIntent <= 1050) {
        this._lastIntentEntry.p1AirAfter = true;
      }
      if (ageIntent > BRANCH_ATTR_WINDOW_MS) {
        this._finalizeIntentEntry(this._lastIntentEntry);
        this._syncSpecialFieldsToSnapshot(nowMs);
      }
    }
    const p1StunnedNow = Boolean(vision.p1ActionInfo?.isHitstun || vision.p1SitDuck);
    const p1FreshStun = p1StunnedNow && !this._prevP1Stunned;
    this._prevP1Stunned = p1StunnedNow;

    // v38.6 Zero-Damage Stun/Freeze/Capture Promotion (e.g. subzero_freeze, subzero_clone, cyrax_net, noob_cloud):
    // When a special freezes/stuns P1 for 0 damage after our 50ms poll missed the 1-frame spawn,
    // promote it to "stun_confirmed" so execRate stays honest instead of false-dropping freezes!
    if (
      p1FreshStun &&
      this._lastIntentEntry &&
      nowMs - this._lastIntentEntry.ts <= BRANCH_ATTR_WINDOW_MS &&
      typeof this._lastIntentEntry.action === "string" &&
      this._lastIntentEntry.action.startsWith("special:") &&
      (this._lastIntentEntry.ramExec === "pending" || this._lastIntentEntry.ramExec === "dropped")
    ) {
      const wasDropped = this._lastIntentEntry.ramExec === "dropped";
      const rec = this._ensureBranchStat(this._lastIntentEntry.tag);
      this._lastIntentEntry.ramExec = "stun_confirmed";
      rec.specialConfirmed++;
      this.specialConfirmed++;
      if (!this._lastIntentEntry._hitCounted) {
        this._lastIntentEntry._hitCounted = true;
        rec.hits++;
      }
      if (wasDropped) {
        rec.specialDropped = Math.max(0, rec.specialDropped - 1);
        this.droppedSpecials = Math.max(0, this.droppedSpecials - 1);
        if (this._recentDroppedSpecialAt.length > 0) this._recentDroppedSpecialAt.pop();
      }
      if (this._pendingSpecial && this._pendingSpecial.traceEntry === this._lastIntentEntry) {
        this._pendingSpecial.confirmed = true;
        this._pendingSpecial = null;
      }
      this._syncSpecialFieldsToSnapshot(nowMs);
    }

    if (!this._pendingSpecial) return;
    const age = nowMs - this._pendingSpecial.sentAt;
    if (age >= SPECIAL_VERIFY_MIN_MS && age <= SPECIAL_VERIFY_MAX_MS) {
      const code = vision.p2Action || vision.p2ActionInfo?.code || 0;
      const confirmedByRam = Boolean(vision.p2ActionInfo?.isSpecial);
      if (confirmedByRam) {
        const rec = this._ensureBranchStat(this._pendingSpecial.tag);
        rec.specialConfirmed++;
        this.specialConfirmed++;
        if (this._pendingSpecial.traceEntry) {
          this._pendingSpecial.traceEntry.ramExec = "confirmed";
          this._pendingSpecial.traceEntry.ramCode = code;
        }
        this._pendingSpecial.confirmed = true;
        this._pendingSpecial = null;
        this._syncSpecialFieldsToSnapshot(nowMs);
        return;
      }
    }
    if (age > SPECIAL_VERIFY_MAX_MS) {
      this._markPendingSpecialDropped(nowMs);
    }
  }

  _recordProprioception({ nowMs, p1Hp, p2Hp, tag, action = null, vision = null, isCustom, isPassive }) {
    const prevP1 = this._lastEvalP1Hp;
    const prevP2 = this._lastEvalP2Hp;
    const dmgDealt = prevP1 !== null && Number.isFinite(p1Hp) && p1Hp < prevP1 ? prevP1 - p1Hp : 0;
    const dmgTaken = prevP2 !== null && Number.isFinite(p2Hp) && p2Hp < prevP2 ? prevP2 - p2Hp : 0;
    this._lastEvalP1Hp = Number.isFinite(p1Hp) ? p1Hp : prevP1;
    this._lastEvalP2Hp = Number.isFinite(p2Hp) ? p2Hp : prevP2;

    // Credit Assignment: attribute HP swings within 1.4s back to the exact branch/combo & intent trace entry!
    if ((dmgDealt > 0 || dmgTaken > 0) && this._lastActiveBranch) {
      if (nowMs - this._lastActiveBranch.ts <= BRANCH_ATTR_WINDOW_MS) {
        const rec = this._ensureBranchStat(this._lastActiveBranch.tag);
        rec.dmgDealt += dmgDealt;
        rec.dmgTaken += dmgTaken;
        rec.net = rec.dmgDealt - rec.dmgTaken;
        if (this._lastIntentEntry && nowMs - this._lastIntentEntry.ts <= BRANCH_ATTR_WINDOW_MS) {
          this._lastIntentEntry.dmgDealt += dmgDealt;
          this._lastIntentEntry.dmgTaken += dmgTaken;
          if (dmgDealt > 0 && !this._lastIntentEntry._hitCounted) {
            this._lastIntentEntry._hitCounted = true;
            rec.hits++;
          }
          // v38.5 Hit-Verified Projectile Promotion:
          // Fast projectiles (e.g. rayden_lightning, rayden_reverse, baraka_spark) can spawn a child projectile process
          // in 1-2 frames between 50ms RAM polls and then deal +13/+14 HP on impact. If a special dealt real damage,
          // promote its verification status from "pending" or false "dropped" to "hit_confirmed" so execRate & muscleNumb stay honest!
          if (
            dmgDealt > 0 &&
            typeof this._lastIntentEntry.action === "string" &&
            this._lastIntentEntry.action.startsWith("special:") &&
            (this._lastIntentEntry.ramExec === "pending" || this._lastIntentEntry.ramExec === "dropped")
          ) {
            const wasDropped = this._lastIntentEntry.ramExec === "dropped";
            this._lastIntentEntry.ramExec = "hit_confirmed";
            rec.specialConfirmed++;
            this.specialConfirmed++;
            if (wasDropped) {
              rec.specialDropped = Math.max(0, rec.specialDropped - 1);
              this.droppedSpecials = Math.max(0, this.droppedSpecials - 1);
              if (this._recentDroppedSpecialAt.length > 0) this._recentDroppedSpecialAt.pop();
            }
            if (this._pendingSpecial && this._pendingSpecial.traceEntry === this._lastIntentEntry) {
              this._pendingSpecial.confirmed = true;
              this._pendingSpecial = null;
            }
          }
        } else if (dmgDealt > 0) {
          rec.hits++;
        }
      }
    }

    if (dmgDealt > 0) {
      this.whiffStreak = 0;
    } else if (isCustom && !isPassive) {
      this.whiffStreak++;
    }

    let createdIntentEntry = null;
    if (isCustom && tag) {
      this.branchCounts[tag] = (this.branchCounts[tag] || 0) + 1;
      if (!isPassive) {
        if (this._lastIntentEntry) this._finalizeIntentEntry(this._lastIntentEntry);
        const prev = this._lastIntentEntry;
        const rec = this._ensureBranchStat(tag);
        rec.uses++;
        this._lastActiveBranch = { tag, ts: nowMs };
        createdIntentEntry = {
          tSec: Number(((this._roundStartMs !== null ? Math.max(0, nowMs - this._roundStartMs) : 0) / 1000).toFixed(1)),
          ts: nowMs,
          tag,
          action: action || tag,
          dist: vision?.distance || null,
          dx: vision?.dx ?? null,
          p1Air: Boolean(vision?.p1Airborne),
          p1YRel: vision?.p1YRel ?? 0,
          p1Back: Boolean(vision?.p1BackTurned),
          p2Corner: Boolean(vision?.p2Cornered),
          ramExec: action && String(action).startsWith("special:") ? "pending" : "macro",
          dmgDealt: 0,
          dmgTaken: 0,
          p1AirAfter: false,
          airWhiff: false,
          prevTag: prev ? prev.tag : null,
          dtPrevMs: prev ? Math.round(nowMs - prev.ts) : null,
          _hitCounted: false,
          _finalized: false
        };
        this.intentTrace.push(createdIntentEntry);
        if (this.intentTrace.length > 48) this.intentTrace.shift();
        this._lastIntentEntry = createdIntentEntry;
      }
    }

    this._propWindow.push({
      ts: nowMs,
      tag: tag || null,
      isCustom: Boolean(isCustom),
      isPassive: Boolean(isPassive),
      dmgDealt,
      dmgTaken
    });

    const cutoff = nowMs - PROP_WINDOW_MS;
    while (this._propWindow.length > 120 || (this._propWindow.length > 0 && this._propWindow[0].ts < cutoff)) {
      this._propWindow.shift();
    }

    let actions3s = 0;
    let dmgDealt3s = 0;
    let dmgTaken3s = 0;
    const branchCounts3s = {};
    for (const item of this._propWindow) {
      dmgDealt3s += item.dmgDealt;
      dmgTaken3s += item.dmgTaken;
      if (item.isCustom && !item.isPassive) {
        actions3s++;
        if (item.tag) branchCounts3s[item.tag] = (branchCounts3s[item.tag] || 0) + 1;
      }
    }

    const dropCutoff = nowMs - SPECIAL_DROP_WINDOW_MS;
    while (this._recentDroppedSpecialAt.length > 0 && this._recentDroppedSpecialAt[0] < dropCutoff) {
      this._recentDroppedSpecialAt.shift();
    }

    const muscleNumb = Boolean(
      (actions3s >= 6 && dmgDealt3s === 0) ||
      (actions3s >= 4 && dmgDealt3s === 0 && dmgTaken3s >= 15) ||
      this.whiffStreak >= 8 ||
      this._recentDroppedSpecialAt.length >= 3
    );

    const topBranches = Object.entries(this.branchCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([k, count]) => ({ tag: k, count }));

    const branchStats = this._formatBranchStats();
    const recentIntents = this._formatRecentIntents(16);

    this._lastPropSnapshot = {
      actions3s,
      dmgDealt3s,
      dmgTaken3s,
      whiffStreak: this.whiffStreak,
      muscleNumb,
      specialAttempts: this.specialAttempts,
      specialConfirmed: this.specialConfirmed,
      droppedSpecials: this.droppedSpecials,
      specialExecRate:
        this.specialAttempts > 0 ? Math.round((this.specialConfirmed / this.specialAttempts) * 100) : null,
      branchCounts3s,
      topBranches,
      branchStats,
      recentIntents
    };
    return createdIntentEntry;
  }

  evaluate(vision, tel, fighterMeta = {}, nowMs = Date.now()) {
    if (!this.isActive()) return null;

    const modeNow = vision.sessionMode || "fighting_2p";
    const isFighting = modeNow === "fighting_2p" || modeNow === "tower_solo";
    if (isFighting && this.fighter && fighterMeta.p2Id && fighterMeta.p2Id !== this.fighter) {
      this.fallbacks++;
      return null;
    }

    if (this._roundStartMs === null) this._roundStartMs = nowMs;
    const roundMs = Math.max(0, nowMs - this._roundStartMs);
    this.observeFrame(vision, nowMs);
    const perceived = this._samplePerceivedOpponent(vision, nowMs);

    const specials = Array.isArray(fighterMeta.specials) ? fighterMeta.specials : [];
    const specialSet = new Set(specials);
    const combos = Array.isArray(fighterMeta.combos) ? fighterMeta.combos : [];
    const comboKeys = combos.map((c) => c.key).filter(Boolean);
    const comboSet = new Set(comboKeys);
    const cdReady = (key, ms) => {
      const k = String(key || "");
      const last = this._cooldowns[k];
      return last === undefined || nowMs - last >= Number(ms || 0);
    };
    const cdMark = (key) => {
      this._cooldowns[String(key || "")] = nowMs;
    };
    const takeCd = (key, ms) => {
      if (!cdReady(key, ms)) return false;
      cdMark(key);
      return true;
    };

    const p2Airborne = Boolean(vision.p2Airborne);
    const p2Hitstun = Boolean(vision.p2ActionInfo?.isHitstun);

    const helpers = {
      pick: (arr) => (Array.isArray(arr) && arr.length ? arr[Math.floor(Math.random() * arr.length)] : null),
      chance: (p) => Math.random() < Number(p),
      clamp: (x, lo, hi) => clampNum(x, lo, hi, lo),
      hasSpecial: (key) => specialSet.has(key),
      hasCombo: (key) => (key ? comboSet.has(key) : combos.length > 0),
      canAct: !p2Hitstun && !p2Airborne,
      cd: cdReady,
      cdReady,
      cdMark,
      takeCd,
      specials,
      combos: comboKeys,
      macros: BUILTIN_MACROS,
      humanMinDelayMs: HUMAN_MIN_DECISION_MS,
      mirrorAction: (opts = null) =>
        typeof fighterMeta.mirrorActionFn === "function" ? fighterMeta.mirrorActionFn(safeVision, opts) : null
    };

    const safeVision = {
      p1Fighter: fighterMeta.p1Id || null,
      p2Fighter: fighterMeta.p2Id || null,
      p1Hp: vision.p1Hp,
      p2Hp: vision.p2Hp,
      p1DeltaHp: vision.p1DeltaHp || 0,
      p2DeltaHp: vision.p2DeltaHp || 0,
      p1Wins: vision.p1Wins || 0,
      p2Wins: vision.p2Wins || 0,
      mercyDone: Boolean(vision.mercyDone),
      distance: vision.distance,
      dx: vision.dx ?? null,
      dxDelta: vision.dxDelta ?? 0,
      p1X: vision.p1X,
      p2X: vision.p2X,
      p1WorldX: vision.p1WorldX ?? null,
      p2WorldX: vision.p2WorldX ?? null,
      p1Vx: perceived.p1Vx,
      p1Vy: perceived.p1Vy,
      p2Vx: vision.p2Vx || 0,
      p2Vy: vision.p2Vy || 0,
      p1YRel: vision.p1YRel ?? 0,
      p2YRel: vision.p2YRel ?? 0,
      p1Cornered: Boolean(vision.p1Cornered),
      p2Cornered: Boolean(vision.p2Cornered),
      p1Airborne: perceived.p1Airborne,
      p2Airborne,
      p1SitDuck: perceived.p1SitDuck,
      p2SitDuck: Boolean(vision.p2SitDuck),
      p1Crouching: perceived.p1Crouching,
      p1ActionMs: perceived.p1ActionMs,
      p1RecentProjectileMs: perceived.p1RecentProjectileMs,
      p2Hitstun,
      p2FacesLeft: Boolean(vision.p2FacesLeft),
      p1FacesLeft: perceived.p1FacesLeft,
      p2FacesLeftActual: vision.p2FacesLeftActual !== undefined ? Boolean(vision.p2FacesLeftActual) : Boolean(vision.p2FacesLeft),
      p1FacingMe: perceived.p1FacingMe,
      p1BackTurned: perceived.p1BackTurned,
      p2FacingP1: vision.p2FacingP1 !== false,
      p1Motion: perceived.p1Motion,
      p2Motion: vision.p2Motion || 0,
      p1Action: perceived.p1Action,
      p1ActionInfo: perceived.p1ActionInfo,
      p2Action: vision.p2Action || 0,
      p2ActionInfo: vision.p2ActionInfo || null,
      ramActive: Boolean(vision.ramActive),
      ramScreen: vision.ramScreen || null,
      ramCustom: vision.ramCustom || null,
      p1Pad: vision.p1Pad || tel?.p1Pad || null,
      sessionMode: vision.sessionMode || "fighting_2p",
      inMatch: Boolean(vision.inMatch),
      phase: vision.phase || "OUT_OF_MATCH",
      system: vision.system || null,
      romName: vision.romName || null,
      perceptualLagMs: this.perceptualLagMs,
      whiffStreak: this.whiffStreak,
      muscleNumb: Boolean(this._lastPropSnapshot?.muscleNumb),
      lastMoveWhiffed: Boolean(this._lastIntentEntry && this._lastIntentEntry.dmgDealt === 0 && this.whiffStreak > 0),
      lastMoveTag: this._lastIntentEntry?.tag || this.lastTag || null,
      proprioception: {
        whiffStreak: this.whiffStreak,
        muscleNumb: Boolean(this._lastPropSnapshot?.muscleNumb),
        dmgDealt3s: this._lastPropSnapshot?.dmgDealt3s || 0,
        dmgTaken3s: this._lastPropSnapshot?.dmgTaken3s || 0,
        specialExecRate: this._lastPropSnapshot?.specialExecRate ?? null
      },
      agreements: fighterMeta.agreements || null,
      p1Habits3s: fighterMeta.p1Habits3s || null,
      p1Pattern: fighterMeta.p1Pattern || null,
      ring1Signal: fighterMeta.ring1Signal || null,
      ring1Vision: fighterMeta.ring1Vision || null,
      mirror: fighterMeta.mirrorProfile || null,
      opponentMirror: fighterMeta.opponentMirror || null,
      mirrorMode: fighterMeta.mirrorMode || "blend",
      nowMs,
      roundMs
    };

    const safeFighter = {
      p1Id: fighterMeta.p1Id || null,
      p1Name: fighterMeta.p1Name || null,
      p2Id: fighterMeta.p2Id || null,
      p2Name: fighterMeta.p2Name || null,
      specials,
      combos: comboKeys,
      p1Pattern: fighterMeta.p1Pattern || null,
      ring1Signal: fighterMeta.ring1Signal || null,
      ring1Vision: fighterMeta.ring1Vision || null
    };

    this.ticks++;
    this.mem.ticks = this.ticks;
    this.mem.roundTicks = (this.mem.roundTicks || 0) + 1;
    this.mem.roundMs = roundMs;
    if (!this.mem.stance) this.mem.stance = this.stance || "default";

    try {
      const raw = this.fn(
        safeVision,
        tel || null,
        safeFighter,
        this.mem,
        helpers,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined
      );

      if (raw && typeof raw.then === "function") {
        throw new Error("Policy decide() must be synchronous (returned a Promise)");
      }
      this.consecutiveErrors = 0;

      if (typeof this.mem.stance === "string" && this.mem.stance.trim()) {
        this.stance = this.mem.stance.trim().slice(0, 40);
      }

      if (raw === null || raw === undefined) {
        this.fallbacks++;
        this._recordProprioception({
          nowMs,
          p1Hp: vision.p1Hp,
          p2Hp: vision.p2Hp,
          tag: null,
          isCustom: false,
          isPassive: true
        });
        return null;
      }

      if (typeof raw === "string") {
        const action = raw.trim();
        if (!action) {
          this.fallbacks++;
          this._recordProprioception({
            nowMs,
            p1Hp: vision.p1Hp,
            p2Hp: vision.p2Hp,
            tag: null,
            isCustom: false,
            isPassive: true
          });
          return null;
        }
        const isPassive = action === "wait" || action === "idle";
        this.customActions++;
        this.lastAction = action;
        this.lastTag = action;
        const traceEntry = this._recordProprioception({
          nowMs,
          p1Hp: vision.p1Hp,
          p2Hp: vision.p2Hp,
          tag: action,
          action,
          vision,
          isCustom: true,
          isPassive
        });
        if (vision.ramActive && action.startsWith("special:")) {
          this._beginPendingSpecial(action, action.slice("special:".length), nowMs, traceEntry);
        }
        return { action, tag: action };
      }

      if (typeof raw === "object") {
        const out = {};
        if (typeof raw.action === "string" && raw.action.trim()) {
          out.action = raw.action.trim();
        }
        if (Array.isArray(raw.steps)) {
          const cleanSteps = sanitizeSteps(raw.steps);
          if (cleanSteps) out.steps = cleanSteps;
        }
        if (Array.isArray(raw.confirmSteps)) {
          const cleanConfirm = sanitizeSteps(raw.confirmSteps);
          if (cleanConfirm) out.confirmSteps = cleanConfirm;
        }
        if (Array.isArray(raw.onBlockSteps)) {
          const cleanBlock = sanitizeSteps(raw.onBlockSteps);
          if (cleanBlock) out.onBlockSteps = cleanBlock;
        }
        if (raw.confirmWindowMs !== undefined) {
          out.confirmWindowMs = clampNum(raw.confirmWindowMs, 30, 260, 95);
        }
        if (Array.isArray(raw.rawSteps)) {
          const cleanRawSteps = sanitizeSteps(raw.rawSteps);
          if (cleanRawSteps) out.rawSteps = cleanRawSteps;
        }
        const hasHold = Array.isArray(raw.hold);
        if (hasHold) {
          out.hold = sanitizeButtonList(raw.hold);
        }
        if (Array.isArray(raw.tap) || (typeof raw.tap === "string" && raw.tap.trim())) {
          const cleanTap = sanitizeButtonList(Array.isArray(raw.tap) ? raw.tap : [raw.tap]);
          if (cleanTap.length) {
            out.tap = cleanTap;
            out.tapMs = clampNum(raw.tapMs, 35, 300, 75);
          }
        }
        if (raw.nextDelayMs !== undefined) {
          const minDelay = isFighting ? HUMAN_MIN_DECISION_MS : 50;
          out.nextDelayMs = clampNum(raw.nextDelayMs, minDelay, HUMAN_MAX_DECISION_MS, null);
        }
        if (typeof raw.finisher === "string" && VALID_FINISHERS.has(raw.finisher.toLowerCase())) {
          out.finisher = raw.finisher.toLowerCase();
        }
        if (typeof raw.mood === "string" && raw.mood.trim()) {
          const mLow = raw.mood.trim().toLowerCase();
          const mapped = VALID_MOODS.has(mLow) ? mLow : MOOD_ALIASES[mLow] || null;
          if (mapped) out.mood = mapped;
        }
        if (typeof raw.tag === "string" && raw.tag.trim()) {
          out.tag = raw.tag.trim().slice(0, 48);
        }
        if (
          !out.action &&
          !out.steps &&
          !out.rawSteps &&
          !hasHold &&
          !out.tap &&
          !out.finisher &&
          out.nextDelayMs === undefined
        ) {
          this.fallbacks++;
          this._recordProprioception({
            nowMs,
            p1Hp: vision.p1Hp,
            p2Hp: vision.p2Hp,
            tag: null,
            isCustom: false,
            isPassive: true
          });
          return null;
        }
        const resolvedAction =
          out.action ||
          (out.steps ? "custom_steps" : out.rawSteps ? "raw_steps" : out.tap ? `tap:${out.tap.join("+")}` : hasHold ? `hold:${out.hold.join("+") || "none"}` : out.finisher || "pace");
        const resolvedTag = out.tag || resolvedAction;
        const isPassive =
          !isFighting ||
          resolvedAction === "wait" ||
          resolvedAction === "idle" ||
          resolvedAction === "pace" ||
          (hasHold && !out.tap && !out.steps && !out.rawSteps && !out.action);
        this.customActions++;
        this.lastAction = resolvedAction;
        this.lastTag = resolvedTag;
        const traceEntry = this._recordProprioception({
          nowMs,
          p1Hp: vision.p1Hp,
          p2Hp: vision.p2Hp,
          tag: resolvedTag,
          action: resolvedAction,
          vision,
          isCustom: true,
          isPassive
        });
        if (vision.ramActive && out.action && out.action.startsWith("special:")) {
          this._beginPendingSpecial(resolvedTag, out.action.slice("special:".length), nowMs, traceEntry);
        }
        return out;
      }

      this.fallbacks++;
      return null;
    } catch (err) {
      this.errorCount++;
      this.consecutiveErrors++;
      this.lastError = `Runtime error: ${err?.message || String(err)}`;
      this.fallbacks++;
      return null;
    }
  }

  getStatus() {
    return {
      active: this.active,
      disabledByErrors: this.active && this.consecutiveErrors >= 5,
      id: this.id,
      name: this.name || null,
      archetype: this.archetype || null,
      gameplan: this.gameplan || null,
      secret: this.secret,
      intent: this.intent || null,
      voiceMask: this.voiceMask || null,
      fighter: this.fighter,
      mode: this.mode || null,
      fallbackMode: this.fallbackMode || "reflex",
      alwaysOn: Boolean(this.alwaysOn),
      sourceKind: this.sourceKind || null,
      stance: this.mem?.stance || this.stance || "default",
      stances: this.stances,
      roundsRemaining: this.roundsRemaining,
      humanFloorMs: HUMAN_MIN_DECISION_MS,
      perceptualLagMs: this.perceptualLagMs,
      ticks: this.ticks,
      customActions: this.customActions,
      fallbacks: this.fallbacks,
      errorCount: this.errorCount,
      lastError: this.lastError,
      lastAction: this.lastAction,
      lastTag: this.lastTag,
      proprioception: { ...this._lastPropSnapshot },
      armedAt: this.armedAt || null
    };
  }
}
