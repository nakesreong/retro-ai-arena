// Player Mirror — Observational Learning & Live Style Playback Module (v38.5)
// Observes how the human player (1P) actually fights with each character in real time,
// summarizes contextual action habits, 2-step motifs, tempo, block budget & ROI per round,
// and reproduces the generalized playstyle live on Controller 2 (under Human Neurobiology Floor >= 110ms).
// Zero DOM / zero network / zero LLM token cost — pure ES module testable directly in Node.js.

import { HUMAN_MIN_DECISION_MS } from "./policy_runtime.js";

export const VALID_MIRROR_MODES = Object.freeze(["off", "blend", "imitate"]);

const GENERIC_FALLBACK_KEYS = new Set([
  "sweep",
  "uppercut",
  "projectile_down_fwd_lp",
  "hat_or_back_fwd_lp",
  "spear_back_back_lp",
  "net_or_dash_lk",
  "shadow_toss_fwd_fwd_hp",
  "teleport_down_up"
]);

function isMeleeSpecial(key) {
  return typeof key === "string" && /(shred|chop|choke|gotcha|grab|slam|shock|throw|baton|uppercut|spin|bike|dash|drop|bite|claw|knee|elbow)/i.test(key);
}

function isZoneOnlySpecial(key) {
  return typeof key === "string" && /(clone|bubble|cloud|grenade|bomb|saw|rocket|trap)/i.test(key);
}

function isStunStarterSpecial(key) {
  return typeof key === "string" && /(spear|net|freeze|bubble|spin|cloud|slam|scream|clone)/i.test(key);
}

export const MIRROR_CONTEXTS = Object.freeze([
  "close_neutral",
  "close_vs_attack",
  "close_vs_block",
  "close_punish",
  "mid_neutral",
  "mid_vs_threat",
  "far_neutral",
  "vs_air",
  "cornered"
]);

function clamp(v, lo, hi) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo;
}

function normFighterId(id) {
  return String(id || "").trim().toLowerCase().replace(/[\s-]+/g, "_").slice(0, 40) || null;
}

function isAggressiveAction(action) {
  if (!action) return false;
  return (
    action === "strike_high" ||
    action === "strike_low" ||
    action === "sweep" ||
    action === "uppercut" ||
    action === "jump_in_kick" ||
    action === "special_proj" ||
    action === "special_move" ||
    action.startsWith("special:")
  );
}

// Classify the tactical situation from Player 1's perspective (for observation)
export function classifyP1Context(vision) {
  const dx = Number.isFinite(vision?.dx) ? Math.abs(vision.dx) : vision?.distance === "close" ? 56 : vision?.distance === "far" ? 200 : 120;
  const p2Act = vision?.p2ActionInfo || {};
  const p2Threat = Boolean(p2Act.isAttacking || p2Act.isSpecial || p2Act.isProjectile || p2Act.isSweep || p2Act.isUppercut);
  const p2Vulnerable = Boolean(p2Act.isHitstun || vision?.p2SitDuck || vision?.p2FacingP1 === false);

  if (vision?.p1Cornered && dx <= 118) return "cornered";
  if (vision?.p2Airborne && dx <= 150) return "vs_air";
  if (vision?.distance === "close" || dx < 76) {
    if (p2Vulnerable) return "close_punish";
    if (p2Act.isBlocking) return "close_vs_block";
    if (p2Threat) return "close_vs_attack";
    return "close_neutral";
  }
  if (vision?.distance === "mid" || dx <= 168) {
    if (p2Threat) return "mid_vs_threat";
    return "mid_neutral";
  }
  return "far_neutral";
}

// Classify the exact symmetric tactical situation from Player 2's perspective (for playback)
export function classifyP2Context(vision) {
  const dx = Number.isFinite(vision?.dx) ? Math.abs(vision.dx) : vision?.distance === "close" ? 56 : vision?.distance === "far" ? 200 : 120;
  const p1Act = vision?.p1ActionInfo || {};
  const p1Facing = vision?.p1FacingMe !== false;
  const projLive =
    vision?.p1RecentProjectileMs !== null &&
    vision?.p1RecentProjectileMs !== undefined &&
    vision.p1RecentProjectileMs < 520 &&
    p1Facing;
  const p1Threat = Boolean(
    p1Facing && (p1Act.isAttacking || p1Act.isSpecial || p1Act.isProjectile || p1Act.isSweep || p1Act.isUppercut || projLive)
  );
  const p1Vulnerable = Boolean(p1Act.isHitstun || vision?.p1SitDuck || vision?.p1BackTurned);

  if (vision?.p2Cornered && dx <= 118) return "cornered";
  if (vision?.p1Airborne && p1Facing && dx <= 150) return "vs_air";
  if (vision?.distance === "close" || dx < 76) {
    if (p1Vulnerable) return "close_punish";
    if (p1Act.isBlocking) return "close_vs_block";
    if (p1Threat) return "close_vs_attack";
    return "close_neutral";
  }
  if (vision?.distance === "mid" || dx <= 168) {
    if (p1Threat) return "mid_vs_threat";
    return "mid_neutral";
  }
  return "far_neutral";
}

