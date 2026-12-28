// Cerebellum Finishers Engine (v38.4 — Hardware-Verified PS1 MKT Ranges, Hold Fatalities, Round 3 Mercy -> Animality & RAM Confirmation)
// Disassembled directly from PS1 TRILOGY.EXE (0x80058874..0x80059060):
//   - Exact pixel dx bands (`close` 32..80 -> 40..66, `close_mid` 72..88 -> 74..85, `sweep_close` 112..144 -> 116..140,
//     `sweep` 128..176 -> 134..166, `mid` 144..176 -> 146..174, `far_mid` 160..192 -> 164..188, `mercy` >= 160 -> 172..280)
//   - Pre-hold support (`preHold: ["HP"]` / `["LK"]`) during dizzy settle + approach so Rayden's 3s Hold Fatalities land inside the 4s window
//   - First-class Round 3 `Mercy` (`Hold RUN, ↓ ↓ ↓, release RUN` at `dx >= 172`, verified via `0x80032560` `mercyDone`) -> auto-chains into `Animality`!
//   - Honest RAM verification (`0x500..0x51F` / `0x700..0x7FF` `isFinisher`) so chat/ledger NEVER claim a fatality that missed on screen!

import { findFighterByQuery, isTekkenRom } from "../movelists.js";

export const FINISHER_RANGE_BANDS = {
  close: { min: 40, max: 60 },
  close_mid: { min: 74, max: 85 },
  sweep_close: { min: 116, max: 140 },
  sweep: { min: 134, max: 166 },
  mid: { min: 146, max: 174 },
  far_mid: { min: 164, max: 188 },
  far: { min: 186, max: 999 },
  mercy: { min: 172, max: 280 },
  any: null
};

export function pickFinisherForFighter(
  fighterObj,
  preferredKind = "auto",
  { allowAnimality = false, allowNoBlockFinishers = false, recentKinds = [], excludeKinds = [] } = {}
) {
  if (!fighterObj || !Array.isArray(fighterObj.finishers)) return null;
  const excludeSet = new Set((excludeKinds || []).map((k) => String(k || "").toLowerCase()));
  const runnable = fighterObj.finishers.filter(
    (m) => Array.isArray(m.steps) && m.steps.length > 0 && m.kind !== "throw" && !excludeSet.has(m.kind)
  );
  if (!runnable.length) return null;

  const pref = String(preferredKind || "auto").trim().toLowerCase();
  if (pref && pref !== "auto") {
    // Never pick an Animality if PS1 MKT's `f_mercy` (`0x80032560`) has not been triggered — engine rejects it 100%!
    if (pref === "animality" && !allowAnimality) {
      const altFallback = runnable.filter((m) => m.kind === "brutality" || m.kind === "fatality");
      if (altFallback.length) return altFallback[Math.floor(Math.random() * altFallback.length)];
    }
    const exact = runnable.filter((m) => m.kind === pref && (m.kind !== "animality" || allowAnimality));
    if (exact.length) return exact[Math.floor(Math.random() * exact.length)];
    const byName = runnable.filter(
      (m) =>
        (m.kind !== "animality" || allowAnimality) &&
        ((m.nameEn || "").toLowerCase().includes(pref) || (m.nameRu || "").toLowerCase().includes(pref))
    );
    if (byName.length) return byName[Math.floor(Math.random() * byName.length)];
  }

  // 1. If Mercy was ALREADY performed in Round 3, ALWAYS cash in the Animality!
  const animalities = allowAnimality ? runnable.filter((m) => m.kind === "animality") : [];
  if (allowAnimality && animalities.length) {
    return animalities[Math.floor(Math.random() * animalities.length)];
  }

  const byKind = {
    brutality: runnable.filter((m) => m.kind === "brutality"),
    fatality: runnable.filter((m) => m.kind === "fatality"),
    stage: runnable.filter((m) => m.kind === "stage"),
    friendship: allowNoBlockFinishers ? runnable.filter((m) => m.kind === "friendship") : [],
    babality: allowNoBlockFinishers ? runnable.filter((m) => m.kind === "babality") : []
  };

  // 2. Hard-earned No-Block round -> heavily reward with Friendship or Babality!
  const recent2 = Array.isArray(recentKinds) ? recentKinds.slice(-2) : [];
  const lastKind = recent2.at(-1) || null;
  const pickWeighted = (buckets) => {
    const active = buckets.filter((b) => b.list.length > 0 && b.weight > 0);
    if (!active.length) return null;
    const total = active.reduce((acc, b) => acc + b.weight, 0);
    let r = Math.random() * total;
    for (const b of active) {
      r -= b.weight;
      if (r <= 0) return b.list[Math.floor(Math.random() * b.list.length)];
    }
    const fallback = active[0].list;
    return fallback[Math.floor(Math.random() * fallback.length)];
  };

  const repeatMul = (kind) => (lastKind === kind ? 0.18 : recent2.includes(kind) ? 0.5 : 1.0);

  if (allowNoBlockFinishers && (byKind.friendship.length || byKind.babality.length)) {
    const chosen = pickWeighted([
      { list: byKind.friendship, weight: 4.5 * repeatMul("friendship") },
      { list: byKind.babality, weight: 4.5 * repeatMul("babality") },
      { list: byKind.brutality, weight: 1.5 * repeatMul("brutality") },
      { list: byKind.fatality, weight: 1.0 * repeatMul("fatality") }
    ]);
    if (chosen) return chosen;
  }

  // 3. Full Finisher Zoo rotation across Brutality, Fatality 1/2, and Stage Fatality (anti-repeat weighted!)
  const chosen = pickWeighted([
    { list: byKind.brutality, weight: 3.6 * repeatMul("brutality") },
    { list: byKind.fatality, weight: 3.0 * repeatMul("fatality") },
    { list: byKind.stage, weight: 2.4 * repeatMul("stage") }
  ]);
  if (chosen) return chosen;
  return runnable[Math.floor(Math.random() * runnable.length)];
}

