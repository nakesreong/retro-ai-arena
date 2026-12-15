// Menu Copilot for Retro AI Arena (v24 — Queued RAM-Guided pick_fighter, Auto-2P Join & Race-Free Follow-Pick)
// Strict anti-pause guards guarantee 2P Start is NEVER pressed during or right after a live round.

import { findPsxMktNextStep } from "./ram_profiles.js";

export class MenuCopilot {
  constructor(hooks) {
    this.hooks = hooks;
    this.state = "IDLE"; // IDLE | WAIT_P1_BROWSE | WAIT_P1_PICK | FOLLOW_PENDING | PICKED | POST_MATCH_CONTINUE
    this.bootAt = 0;
    this.lastInMatchAt = 0;
    this.lastMatchEndedAt = 0;
    this.p1MenuDirs = 0;
    this.p1MenuConfirms = 0;
    this.lastP1MenuConfirmAt = -Infinity;
    this.p2AutoJoinedAt = 0;
    this.agentOverridePickAt = 0;
    this.agentPickedInCurrentSelect = false;
    this.pickInFlight = false;
    this.pendingFighter = null;
    this.lastRamContinuePulseAt = 0;
    this._joinTimer = null;
    this._followTimer = null;
    this._continueTimer = null;
    this._pendingPickTimer = null;
  }

  clearTimers() {
    if (this._joinTimer) {
      clearTimeout(this._joinTimer);
      this._joinTimer = null;
    }
    if (this._followTimer) {
      clearTimeout(this._followTimer);
      this._followTimer = null;
    }
    if (this._continueTimer) {
      clearTimeout(this._continueTimer);
      this._continueTimer = null;
    }
  }

  clearPendingPickTimer() {
    if (this._pendingPickTimer) {
      clearTimeout(this._pendingPickTimer);
      this._pendingPickTimer = null;
    }
  }

  onRomLoaded() {
    this.clearTimers();
    this.clearPendingPickTimer();
    this.bootAt = performance.now();
    this.lastInMatchAt = 0;
    this.lastMatchEndedAt = 0;
    this.state = "WAIT_P1_BROWSE";
    this.p1MenuDirs = 0;
    this.p1MenuConfirms = 0;
    this.lastP1MenuConfirmAt = -Infinity;
    this.p2AutoJoinedAt = 0;
    this.agentPickedInCurrentSelect = false;
    this.pickInFlight = false;
    this.pendingFighter = null;
    this.lastRamContinuePulseAt = 0;
  }

  onInMatchTick() {
    this.lastInMatchAt = performance.now();
    this.agentPickedInCurrentSelect = false;
    this.clearPendingPickTimer();
    if (this.state !== "IDLE") {
      this.clearTimers();
      this.state = "IDLE";
    }
  }

  onAgentManualPick() {
    this.agentOverridePickAt = performance.now();
    this.clearTimers();
    if (this.hooks.getPhase() === "OUT_OF_MATCH") {
      this.state = "PICKED";
    }
  }

  schedulePendingPick(delayMs = 600) {
    if (!this.pendingFighter || this.pickInFlight) return;
    this.clearPendingPickTimer();
    this._pendingPickTimer = setTimeout(async () => {
      this._pendingPickTimer = null;
      const fighter = this.pendingFighter;
      if (!fighter || this.pickInFlight || this.agentPickedInCurrentSelect) return;
      const ram = this.hooks.getRamSnapshot?.();
      if (!ram?.supported || ram.screen !== "CHAR_SELECT") return;
      if (ram.winnerStays === "p2" && ram.p2Human) return;
      await this.pickFighterByRam(fighter);
    }, Math.max(120, delayMs));
  }

