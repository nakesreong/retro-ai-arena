// Cross-platform setup script:
// 1. Copies browser bundle of `nostalgist` from node_modules to public/vendor/
// 2. Downloads official open-source RetroArch Emscripten WASM cores
//    (genesis_plus_gx for Sega Mega Drive/Genesis & pcsx_rearmed for PlayStation 1)
//    so the arena runs 100% offline with zero external CDN requests during play.

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const CORES_DIR = path.join(ROOT, "public", "cores");
const VENDOR_DIR = path.join(ROOT, "public", "vendor");

const CORE_CDN_BASE =
  "https://cdn.jsdelivr.net/gh/arianrhodsandlot/retroarch-emscripten-build@v1.22.2/retroarch";

const CORES = [
  { id: "genesis_plus_gx", label: "Sega Mega Drive / Genesis (Genesis Plus GX)" },
  { id: "pcsx_rearmed", label: "PlayStation 1 (PCSX ReARMed)" }
];

fs.mkdirSync(CORES_DIR, { recursive: true });
fs.mkdirSync(VENDOR_DIR, { recursive: true });

// Minimal pure-Node ZIP extractor (supports Store=0 and Deflate=8)
function extractZipFiles(zipBuffer, outDir) {
  // Locate End of Central Directory (EOCD) signature 0x06054b50
  let eocdOffset = -1;
  for (let i = zipBuffer.length - 22; i >= Math.max(0, zipBuffer.length - 65557); i--) {
    if (zipBuffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) throw new Error("Invalid ZIP archive (EOCD not found)");

  const totalEntries = zipBuffer.readUInt16LE(eocdOffset + 10);
  let cdOffset = zipBuffer.readUInt32LE(eocdOffset + 16);
  const written = [];

  for (let i = 0; i < totalEntries; i++) {
    if (zipBuffer.readUInt32LE(cdOffset) !== 0x02014b50) {
      throw new Error("Invalid ZIP Central Directory header");
    }
    const method = zipBuffer.readUInt16LE(cdOffset + 10);
    const compSize = zipBuffer.readUInt32LE(cdOffset + 20);
    const nameLen = zipBuffer.readUInt16LE(cdOffset + 28);
    const extraLen = zipBuffer.readUInt16LE(cdOffset + 30);
    const commentLen = zipBuffer.readUInt16LE(cdOffset + 32);
    const localHeaderOffset = zipBuffer.readUInt32LE(cdOffset + 42);
    const entryName = zipBuffer.subarray(cdOffset + 46, cdOffset + 46 + nameLen).toString("utf8");

    cdOffset += 46 + nameLen + extraLen + commentLen;

    if (entryName.endsWith("/")) continue;
    const baseName = path.basename(entryName);
    if (!baseName.endsWith(".js") && !baseName.endsWith(".wasm")) continue;

    if (zipBuffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error("Invalid ZIP Local File header");
    }
    const localNameLen = zipBuffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = zipBuffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const compData = zipBuffer.subarray(dataStart, dataStart + compSize);

    let rawData;
    if (method === 0) rawData = compData;
    else if (method === 8) rawData = zlib.inflateRawSync(compData);
    else throw new Error(`Unsupported ZIP compression method: ${method}`);

    const dest = path.join(outDir, baseName);
    fs.writeFileSync(dest, rawData);
    written.push({ name: baseName, bytes: rawData.length });
  }
  return written;
}

async function copyNostalgist() {
  const src = path.join(ROOT, "node_modules", "nostalgist", "dist", "nostalgist.js");
  const dst = path.join(VENDOR_DIR, "nostalgist.js");
  if (!fs.existsSync(src)) {
    throw new Error("nostalgist is not installed. Run `npm install` first.");
  }
  fs.copyFileSync(src, dst);
  const st = fs.statSync(dst);
  console.log(`[vendor] Copied nostalgist.js (${(st.size / 1024).toFixed(1)} KB)`);
}

async function fetchCore(core) {
  const jsPath = path.join(CORES_DIR, `${core.id}_libretro.js`);
  const wasmPath = path.join(CORES_DIR, `${core.id}_libretro.wasm`);
  if (fs.existsSync(jsPath) && fs.existsSync(wasmPath) && !process.argv.includes("--force")) {
    console.log(`[core] Already installed: ${core.label}`);
    return;
  }

  const url = `${CORE_CDN_BASE}/${core.id}_libretro.zip`;
  console.log(`[core] Downloading ${core.label} ...`);
  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`Failed to fetch ${url}: HTTP ${resp.status}`);
  }
  const buf = Buffer.from(await resp.arrayBuffer());
  const extracted = extractZipFiles(buf, CORES_DIR);
  for (const f of extracted) {
    console.log(`       -> ${f.name} (${(f.bytes / 1048576).toFixed(2)} MB)`);
  }
}

async function main() {
  await copyNostalgist();
  for (const core of CORES) {
    await fetchCore(core);
  }
  console.log("\n✅ All local offline emulator cores are ready! Run `npm start` to launch Retro AI Arena.");
}

main().catch((err) => {
  console.error("Setup failed:", err.message);
  process.exit(1);
});
