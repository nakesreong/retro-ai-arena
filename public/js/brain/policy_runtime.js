// Freehand Programmable Cerebellum Runtime for Retro AI Arena (v25)
// Compiles and executes hot-loaded pure JS combat policies authored on the fly by Tier 2 Prefrontal.
// Zero DOM / zero network / zero eval access; any runtime error falls back cleanly to baseline Cerebellum
// and reports `lastError` back to Prefrontal for 1-turn self-repair.

export const BUILTIN_MACROS = Object.freeze([
  "uppercut",
  "crouch_punish",
  "block_counter",
  "pressure_chain",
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

const VALID_FINISHERS = new Set(["fatality", "friendship", "babality", "animality", "stage", "auto"]);
const VALID_BUTTONS = new Set([
  "UP", "DOWN", "LEFT", "RIGHT", "FWD", "BACK",
  "HP", "LP", "HK", "LK", "BLK", "RUN"
]);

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
    const step = {
      hold,
      ms: clampNum(s.ms, 30, 450, 75)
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

function compilePolicySource(rawCode) {
  const code = String(rawCode || "").trim();
  if (!code) throw new Error("Empty policy code");
  if (code.length > 16000) throw new Error("Policy code exceeds 16KB limit");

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
  if (/^(?:async\s+)?function\s+decide\b/.test(cleaned)) {
    body = `"use strict";\n${cleaned}\nreturn decide(v, tel, fighter, mem, helpers);`;
  } else if (/^(?:const|let|var)\s+decide\s*=/.test(cleaned)) {
    body = `"use strict";\n${cleaned}\nreturn decide(v, tel, fighter, mem, helpers);`;
  } else if (/^(?:async\s+)?function\s*\(/.test(cleaned) || /^(?:async\s+)?(?:\([^)]*\)|[a-zA-Z_$][\w$]*)\s*=>/.test(cleaned)) {
    body = `"use strict";\nconst __decide = (${cleaned});\nreturn __decide(v, tel, fighter, mem, helpers);`;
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
    this.secret = true;
    this.fighter = null;
    this.ttlRounds = null;
    this.roundsRemaining = null;
    this.armedAt = 0;
    this.fn = null;
    this.mem = { ticks: 0, round: 1, roundTicks: 0 };
    this.ticks = 0;
    this.customActions = 0;
    this.fallbacks = 0;
    this.errorCount = 0;
    this.consecutiveErrors = 0;
    this.lastError = null;
    this.lastAction = null;
  }

  load(spec = {}) {
    const id = String(spec.id || `pol_${Date.now()}`);
    const name = String(spec.name || "Live Policy").trim().slice(0, 80);
    const intent = String(spec.intent || "").trim().slice(0, 320);
    const secret = spec.secret !== undefined ? Boolean(spec.secret) : true;
    const fighter = spec.fighter ? String(spec.fighter).trim().toLowerCase() : null;
    const ttl = Number(spec.ttlRounds);
    const ttlRounds = Number.isFinite(ttl) && ttl > 0 ? Math.min(20, Math.round(ttl)) : null;

    try {
      const fn = compilePolicySource(spec.code);
      this.active = true;
      this.id = id;
      this.name = name;
      this.intent = intent;
      this.secret = secret;
      this.fighter = fighter;
      this.ttlRounds = ttlRounds;
      this.roundsRemaining = ttlRounds;
      this.armedAt = Date.now();
      this.fn = fn;
      this.mem = { ticks: 0, round: 1, roundTicks: 0 };
      this.ticks = 0;
      this.customActions = 0;
      this.fallbacks = 0;
      this.errorCount = 0;
      this.consecutiveErrors = 0;
      this.lastError = null;
      this.lastAction = null;
      return { ok: true, status: this.getStatus() };
    } catch (err) {
      this.lastError = `Compile error: ${err?.message || String(err)}`;
      this.errorCount++;
      return { ok: false, error: this.lastError, status: this.getStatus() };
    }
  }

  isActive() {
    return Boolean(this.active && this.fn && this.consecutiveErrors < 5);
  }

  onRoundReset(isNewMatch = false) {
    if (!this.active) return false;
    this.mem.round = isNewMatch ? 1 : (this.mem.round || 0) + 1;
    this.mem.roundTicks = 0;
    if (this.roundsRemaining !== null && !isNewMatch) {
      this.roundsRemaining--;
      if (this.roundsRemaining <= 0) {
        this.clear();
        return true; // expired
      }
    }
    return false;
  }

  evaluate(vision, tel, fighterMeta = {}) {
    if (!this.isActive()) return null;

    // Optional fighter scope: if policy targets a specific fighter (e.g. "ermac") and P2 switched away, fall back cleanly
    if (this.fighter && fighterMeta.p2Id && fighterMeta.p2Id !== this.fighter) {
      this.fallbacks++;
      return null;
    }

    const specials = Array.isArray(fighterMeta.specials) ? fighterMeta.specials : [];
    const specialSet = new Set(specials);
    const helpers = {
      pick: (arr) => (Array.isArray(arr) && arr.length ? arr[Math.floor(Math.random() * arr.length)] : null),
      chance: (p) => Math.random() < Number(p),
      clamp: (x, lo, hi) => clampNum(x, lo, hi, lo),
      hasSpecial: (key) => specialSet.has(key),
      specials,
      macros: BUILTIN_MACROS
    };

    const safeVision = {
      p1Hp: vision.p1Hp,
      p2Hp: vision.p2Hp,
      p1DeltaHp: vision.p1DeltaHp || 0,
      p2DeltaHp: vision.p2DeltaHp || 0,
      p1Wins: vision.p1Wins || 0,
      p2Wins: vision.p2Wins || 0,
      distance: vision.distance,
      dx: vision.dx ?? null,
      p1X: vision.p1X,
      p2X: vision.p2X,
      p1Airborne: Boolean(vision.p1Airborne),
      p2FacesLeft: Boolean(vision.p2FacesLeft),
      p1Motion: vision.p1Motion || 0,
      p2Motion: vision.p2Motion || 0,
      p1Action: vision.p1Action || 0,
      p1ActionInfo: vision.p1ActionInfo || null,
      p2ActionInfo: vision.p2ActionInfo || null,
      ramActive: Boolean(vision.ramActive)
    };

    const safeFighter = {
      p1Id: fighterMeta.p1Id || null,
      p1Name: fighterMeta.p1Name || null,
      p2Id: fighterMeta.p2Id || null,
      p2Name: fighterMeta.p2Name || null,
      specials
    };

    this.ticks++;
    this.mem.ticks = this.ticks;
    this.mem.roundTicks = (this.mem.roundTicks || 0) + 1;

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

      if (raw === null || raw === undefined) {
        this.fallbacks++;
        return null;
      }

      if (typeof raw === "string") {
        const action = raw.trim();
        if (!action) {
          this.fallbacks++;
          return null;
        }
        this.customActions++;
        this.lastAction = action;
        return { action };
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
        if (raw.nextDelayMs !== undefined) {
          out.nextDelayMs = clampNum(raw.nextDelayMs, 35, 650, null);
        }
        if (typeof raw.finisher === "string" && VALID_FINISHERS.has(raw.finisher.toLowerCase())) {
          out.finisher = raw.finisher.toLowerCase();
        }
        if (typeof raw.mood === "string" && raw.mood.trim()) {
          out.mood = raw.mood.trim();
        }
        if (!out.action && !out.steps && !out.finisher && out.nextDelayMs === undefined) {
          this.fallbacks++;
          return null;
        }
        this.customActions++;
        this.lastAction = out.action || (out.steps ? "custom_steps" : out.finisher || "pace");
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
      secret: this.secret,
      intent: this.intent || null,
      fighter: this.fighter,
      roundsRemaining: this.roundsRemaining,
      ticks: this.ticks,
      customActions: this.customActions,
      fallbacks: this.fallbacks,
      errorCount: this.errorCount,
      lastError: this.lastError,
      lastAction: this.lastAction,
      armedAt: this.armedAt || null
    };
  }
}