  // Closed-loop RAM-guided fighter picker for PS1 Mortal Kombat Trilogy!
  // Prefrontal thinks "I want Rain" -> sends {"type":"pick_fighter","fighter":"rain"}
  // If CHAR_SELECT is not open yet, queues pendingFighter and fires automatically the moment CHAR_SELECT opens.
  // On CHAR_SELECT: steps P2 cursor along shortest BFS path with anti-overshoot pulse, verifies settled RAM ID, and confirms!
  async pickFighterByRam(targetQuery) {
    const query = String(targetQuery || "").trim();
    if (!query) return { ok: false, reason: "empty_target" };

    const ram0 = this.hooks.getRamSnapshot?.();
    if (!ram0?.supported || ram0.profile !== "psx_mkt") {
      this.onAgentManualPick();
      await this.hooks.randomPickFighterP2({ quiet: true });
      this.agentPickedInCurrentSelect = true;
      return { ok: true, mode: "fallback_random" };
    }

    // If we aren't on CHAR_SELECT yet (e.g. POST_MATCH_MENU, CONTINUE, or mid-match planning next set),
    // queue the pick so the millisecond CHAR_SELECT opens we walk straight to the target fighter!
    if (ram0.screen !== "CHAR_SELECT") {
      this.pendingFighter = query;
      if (this._followTimer) {
        clearTimeout(this._followTimer);
        this._followTimer = null;
      }
      if (
        (ram0.screen === "CONTINUE" || ram0.screen === "TITLE_OR_MENU" || ram0.screen === "GAME_OVER") &&
        !ram0.p2Human &&
        !ram0.inMatch
      ) {
        await this.hooks.pressStartP2();
        this.p2AutoJoinedAt = performance.now();
      }
      this.hooks.onEvent?.("ram_p2_pick_queued", { target: query, screen: ram0.screen });
      return { ok: true, mode: "queued_for_char_select", fighter: query, screen: ram0.screen };
    }

    if (ram0.winnerStays === "p2" && ram0.p2Human) {
      this.state = "PICKED";
      this.agentPickedInCurrentSelect = true;
      return { ok: false, reason: "defending_champion_locked", fighter: ram0.p2FighterId };
    }

    if (this.pickInFlight) {
      this.pendingFighter = query;
      return { ok: true, mode: "deferred_in_flight", fighter: query };
    }

    this.pickInFlight = true;
    this.pendingFighter = null;
    this.clearPendingPickTimer();
    this.onAgentManualPick();

    try {
      if (!ram0.p2Human) {
        await this.hooks.pressStartP2();
        this.p2AutoJoinedAt = performance.now();
        await new Promise((r) => setTimeout(r, 480));
      }

      let stuckCount = 0;
      let prevRaw = -1;
      for (let iter = 0; iter < 18; iter++) {
        const ram = this.hooks.getRamSnapshot?.();
        if (!ram?.supported || ram.screen !== "CHAR_SELECT") {
          return { ok: true, mode: "ram_screen_advanced", fighter: ram?.p2FighterId || null };
        }
        const step = findPsxMktNextStep(ram.p2CharRaw, query);
        if (!step.supported) {
          await this.hooks.randomPickFighterP2({ quiet: true });
          this.agentPickedInCurrentSelect = true;
          return { ok: false, reason: step.reason, mode: "fallback_random" };
        }
        if (step.arrived) {
          // Wait briefly for PS1 pedestal/cursor settle and verify we didn't overshoot to a neighbor tile
          await new Promise((r) => setTimeout(r, 120));
          const verify = this.hooks.getRamSnapshot?.();
          if (verify?.supported && verify.screen === "CHAR_SELECT" && verify.p2CharRaw !== step.targetRaw) {
            prevRaw = -1;
            continue;
          }
          // Double-tap safe confirm buttons (LP then HP) — never presses START so it can't pause or trigger UP+START random
          await this.hooks.runSequence([
            { hold: ["LP"], ms: 160, gap: 90 },
            { hold: ["HP"], ms: 150, gap: 70 }
          ]);
          const confirmed = this.hooks.getRamSnapshot?.() || verify || ram;
          this.state = "PICKED";
          this.agentPickedInCurrentSelect = true;
          this.agentOverridePickAt = performance.now();
          this.p2AutoJoinedAt = performance.now();
          this.hooks.onEvent?.("ram_p2_picked", {
            target: query,
            confirmedRaw: step.targetRaw,
            fighter: confirmed.p2FighterId
          });
          return { ok: true, mode: "ram_exact", fighter: confirmed.p2FighterId, raw: step.targetRaw };
        }
        if (ram.p2CharRaw === prevRaw) {
          stuckCount++;
          if (stuckCount === 2 && !ram.p2Human) {
            await this.hooks.pressStartP2();
            this.p2AutoJoinedAt = performance.now();
            await new Promise((r) => setTimeout(r, 420));
            continue;
          }
          if (stuckCount >= 4) {
            // Cursor didn't move 4 times (e.g. P2 slot already locked) -> confirm safely & exit
            await this.hooks.runSequence([{ hold: ["LP"], ms: 150 }]);
            this.state = "PICKED";
            this.agentPickedInCurrentSelect = true;
            return { ok: false, reason: "cursor_locked", fighter: ram.p2FighterId };
          }
        } else {
          stuckCount = 0;
          prevRaw = ram.p2CharRaw;
        }
        // 62ms press + 95ms release gap = ~3.7 PS1 frames: crisp 1-cell move without key-repeat overshoot
        await this.hooks.runSequence([{ hold: [step.dir], ms: 62, gap: 95 }]);
      }
      return { ok: false, reason: "max_steps_reached" };
    } finally {
      this.pickInFlight = false;
    }
  }

