// Voluntary Live Agreements ("Договорённости") Engine (v38.0)
// Pure Freehand motor-control & shared-awareness layer:
//   - ZERO hardcoded stop-word regex hijackers (the AI partner decides on its own!)
//   - ZERO Truth Gate / speech censorship (the AI partner stays 100% free to speak, bluff, or realize mistakes itself!)
//   - Gives the AI partner real, durable physical controller primitives ("put controller down until I pick it back up",
//     noFinishers, noSpecials, noThrows, noSweeps, noBlock, noAttack, letP1Finish, custom note) synced across
//     Tier 0 (PartnerBrain / PolicyRuntime / FinisherEngine), Tier 1 (Fast Sensory), Tier 2 (Prefrontal), and the HUD.

const RULE_KEYS = [
  "noFinishers",
  "noSpecials",
  "noThrows",
  "noSweeps",
  "noBlock",
  "noAttack",
  "letP1Finish"
];

function createEmptyAgreements() {
  return {
    holdStill: {
      active: false,
      guard: false,
      indefinite: false,
      untilMs: null,
      sinceMs: null
    },
    noFinishers: false,
    noSpecials: false,
    noThrows: false,
    noSweeps: false,
    noBlock: false,
    noAttack: false,
    letP1Finish: false,
    note: "",
    updatedBy: null,
    updatedAt: null,
    version: 1
  };
}

class AgreementsStore {
  constructor() {
    this.state = createEmptyAgreements();
  }

  _expireIfNeeded(nowMs = Date.now()) {
    const hs = this.state.holdStill;
    if (hs.active && !hs.indefinite && hs.untilMs && nowMs >= hs.untilMs) {
      hs.active = false;
      hs.guard = false;
      hs.untilMs = null;
      hs.sinceMs = null;
      this.state.version++;
      this.state.updatedAt = new Date(nowMs).toISOString();
      return true;
    }
    return false;
  }

  getSnapshot(nowMs = Date.now()) {
    this._expireIfNeeded(nowMs);
    const s = this.state;
    const hs = s.holdStill;
    const remainingSec =
      hs.active && !hs.indefinite && hs.untilMs
        ? Math.max(0, Math.ceil((hs.untilMs - nowMs) / 1000))
        : null;
    const activeFlags = [];
    if (hs.active) {
      activeFlags.push(hs.guard ? "hold_still_guard" : "hold_still");
    }
    for (const k of RULE_KEYS) {
      if (s[k]) activeFlags.push(k);
    }
    return {
      holdStill: {
        active: Boolean(hs.active),
        guard: Boolean(hs.guard),
        indefinite: Boolean(hs.indefinite),
        untilMs: hs.untilMs || null,
        sinceMs: hs.sinceMs || null,
        remainingSec
      },
      noFinishers: Boolean(s.noFinishers),
      noSpecials: Boolean(s.noSpecials),
      noThrows: Boolean(s.noThrows),
      noSweeps: Boolean(s.noSweeps),
      noBlock: Boolean(s.noBlock),
      noAttack: Boolean(s.noAttack),
      letP1Finish: Boolean(s.letP1Finish),
      note: s.note || "",
      activeFlags,
      hasAnyActive: activeFlags.length > 0 || Boolean(s.note),
      updatedBy: s.updatedBy,
      updatedAt: s.updatedAt,
      version: s.version
    };
  }

  update(patch = {}, { by = "agent", nowMs = Date.now() } = {}) {
    this._expireIfNeeded(nowMs);
    const s = this.state;
    const changedKeys = [];

    if (patch.clear === true || patch.clear === "all" || (Array.isArray(patch.clear) && patch.clear.includes("all"))) {
      const hadAny = this.getSnapshot(nowMs).hasAnyActive;
      const prevVer = s.version;
      this.state = createEmptyAgreements();
      this.state.version = prevVer + (hadAny ? 1 : 0);
      if (hadAny) {
        this.state.updatedBy = String(by || "agent").slice(0, 32);
        this.state.updatedAt = new Date(nowMs).toISOString();
        changedKeys.push("all_cleared");
      }
      return {
        changed: changedKeys.length > 0,
        changedKeys,
        agreements: this.getSnapshot(nowMs)
      };
    }

    if (Array.isArray(patch.clear)) {
      for (const rawKey of patch.clear) {
        const k = String(rawKey || "").trim();
        if (k === "holdStill" || k === "hold_still") {
          if (s.holdStill.active) {
            s.holdStill = { active: false, guard: false, indefinite: false, untilMs: null, sinceMs: null };
            changedKeys.push("holdStill");
          }
        } else if (k === "rules") {
          for (const rk of RULE_KEYS) {
            if (s[rk]) {
              s[rk] = false;
              changedKeys.push(rk);
            }
          }
        } else if (k === "note") {
          if (s.note) {
            s.note = "";
            changedKeys.push("note");
          }
        } else if (RULE_KEYS.includes(k) && s[k]) {
          s[k] = false;
          changedKeys.push(k);
        }
      }
    }

    const setObj = patch.set && typeof patch.set === "object" ? patch.set : patch;

    if (setObj.holdStill !== undefined) {
      const hv = setObj.holdStill;
      if (hv === false || hv === null || (typeof hv === "object" && hv.active === false)) {
        if (s.holdStill.active || s.holdStill.guard) {
          s.holdStill = { active: false, guard: false, indefinite: false, untilMs: null, sinceMs: null };
          changedKeys.push("holdStill");
        }
      } else {
        const cfg = typeof hv === "object" ? hv : {};
        const dur = cfg.durationSec !== undefined && cfg.durationSec !== null ? Number(cfg.durationSec) : null;
        const indefinite =
          cfg.indefinite === true ||
          dur === null ||
          !Number.isFinite(dur) ||
          dur < 0;
        if (!indefinite && dur === 0) {
          if (s.holdStill.active) {
            s.holdStill = { active: false, guard: false, indefinite: false, untilMs: null, sinceMs: null };
            changedKeys.push("holdStill");
          }
        } else {
          const clampedSec = indefinite ? null : Math.min(600, Math.max(2, Math.round(dur)));
          s.holdStill = {
            active: true,
            guard: Boolean(cfg.guard),
            indefinite,
            untilMs: indefinite ? null : nowMs + clampedSec * 1000,
            sinceMs: nowMs
          };
          changedKeys.push("holdStill");
        }
      }
    }

    for (const rk of RULE_KEYS) {
      if (setObj[rk] !== undefined) {
        const nextVal = Boolean(setObj[rk]);
        if (s[rk] !== nextVal) {
          s[rk] = nextVal;
          changedKeys.push(rk);
        }
      }
    }

    if (typeof setObj.note === "string" || setObj.note === null) {
      const nextNote = setObj.note ? String(setObj.note).trim().slice(0, 180) : "";
      if (s.note !== nextNote) {
        s.note = nextNote;
        changedKeys.push("note");
      }
    }

    if (changedKeys.length > 0) {
      s.version++;
      s.updatedBy = String(by || "agent").slice(0, 32);
      s.updatedAt = new Date(nowMs).toISOString();
    }

    return {
      changed: changedKeys.length > 0,
      changedKeys,
      agreements: this.getSnapshot(nowMs)
    };
  }
}

module.exports = {
  RULE_KEYS,
  createEmptyAgreements,
  AgreementsStore
};
