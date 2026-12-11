// Menu Copilot for Retro AI Arena (Auto-2P Join, Follow-Pick & Post-Match Continue)
// Includes strict anti-pause guards so 2P Start is NEVER pressed during or right after a live round.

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

  // Exact emulator RAM signal: we are genuinely on Character Select and P2 hasn't joined yet!
  onRamCharSelectNeedsP2() {
    if (!this.hooks.getEnabled() || !this.hooks.getAutoJoin()) return;
    if (this.hooks.getPhase() !== "OUT_OF_MATCH") return;
    const now = performance.now();
    if (this.lastInMatchAt && now - this.lastInMatchAt < 5000) return;
    if (this.p2AutoJoinedAt && now - this.p2AutoJoinedAt < 4000) return;
    if (this._joinTimer) return;
    this.state = "WAIT_P1_PICK";
    this._joinTimer = setTimeout(async () => {
      this._joinTimer = null;
      if (!this.hooks.getEnabled() || !this.hooks.getAutoJoin()) return;
      if (this.hooks.getPhase() !== "OUT_OF_MATCH") return;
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

    // Wait 6.5s so victory pose / round fade finishes and PRESS START TO KONTINUE is actually onscreen.
    // Abort immediately if a new round resumed, P1 is already browsing Character Select,
    // or RAM is active and we are NOT genuinely on CONTINUE!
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

    // Never treat console splash logos or post-round button tail as Character Select navigation!
    if (this.bootAt && now - this.bootAt < 5000) return;
    if (this.lastMatchEndedAt && now - this.lastMatchEndedAt < 4500) return;
    if (this.lastInMatchAt && now - this.lastInMatchAt < 6500) return;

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
      if (this.state === "PICKED" && now - this.p2AutoJoinedAt > 7000) {
        this.state = "WAIT_P1_PICK";
      }
      const p1EnteredSelect = this.p1MenuConfirms >= 1 || this.state === "WAIT_P1_PICK";
      const needJoin = !this.p2AutoJoinedAt || now - this.p2AutoJoinedAt > 20000;
      const safeFromLiveFight = !this.lastInMatchAt || now - this.lastInMatchAt > 12000;

      if (
        p1EnteredSelect &&
        needJoin &&
        safeFromLiveFight &&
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

    this.state = "FOLLOW_PENDING";
    const lockedAt = now;
    const dirsSnapshot = this.p1MenuDirs;
    this.p1MenuDirs = 0;

    this.hooks.onEvent?.("p1_fighter_locked", {
      p1MenuDirs: dirsSnapshot,
      p1MenuConfirms: this.p1MenuConfirms
    });

    if (this._followTimer) clearTimeout(this._followTimer);
    this._followTimer = setTimeout(async () => {
      this._followTimer = null;
      if (!this.hooks.getEnabled() || !this.hooks.getAutoJoin() || !this.hooks.getAutoFollow()) return;
      if (this.state !== "FOLLOW_PENDING") return;
      if (this.hooks.getPhase() !== "OUT_OF_MATCH") return;
      if (this.lastInMatchAt && performance.now() - this.lastInMatchAt < 12000) {
        this.state = "IDLE";
        return;
      }
      if (this.agentOverridePickAt > lockedAt) {
        this.state = "PICKED";
        return;
      }
      // Only press 2P Start if we are well outside any recent match AND P2 hasn't joined yet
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