  // Exact emulator RAM screen transitions (PS1 MKT gstate=0x03/0x04/0x09/0x14, Sega UMKT)
  onRamScreenChanged(ramScreen, { p1Human = true, p2Human = false, winnerStays = null, sessionMode = "fighting_2p" } = {}) {
    if (!this.hooks.getEnabled() || !this.hooks.getAutoJoin()) return;
    if (this.hooks.getPhase() !== "OUT_OF_MATCH") return;

    const now = performance.now();
    const isTowerSolo = sessionMode === "tower_solo";
    if (ramScreen === "CHAR_SELECT") {
      this.agentPickedInCurrentSelect = false;
      // Cancel any leftover post-match continue timer the instant Character Select opens
      if (this._continueTimer) {
        clearTimeout(this._continueTimer);
        this._continueTimer = null;
      }
      if (!isTowerSolo && winnerStays === "p2" && p2Human) {
        // Defending champion stays locked on 2P in MK Trilogy — do not move cursor!
        this.state = "PICKED";
        this.agentPickedInCurrentSelect = true;
        this.p2AutoJoinedAt = now;
        return;
      }
      if (this.state === "POST_MATCH_CONTINUE" || this.state === "IDLE" || this.state === "PICKED") {
        this.state = "WAIT_P1_PICK";
      }
      if (!p2Human) {
        this.onRamCharSelectNeedsP2();
        if (this.pendingFighter) this.schedulePendingPick(950);
      } else if (this.pendingFighter) {
        this.schedulePendingPick(650);
      }
      return;
    }

    if (ramScreen === "CONTINUE") {
      this.agentPickedInCurrentSelect = false;
      // In tower_solo, only auto-press START on CONTINUE if Prefrontal explicitly queued pendingFighter!
      // Otherwise let Prefrontal decide whether to pause/consolidate, change fighter, or press START manually.
      if (isTowerSolo) {
        if (this.pendingFighter && !p2Human && now - this.lastRamContinuePulseAt > 2500) {
          this.lastRamContinuePulseAt = now;
          this.clearTimers();
          this._continueTimer = setTimeout(async () => {
            this._continueTimer = null;
            if (!this.hooks.getEnabled()) return;
            const curScreen = this.hooks.getRamScreen?.();
            if (curScreen && curScreen !== "CONTINUE" && curScreen !== "CHAR_SELECT") return;
            await this.hooks.pressStartP2();
            this.p2AutoJoinedAt = performance.now();
            this.hooks.onEvent?.("auto_p2_continue", { pulse: 1, reason: "tower_solo_pending_pick" });
          }, 550);
        }
        return;
      }
      // Instant RAM-verified Continue window (PS1 MKT gstate=0x03 or 0x0B):
      // Re-join 2P right away before the 9-second countdown dumps P1 into CPU Tower!
      if (p1Human && !p2Human && now - this.lastRamContinuePulseAt > 3200) {
        this.lastRamContinuePulseAt = now;
        this.clearTimers();
        this.state = "POST_MATCH_CONTINUE";
        this._continueTimer = setTimeout(async () => {
          this._continueTimer = null;
          if (!this.hooks.getEnabled() || !this.hooks.getAutoJoin()) return;
          if (this.hooks.getPhase() !== "OUT_OF_MATCH") return;
          const curScreen = this.hooks.getRamScreen?.();
          if (curScreen && curScreen !== "CONTINUE" && curScreen !== "CHAR_SELECT") return;
          await this.hooks.pressStartP2();
          this.p2AutoJoinedAt = performance.now();
          this.state = "WAIT_P1_PICK";
          this.hooks.onEvent?.("auto_p2_continue", { pulse: 1, reason: "ram_continue_screen" });
        }, 480);
      }
      return;
    }

    if (isTowerSolo && (ramScreen === "TITLE_OR_MENU" || ramScreen === "GAME_OVER") && this.pendingFighter && !p2Human) {
      if (now - this.lastRamContinuePulseAt > 2500) {
        this.lastRamContinuePulseAt = now;
        this.clearTimers();
        this._continueTimer = setTimeout(async () => {
          this._continueTimer = null;
          if (!this.hooks.getEnabled() || !this.pendingFighter) return;
          await this.hooks.pressStartP2();
          this.p2AutoJoinedAt = performance.now();
          this.hooks.onEvent?.("auto_p2_joined", { reason: "tower_solo_restart" });
        }, 700);
      }
      return;
    }

    if (ramScreen === "VS_SCREEN" || ramScreen === "ROUND_INTRO") {
      this.clearTimers();
      this.clearPendingPickTimer();
      this.agentPickedInCurrentSelect = false;
      this.state = "PICKED";
    }
  }

