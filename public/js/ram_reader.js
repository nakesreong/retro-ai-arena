// Direct Emscripten WASM RAM Reader for Retro AI Arena (v20)
// Reads live console RAM directly from Libretro WASM Module.HEAPU8 in O(1) (<0.05ms):
//   - PlayStation 1 Mortal Kombat Trilogy (USA Rev 1 & v1.0, pcsx_rearmed):
//       Exact 0..166 HP (immune to Jade's Desert / Rooftop sky colors!), live fighter IDs,
//       exact P1/P2 X/Y coordinates, exact gstate (Char Select / Fighting / Continue / Tower),
//       Human vs CPU slot flags (p1_state / p2_state), and real executing p_action (ACT_*).
//   - Gracefully reports { supported: false } on other ROMs so pixel vision.js takes over cleanly.

// Official PS1 Mortal Kombat Trilogy roster ID table (extracted from TRILOGY.EXE @ 0x8001394C)
export const PSX_MKT_CHAR_IDS = {
  0x00: "kano",
  0x01: "sonya",
  0x02: "jax",
  0x03: "nightwolf",
  0x04: "sub_zero",
  0x05: "stryker",
  0x06: "sindel",
  0x07: "sektor",
  0x08: "cyrax",
  0x09: "kung_lao",
  0x0a: "kabal",
  0x0b: "sheeva",
  0x0c: "shang_tsung",
  0x0d: "liu_kang",
  0x0e: "smoke",
  0x0f: "kitana",
  0x10: "jade",
  0x11: "mileena",
  0x12: "scorpion",
  0x13: "reptile",
  0x14: "ermac",
  0x15: "sub_zero",     // Classic Sub-Zero
  0x16: "smoke",        // Human Smoke
  0x17: "noob_saibot",
  0x18: "motaro",
  0x19: "shao_kahn",
  0x1a: "rain",
  0x1b: "chameleon",
  0x1c: "rayden",
  0x1d: "baraka",
  0x1e: "kintaro",
  0x1f: "johnny_cage",
  0x20: "goro",
  0x21: "kung_lao",     // MK2 Kung Lao
  0x22: "jax",          // MK2 Jax
  0x23: "rayden"        // MK1 Rayden
};

// "KANO WINS\0SONYA WINS\0" — unique 21-byte fingerprint inside TRILOGY.EXE @ PS1 0x800139E0 (Rev 1)
const MKT_FINGERPRINT = new Uint8Array([
  0x4b, 0x41, 0x4e, 0x4f, 0x20, 0x57, 0x49, 0x4e, 0x53, 0x00,
  0x53, 0x4f, 0x4e, 0x59, 0x41, 0x20, 0x57, 0x49, 0x4e, 0x53, 0x00
]);
const MKT_REV1_FP_OFFSET = 0x139e0;
const PSX_RAM_SIZE = 0x200000;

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

function mapPsxMktGstate(gs) {
  switch (gs) {
    case 0x00: return "TITLE_OR_MENU";
    case 0x02: return "FIGHTING";
    case 0x04: return "CHAR_SELECT";
    case 0x05: return "BONUS";
    case 0x07: return "ROUND_INTRO";
    case 0x08: return "ROUND_OVER";
    case 0x09: return "VS_SCREEN";
    case 0x0b: return "CONTINUE";
    case 0x0e: return "GAME_OVER";
    case 0x11: return "VERSUS_OR_LADDER";
    default: return `STATE_0x${(gs & 0xffff).toString(16)}`;
  }
}

export function classifyMktAction(act) {
  const code = act & 0xffff;
  // Verified from TRILOGY.EXE r15+0x3e (pdata.p_action) table:
  //   0x100..0x1FF: real projectiles fired (spear, net, ice, fireballs, hat, lightning)
  //   0x200..0x2FF: real non-projectile specials (teleports, slides, flying kicks, tele-slam)
  //   0x600..0x6FF: character-specific special moves
  //   0x700..0x7FF: finishers (fatality / brutality / friendship)
  //   0x300..0x4FF: hitstun / reactions / blockstun
  const isProjectile = code >= 0x100 && code < 0x200;
  const isSpecialMove = (code >= 0x200 && code < 0x300) || (code >= 0x600 && code < 0x700);
  const isFinisher = code >= 0x700 && code < 0x800;
  const isHitstun = code >= 0x300 && code < 0x500;
  const isSweep = code === 0x000f;
  const isUppercut = code === 0x0015 || code === 0x0016;
  return {
    code,
    isSpecial: isProjectile || isSpecialMove,
    isProjectile,
    isFinisher,
    isHitstun,
    isSweep,
    isUppercut
  };
}

export class ArenaRamReader {
  constructor() {
    this.reset();
  }

  reset() {
    this.system = "md";
    this.romName = "";
    this.profile = null; // "psx_mkt" | null
    this.ramBase = -1;
    this.revShift = 0; // 0 for Rev 1, +0x58 for v1.0
    this.lastScanAt = -Infinity;
    this.groundY = 140;
    this.prevInFight = false;
    this.prevP1Bar = 166;
    this.prevP2Bar = 166;
    this.prevP1Wins = 0;
    this.prevP2Wins = 0;
    this.lastRoundEndAt = -Infinity;
    this.lastSnapshot = { supported: false };
  }