export function resolveFinisherSteps(steps, facesLeft = true) {
  const fwd = facesLeft ? "LEFT" : "RIGHT";
  const back = facesLeft ? "RIGHT" : "LEFT";
  return (steps || []).map((s) => ({
    ...s,
    hold: (s.hold || []).map((t) => (t === "FWD" ? fwd : t === "BACK" ? back : t))
  }));
}

export class FinisherEngine {
  constructor({ getRamSnapshot, runSequence, onArenaEvent, onPushEvent }) {
    this.getRamSnapshot = getRamSnapshot;
    this.runSequence = runSequence;
    this.onArenaEvent = onArenaEvent;
    this.onPushEvent = onPushEvent;

    this.attemptedForMatch = false;
    this.mercyAttemptedForMatch = false;
    this.inFlight = false;
    this.aborted = false;
    this.queuedKind = null;
    this.recentKinds = [];
    this.lastAttemptAt = -Infinity;
  }

  abort() {
    this.aborted = true;
    this.queuedKind = null;
  }

  resetMatch() {
    this.attemptedForMatch = false;
    this.mercyAttemptedForMatch = false;
    this.aborted = false;
  }

  resetAll() {
    this.attemptedForMatch = false;
    this.mercyAttemptedForMatch = false;
    this.inFlight = false;
    this.aborted = false;
    this.queuedKind = null;
    this.recentKinds = [];
    this.lastAttemptAt = -Infinity;
  }

  queueFinisher(kind = "auto") {
    const clean = String(kind || "auto").trim().toLowerCase();
    if (!clean || clean === "command") return;
    if (this.queuedKind === clean) return;
    this.queuedKind = clean;
    this.onPushEvent?.(`finisher_queued(${this.queuedKind})`);
  }