  // Exact emulator RAM signal: we are genuinely on Character Select and P2 hasn't joined yet!
  onRamCharSelectNeedsP2() {
    if (!this.hooks.getEnabled() || !this.hooks.getAutoJoin()) return;
    if (this.hooks.getPhase() !== "OUT_OF_MATCH") return;
    if (this.pickInFlight) return;
    const now = performance.now();
    if (this.lastInMatchAt && now - this.lastInMatchAt < 2500) return;
    if (this.p2AutoJoinedAt && now - this.p2AutoJoinedAt < 3500) return;
    if (this._joinTimer) return;
    this.state = "WAIT_P1_PICK";
    this._joinTimer = setTimeout(async () => {
      this._joinTimer = null;
      if (!this.hooks.getEnabled() || !this.hooks.getAutoJoin()) return;
      if (this.hooks.getPhase() !== "OUT_OF_MATCH") return;
      const curScreen = this.hooks.getRamScreen?.();
      if (curScreen && curScreen !== "CHAR_SELECT" && curScreen !== "CONTINUE") return;
      await this.hooks.pressStartP2();
      this.p2AutoJoinedAt = performance.now();
      this.hooks.onEvent?.("auto_p2_joined", { reason: "ram_char_select" });
      if (this.pendingFighter) this.schedulePendingPick(550);
    }, 320);
  }