/**
 * Tier 0 Real-Time Observer: watches Player 1's live behavior in PvP rounds and distills
 * contextual decisions, 2-step motifs, tempo, block ratio, and damage ROI per fighter.
 */
export class PlayerBehaviorObserver {
  constructor() {
    this.reset();
  }

  reset() {
    this.active = false;
    this.fighterId = null;
    this.opponentId = null;
    this.roundStartedAt = 0;
    this.totalTicks = 0;
    this.blockTicks = 0;
    this.forwardTicks = 0;
    this.backTicks = 0;
    this.airTicks = 0;
    this.closeTicks = 0;
    this.midTicks = 0;
    this.farTicks = 0;

    this.strikeCount = 0;
    this.specialCount = 0;
    this.jumpInCount = 0;
    this.sweepCount = 0;
    this.uppercutCount = 0;

    this.attackGapSumMs = 0;
    this.attackGapCount = 0;
    this.lastAttackAt = 0;
    this.curBurstLen = 0;
    this.burstSum = 0;
    this.burstCount = 0;
    this.maxBurstLen = 0;

    this.openingActions = [];
    this.contexts = {}; // ctx -> { action -> { uses, hits, dmgDealt, dmgTaken } }
    this.motifs = {};   // "a->b" -> { from, to, uses, hits, dmgDealt, dmgTaken }
    this.specials = {}; // specialKey -> { uses, hits, dmgDealt, dmgTaken }

    this._lastRecordedAction = null;
    this._lastRecordedAt = 0;
    this._lastActionRef = null; // { ctx, action, specialKey, ts, hitCounted }
    this._lastMotifRef = null;  // { key, ts, hitCounted }
    this._seenSpecialSig = null;
    this._lastP1Hp = null;
    this._lastP2Hp = null;
  }

  startRound({ p1Fighter = null, p2Fighter = null } = {}, nowMs = Date.now()) {
    this.reset();
    this.active = true;
    this.fighterId = normFighterId(p1Fighter);
    this.opponentId = normFighterId(p2Fighter);
    this.roundStartedAt = nowMs;
  }

  _ensureCtxEntry(ctx, action) {
    if (!this.contexts[ctx]) this.contexts[ctx] = {};
    if (!this.contexts[ctx][action]) {
      this.contexts[ctx][action] = { uses: 0, hits: 0, dmgDealt: 0, dmgTaken: 0 };
    }
    return this.contexts[ctx][action];
  }

  _ensureMotifEntry(from, to) {
    const key = `${from}->${to}`;
    if (!this.motifs[key]) {
      this.motifs[key] = { from, to, uses: 0, hits: 0, dmgDealt: 0, dmgTaken: 0 };
    }
    return { key, rec: this.motifs[key] };
  }

  _ensureSpecialEntry(specKey) {
    if (!this.specials[specKey]) {
      this.specials[specKey] = { uses: 0, hits: 0, dmgDealt: 0, dmgTaken: 0 };
    }
    return this.specials[specKey];
  }