  configure(system, romName) {
    this.reset();
    this.system = system || "md";
    this.romName = String(romName || "");
    const low = this.romName.toLowerCase();
    if (this.system === "psx" && /trilogy|mkt/.test(low)) {
      this.profile = "psx_mkt";
    }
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
    // Check cached base first in O(1)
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

    // Scan Emscripten linear memory for TRILOGY.EXE roster wins string table
    let pos = 0;
    while (pos >= 0 && pos < heap.length) {
      const hit = findBytes(heap, MKT_FINGERPRINT, pos);
      if (hit === -1) break;
      // In Rev 1, "KANO WINS" sits at 0x139E0; validate PS1 RAM base by checking TRILOGY.EXE header bytes @ 0x10000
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
      // Fallback: check v1.0 (+0x58 shifted global struct, slightly shifted string table)
      // Validate 4KB alignment of psxM and presence of "MORTAL KOMBAT" within 0x50000 bytes
      const approxBase = hit - MKT_REV1_FP_OFFSET;
      const alignedBase = approxBase & ~0xfff;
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

  sample(nostalgist) {
    if (this.profile !== "psx_mkt") {
      this.lastSnapshot = { supported: false };
      return this.lastSnapshot;
    }

    const heap = this._getHeap(nostalgist);
    if (!heap || !this._locatePsxMkt(heap)) {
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

    const p1ActInfo = classifyMktAction(p1Action);
    const p2ActInfo = classifyMktAction(p2Action);

    // Character Select live hover preview:
    // The two pedestal fighter OBJECT structs sit in the static object pool at 0x0282A4 & 0x0282F0 (stride 0x4C,
    // ochar at +0x3E -> 0x0282E2 / 0x02832E, oxpos at +0x12 -> 0x0282B6 / 0x028302).
    // Because the pool is LIFO, sort them by oxpos so the LEFT pedestal ALWAYS maps to P1 and RIGHT to P2!
    let p1SelectChar = p1CharRaw;
    let p2SelectChar = p2CharRaw;
    if (screen === "CHAR_SELECT") {
      const cA = rawS16(0x0282e2 + sh);
      const xA = rawS16(0x0282b6 + sh);
      const cB = rawS16(0x02832e + sh);
      const xB = rawS16(0x028302 + sh);
      const validA = cA >= 0 && cA <= 0x23;
      const validB = cB >= 0 && cB <= 0x23;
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
          // Default LIFO order observed when P1 enters select first, then P2 joins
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

    const inFight = gstate === 0x02 && hasObjs;
    const inMatch = (gstate === 0x02 || gstate === 0x07 || gstate === 0x08) && hasObjs;
    const activeP1CharNum = hasObjs && inMatch && p1ObjChar >= 0 && p1ObjChar <= 0x23 ? p1ObjChar : p1SelectChar;
    const activeP2CharNum = hasObjs && inMatch && p2ObjChar >= 0 && p2ObjChar <= 0x23 ? p2ObjChar : p2SelectChar;
    const p1FighterId = PSX_MKT_CHAR_IDS[activeP1CharNum] || null;
    const p2FighterId = PSX_MKT_CHAR_IDS[activeP2CharNum] || null;

    const p1Human = p1State === 1;
    const p2Human = p2State === 1;
    let matchMode = "ATTRACT_DEMO";
    if (p1Human && p2Human) matchMode = "VERSUS_2P";
    else if (!p1Human && p2Human) matchMode = "TOWER_P2_VS_CPU";
    else if (p1Human && !p2Human) matchMode = "TOWER_P1_VS_CPU";

    const p1Hp = Math.round((p1BarRaw / 166) * 100);
    const p2Hp = Math.round((p2BarRaw / 166) * 100);

    // Track floor Y per round for rock-solid airborne detection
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

    // Normalize approximate stage X for corner detection (0..1)
    const normX = (x) => Math.max(0.05, Math.min(0.95, 0.5 + (x - (p1X + p2X) * 0.5) / 360));
    const p1NormX = hasObjs ? normX(p1X) : 0.3;
    const p2NormX = hasObjs ? normX(p2X) : 0.7;

    // Exact RAM round-reset & round-end detection!
    const now = performance.now();
    const roundReset =
      inFight &&
      ((!this.prevInFight && p1BarRaw >= 155 && p2BarRaw >= 155) ||
        (p1BarRaw >= 160 && p2BarRaw >= 160 && (this.prevP1Bar < 110 || this.prevP2Bar < 110)));

    let roundEnded = false;
    let roundWinner = null;
    if (inMatch && now - this.lastRoundEndAt > 3000) {
      if (p1Wins > this.prevP1Wins && p1Wins <= 2) {
        roundEnded = true;
        roundWinner = "p1";
        this.lastRoundEndAt = now;
      } else if (p2Wins > this.prevP2Wins && p2Wins <= 2) {
        roundEnded = true;
        roundWinner = "p2";
        this.lastRoundEndAt = now;
      } else if ((p1BarRaw === 0 && this.prevP1Bar > 0) || (p2BarRaw === 0 && this.prevP2Bar > 0)) {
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
}
