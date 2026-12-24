// Cerebellum Finishers Engine (v27.3)
// Executes real MK Trilogy Fatalities, Animalities, Friendships, Babalities & Stage Fatalities
// during the exact PS1 RAM "FINISH HIM" window (including FIGHTING gstate with p2WinsAtRoundStart >= 1,
// dizzy-stance settle wait, RUN+FWD far-range sprint + live dx spacing, BLK-buffered UP inputs,
// no-block Babality/Friendship guard, and a clean double-tap retry if the first input fired right as dizzy engaged).

import { findFighterByQuery, isTekkenRom } from "../movelists.js";

export const FINISHER_RANGE_BANDS = {
  close: { min: 0, max: 82 },
  sweep: { min: 82, max: 134 },
  mid: { min: 120, max: 182 },
  far: { min: 180, max: 999 },
  any: null
};

export function pickFinisherForFighter(
  fighterObj,
  preferredKind = "auto",
  { allowAnimality = false, allowNoBlockFinishers = false } = {}
) {
  if (!fighterObj || !Array.isArray(fighterObj.finishers)) return null;
  const runnable = fighterObj.finishers.filter(
    (m) => Array.isArray(m.steps) && m.steps.length > 0 && m.kind !== "throw"
  );
  if (!runnable.length) return null;

  const pref = String(preferredKind || "auto").trim().toLowerCase();
  if (pref && pref !== "auto") {
    const exact = runnable.filter((m) => m.kind === pref);
    if (exact.length) return exact[Math.floor(Math.random() * exact.length)];
    // Fallback to any matching name substring (e.g. "toasty", "pit", "helicopter")
    const byName = runnable.filter(
      (m) => (m.nameEn || "").toLowerCase().includes(pref) || (m.nameRu || "").toLowerCase().includes(pref)
    );
    if (byName.length) return byName[Math.floor(Math.random() * byName.length)];
  }

  // Autonomous weighted pick:
  // In MK Trilogy, Babality & Friendship are engine-rejected if P2 pressed BLK during the winning round!
  // Only allow them autonomously when P2 truly did not block in the round; otherwise prefer clean Fatalities!
  const fatalities = runnable.filter((m) => m.kind === "fatality");
  const fun = allowNoBlockFinishers
    ? runnable.filter((m) => m.kind === "friendship" || m.kind === "babality")
    : [];
  const stage = runnable.filter((m) => m.kind === "stage");
  const animalities = allowAnimality ? runnable.filter((m) => m.kind === "animality") : [];

  const roll = Math.random();
  if (fatalities.length && roll < 0.84) {
    return fatalities[Math.floor(Math.random() * fatalities.length)];
  }
  if (fun.length && roll < 0.92) {
    return fun[Math.floor(Math.random() * fun.length)];
  }
  if (stage.length && roll < 0.97) {
    return stage[Math.floor(Math.random() * stage.length)];
  }
  if (animalities.length) {
    return animalities[Math.floor(Math.random() * animalities.length)];
  }
  if (fatalities.length) {
    return fatalities[Math.floor(Math.random() * fatalities.length)];
  }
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
    this.inFlight = false;
    this.aborted = false;
    this.queuedKind = null;
    this.lastAttemptAt = -Infinity;
  }

  abort() {
    this.aborted = true;
    this.queuedKind = null;
  }

  resetMatch() {
    this.attemptedForMatch = false;
    this.aborted = false;
  }

  resetAll() {
    this.attemptedForMatch = false;
    this.inFlight = false;
    this.aborted = false;
    this.queuedKind = null;
    this.lastAttemptAt = -Infinity;
  }

  queueFinisher(kind = "auto") {
    const clean = String(kind || "auto").trim().toLowerCase();
    // Guard against legacy bug where WS envelope `kind: "command"` leaked into cmd.kind
    this.queuedKind = clean && clean !== "command" ? clean : "auto";
    this.onPushEvent?.(`finisher_queued(${this.queuedKind})`);
  }

  isFinishWindowActive(vision, { p2WinsAtRoundStart = 0 } = {}) {
    if (!vision || !vision.ramActive) return false;
    if (vision.p2Human === false) return false;
    const screenOk = vision.ramScreen === "ROUND_OVER" || vision.ramScreen === "FIGHTING";
    if (!screenOk || vision.p1Hp !== 0 || vision.p2Hp <= 0) return false;

    // On PS1 MK Trilogy, FINISH HIM! runs inside gstate 0x02 (FIGHTING), while RAM p2Wins can still lag at 1
    // until FINISH HIM! finishes. Checking p2WinsAtRoundStart >= 1 guarantees 100% detection on the clinching
    // round (R2/R3) with zero false triggers on Round 1 (where p2WinsAtRoundStart === 0)!
    return (
      (vision.p2Wins || 0) >= 2 ||
      p2WinsAtRoundStart >= 1 ||
      (vision.ramScreen === "ROUND_OVER" && (vision.p2Wins || 0) >= 1)
    );
  }

  maybeAttemptOnFinishHim(
    vision,
    { fighterId, romName, flowMode, enabled, p2WinsAtRoundStart = 0, p2BlockedInRound = true, agreements = null }
  ) {
    if (!vision) return false;

    // Clear per-match guard once a new round/match starts or P2 has 0 wins
    if (
      vision.roundReset ||
      vision.phase === "OUT_OF_MATCH" ||
      (vision.ramActive && (vision.p2Wins || 0) === 0 && p2WinsAtRoundStart === 0)
    ) {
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
    if (now - this.lastAttemptAt < 4000) return false;

    this.attemptedForMatch = true;
    const requestedKind = this.queuedKind;
    this.queuedKind = null;

    // Autonomous frequency: 75% pro showmanship (0% in Mentor mode unless explicitly ordered by Cortex)
    if (!requestedKind) {
      if (flowMode === "mentor") return false;
      if (Math.random() > 0.75) return false;
    }

    const fighterObj = findFighterByQuery(fighterId, romName);
    if (!fighterObj) return false;

    const allowAnimality = (vision.p1Wins || 0) >= 1;
    const allowNoBlockFinishers = !p2BlockedInRound;
    const finisher = pickFinisherForFighter(fighterObj, requestedKind || "auto", {
      allowAnimality,
      allowNoBlockFinishers
    });
    if (!finisher) return false;

    this.executeFinisher(finisher, fighterObj, vision);
    return true;
  }

  async executeFinisher(finisher, fighterObj, initialVision = null) {
    if (this.inFlight || !finisher?.steps?.length) return false;
    this.inFlight = true;
    this.aborted = false;
    const startedAt = performance.now();
    this.lastAttemptAt = startedAt;

    try {
      const isStillFinishWindow = (snap) => {
        if (this.aborted) return false;
        if (!snap || !snap.supported) return false;
        const scrOk = snap.screen === "ROUND_OVER" || snap.screen === "FIGHTING";
        return scrOk && snap.p1Hp === 0 && snap.p2Hp > 0;
      };

      // Wait for the killing-blow knockdown & "FINISH HIM!" dizzy stance to engage (~520-640ms).
      // When closing from far range for a close/sweep finisher, start sprinting a bit earlier (~440ms)
      // so the sprint across the arena finishes well inside the 4-second FINISH HIM! window!
      const band = FINISHER_RANGE_BANDS[finisher.range] || null;
      const startSnap = this.getRamSnapshot?.() || initialVision;
      const startDx = Number(startSnap?.dx);
      const needsLongSprint = Boolean(band && Number.isFinite(startDx) && startDx - band.max > 80);
      await new Promise((r) => setTimeout(r, needsLongSprint ? 440 : 620));
      for (let w = 0; w < 4; w++) {
        const snap = this.getRamSnapshot?.();
        if (snap && snap.supported && !isStillFinishWindow(snap)) return false;
        if (!snap || !snap.p1Airborne) break;
        await new Promise((r) => setTimeout(r, 70));
      }

      if (band) {
        for (let i = 0; i < 8; i++) {
          const snap = this.getRamSnapshot?.();
          if (!isStillFinishWindow(snap)) return false;
          const dx = Number(snap.dx);
          if (!Number.isFinite(dx)) break;
          if (dx >= band.min && dx <= band.max) break;

          const facesLeft = snap.p2FacesLeft ?? initialVision?.p2FacesLeft ?? true;
          const fwd = facesLeft ? "LEFT" : "RIGHT";
          const back = facesLeft ? "RIGHT" : "LEFT";
          const approaching = dx > band.max;
          const dir = approaching ? fwd : back;
          const delta = approaching ? dx - band.max : band.min - dx;
          if (approaching && delta > 65) {
            // Fast MK Trilogy RUN + FWD sprint across the screen (covers far -> close in ~400-550ms)
            const sprintMs = Math.min(340, Math.max(140, Math.round(delta * 1.45)));
            await this.runSequence([{ hold: [fwd, "RUN"], ms: sprintMs, gap: 22 }]);
          } else {
            const pulseMs = Math.min(130, Math.max(55, Math.round(delta * 1.35)));
            await this.runSequence([{ hold: [dir], ms: pulseMs, gap: 24 }]);
          }
        }
      }

      const snap = this.getRamSnapshot?.();
      if (snap && snap.supported && !isStillFinishWindow(snap)) return false;

      // Short neutral settle pause after walking so the game reads step 0 cleanly
      await new Promise((r) => setTimeout(r, 85));
      const facesLeft = snap?.p2FacesLeft ?? initialVision?.p2FacesLeft ?? true;
      const resolved = resolveFinisherSteps(finisher.steps, facesLeft);

      this.onPushEvent?.(`finisher(${finisher.kind}:${finisher.key})`);
      this.onArenaEvent?.("p2_finisher_attempt", {
        fighter: fighterObj.id,
        fighterName: fighterObj.name,
        key: finisher.key,
        name: finisher.nameEn,
        nameRu: finisher.nameRu,
        kind: finisher.kind,
        range: finisher.range,
        input: finisher.input,
        dx: snap?.dx ?? initialVision?.dx ?? null
      });

      await this.runSequence(resolved);

      // Clean double-tap retry: if the opponent is still standing dizzy (e.g. dizzy engaged 100ms late)
      // and P2 has not entered a finisher animation yet, fire the input once more cleanly!
      await new Promise((r) => setTimeout(r, 220));
      const afterSnap = this.getRamSnapshot?.();
      const elapsed = performance.now() - startedAt;
      if (
        elapsed < 2600 &&
        afterSnap &&
        afterSnap.supported &&
        isStillFinishWindow(afterSnap) &&
        !afterSnap.p2ActionInfo?.isFinisher
      ) {
        const retryFacesLeft = afterSnap.p2FacesLeft ?? facesLeft;
        await this.runSequence(resolveFinisherSteps(finisher.steps, retryFacesLeft));
      }
      return true;
    } catch {
      return false;
    } finally {
      this.inFlight = false;
    }
  }
}