  _detectP1Action(vision, tel, nowMs) {
    const actInfo = vision?.p1ActionInfo || {};
    const pad = vision?.p1Pad || tel?.p1Pad || null;
    const dx = Number.isFinite(vision?.dx) ? Math.abs(vision.dx) : 120;
    const dxDelta = Number(vision?.dxDelta || 0);
    const p1FacesRight = vision?.p2FacesLeft !== false;
    const holdingFwd = Boolean(pad && (p1FacesRight ? pad.right : pad.left));
    const holdingBack = Boolean(pad && (p1FacesRight ? pad.left : pad.right));

    // 1. Fresh named special move from CombatTelemetry (RAM-verified or fighter movelist match)
    const specialsSeen = Array.isArray(tel?.p1SpecialsSeen) ? tel.p1SpecialsSeen : [];
    const latestSp = specialsSeen.length ? specialsSeen[specialsSeen.length - 1] : null;
    if (latestSp && latestSp.key) {
      const sig = `${latestSp.key}:${latestSp.at}:${latestSp.ramAction || ""}`;
      const isGeneric =
        Boolean(latestSp.generic) ||
        GENERIC_FALLBACK_KEYS.has(String(latestSp.key)) ||
        String(latestSp.key).startsWith("ram_act_");
      if (sig !== this._seenSpecialSig) {
        this._seenSpecialSig = sig;
        if (!isGeneric) {
          return { action: `special:${latestSp.key}`, specialKey: latestSp.key };
        }
      }
    }

    // 2. Direct RAM action classification
    if (actInfo.isHitstun || actInfo.isFinisher) return null;
    if (actInfo.isUppercut) return { action: "uppercut", specialKey: null };
    if (actInfo.isSweep) return { action: "sweep", specialKey: null };
    if (actInfo.isProjectile) return { action: "special_proj", specialKey: null };
    if (actInfo.isSpecial) return { action: "special_move", specialKey: null };

    // 3. Airborne jump-in vs jump-back
    if (vision?.p1Airborne) {
      const advancing = holdingFwd || dxDelta <= -2 || (dx <= 145 && !holdingBack);
      return { action: advancing ? "jump_in_kick" : "jump_back", specialKey: null };
    }

    // 4. Blocking
    if (actInfo.isLowBlock || (actInfo.isBlocking && (actInfo.isCrouching || pad?.down))) {
      return { action: "block_crouch", specialKey: null };
    }
    if (actInfo.isBlocking || pad?.l1) {
      return { action: pad?.down ? "block_crouch" : "block_stand", specialKey: null };
    }

    // 5. Strikes (low vs standing punch/kick/dial)
    if (actInfo.isLowAttack) return { action: "strike_low", specialKey: null };
    if (actInfo.isNormalAttack || (actInfo.isAttacking && !actInfo.isSpecial)) {
      return { action: pad?.down ? "strike_low" : "strike_high", specialKey: null };
    }
    if (pad && (pad.square || pad.cross || pad.circle || pad.triangle)) {
      return { action: pad.down ? "strike_low" : "strike_high", specialKey: null };
    }

    // 6. Footwork (forward rush vs retreat)
    if ((pad?.l2 && holdingFwd) || (holdingFwd && dx >= 68) || dxDelta <= -4) {
      return { action: "rush_forward", specialKey: null };
    }
    if (holdingBack || dxDelta >= 4) {
      return { action: "retreat", specialKey: null };
    }

    return null;
  }

