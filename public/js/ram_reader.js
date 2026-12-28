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
const PCSX_TAG = new Uint8Array([0x50, 0x43, 0x53, 0x58]); // "PCSX"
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

async function tryDecompressStream(bytes, format) {
  if (typeof DecompressionStream === "undefined" || !bytes || bytes.length < 4) return null;
  try {
    const ds = new DecompressionStream(format);
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    const buf = await new Response(stream).arrayBuffer();
    return buf.byteLength > 0 ? new Uint8Array(buf) : null;
  } catch {
    return null;
  }
}

function isZlibHeader(b0, b1) {
  return (b0 & 0x0f) === 8 && (b0 >> 4) <= 7 && (((b0 << 8) | b1) % 31 === 0);
}

async function decompressSaveState(rawBytes) {
  if (!rawBytes || rawBytes.length < 4) return rawBytes;
  if (typeof DecompressionStream === "undefined") return rawBytes;

  // 1. Direct gzip stream (0x1f 0x8b)
  if (rawBytes[0] === 0x1f && rawBytes[1] === 0x8b) {
    const out = await tryDecompressStream(rawBytes, "gzip");
    if (out) return out;
  }

  // 2. Direct zlib stream (0x78 0x01 / 0x5e / 0x9c / 0xda, etc.)
  if (isZlibHeader(rawBytes[0], rawBytes[1])) {
    const out = await tryDecompressStream(rawBytes, "deflate");
    if (out) return out;
  }

  // 3. Container-wrapped gzip or zlib payload (e.g., RetroArch RSTATE / core header + compressed body)
  const scanLimit = Math.min(128, rawBytes.length - 8);
  for (let off = 1; off < scanLimit; off++) {
    if (rawBytes[off] === 0x1f && rawBytes[off + 1] === 0x8b && rawBytes[off + 2] === 0x08) {
      const out = await tryDecompressStream(rawBytes.subarray(off), "gzip");
      if (out && out.length >= Math.max(0x10000, rawBytes.length)) return out;
    } else if (rawBytes[off] === 0x78 && isZlibHeader(rawBytes[off], rawBytes[off + 1])) {
      const out = await tryDecompressStream(rawBytes.subarray(off), "deflate");
      if (out && out.length >= Math.max(0x10000, rawBytes.length)) return out;
    }
  }

  return rawBytes;
}

