// Cerebellum Finishers Engine (v23)
// Executes real MK Trilogy Fatalities, Animalities, Friendships, Babalities & Stage Fatalities
// during the exact PS1 RAM "FINISH HIM" window (with live dx spacing & BLK-buffered UP inputs).

import { findFighterByQuery, isTekkenRom } from "../movelists.js";

export const FINISHER_RANGE_BANDS = {
  close: { min: 0, max: 72 },
  sweep: { min: 82, max: 126 },
  mid: { min: 118, max: 175 },
  far: { min: 180, max: 999 },
  any: null
};

export function pickFinisherForFighter(fighterObj, preferredKind = "auto", { allowAnimality = false } = {}) {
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

  // Autonomous weighted pick: Fatalities always execute cleanly; Friendships/Babalities/Stage add variety.
  const fatalities = runnable.filter((m) => m.kind === "fatality");
  const fun = runnable.filter((m) => m.kind === "friendship" || m.kind === "babality");
  const stage = runnable.filter((m) => m.kind === "stage");
  const animalities = allowAnimality ? runnable.filter((m) => m.kind === "animality") : [];

  const roll = Math.random();
  if (fatalities.length && roll < 0.72) {
    return fatalities[Math.floor(Math.random() * fatalities.length)];
  }
  if (fun.length && roll < 0.87) {
    return fun[Math.floor(Math.random() * fun.length)];
  }
  if (stage.length && roll < 0.96) {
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
    this.queuedKind = null;
    this.lastAttemptAt = -Infinity;
  }

  resetMatch() {
    this.attemptedForMatch = false;
  }

  resetAll() {
    this.attemptedForMatch = false;
    this.inFlight = false;
    this.queuedKind = null;
    this.lastAttemptAt = -Infinity;
  }

  queueFinisher(kind = "auto") {
    this.queuedKind = String(kind || "auto").trim().toLowerCase() || "auto";
    this.onPushEvent?.(`finisher_queued(${this.queuedKind})`);
  }

  isFinishWindowActive(vision) {
    if (!vision || !vision.ramActive) return false;
    if (vision.p2Human === false) return false;
    const screenOk = vision.ramScreen === "ROUND_OVER" || vision.ramScreen === "FIGHTING";
    // PS1 MKT RAM can lag incrementing p2Wins from 1->2 by ~1-2s when the clinching KO lands,
    // while ramScreen === "ROUND_OVER" (gstate 0x08) marks the true FINISH HIM! window.
    const clinchingWin =
      (vision.p2Wins || 0) >= 2 ||
      (vision.ramScreen === "ROUND_OVER" && (vision.p2Wins || 0) >= 1);
    return screenOk && vision.p1Hp === 0 && vision.p2Hp > 0 && clinchingWin;
  }

  maybeAttemptOnFinishHim(vision, { fighterId, romName, flowMode, enabled }) {
    if (!vision) return false;

    // Clear per-match guard once a new round/match starts or P2 has 0 wins
    if (vision.roundReset || vision.phase === "OUT_OF_MATCH" || (vision.ramActive && (vision.p2Wins || 0) === 0)) {
      this.attemptedForMatch = false;
      return false;
    }

    if (!enabled || this.inFlight || this.attemptedForMatch) return false;
    if (isTekkenRom(romName)) return false;
    if (!this.isFinishWindowActive(vision)) return false;

    const now = performance.now();
    if (now - this.lastAttemptAt < 4000) return false;

    this.attemptedForMatch = true;
    const requestedKind = this.queuedKind;
    this.queuedKind = null;

    // Autonomous frequency: 62% pro showmanship (0% in Mentor mode unless explicitly ordered by Cortex)
    if (!requestedKind) {
      if (flowMode === "mentor") return false;
      if (Math.random() > 0.62) return false;
    }

    const fighterObj = findFighterByQuery(fighterId, romName);
    if (!fighterObj) return false;

    const allowAnimality = (vision.p1Wins || 0) >= 1;
    const finisher = pickFinisherForFighter(fighterObj, requestedKind || "auto", { allowAnimality });
    if (!finisher) return false;

    this.executeFinisher(finisher, fighterObj, vision);
    return true;
  }

  async executeFinisher(finisher, fighterObj, initialVision = null) {
    if (this.inFlight || !finisher?.steps?.length) return false;
    this.inFlight = true;
    this.lastAttemptAt = performance.now();

    try {
      // Wait briefly for the killing-blow recovery & dizzy stagger to engage
      await new Promise((r) => setTimeout(r, 260));

      const isStillFinishWindow = (snap) => {
        if (!snap || !snap.supported) return false;
        const scrOk = snap.screen === "ROUND_OVER" || snap.screen === "FIGHTING";
        return scrOk && snap.p1Hp === 0 && snap.p2Hp > 0;
      };

      const band = FINISHER_RANGE_BANDS[finisher.range] || null;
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
          const dir = dx > band.max ? fwd : back;
          const delta = dx > band.max ? dx - band.max : band.min - dx;
          const pulseMs = Math.min(135, Math.max(65, Math.round(delta * 1.45)));
          await this.runSequence([{ hold: [dir], ms: pulseMs, gap: 24 }]);
        }
      }

      const snap = this.getRamSnapshot?.();
      if (snap && snap.supported && !isStillFinishWindow(snap)) return false;

      await new Promise((r) => setTimeout(r, 70));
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
      return true;
    } catch {
      return false;
    } finally {
      this.inFlight = false;
    }
  }
}