  observe(vision, tel = null, ram = null, nowMs = Date.now()) {
    if (!vision?.inMatch || vision.screenStatic) return;
    // Strict PvP Human-Only Observation: never learn from arcade CPU bots or attract demos!
    if (ram?.supported) {
      if (ram.p1Human === false) return;
      if (ram.matchMode === "TOWER_P2_VS_CPU" || ram.matchMode === "ATTRACT_DEMO") return;
      if (ram.screen && ram.screen !== "FIGHTING") return;
    }

    if (!this.active) {
      this.startRound(
        { p1Fighter: vision.p1Fighter || ram?.p1FighterId, p2Fighter: vision.p2Fighter || ram?.p2FighterId },
        nowMs
      );
    }
    const fid = normFighterId(vision.p1Fighter || ram?.p1FighterId);
    if (fid) this.fighterId = fid;
    const oppId = normFighterId(vision.p2Fighter || ram?.p2FighterId);
    if (oppId) this.opponentId = oppId;

    this.totalTicks++;
    if (vision.distance === "close") this.closeTicks++;
    else if (vision.distance === "far") this.farTicks++;
    else this.midTicks++;

    const actInfo = vision.p1ActionInfo || {};
    const pad = vision.p1Pad || tel?.p1Pad || null;
    const p1FacesRight = vision.p2FacesLeft !== false;
    const holdingFwd = Boolean(pad && (p1FacesRight ? pad.right : pad.left));
    const holdingBack = Boolean(pad && (p1FacesRight ? pad.left : pad.right));

    if (actInfo.isBlocking || pad?.l1) this.blockTicks++;
    if (vision.p1Airborne) this.airTicks++;
    if (holdingFwd || (vision.dxDelta || 0) <= -3) this.forwardTicks++;
    if (holdingBack || (vision.dxDelta || 0) >= 3) this.backTicks++;

    // Attribute live damage swings to P1's recent action & 2-step motif (within 1.2s window)
    const p1Hp = Number.isFinite(vision.p1Hp) ? vision.p1Hp : this._lastP1Hp;
    const p2Hp = Number.isFinite(vision.p2Hp) ? vision.p2Hp : this._lastP2Hp;
    const dmgDealtByP1 =
      this._lastP2Hp !== null && Number.isFinite(p2Hp) && p2Hp < this._lastP2Hp
        ? this._lastP2Hp - p2Hp
        : Math.max(0, -(Number(vision.p2DeltaHp) || 0));
    const dmgTakenByP1 =
      this._lastP1Hp !== null && Number.isFinite(p1Hp) && p1Hp < this._lastP1Hp
        ? this._lastP1Hp - p1Hp
        : Math.max(0, -(Number(vision.p1DeltaHp) || 0));
    this._lastP1Hp = p1Hp;
    this._lastP2Hp = p2Hp;

    const attrWindowMs = this._lastActionRef && isStunStarterSpecial(this._lastActionRef.specialKey) ? 2200 : 1250;
    if ((dmgDealtByP1 > 0 || dmgTakenByP1 > 0) && this._lastActionRef && nowMs - this._lastActionRef.ts <= attrWindowMs) {
      const ref = this._lastActionRef;
      const ctxRec = this._ensureCtxEntry(ref.ctx, ref.action);
      ctxRec.dmgDealt += dmgDealtByP1;
      ctxRec.dmgTaken += dmgTakenByP1;
      if (dmgDealtByP1 > 0 && !ref.hitCounted) {
        ref.hitCounted = true;
        ctxRec.hits++;
      }
      if (ref.specialKey && this.specials[ref.specialKey]) {
        const spRec = this.specials[ref.specialKey];
        spRec.dmgDealt += dmgDealtByP1;
        spRec.dmgTaken += dmgTakenByP1;
        if (dmgDealtByP1 > 0 && !ref.spHitCounted) {
          ref.spHitCounted = true;
          spRec.hits++;
        }
      }
      const motifWinMs = Math.max(1350, attrWindowMs);
      if (this._lastMotifRef && nowMs - this._lastMotifRef.ts <= motifWinMs && this.motifs[this._lastMotifRef.key]) {
        const mRec = this.motifs[this._lastMotifRef.key];
        mRec.dmgDealt += dmgDealtByP1;
        mRec.dmgTaken += dmgTakenByP1;
        if (dmgDealtByP1 > 0 && !this._lastMotifRef.hitCounted) {
          this._lastMotifRef.hitCounted = true;
          mRec.hits++;
        }
      }
    }

    const detected = this._detectP1Action(vision, tel, nowMs);
    if (!detected) {
      if (this.curBurstLen > 0 && this.lastAttackAt > 0 && nowMs - this.lastAttackAt > 950) {
        this.burstSum += this.curBurstLen;
        this.burstCount++;
        if (this.curBurstLen > this.maxBurstLen) this.maxBurstLen = this.curBurstLen;
        this.curBurstLen = 0;
      }
      return;
    }

    const { action, specialKey } = detected;
    const isRepeat = action === this._lastRecordedAction;
    const isPassiveMove = action === "rush_forward" || action === "retreat" || action === "block_stand" || action === "block_crouch";
    const minRepeatGap = isPassiveMove ? 520 : 280;
    if (isRepeat && nowMs - this._lastRecordedAt < minRepeatGap) return;
    if (!isRepeat && nowMs - this._lastRecordedAt < 130) return;

    const ctx = classifyP1Context(vision);
    const ctxRec = this._ensureCtxEntry(ctx, action);
    ctxRec.uses++;

    if (specialKey) {
      this._ensureSpecialEntry(specialKey).uses++;
    }

    if (action === "strike_high" || action === "strike_low") this.strikeCount++;
    else if (action === "sweep") this.sweepCount++;
    else if (action === "uppercut") this.uppercutCount++;
    else if (action === "jump_in_kick") this.jumpInCount++;
    else if (action.startsWith("special:") || action === "special_proj" || action === "special_move") this.specialCount++;

    if (isAggressiveAction(action)) {
      if (this.lastAttackAt > 0) {
        const gap = nowMs - this.lastAttackAt;
        if (gap >= 120 && gap <= 3500) {
          this.attackGapSumMs += gap;
          this.attackGapCount++;
        }
        if (gap <= 950) {
          this.curBurstLen++;
        } else {
          if (this.curBurstLen > 0) {
            this.burstSum += this.curBurstLen;
            this.burstCount++;
            if (this.curBurstLen > this.maxBurstLen) this.maxBurstLen = this.curBurstLen;
          }
          this.curBurstLen = 1;
        }
      } else {
        this.curBurstLen = 1;
      }
      this.lastAttackAt = nowMs;
    }

    // Record opening preference (first 2 actions within first 2.6s of round)
    if (this.openingActions.length < 2 && nowMs - this.roundStartedAt <= 2600) {
      this.openingActions.push(action);
    }

    // Record 2-step behavioral motif (distinct transition from previous action within 1.65s — zero X->X self-loops!)
    if (this._lastRecordedAction && nowMs - this._lastRecordedAt <= 1650) {
      const prevAct = this._lastRecordedAction;
      if (prevAct !== action) {
        const { key, rec } = this._ensureMotifEntry(prevAct, action);
        rec.uses++;
        this._lastMotifRef = { key, ts: nowMs, hitCounted: false };
      }
    }

    this._lastRecordedAction = action;
    this._lastRecordedAt = nowMs;
    this._lastActionRef = { ctx, action, specialKey, ts: nowMs, hitCounted: false, spHitCounted: false };
  }

