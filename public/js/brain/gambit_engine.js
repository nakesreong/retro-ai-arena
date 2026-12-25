// Tactical Gambit Rules Engine for Retro AI Arena (Cerebellum Submodule)
// Manages armed combat traps, trigger conditions, outcome scoring (HIT / PUNISHED / WHIFFED),
// and honest past-window pattern auto-arming.

import { GAMBIT_CATALOG } from "./partner_data.js";

export class GambitEngine {
  constructor({ onMoodChange, onGambitUpdate, onPushEvent, getReflexTuning, getLastVision }) {
    this.onMoodChange = onMoodChange;
    this.onGambitUpdate = onGambitUpdate;
    this.onPushEvent = onPushEvent;
    this.getReflexTuning = getReflexTuning;
    this.getLastVision = getLastVision;
    this.activeGambit = null;
    this.history = [];
  }

  clear() {
    this.activeGambit = null;
  }

  getActiveSummary() {
    if (!this.activeGambit) return null;
    return {
      id: this.activeGambit.id,
      status: this.activeGambit.status,
      source: this.activeGambit.source,
      note: this.activeGambit.note || null
    };
  }

  arm(id, { durationSec, source = "agent", note = "" } = {}, currentMood = "playful") {
    const spec = GAMBIT_CATALOG[id];
    if (!spec) return false;
    const now = performance.now();
    const v = this.getLastVision?.();
    this.activeGambit = {
      id,
      status: "ARMED",
      armedAt: now,
      expiresAt: now + (Number(durationSec) || spec.defaultSec) * 1000,
      triggeredAt: 0,
      startP1Hp: v?.p1Hp ?? 100,
      startP2Hp: v?.p2Hp ?? 100,
      source,
      note
    };
    this.onPushEvent?.(`gambit_armed(${id})`);
    if (currentMood === "playful") this.onMoodChange?.("hunter");
    this.onGambitUpdate?.({ type: "armed", gambit: this.getActiveSummary() });
    return true;
  }

