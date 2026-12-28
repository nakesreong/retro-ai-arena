// Menu Copilot for Retro AI Arena (v24 — Queued RAM-Guided pick_fighter, Auto-2P Join & Race-Free Follow-Pick)
// Strict anti-pause guards guarantee 2P Start is NEVER pressed during or right after a live round.

import { findPsxMktNextStep, PSX_MKT_SELECT_GRID } from "./ram_profiles.js";

function findSafeWiggleDir(charRaw) {
  for (let r = 0; r < PSX_MKT_SELECT_GRID.length; r++) {
    for (let c = 0; c < PSX_MKT_SELECT_GRID[r].length; c++) {
      if (PSX_MKT_SELECT_GRID[r][c] === charRaw) {
        if (c > 0 && PSX_MKT_SELECT_GRID[r][c - 1] !== null) return "LEFT";
        if (c + 1 < PSX_MKT_SELECT_GRID[r].length && PSX_MKT_SELECT_GRID[r][c + 1] !== null) return "RIGHT";
        if (r + 1 < PSX_MKT_SELECT_GRID.length && PSX_MKT_SELECT_GRID[r + 1][c] !== null) return "DOWN";
        if (r > 0 && PSX_MKT_SELECT_GRID[r - 1][c] !== null) return "UP";
      }
    }
  }
  return "LEFT";
}