  isFinishWindowActive(vision, { p2WinsAtRoundStart = 0 } = {}) {
    if (!vision || !vision.ramActive) return false;
    if (vision.p2Human === false) return false;
    const screenOk = vision.ramScreen === "ROUND_OVER" || vision.ramScreen === "FIGHTING";
    if (!screenOk || vision.p1Hp !== 0 || vision.p2Hp <= 0) return false;

    return (
      vision.winnerStatus === 3 ||
      (vision.p2Wins || 0) >= 2 ||
      p2WinsAtRoundStart >= 1 ||
      (vision.ramScreen === "ROUND_OVER" && (vision.p2Wins || 0) >= 1)
    );
  }

  canPerformMercy(vision, { p2WinsAtRoundStart = 0 } = {}) {
    if (!vision || !vision.ramActive || vision.mercyDone || this.mercyAttemptedForMatch) return false;
    // PS1 TRILOGY.EXE @ 0x80058c1c: Mercy is strictly allowed ONLY in Round 3 (both players have >= 1 round win)!
    const p1HasWin = (vision.p1Wins || 0) >= 1;
    const p2ClinchingR3 = (vision.p2Wins || 0) >= 1 || p2WinsAtRoundStart >= 1;
    return p1HasWin && p2ClinchingR3;
  }

  maybeAttemptOnFinishHim(
    vision,
    { fighterId, romName, flowMode, enabled, p2WinsAtRoundStart = 0, p2BlockedInRound = true, agreements = null }
  ) {
    if (!vision) return false;

    // Clear per-match guard once a new match starts, OR once Mercy revives P1 (`p1Hp > 0` while `mercyDone`)!
    if (
      vision.phase === "OUT_OF_MATCH" ||
      (vision.ramActive && (vision.p2Wins || 0) === 0 && p2WinsAtRoundStart === 0)
    ) {
      this.attemptedForMatch = false;
      this.mercyAttemptedForMatch = false;
      this.aborted = false;
      return false;
    }
    if (vision.p1Hp > 0 && vision.mercyDone && !this.inFlight) {
      // Mercy succeeded and P1 is back on their feet for the final sliver! Unlock second FINISH HIM for Animality!
      this.attemptedForMatch = false;
      return false;
    }
    if (vision.roundReset && !vision.mercyDone) {
      this.attemptedForMatch = false;
      this.aborted = false;
      return false;
    }

    if (agreements?.noFinishers || agreements?.holdStill?.active || agreements?.letP1Finish) {
      this.queuedKind = null;
      return false;
    }

    if (!enabled || this.inFlight || this.attemptedForMatch) return false;
    if (isTekkenRom(romName)) return false;
    if (!this.isFinishWindowActive(vision, { p2WinsAtRoundStart })) return false;

    const now = performance.now();
    if (now - this.lastAttemptAt < 1800) return false;

    const fighterObj = findFighterByQuery(fighterId, romName);
    if (!fighterObj) return false;

    const requestedKind = this.queuedKind;
    const isExplicitSpecific = Boolean(requestedKind && requestedKind !== "auto");
    if (!isExplicitSpecific && flowMode === "mentor") return false;

    // Round 3 Mercy -> Animality Pipeline!
    // If Animality (or explicit Mercy) was requested in Round 3 and Mercy hasn't happened yet — perform Mercy first!
    // Also autonomously trigger Mercy -> Animality 65% of the time in Round 3 (p2Hp >= 15) for true spectacle!
    const hasAnimalityMove = Array.isArray(fighterObj.finishers) && fighterObj.finishers.some((m) => m.kind === "animality" && m.steps?.length);
    const mercyEligible = this.canPerformMercy(vision, { p2WinsAtRoundStart });
    const wantsMercy =
      mercyEligible &&
      (requestedKind === "mercy" ||
        (requestedKind === "animality" && hasAnimalityMove) ||
        (!isExplicitSpecific && hasAnimalityMove && (vision.p2Hp || 0) >= 15 && Math.random() < 0.65));

    this.attemptedForMatch = true;
    this.queuedKind = null;

    if (wantsMercy) {
      this.mercyAttemptedForMatch = true;
      this.executeMercy(fighterObj, vision, { followUpAnimality: hasAnimalityMove });
      return true;
    }

    const allowAnimality = Boolean(vision.mercyDone);
    const allowNoBlockFinishers = !p2BlockedInRound;
    const finisher = pickFinisherForFighter(fighterObj, requestedKind || "auto", {
      allowAnimality,
      allowNoBlockFinishers,
      recentKinds: this.recentKinds
    });
    if (!finisher) return false;

    this.executeFinisher(finisher, fighterObj, vision, { allowNoBlockFinishers });
    return true;
  }