  checkTrigger(v, tel) {
    const g = this.activeGambit;
    if (!g) return null;
    const now = performance.now();

    if (g.status === "ARMED") {
      if (now >= g.expiresAt) {
        this.activeGambit = null;
        this.onGambitUpdate?.({ type: "expired", id: g.id });
        return null;
      }

      const p2Cornered = v.p2X > 0.72 || v.p2X < 0.28;
      const p1FacingMe = v.p1FacingMe !== false;
      const p1BackTurned = Boolean(v.p1BackTurned);
      const p1FrontAttack = Boolean(v.p1ActionInfo?.isAttacking && p1FacingMe);
      const p1FrontSpecial = Boolean((v.p1ActionInfo?.isSpecial || v.p1ActionInfo?.isProjectile) && p1FacingMe);
      let fire = false;
      switch (g.id) {
        case "anti_sweep_punish":
          fire = v.distance !== "far" && !p1FrontSpecial && (v.p1Motion > 0.18 || (tel?.p1Habits10s?.sweeps || 0) >= 1);
          break;
        case "anti_sweep_jumpkick":
          fire = !p1FrontSpecial && (v.distance === "mid" || (v.distance === "close" && (tel?.p1Habits10s?.sweeps || 0) >= 1));
          break;
        case "punish_no_block":
          // v38.4: NEVER sprint face-first into active attacks/Blade Fury! Only punish exposed back, sit-duck, or truly idle neutral!
          fire =
            v.distance !== "far" &&
            !(tel?.p1BlockingNow) &&
            !v.p1Airborne &&
            (p1BackTurned || Boolean(v.p1SitDuck) || (!p1FrontAttack && !p1FrontSpecial && (v.p1Action === 0 || v.p1Motion < 0.14)));
          break;
        case "bait_uppercut":
          // Never eat a standing/special attack head-on; fire on jump-ins or exposed back!
          fire = (v.p1Airborne && v.distance !== "far" && !p1FrontSpecial) || (v.distance === "close" && p1BackTurned);
          break;
        case "fake_fireball_punish":
          // v22.2 telemetry retune (Cyrax punished 3x at mid): only bait from far range vs non-rushdown grounded P1
          fire = v.distance === "far" && !v.p1Airborne && (tel?.p1Stats?.blockRatio ?? 0.25) >= 0.12;
          break;
        case "corner_escape_mix":
          fire = p2Cornered && v.distance !== "far" && !p1FrontSpecial;
          break;
      }

      if (fire) {
        g.status = "TRIGGERED";
        g.triggeredAt = now;
        g.startP1Hp = v.p1Hp;
        g.startP2Hp = v.p2Hp;
        this.onPushEvent?.(`gambit_triggered(${g.id})`);
        this.onGambitUpdate?.({ type: "triggered", gambit: this.getActiveSummary() });
        return GAMBIT_CATALOG[g.id]?.macro || "uppercut";
      }
    } else if (g.status === "TRIGGERED" && now - g.triggeredAt >= 1150) {
      const dmgDealt = Math.max(0, g.startP1Hp - v.p1Hp);
      const dmgTaken = Math.max(0, g.startP2Hp - v.p2Hp);
      let outcome = "WHIFFED";
      if (dmgDealt >= 5 && dmgDealt >= dmgTaken) {
        outcome = "HIT";
        this.onMoodChange?.("hype");
      } else if (dmgTaken >= 6 && dmgTaken > dmgDealt) {
        outcome = "PUNISHED";
        this.onMoodChange?.("tilt");
      }
      const record = {
        id: g.id,
        outcome,
        dmgDealt,
        dmgTaken,
        source: g.source,
        at: Date.now()
      };
      this.history.push(record);
      if (this.history.length > 10) this.history.shift();
      this.onPushEvent?.(`gambit_${outcome.toLowerCase()}(${g.id}:+${dmgDealt}/-${dmgTaken})`);
      this.activeGambit = null;
      this.onGambitUpdate?.({ type: "resolved", result: record });
    }
    return null;
  }

  maybeAutoArm(v, tel, prof, selectedTactic, currentMood) {
    if (this.activeGambit || selectedTactic !== "adaptive") return;
    if (Math.random() > prof.autoGambitChance) return;

    const rt = this.getReflexTuning?.() || {};
    const sweeps10s = tel?.p1Habits10s?.sweeps || 0;
    const jumps10s = tel?.p1Habits10s?.jumps || 0;
    const blockRatio = tel?.p1Stats?.blockRatio ?? 0.25;
    const totalAttacks = (tel?.p1Stats?.punches || 0) + (tel?.p1Stats?.kicks || 0);
    const p2Cornered = v.p2X > 0.72 || v.p2X < 0.28;

    if (p2Cornered) {
      if (Math.random() < Math.min(0.95, (rt.cornerEscapeUrgency || 0.45) * 1.6)) {
        this.arm("corner_escape_mix", { durationSec: 8, source: "auto" }, currentMood);
      }
    } else if (sweeps10s >= 1) {
      const pickId = Math.random() < (rt.crouchPunishBias ?? 0.75) ? "anti_sweep_punish" : "anti_sweep_jumpkick";
      this.arm(pickId, { durationSec: 10, source: "auto" }, currentMood);
    } else if (jumps10s >= 2) {
      this.arm("bait_uppercut", { durationSec: 10, source: "auto" }, currentMood);
    } else if (totalAttacks >= 16 && blockRatio < 0.08 * (rt.rushNoBlockBias || 0.85) && v.p1Motion < 0.16 && !v.p1Airborne) {
      this.arm("punish_no_block", { durationSec: 8, source: "auto" }, currentMood);
    } else if (v.distance === "far" && blockRatio >= 0.12) {
      this.arm("fake_fireball_punish", { durationSec: 8, source: "auto" }, currentMood);
    }
  }
}
