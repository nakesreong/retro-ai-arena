const fs = require("fs");
const path = require("path");
const os = require("os");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
  ".bin": "application/octet-stream",
  ".md": "application/octet-stream",
  ".gen": "application/octet-stream",
  ".smd": "application/octet-stream",
  ".chd": "application/octet-stream",
  ".pbp": "application/octet-stream",
  ".iso": "application/octet-stream",
  ".img": "application/octet-stream",
  ".cue": "text/plain; charset=utf-8",
  ".zip": "application/zip"
};

const MD_EXTS = new Set([".md", ".gen", ".smd", ".zip"]);
const PSX_EXTS = new Set([".chd", ".pbp", ".iso", ".cue", ".img"]);
const ALL_ROM_EXTS = new Set([...MD_EXTS, ...PSX_EXTS, ".bin"]);

const KNOWN_PSX_BIOS = new Set([
  "scph5501.bin",
  "scph5500.bin",
  "scph5502.bin",
  "scph1001.bin",
  "scph7001.bin",
  "psxonpsp660.bin"
]);

function loadEnvFile(rootDir) {
  const envPath = path.join(rootDir, ".env");
  if (!fs.existsSync(envPath)) return;
  try {
    const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith("#")) continue;
      const eq = line.indexOf("=");
      if (eq === -1) continue;
      const k = line.slice(0, eq).trim();
      const v = line.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
      if (k && !(k in process.env)) process.env[k] = v;
    }
  } catch (err) {
    console.warn("[env] Failed to parse .env:", err.message);
  }
}

function getLanIps() {
  const nets = os.networkInterfaces();
  const all = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === "IPv4" && !net.internal) {
        all.push({ iface: name, ip: net.address });
      }
    }
  }
  const real = all.filter(
    ({ iface, ip }) =>
      !/vethernet|wsl|hyper-v|virtual|vmware|vbox|docker|tailscale|zerotier/i.test(iface) &&
      (ip.startsWith("192.168.") || ip.startsWith("10."))
  );
  return real.length > 0 ? real : all;
}

function getInstalledCores(coresDir) {
  const has = (id) =>
    fs.existsSync(path.join(coresDir, `${id}_libretro.js`)) &&
    fs.existsSync(path.join(coresDir, `${id}_libretro.wasm`));
  return {
    md: has("genesis_plus_gx"),
    psx: has("pcsx_rearmed")
  };
}

function parseCueTracks(cueFullPath) {
  try {
    const dir = path.dirname(cueFullPath);
    const text = fs.readFileSync(cueFullPath, "utf8");
    const tracks = [];
    const regex = /FILE\s+"([^"]+)"|FILE\s+(\S+)/gi;
    let m;
    while ((m = regex.exec(text)) !== null) {
      const ref = path.basename(m[1] || m[2] || "");
      if (ref && fs.existsSync(path.join(dir, ref)) && !tracks.includes(ref)) {
        tracks.push(ref);
      }
    }
    return tracks;
  } catch {
    return [];
  }
}

function encodeRomUrl(relSubdir, fileName) {
  return relSubdir
    ? `/roms/${encodeURIComponent(relSubdir)}/${encodeURIComponent(fileName)}`
    : `/roms/${encodeURIComponent(fileName)}`;
}

function scanRomFolder(dirPath, relSubdir = "") {
  const items = [];
  let names = [];
  try {
    names = fs.readdirSync(dirPath);
  } catch {
    return items;
  }
  const cueReferencedBins = new Set();
  const cueTracksMap = new Map();

  for (const name of names) {
    if (path.extname(name).toLowerCase() === ".cue") {
      const tracks = parseCueTracks(path.join(dirPath, name));
      cueTracksMap.set(name, tracks);
      for (const t of tracks) cueReferencedBins.add(t.toLowerCase());
    }
  }

  for (const name of names) {
    const full = path.join(dirPath, name);
    let st;
    try {
      st = fs.statSync(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      if (!relSubdir) {
        items.push(...scanRomFolder(full, name));
      }
      continue;
    }
    if (!st.isFile()) continue;

    const ext = path.extname(name).toLowerCase();
    if (!ALL_ROM_EXTS.has(ext)) continue;
    if (ext === ".bin" && cueReferencedBins.has(name.toLowerCase())) continue;

    let system = "md";
    if (PSX_EXTS.has(ext)) {
      system = "psx";
    } else if (ext === ".bin" && st.size > 32 * 1024 * 1024) {
      system = "psx";
    }

    const files =
      ext === ".cue"
        ? [name, ...(cueTracksMap.get(name) || [])].map((f) => ({
            name: f,
            url: encodeRomUrl(relSubdir, f)
          }))
        : [{ name, url: encodeRomUrl(relSubdir, name) }];

    const totalSize = files.reduce((acc, f) => {
      try {
        return acc + fs.statSync(path.join(dirPath, f.name)).size;
      } catch {
        return acc;
      }
    }, 0);

    items.push({
      name,
      folder: relSubdir || null,
      system,
      size: totalSize || st.size,
      url: encodeRomUrl(relSubdir, name),
      files
    });
  }
  return items;
}

function listLocalRoms(romsDir) {
  try {
    return scanRomFolder(romsDir, "").sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

function listBiosFiles(biosDir) {
  try {
    return fs
      .readdirSync(biosDir)
      .filter((name) => {
        const low = name.toLowerCase();
        return KNOWN_PSX_BIOS.has(low) || low.endsWith(".bin");
      })
      .map((name) => ({
        name,
        url: `/bios/${encodeURIComponent(name)}`
      }));
  } catch {
    return [];
  }
}

module.exports = {
  MIME_TYPES,
  ALL_ROM_EXTS,
  loadEnvFile,
  getLanIps,
  getInstalledCores,
  listLocalRoms,
  listBiosFiles
};
