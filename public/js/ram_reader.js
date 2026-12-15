// Direct Emscripten WASM RAM Reader, Declarative JSON RAM Maps & Live RAM Scanner (v27.0)
// Reads live console RAM directly from Libretro WASM Module.HEAPU8 in O(1) (<0.05ms):
//   - PlayStation 1 Mortal Kombat Trilogy (USA Rev 1 & v1.0, pcsx_rearmed):
//       Exact 0..166 HP, live fighter IDs, X/Y coords, full gstate map (0x02/0x03/0x05/0x07/0x08/0x09/0x14),
//       Human vs CPU slot flags, winnerStays tracking, and real executing p_action (ACT_*).
//   - Sega Mega Drive UMKT / UMK3 (genesis_plus_gx):
//       68000 WRAM reader for exact P1/P2 HP (0xFFF228 / 0xFFF39A), fighter IDs (0xFF0224 / 0xFF0225),
//       and live Character Select hover sync.
//   - Universal Console Freehand (ANY PS1 or Sega MD game — Metal Slug X, PS1 Diablo, TMNT, Streets of Rage, etc.):
//       1-shot saveState() RAM locator + declarative JSON RAM maps (live_state/ram_maps/*.json) +
//       live Cheat-Engine-style RAM scanner (snapshot / filter / read / hexdump) for AI agents.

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
const PCSX_HDR = new Uint8Array([0x53, 0x54, 0x76, 0x34, 0x20, 0x50, 0x43, 0x53, 0x58]); // "STv4 PCSX"
const PCSX_THUMB_BYTES = 128 * 96 * 3; // 36864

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
  const seen = new Set();
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] !== 0) nz++;
    seen.add(buf[i]);
  }
  return nz >= minNonZero && seen.size >= 6;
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

async function decompressIfGzip(rawBytes) {
  if (!rawBytes || rawBytes.length < 4) return rawBytes;
  if (rawBytes[0] === 0x1f && rawBytes[1] === 0x8b && typeof DecompressionStream !== "undefined") {
    try {
      const ds = new DecompressionStream("gzip");
      const stream = new Blob([rawBytes]).stream().pipeThrough(ds);
      const buf = await new Response(stream).arrayBuffer();
      return new Uint8Array(buf);
    } catch {
      return rawBytes;
    }
  }
  return rawBytes;
}

export function parseRamOffset(val, system = "psx") {
  if (val === undefined || val === null || val === "") return null;
  let n;
  if (typeof val === "number") {
    n = Math.trunc(val);
  } else {
    const s = String(val).trim();
    const neg = s.startsWith("-");
    const clean = s.replace(/^[+-]/, "");
    n = /^0x/i.test(clean) ? Number.parseInt(clean, 16) : Number.parseInt(clean, 10);
    if (neg) n = -n;
  }
  if (!Number.isFinite(n)) return null;
  if (system === "psx") {
    if (n >= 0x80000000 && n < 0x80200000) return n & 0x1fffff;
    if (n >= 0 && n < PSX_RAM_SIZE) return n;
    return null;
  }
  if (system === "md") {
    if (n >= 0xff0000 && n <= 0xffffff) return n & 0xffff;
    if (n >= 0 && n < MD_WRAM_SIZE) return n;
    return null;
  }
  return n >= 0 ? n : null;
}

function parseDeltaOffset(val) {
  if (typeof val === "number") return Math.trunc(val);
  const s = String(val || "0").trim();
  const neg = s.startsWith("-");
  const clean = s.replace(/^[+-]/, "");
  const n = /^0x/i.test(clean) ? Number.parseInt(clean, 16) : Number.parseInt(clean, 10);
  if (!Number.isFinite(n)) return 0;
  return neg ? -n : n;
}

function typeByteSize(type) {
  switch (String(type || "u16").toLowerCase()) {
    case "u8":
    case "s8":
      return 1;
    case "u32":
    case "s32":
    case "u32be":
    case "s32be":
      return 4;
    default:
      return 2;
  }
}

export function readTypedRam(heap, base, size, offset, type = "u16", { system = "psx", byteSwapped = false } = {}) {
  const t = String(type || "u16").toLowerCase();
  const sz = typeByteSize(t);
  if (offset < 0 || offset + sz > size || base < 0 || base + offset + sz > heap.length) return null;

  if (system === "md") {
    const readU8 = byteSwapped
      ? (off) => heap[base + ((off & 0xffff) ^ 1)]
      : (off) => heap[base + (off & 0xffff)];
    const readU16Be = byteSwapped
      ? (off) => heap[base + (off & 0xffff)] | (heap[base + ((off + 1) & 0xffff)] << 8)
      : (off) => (heap[base + (off & 0xffff)] << 8) | heap[base + ((off + 1) & 0xffff)];
    if (t === "u8") return readU8(offset);
    if (t === "s8") {
      const v = readU8(offset);
      return v & 0x80 ? v - 0x100 : v;
    }
    if (t === "u16" || t === "u16be") return readU16Be(offset);
    if (t === "s16" || t === "s16be") {
      const v = readU16Be(offset);
      return v & 0x8000 ? v - 0x10000 : v;
    }
    if (t === "u32" || t === "u32be") {
      return (((readU16Be(offset) << 16) | readU16Be(offset + 2)) >>> 0);
    }
    if (t === "s32" || t === "s32be") {
      return ((readU16Be(offset) << 16) | readU16Be(offset + 2)) | 0;
    }
  }

  const i = base + offset;
  switch (t) {
    case "u8":
      return heap[i];
    case "s8":
      return heap[i] & 0x80 ? heap[i] - 0x100 : heap[i];
    case "u16":
      return heap[i] | (heap[i + 1] << 8);
    case "s16": {
      const v = heap[i] | (heap[i + 1] << 8);
      return v & 0x8000 ? v - 0x10000 : v;
    }
    case "u16be":
      return (heap[i] << 8) | heap[i + 1];
    case "s16be": {
      const v = (heap[i] << 8) | heap[i + 1];
      return v & 0x8000 ? v - 0x10000 : v;
    }
    case "u32":
      return (heap[i] | (heap[i + 1] << 8) | (heap[i + 2] << 16) | (heap[i + 3] << 24)) >>> 0;
    case "s32":
      return (heap[i] | (heap[i + 1] << 8) | (heap[i + 2] << 16) | (heap[i + 3] << 24)) | 0;
    case "u32be":
      return ((heap[i] << 24) | (heap[i + 1] << 16) | (heap[i + 2] << 8) | heap[i + 3]) >>> 0;
    case "s32be":
      return ((heap[i] << 24) | (heap[i + 1] << 16) | (heap[i + 2] << 8) | heap[i + 3]) | 0;
    default:
      return heap[i] | (heap[i + 1] << 8);
  }
}