const TOWER_COLUMN_STEPS = {
  novice: 0,
  warrior: 1,
  master: 2,
  champion: 3
};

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
    this.pauseOnNextRoundIntro = false;
    this.lastRamContinuePulseAt = 0;
    this.lastRamContinueScreen = null;
    this.towerColumn = "warrior"; // novice (0) | warrior (1) | master (2) | champion (3)
    this.autoPauseOnContinue = true;
    this._joinTimer = null;
    this._followTimer = null;
    this._continueTimer = null;
    this._pendingPickTimer = null;
    this._autoPauseTimer = null;
    this._destinyTimer = null;
  }

  configureTower({ towerColumn, autoPauseOnContinue } = {}) {
    if (typeof towerColumn === "string") {
      const col = towerColumn.trim().toLowerCase();
      if (col in TOWER_COLUMN_STEPS) this.towerColumn = col;
    }
    if (autoPauseOnContinue !== undefined) {
      this.autoPauseOnContinue = Boolean(autoPauseOnContinue);
    }
    this.hooks.onEvent?.("tower_config_updated", {
      towerColumn: this.towerColumn,
      autoPauseOnContinue: this.autoPauseOnContinue
    });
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
    if (this._autoPauseTimer) {
      clearTimeout(this._autoPauseTimer);
      this._autoPauseTimer = null;
    }
    if (this._destinyTimer) {
      clearTimeout(this._destinyTimer);
      this._destinyTimer = null;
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
    this.pauseOnNextRoundIntro = false;
    this.lastRamContinuePulseAt = 0;
    this.lastRamContinueScreen = null;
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

  onUnpaused() {
    if (!this.hooks.getEnabled()) return;
    const ram = this.hooks.getRamSnapshot?.();
    if (!ram?.supported) return;
    if (ram.screen === "CHAR_SELECT" && this.pendingFighter && !this.pickInFlight && !this.agentPickedInCurrentSelect) {
      this.schedulePendingPick(260);
      return;
    }
    // Only auto-pulse CONTINUE in standalone/offline mode (or if autoJoinP2 is explicitly enabled).
    // In Live Agent mode with autoJoinP2=false, the agent owns START & Pause directly with zero hidden rails!
    if (
      ram.screen === "CONTINUE" &&
      this.hooks.getAutoJoin() &&
      this.hooks.getCortexProvider?.() !== "agent" &&
      this.hooks.getPhase() === "OUT_OF_MATCH" &&
      ram.p1Human &&
      !ram.p2Human &&
      !this._continueTimer
    ) {
      this._startContinuePulseLoop({ initialDelayMs: 280, maxAttempts: 12 });
    }
  }

  _startContinuePulseLoop({ initialDelayMs = 1100, intervalMs = 1400, maxAttempts = 12 } = {}) {
    this.clearTimers();
    this.state = "POST_MATCH_CONTINUE";
    const fireContinuePulse = async (attempt) => {
      this._continueTimer = null;
      if (!this.hooks.getEnabled() || !this.hooks.getAutoJoin()) return;
      if (this.hooks.getPhase() !== "OUT_OF_MATCH") return;
      const snap = this.hooks.getRamSnapshot?.();
      const curScreen = snap?.screen || this.hooks.getRamScreen?.();
      if (snap?.p2Human) {
        this.state = "WAIT_P1_PICK";
        return;
      }
      if (curScreen && curScreen !== "CONTINUE" && curScreen !== "CHAR_SELECT") return;
      // If emulator is currently paused (e.g., Player 1 manually paused), hold our pulse counter without wasting attempts!
      if (this.hooks.getPaused?.()) {
        this._continueTimer = setTimeout(() => fireContinuePulse(attempt), 700);
        return;
      }
      await this.hooks.pressStartP2();
      this.p2AutoJoinedAt = performance.now();
      this.hooks.onEvent?.("auto_p2_continue", { pulse: attempt, reason: "ram_continue_screen" });
      if (attempt < maxAttempts) {
        this._continueTimer = setTimeout(() => fireContinuePulse(attempt + 1), intervalMs);
      } else {
        this.state = "WAIT_P1_PICK";
      }
    };
    this._continueTimer = setTimeout(() => fireContinuePulse(1), initialDelayMs);
  }

  // Closed-loop RAM-guided fighter picker for PS1 Mortal Kombat Trilogy!
  // Zero hidden side-effects: pick NEVER silently unpauses the emulator or steals START in PvP!
  // If paused or CHAR_SELECT is not open yet, cleanly queues `pendingFighter` and waits for explicit resume / CHAR_SELECT.
  async pickFighterByRam(targetQuery, { pauseOnRound = false } = {}) {
    const query = String(targetQuery || "").trim();
    if (!query) return { ok: false, reason: "empty_target" };
    if (pauseOnRound) this.pauseOnNextRoundIntro = true;

    // Cancel any pending Tower CONTINUE auto-pause timer, but NEVER auto-unpause the emulator behind the agent's back!
    if (this._autoPauseTimer) {
      clearTimeout(this._autoPauseTimer);
      this._autoPauseTimer = null;
    }
    if (this.hooks.getPaused?.()) {
      this.pendingFighter = query;
      const ramPaused = this.hooks.getRamSnapshot?.();
      this.hooks.onEvent?.("ram_p2_pick_queued", {
        target: query,
        screen: ramPaused?.screen || null,
        paused: true,
        waitingForUnpause: true
      });
      return {
        ok: true,
        mode: "queued_while_paused",
        fighter: query,
        screen: ramPaused?.screen || null
      };
    }

    const ram0 = this.hooks.getRamSnapshot?.();
    if (!ram0?.supported || ram0.profile !== "psx_mkt") {
      this.onAgentManualPick();
      await this.hooks.randomPickFighterP2({ quiet: true });
      this.agentPickedInCurrentSelect = true;
      return { ok: true, mode: "fallback_random" };
    }

    // If we aren't on CHAR_SELECT yet, queue the pick cleanly.
    // In `fighting_2p` Live Agent mode, do NOT secretly fire START as a side-effect of `pick` —
    // keep START explicit (only `tower_solo` autonomous dojo advances menus automatically).
    if (ram0.screen !== "CHAR_SELECT") {
      this.pendingFighter = query;
      if (this._followTimer) {
        clearTimeout(this._followTimer);
        this._followTimer = null;
      }
      const isTowerSolo = this.hooks.getSessionMode?.() === "tower_solo";
      const enterableMenu =
        ram0.screen === "CONTINUE" ||
        ram0.screen === "TITLE_OR_MENU" ||
        ram0.screen === "MODE_SELECT" ||
        ram0.screen === "STORY_DEMO" ||
        ram0.screen === "GAME_OVER" ||
        ram0.screen === "POST_MATCH_MENU";
      if (isTowerSolo && enterableMenu && !ram0.inMatch) {
        this.lastRamContinuePulseAt = performance.now();
        this.lastRamContinueScreen = ram0.screen;
        if (ram0.screen === "POST_MATCH_MENU") {
          await this.hooks.runSequence([
            { hold: ["LP"], ms: 160, gap: 110 },
            { hold: ["HP"], ms: 120, gap: 80 }
          ]);
        } else {
          await this.hooks.pressStartP2();
        }
        this.p2AutoJoinedAt = performance.now();
      }
      this.hooks.onEvent?.("ram_p2_pick_queued", { target: query, screen: ram0.screen });
      return { ok: true, mode: "queued_for_char_select", fighter: query, screen: ram0.screen };
    }

    // Note: in PS1 MKT FLUFF.BIN @ 0x801055e0, P2 cursor ALWAYS resets to Rain (0x1a) on a fresh CHAR_SELECT.
    // If previous champion was Rain, verify via live cursor wiggle below instead of blindly aborting as locked!
    const isDefaultRainSlot = ram0.p2CharRaw === 0x1a;
    if (ram0.winnerStays === "p2" && ram0.p2Human && !isDefaultRainSlot) {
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
        await new Promise((r) => setTimeout(r, 520));
      }

      // v38.3 CHAR_SELECT fade-in guard: wait specifically for P2's OWN pedestal (`isPedestalB`),
      // NOT P1's `isPedestalA`! Waiting on P1 broke 0-step Rain (0x1a) picks by firing LP/HP into P2's spawn lockout.
      for (let waitIter = 0; waitIter < 14; waitIter++) {
        const rWait = this.hooks.getRamSnapshot?.();
        if (!rWait?.supported || rWait.screen !== "CHAR_SELECT") break;
        const dbg = rWait.selectDebug;
        if (!dbg || dbg.isPedestalB) break;
        await new Promise((r) => setTimeout(r, 100));
      }

      let stuckCount = 0;
      let prevRaw = -1;
      let didMoveCursor = false;
      let wiggleAttempts = 0;
      for (let iter = 0; iter < 24; iter++) {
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
          // v38.3 Rain (0x1a) zero-step lock fix:
          // When cursor starts ALREADY on the target tile (Rain is PS1 MKT's default P2 slot!),
          // prove CHAR_SELECT is out of input lockout by wiggling 1 step to a neighbor and letting BFS step back!
          if (!didMoveCursor && wiggleAttempts < 4) {
            wiggleAttempts++;
            const wiggleDir = findSafeWiggleDir(step.targetRaw);
            await this.hooks.runSequence([{ hold: [wiggleDir], ms: 96, gap: 150 }]);
            const afterWiggle = this.hooks.getRamSnapshot?.();
            if (!afterWiggle?.supported || afterWiggle.screen !== "CHAR_SELECT") {
              return { ok: true, mode: "ram_screen_advanced", fighter: afterWiggle?.p2FighterId || null };
            }
            if (afterWiggle.p2CharRaw !== step.targetRaw) {
              // Confirmed live cursor responsiveness — BFS will now step cleanly back onto targetRaw and lock!
              didMoveCursor = true;
              prevRaw = afterWiggle.p2CharRaw;
              stuckCount = 0;
              continue;
            }
            // Cursor didn't budge: if winnerStays === "p2" on Rain and 2 wiggles failed, Rain is truly locked as champion!
            if (afterWiggle.winnerStays === "p2" && wiggleAttempts >= 2) {
              this.state = "PICKED";
              this.agentPickedInCurrentSelect = true;
              return { ok: false, reason: "defending_champion_locked", fighter: afterWiggle.p2FighterId };
            }
            await new Promise((r) => setTimeout(r, 200));
            continue;
          }

          // Wait briefly for PS1 pedestal/cursor settle and verify we didn't overshoot to a neighbor tile
          await new Promise((r) => setTimeout(r, 100));
          const verify = this.hooks.getRamSnapshot?.();
          if (verify?.supported && verify.screen === "CHAR_SELECT" && verify.p2CharRaw !== step.targetRaw) {
            prevRaw = -1;
            continue;
          }
          // Triple-pulse safe confirm (LP -> HP -> LP) so pcsx_rearmed auto-frameskip never drops lock-in!
          // Never presses START so it can't pause or trigger UP+START random select.
          await this.hooks.runSequence([
            { hold: ["LP"], ms: 165, gap: 95 },
            { hold: ["HP"], ms: 165, gap: 140 },
            { hold: ["LP"], ms: 165, gap: 70 }
          ]);
          const confirmed = this.hooks.getRamSnapshot?.() || verify || ram;
          this.state = "PICKED";
          this.agentPickedInCurrentSelect = true;
          this.agentOverridePickAt = performance.now();
          this.p2AutoJoinedAt = performance.now();
          this.hooks.onEvent?.("ram_p2_picked", {
            target: query,
            confirmedRaw: step.targetRaw,
            fighter: confirmed.p2FighterId,
            wiggleAttempts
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
          if (stuckCount >= 7) {
            // Cursor didn't move 7 times (e.g. P2 slot already locked) -> log diagnostics, confirm safely & exit
            this.hooks.onEvent?.("ram_p2_pick_failed", {
              reason: "cursor_locked",
              target: query,
              p2CharRaw: ram.p2CharRaw,
              fighter: ram.p2FighterId,
              selectDebug: ram.selectDebug || null
            });
            await this.hooks.runSequence([{ hold: ["LP"], ms: 150 }]);
            this.state = "PICKED";
            this.agentPickedInCurrentSelect = true;
            return { ok: false, reason: "cursor_locked", fighter: ram.p2FighterId };
          }
        } else {
          if (prevRaw !== -1) didMoveCursor = true;
          stuckCount = 0;
          prevRaw = ram.p2CharRaw;
        }
        // 96ms press + 135ms release gap (~5.8 PS1 frames): resilient against pcsx_rearmed auto-frameskip, zero overshoot!
        await this.hooks.runSequence([{ hold: [step.dir], ms: 96, gap: 135 }]);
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
    if (ramScreen === "VS_SCREEN" || ramScreen === "ROUND_INTRO") {
      if (this.pauseOnNextRoundIntro) {
        this.pauseOnNextRoundIntro = false;
        const snap = this.hooks.getRamSnapshot?.();
        setTimeout(() => {
          this.hooks.onPickAutoPause?.({
            fighter: snap?.p2FighterId || null,
            screen: ramScreen
          });
        }, ramScreen === "VS_SCREEN" ? 350 : 120);
      }
      return;
    }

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
        if (this.pendingFighter) this.schedulePendingPick(650);
      } else if (this.pendingFighter) {
        this.schedulePendingPick(380);
      }
      return;
    }

    if (ramScreen === "CONTINUE") {
      this.agentPickedInCurrentSelect = false;
      // In tower_solo:
      // 1) If Prefrontal already queued `pendingFighter`, press START immediately to enter CHAR_SELECT.
      // 2) Otherwise (if `autoPauseOnContinue` is enabled), auto-pause cleanly at 900ms so the 9-second
      //    countdown NEVER expires into the attract story while Prefrontal inspects telemetry & edits engrams!
      if (isTowerSolo) {
        if (this.pendingFighter && (this.lastRamContinueScreen !== "CONTINUE" || now - this.lastRamContinuePulseAt > 2200)) {
          this.lastRamContinuePulseAt = now;
          this.lastRamContinueScreen = "CONTINUE";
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
        } else if (!this.pendingFighter && this.autoPauseOnContinue) {
          this.clearTimers();
          this._autoPauseTimer = setTimeout(() => {
            this._autoPauseTimer = null;
            if (!this.hooks.getEnabled() || this.pendingFighter) return;
            const curScreen = this.hooks.getRamScreen?.();
            if (curScreen !== "CONTINUE") return;
            this.hooks.onTowerAutoPause?.("continue_screen");
          }, 900);
        }
        return;
      }
      // Instant RAM-verified Continue window (PS1 MKT gstate=0x03 or 0x0B):
      // PS1 CD-ROM load can lock input for ~4-6s after gstate switches to CONTINUE, so keep pulsing
      // cleanly across the full countdown (up to 12 pulses x 1.4s = ~17s) while unpaused!
      if (p1Human && !p2Human && now - this.lastRamContinuePulseAt > 3200) {
        this.lastRamContinuePulseAt = now;
        this.lastRamContinueScreen = "CONTINUE";
        this._startContinuePulseLoop({ initialDelayMs: 1100, intervalMs: 1400, maxAttempts: 12 });
      }
      return;
    }

    // TowerMenuPilot (v29.0): seamlessly navigate Choose Your Destiny (`VERSUS_OR_LADDER` = 0x11)
    // to the configured tower column (novice / warrior / master / champion) without manual pad seqs!
    if (isTowerSolo && ramScreen === "VERSUS_OR_LADDER") {
      this.clearTimers();
      const col = this.towerColumn in TOWER_COLUMN_STEPS ? this.towerColumn : "warrior";
      const stepsRight = TOWER_COLUMN_STEPS[col];
      this._destinyTimer = setTimeout(async () => {
        this._destinyTimer = null;
        if (!this.hooks.getEnabled() || this.hooks.getPhase() !== "OUT_OF_MATCH") return;
        const curScreen = this.hooks.getRamScreen?.();
        if (curScreen && curScreen !== "VERSUS_OR_LADDER") return;
        const seq = [];
        for (let i = 0; i < stepsRight; i++) {
          seq.push({ hold: ["RIGHT"], ms: 90, gap: 140 });
        }
        seq.push({ hold: ["HP"], ms: 160, gap: 110 });
        seq.push({ hold: ["START"], ms: 160 });
        await this.hooks.runSequence(seq);
        this.hooks.onEvent?.("tower_destiny_selected", { column: col, stepsRight });
      }, 850);
      return;
    }

    // TowerMenuPilot (v30.0): smoothly step through STORY_DEMO (0x0a) -> TITLE_OR_MENU (0x00) ->
    // MODE_SELECT (0x01) / POST_MATCH_MENU (0x14 4-cube menu via HP!) -> CHAR_SELECT (0x04) whenever a pick is queued!
    if (
      isTowerSolo &&
      (ramScreen === "TITLE_OR_MENU" ||
        ramScreen === "MODE_SELECT" ||
        ramScreen === "POST_MATCH_MENU" ||
        ramScreen === "STORY_DEMO" ||
        ramScreen === "GAME_OVER") &&
      this.pendingFighter
    ) {
      const screenChanged = this.lastRamContinueScreen !== ramScreen;
      if (screenChanged || now - this.lastRamContinuePulseAt > 2200) {
        this.lastRamContinuePulseAt = now;
        this.lastRamContinueScreen = ramScreen;
        this.clearTimers();
        this._continueTimer = setTimeout(async () => {
          this._continueTimer = null;
          if (!this.hooks.getEnabled() || !this.pendingFighter) return;
          const curScreen = this.hooks.getRamScreen?.();
          if (curScreen && curScreen !== ramScreen) return;
          if (ramScreen === "POST_MATCH_MENU") {
            await this.hooks.runSequence([
              { hold: ["LP"], ms: 160, gap: 110 },
              { hold: ["HP"], ms: 120, gap: 80 }
            ]);
          } else {
            await this.hooks.pressStartP2();
          }
          this.p2AutoJoinedAt = performance.now();
          this.hooks.onEvent?.("auto_p2_joined", { reason: `tower_solo_${ramScreen.toLowerCase()}` });
        }, 680);
      }
      return;
    }

    if (ramScreen === "VS_SCREEN" || ramScreen === "ROUND_INTRO") {
      this.clearTimers();
      this.clearPendingPickTimer();
      // v30.0 fix: once the match actually launches, clear any consumed/stale pendingFighter from CHAR_SELECT
      // so `autoPauseOnContinue` fires reliably when this run ends on CONTINUE!
      this.pendingFighter = null;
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

  onMatchExited(sessionMode = "fighting_2p") {
    const now = performance.now();
    this.lastMatchEndedAt = now;
    this.agentPickedInCurrentSelect = false;
    if (!this.hooks.getEnabled() || !this.hooks.getAutoJoin()) return;

    // In tower_solo (or when RAM already armed CONTINUE / auto-pause on this same tick),
    // never wipe the freshly armed TowerMenuPilot timers or schedule the 6.5s PvP auto-join fallback!
    if (sessionMode === "tower_solo") {
      this.state = "POST_MATCH_CONTINUE";
      return;
    }
    if (this._continueTimer || this._autoPauseTimer) {
      this.state = "POST_MATCH_CONTINUE";
      return;
    }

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