  finalizeRound({ winner = null, p1Hp = null, p2Hp = null, p1Fighter = null, p2Fighter = null } = {}) {
    if (!this.active || this.totalTicks < 8) {
      this.reset();
      return null;
    }
    if (this.curBurstLen > 0) {
      this.burstSum += this.curBurstLen;
      this.burstCount++;
      if (this.curBurstLen > this.maxBurstLen) this.maxBurstLen = this.curBurstLen;
      this.curBurstLen = 0;
    }

    const totalActions =
      this.strikeCount + this.specialCount + this.jumpInCount + this.sweepCount + this.uppercutCount;
    if (totalActions < 2 && Object.keys(this.contexts).length === 0) {
      this.reset();
      return null;
    }

    const fighter = normFighterId(p1Fighter || this.fighterId);
    if (!fighter) {
      this.reset();
      return null;
    }

    const payload = {
      fighter,
      opponent: normFighterId(p2Fighter || this.opponentId),
      winner: winner || null,
      p1Hp: Number.isFinite(p1Hp) ? p1Hp : this._lastP1Hp,
      p2Hp: Number.isFinite(p2Hp) ? p2Hp : this._lastP2Hp,
      ticks: {
        total: this.totalTicks,
        block: this.blockTicks,
        forward: this.forwardTicks,
        back: this.backTicks,
        air: this.airTicks,
        close: this.closeTicks,
        mid: this.midTicks,
        far: this.farTicks
      },
      counts: {
        strikes: this.strikeCount,
        specials: this.specialCount,
        jumpIns: this.jumpInCount,
        sweeps: this.sweepCount,
        uppercuts: this.uppercutCount
      },
      tempo: {
        attackGapSumMs: Math.round(this.attackGapSumMs),
        attackGapCount: this.attackGapCount,
        burstSum: this.burstSum,
        burstCount: this.burstCount,
        maxBurstLen: this.maxBurstLen
      },
      openingActions: [...this.openingActions],
      contexts: this.contexts,
      motifs: this.motifs,
      specials: this.specials
    };

    this.reset();
    return payload;
  }
}

/**
 * Tier 0 Live Imitation & Behavioral Mirroring Controller:
 * Replays the human player's generalized playstyle for the active P2 fighter
 * (either directly in "imitate" / fallback "blend" mode, or on-demand via `helpers.mirrorAction(v)`).
 */
export class PlayerMirrorController {
  constructor() {
    this.mode = "blend"; // "off" | "blend" | "imitate"
    this.p2Fighter = null;
    this.profile = null;
    this.opponentProfile = null;
    this.onRoundReset();
  }

  setMode(mode) {
    const clean = String(mode || "").trim().toLowerCase();
    if (VALID_MIRROR_MODES.includes(clean)) {
      this.mode = clean;
      return true;
    }
    return false;
  }

  setProfiles({ mode = null, p2Fighter = null, profile = null, opponentProfile = null } = {}) {
    if (mode) this.setMode(mode);
    if (p2Fighter !== undefined) this.p2Fighter = normFighterId(p2Fighter);
    if (profile !== undefined) this.profile = profile && typeof profile === "object" ? profile : null;
    if (opponentProfile !== undefined) {
      this.opponentProfile = opponentProfile && typeof opponentProfile === "object" ? opponentProfile : null;
    }
  }

  onRoundReset() {
    this._roundStartMs = null;
    this._openingStep = 0;
    this._lastAction = null;
    this._lastActionAt = 0;
    this._lastSpecialAt = 0;
    this._consecBlockTicks = 0;
    this._dialIndex = 0;
    this._lastTag = null;
    this.ticksDriven = 0;
  }

