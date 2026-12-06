// Console-aware 6-Button Mobile Touch Controller (Sega MD & PlayStation 1)
// Gliding 8-way D-Pad (quarter-circles without lifting thumb) + ergonomic 6-button arc + quick specials

import { CONSOLES } from "./consoles.js";

export class TouchPadController {
  constructor({ dpadEl, actionButtons, quickButtons, onPress, onRelease, onMacro }) {
    this.dpadEl = dpadEl;
    this.actionButtons = actionButtons;
    this.quickButtons = quickButtons;
    this.onPress = onPress;
    this.onRelease = onRelease;
    this.onMacro = onMacro;

    this.system = "md";
    this.dpadPointerId = null;
    this.activeDirs = new Set();
    this.buttonPointers = new Map();
    this.activeActionCount = new Map();
    this.hapticsEnabled = true;

    this._bindDpad();
    this._bindActionButtons();
    this._bindQuickButtons();
  }

  setSystem(consoleId) {
    this.releaseAll();
    this.system = CONSOLES[consoleId] ? consoleId : "md";
    const sub = CONSOLES[this.system].buttonSubLabels;
    for (const btn of this.actionButtons) {
      const action = btn.dataset.action;
      const small = btn.querySelector("small");
      if (small && sub[action]) small.textContent = sub[action];
    }
  }

  _actionToRp(action) {
    const sys = CONSOLES[this.system] || CONSOLES.md;
    return sys.actionToRetroPad[action] || null;
  }

  _vibrate(ms = 10) {
    if (this.hapticsEnabled && navigator.vibrate) {
      try {
        navigator.vibrate(ms);
      } catch {
        // Ignore
      }
    }
  }

  _incAction(action) {
    const prev = this.activeActionCount.get(action) || 0;
    this.activeActionCount.set(action, prev + 1);
    if (prev === 0) {
      const rp = this._actionToRp(action);
      if (rp) this.onPress(rp, action);
    }
  }

  _decAction(action) {
    const prev = this.activeActionCount.get(action) || 0;
    if (prev <= 1) {
      this.activeActionCount.delete(action);
      const rp = this._actionToRp(action);
      if (rp) this.onRelease(rp, action);
    } else {
      this.activeActionCount.set(action, prev - 1);
    }
  }

  _setDpadDirs(nextDirs) {
    let changed = false;
    for (const d of this.activeDirs) {
      if (!nextDirs.has(d)) {
        this._decAction(d);
        changed = true;
      }
    }
    for (const d of nextDirs) {
      if (!this.activeDirs.has(d)) {
        this._incAction(d);
        changed = true;
      }
    }
    if (changed) {
      this.activeDirs = nextDirs;
      this._renderDpadVisual();
      if (nextDirs.size > 0) this._vibrate(8);
    }
  }

  _renderDpadVisual() {
    if (!this.dpadEl) return;
    for (const dir of ["UP", "DOWN", "LEFT", "RIGHT"]) {
      const seg = this.dpadEl.querySelector(`[data-dir="${dir}"]`);
      if (seg) seg.classList.toggle("active", this.activeDirs.has(dir));
    }
  }

  _computeDirsFromPoint(clientX, clientY) {
    const rect = this.dpadEl.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = clientX - cx;
    const dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    const deadzone = rect.width * 0.13;
    const dirs = new Set();
    if (dist < deadzone) return dirs;

    const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
    if (angle >= -157.5 && angle <= -22.5) dirs.add("UP");
    if (angle >= 22.5 && angle <= 157.5) dirs.add("DOWN");
    if (angle >= -67.5 && angle <= 67.5) dirs.add("RIGHT");
    if (angle <= -112.5 || angle >= 112.5) dirs.add("LEFT");
    return dirs;
  }

  _bindDpad() {
    if (!this.dpadEl) return;

    this.dpadEl.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      this.dpadEl.setPointerCapture(e.pointerId);
      this.dpadPointerId = e.pointerId;
      this._setDpadDirs(this._computeDirsFromPoint(e.clientX, e.clientY));
    });

    this.dpadEl.addEventListener("pointermove", (e) => {
      if (e.pointerId !== this.dpadPointerId) return;
      e.preventDefault();
      this._setDpadDirs(this._computeDirsFromPoint(e.clientX, e.clientY));
    });

    const endDpad = (e) => {
      if (e.pointerId !== this.dpadPointerId) return;
      e.preventDefault();
      this.dpadPointerId = null;
      this._setDpadDirs(new Set());
    };

    this.dpadEl.addEventListener("pointerup", endDpad);
    this.dpadEl.addEventListener("pointercancel", endDpad);
    this.dpadEl.addEventListener("lostpointercapture", endDpad);
  }

  _bindActionButtons() {
    for (const btn of this.actionButtons) {
      const action = btn.dataset.action;
      if (!action) continue;

      btn.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        btn.setPointerCapture(e.pointerId);
        if (!this.buttonPointers.has(e.pointerId)) {
          this.buttonPointers.set(e.pointerId, action);
          this._incAction(action);
          btn.classList.add("active");
          this._vibrate(12);
        }
      });

      const release = (e) => {
        const held = this.buttonPointers.get(e.pointerId);
        if (!held) return;
        e.preventDefault();
        this.buttonPointers.delete(e.pointerId);
        this._decAction(held);
        btn.classList.remove("active");
      };

      btn.addEventListener("pointerup", release);
      btn.addEventListener("pointercancel", release);
      btn.addEventListener("lostpointercapture", release);
    }
  }

  _bindQuickButtons() {
    for (const btn of this.quickButtons) {
      const macro = btn.dataset.macro;
      if (!macro) continue;
      btn.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        btn.classList.add("active");
        this._vibrate(16);
        if (this.onMacro) this.onMacro(macro);
        setTimeout(() => btn.classList.remove("active"), 180);
      });
    }
  }

  releaseAll() {
    this._setDpadDirs(new Set());
    for (const [pid, action] of this.buttonPointers.entries()) {
      this._decAction(action);
      this.buttonPointers.delete(pid);
    }
    for (const btn of this.actionButtons) btn.classList.remove("active");
  }
}