  async _spaceToRangeBand(band, initialVision, isStillFinishWindow, keepHeld = null) {
    if (!band) return;
    for (let i = 0; i < 9; i++) {
      const snap = this.getRamSnapshot?.();
      if (!isStillFinishWindow(snap)) return;
      const dx = Number(snap.dx);
      if (!Number.isFinite(dx)) break;
      if (dx >= band.min && dx <= band.max) break;

      const facesLeft = snap.p2FacesLeft ?? initialVision?.p2FacesLeft ?? true;
      const fwd = facesLeft ? "LEFT" : "RIGHT";
      const back = facesLeft ? "RIGHT" : "LEFT";
      const approaching = dx > band.max;
      const dir = approaching ? fwd : back;
      const delta = approaching ? dx - band.max : band.min - dx;
      const seqOpts = keepHeld ? { keepHeld } : {};
      if (approaching && delta > 60 && !keepHeld) {
        const sprintMs = Math.min(320, Math.max(130, Math.round(delta * 1.4)));
        await this.runSequence([{ hold: [fwd, "RUN"], ms: sprintMs, gap: 22 }], seqOpts);
      } else {
        const pulseMs = Math.min(180, Math.max(52, Math.round(delta * 1.45)));
        await this.runSequence([{ hold: [dir], ms: pulseMs, gap: 24 }], seqOpts);
      }
    }
  }

  async executeMercy(fighterObj, initialVision = null, { followUpAnimality = true } = {}) {
    if (this.inFlight) return false;
    this.inFlight = true;
    this.aborted = false;
    this.lastAttemptAt = performance.now();

    try {
      const isStillFinishWindow = (snap) => {
        if (this.aborted || !snap || !snap.supported) return false;
        const scrOk = snap.screen === "ROUND_OVER" || snap.screen === "FIGHTING";
        return scrOk && snap.p1Hp === 0 && snap.p2Hp > 0;
      };

      await new Promise((r) => setTimeout(r, 460));
      await this._spaceToRangeBand(FINISHER_RANGE_BANDS.mercy, initialVision, isStillFinishWindow);

      const snap = this.getRamSnapshot?.();
      if (snap && snap.supported && !isStillFinishWindow(snap)) return false;

      // TRILOGY.EXE @ 0x80015ede / 0x80058bc0: dx >= 160, Hold RUN, press DOWN x3 within 40 ticks, release RUN!
      await new Promise((r) => setTimeout(r, 60));
      await this.runSequence([
        { hold: ["RUN"], keep: ["RUN"], ms: 55, gap: 0 },
        { hold: ["RUN", "DOWN"], keep: ["RUN"], ms: 46, gap: 38 },
        { hold: ["RUN", "DOWN"], keep: ["RUN"], ms: 46, gap: 38 },
        { hold: ["RUN", "DOWN"], keep: ["RUN"], ms: 46, gap: 28 },
        { hold: ["RUN"], ms: 38, gap: 60 }
      ]);

      let confirmed = false;
      for (let poll = 0; poll < 8; poll++) {
        await new Promise((r) => setTimeout(r, 85));
        const after = this.getRamSnapshot?.();
        if (after?.mercyDone || (after?.supported && after.p1Hp > 0 && after.inFight)) {
          confirmed = true;
          break;
        }
      }

      if (confirmed && followUpAnimality) {
        this.queuedKind = "animality";
        this.attemptedForMatch = false;
      }

      this.onPushEvent?.(`mercy(${confirmed ? "confirmed" : "missed"})`);
      this.onArenaEvent?.("p2_finisher_attempt", {
        fighter: fighterObj.id,
        fighterName: fighterObj.name,
        key: `${fighterObj.id}_mercy`,
        name: "Mercy (Round 3 Animality Setup)",
        nameRu: "Mercy (Милосердие под Animality)",
        kind: "mercy",
        range: "mercy",
        input: "Hold RUN, ↓ ↓ ↓, release RUN",
        dx: this.getRamSnapshot?.()?.dx ?? snap?.dx ?? null,
        ok: confirmed,
        confirmed
      });
      return confirmed;
    } catch {
      return false;
    } finally {
      this.inFlight = false;
    }
  }