  hasUsableProfile(fighterId = null) {
    if (!this.profile) return false;
    const rounds = Number(this.profile.rounds || 0);
    const globalRounds = Number(this.profile.globalRounds || 0);
    if (rounds <= 0 && globalRounds <= 0) return false;
    if (fighterId && this.profile.fighter && this.profile.fighter !== normFighterId(fighterId) && this.profile.source !== "global_transfer") {
      return false;
    }
    return true;
  }

  getStatus() {
    return {
      mode: this.mode,
      fighter: this.profile?.fighter || this.p2Fighter || null,
      source: this.profile?.source || "empty",
      archetype: this.profile?.archetype || null,
      rounds: Number(this.profile?.rounds || 0),
      confidence: Number(this.profile?.confidence || 0),
      ticksDriven: this.ticksDriven,
      lastTag: this._lastTag || null,
      hasOpponentProfile: Boolean(this.opponentProfile && Number(this.opponentProfile.rounds || 0) > 0)
    };
  }

  _canUseAction(action, vision, fighterMeta, agreements, nowMs, maxConsecBlock) {
    if (!action) return false;
    const ag = agreements || {};
    const dx = Number.isFinite(vision?.dx) ? Math.abs(vision.dx) : 110;
    const isBlock = action === "block_stand" || action === "block_crouch";
    if (isBlock) {
      if (ag.noBlock) return false;
      if (this._consecBlockTicks >= maxConsecBlock) return false;
      return true;
    }
    if (ag.noAttack || ag.letP1Finish) {
      return action === "rush_forward" || action === "retreat";
    }
    if (action === "sweep" && (ag.noSweeps || dx > 110 || vision?.p1Airborne)) return false;
    if (action === "uppercut" && dx > 84) return false;
    if ((action === "strike_high" || action === "strike_low") && dx > 90) return false;
    if (action === "jump_in_kick" && (dx < 58 || dx > 220)) return false;
    if (action.startsWith("special:") || action === "special_proj" || action === "special_move") {
      if (ag.noSpecials) return false;
      if (nowMs - this._lastSpecialAt < 760) return false;
      const specials = Array.isArray(fighterMeta?.specials) ? fighterMeta.specials : [];
      if (!specials.length) return false;
      // v38.8 Range-Gate: NEVER fire melee specials (baraka_shred, kano_choke, jax_gotcha, etc.)
      // from mid/far screen, and don't drop slow zoning traps point-blank!
      const resolvedKey = action.startsWith("special:")
        ? (specials.includes(action.slice("special:".length)) ? action.slice("special:".length) : specials[0])
        : (this._resolveSpecialKey(action, fighterMeta, this.profile) || specials[0]);
      if (action === "special_move" && isMeleeSpecial(resolvedKey) && dx > 96) return false;
      if (isMeleeSpecial(resolvedKey) && dx > 96) return false;
      if (action === "special_proj" && isMeleeSpecial(resolvedKey)) return false;
      if (isZoneOnlySpecial(resolvedKey) && dx < 72 && vision?.p2Cornered) return false;
      return true;
    }
    return true;
  }

  _pickWeighted(candidates, rng = Math.random) {
    if (!candidates.length) return null;
    let total = 0;
    const weights = candidates.map((c) => {
      const base = Math.max(0.05, Number(c.weight || 0.2));
      const roiBonus = clamp(Number(c.avgNet || 0) / 22, -0.45, 0.85);
      const w = Math.max(0.04, base * (1 + roiBonus));
      total += w;
      return w;
    });
    let r = rng() * total;
    for (let i = 0; i < candidates.length; i++) {
      r -= weights[i];
      if (r <= 0) return candidates[i];
    }
    return candidates[candidates.length - 1];
  }

  _resolveSpecialKey(action, fighterMeta, profile) {
    const specials = Array.isArray(fighterMeta?.specials) ? fighterMeta.specials : [];
    if (!specials.length) return null;
    if (action.startsWith("special:")) {
      const req = action.slice("special:".length);
      if (specials.includes(req)) return req;
    }
    const sigs = Array.isArray(profile?.signatureSpecials) ? profile.signatureSpecials : [];
    for (const s of sigs) {
      if (s?.key && specials.includes(s.key)) return s.key;
    }
    return specials[0];
  }

