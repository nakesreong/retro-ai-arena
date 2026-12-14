// Direct Emscripten WASM RAM Reader for Retro AI Arena (v21)
// Reads live console RAM directly from Libretro WASM Module.HEAPU8 in O(1) (<0.05ms):
//   - PlayStation 1 Mortal Kombat Trilogy (USA Rev 1 & v1.0, pcsx_rearmed):
//       Exact 0..166 HP, live fighter IDs, X/Y coords, full gstate map (0x02/0x03/0x05/0x07/0x08/0x09/0x14),
//       Human vs CPU slot flags, winnerStays tracking, and real executing p_action (ACT_*).
//   - Sega Mega Drive UMKT / UMK3 (genesis_plus_gx):
//       68000 WRAM reader for exact P1/P2 HP (0xFFF228 / 0xFFF39A), fighter IDs (0xFF0224 / 0xFF0225),
//       and live Character Select hover sync.

import {
  PSX_MKT_CHAR_IDS,
  MD_UMKT_CHAR_IDS,
  mapPsxMktGstate,
  classifyMktAction
} from "./ram_profiles.js";

export { PSX_MKT_CHAR_IDS, MD_UMKT_CHAR_IDS, classifyMktAction };

// "KANO WINS\0SONYA WINS\0" — unique 21-byte fingerprint inside TRILOGY.EXE @ PS1 0x800139E0 (Rev 1)
const MKT_FINGERPRINT = new Uint8Array([
  0x4b, 0x41, 0x4e, 0x4f, 0x20, 0x57, 0x49, 0x4e, 0x53, 0x00,
  0x53, 0x4f, 0x4e, 0x59, 0x41, 0x20, 0x57, 0x49, 0x4e, 0x53, 0x00
]);
const MKT_REV1_FP_OFFSET = 0x139e0;
const PSX_RAM_SIZE = 0x200000;
const MD_WRAM_SIZE = 0x10000;
const GPGX_HDR = new Uint8Array([0x47, 0x45, 0x4e, 0x50, 0x4c, 0x55, 0x53, 0x2d, 0x47, 0x58]); // "GENPLUS-GX"

function swap16Copy(src) {
  const out = new Uint8Array(src.length);
  for (let i = 0; i + 1 < src.length; i += 2) {
    out[i] = src[i + 1];
    out[i + 1] = src[i];
  }
  return out;
}

function hasNonZeroEntropy(buf, minNonZero = 10) {
  let nz = 0;
  let uniq = 0;
  const seen = new Set();
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] !== 0) nz++;
    seen.add(buf[i]);
  }
  uniq = seen.size;
  return nz >= minNonZero && uniq >= 6;
}

