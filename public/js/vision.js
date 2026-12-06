// Real-time Framebuffer Vision for 16-bit & 32-bit 2D Fighting Games (Sega MD + PS1)
// Reads live rendered pixels directly — works across any region/revision without hardcoded RAM hacks!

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

    this.prevLuma = null;
    this.p1HpSmooth = 100;
    this.p2HpSmooth = 100;
    this.inMatchFrames = 0;
    this.outMatchFrames = 0;

    this.state = {
      inMatch: false,
      p1Hp: 100,
      p2Hp: 100,
      p1X: 0.3,
      p2X: 0.7,
      distance: "mid",
      p1Airborne: false,
      p2FacesLeft: true,
      p1Motion: 0,
      p2Motion: 0
    };
  }

  reset() {
    this.prevLuma = null;
    this.p1HpSmooth = 100;
    this.p2HpSmooth = 100;
    this.inMatchFrames = 0;
    this.outMatchFrames = 0;
  }

  // Matches classic arcade fighting health bars:
  // Green (MK3/UMK3), Royal Blue (MK Trilogy / UMKT), Yellow (SF2/KOF) vs depleted Red
  _isHealthFill(r, g, b) {
    const brightGreen = g >= 105 && g > r * 1.1 && g > b * 1.25;
    const brightBlue = b >= 115 && b > r * 1.35 && b >= g * 1.05;
    const brightYellow = r >= 175 && g >= 165 && b < 85;
    return brightGreen || brightBlue || brightYellow;
  }

  _isDamageEmpty(r, g, b) {
    return r >= 110 && r > g * 1.65 && r > b * 1.65;
  }

  _scanHealthBar(data, w, xStart, xEnd, yStart, yEnd) {
    let bestRowTotal = 0;
    let bestRowFill = 0;
    const span = Math.max(1, xEnd - xStart);

    for (let y = yStart; y <= yEnd; y++) {
      let fill = 0;
      let empty = 0;
      const rowOffset = y * w * 4;
      for (let x = xStart; x < xEnd; x++) {
        const idx = rowOffset + x * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        if (this._isHealthFill(r, g, b)) fill++;
        else if (this._isDamageEmpty(r, g, b)) empty++;
      }
      const total = fill + empty;
      if (total > bestRowTotal) {
        bestRowTotal = total;
        bestRowFill = fill;
      }
    }

    const coverage = bestRowTotal / span;
    const detected = coverage >= 0.38;
    const hp = detected ? Math.round((bestRowFill / Math.max(1, bestRowTotal)) * 100) : null;
    return { detected, hp, coverage };
  }

  sample() {
    if (!this.emuCanvas || this.emuCanvas.width === 0 || this.emuCanvas.height === 0) {
      return { ...this.state, p1DeltaHp: 0, p2DeltaHp: 0 };
    }

    try {
      this.ctx.drawImage(this.emuCanvas, 0, 0, this.sampleW, this.sampleH);
    } catch {
      return { ...this.state, p1DeltaHp: 0, p2DeltaHp: 0 };
    }

    const img = this.ctx.getImageData(0, 0, this.sampleW, this.sampleH);
    const data = img.data;
    const w = this.sampleW;
    const h = this.sampleH;

    // Health bar band covers top 6%..21% (works for Sega 224p and PS1 240p fighting HUDs)
    const yTop = Math.floor(h * 0.06);
    const yBot = Math.floor(h * 0.21);
    const p1Bar = this._scanHealthBar(data, w, Math.floor(w * 0.04), Math.floor(w * 0.45), yTop, yBot);
    const p2Bar = this._scanHealthBar(data, w, Math.floor(w * 0.55), Math.floor(w * 0.96), yTop, yBot);

    const barsPresent = p1Bar.detected && p2Bar.detected;
    if (barsPresent) {
      this.inMatchFrames = Math.min(30, this.inMatchFrames + 1);
      this.outMatchFrames = 0;
    } else {
      this.outMatchFrames = Math.min(30, this.outMatchFrames + 1);
      this.inMatchFrames = Math.max(0, this.inMatchFrames - 1);
    }

    const inMatch = this.inMatchFrames >= 4 && this.outMatchFrames < 10;

    let p1DeltaHp = 0;
    let p2DeltaHp = 0;

    if (inMatch && p1Bar.hp !== null && p2Bar.hp !== null) {
      const prevP1 = this.p1HpSmooth;
      const prevP2 = this.p2HpSmooth;
      this.p1HpSmooth = p1Bar.hp < prevP1 ? prevP1 * 0.35 + p1Bar.hp * 0.65 : prevP1 * 0.5 + p1Bar.hp * 0.5;
      this.p2HpSmooth = p2Bar.hp < prevP2 ? prevP2 * 0.35 + p2Bar.hp * 0.65 : prevP2 * 0.5 + p2Bar.hp * 0.5;
      p1DeltaHp = Math.round(this.p1HpSmooth - prevP1);
      p2DeltaHp = Math.round(this.p2HpSmooth - prevP2);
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
    }

    this.prevLuma = curLuma;

    const sep = Math.abs(p2X - p1X);
    let distance = "mid";
    if (sep < 0.22) distance = "close";
    else if (sep > 0.45) distance = "far";

    this.state = {
      inMatch,
      p1Hp: Math.max(0, Math.min(100, Math.round(this.p1HpSmooth))),
      p2Hp: Math.max(0, Math.min(100, Math.round(this.p2HpSmooth))),
      p1X: Number(p1X.toFixed(3)),
      p2X: Number(p2X.toFixed(3)),
      distance,
      p1Airborne,
      p2FacesLeft: p2X >= p1X,
      p1Motion: Number(p1Motion.toFixed(2)),
      p2Motion: Number(p2Motion.toFixed(2))
    };

    return { ...this.state, p1DeltaHp, p2DeltaHp };
  }

  captureFrameDataUrl(maxWidth = 480) {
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
      return this.snapCanvas.toDataURL("image/png");
    } catch {
      return null;
    }
  }
}