  _translateToMotor(action, vision, fighterMeta, profile, nowMs) {
    const dx = Number.isFinite(vision?.dx) ? Math.abs(vision.dx) : 110;
    const style = profile?.style || {};
    const avgTempo = clamp(Number(style.avgTempoMs || 180), HUMAN_MIN_DECISION_MS, 340);
    const jitter = 0.85 + Math.random() * 0.3;
    const delayMs = Math.round(clamp(avgTempo * jitter, HUMAN_MIN_DECISION_MS, 340));
    const mood = (style.aggressionRate ?? 0.5) >= 0.55 ? "hype" : "hunter";

    if (action === "block_stand" || action === "block_crouch") {
      this._consecBlockTicks++;
      return {
        hold: action === "block_crouch" ? ["DOWN", "BLK"] : ["BLK"],
        nextDelayMs: HUMAN_MIN_DECISION_MS,
        tag: `mirror_${action}`,
        mood: "hunter"
      };
    }

    this._consecBlockTicks = 0;

    if (action === "rush_forward") {
      return {
        hold: ["FWD", "RUN"],
        nextDelayMs: HUMAN_MIN_DECISION_MS,
        tag: "mirror_rush_forward",
        mood
      };
    }
    if (action === "retreat") {
      return {
        action: "step_back",
        nextDelayMs: delayMs,
        tag: "mirror_retreat",
        mood: "hunter"
      };
    }
    if (action === "jump_back") {
      return {
        action: "jump_back",
        nextDelayMs: delayMs,
        tag: "mirror_jump_back",
        mood: "hunter"
      };
    }
    if (action === "jump_in_kick") {
      if (dx > 185) {
        return { hold: ["FWD", "RUN"], nextDelayMs: HUMAN_MIN_DECISION_MS, tag: "mirror_close_for_jump", mood };
      }
      return {
        action: "jump_in_kick",
        nextDelayMs: HUMAN_MIN_DECISION_MS,
        tag: "mirror_jump_in_kick",
        mood: "hype"
      };
    }
    if (action === "uppercut") {
      return {
        action: "uppercut",
        nextDelayMs: HUMAN_MIN_DECISION_MS,
        tag: "mirror_uppercut",
        mood: "hype",
        finisher: "fatality"
      };
    }
    if (action === "sweep") {
      return {
        action: dx > 80 ? "sweep_rush" : "sweep",
        nextDelayMs: delayMs,
        tag: "mirror_sweep",
        mood
      };
    }
    if (action === "strike_low") {
      return {
        action: dx <= 68 ? "poke_lk" : "sweep",
        nextDelayMs: HUMAN_MIN_DECISION_MS,
        tag: "mirror_strike_low",
        mood
      };
    }
    if (action === "strike_high") {
      if (dx > 78) {
        return { hold: ["FWD", "RUN"], nextDelayMs: HUMAN_MIN_DECISION_MS, tag: "mirror_step_to_strike", mood };
      }
      const combos = Array.isArray(fighterMeta?.combos)
        ? fighterMeta.combos.filter((c) => Array.isArray(c?.steps) && c.steps.length >= 2)
        : [];
      if (combos.length > 0 && Math.random() < 0.72) {
        const chosen = combos[this._dialIndex % combos.length];
        this._dialIndex++;
        return {
          steps: chosen.steps,
          nextDelayMs: HUMAN_MIN_DECISION_MS,
          tag: "mirror_dial_combo",
          mood: "hype",
          finisher: "fatality"
        };
      }
      return {
        action: Math.random() < 0.65 ? "combo" : "poke_lp",
        nextDelayMs: HUMAN_MIN_DECISION_MS,
        tag: "mirror_strike_high",
        mood: "hype",
        finisher: "fatality"
      };
    }
    if (action.startsWith("special:") || action === "special_proj" || action === "special_move") {
      const key = this._resolveSpecialKey(action, fighterMeta, profile);
      if (key) {
        this._lastSpecialAt = nowMs;
        return {
          action: `special:${key}`,
          nextDelayMs: HUMAN_MIN_DECISION_MS,
          tag: `mirror_${key}`,
          mood: "hype",
          finisher: "fatality"
        };
      }
      return {
        action: dx <= 76 ? "combo" : "jump_in_kick",
        nextDelayMs: delayMs,
        tag: "mirror_special_fallback",
        mood
      };
    }
    return null;
  }