  onMatchExited() {
    const now = performance.now();
    this.lastMatchEndedAt = now;
    this.agentPickedInCurrentSelect = false;
    if (!this.hooks.getEnabled() || !this.hooks.getAutoJoin()) return;

    this.clearTimers();
    this.state = "POST_MATCH_CONTINUE";
    this.p1MenuDirs = 0;
    this.p1MenuConfirms = 0;

    // When RAM reader is active, onRamScreenChanged("CONTINUE") handles exact instant re-join!
    // Keep the 6.5s fallback timer strictly for pixel-only ROMs (or if RAM reports CONTINUE).
    this._continueTimer = setTimeout(async () => {
      this._continueTimer = null;
      if (!this.hooks.getEnabled() || !this.hooks.getAutoJoin()) return;
      if (this.hooks.getPhase() !== "OUT_OF_MATCH") return;
      const ramScreen = this.hooks.getRamScreen?.();
      if (ramScreen && ramScreen !== "CONTINUE" && ramScreen !== "CHAR_SELECT") return;
      if (performance.now() - this.lastInMatchAt < 6000) return;
      if (this.p1MenuDirs > 0 || this.state === "FOLLOW_PENDING" || this.state === "PICKED") return;
      await this.hooks.pressStartP2();
      this.p2AutoJoinedAt = performance.now();
      this.state = "WAIT_P1_PICK";
      this.hooks.onEvent?.("auto_p2_continue", { pulse: 1, phase: "OUT_OF_MATCH" });
    }, 6500);
  }

