// Real-time Framebuffer Vision for 16-bit & 32-bit 2D Fighting Games (Sega MD + PS1)
// Reads live rendered pixels directly with round-transition hysteresis and monotonic HP filtering.

export function patchCanvasPreserveDrawingBuffer(canvas) {
  if (!canvas || canvas.__arenaPatched) return;
  const origGetContext = canvas.getContext.bind(canvas);
  canvas.getContext = function (type, attrs) {
    if (type === "webgl" || type === "webgl2" || type === "experimental-webgl") {
      return origGetContext(type, { ...(attrs || {}), preserveDrawingBuffer: true });
    }
    return origGetContext(type, attrs);
  };
  canvas.__arenaPatched = true;
}

function median3(arr) {
  if (arr.length === 0) return 100;
  if (arr.length === 1) return arr[0];
  const sorted = [...arr].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

export class ArenaVision {
  constructor(emuCanvas) {
    this.emuCanvas = emuCanvas;
    this.sampleW = 160;
    this.sampleH = 120;
    this.off = document.createElement("canvas");
    this.off.width = this.sampleW;
    this.off.height = this.sampleH;
    this.ctx = this.off.getContext("2d", { willReadFrequently: true });

    this.snapCanvas = document.createElement("canvas");
    this.snapCtx = this.snapCanvas.getContext("2d");

    // Ultra-lightweight 16x12 offscreen canvas (192 px) for 1Hz non-fighting `world_shift` scene transitions
    this.worldW = 16;
    this.worldH = 12;
    this.worldOff = document.createElement("canvas");
    this.worldOff.width = this.worldW;
    this.worldOff.height = this.worldH;
    this.worldCtx = this.worldOff.getContext("2d", { willReadFrequently: true });

    this.reset();
  }

  reset() {
    this.prevLuma = null;
    this.p1HpSmooth = 100;
    this.p2HpSmooth = 100;
    this.p1Samples = [];
    this.p2Samples = [];
    this.inMatchFrames = 0;
    this.fullRefillFrames = 0;
    this.staleZeroFrames = 0;
    this.phase = "OUT_OF_MATCH"; // OUT_OF_MATCH | IN_ROUND | ROUND_TRANSITION
    this.lastBarsSeenAt = 0;
    this.barsLostAt = 0;
    this.roundStartedAt = 0;
    this.minP1InRound = 100;
    this.minP2InRound = 100;
    this.koReportedForRound = false;
    this.lockedBarY = null;
    this.staticFrames = 0;
    this.prevWorldRgb = null;
    this.prevWorldLuma = null;
    this.lastWorldShiftAt = 0;

    this.state = {
      inMatch: false,
      phase: "OUT_OF_MATCH",
      p1Hp: 100,
      p2Hp: 100,
      p1X: 0.3,
      p2X: 0.7,
      distance: "mid",
      p1Airborne: false,
      p2FacesLeft: true,
      p1Motion: 0,
      p2Motion: 0,
      screenStatic: false
    };
  }

  // Matches classic arcade fighting health bars:
  // Green (MK3/UMK3), Cyan (Tekken 3), Royal Blue (MK Trilogy / UMKT), Yellow (Tekken 1/SF2/KOF) vs depleted Red
  _isHealthFill(r, g, b) {
    const brightGreen = g >= 108 && g >= r * 0.92 && g > b * 1.3;
    // Tekken 3 glowing cyan/teal health bar (e.g. RGB 21,163,159 .. 77,253,249)
    const brightCyan = g >= 135 && b >= 130 && g > r * 1.55 && b > r * 1.5;
    // Deep royal-blue (MKT/UMKT live & dimmed pause) tightened so Jade's Desert / Waterfront pale sky never freezes HP at 100%
    const brightBlue = b >= 108 && b > r * 1.75 && b > g * 1.42 && r < 95 && g < 115;
    const brightYellow = r >= 170 && g >= 155 && b < 85;
    return brightGreen || brightCyan || brightBlue || brightYellow;
  }

  _isDamageEmpty(r, g, b) {
    const brightRed = r >= 95 && r > g * 1.65 && r > b * 1.65;
    // PS1 MK Trilogy depleted health bar is deep maroon (RGB ~82,0,16 live / ~41,0,8 paused)
    const mktMaroon = r >= 36 && g <= 26 && b <= 28 && r > g * 2.4 && r > b * 2.2;
    // Jade's Desert / sky-tinted translucent depleted bar (dark plum/purple: r 44..115, g <= 28, b 36..108)
    const mktPlum = r >= 44 && r <= 120 && g <= 28 && b >= 32 && b <= 110 && r > g * 2.1 && b > g * 1.8;
    return brightRed || mktMaroon || mktPlum;
  }

  _scanBarOnRow(data, w, y, xStart, xEnd) {
    const span = Math.max(1, xEnd - xStart);
    let fill = 0;
    let green = 0;
    let empty = 0;
    let run = 0;
    let maxRun = 0;
    let gap = 0;
    let segments = 0;
    let inBar = false;
    const rowOffset = y * w * 4;

    for (let x = xStart; x < xEnd; x++) {
      const idx = rowOffset + x * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const isFill = this._isHealthFill(r, g, b);
      const isEmpty = !isFill && this._isDamageEmpty(r, g, b);
      if (isFill || isEmpty) {
        if (isFill) {
          fill++;
          if (g >= 108 && g >= r * 0.92 && g > b * 1.3) green++;
        } else {
          empty++;
        }
        if (!inBar) {
          inBar = true;
          segments++;
          run = 1;
        } else {
          run += gap + 1;
        }
        gap = 0;
        if (run > maxRun) maxRun = run;
      } else if (inBar) {
        gap++;
        if (gap > 1) {
          inBar = false;
          run = 0;
          gap = 0;
        }
      }
    }

    const total = fill + empty;
    const coverage = total / span;
    const runRatio = maxRun / span;
    const detected = coverage >= 0.38 && runRatio >= 0.32 && segments <= 5;
    const hp = detected ? Math.round((fill / Math.max(1, total)) * 100) : null;
    return { detected, hp, fill, empty, total, coverage, runRatio, segments, bestY: y, greenFill: green };
  }

  // Scan P1 and P2 bars together on the same horizontal band.
  // Once a round is active, lock onto lockedBarY ± 1 so bright-red arena skies above the HUD (e.g. Rooftop)
  // can NEVER hijack the scanline and report phantom 0% HP!
  _scanHealthBarPair(data, w, yTop, yBot) {
    const p1x0 = Math.floor(w * 0.04);
    const p1x1 = Math.floor(w * 0.45);
    const p2x0 = Math.floor(w * 0.55);
    const p2x1 = Math.floor(w * 0.96);

    const loY = this.lockedBarY !== null ? Math.max(yTop, this.lockedBarY - 1) : yTop;
    const hiY = this.lockedBarY !== null ? Math.min(yBot, this.lockedBarY + 1) : yBot;

    let bestScore = -1;
    let bestP1 = { detected: false, hp: null, coverage: 0, runRatio: 0, segments: 99, bestY: loY, greenFill: 0 };
    let bestP2 = { detected: false, hp: null, coverage: 0, runRatio: 0, segments: 99, bestY: loY, greenFill: 0 };

    for (let y = loY; y <= hiY; y++) {
      const b1 = this._scanBarOnRow(data, w, y, p1x0, p1x1);
      const b2 = this._scanBarOnRow(data, w, y, p2x0, p2x1);
      if (!b1.detected || !b2.detected) continue;

      // Reject continuous arena skies (like Jade's Desert blue sky!) that also flood the center timer gap (46%..54%)
      const midX0 = Math.floor(w * 0.46);
      const midX1 = Math.floor(w * 0.54);
      let midFill = 0;
      const rowOffset = y * w * 4;
      for (let x = midX0; x < midX1; x++) {
        const idx = rowOffset + x * 4;
        if (this._isHealthFill(data[idx], data[idx + 1], data[idx + 2])) midFill++;
      }
      if (midFill / Math.max(1, midX1 - midX0) >= 0.72) continue;

      // Strongly prefer rows that actually contain live health fill (rejects pure-red sky bands!)
      const hasLiveFill = (b1.fill > 0 ? 1 : 0) + (b2.fill > 0 ? 1 : 0);
      const score = hasLiveFill * 2.0 + b1.runRatio + b2.runRatio + (b1.coverage + b2.coverage) * 0.5;
      if (score > bestScore) {
        bestScore = score;
        bestP1 = b1;
        bestP2 = b2;
      }
    }

    return { p1Bar: bestP1, p2Bar: bestP2 };
  }

  // Reject RetroArch RGUI green menu borders (continuous horizontal green line across the middle timer gap)
  _isRetroArchRguiFrame(data, w, h, p1Bar, p2Bar) {
    if (!p1Bar.detected || !p2Bar.detected) return false;
    // Check if the center gap between P1 and P2 bars (46%..54%) is flooded with green on the detected row
    if (p1Bar.greenFill > 10 && p2Bar.greenFill > 10 && Math.abs(p1Bar.bestY - p2Bar.bestY) <= 2) {
      const y = p1Bar.bestY;
      const x0 = Math.floor(w * 0.46);
      const x1 = Math.floor(w * 0.54);
      let centerGreen = 0;
      const rowOffset = y * w * 4;
      for (let x = x0; x < x1; x++) {
        const idx = rowOffset + x * 4;
        const r = data[idx], g = data[idx + 1], b = data[idx + 2];
        if (g >= 108 && g >= r * 0.92 && g > b * 1.3) centerGreen++;
      }
      if (centerGreen / Math.max(1, x1 - x0) >= 0.55) return true;
    }
    // Also check solid bright green bottom border (RGUI frame encloses bottom edge at y = 94%..99%)
    let bottomGreenRowMax = 0;
    for (let y = Math.floor(h * 0.93); y < h; y++) {
      let gCount = 0;
      const rowOffset = y * w * 4;
      for (let x = Math.floor(w * 0.1); x < Math.floor(w * 0.9); x += 2) {
        const idx = rowOffset + x * 4;
        if (data[idx + 1] >= 115 && data[idx + 1] > data[idx] * 1.35 && data[idx + 1] > data[idx + 2] * 1.35) {
          gCount++;
        }
      }
      if (gCount > bottomGreenRowMax) bottomGreenRowMax = gCount;
    }
    return bottomGreenRowMax >= Math.floor(w * 0.30);
  }

  sample() {
    if (!this.emuCanvas || this.emuCanvas.width === 0 || this.emuCanvas.height === 0) {
      return { ...this.state, p1DeltaHp: 0, p2DeltaHp: 0, roundEnded: false, roundWinner: null, roundReset: false };
    }

    try {
      this.ctx.drawImage(this.emuCanvas, 0, 0, this.sampleW, this.sampleH);
    } catch {
      return { ...this.state, p1DeltaHp: 0, p2DeltaHp: 0, roundEnded: false, roundWinner: null, roundReset: false };
    }

    const now = performance.now();
    const img = this.ctx.getImageData(0, 0, this.sampleW, this.sampleH);
    const data = img.data;
    const w = this.sampleW;
    const h = this.sampleH;

    // Health bar band covers top 6%..21% (works for Sega 224p and PS1 240p fighting HUDs)
    const yTop = Math.floor(h * 0.06);
    const yBot = Math.floor(h * 0.21);
    const { p1Bar, p2Bar } = this._scanHealthBarPair(data, w, yTop, yBot);

    const barsAligned = Math.abs(p1Bar.bestY - p2Bar.bestY) <= 2;
    const barsPresent =
      p1Bar.detected &&
      p2Bar.detected &&
      barsAligned &&
      !this._isRetroArchRguiFrame(data, w, h, p1Bar, p2Bar);
    let roundEnded = false;
    let roundWinner = null;
    let roundReset = false;

    if (barsPresent) {
      // Starting a brand-new round from OUT_OF_MATCH requires healthy starting bars (>= 35% each),
      // permanently blocking red logos (namco/Midway) and portrait grids from triggering phantom rounds!
      const validNewRoundEntry =
        this.phase !== "OUT_OF_MATCH" || ((p1Bar.hp ?? 0) >= 35 && (p2Bar.hp ?? 0) >= 35);

      if (validNewRoundEntry) {
        this.inMatchFrames = Math.min(30, this.inMatchFrames + 1);
      } else {
        this.inMatchFrames = Math.max(0, this.inMatchFrames - 1);
      }
      const pauseDuration = this.barsLostAt ? now - this.barsLostAt : 0;
      if (validNewRoundEntry) {
        this.lastBarsSeenAt = now;
        this.barsLostAt = 0;
      }

      if (this.phase === "OUT_OF_MATCH" && validNewRoundEntry && this.inMatchFrames >= 4) {
        this.phase = "IN_ROUND";
        this.lockedBarY = p1Bar.bestY;
        this.roundStartedAt = now;
        this.p1HpSmooth = p1Bar.hp ?? 100;
        this.p2HpSmooth = p2Bar.hp ?? 100;
        this.p1Samples = [this.p1HpSmooth];
        this.p2Samples = [this.p2HpSmooth];
        this.minP1InRound = this.p1HpSmooth;
        this.minP2InRound = this.p2HpSmooth;
        this.koReportedForRound = false;
      } else if (this.phase === "ROUND_TRANSITION") {
        // Bars came back after inter-round fade / FINISH HIM flash
        this.phase = "IN_ROUND";
        if (pauseDuration >= 650 && p1Bar.hp >= 90 && p2Bar.hp >= 90) {
          roundReset = true;
          this.roundStartedAt = now;
          this.p1HpSmooth = p1Bar.hp;
          this.p2HpSmooth = p2Bar.hp;
          this.p1Samples = [p1Bar.hp];
          this.p2Samples = [p2Bar.hp];
          this.minP1InRound = p1Bar.hp;
          this.minP2InRound = p2Bar.hp;
          this.koReportedForRound = false;
        }
      }
    } else {
      this.inMatchFrames = Math.max(0, this.inMatchFrames - 1);
      if (this.phase === "IN_ROUND") {
        if (!this.barsLostAt) this.barsLostAt = now;
        // Brief flash (< 350ms) stays IN_ROUND; longer enters ROUND_TRANSITION
        if (now - this.barsLostAt >= 350) {
          this.phase = "ROUND_TRANSITION";
        }
      }
      if (this.phase === "ROUND_TRANSITION" && this.lastBarsSeenAt && now - this.lastBarsSeenAt >= 3200) {
        // Truly exited match (character select / title / game over)
        const durMs = this.roundStartedAt ? now - this.roundStartedAt : 0;
        if (!this.koReportedForRound && durMs >= 4000 && (this.minP1InRound < 90 || this.minP2InRound < 90)) {
          roundEnded = true;
          if (this.p1HpSmooth > this.p2HpSmooth + 3) roundWinner = "p1";
          else if (this.p2HpSmooth > this.p1HpSmooth + 3) roundWinner = "p2";
          else roundWinner = "draw";
          this.koReportedForRound = true;
        }
        this.phase = "OUT_OF_MATCH";
        this.lockedBarY = null;
        this.staticFrames = 0;
        this.p1Samples = [];
        this.p2Samples = [];
      }
    }

    const inMatch = this.phase === "IN_ROUND";
    let p1DeltaHp = 0;
    let p2DeltaHp = 0;

    if (inMatch && p1Bar.hp !== null && p2Bar.hp !== null) {
      this.p1Samples.push(p1Bar.hp);
      this.p2Samples.push(p2Bar.hp);
      if (this.p1Samples.length > 3) this.p1Samples.shift();
      if (this.p2Samples.length > 3) this.p2Samples.shift();

      const medP1 = median3(this.p1Samples);
      const medP2 = median3(this.p2Samples);

      // Detect clean in-place new round refill (both bars back to >= 92% after damage)
      const hadSignificantDamage = this.minP1InRound <= 80 || this.minP2InRound <= 80;
      const staleZeroJump =
        (this.p1HpSmooth < 15 && medP1 >= 92) || (this.p2HpSmooth < 15 && medP2 >= 92);

      if ((hadSignificantDamage && medP1 >= 92 && medP2 >= 92) || staleZeroJump) {
        this.fullRefillFrames++;
        if (staleZeroJump) this.staleZeroFrames++;
        if (this.fullRefillFrames >= 3 || this.staleZeroFrames >= 3) {
          const durMs = this.roundStartedAt ? now - this.roundStartedAt : 0;
          if (!this.koReportedForRound && durMs >= 4000) {
            roundEnded = true;
            if (this.minP1InRound > this.minP2InRound + 4) roundWinner = "p1";
            else if (this.minP2InRound > this.minP1InRound + 4) roundWinner = "p2";
            else roundWinner = "draw";
          }
          roundReset = true;
          this.roundStartedAt = now;
          this.p1HpSmooth = medP1;
          this.p2HpSmooth = medP2;
          this.minP1InRound = medP1;
          this.minP2InRound = medP2;
          this.koReportedForRound = false;
          this.fullRefillFrames = 0;
          this.staleZeroFrames = 0;
        }
      } else {
        this.fullRefillFrames = 0;
        this.staleZeroFrames = 0;
        const prevP1 = this.p1HpSmooth;
        const prevP2 = this.p2HpSmooth;

        // Monotonic HP filter inside an active round:
        // Classic MK3/UMKT bars never heal mid-round; reject transient blue/green spark spikes!
        const nextP1 = medP1 <= prevP1 ? prevP1 * 0.3 + medP1 * 0.7 : prevP1;
        const nextP2 = medP2 <= prevP2 ? prevP2 * 0.3 + medP2 * 0.7 : prevP2;

        // Still allow small upward calibration during the first 1.5s of a round while bars animate in
        const inWarmup = this.roundStartedAt && now - this.roundStartedAt < 1500;
        this.p1HpSmooth = inWarmup && medP1 > prevP1 ? prevP1 * 0.4 + medP1 * 0.6 : nextP1;
        this.p2HpSmooth = inWarmup && medP2 > prevP2 ? prevP2 * 0.4 + medP2 * 0.6 : nextP2;

        p1DeltaHp = Math.round(this.p1HpSmooth - prevP1);
        p2DeltaHp = Math.round(this.p2HpSmooth - prevP2);

        this.minP1InRound = Math.min(this.minP1InRound, this.p1HpSmooth);
        this.minP2InRound = Math.min(this.minP2InRound, this.p2HpSmooth);

        // Instant KO detection only when a bar is truly depleted (0%), never on 1-2% pixel comebacks!
        const durMs = this.roundStartedAt ? now - this.roundStartedAt : 0;
        if (!this.koReportedForRound && durMs >= 4000 && (this.p1HpSmooth <= 0.5 || this.p2HpSmooth <= 0.5)) {
          roundEnded = true;
          if (this.p2HpSmooth <= 0.5 && this.p1HpSmooth > 0.5) roundWinner = "p1";
          else if (this.p1HpSmooth <= 0.5 && this.p2HpSmooth > 0.5) roundWinner = "p2";
          else roundWinner = "draw";
          this.koReportedForRound = true;
        }
      }
    }

    const curLuma = new Uint8Array(w * h);
    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      curLuma[p] = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
    }

    let p1X = this.state.p1X;
    let p2X = this.state.p2X;
    let p1Airborne = false;
    let p1Motion = 0;
    let p2Motion = 0;

    if (this.prevLuma && inMatch) {
      const fy0 = Math.floor(h * 0.24);
      const fyMid = Math.floor(h * 0.52);
      const fy1 = Math.floor(h * 0.90);

      let leftW = 0, leftXSum = 0, leftUpper = 0;
      let rightW = 0, rightXSum = 0;
      const midX = Math.floor(w * ((p1X + p2X) * 0.5));
      const splitX = Math.max(Math.floor(w * 0.25), Math.min(Math.floor(w * 0.75), midX));

      for (let y = fy0; y < fy1; y += 2) {
        const row = y * w;
        const isUpper = y < fyMid;
        for (let x = 6; x < w - 6; x += 2) {
          const diff = Math.abs(curLuma[row + x] - this.prevLuma[row + x]);
          if (diff < 18) continue;
          if (x < splitX) {
            leftW += diff;
            leftXSum += x * diff;
            if (isUpper) leftUpper += diff;
          } else {
            rightW += diff;
            rightXSum += x * diff;
          }
        }
      }

      if (leftW > 1400) {
        const nx = leftXSum / leftW / w;
        p1X = p1X * 0.65 + nx * 0.35;
        p1Motion = Math.min(1, leftW / 26000);
        // Stricter airborne threshold so animated arena torches/skies don't false-trigger jumps
        p1Airborne = leftUpper / leftW > 0.62 && leftW > 4500;
      }
      if (rightW > 900) {
        const nx = rightXSum / rightW / w;
        p2X = p2X * 0.65 + nx * 0.35;
        p2Motion = Math.min(1, rightW / 24000);
      }
      if (leftW <= 550 && rightW <= 550) {
        this.staticFrames = Math.min(200, this.staticFrames + 1);
      } else {
        this.staticFrames = 0;
      }
    } else {
      this.staticFrames = 0;
    }

    this.prevLuma = curLuma;
    const screenStatic = inMatch && this.staticFrames >= 22;

    const sep = Math.abs(p2X - p1X);
    let distance = "mid";
    if (sep < 0.22) distance = "close";
    else if (sep > 0.45) distance = "far";

    this.state = {
      inMatch,
      phase: this.phase,
      p1Hp: Math.max(0, Math.min(100, Math.round(this.p1HpSmooth))),
      p2Hp: Math.max(0, Math.min(100, Math.round(this.p2HpSmooth))),
      p1X: Number(p1X.toFixed(3)),
      p2X: Number(p2X.toFixed(3)),
      distance,
      p1Airborne,
      p2FacesLeft: p2X >= p1X,
      p1Motion: Number(p1Motion.toFixed(2)),
      p2Motion: Number(p2Motion.toFixed(2)),
      screenStatic
    };

    return { ...this.state, p1DeltaHp, p2DeltaHp, roundEnded, roundWinner, roundReset };
  }

  // Ultra-lightweight 1Hz scene-transition detector (16x12 = 192 pixels, ~0 GPU overhead) for Co-op / RPG / Freehand games!
  // Detects macro world shifts (entering a dungeon, opening dialogue/menu, fade to/from black, cutscenes) without continuous screenshots.
  sampleWorldShift(now = performance.now(), { minDiff = 0.16, cooldownMs = 4500 } = {}) {
    if (!this.emuCanvas || this.emuCanvas.width === 0 || this.emuCanvas.height === 0) {
      return { shifted: false, diff: 0, meanLuma: 0 };
    }
    try {
      this.worldCtx.drawImage(this.emuCanvas, 0, 0, this.worldW, this.worldH);
      const data = this.worldCtx.getImageData(0, 0, this.worldW, this.worldH).data;
      const pxCount = this.worldW * this.worldH;
      const curRgb = new Uint8Array(pxCount * 3);
      let lumaSum = 0;
      for (let i = 0, p = 0; i < data.length; i += 4, p += 3) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        curRgb[p] = r;
        curRgb[p + 1] = g;
        curRgb[p + 2] = b;
        lumaSum += (r * 77 + g * 150 + b * 29) >> 8;
      }
      const meanLuma = Number((lumaSum / pxCount).toFixed(1));
      if (!this.prevWorldRgb) {
        this.prevWorldRgb = curRgb;
        this.prevWorldLuma = meanLuma;
        return { shifted: false, diff: 0, meanLuma };
      }

      let absDiffSum = 0;
      for (let i = 0; i < curRgb.length; i++) {
        absDiffSum += Math.abs(curRgb[i] - this.prevWorldRgb[i]);
      }
      const diff = Number((absDiffSum / (curRgb.length * 255)).toFixed(3));
      const prevLuma = this.prevWorldLuma ?? meanLuma;
      this.prevWorldRgb = curRgb;
      this.prevWorldLuma = meanLuma;

      let transition = null;
      if (prevLuma >= 18 && meanLuma < 8) transition = "fade_to_dark";
      else if (prevLuma < 8 && meanLuma >= 18) transition = "fade_from_dark";
      else if (meanLuma - prevLuma >= 40 && diff >= 0.14) transition = "bright_flash";
      else if (diff >= minDiff) transition = "scene_cut";

      if (transition && now - this.lastWorldShiftAt >= cooldownMs) {
        this.lastWorldShiftAt = now;
        return { shifted: true, transition, diff, meanLuma, prevLuma };
      }
      return { shifted: false, diff, meanLuma, prevLuma };
    } catch {
      return { shifted: false, diff: 0, meanLuma: 0 };
    }
  }

  captureFrameDataUrl(maxWidth = 448, { checkBlank = true, mimeType = "image/png", quality = 0.72 } = {}) {
    if (!this.emuCanvas || this.emuCanvas.width === 0) return null;
    try {
      const ratio = this.emuCanvas.height / Math.max(1, this.emuCanvas.width);
      const targetW = Math.min(maxWidth, this.emuCanvas.width);
      const targetH = Math.round(targetW * ratio);
      if (this.snapCanvas.width !== targetW || this.snapCanvas.height !== targetH) {
        this.snapCanvas.width = targetW;
        this.snapCanvas.height = targetH;
      }
      this.snapCtx.drawImage(this.emuCanvas, 0, 0, targetW, targetH);
      if (checkBlank) {
        // Quick 3x3 pixel probe (~0.02ms) prevents overwriting live_state/frame.png with an empty swapped WebGL buffer!
        let nonBlack = false;
        const pts = [0.2, 0.5, 0.8];
        for (const fy of pts) {
          for (const fx of pts) {
            const px = this.snapCtx.getImageData(
              Math.floor(targetW * fx),
              Math.floor(targetH * fy),
              1,
              1
            ).data;
            if (px[0] > 4 || px[1] > 4 || px[2] > 4) {
              nonBlack = true;
              break;
            }
          }
          if (nonBlack) break;
        }
        if (!nonBlack) return null;
      }
      return mimeType === "image/jpeg" || mimeType === "image/webp"
        ? this.snapCanvas.toDataURL(mimeType, quality)
        : this.snapCanvas.toDataURL("image/png");
    } catch {
      return null;
    }
  }
}