function formatHexOffset(off, system) {
  const pad = system === "psx" ? 6 : 4;
  return `0x${(off >>> 0).toString(16).toUpperCase().padStart(pad, "0")}`;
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
    this.psxLocateInFlight = false;
    this.psxLocateAttempts = 0;
    this.psxLocateMethod = null;
    this.mdWramBase = -1;
    this.mdByteSwapped = true;
    this.mdLocateInFlight = false;
    this.mdLocateAttempts = 0;
    this.mdConfiguredAt = 0;
    this.configuredAt = 0;
    this.revShift = 0;
    this.lastScanAt = -Infinity;
    this.groundY = 140;
    this.stageMinX = 0;
    this.stageMaxX = 640;
    this.prevDx = 0;
    this.prevInFight = false;
    this.prevP1Bar = 166;
    this.prevP2Bar = 166;
    this.prevP1Wins = 0;
    this.prevP2Wins = 0;
    this.lastRoundEndAt = -Infinity;
    this.lastMatchWinner = null; // "p1" | "p2" | null (tracks champion who stays on CHAR_SELECT!)
    this.lastWinnerFighter = null;
    this.customMap = null;
    this._scanPrev = null;
    this._scanType = "u16";
    this._scanRange = null;
    this._scanCandidates = null;
    this.lastSnapshot = { supported: false };
  }

  configure(system, romName) {
    this.reset();
    this.system = system || "md";
    this.romName = String(romName || "");
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    this.configuredAt = now;
    const low = this.romName.toLowerCase();
    if (this.system === "psx" && /trilogy|mkt/.test(low)) {
      this.profile = "psx_mkt";
    } else if (this.system === "md" && /umkt|umk3|ultimate.*mortal.*kombat/.test(low)) {
      this.profile = "md_umkt";
      this.mdConfiguredAt = now;
    }
  }

  setCustomRamMap(mapDef) {
    if (!mapDef || typeof mapDef !== "object" || (!mapDef.fields && !mapDef.arrays)) {
      this.customMap = null;
      return { ok: true, active: false, name: null };
    }
    this.customMap = {
      name: String(mapDef.name || "Custom RAM Map").slice(0, 80),
      system: mapDef.system === "md" || mapDef.system === "psx" ? mapDef.system : this.system,
      romMatch: mapDef.romMatch || null,
      fields: mapDef.fields && typeof mapDef.fields === "object" ? mapDef.fields : {},
      arrays: mapDef.arrays && typeof mapDef.arrays === "object" ? mapDef.arrays : {},
      hud: mapDef.hud && typeof mapDef.hud === "object" ? mapDef.hud : null
    };
    return { ok: true, active: true, name: this.customMap.name };
  }

  clearCustomRamMap() {
    this.customMap = null;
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

  _getReadyRamView(heap) {
    if (!heap) return null;
    if (this.system === "psx") {
      if (this.ramBase >= 0 && this.ramBase + PSX_RAM_SIZE <= heap.length) {
        return {
          heap,
          system: "psx",
          base: this.ramBase,
          size: PSX_RAM_SIZE,
          byteSwapped: false,
          method: this.psxLocateMethod || (this.profile === "psx_mkt" ? "psx_mkt_fp" : "psx_savestate")
        };
      }
      return null;
    }
    if (this.system === "md") {
      if (this.mdWramBase >= 0 && this.mdWramBase + MD_WRAM_SIZE <= heap.length) {
        return {
          heap,
          system: "md",
          base: this.mdWramBase,
          size: MD_WRAM_SIZE,
          byteSwapped: this.mdByteSwapped,
          method: "md_savestate"
        };
      }
      return null;
    }
    return null;
  }

  isRamReady(nostalgist) {
    const heap = this._getHeap(nostalgist);
    return Boolean(this._getReadyRamView(heap));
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
          this.psxLocateMethod = "psx_mkt_fp";
          this.revShift = 0;
          return true;
        }
      }
      const alignedBase = (hit - MKT_REV1_FP_OFFSET) & ~0xfff;
      if (alignedBase >= 0 && alignedBase + PSX_RAM_SIZE <= heap.length) {
        const w0 = heap[alignedBase + 0x10000] | (heap[alignedBase + 0x10001] << 8);
        if (w0 === 0x0003) {
          this.ramBase = alignedBase;
          this.psxLocateMethod = "psx_mkt_fp";
          this.revShift = 0;
          return true;
        }
      }
      pos = hit + MKT_FINGERPRINT.length;
    }
    return false;
  }

  // Universal PlayStation 1 2MB RAM (psxM) locator via 1-shot pcsx_rearmed saveState() snapshot.
  // Works for ANY PS1 game (Metal Slug X, Diablo, Tekken, Resident Evil, Worms, etc.) under both HLE & real BIOS!
  async _locatePsxViaSaveState(nostalgist) {
    const heap = this._getHeap(nostalgist);
    if (!heap || heap.length < PSX_RAM_SIZE) return { ok: false, error: "Emulator heap not ready" };
    if (this.ramBase >= 0 && this.ramBase + PSX_RAM_SIZE <= heap.length) {
      return { ok: true, base: this.ramBase, size: PSX_RAM_SIZE, method: this.psxLocateMethod || "psx_savestate" };
    }
    if (this.profile === "psx_mkt" && this._locatePsxMkt(heap)) {
      return { ok: true, base: this.ramBase, size: PSX_RAM_SIZE, method: "psx_mkt_fp" };
    }

    const res = await nostalgist?.saveState?.();
    const blob = res?.state || res;
    if (!blob || typeof blob.arrayBuffer !== "function") {
      return { ok: false, error: "saveState() unavailable" };
    }
    const raw = new Uint8Array(await blob.arrayBuffer());
    const st = await decompressIfGzip(raw);
    const hdrPos = findBytes(st, PCSX_HDR, 0);
    if (hdrPos < 0 || hdrPos + PSX_RAM_SIZE > st.length) {
      return { ok: false, error: "STv4 PCSX header not found in saveState" };
    }

    const verifyCandFromSlice = (stOff, heapBase) => {
      if (stOff < 0 || stOff + PSX_RAM_SIZE > st.length) return false;
      if (heapBase < 0 || heapBase + PSX_RAM_SIZE > heap.length) return false;
      let checked = 0;
      let matched = 0;
      for (const probe of [0x10200, 0x14000, 0x20000, 0x40000, 0x60000, 0x90000, 0xc0000, 0x100000, 0x150000, 0x1b0000]) {
        const sl = st.subarray(stOff + probe, stOff + probe + 32);
        if (!hasNonZeroEntropy(sl, 8)) continue;
        checked++;
        let eq = true;
        for (let j = 0; j < 32; j++) {
          if (heap[heapBase + probe + j] !== sl[j]) {
            eq = false;
            break;
          }
        }
        if (eq) matched++;
      }
      return checked >= 2 && matched >= Math.max(2, Math.floor(checked * 0.65));
    };

    const tryKnownStOffset = (psxMOff) => {
      if (psxMOff < 0 || psxMOff + PSX_RAM_SIZE > st.length) return -1;
      const anchors = [];
      for (const off of [0x10200, 0x12000, 0x18000, 0x24000, 0x40000, 0x80000, 0xc0000, 0x120000, 0x180000]) {
        const sl = st.subarray(psxMOff + off, psxMOff + off + 32);
        if (hasNonZeroEntropy(sl, 12)) {
          anchors.push({ off, bytes: sl });
          if (anchors.length >= 2) break;
        }
      }
      if (!anchors.length) return -1;
      const first = anchors[0];
      const second = anchors[1] || null;
      let pos = 0;
      while (pos >= 0 && pos < heap.length) {
        const hit = findBytes(heap, first.bytes, pos);
        if (hit === -1) break;
        const candBase = hit - first.off;
        if (candBase >= 0 && candBase + PSX_RAM_SIZE <= heap.length) {
          let ok = true;
          if (second) {
            for (let j = 0; j < second.bytes.length; j++) {
              if (heap[candBase + second.off + j] !== second.bytes[j]) {
                ok = false;
                break;
              }
            }
          }
          if (ok && verifyCandFromSlice(psxMOff, candBase)) return candBase;
        }
        pos = hit + 16;
      }
      return -1;
    };

    // Pass 1: Standard pcsx_rearmed STv4 offsets (with 128x96x3 thumbnail or without)
    const knownOffsets = [
      hdrPos + 32 + 4 + 4 + PCSX_THUMB_BYTES,
      hdrPos + 32 + 4 + 4
    ];
    for (const stOff of knownOffsets) {
      const found = tryKnownStOffset(stOff);
      if (found >= 0) {
        this.ramBase = found;
        this.psxLocateMethod = "psx_savestate";
        return { ok: true, base: found, size: PSX_RAM_SIZE, method: this.psxLocateMethod };
      }
    }

    // Pass 2: Dynamic delta discovery (handles HLE BIOS freeze blobs or alternate struct padding before psxM)
    const minSt = hdrPos + 40;
    const maxSt = Math.min(st.length - 64, minSt + 0x280000);
    const deltaVotes = new Map();
    for (let stPos = minSt + 0x8000; stPos < maxSt; stPos += 0x1000) {
      const sl = st.subarray(stPos, stPos + 32);
      if (!hasNonZeroEntropy(sl, 14)) continue;
      let pos = 0;
      let hits = 0;
      while (pos >= 0 && pos < heap.length && hits < 4) {
        const hit = findBytes(heap, sl, pos);
        if (hit === -1) break;
        const delta = hit - stPos;
        const rec = deltaVotes.get(delta) || { count: 0, firstSt: stPos, lastSt: stPos };
        rec.count++;
        rec.lastSt = stPos;
        deltaVotes.set(delta, rec);
        hits++;
        pos = hit + 32;
      }
      // Stop scanning early once a clear winner has 8+ independent page-separated matches
      if (deltaVotes.size > 0) {
        let top = 0;
        for (const r of deltaVotes.values()) if (r.count > top) top = r.count;
        if (top >= 8) break;
      }
    }

    let bestDelta = null;
    let bestRec = null;
    for (const [delta, rec] of deltaVotes.entries()) {
      if (rec.count >= 2 && (!bestRec || rec.count > bestRec.count)) {
        bestDelta = delta;
        bestRec = rec;
      }
    }
    if (bestDelta !== null && bestRec) {
      // Find the exact end of the contiguous 2MB psxM block inside `st`:
      // Immediately after psxM (at stPsxMOff + 0x200000), pcsx_rearmed writes psxR (512KB BIOS ROM,
      // allocated separately in WASM heap -> immediate mismatch against heap[p + bestDelta]) or EOF!
      const candidateStStarts = [];

      // Candidate A: Walk forward from lastSt to exact end of contiguous match (psxM -> psxR boundary or EOF)
      let fwd = bestRec.lastSt;
      const maxFwd = Math.min(st.length, bestRec.firstSt + PSX_RAM_SIZE + 0x20000);
      let firstMismatch = st.length;
      while (fwd + 16 <= maxFwd) {
        const hPos = fwd + bestDelta;
        if (hPos < 0 || hPos + 16 > heap.length) {
          firstMismatch = fwd;
          break;
        }
        let eq = 0;
        for (let j = 0; j < 16; j++) {
          if (st[fwd + j] === heap[hPos + j]) eq++;
        }
        if (eq < 12) {
          // Refine to exact byte boundary inside the 16-byte window
          let exact = fwd;
          while (exact > bestRec.lastSt && exact < fwd + 16 && st[exact] === heap[exact + bestDelta]) exact++;
          firstMismatch = exact;
          break;
        }
        fwd += 16;
      }
      if (firstMismatch >= minSt + PSX_RAM_SIZE) {
        candidateStStarts.push(firstMismatch - PSX_RAM_SIZE);
        const pageAlignedBase = (firstMismatch - PSX_RAM_SIZE + bestDelta) & ~0xfff;
        candidateStStarts.push(pageAlignedBase - bestDelta);
      }

      // Candidate B: Walk backward from firstSt stopping at the first non-zero mismatch
      let bwd = bestRec.firstSt;
      const floorSt = Math.max(minSt, bestRec.lastSt - PSX_RAM_SIZE + 32);
      let bwdBound = floorSt;
      while (bwd >= floorSt) {
        const hPos = bwd + bestDelta;
        if (hPos < 0 || hPos + 16 > heap.length) {
          bwdBound = bwd + 16;
          break;
        }
        let eq = 0;
        for (let j = 0; j < 16; j++) {
          if (st[bwd + j] === heap[hPos + j]) eq++;
        }
        if (eq < 12) {
          bwdBound = bwd + 16;
          break;
        }
        bwd -= 16;
      }
      candidateStStarts.push(bwdBound);
      const bwdAlignedBase = (bwdBound + bestDelta) & ~0xfff;
      candidateStStarts.push(bwdAlignedBase - bestDelta);

      for (const stStart of candidateStStarts) {
        const candBase = stStart + bestDelta;
        if (stStart >= minSt && candBase >= 0 && candBase + PSX_RAM_SIZE <= heap.length) {
          if (verifyCandFromSlice(stStart, candBase)) {
            this.ramBase = candBase;
            this.psxLocateMethod = "psx_savestate_dyn";
            return { ok: true, base: candBase, size: PSX_RAM_SIZE, method: this.psxLocateMethod };
          }
        }
      }
    }

    return { ok: false, error: "Could not cross-match PS1 2MB RAM inside WASM heap" };
  }

  // Deterministic genesis_plus_gx 64KB 68000 work_ram locator (zero false positives!):
  // Takes ONE silent ~15ms saveState() snapshot once the Sega core has booted, extracts the exact
  // 64KB work_ram payload right after the "GENPLUS-GX 1.7.6" + system_hw (17-byte) header, and
  // cross-matches TWO independent high-entropy 32-byte slices inside Module.HEAPU8 (raw OR 16-bit swapped).
  async _locateMdViaSaveState(nostalgist) {
    const heap = this._getHeap(nostalgist);
    if (!heap || heap.length < MD_WRAM_SIZE) return { ok: false, error: "Emulator heap not ready" };
    if (this.mdWramBase >= 0 && this.mdWramBase + MD_WRAM_SIZE <= heap.length) {
      return { ok: true, base: this.mdWramBase, size: MD_WRAM_SIZE, byteSwapped: this.mdByteSwapped, method: "md_savestate" };
    }

    const res = await nostalgist?.saveState?.();
    const blob = res?.state || res;
    if (!blob || typeof blob.arrayBuffer !== "function") {
      return { ok: false, error: "saveState() unavailable" };
    }
    const raw = new Uint8Array(await blob.arrayBuffer());
    const st = await decompressIfGzip(raw);
    const hdrPos = findBytes(st, GPGX_HDR, 0);
    if (hdrPos < 0 || hdrPos + 17 + MD_WRAM_SIZE > st.length) {
      return { ok: false, error: "GENPLUS-GX header not found in saveState" };
    }

    const wramOff = hdrPos + 17;
    const wram = st.subarray(wramOff, wramOff + MD_WRAM_SIZE);
    const anchors = [];
    for (const off of [0xfe00, 0xff00, 0xf200, 0x0200, 0x0400, 0x1000, 0x8000, 0xc000, 0xe000]) {
      const sl = wram.subarray(off, off + 32);
      if (hasNonZeroEntropy(sl, 12)) {
        anchors.push({ off, raw: sl, swapped: swap16Copy(sl) });
        if (anchors.length >= 2) break;
      }
    }
    if (anchors.length < 1) return { ok: false, error: "No non-zero WRAM entropy yet (game still booting)" };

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

    if (tryMode(false) || tryMode(true)) {
      return { ok: true, base: this.mdWramBase, size: MD_WRAM_SIZE, byteSwapped: this.mdByteSwapped, method: "md_savestate" };
    }
    return { ok: false, error: "Could not cross-match Sega MD 64KB WRAM inside WASM heap" };
  }

  _triggerMdSaveStateLocate(nostalgist) {
    if (this.mdWramBase >= 0 || this.mdLocateInFlight) return;
    if (this.mdLocateAttempts >= 5) return;
    const now = performance.now();
    if (this.mdConfiguredAt && now - this.mdConfiguredAt < 2800) return;
    if (now - this.lastScanAt < 2500) return;
    this.lastScanAt = now;
    this.mdLocateInFlight = true;
    this.mdLocateAttempts++;

    this._locateMdViaSaveState(nostalgist)
      .catch(() => {})
      .finally(() => {
        this.mdLocateInFlight = false;
      });
  }

  _triggerGenericLocate(nostalgist) {
    if (this.system === "md") {
      this._triggerMdSaveStateLocate(nostalgist);
      return;
    }
    if (this.system === "psx") {
      if (this.ramBase >= 0 || this.psxLocateInFlight) return;
      if (this.psxLocateAttempts >= 5) return;
      const now = performance.now();
      if (this.configuredAt && now - this.configuredAt < 3200) return;
      if (now - this.lastScanAt < 2800) return;
      this.lastScanAt = now;
      this.psxLocateInFlight = true;
      this.psxLocateAttempts++;

      this._locatePsxViaSaveState(nostalgist)
        .catch(() => {})
        .finally(() => {
          this.psxLocateInFlight = false;
        });
    }
  }

  async locateGenericRam(nostalgist) {
    if (this.system === "psx") return this._locatePsxViaSaveState(nostalgist);
    if (this.system === "md") return this._locateMdViaSaveState(nostalgist);
    return { ok: false, error: `Unsupported system "${this.system}"` };
  }

  _readFieldDef(view, def, baseOffset = 0) {
    if (!def || typeof def !== "object") return null;
    let targetOff = null;

    if (Array.isArray(def.ptr) && def.ptr.length >= 1) {
      let cur = parseRamOffset(def.ptr[0], view.system);
      if (cur === null) return null;
      for (let i = 1; i < def.ptr.length; i++) {
        const ptrVal = readTypedRam(view.heap, view.base, view.size, cur, view.system === "md" ? "u32be" : "u32", view);
        if (ptrVal === null) return null;
        const resolved = parseRamOffset(ptrVal, view.system);
        if (resolved === null) return null;
        cur = resolved + parseDeltaOffset(def.ptr[i]);
        if (cur < 0 || cur >= view.size) return null;
      }
      targetOff = cur + baseOffset;
    } else if (def.offset !== undefined) {
      const parsed = baseOffset !== 0 && typeof def.offset === "string" && /^[+-]/.test(def.offset.trim())
        ? baseOffset + parseDeltaOffset(def.offset)
        : baseOffset !== 0
        ? baseOffset + parseDeltaOffset(def.offset)
        : parseRamOffset(def.offset, view.system);
      targetOff = parsed;
    }

    if (targetOff === null || targetOff < 0 || targetOff >= view.size) return null;
    let val = readTypedRam(view.heap, view.base, view.size, targetOff, def.type || "u16", view);
    if (val === null) return null;
    if (def.mask !== undefined) {
      const m = parseDeltaOffset(def.mask);
      val = (val & m) >>> 0;
    }
    if (def.shift !== undefined) {
      val = val >> Number(def.shift || 0);
    }
    if (def.scale !== undefined) {
      const sc = Number(def.scale);
      if (Number.isFinite(sc)) val = Number((val * sc).toFixed(4));
    }
    if (def.enum && typeof def.enum === "object") {
      const mapped = def.enum[String(val)];
      if (mapped !== undefined) return mapped;
    }
    return val;
  }

  _evalCustomMap(view) {
    if (!this.customMap || !view) return null;
    const out = { _map: this.customMap.name };

    for (const [key, def] of Object.entries(this.customMap.fields || {})) {
      if (key === "_map" || key === "__proto__") continue;
      out[key] = this._readFieldDef(view, def, 0);
    }

    for (const [arrName, arrDef] of Object.entries(this.customMap.arrays || {})) {
      if (!arrDef || typeof arrDef !== "object" || arrName === "__proto__") continue;
      const count = Math.min(64, Math.max(0, Number(arrDef.count) || 0));
      const stride = Math.max(1, parseDeltaOffset(arrDef.stride || 1));
      let arrBase = null;
      if (arrDef.ptrBase) {
        const ptrOff = parseRamOffset(arrDef.ptrBase, view.system);
        if (ptrOff !== null) {
          const ptrVal = readTypedRam(view.heap, view.base, view.size, ptrOff, view.system === "md" ? "u32be" : "u32", view);
          arrBase = parseRamOffset(ptrVal, view.system);
        }
      } else {
        arrBase = parseRamOffset(arrDef.base, view.system);
      }
      if (arrBase === null) {
        out[arrName] = [];
        continue;
      }

      const items = [];
      for (let idx = 0; idx < count; idx++) {
        const slotOff = arrBase + idx * stride;
        if (slotOff < 0 || slotOff >= view.size) break;
        const row = { _index: idx };
        for (const [fk, fdef] of Object.entries(arrDef.fields || {})) {
          row[fk] = this._readFieldDef(view, fdef, slotOff);
        }
        if (arrDef.filterField && !row[arrDef.filterField]) continue;
        if (arrDef.filterNonZero && row[arrDef.filterNonZero] === 0) continue;
        items.push(row);
      }
      out[arrName] = items;
    }
    return out;
  }

  // Live Agent Cheat-Engine-style RAM Scanner RPC (status | locate | snapshot | filter | read | hexdump)
  async runRamScan(nostalgist, req = {}) {
    const action = String(req.action || "status").toLowerCase();
    const heap = this._getHeap(nostalgist);
    let view = this._getReadyRamView(heap);

    if (action === "status") {
      return {
        ok: true,
        ramReady: Boolean(view),
        system: this.system,
        romName: this.romName || null,
        profile: this.profile,
        ramBase: view ? view.base : -1,
        size: view ? view.size : this.system === "psx" ? PSX_RAM_SIZE : MD_WRAM_SIZE,
        byteSwapped: view ? view.byteSwapped : false,
        method: view ? view.method : null,
        customMapName: this.customMap?.name || null,
        hasSnapshot: Boolean(this._scanPrev),
        scanType: this._scanType,
        candidateCount: Array.isArray(this._scanCandidates) ? this._scanCandidates.length : null
      };
    }

    if (action === "locate") {
      if (!view) {
        const loc = await this.locateGenericRam(nostalgist);
        if (!loc.ok) return { ok: false, ramReady: false, system: this.system, error: loc.error };
        view = this._getReadyRamView(this._getHeap(nostalgist));
      }
      return {
        ok: Boolean(view),
        ramReady: Boolean(view),
        system: this.system,
        ramBase: view ? view.base : -1,
        size: view ? view.size : 0,
        byteSwapped: view ? view.byteSwapped : false,
        method: view ? view.method : null
      };
    }

    if (!view) {
      const loc = await this.locateGenericRam(nostalgist);
      if (!loc.ok) return { ok: false, ramReady: false, system: this.system, error: loc.error };
      view = this._getReadyRamView(this._getHeap(nostalgist));
      if (!view) return { ok: false, ramReady: false, error: "RAM view unavailable after locate" };
    }

    if (action === "hexdump") {
      const off = parseRamOffset(req.offset ?? 0, view.system);
      if (off === null) return { ok: false, error: "Invalid offset for hexdump" };
      const len = Math.min(256, Math.max(16, Number(req.len) || 64));
      const end = Math.min(view.size, off + len);
      const lines = [];
      const u16s = [];
      for (let p = off; p < end; p += 16) {
        const hexParts = [];
        let ascii = "";
        for (let j = 0; j < 16 && p + j < end; j++) {
          const b = readTypedRam(view.heap, view.base, view.size, p + j, "u8", view) ?? 0;
          hexParts.push(b.toString(16).padStart(2, "0"));
          ascii += b >= 32 && b <= 126 ? String.fromCharCode(b) : ".";
        }
        lines.push(`${formatHexOffset(p, view.system)}: ${hexParts.join(" ").padEnd(47, " ")}  |${ascii}|`);
      }
      for (let p = off; p + 1 < end; p += 2) {
        u16s.push(readTypedRam(view.heap, view.base, view.size, p, "u16", view));
      }
      return {
        ok: true,
        system: view.system,
        offset: formatHexOffset(off, view.system),
        len: end - off,
        lines,
        u16: u16s.slice(0, 32)
      };
    }

    if (action === "read") {
      const list = Array.isArray(req.fields)
        ? req.fields
        : req.offset !== undefined
        ? [{ name: req.name || "val", offset: req.offset, type: req.type || "u16", ptr: req.ptr, mask: req.mask, scale: req.scale }]
        : [];
      const values = {};
      for (const f of list.slice(0, 64)) {
        const key = String(f.name || f.offset || "val");
        values[key] = this._readFieldDef(view, f, 0);
      }
      return { ok: true, system: view.system, values };
    }

    const type = String(req.type || this._scanType || "u16").toLowerCase();
    const step = Math.min(2, typeByteSize(type));
    const sz = typeByteSize(type);
    const defaultStart = view.system === "psx" ? 0x010000 : 0x0000;
    const start = req.start !== undefined ? (parseRamOffset(req.start, view.system) ?? defaultStart) : defaultStart;
    const end = req.end !== undefined ? Math.min(view.size, (parseRamOffset(req.end, view.system) ?? view.size)) : view.size;
    const limit = Math.min(120, Math.max(5, Number(req.limit) || 40));

    const matchOp = (op, cur, prev, val, minV, maxV) => {
      switch (op) {
        case "eq": return cur === val;
        case "neq": return cur !== val;
        case "gt": return cur > val;
        case "gte": return cur >= val;
        case "lt": return cur < val;
        case "lte": return cur <= val;
        case "range": return cur >= minV && cur <= maxV;
        case "inc": return cur > prev;
        case "dec": return cur < prev;
        case "changed": return cur !== prev;
        case "unchanged": return cur === prev;
        case "delta": return cur - prev === val;
        default: return true;
      }
    };

    if (action === "snapshot") {
      this._scanPrev = view.heap.slice(view.base, view.base + view.size);
      this._scanType = type;
      this._scanRange = { start, end };
      this._scanCandidates = null;

      if (req.op) {
        const op = String(req.op).toLowerCase();
        const val = Number(req.value);
        const minV = Number(req.min);
        const maxV = Number(req.max);
        const next = [];
        for (let off = start; off + sz <= end; off += step) {
          const cur = readTypedRam(view.heap, view.base, view.size, off, type, view);
          if (cur !== null && matchOp(op, cur, cur, val, minV, maxV)) {
            next.push(off);
          }
        }
        this._scanCandidates = next;
        const sample = next.slice(0, limit).map((off) => ({
          offset: formatHexOffset(off, view.system),
          addr: view.system === "psx" ? `0x${(0x80000000 + off).toString(16).toUpperCase()}` : `0x${(0xff0000 + off).toString(16).toUpperCase()}`,
          cur: readTypedRam(view.heap, view.base, view.size, off, type, view)
        }));
        return { ok: true, action: "snapshot", type, op, start: formatHexOffset(start, view.system), end: formatHexOffset(end, view.system), count: next.length, sample };
      }

      return {
        ok: true,
        action: "snapshot",
        type,
        size: view.size,
        start: formatHexOffset(start, view.system),
        end: formatHexOffset(end, view.system),
        count: Math.floor((end - start) / step)
      };
    }

    if (action === "filter") {
      const op = String(req.op || "changed").toLowerCase();
      const val = Number(req.value);
      const minV = Number(req.min);
      const maxV = Number(req.max);
      const prevBuf = this._scanPrev;
      const needsPrev = ["inc", "dec", "changed", "unchanged", "delta"].includes(op);
      if (needsPrev && !prevBuf) {
        return { ok: false, error: "Take a snapshot first before relative filter (inc/dec/changed/unchanged/delta)" };
      }
      const range = this._scanRange || { start, end };
      const scanType = req.type ? type : this._scanType || "u16";
      const scanStep = Math.min(2, typeByteSize(scanType));
      const scanSz = typeByteSize(scanType);
      const prevView = { system: view.system, byteSwapped: view.byteSwapped };
      const next = [];
      const sample = [];

      const checkOffset = (off) => {
        const cur = readTypedRam(view.heap, view.base, view.size, off, scanType, view);
        if (cur === null) return;
        const prev = prevBuf ? readTypedRam(prevBuf, 0, view.size, off, scanType, prevView) : cur;
        if (matchOp(op, cur, prev, val, minV, maxV)) {
          next.push(off);
          if (sample.length < limit) {
            sample.push({
              offset: formatHexOffset(off, view.system),
              addr: view.system === "psx" ? `0x${(0x80000000 + off).toString(16).toUpperCase()}` : `0x${(0xff0000 + off).toString(16).toUpperCase()}`,
              prev,
              cur,
              delta: cur - prev
            });
          }
        }
      };

      if (Array.isArray(this._scanCandidates)) {
        for (const off of this._scanCandidates) checkOffset(off);
      } else {
        for (let off = range.start; off + scanSz <= range.end; off += scanStep) {
          checkOffset(off);
        }
      }

      this._scanCandidates = next;
      if (!req.keepPrev) {
        this._scanPrev = view.heap.slice(view.base, view.base + view.size);
      }
      return { ok: true, action: "filter", op, type: scanType, count: next.length, sample };
    }

    return { ok: false, error: `Unknown ram_scan action "${action}"` };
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

    const p1ObjValid = isValidPsxPtr(p1Obj);
    const p2ObjValid = isValidPsxPtr(p2Obj);
    if (p1ObjValid) {
      p1X = rawS16(p1Obj + 0x12);
      p1Y = rawS16(p1Obj + 0x16);
      p1ObjChar = rawS16(p1Obj + 0x3e);
    }
    if (p2ObjValid) {
      p2X = rawS16(p2Obj + 0x12);
      p2Y = rawS16(p2Obj + 0x16);
      p2ObjChar = rawS16(p2Obj + 0x3e);
    }
    if (p1ObjValid && p2ObjValid) {
      hasObjs = true;
    }

    let p1Action = 0;
    let p2Action = 0;
    if (isValidPsxPtr(p1Proc)) p1Action = rawU16(p1Proc + 0x3e);
    if (isValidPsxPtr(p2Proc)) p2Action = rawU16(p2Proc + 0x3e);

    const isFinishHimWindow = gstate === 0x08 || p1BarRaw === 0 || p2BarRaw === 0;
    const p1ActInfo = classifyMktAction(p1Action, isFinishHimWindow);
    const p2ActInfo = classifyMktAction(p2Action, isFinishHimWindow);

    const p1Human = p1State === 1;
    const p2Human = p2State === 1;

    // Character Select live hover preview (left pedestal = P1, right pedestal = P2).
    // v30.0 fix: filter out off-screen/uninitialized background objects (e.g. x=319/399 or x=0 with ochar=0 "Phantom Kano")
    // AND in solo 1P-as-P2 mode (!p1Human && p2Human), never steal P2's pedestal into P1 or overwrite P2 with 0!
    let p1SelectChar = p1CharRaw;
    let p2SelectChar = p2CharRaw;
    let selectDebug = null;
    if (screen === "CHAR_SELECT") {
      const cA = rawS16(0x0282e2 + sh);
      const xA = rawS16(0x0282b6 + sh);
      const yA = rawS16(0x0282ba + sh);
      const cB = rawS16(0x02832e + sh);
      const xB = rawS16(0x028302 + sh);
      const yB = rawS16(0x028306 + sh);
      const isPedestalA = cA >= 0 && cA <= 0x24 && xA >= 20 && xA <= 305 && yA >= 120 && yA <= 240;
      const isPedestalB = cB >= 0 && cB <= 0x24 && xB >= 20 && xB <= 305 && yB >= 120 && yB <= 240;
      selectDebug = { cA, xA, yA, isPedestalA, cB, xB, yB, isPedestalB, p1CharRaw, p2CharRaw, p2ObjChar };

      if (!p1Human && p2Human) {
        if (isPedestalA && isPedestalB) {
          p2SelectChar = xA >= xB ? cA : cB;
        } else if (isPedestalA) {
          p2SelectChar = cA;
        } else if (isPedestalB) {
          p2SelectChar = cB;
        } else if (p2ObjValid && p2ObjChar >= 0 && p2ObjChar <= 0x24) {
          p2SelectChar = p2ObjChar;
        }
      } else if (p1Human && !p2Human) {
        if (isPedestalA && isPedestalB) {
          p1SelectChar = xA <= xB ? cA : cB;
        } else if (isPedestalA) {
          p1SelectChar = cA;
        } else if (isPedestalB) {
          p1SelectChar = cB;
        } else if (p1ObjValid && p1ObjChar >= 0 && p1ObjChar <= 0x24) {
          p1SelectChar = p1ObjChar;
        }
      } else {
        if (isPedestalA && isPedestalB) {
          if (xA <= xB) {
            p1SelectChar = cA;
            p2SelectChar = cB;
          } else {
            p1SelectChar = cB;
            p2SelectChar = cA;
          }
        } else if (isPedestalA) {
          if (xA < 160) p1SelectChar = cA;
          else p2SelectChar = cA;
        } else if (isPedestalB) {
          if (xB < 160) p1SelectChar = cB;
          else p2SelectChar = cB;
        }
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
      screen === "MODE_SELECT" ||
      screen === "STORY_DEMO" ||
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

    const dx = Math.abs(p2X - p1X);
    let dxDelta = 0;
    if (inFight && hasObjs) {
      const maxY = Math.max(p1Y, p2Y);
      if (!this.prevInFight) {
        this.groundY = maxY;
        this.stageMinX = Math.min(p1X, p2X) - 135;
        this.stageMaxX = Math.max(p1X, p2X) + 135;
        this.prevDx = dx;
      } else {
        if (maxY > this.groundY && maxY < this.groundY + 80) {
          this.groundY = maxY;
        }
        this.stageMinX = Math.min(this.stageMinX, p1X, p2X);
        this.stageMaxX = Math.max(this.stageMaxX, p1X, p2X);
        dxDelta = dx - this.prevDx;
        this.prevDx = dx;
      }
    }

    let distance = "mid";
    if (dx < 76) distance = "close";
    else if (dx > 168) distance = "far";

    const p2FacesLeft = hasObjs ? p2X >= p1X : true;
    const p1YRel = hasObjs && inFight ? Math.max(0, Math.round(this.groundY - p1Y)) : 0;
    const p2YRel = hasObjs && inFight ? Math.max(0, Math.round(this.groundY - p2Y)) : 0;
    const p1Airborne = hasObjs && inFight ? p1YRel > 22 : false;
    const p2Airborne = hasObjs && inFight ? p2YRel > 22 : false;
    const p2Cornered = hasObjs && inFight
      ? (p2FacesLeft ? (this.stageMaxX - p2X <= 48) : (p2X - this.stageMinX <= 48))
      : false;
    const p1Cornered = hasObjs && inFight
      ? (p2FacesLeft ? (p1X - this.stageMinX <= 48) : (this.stageMaxX - p1X <= 48))
      : false;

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
      dxDelta,
      distance,
      p2FacesLeft,
      p1YRel,
      p2YRel,
      p1Airborne,
      p2Airborne,
      p1Cornered,
      p2Cornered,
      selectDebug,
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

  _sampleCustomMap(heap, nostalgist) {
    const view = this._getReadyRamView(heap);
    if (!view) {
      this._triggerGenericLocate(nostalgist);
      this.lastSnapshot = {
        supported: false,
        profile: null,
        customMapName: this.customMap?.name || null,
        ramLocating: Boolean(this.psxLocateInFlight || this.mdLocateInFlight)
      };
      return this.lastSnapshot;
    }

    const ramCustom = this._evalCustomMap(view);
    const hud = this.customMap?.hud || null;
    const projectHp = (field, maxVal, fallback = 100) => {
      if (!field || ramCustom?.[field] === undefined || ramCustom?.[field] === null) return fallback;
      const raw = Number(ramCustom[field]);
      if (!Number.isFinite(raw)) return fallback;
      const max = Number(maxVal) || 100;
      return Math.max(0, Math.min(100, Math.round((raw / max) * 100)));
    };

    const p1Hp = hud?.p1HpField
      ? projectHp(hud.p1HpField, hud.p1HpMax, 100)
      : Number.isFinite(Number(ramCustom?.p1Hp))
      ? Math.max(0, Math.min(100, Math.round(Number(ramCustom.p1Hp))))
      : 100;
    const p2Hp = hud?.p2HpField
      ? projectHp(hud.p2HpField, hud.p2HpMax, 100)
      : Number.isFinite(Number(ramCustom?.p2Hp))
      ? Math.max(0, Math.min(100, Math.round(Number(ramCustom.p2Hp))))
      : 100;

    this.lastSnapshot = {
      supported: true,
      profile: "custom_map",
      customMapName: this.customMap?.name || null,
      gstate: 0,
      screen: "GAMEPLAY",
      inMatch: true,
      inFight: true,
      phase: "IN_ROUND",
      matchMode: "COOP_2P",
      p1Human: true,
      p2Human: true,
      winnerStays: null,
      p1Hp,
      p2Hp,
      p1Wins: 0,
      p2Wins: 0,
      p1FighterId: null,
      p2FighterId: null,
      p1X: Number(ramCustom?.p1X || 0),
      p1Y: Number(ramCustom?.p1Y || 0),
      p2X: Number(ramCustom?.p2X || 0),
      p2Y: Number(ramCustom?.p2Y || 0),
      p1NormX: 0.35,
      p2NormX: 0.65,
      dx: 100,
      distance: "mid",
      p2FacesLeft: true,
      p1Airborne: false,
      p1Action: 0,
      p2Action: 0,
      p1ActionInfo: null,
      p2ActionInfo: null,
      ramCustom,
      roundReset: false,
      roundEnded: false,
      roundWinner: null
    };
    return this.lastSnapshot;
  }

  sample(nostalgist) {
    const heap = this._getHeap(nostalgist);
    if (!heap) {
      this.lastSnapshot = { supported: false };
      return this.lastSnapshot;
    }
    if (this.profile === "psx_mkt") {
      const snap = this._samplePsxMkt(heap);
      if (snap.supported && this.customMap) {
        const view = this._getReadyRamView(heap);
        if (view) snap.ramCustom = this._evalCustomMap(view);
      }
      return snap;
    }
    if (this.profile === "md_umkt") {
      const snap = this._sampleMdUmkt(heap, nostalgist);
      if (snap.supported && this.customMap) {
        const view = this._getReadyRamView(heap);
        if (view) snap.ramCustom = this._evalCustomMap(view);
      }
      return snap;
    }
    if (this.customMap) {
      return this._sampleCustomMap(heap, nostalgist);
    }
    this.lastSnapshot = { supported: false };
    return this.lastSnapshot;
  }
}