  onP1MenuAction(action) {
    if (!this.hooks.getEnabled() || !this.hooks.getAutoJoin()) return;
    if (this.hooks.getPhase() !== "OUT_OF_MATCH") return;
    const now = performance.now();

    if (this.bootAt && now - this.bootAt < 5000) return;
    if (this.lastMatchEndedAt && now - this.lastMatchEndedAt < 3800) return;
    if (this.lastInMatchAt && now - this.lastInMatchAt < 5500) return;

    const isDir = action === "UP" || action === "DOWN" || action === "LEFT" || action === "RIGHT";
    const isConfirm =
      action === "START" ||
      action === "LP" ||
      action === "HP" ||
      action === "HK" ||
      action === "LK" ||
      action === "BLK" ||
      action === "RUN";

    if (isDir) {
      this.p1MenuDirs++;
      const winnerStays = this.hooks.getWinnerStays?.();
      if (
        this.state === "PICKED" &&
        winnerStays !== "p2" &&
        !this.agentPickedInCurrentSelect &&
        !this.pickInFlight &&
        !this.pendingFighter &&
        now - this.p2AutoJoinedAt > 7000
      ) {
        this.state = "WAIT_P1_PICK";
      }
      const p1EnteredSelect = this.p1MenuConfirms >= 1 || this.state === "WAIT_P1_PICK";
      const needJoin = !this.p2AutoJoinedAt || now - this.p2AutoJoinedAt > 20000;
      const safeFromLiveFight = !this.lastInMatchAt || now - this.lastInMatchAt > 12000;
      const ramScreen = this.hooks.getRamScreen?.();
      const allowedByRam = !ramScreen || ramScreen === "CHAR_SELECT" || ramScreen === "CONTINUE";

      if (
        p1EnteredSelect &&
        needJoin &&
        safeFromLiveFight &&
        allowedByRam &&
        !this._joinTimer &&
        !this.pickInFlight &&
        !this.agentPickedInCurrentSelect &&
        (this.state === "WAIT_P1_BROWSE" || this.state === "IDLE" || this.state === "WAIT_P1_PICK")
      ) {
        this.state = "WAIT_P1_PICK";
        this._joinTimer = setTimeout(async () => {
          this._joinTimer = null;
          if (!this.hooks.getEnabled() || !this.hooks.getAutoJoin()) return;
          if (this.hooks.getPhase() !== "OUT_OF_MATCH") return;
          if (this.lastInMatchAt && performance.now() - this.lastInMatchAt < 12000) return;
          await this.hooks.pressStartP2();
          this.p2AutoJoinedAt = performance.now();
          this.hooks.onEvent?.("auto_p2_joined", { reason: "p1_browsing_select" });
        }, 350);
      }
      return;
    }

    if (!isConfirm) return;
    if (now - this.lastP1MenuConfirmAt < 450) return;
    this.lastP1MenuConfirmAt = now;
    this.p1MenuConfirms++;

    if (this.p1MenuDirs < 1) return;
    if (this.state === "FOLLOW_PENDING") return;

    const winnerStays = this.hooks.getWinnerStays?.();
    const lockedAt = now;
    const dirsSnapshot = this.p1MenuDirs;
    this.p1MenuDirs = 0;

    // ALWAYS emit p1_fighter_locked so Prefrontal knows immediately what P1 picked,
    // even when autoFollowPick is OFF (Freehand mode)!
    this.hooks.onEvent?.("p1_fighter_locked", {
      p1MenuDirs: dirsSnapshot,
      p1MenuConfirms: this.p1MenuConfirms,
      winnerStays: winnerStays || null
    });

    // Never overwrite a deliberate Prefrontal pick, an in-flight RAM pick, or a defending champion!
    if (winnerStays === "p2" || this.agentPickedInCurrentSelect || this.pickInFlight || this.state === "PICKED") {
      this.state = "PICKED";
      return;
    }

    // If Prefrontal already queued a target fighter, execute THAT immediately instead of random auto-follow!
    if (this.pendingFighter) {
      this.schedulePendingPick(200);
      return;
    }

    // In Freehand Live Agent mode (autoFollow OFF by default), Prefrontal owns the pick completely!
    if (!this.hooks.getAutoFollow()) return;

    // In Live Agent mode, give Prefrontal a generous 14s window to counter-pick deliberately before any fallback!
    const followDelayMs = this.hooks.getCortexProvider() === "agent" ? 14000 : 2800;

    this.state = "FOLLOW_PENDING";
    if (this._followTimer) clearTimeout(this._followTimer);
    this._followTimer = setTimeout(async () => {
      this._followTimer = null;
      if (!this.hooks.getEnabled() || !this.hooks.getAutoJoin() || !this.hooks.getAutoFollow()) return;
      if (this.state !== "FOLLOW_PENDING") return;
      if (this.hooks.getPhase() !== "OUT_OF_MATCH") return;
      if (this.agentPickedInCurrentSelect || this.pickInFlight || this.pendingFighter) {
        if (this.pendingFighter && !this.pickInFlight) this.schedulePendingPick(150);
        else this.state = "PICKED";
        return;
      }
      if (this.hooks.getWinnerStays?.() === "p2") {
        this.state = "PICKED";
        return;
      }
      const curScreen = this.hooks.getRamScreen?.();
      if (curScreen && curScreen !== "CHAR_SELECT") {
        this.state = "PICKED";
        return;
      }
      if (this.lastInMatchAt && performance.now() - this.lastInMatchAt < 12000) {
        this.state = "IDLE";
        return;
      }
      if (this.agentOverridePickAt > lockedAt) {
        this.state = "PICKED";
        return;
      }
      const safeToJoin = !this.lastInMatchAt || performance.now() - this.lastInMatchAt > 14000;
      if (safeToJoin && (!this.p2AutoJoinedAt || performance.now() - this.p2AutoJoinedAt > 20000)) {
        await this.hooks.pressStartP2();
        this.p2AutoJoinedAt = performance.now();
        await new Promise((r) => setTimeout(r, 420));
        if (this.hooks.getPhase() !== "OUT_OF_MATCH") return;
      }
      await this.hooks.randomPickFighterP2({ quiet: this.hooks.getCortexProvider() === "agent" });
      this.state = "PICKED";
      this.agentPickedInCurrentSelect = true;
      this.p2AutoJoinedAt = performance.now();
      this.hooks.onEvent?.("auto_p2_picked", { mode: "follow_p1" });
    }, followDelayMs);
  }
}