  decide(vision, tel = null, fighterMeta = {}, nowMs = Date.now(), opts = null) {
    const profile = opts?.profile || this.profile;
    if (!profile) return null;
    const p2Airborne = Boolean(vision?.p2Airborne);
    const p2Hitstun = Boolean(vision?.p2ActionInfo?.isHitstun);
    if (p2Airborne || p2Hitstun) return null;

    if (this._roundStartMs === null) this._roundStartMs = nowMs;
    const roundMs = Math.max(0, nowMs - this._roundStartMs);
    const ag = fighterMeta?.agreements || vision?.agreements || {};
    const style = profile.style || {};
    const blockRate = clamp(Number(style.blockRate ?? 0.15), 0, 1);
    const maxConsecBlock = blockRate < 0.14 ? 2 : blockRate < 0.30 ? 4 : 7;
    const ctx = classifyP2Context(vision);
    const dx = Number.isFinite(vision?.dx) ? Math.abs(vision.dx) : 110;
    const rng = typeof opts?.rng === "function" ? opts.rng : Math.random;

    let chosenAction = null;

    // 1. Opening habit reproduction (first 2.4s, up to 2 opening actions)
    if (roundMs <= 2400 && this._openingStep < 2 && Array.isArray(profile.openingPreference) && profile.openingPreference.length > 0) {
      const openCand = profile.openingPreference[this._openingStep] || profile.openingPreference[0];
      if (openCand?.action && this._canUseAction(openCand.action, vision, fighterMeta, ag, nowMs, maxConsecBlock)) {
        chosenAction = openCand.action;
        this._openingStep++;
      }
    }

    // 2. 2-step motif continuation (chain the player's proven sequences like jump_in_kick -> strike_high; skip self-loops)
    if (!chosenAction && this._lastAction && nowMs - this._lastActionAt <= 950 && Array.isArray(profile.topMotifs)) {
      const matches = profile.topMotifs.filter(
        (m) =>
          m.from === this._lastAction &&
          m.to !== m.from &&
          Number(m.avgNet ?? 0) >= -2 &&
          this._canUseAction(m.to, vision, fighterMeta, ag, nowMs, maxConsecBlock)
      );
      if (matches.length > 0 && rng() < 0.65) {
        const picked = this._pickWeighted(
          matches.map((m) => ({ action: m.to, weight: m.uses || 1, avgNet: m.avgNet || 0 })),
          rng
        );
        if (picked) chosenAction = picked.action;
      }
    }

    // 3. Generalized situational playbook lookup
    if (!chosenAction && profile.situations && Array.isArray(profile.situations[ctx])) {
      const viable = profile.situations[ctx].filter((c) =>
        this._canUseAction(c.action, vision, fighterMeta, ag, nowMs, maxConsecBlock)
      );
      if (viable.length > 0) {
        const picked = this._pickWeighted(viable, rng);
        if (picked) chosenAction = picked.action;
      }
    }

    // 4. Generalized style-tempo fallback (when this specific context wasn't observed yet)
    if (!chosenAction) {
      const strikeShare = clamp(Number(style.strikeShare ?? 0.6), 0, 1);
      const jumpRate = clamp(Number(style.jumpInRate ?? 0.22), 0, 1);
      if (ctx === "close_punish" || ctx === "close_neutral") {
        chosenAction = rng() < strikeShare ? "strike_high" : "special_move";
      } else if (ctx === "close_vs_block") {
        chosenAction = rng() < 0.55 ? "strike_low" : "strike_high";
      } else if (ctx === "close_vs_attack" || ctx === "mid_vs_threat") {
        if (rng() < Math.min(0.65, blockRate * 2.2) && this._canUseAction("block_stand", vision, fighterMeta, ag, nowMs, maxConsecBlock)) {
          chosenAction = "block_stand";
        } else {
          chosenAction = dx <= 76 ? "strike_high" : "jump_in_kick";
        }
      } else if (ctx === "vs_air") {
        chosenAction = dx <= 72 ? "uppercut" : "rush_forward";
      } else if (ctx === "cornered") {
        chosenAction = rng() < 0.5 ? "jump_in_kick" : "strike_high";
      } else if (dx > 168) {
        chosenAction = rng() < clamp(Number(style.specialShare ?? 0.25), 0.1, 0.7) ? "special_proj" : "rush_forward";
      } else {
        chosenAction = rng() < jumpRate ? "jump_in_kick" : "rush_forward";
      }
      if (!this._canUseAction(chosenAction, vision, fighterMeta, ag, nowMs, maxConsecBlock)) {
        chosenAction = dx > 76 ? "rush_forward" : "strike_high";
      }
    }

    const motor = this._translateToMotor(chosenAction, vision, fighterMeta, profile, nowMs);
    if (!motor) return null;

    this._lastAction = chosenAction;
    this._lastActionAt = nowMs;
    this._lastTag = motor.tag || chosenAction;
    this.ticksDriven++;
    return motor;
  }
}
