// Menu Copilot for Retro AI Arena (v22 — RAM-Guided pick_fighter, Auto-2P Join, Continue & Follow-Pick)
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
    this.lastP1MenuConfirmAt = 0;
    this.p2AutoJoinedAt = 0;
    this.agentOverridePickAt = 0;
    this.lastRamContinuePulseAt = 0;
    this._joinTimer = null;
    this._followTimer = null;
    this._continueTimer = null;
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

  onRomLoaded() {
    this.clearTimers();
    this.bootAt = performance.now();
    this.lastInMatchAt = 0;
    this.lastMatchEndedAt = 0;
    this.state = "WAIT_P1_BROWSE";
    this.p1MenuDirs = 0;
    this.p1MenuConfirms = 0;
    this.lastP1MenuConfirmAt = 0;
    this.p2AutoJoinedAt = 0;
    this.lastRamContinuePulseAt = 0;
  }

  onInMatchTick() {
    this.lastInMatchAt = performance.now();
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

  // Closed-loop RAM-guided fighter picker for PS1 Mortal Kombat Trilogy!
  // Prefrontal thinks "I want Kung Lao" -> sends {"type":"pick_fighter","fighter":"kung_lao"}
  // -> Cerebellum steps P2 cursor along shortest BFS path, confirms exact p2CharRaw in RAM, and presses LP!
  async pickFighterByRam(targetQuery) {
    this.onAgentManualPick();
    const ram0 = this.hooks.getRamSnapshot?.();
    if (!ram0?.supported || ram0.profile !== "psx_mkt") {
      await this.hooks.randomPickFighterP2({ quiet: true });
      return { ok: true, mode: "fallback_random" };
    }
    if (ram0.screen === "VS_SCREEN" || ram0.inMatch) {
      return { ok: false, reason: "already_in_match", fighter: ram0.p2FighterId };
    }
    if (ram0.screen !== "CHAR_SELECT") {
      // If on CONTINUE, press Start first and wait briefly for CHAR_SELECT
      if (ram0.screen === "CONTINUE" || !ram0.p2Human) {
        await this.hooks.pressStartP2();
        this.p2AutoJoinedAt = performance.now();
        await new Promise((r) => setTimeout(r, 450));
      }
    } else if (!ram0.p2Human) {
      await this.hooks.pressStartP2();
      this.p2AutoJoinedAt = performance.now();
      await new Promise((r) => setTimeout(r, 420));
    }

    let stuckCount = 0;
    let prevRaw = -1;
    for (let iter = 0; iter < 14; iter++) {
      const ram = this.hooks.getRamSnapshot?.();
      if (!ram?.supported || ram.screen !== "CHAR_SELECT") {
        return { ok: true, mode: "ram_screen_advanced", fighter: ram?.p2FighterId || null };
      }
      const step = findPsxMktNextStep(ram.p2CharRaw, targetQuery);
      if (!step.supported) {
        await this.hooks.randomPickFighterP2({ quiet: true });
        return { ok: false, reason: step.reason, mode: "fallback_random" };
      }
      if (step.arrived) {
        await this.hooks.runSequence([{ hold: ["LP"], ms: 150, gap: 70 }]);
        this.p2AutoJoinedAt = performance.now();
        this.hooks.onEvent?.("ram_p2_picked", { target: targetQuery, confirmedRaw: ram.p2CharRaw, fighter: ram.p2FighterId });
        return { ok: true, mode: "ram_exact", fighter: ram.p2FighterId, raw: ram.p2CharRaw };
      }
      if (ram.p2CharRaw === prevRaw) {
        stuckCount++;
        if (stuckCount >= 3) {
          // Cursor didn't move 3 times (e.g. P2 slot is locked as defending champion) -> confirm safely & exit
          await this.hooks.runSequence([{ hold: ["LP"], ms: 140 }]);
          return { ok: false, reason: "cursor_locked", fighter: ram.p2FighterId };
        }
      } else {
        stuckCount = 0;
        prevRaw = ram.p2CharRaw;
      }
      await this.hooks.runSequence([{ hold: [step.dir], ms: 85, gap: 75 }]);
    }
    return { ok: false, reason: "max_steps_reached" };
  }

  // Exact emulator RAM screen transitions (PS1 MKT gstate=0x03/0x04/0x09/0x14, Sega UMKT)
  onRamScreenChanged(ramScreen, { p1Human = true, p2Human = false, winnerStays = null } = {}) {
    if (!this.hooks.getEnabled() || !this.hooks.getAutoJoin()) return;
    if (this.hooks.getPhase() !== "OUT_OF_MATCH") return;

    const now = performance.now();
    if (ramScreen === "CHAR_SELECT") {
      // Cancel any leftover post-match continue timer the instant Character Select opens
      if (this._continueTimer) {
        clearTimeout(this._continueTimer);
        this._continueTimer = null;
      }
      if (winnerStays === "p2" && p2Human) {
        // Defending champion stays locked on 2P in MK Trilogy — do not move cursor!
        this.state = "PICKED";
        this.p2AutoJoinedAt = now;
        return;
      }
      if (this.state === "POST_MATCH_CONTINUE" || this.state === "IDLE") {
        this.state = "WAIT_P1_PICK";
      }
      if (!p2Human) {
        this.onRamCharSelectNeedsP2();
      }
      return;
    }

    if (ramScreen === "CONTINUE") {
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

    if (ramScreen === "VS_SCREEN" || ramScreen === "ROUND_INTRO") {
      this.clearTimers();
      this.state = "PICKED";
    }
  }

  // Exact emulator RAM signal: we are genuinely on Character Select and P2 hasn't joined yet!
  onRamCharSelectNeedsP2() {
    if (!this.hooks.getEnabled() || !this.hooks.getAutoJoin()) return;
    if (this.hooks.getPhase() !== "OUT_OF_MATCH") return;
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
    }, 320);
  }

  onMatchExited() {
    const now = performance.now();
    this.lastMatchEndedAt = now;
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
      if (this.state === "PICKED" && winnerStays !== "p2" && now - this.p2AutoJoinedAt > 7000) {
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
    if (!this.hooks.getAutoFollow() || this.state === "FOLLOW_PENDING") return;

    const winnerStays = this.hooks.getWinnerStays?.();
    const lockedAt = now;
    const dirsSnapshot = this.p1MenuDirs;
    this.p1MenuDirs = 0;

    this.hooks.onEvent?.("p1_fighter_locked", {
      p1MenuDirs: dirsSnapshot,
      p1MenuConfirms: this.p1MenuConfirms,
      winnerStays: winnerStays || null
    });

    // If P2 is the defending champion in MK Trilogy ("winner stays"), P2 is already locked by the game!
    if (winnerStays === "p2") {
      this.state = "PICKED";
      return;
    }

    this.state = "FOLLOW_PENDING";
    if (this._followTimer) clearTimeout(this._followTimer);
    this._followTimer = setTimeout(async () => {
      this._followTimer = null;
      if (!this.hooks.getEnabled() || !this.hooks.getAutoJoin() || !this.hooks.getAutoFollow()) return;
      if (this.state !== "FOLLOW_PENDING") return;
      if (this.hooks.getPhase() !== "OUT_OF_MATCH") return;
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
      this.p2AutoJoinedAt = performance.now();
      this.hooks.onEvent?.("auto_p2_picked", { mode: "follow_p1" });
    }, 4200);
  }
}