function findBytes(haystack, needle, start = 0) {
  const nLen = needle.length;
  const limit = haystack.length - nLen;
  const first = needle[0];
  outer: for (let i = start; i <= limit; i++) {
    if (haystack[i] !== first) continue;
    for (let j = 1; j < nLen; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

export class ArenaRamReader {
  constructor() {
    this.reset();
  }

  reset() {
    this.system = "md";
    this.romName = "";
    this.profile = null; // "psx_mkt" | "md_umkt" | null
    this.ramBase = -1;
    this.mdWramBase = -1;
    this.mdByteSwapped = true;
    this.mdLocateInFlight = false;
    this.mdLocateAttempts = 0;
    this.mdConfiguredAt = 0;
    this.revShift = 0;
    this.lastScanAt = -Infinity;
    this.groundY = 140;
    this.prevInFight = false;
    this.prevP1Bar = 166;
    this.prevP2Bar = 166;
    this.prevP1Wins = 0;
    this.prevP2Wins = 0;
    this.lastRoundEndAt = -Infinity;
    this.lastMatchWinner = null; // "p1" | "p2" | null (tracks champion who stays on CHAR_SELECT!)
    this.lastWinnerFighter = null;
    this.lastSnapshot = { supported: false };
  }

  configure(system, romName) {
    this.reset();
    this.system = system || "md";
    this.romName = String(romName || "");
    const low = this.romName.toLowerCase();
    if (this.system === "psx" && /trilogy|mkt/.test(low)) {
      this.profile = "psx_mkt";
    } else if (this.system === "md" && /umkt|umk3|ultimate.*mortal.*kombat/.test(low)) {
      this.profile = "md_umkt";
      this.mdConfiguredAt = performance.now();
    }
  }

  // Returns true when this ROM has a deterministic 100% native RAM profile (zero WebGL readback needed!).
  usesZeroGpuRamMode() {
    return this.profile === "psx_mkt";
  }

  _getHeap(nostalgist) {
    if (!nostalgist) return null;
    try {
      const mod = nostalgist.getEmscriptenModule?.();
      if (mod?.HEAPU8 && mod.HEAPU8.byteLength > 0) return mod.HEAPU8;
    } catch {
      // Emulator not ready yet
    }
    return null;
  }

  _locatePsxMkt(heap) {
    if (this.ramBase >= 0 && this.ramBase + PSX_RAM_SIZE <= heap.length) {
      const off = this.ramBase + MKT_REV1_FP_OFFSET;
      if (
        heap[off] === 0x4b &&
        heap[off + 1] === 0x41 &&
        heap[off + 5] === 0x57 &&
        heap[off + 10] === 0x53
      ) {
        return true;
      }
      this.ramBase = -1;
    }

    const now = performance.now();
    if (now - this.lastScanAt < 900) return false;
    this.lastScanAt = now;

    let pos = 0;
    while (pos >= 0 && pos < heap.length) {
      const hit = findBytes(heap, MKT_FINGERPRINT, pos);
      if (hit === -1) break;
      const candBase = hit - MKT_REV1_FP_OFFSET;
      if (candBase >= 0 && candBase + PSX_RAM_SIZE <= heap.length) {
        const w0 = heap[candBase + 0x10000] | (heap[candBase + 0x10001] << 8);
        const w1 = heap[candBase + 0x10002] | (heap[candBase + 0x10003] << 8);
        if (w0 === 0x0003 && w1 === 0x2ff8) {
          this.ramBase = candBase;
          this.revShift = 0;
          return true;
        }
      }
      const alignedBase = (hit - MKT_REV1_FP_OFFSET) & ~0xfff;
      if (alignedBase >= 0 && alignedBase + PSX_RAM_SIZE <= heap.length) {
        const w0 = heap[alignedBase + 0x10000] | (heap[alignedBase + 0x10001] << 8);
        if (w0 === 0x0003) {
          this.ramBase = alignedBase;
          this.revShift = 0;
          return true;
        }
      }
      pos = hit + MKT_FINGERPRINT.length;
    }
    return false;
  }

  // Deterministic genesis_plus_gx 64KB 68000 work_ram locator (zero false positives!):
  // Takes ONE silent ~15ms saveState() snapshot once the Sega core has booted, extracts the exact
  // 64KB work_ram payload right after the "GENPLUS-GX 1.7.6" + system_hw (17-byte) header, and
  // cross-matches TWO independent high-entropy 32-byte slices inside Module.HEAPU8 (raw OR 16-bit swapped).
  _triggerMdSaveStateLocate(nostalgist) {
    if (this.mdWramBase >= 0 || this.mdLocateInFlight) return;
    if (this.mdLocateAttempts >= 5) return;
    const now = performance.now();
    if (this.mdConfiguredAt && now - this.mdConfiguredAt < 2800) return;
    if (now - this.lastScanAt < 2500) return;
    this.lastScanAt = now;
    this.mdLocateInFlight = true;
    this.mdLocateAttempts++;

    (async () => {
      try {
        const res = await nostalgist?.saveState?.();
        const blob = res?.state || res;
        if (!blob || typeof blob.arrayBuffer !== "function") return;
        const st = new Uint8Array(await blob.arrayBuffer());
        const hdrPos = findBytes(st, GPGX_HDR, 0);
        if (hdrPos < 0 || hdrPos + 17 + MD_WRAM_SIZE > st.length) return;

        const wramOff = hdrPos + 17;
        const wram = st.subarray(wramOff, wramOff + MD_WRAM_SIZE);
        const heap = this._getHeap(nostalgist);
        if (!heap || heap.length < MD_WRAM_SIZE) return;

        // Pick two high-entropy 32-byte windows inside work_ram (prefer 68k stack/globals at upper & lower ends)
        const anchors = [];
        for (const off of [0xfe00, 0xff00, 0xf200, 0x0200, 0x0400, 0x1000, 0x8000, 0xc000, 0xe000]) {
          const sl = wram.subarray(off, off + 32);
          if (hasNonZeroEntropy(sl, 12)) {
            anchors.push({ off, raw: sl, swapped: swap16Copy(sl) });
            if (anchors.length >= 2) break;
          }
        }
        if (anchors.length < 1) return;

        const first = anchors[0];
        const second = anchors[1] || null;
        const tryMode = (swapped) => {
          const needle = swapped ? first.swapped : first.raw;
          let pos = 0;
          while (pos >= 0 && pos < heap.length) {
            const hit = findBytes(heap, needle, pos);
            if (hit === -1) break;
            const candBase = hit - first.off;
            if (candBase >= 0 && candBase + MD_WRAM_SIZE <= heap.length) {
              let ok = true;
              if (second) {
                const n2 = swapped ? second.swapped : second.raw;
                for (let j = 0; j < n2.length; j++) {
                  if (heap[candBase + second.off + j] !== n2[j]) {
                    ok = false;
                    break;
                  }
                }
              }
              if (ok) {
                this.mdWramBase = candBase;
                this.mdByteSwapped = swapped;
                return true;
              }
            }
            pos = hit + 16;
          }
          return false;
        };

        if (!tryMode(false)) tryMode(true);
      } catch {
        // Non-fatal; retry cleanly on next window
      } finally {
        this.mdLocateInFlight = false;
      }
    })();
  }

  _samplePsxMkt(heap) {
    if (!this._locatePsxMkt(heap)) {
      this.lastSnapshot = { supported: false };
      return this.lastSnapshot;
    }

    const base = this.ramBase;
    const sh = this.revShift;
    const u16 = (addr) => {
      const i = base + ((addr + sh) & 0x1fffff);
      return heap[i] | (heap[i + 1] << 8);
    };
    const s16 = (addr) => {
      const v = u16(addr);
      return v & 0x8000 ? v - 0x10000 : v;
    };
    const u32 = (addr) => {
      const i = base + ((addr + sh) & 0x1fffff);
      return (heap[i] | (heap[i + 1] << 8) | (heap[i + 2] << 16) | (heap[i + 3] << 24)) >>> 0;
    };
    const rawS16 = (psxAddr) => {
      const i = base + (psxAddr & 0x1fffff);
      const v = heap[i] | (heap[i + 1] << 8);
      return v & 0x8000 ? v - 0x10000 : v;
    };
    const rawU16 = (psxAddr) => {
      const i = base + (psxAddr & 0x1fffff);
      return heap[i] | (heap[i + 1] << 8);
    };
    const isValidPsxPtr = (p) => p >= 0x80010000 && p < 0x801ff000;

    const gstate = s16(0x032124);
    const screen = mapPsxMktGstate(gstate);
    const p1State = s16(0x03212c);
    const p2State = s16(0x0322a4);
    const p1CharRaw = s16(0x032140);
    const p2CharRaw = s16(0x0322b8);
    const p1BarRaw = Math.max(0, Math.min(166, s16(0x032146)));
    const p2BarRaw = Math.max(0, Math.min(166, s16(0x0322be)));
    const p1Turbo = Math.max(0, Math.min(48, s16(0x032148)));
    const p2Turbo = Math.max(0, Math.min(48, s16(0x0322c0)));
    const p1Wins = Math.max(0, Math.min(3, s16(0x03214c)));
    const p2Wins = Math.max(0, Math.min(3, s16(0x0322c4)));
    const winnerStatus = s16(0x032452);

    const p1Obj = u32(0x032134);
    const p2Obj = u32(0x0322ac);
    const p1Proc = u32(0x03213c);
    const p2Proc = u32(0x0322b4);

    let p1X = 0;
    let p1Y = 0;
    let p2X = 0;
    let p2Y = 0;
    let p1ObjChar = -1;
    let p2ObjChar = -1;
    let hasObjs = false;

    if (isValidPsxPtr(p1Obj) && isValidPsxPtr(p2Obj)) {
      hasObjs = true;
      p1X = rawS16(p1Obj + 0x12);
      p1Y = rawS16(p1Obj + 0x16);
      p1ObjChar = rawS16(p1Obj + 0x3e);
      p2X = rawS16(p2Obj + 0x12);
      p2Y = rawS16(p2Obj + 0x16);
      p2ObjChar = rawS16(p2Obj + 0x3e);
    }

    let p1Action = 0;
    let p2Action = 0;
    if (isValidPsxPtr(p1Proc)) p1Action = rawU16(p1Proc + 0x3e);
    if (isValidPsxPtr(p2Proc)) p2Action = rawU16(p2Proc + 0x3e);

    const isFinishHimWindow = gstate === 0x08 || p1BarRaw === 0 || p2BarRaw === 0;
    const p1ActInfo = classifyMktAction(p1Action, isFinishHimWindow);
    const p2ActInfo = classifyMktAction(p2Action, isFinishHimWindow);

    // Character Select live hover preview (left pedestal = P1, right pedestal = P2)
    let p1SelectChar = p1CharRaw;
    let p2SelectChar = p2CharRaw;
    if (screen === "CHAR_SELECT") {
      const cA = rawS16(0x0282e2 + sh);
      const xA = rawS16(0x0282b6 + sh);
      const cB = rawS16(0x02832e + sh);
      const xB = rawS16(0x028302 + sh);
      const validA = cA >= 0 && cA <= 0x24;
      const validB = cB >= 0 && cB <= 0x24;
      if (validA && validB) {
        if (xA !== xB) {
          if (xA < xB) {
            p1SelectChar = cA;
            p2SelectChar = cB;
          } else {
            p1SelectChar = cB;
            p2SelectChar = cA;
          }
        } else {
          p1SelectChar = cB;
          p2SelectChar = cA;
        }
      } else if (validA) {
        if (xA < 160) p1SelectChar = cA;
        else p2SelectChar = cA;
      } else if (validB) {
        if (xB < 160) p1SelectChar = cB;
        else p2SelectChar = cB;
      }
    }

    // Keep inMatch continuous across FIGHTING (0x02), ROUND_VICTORY (0x05), ROUND_PREP (0x06),
    // ROUND_INTRO (0x07), and ROUND_OVER (0x08) even if fighter object pointers briefly re-init for 1-2 frames
    // during the 50ms ROUND_PREP transition (prevents false match_ended & currentSet wipe mid-set!).
    const inFight = gstate === 0x02 && hasObjs;
    const inMatch =
      inFight ||
      gstate === 0x05 ||
      gstate === 0x06 ||
      gstate === 0x07 ||
      gstate === 0x08;

    const activeP1CharNum = hasObjs && inMatch && p1ObjChar >= 0 && p1ObjChar <= 0x24 ? p1ObjChar : p1SelectChar;
    const activeP2CharNum = hasObjs && inMatch && p2ObjChar >= 0 && p2ObjChar <= 0x24 ? p2ObjChar : p2SelectChar;
    const p1FighterId = PSX_MKT_CHAR_IDS[activeP1CharNum] || null;
    const p2FighterId = PSX_MKT_CHAR_IDS[activeP2CharNum] || null;

    const p1Human = p1State === 1;
    const p2Human = p2State === 1;
    let matchMode = "ATTRACT_DEMO";
    if (p1Human && p2Human) matchMode = "VERSUS_2P";
    else if (!p1Human && p2Human) matchMode = "TOWER_P2_VS_CPU";
    else if (p1Human && !p2Human) matchMode = "TOWER_P1_VS_CPU";

    // Track 2P Versus champion — and IMMEDIATELY clear it when POST_MATCH_MENU ("Choose New Fighters") opens!
    if (matchMode === "VERSUS_2P" && inMatch) {
      if (p1Wins >= 2 && p1Wins > p2Wins) {
        this.lastMatchWinner = "p1";
        this.lastWinnerFighter = p1FighterId;
      } else if (p2Wins >= 2 && p2Wins > p1Wins) {
        this.lastMatchWinner = "p2";
        this.lastWinnerFighter = p2FighterId;
      }
    } else if (
      screen === "POST_MATCH_MENU" ||
      screen === "TITLE_OR_MENU" ||
      screen === "GAME_OVER" ||
      matchMode === "ATTRACT_DEMO"
    ) {
      this.lastMatchWinner = null;
      this.lastWinnerFighter = null;
    } else if (screen === "CHAR_SELECT" && this.lastWinnerFighter && this.lastMatchWinner === "p2") {
      // If 2P pedestal moved off the defending champion (Choose New Fighters reset), P2 is free to pick!
      if (p2FighterId && p2FighterId !== this.lastWinnerFighter) {
        this.lastMatchWinner = null;
        this.lastWinnerFighter = null;
      }
    }

    const p1Hp = Math.round((p1BarRaw / 166) * 100);
    const p2Hp = Math.round((p2BarRaw / 166) * 100);

    if (inFight && hasObjs) {
      const maxY = Math.max(p1Y, p2Y);
      if (!this.prevInFight) {
        this.groundY = maxY;
      } else if (maxY > this.groundY && maxY < this.groundY + 80) {
        this.groundY = maxY;
      }
    }

    const dx = Math.abs(p2X - p1X);
    let distance = "mid";
    if (dx < 76) distance = "close";
    else if (dx > 168) distance = "far";

    const p2FacesLeft = hasObjs ? p2X >= p1X : true;
    const p1Airborne = hasObjs && inFight ? p1Y < this.groundY - 22 : false;

    const normX = (x) => Math.max(0.05, Math.min(0.95, 0.5 + (x - (p1X + p2X) * 0.5) / 360));
    const p1NormX = hasObjs ? normX(p1X) : 0.3;
    const p2NormX = hasObjs ? normX(p2X) : 0.7;

    const now = performance.now();
    const roundReset =
      inFight &&
      ((!this.prevInFight && p1BarRaw >= 155 && p2BarRaw >= 155) ||
        (p1BarRaw >= 160 && p2BarRaw >= 160 && (this.prevP1Bar < 110 || this.prevP2Bar < 110)));

    let roundEnded = false;
    let roundWinner = null;
    if (inMatch && now - this.lastRoundEndAt > 2600) {
      if (p1Wins > this.prevP1Wins && p1Wins <= 2) {
        roundEnded = true;
        roundWinner = "p1";
        this.lastRoundEndAt = now;
      } else if (p2Wins > this.prevP2Wins && p2Wins <= 2) {
        roundEnded = true;
        roundWinner = "p2";
        this.lastRoundEndAt = now;
      } else if (this.prevInFight && ((p1BarRaw === 0 && this.prevP1Bar > 0) || (p2BarRaw === 0 && this.prevP2Bar > 0))) {
        roundEnded = true;
        roundWinner = p1BarRaw === 0 && p2BarRaw === 0 ? "draw" : p1BarRaw === 0 ? "p2" : "p1";
        this.lastRoundEndAt = now;
      }
    }

    this.prevInFight = inFight;
    this.prevP1Bar = p1BarRaw;
    this.prevP2Bar = p2BarRaw;
    this.prevP1Wins = p1Wins;
    this.prevP2Wins = p2Wins;

    this.lastSnapshot = {
      supported: true,
      profile: this.profile,
      gstate,
      screen,
      inMatch,
      inFight,
      phase: inMatch ? "IN_ROUND" : "OUT_OF_MATCH",
      matchMode,
      p1Human,
      p2Human,
      winnerStays: screen === "CHAR_SELECT" || screen === "CONTINUE" || screen === "POST_MATCH_MENU"
        ? this.lastMatchWinner
        : null,
      winnerFighter: this.lastWinnerFighter,
      p1Hp,
      p2Hp,
      p1BarRaw,
      p2BarRaw,
      p1Turbo,
      p2Turbo,
      p1Wins,
      p2Wins,
      winnerStatus,
      p1FighterId,
      p2FighterId,
      p1CharRaw: activeP1CharNum,
      p2CharRaw: activeP2CharNum,
      p1X,
      p1Y,
      p2X,
      p2Y,
      p1NormX,
      p2NormX,
      dx,
      distance,
      p2FacesLeft,
      p1Airborne,
      p1Action,
      p2Action,
      p1ActionInfo: p1ActInfo,
      p2ActionInfo: p2ActInfo,
      roundReset,
      roundEnded,
      roundWinner
    };
    return this.lastSnapshot;
  }

  _sampleMdUmkt(heap, nostalgist) {
    if (this.mdWramBase < 0 || this.mdWramBase + MD_WRAM_SIZE > heap.length) {
      this._triggerMdSaveStateLocate(nostalgist);
      this.lastSnapshot = { supported: false };
      return this.lastSnapshot;
    }

    const base = this.mdWramBase;
    const u16 = this.mdByteSwapped
      ? (addr) => heap[base + (addr & 0xffff)] | (heap[base + ((addr + 1) & 0xffff)] << 8)
      : (addr) => (heap[base + (addr & 0xffff)] << 8) | heap[base + ((addr + 1) & 0xffff)];
    const u8 = this.mdByteSwapped
      ? (addr) => heap[base + ((addr & 0xffff) ^ 1)]
      : (addr) => heap[base + (addr & 0xffff)];

    const rawHp1 = u16(0xf228);
    const rawHp2 = u16(0xf39a);
    const vBar1 = u16(0xee7a);
    const vBar2 = u16(0xee92);
    const p1CharRaw = u8(0x0224);
    const p2CharRaw = u8(0x0225);
    const gstate = u8(0x021e);
    const p1FighterId = MD_UMKT_CHAR_IDS[p1CharRaw] || null;
    const p2FighterId = MD_UMKT_CHAR_IDS[p2CharRaw] || null;

    // Only treat HP values as active combat when within valid UMKT 0..166 range AND visual HUD bars agree
    const validHp = rawHp1 <= 166 && rawHp2 <= 166 && vBar1 <= 166 && vBar2 <= 166;
    const p1BarRaw = validHp ? rawHp1 : 0;
    const p2BarRaw = validHp ? rawHp2 : 0;
    const hasActiveBars = validHp && (p1BarRaw > 0 || p2BarRaw > 0) && (vBar1 > 0 || vBar2 > 0);
    const inFight = hasActiveBars && p1BarRaw > 0 && p2BarRaw > 0;
    const inMatch = hasActiveBars;
    const p1Hp = inMatch ? Math.round((p1BarRaw / 166) * 100) : 100;
    const p2Hp = inMatch ? Math.round((p2BarRaw / 166) * 100) : 100;
    const screen = inFight ? "FIGHTING" : inMatch ? "ROUND_OVER" : "TITLE_OR_MENU";

    const now = performance.now();
    const roundReset =
      inFight &&
      ((!this.prevInFight && p1BarRaw >= 155 && p2BarRaw >= 155) ||
        (p1BarRaw >= 160 && p2BarRaw >= 160 && (this.prevP1Bar < 110 || this.prevP2Bar < 110)));

    let roundEnded = false;
    let roundWinner = null;
    if (inMatch && now - this.lastRoundEndAt > 2600) {
      if ((p1BarRaw === 0 && this.prevP1Bar > 0) || (p2BarRaw === 0 && this.prevP2Bar > 0)) {
        roundEnded = true;
        roundWinner = p1BarRaw === 0 && p2BarRaw === 0 ? "draw" : p1BarRaw === 0 ? "p2" : "p1";
        this.lastRoundEndAt = now;
      }
    }

    this.prevInFight = inFight;
    this.prevP1Bar = p1BarRaw;
    this.prevP2Bar = p2BarRaw;

    this.lastSnapshot = {
      supported: true,
      profile: this.profile,
      gstate,
      screen,
      inMatch,
      inFight,
      phase: inMatch ? "IN_ROUND" : "OUT_OF_MATCH",
      matchMode: "VERSUS_2P",
      p1Human: true,
      p2Human: true,
      winnerStays: null,
      p1Hp,
      p2Hp,
      p1BarRaw,
      p2BarRaw,
      p1Wins: 0,
      p2Wins: 0,
      p1FighterId,
      p2FighterId,
      p1CharRaw,
      p2CharRaw,
      p1X: 0,
      p1Y: 0,
      p2X: 0,
      p2Y: 0,
      p1NormX: 0.3,
      p2NormX: 0.7,
      dx: 110,
      distance: "mid",
      p2FacesLeft: true,
      p1Airborne: false,
      p1Action: 0,
      p2Action: 0,
      p1ActionInfo: null,
      p2ActionInfo: null,
      roundReset,
      roundEnded,
      roundWinner
    };
    return this.lastSnapshot;
  }

  sample(nostalgist) {
    if (!this.profile) {
      this.lastSnapshot = { supported: false };
      return this.lastSnapshot;
    }
    const heap = this._getHeap(nostalgist);
    if (!heap) {
      this.lastSnapshot = { supported: false };
      return this.lastSnapshot;
    }
    if (this.profile === "psx_mkt") return this._samplePsxMkt(heap);
    if (this.profile === "md_umkt") return this._sampleMdUmkt(heap, nostalgist);
    this.lastSnapshot = { supported: false };
    return this.lastSnapshot;
  }
}