  async executeFinisher(finisher, fighterObj, initialVision = null, { allowNoBlockFinishers = false } = {}) {
    if (this.inFlight || !finisher?.steps?.length) return false;
    this.inFlight = true;
    this.aborted = false;
    const startedAt = performance.now();
    this.lastAttemptAt = startedAt;
    let activeFinisher = finisher;

    try {
      const isStillFinishWindow = (snap) => {
        if (this.aborted) return false;
        if (!snap || !snap.supported) return false;
        const scrOk = snap.screen === "ROUND_OVER" || snap.screen === "FIGHTING";
        return scrOk && snap.p1Hp === 0 && snap.p2Hp > 0;
      };

      const preHold = Array.isArray(finisher.preHold) && finisher.preHold.length > 0 ? finisher.preHold : null;
      const band = FINISHER_RANGE_BANDS[finisher.range] || null;
      const startSnap = this.getRamSnapshot?.() || initialVision;
      const startDx = Number(startSnap?.dx);
      const needsLongSprint = Boolean(band && Number.isFinite(startDx) && startDx - band.max > 80);

      // For Hold fatalities (e.g. Rayden's 3s Hold HP / Hold LK), begin holding the charge button IMMEDIATELY
      // during dizzy-settle and spacing walk so we bank ~800ms of charge before the final hold step!
      if (preHold) {
        await this.runSequence([{ hold: preHold, keep: preHold, ms: needsLongSprint ? 380 : 520 }], { keepHeld: preHold });
      } else {
        await new Promise((r) => setTimeout(r, needsLongSprint ? 420 : 560));
      }

      for (let w = 0; w < 4; w++) {
        const snap = this.getRamSnapshot?.();
        if (snap && snap.supported && !isStillFinishWindow(snap)) return false;
        if (!snap || !snap.p1Airborne) break;
        if (preHold) {
          await this.runSequence([{ hold: preHold, keep: preHold, ms: 70 }], { keepHeld: preHold });
        } else {
          await new Promise((r) => setTimeout(r, 70));
        }
      }

      await this._spaceToRangeBand(band, initialVision, isStillFinishWindow, preHold);

      const snap = this.getRamSnapshot?.();
      if (snap && snap.supported && !isStillFinishWindow(snap)) {
        if (preHold) await this.runSequence([{ hold: preHold, ms: 30 }]);
        return false;
      }

      if (!preHold) {
        await new Promise((r) => setTimeout(r, 75));
      }
      const facesLeft = snap?.p2FacesLeft ?? initialVision?.p2FacesLeft ?? true;
      const resolved = resolveFinisherSteps(finisher.steps, facesLeft);

      await this.runSequence(resolved, preHold ? { continueHeld: preHold } : undefined);

      // Verify finisher execution in PS1 RAM (`0x500..0x51F` or `0x700..0x7FF` in `proc + 0x3e`)!
      let confirmed = false;
      let ramCode = 0;
      const checkSnapConfirmed = (s) => {
        if (!s?.supported) return false;
        const code = s.p2Action || s.p2ActionInfo?.code || 0;
        if (s.p2ActionInfo?.isFinisher || (code >= 0x500 && code < 0x520) || (code >= 0x700 && code < 0x800)) {
          ramCode = code;
          return true;
        }
        return false;
      };

      for (let p = 0; p < 3; p++) {
        await new Promise((r) => setTimeout(r, 75));
        if (checkSnapConfirmed(this.getRamSnapshot?.())) {
          confirmed = true;
          break;
        }
      }

      // Single fast retry for non-hold finishers if opponent is still dizzy and P2 hasn't started finisher anim
      // Smart Retry / Stage-Arena Fallback:
      // - If we tried a `stage` fatality on a non-pit arena (e.g. Rooftop/Street), RAM stays unconfirmed ->
      //   immediately chain into a close Brutality or Fatality before the 4s FINISH HIM window expires!
      // - Otherwise, run a single fast retry for non-hold finishers if opponent is still dizzy.
      const midSnap = this.getRamSnapshot?.();
      if (
        !confirmed &&
        !preHold &&
        performance.now() - startedAt < 2500 &&
        midSnap?.supported &&
        isStillFinishWindow(midSnap)
      ) {
        if (activeFinisher.kind === "stage") {
          const fallbackFin = pickFinisherForFighter(fighterObj, "auto", {
            allowAnimality: Boolean(midSnap.mercyDone),
            allowNoBlockFinishers,
            recentKinds: this.recentKinds,
            excludeKinds: ["stage"]
          });
          if (fallbackFin?.steps?.length) {
            activeFinisher = fallbackFin;
            const fbBand = FINISHER_RANGE_BANDS[fallbackFin.range] || null;
            if (fbBand) await this._spaceToRangeBand(fbBand, midSnap, isStillFinishWindow);
            const fbSnap = this.getRamSnapshot?.() || midSnap;
            if (isStillFinishWindow(fbSnap)) {
              await this.runSequence(resolveFinisherSteps(fallbackFin.steps, fbSnap.p2FacesLeft ?? facesLeft));
            }
          }
        } else {
          const retryFacesLeft = midSnap.p2FacesLeft ?? facesLeft;
          await this.runSequence(resolveFinisherSteps(activeFinisher.steps, retryFacesLeft));
        }
      }

      if (!confirmed) {
        for (let p = 0; p < 6; p++) {
          await new Promise((r) => setTimeout(r, 85));
          if (checkSnapConfirmed(this.getRamSnapshot?.())) {
            confirmed = true;
            break;
          }
        }
      }

      if (confirmed && activeFinisher?.kind) {
        this.recentKinds.push(activeFinisher.kind);
        if (this.recentKinds.length > 4) this.recentKinds.shift();
      }

      this.onPushEvent?.(`finisher_${confirmed ? "confirmed" : "missed"}(${activeFinisher.kind}:${activeFinisher.key})`);
      this.onArenaEvent?.("p2_finisher_attempt", {
        fighter: fighterObj.id,
        fighterName: fighterObj.name,
        key: activeFinisher.key,
        name: activeFinisher.nameEn,
        nameRu: activeFinisher.nameRu,
        kind: activeFinisher.kind,
        range: activeFinisher.range,
        input: activeFinisher.input,
        dx: snap?.dx ?? initialVision?.dx ?? null,
        ok: confirmed,
        confirmed,
        ramCode: ramCode || null,
        status: confirmed ? "CONFIRMED_ON_SCREEN" : "MISSED_NO_FATALITY"
      });

      return confirmed;
    } catch {
      return false;
    } finally {
      this.inFlight = false;
    }
  }
}