function bytesHeadHex(bytes, count = 24) {
  if (!bytes || !bytes.length) return "";
  const n = Math.min(count, bytes.length);
  const parts = [];
  for (let i = 0; i < n; i++) parts.push(bytes[i].toString(16).padStart(2, "0"));
  return parts.join(" ");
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
    this._psxLocatePromise = null;
    this._locateGen = (this._locateGen || 0) + 1;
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
    this.prevInMatch = false;
    this._finishZeroBlinkSince = 0;
    this.prevP1Bar = 166;
    this.prevP2Bar = 166;
    this.prevP1Wins = 0;
    this.prevP2Wins = 0;
    this.lastRoundEndAt = -Infinity;
    this.lastMatchWinner = null; // "p1" | "p2" | null (tracks champion who stays on CHAR_SELECT!)
    this.lastWinnerFighter = null;
    this._p1LastActionCode = 0;
    this._p1ActionSinceMs = 0;
    this._p1LastProjectileMs = -Infinity;
    this.customMap = null;
    this._prevCustomFields = null;
    this._triggerLastFired = new Map();
    this._triggerPrevCond = new Map();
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
    this._prevCustomFields = null;
    this._triggerLastFired = new Map();
    this._triggerPrevCond = new Map();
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
      triggers: Array.isArray(mapDef.triggers) ? mapDef.triggers.slice(0, 32) : [],
      hud: mapDef.hud && typeof mapDef.hud === "object" ? mapDef.hud : null
    };
    return { ok: true, active: true, name: this.customMap.name };
  }

  clearCustomRamMap() {
    this.customMap = null;
    this._prevCustomFields = null;
    this._triggerLastFired = new Map();
    this._triggerPrevCond = new Map();
  }

  _evalRamTriggers(ramCustom, nowMs) {
    const triggers = this.customMap?.triggers;
    if (!ramCustom || !Array.isArray(triggers) || triggers.length === 0) return [];
    const fired = [];
    const prevMap = this._prevCustomFields;

    for (let i = 0; i < triggers.length; i++) {
      const tr = triggers[i];
      if (!tr || typeof tr !== "object" || !tr.field) continue;
      const field = String(tr.field);
      const id = String(tr.id || `${field}_${tr.on || "changed"}_${i}`).slice(0, 48);
      const cur = ramCustom[field];
      if (cur === undefined || cur === null) continue;
      const prev = prevMap ? prevMap[field] : undefined;
      const on = String(tr.on || "changed").toLowerCase();
      const cooldownMs = Math.max(250, Number(tr.cooldownMs) || 2500);
      const lastFired = this._triggerLastFired.get(id) || 0;
      const curNum = Number(cur);
      const prevNum = prev !== undefined && prev !== null ? Number(prev) : NaN;
      const valNum = Number(tr.value);
      const minDelta = Math.max(1, Number(tr.minDelta) || 1);

      let matched = false;
      let edgeOnly = false;
      if (on === "changed") {
        matched = prev !== undefined && cur !== prev;
      } else if (on === "inc") {
        matched = Number.isFinite(curNum) && Number.isFinite(prevNum) && curNum - prevNum >= minDelta;
      } else if (on === "dec") {
        matched = Number.isFinite(curNum) && Number.isFinite(prevNum) && prevNum - curNum >= minDelta;
      } else if (on === "lt" || on === "lte" || on === "gt" || on === "gte" || on === "eq" || on === "neq") {
        edgeOnly = true;
        if (on === "eq") matched = cur == tr.value;
        else if (on === "neq") matched = cur != tr.value;
        else if (Number.isFinite(curNum) && Number.isFinite(valNum)) {
          if (on === "lt") matched = curNum < valNum;
          else if (on === "lte") matched = curNum <= valNum;
          else if (on === "gt") matched = curNum > valNum;
          else if (on === "gte") matched = curNum >= valNum;
        }
      }

      const prevCond = Boolean(this._triggerPrevCond.get(id));
      this._triggerPrevCond.set(id, matched);

      const shouldFire = matched && (!edgeOnly || !prevCond) && nowMs - lastFired >= cooldownMs;
      if (shouldFire) {
        this._triggerLastFired.set(id, nowMs);
        fired.push({
          id,
          field,
          on,
          label: tr.label ? String(tr.label).slice(0, 96) : null,
          tier: tr.tier || "both",
          prev: prev !== undefined ? prev : null,
          cur,
          delta: Number.isFinite(curNum) && Number.isFinite(prevNum) ? Number((curNum - prevNum).toFixed(3)) : null
        });
      }
    }

    const nextPrev = {};
    for (const [k, v] of Object.entries(ramCustom)) {
      if (k !== "_map" && (typeof v === "number" || typeof v === "string" || typeof v === "boolean")) {
        nextPrev[k] = v;
      }
    }
    this._prevCustomFields = nextPrev;
    return fired;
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

  // Send a batch of RetroArch Emscripten `READ_CORE_MEMORY <hex_addr> <len>` commands and collect replies.
  // Returns Map<addrUint32, Uint8Array | null>. Zero saveState() overhead, works on any PS1 game & BIOS!
  async _readCoreMemoryBatch(nostalgist, requests, timeoutMs = 600) {
    const mod = nostalgist?.getEmscriptenModule?.();
    if (
      !mod ||
      typeof mod.EmscriptenSendCommand !== "function" ||
      typeof mod.EmscriptenReceiveCommandReply !== "function"
    ) {
      return { ok: false, error: "EmscriptenSendCommand unavailable", results: new Map(), rawReplies: [] };
    }

    // Drain any stale replies left in queue before our batch
    for (let i = 0; i < 64; i++) {
      if (mod.EmscriptenReceiveCommandReply() === undefined) break;
    }

    const expected = new Map();
    for (const q of requests) {
      const addr = q.addr >>> 0;
      expected.set(addr, q.len);
      mod.EmscriptenSendCommand(`READ_CORE_MEMORY ${addr.toString(16)} ${q.len}`);
    }

    const results = new Map();
    const rawReplies = [];
    const deadline = (typeof performance !== "undefined" ? performance.now() : Date.now()) + timeoutMs;

    const drain = () => {
      for (let i = 0; i < 128; i++) {
        const reply = mod.EmscriptenReceiveCommandReply();
        if (reply === undefined || reply === null) break;
        const text = String(reply).trim();
        if (rawReplies.length < 8) rawReplies.push(text.slice(0, 140));
        const m = text.match(/^READ_CORE_MEMORY\s+([0-9a-fA-F]+)\s+(.*)$/);
        if (!m) continue;
        const addr = Number.parseInt(m[1], 16) >>> 0;
        if (!expected.has(addr)) continue;
        const reqLen = expected.get(addr);
        const body = m[2].trim();
        if (!body || body.startsWith("-1")) {
          results.set(addr, null);
          continue;
        }
        const tokens = body.split(/\s+/);
        if (tokens.length < reqLen) {
          results.set(addr, null);
          continue;
        }
        const bytes = new Uint8Array(reqLen);
        let valid = true;
        for (let j = 0; j < reqLen; j++) {
          const b = Number.parseInt(tokens[j], 16);
          if (!Number.isFinite(b) || b < 0 || b > 255) {
            valid = false;
            break;
          }
          bytes[j] = b;
        }
        results.set(addr, valid ? bytes : null);
      }
    };

    while (results.size < expected.size) {
      drain();
      if (results.size >= expected.size) break;
      const now = typeof performance !== "undefined" ? performance.now() : Date.now();
      if (now >= deadline) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    drain();

    return { ok: true, results, rawReplies };
  }

  // Tier 1 Universal PS1 2MB RAM (psxM) locator via RetroArch `READ_CORE_MEMORY` + WASM heap cross-match.
  // Instant (~20-60ms), zero saveState() freeze/compression issues, works on HLE & real BIOS for EVERY PS1 game!
  async _locatePsxViaCoreMemory(nostalgist) {
    const heap = this._getHeap(nostalgist);
    if (!heap || heap.length < PSX_RAM_SIZE) return { ok: false, error: "Emulator heap not ready" };

    const PROBE_OFFSETS = [
      0x000800, 0x008000, 0x010200, 0x014000, 0x018000, 0x024000,
      0x040000, 0x060000, 0x080000, 0x0c0000, 0x100000, 0x140000, 0x180000
    ];
    const SLICE_LEN = 32;

    const tryMatchSlices = (slices) => {
      const liveHeap = this._getHeap(nostalgist);
      if (!liveHeap || liveHeap.length < PSX_RAM_SIZE) return null;

      let anchors = slices.filter((s) => s.bytes && hasNonZeroEntropy(s.bytes, 10));
      if (anchors.length < 2) {
        anchors = slices.filter((s) => s.bytes && hasNonZeroEntropy(s.bytes, 6));
      }
      if (!anchors.length) return null;

      const minRequired = anchors.length >= 4 ? Math.max(2, Math.floor(anchors.length * 0.5)) : anchors.length >= 2 ? 2 : 1;
      let best = null;

      for (let ai = 0; ai < Math.min(4, anchors.length); ai++) {
        const anchor = anchors[ai];
        let pos = 0;
        let scanHits = 0;
        while (pos >= 0 && pos < liveHeap.length && scanHits < 32) {
          const hit = findBytes(liveHeap, anchor.bytes, pos);
          if (hit === -1) break;
          scanHits++;
          const candBase = hit - anchor.offset;
          if (candBase >= 0 && candBase + PSX_RAM_SIZE <= liveHeap.length) {
            let matched = 0;
            for (const s of anchors) {
              let eq = true;
              const baseOff = candBase + s.offset;
              for (let j = 0; j < s.bytes.length; j++) {
                if (liveHeap[baseOff + j] !== s.bytes[j]) {
                  eq = false;
                  break;
                }
              }
              if (eq) matched++;
            }
            if (matched >= minRequired && (!best || matched > best.matched)) {
              best = { base: candBase, matched, total: anchors.length };
              if (matched === anchors.length && anchors.length >= 3) return best;
            }
          }
          pos = hit + 16;
        }
      }
      return best;
    };

    // Pass A: Probe flat system RAM offsets (0x000000..0x1FFFFF) plus one KSEG0 sentinel (0x80010200)
    const flatBatch = [
      ...PROBE_OFFSETS.map((off) => ({ addr: off, len: SLICE_LEN })),
      { addr: 0x80010200, len: SLICE_LEN }
    ];
    const respA = await this._readCoreMemoryBatch(nostalgist, flatBatch, 550);
    if (!respA.ok) return { ok: false, error: respA.error };

    const flatSlices = PROBE_OFFSETS
      .map((off) => ({ offset: off, bytes: respA.results.get(off) || null }))
      .filter((s) => s.bytes);
    const flatMatch = tryMatchSlices(flatSlices);
    if (flatMatch) {
      return {
        ok: true,
        base: flatMatch.base,
        size: PSX_RAM_SIZE,
        method: "psx_core_memory",
        matchedSlices: flatMatch.matched,
        totalSlices: flatMatch.total
      };
    }

    // Pass B: If core registered KSEG0 memory map (0x80000000..0x801FFFFF), probe with 0x80000000 base
    const ksegSentinel = respA.results.get(0x80010200);
    if (ksegSentinel) {
      const ksegBatch = PROBE_OFFSETS.map((off) => ({ addr: (0x80000000 + off) >>> 0, len: SLICE_LEN }));
      const respB = await this._readCoreMemoryBatch(nostalgist, ksegBatch, 550);
      if (respB.ok) {
        const ksegSlices = PROBE_OFFSETS
          .map((off) => ({ offset: off, bytes: respB.results.get((0x80000000 + off) >>> 0) || null }))
          .filter((s) => s.bytes);
        const ksegMatch = tryMatchSlices(ksegSlices);
        if (ksegMatch) {
          return {
            ok: true,
            base: ksegMatch.base,
            size: PSX_RAM_SIZE,
            method: "psx_core_memory_kseg0",
            matchedSlices: ksegMatch.matched,
            totalSlices: ksegMatch.total
          };
        }
      }
    }

    return {
      ok: false,
      error: `READ_CORE_MEMORY returned ${flatSlices.length} flat / ${ksegSentinel ? "valid" : "no"} kseg0 slices, no heap match`,
      rawReplies: respA.rawReplies
    };
  }

  // Tier 2 Universal PlayStation 1 2MB RAM (psxM) locator via 1-shot pcsx_rearmed saveState() snapshot.
  // Supports raw, gzip, zlib, container-wrapped states, STv4 header offsets, AND header-agnostic dynamic delta discovery!
  async _locatePsxViaSaveState(nostalgist) {
    const heap = this._getHeap(nostalgist);
    if (!heap || heap.length < PSX_RAM_SIZE) return { ok: false, error: "Emulator heap not ready" };

    const res = await nostalgist?.saveState?.();
    const blob = res?.state || res;
    if (!blob || typeof blob.arrayBuffer !== "function") {
      return { ok: false, error: "saveState() unavailable" };
    }
    const raw = new Uint8Array(await blob.arrayBuffer());
    const st = await decompressSaveState(raw);
    const liveHeap = this._getHeap(nostalgist) || heap;

    let hdrPos = findBytes(st, PCSX_HDR, 0);
    if (hdrPos < 0) {
      const tagPos = findBytes(st, PCSX_TAG, 0);
      if (tagPos >= 5 && tagPos < 256) hdrPos = tagPos - 5;
    }

    // Guard against matching a stale freed serialize buffer inside WASM HEAPU8 (which still has "STv4 PCSX" right before psxM)
    const looksLikeStaleSerializeCopy = (candBase) => {
      if (candBase < 40) return false;
      const winStart = Math.max(0, candBase - 0xa000);
      const hit = findBytes(liveHeap.subarray(winStart, candBase), PCSX_HDR, 0);
      return hit >= 0;
    };

    const verifyCandFromSlice = (stOff, heapBase) => {
      if (stOff < 0 || stOff + PSX_RAM_SIZE > st.length) return false;
      if (heapBase < 0 || heapBase + PSX_RAM_SIZE > liveHeap.length) return false;
      let checked = 0;
      let matched = 0;
      for (const probe of [0x10200, 0x14000, 0x20000, 0x40000, 0x60000, 0x90000, 0xc0000, 0x100000, 0x150000, 0x1b0000]) {
        const sl = st.subarray(stOff + probe, stOff + probe + 32);
        if (!hasNonZeroEntropy(sl, 8)) continue;
        checked++;
        let eq = true;
        for (let j = 0; j < 32; j++) {
          if (liveHeap[heapBase + probe + j] !== sl[j]) {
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
      let fallbackBase = -1;
      let pos = 0;
      while (pos >= 0 && pos < liveHeap.length) {
        const hit = findBytes(liveHeap, first.bytes, pos);
        if (hit === -1) break;
        const candBase = hit - first.off;
        if (candBase >= 0 && candBase + PSX_RAM_SIZE <= liveHeap.length) {
          let ok = true;
          if (second) {
            for (let j = 0; j < second.bytes.length; j++) {
              if (liveHeap[candBase + second.off + j] !== second.bytes[j]) {
                ok = false;
                break;
              }
            }
          }
          if (ok && verifyCandFromSlice(psxMOff, candBase)) {
            if (!looksLikeStaleSerializeCopy(candBase)) return candBase;
            if (fallbackBase < 0) fallbackBase = candBase;
          }
        }
        pos = hit + 16;
      }
      return fallbackBase;
    };

    // Pass 1: Standard pcsx_rearmed STv4 offsets (with 128x96x3 thumbnail or without) when header is present
    if (hdrPos >= 0 && hdrPos + PSX_RAM_SIZE <= st.length) {
      const knownOffsets = [
        hdrPos + 32 + 4 + 4 + PCSX_THUMB_BYTES,
        hdrPos + 32 + 4 + 4
      ];
      for (const stOff of knownOffsets) {
        const found = tryKnownStOffset(stOff);
        if (found >= 0) {
          return { ok: true, base: found, size: PSX_RAM_SIZE, method: "psx_savestate" };
        }
      }
    }

    // Pass 2: Header-agnostic dynamic delta discovery (works for HLE BIOS, alternate padding, or unknown headers!)
    const minSt = hdrPos >= 0 ? hdrPos + 40 : 0;
    const maxSt = Math.min(st.length - 64, minSt + 0x2c0000);
    const deltaVotes = new Map();
    for (let stPos = minSt + 0x2000; stPos < maxSt; stPos += 0x1000) {
      const sl = st.subarray(stPos, stPos + 32);
      if (!hasNonZeroEntropy(sl, 14)) continue;
      let pos = 0;
      let hits = 0;
      while (pos >= 0 && pos < liveHeap.length && hits < 4) {
        const hit = findBytes(liveHeap, sl, pos);
        if (hit === -1) break;
        const delta = hit - stPos;
        const rec = deltaVotes.get(delta) || { count: 0, firstSt: stPos, lastSt: stPos };
        rec.count++;
        rec.lastSt = stPos;
        deltaVotes.set(delta, rec);
        hits++;
        pos = hit + 32;
      }
      if (deltaVotes.size > 0) {
        let top = 0;
        for (const r of deltaVotes.values()) if (r.count > top) top = r.count;
        if (top >= 10) break;
      }
    }

    const sortedDeltas = [...deltaVotes.entries()]
      .filter(([, rec]) => rec.count >= 2)
      .sort((a, b) => b[1].count - a[1].count)
      .slice(0, 4);

    let fallbackDynBase = -1;
    for (const [bestDelta, bestRec] of sortedDeltas) {
      const candidateStStarts = [];

      // Candidate A: Walk forward from lastSt to exact end of contiguous match (psxM -> psxR boundary or EOF)
      let fwd = bestRec.lastSt;
      const maxFwd = Math.min(st.length, bestRec.firstSt + PSX_RAM_SIZE + 0x20000);
      let firstMismatch = st.length;
      while (fwd + 16 <= maxFwd) {
        const hPos = fwd + bestDelta;
        if (hPos < 0 || hPos + 16 > liveHeap.length) {
          firstMismatch = fwd;
          break;
        }
        let eq = 0;
        for (let j = 0; j < 16; j++) {
          if (st[fwd + j] === liveHeap[hPos + j]) eq++;
        }
        if (eq < 12) {
          let exact = fwd;
          while (exact > bestRec.lastSt && exact < fwd + 16 && st[exact] === liveHeap[exact + bestDelta]) exact++;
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
        if (hPos < 0 || hPos + 16 > liveHeap.length) {
          bwdBound = bwd + 16;
          break;
        }
        let eq = 0;
        for (let j = 0; j < 16; j++) {
          if (st[bwd + j] === liveHeap[hPos + j]) eq++;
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
        if (stStart >= minSt && candBase >= 0 && candBase + PSX_RAM_SIZE <= liveHeap.length) {
          if (verifyCandFromSlice(stStart, candBase)) {
            if (!looksLikeStaleSerializeCopy(candBase)) {
              return { ok: true, base: candBase, size: PSX_RAM_SIZE, method: "psx_savestate_dyn" };
            }
            if (fallbackDynBase < 0) fallbackDynBase = candBase;
          }
        }
      }
    }

    if (fallbackDynBase >= 0) {
      return { ok: true, base: fallbackDynBase, size: PSX_RAM_SIZE, method: "psx_savestate_dyn" };
    }

    return {
      ok: false,
      error: `Could not locate PS1 2MB RAM in saveState (rawLen=${raw.length}, stLen=${st.length}, hdrPos=${hdrPos}, rawHead=${bytesHeadHex(raw, 16)}, stHead=${bytesHeadHex(st, 16)})`
    };
  }

  // Unified, serialized PS1 2MB RAM locator:
  //   Tier 0: Instant MKT Rev 1 fingerprint (psx_mkt only, 0ms)
  //   Tier 1: RetroArch Emscripten READ_CORE_MEMORY + WASM heap cross-match (~25ms, zero saveState!)
  //   Tier 2: Multi-format decompressed (gzip/zlib/raw) saveState() + STv4 / headerless delta fallback
  async _locatePsxRam(nostalgist) {
    const heap = this._getHeap(nostalgist);
    if (!heap || heap.length < PSX_RAM_SIZE) return { ok: false, error: "Emulator heap not ready" };
    if (this.ramBase >= 0 && this.ramBase + PSX_RAM_SIZE <= heap.length) {
      return { ok: true, base: this.ramBase, size: PSX_RAM_SIZE, method: this.psxLocateMethod || "psx_core_memory" };
    }
    if (this.profile === "psx_mkt" && this._locatePsxMkt(heap)) {
      return { ok: true, base: this.ramBase, size: PSX_RAM_SIZE, method: "psx_mkt_fp" };
    }

    if (this._psxLocatePromise) return this._psxLocatePromise;

    const gen = this._locateGen;
    const run = (async () => {
      const t1 = await this._locatePsxViaCoreMemory(nostalgist);
      if (gen !== this._locateGen) return { ok: false, error: "ROM changed during RAM locate" };
      if (t1.ok) {
        this.ramBase = t1.base;
        this.psxLocateMethod = t1.method;
        return t1;
      }

      const t2 = await this._locatePsxViaSaveState(nostalgist);
      if (gen !== this._locateGen) return { ok: false, error: "ROM changed during RAM locate" };
      if (t2.ok) {
        this.ramBase = t2.base;
        this.psxLocateMethod = t2.method;
        return t2;
      }

      return {
        ok: false,
        error: `PS1 RAM locate failed — coreMem: ${t1.error}; saveState: ${t2.error}`,
        coreMemReplies: t1.rawReplies || []
      };
    })();

    this._psxLocatePromise = run;
    try {
      return await run;
    } finally {
      if (this._psxLocatePromise === run) this._psxLocatePromise = null;
    }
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
    const st = await decompressSaveState(raw);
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

      this._locatePsxRam(nostalgist)
        .catch(() => {})
        .finally(() => {
          this.psxLocateInFlight = false;
        });
    }
  }

  async locateGenericRam(nostalgist) {
    if (this.system === "psx") return this._locatePsxRam(nostalgist);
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

    const VALID_SCAN_TYPES = new Set(["u8", "s8", "u16", "s16", "u16be", "s16be", "u32", "s32", "u32be", "s32be"]);
    const rawReqType = req.dataType !== undefined ? req.dataType : (req.type !== "ram_scan" ? req.type : null);
    const explicitType = rawReqType && VALID_SCAN_TYPES.has(String(rawReqType).toLowerCase())
      ? String(rawReqType).toLowerCase()
      : null;

    if (action === "read") {
      const list = Array.isArray(req.fields)
        ? req.fields
        : req.offset !== undefined
        ? [{ name: req.name || "val", offset: req.offset, type: explicitType || "u16", ptr: req.ptr, mask: req.mask, scale: req.scale }]
        : [];
      const values = {};
      for (const f of list.slice(0, 64)) {
        const key = String(f.name || f.offset || "val");
        values[key] = this._readFieldDef(view, f, 0);
      }
      return { ok: true, system: view.system, values };
    }

    const type = explicitType || this._scanType || "u16";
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
      const scanType = explicitType || this._scanType || "u16";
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
    // Verified in TRILOGY.EXE @ 0x80058bd8 / 0x80058dec / 0x8005905c: `0x80032560` is `f_mercy` (1 once Mercy performed in Round 3!)
    const mercyDone = s16(0x032560) !== 0;

    const p1Obj = u32(0x032134);
    const p2Obj = u32(0x0322ac);
    const p1Proc = u32(0x03213c);
    const p2Proc = u32(0x0322b4);

    let p1X = 0;
    let p1Y = 0;
    let p2X = 0;
    let p2Y = 0;
    let p1Vx = 0;
    let p1Vy = 0;
    let p2Vx = 0;
    let p2Vy = 0;
    let p1Oflags = 0;
    let p2Oflags = 0;
    let p1ObjChar = -1;
    let p2ObjChar = -1;
    let hasObjs = false;

    const p1ObjValid = isValidPsxPtr(p1Obj);
    const p2ObjValid = isValidPsxPtr(p2Obj);
    if (p1ObjValid) {
      p1Vx = rawS16(p1Obj + 0x0a);
      p1Vy = rawS16(p1Obj + 0x0e);
      p1X = rawS16(p1Obj + 0x12);
      p1Y = rawS16(p1Obj + 0x16);
      p1Oflags = rawU16(p1Obj + 0x1e);
      p1ObjChar = rawS16(p1Obj + 0x3e);
    }
    if (p2ObjValid) {
      p2Vx = rawS16(p2Obj + 0x0a);
      p2Vy = rawS16(p2Obj + 0x0e);
      p2X = rawS16(p2Obj + 0x12);
      p2Y = rawS16(p2Obj + 0x16);
      p2Oflags = rawU16(p2Obj + 0x1e);
      p2ObjChar = rawS16(p2Obj + 0x3e);
    }
    if (p1ObjValid && p2ObjValid) {
      hasObjs = true;
    }

    let p1Action = 0;
    let p2Action = 0;
    let p1GroundRaw = 0;
    let p2GroundRaw = 0;
    let p1ProcFlags = 0;
    let p2ProcFlags = 0;
    if (isValidPsxPtr(p1Proc)) {
      p1Action = rawU16(p1Proc + 0x3e);
      p1GroundRaw = rawS16(p1Proc + 0x40);
      p1ProcFlags = rawU16(p1Proc + 0x42);
    }
    if (isValidPsxPtr(p2Proc)) {
      p2Action = rawU16(p2Proc + 0x3e);
      p2GroundRaw = rawS16(p2Proc + 0x40);
      p2ProcFlags = rawU16(p2Proc + 0x42);
    }

    const isFinishHimWindow = gstate === 0x08 || winnerStatus === 3 || p1BarRaw === 0 || p2BarRaw === 0;
    const p1ActInfo = classifyMktAction(p1Action, isFinishHimWindow);
    const p2ActInfo = classifyMktAction(p2Action, isFinishHimWindow);

    const p1Human = p1State === 1;
    const p2Human = p2State === 1;

    // Character Select live hover preview (verified directly from PS1 FLUFF.BIN @ 0x801077b0 / 0x801085b4):
    //   - `p1_obj` (0x80032134) & `p2_obj` (0x800322ac) point directly to each player's live pedestal object.
    //   - On EVERY cursor step, FLUFF.BIN writes the hovered character ID into `obj->ochar` (+0x3e)!
    //   - Inactive slots have `p_state === 0` and `obj->oflags & 0x20` (M_INVIS) set by 0x801085b4.
    //   - Replaces legacy hardcoded pool slots (0x0282e2/0x02832e) and brittle X/Y bounds that broke live hover sync!
    let p1SelectChar = p1CharRaw;
    let p2SelectChar = p2CharRaw;
    let selectDebug = null;
    if (screen === "CHAR_SELECT") {
      const p1Flags = p1ObjValid ? rawU16(p1Obj + 0x2c) : 0x20;
      const p2Flags = p2ObjValid ? rawU16(p2Obj + 0x2c) : 0x20;
      const p1Invis = (p1Flags & 0x20) !== 0;
      const p2Invis = (p2Flags & 0x20) !== 0;
      const p1HasValidChar = p1ObjValid && p1ObjChar >= 0 && p1ObjChar <= 0x24;
      const p2HasValidChar = p2ObjValid && p2ObjChar >= 0 && p2ObjChar <= 0x24;
      const isPedestalA = p1Human && p1HasValidChar && !p1Invis && p1Y !== 0;
      const isPedestalB = p2Human && p2HasValidChar && !p2Invis && p2Y !== 0;

      if (p1Human && p1HasValidChar && !p1Invis) {
        p1SelectChar = p1ObjChar;
      }
      if (p2Human && p2HasValidChar && !p2Invis) {
        p2SelectChar = p2ObjChar;
      }

      selectDebug = {
        p1Obj: p1ObjValid ? `0x${p1Obj.toString(16)}` : null,
        p2Obj: p2ObjValid ? `0x${p2Obj.toString(16)}` : null,
        p1ObjChar,
        p2ObjChar,
        p1Flags,
        p2Flags,
        p1X,
        p1Y,
        p2X,
        p2Y,
        isPedestalA,
        isPedestalB,
        p1CharRaw,
        p2CharRaw
      };
    }

    // Keep inMatch continuous across FIGHTING (0x02), ROUND_VICTORY (0x05), ROUND_PREP (0x06),
    // ROUND_INTRO (0x07), and ROUND_OVER (0x08) even if fighter object pointers briefly re-init for 1-2 frames
    // during the 50ms ROUND_PREP transition (prevents false match_ended & currentSet wipe mid-set!).
    const rawInFight = gstate === 0x02 && hasObjs;
    const rawInMatch =
      rawInFight ||
      gstate === 0x05 ||
      gstate === 0x06 ||
      gstate === 0x07 ||
      gstate === 0x08;
    const sampleNowMs = performance.now();
    // PS1 MKT Finish-Him CD-Load Blink Guard (seen 24x in match_log.jsonl, e.g. 755ms gstate=0x00 at 03:19:40):
    // Debounce transient gstate=0x00 (TITLE_OR_MENU) blinks right after KO (either HP bar at 0) for up to 1500ms
    // so FinisherEngine, releaseAll(), and match_ended NEVER abort mid-Fatality!
    const isKoState = p1BarRaw === 0 || p2BarRaw === 0 || this.prevP1Bar === 0 || this.prevP2Bar === 0;
    let finishBlinkDebounced = false;
    if (gstate === 0x00 && this.prevInMatch && isKoState) {
      if (!this._finishZeroBlinkSince) this._finishZeroBlinkSince = sampleNowMs;
      if (sampleNowMs - this._finishZeroBlinkSince < 1500) {
        finishBlinkDebounced = true;
      }
    } else {
      this._finishZeroBlinkSince = 0;
    }
    const effectiveScreen = finishBlinkDebounced ? "ROUND_OVER" : screen;
    const inFight = rawInFight;
    const inMatch = rawInMatch || finishBlinkDebounced;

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
      effectiveScreen === "POST_MATCH_MENU" ||
      effectiveScreen === "TITLE_OR_MENU" ||
      effectiveScreen === "MODE_SELECT" ||
      effectiveScreen === "STORY_DEMO" ||
      effectiveScreen === "GAME_OVER" ||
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
    // Verified directly in PS1 TRILOGY.EXE @ 0x800506bc (am_i_facing_him) & 0x80050714 (is_he_facing_me):
    // obj->oflags (+0x1e) bit 0x10 (M_FLIPH): 1 = sprite facing LEFT, 0 = sprite facing RIGHT!
    const p1FacesLeft = hasObjs && inFight ? (p1Oflags & 0x10) !== 0 : false;
    const p2FacesLeftActual = hasObjs && inFight ? (p2Oflags & 0x10) !== 0 : p2FacesLeft;
    const p1FacingMe = hasObjs && inFight
      ? (p1X === p2X ? true : (p1X < p2X ? !p1FacesLeft : p1FacesLeft))
      : true;
    const p1BackTurned = !p1FacingMe;
    const p2FacingP1 = hasObjs && inFight
      ? (p1X === p2X ? true : (p2X < p1X ? !p2FacesLeftActual : p2FacesLeftActual))
      : true;

    // Native per-fighter floor height `proc->p_ganiy` (+0x40, TRILOGY.EXE @ 0x80050524) prevents false airborne on bosses (Goro/Motaro)!
    const p1Ground = p1GroundRaw >= 80 && p1GroundRaw <= 260 ? p1GroundRaw : this.groundY;
    const p2Ground = p2GroundRaw >= 80 && p2GroundRaw <= 260 ? p2GroundRaw : this.groundY;
    const p1YRel = hasObjs && inFight ? Math.max(0, Math.round(p1Ground - p1Y)) : 0;
    const p2YRel = hasObjs && inFight ? Math.max(0, Math.round(p2Ground - p2Y)) : 0;
    const p1Airborne = hasObjs && inFight ? (p1YRel > 18 || (p1Vy !== 0 && p1YRel > 4)) : false;
    const p2Airborne = hasObjs && inFight ? (p2YRel > 18 || (p2Vy !== 0 && p2YRel > 4)) : false;
    // proc->p_flags (+0x42) bit 0x04 = PM_SITDUCK (helpless / open to free punish, TRILOGY.EXE @ 0x80050788)
    const p1SitDuck = hasObjs && inFight ? (p1ProcFlags & 0x04) !== 0 : false;
    const p2SitDuck = hasObjs && inFight ? (p2ProcFlags & 0x04) !== 0 : false;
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
    if (!inFight) {
      this._p1LastActionCode = 0;
      this._p1ActionSinceMs = now;
      this._p1LastProjectileMs = -Infinity;
    } else {
      if (p1Action !== this._p1LastActionCode) {
        this._p1LastActionCode = p1Action;
        this._p1ActionSinceMs = now;
      }
      if (p1ActInfo.isProjectile) {
        this._p1LastProjectileMs = now;
      }
    }
    const p1ActionMs = inFight && p1Action > 0 ? Math.max(0, Math.round(now - this._p1ActionSinceMs)) : 0;
    const projAge = now - this._p1LastProjectileMs;
    const p1RecentProjectileMs = inFight && projAge >= 0 && projAge <= 1600 ? Math.round(projAge) : null;
    const roundReset =
      inFight &&
      ((!this.prevInFight && p1BarRaw >= 155 && p2BarRaw >= 155) ||
        (p1BarRaw >= 160 && p2BarRaw >= 160 && (this.prevP1Bar < 110 || this.prevP2Bar < 110)));

    let roundEnded = false;
    let roundWinner = null;
    // v38.6 Phantom 100:100 Round-End Guard:
    // Never fire a synthetic round_end within 3s of ROM configure/reload OR when both bars remain at full HP (>=155)
    // while wins jump from quick-load/ROM-reinit!
    const ramWarmedUp = !this.configuredAt || now - this.configuredAt > 3000;
    const hadRealDamage = p1BarRaw < 155 || p2BarRaw < 155 || this.prevP1Bar < 155 || this.prevP2Bar < 155;
    if (inMatch && ramWarmedUp && now - this.lastRoundEndAt > 2600) {
      if (hadRealDamage && p1Wins > this.prevP1Wins && p1Wins <= 2) {
        roundEnded = true;
        roundWinner = "p1";
        this.lastRoundEndAt = now;
      } else if (hadRealDamage && p2Wins > this.prevP2Wins && p2Wins <= 2) {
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
    this.prevInMatch = inMatch;
    this.prevP1Bar = p1BarRaw;
    this.prevP2Bar = p2BarRaw;
    this.prevP1Wins = p1Wins;
    this.prevP2Wins = p2Wins;

    this.lastSnapshot = {
      supported: true,
      profile: this.profile,
      gstate,
      screen: effectiveScreen,
      rawScreen: screen,
      finishBlinkDebounced,
      inMatch,
      inFight,
      phase: inMatch ? "IN_ROUND" : "OUT_OF_MATCH",
      matchMode,
      p1Human,
      p2Human,
      winnerStays: effectiveScreen === "CHAR_SELECT" || effectiveScreen === "CONTINUE" || effectiveScreen === "POST_MATCH_MENU"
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
      mercyDone,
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
      p1FacesLeft,
      p2FacesLeftActual,
      p1FacingMe,
      p1BackTurned,
      p2FacingP1,
      p1Vx,
      p1Vy,
      p2Vx,
      p2Vy,
      p1YRel,
      p2YRel,
      p1Airborne,
      p2Airborne,
      p1SitDuck,
      p2SitDuck,
      p1Crouching: Boolean(p1ActInfo.isCrouching),
      p1ActionMs,
      p1RecentProjectileMs,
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
    const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now();
    const ramTriggers = this._evalRamTriggers(ramCustom, nowMs);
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
      ramTriggers,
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
