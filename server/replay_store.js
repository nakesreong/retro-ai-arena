// Autonomous Self-VOD Replay Store & CPU-Only MP4 Transcoder (v30.0)
// Receives compact fight recordings from browser `ReplayRecorder`, transcodes WebM -> 480p@15fps MP4
// via CPU ffmpeg (if installed, graceful fallback otherwise), maintains a rolling 10-fight ring buffer
// inside `<LIVE_DIR>/replays/`, and archives chosen highlights to `./recordings/`.

const fs = require("fs");
const path = require("path");
const { execFileSync, spawn } = require("child_process");

let cachedFfmpegPath = undefined;

function findFfmpegPath() {
  if (cachedFfmpegPath !== undefined) return cachedFfmpegPath;

  const envBin = process.env.FFMPEG_PATH;
  if (envBin && fs.existsSync(envBin)) {
    cachedFfmpegPath = envBin;
    return cachedFfmpegPath;
  }

  try {
    const cmd = process.platform === "win32" ? "where" : "which";
    const out = execFileSync(cmd, ["ffmpeg"], { stdio: ["ignore", "pipe", "ignore"], encoding: "utf8" }).trim();
    const first = out.split(/\r?\n/)[0]?.trim();
    if (first && fs.existsSync(first)) {
      cachedFfmpegPath = first;
      return cachedFfmpegPath;
    }
  } catch {
    // Not on PATH — check common Windows WinGet locations below
  }

  if (process.platform === "win32" && process.env.LOCALAPPDATA) {
    const linkExe = path.join(process.env.LOCALAPPDATA, "Microsoft", "WinGet", "Links", "ffmpeg.exe");
    if (fs.existsSync(linkExe)) {
      cachedFfmpegPath = linkExe;
      return cachedFfmpegPath;
    }
    const pkgRoot = path.join(process.env.LOCALAPPDATA, "Microsoft", "WinGet", "Packages");
    if (fs.existsSync(pkgRoot)) {
      try {
        for (const entry of fs.readdirSync(pkgRoot)) {
          if (!/ffmpeg/i.test(entry)) continue;
          const pkgDir = path.join(pkgRoot, entry);
          for (const sub of fs.readdirSync(pkgDir)) {
            const candidate = path.join(pkgDir, sub, "bin", "ffmpeg.exe");
            if (fs.existsSync(candidate)) {
              cachedFfmpegPath = candidate;
              return cachedFfmpegPath;
            }
          }
        }
      } catch {
        // Ignore inaccessible package directories
      }
    }
  }

  cachedFfmpegPath = null;
  return null;
}

function sanitizeSlug(raw, fallback = "unknown") {
  const s = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 36);
  return s || fallback;
}

function runFfmpegTranscode(ffmpegBin, inputPath, outputPath) {
  return new Promise((resolve) => {
    const args = [
      "-y",
      "-i", inputPath,
      "-vf", "scale='min(480,iw)':-2",
      "-r", "15",
      "-c:v", "libx264",
      "-preset", "ultrafast",
      "-crf", "26",
      "-pix_fmt", "yuv420p",
      "-c:a", "aac",
      "-b:a", "96k",
      "-ac", "2",
      "-movflags", "+faststart",
      outputPath
    ];
    const child = spawn(ffmpegBin, args, { stdio: ["ignore", "ignore", "pipe"] });
    let errText = "";
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      resolve({ ok: false, error: "ffmpeg_timeout" });
    }, 25000);
    child.stderr.on("data", (d) => {
      if (errText.length < 600) errText += d.toString("utf8");
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ ok: false, error: err.message });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0 && fs.existsSync(outputPath) && fs.statSync(outputPath).size > 1024) {
        resolve({ ok: true });
      } else {
        resolve({ ok: false, error: errText.trim().slice(-240) || `exit_${code}` });
      }
    });
  });
}

class ReplayStore {
  constructor({ liveDir, liveRelDir = "live_state", recordingsDir, maxReplays = 10 } = {}) {
    this.liveDir = liveDir;
    this.liveRelDir = liveRelDir;
    this.replaysDir = path.join(liveDir, "replays");
    this.recordingsDir = recordingsDir || path.join(path.dirname(liveDir), "recordings");
    this.indexPath = path.join(this.replaysDir, "index.json");
    this.maxReplays = Math.max(3, Math.min(50, Number(maxReplays) || 10));
    this.ffmpegPath = findFfmpegPath();
    this.entries = this._loadIndex();
  }

  _loadIndex() {
    try {
      if (!fs.existsSync(this.indexPath)) return [];
      const raw = JSON.parse(fs.readFileSync(this.indexPath, "utf8"));
      if (!Array.isArray(raw)) return [];
      return raw.filter((e) => e && e.filename && fs.existsSync(path.join(this.replaysDir, e.filename)));
    } catch {
      return [];
    }
  }

  _saveIndex() {
    fs.mkdirSync(this.replaysDir, { recursive: true });
    const tmp = this.indexPath + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(this.entries, null, 2) + "\n", "utf8");
    fs.renameSync(tmp, this.indexPath);
  }

  _pruneRingBuffer() {
    while (this.entries.length > this.maxReplays) {
      const oldest = this.entries.shift();
      if (oldest?.filename) {
        const full = path.join(this.replaysDir, oldest.filename);
        try {
          if (fs.existsSync(full)) fs.unlinkSync(full);
        } catch {
          // Ignore file-in-use errors
        }
      }
    }
  }

  async saveUpload(buffer, meta = {}, contentType = "video/webm") {
    if (!Buffer.isBuffer(buffer) || buffer.length < 1024) {
      throw new Error("Replay payload too small or empty");
    }
    fs.mkdirSync(this.replaysDir, { recursive: true });

    const nowIso = new Date().toISOString();
    const stamp = nowIso.replace(/[:.]/g, "-").slice(0, 19);
    const p2 = sanitizeSlug(meta.p2Fighter, "p2");
    const p1 = sanitizeSlug(meta.p1Fighter, "p1");
    const outcome = sanitizeSlug(meta.outcome, "match");
    const baseName = `match_${stamp}_${p2}_vs_${p1}_${outcome}`;
    const isMp4Input = /mp4/i.test(String(contentType || meta.mimeType || ""));
    const rawExt = isMp4Input ? ".mp4" : ".webm";
    const rawPath = path.join(this.replaysDir, `${baseName}_raw${rawExt}`);
    fs.writeFileSync(rawPath, buffer);

    let finalPath = path.join(this.replaysDir, `${baseName}${rawExt}`);
    let format = isMp4Input ? "mp4" : "webm";
    let transcoded = false;

    if (!isMp4Input && this.ffmpegPath) {
      const mp4Path = path.join(this.replaysDir, `${baseName}.mp4`);
      const res = await runFfmpegTranscode(this.ffmpegPath, rawPath, mp4Path);
      if (res.ok) {
        finalPath = mp4Path;
        format = "mp4";
        transcoded = true;
        try { fs.unlinkSync(rawPath); } catch {}
      } else {
        fs.renameSync(rawPath, finalPath);
      }
    } else {
      fs.renameSync(rawPath, finalPath);
    }

    const filename = path.basename(finalPath);
    const latestFilename = `latest.${format}`;
    const latestPath = path.join(this.replaysDir, latestFilename);
    try {
      const latestTmp = latestPath + ".tmp";
      fs.copyFileSync(finalPath, latestTmp);
      fs.renameSync(latestTmp, latestPath);
    } catch {
      // Non-fatal if latest copy is temporarily locked by a viewer
    }

    const bytes = fs.statSync(finalPath).size;
    const entry = {
      id: baseName,
      filename,
      path: finalPath,
      relPath: `${this.liveRelDir}/replays/${filename}`,
      latestRelPath: `${this.liveRelDir}/replays/${latestFilename}`,
      createdAt: nowIso,
      durationSec: Number.isFinite(Number(meta.durationSec)) ? Number(meta.durationSec) : null,
      bytes,
      format,
      transcoded,
      p1Fighter: meta.p1Fighter || null,
      p2Fighter: meta.p2Fighter || null,
      outcome: meta.outcome || "unknown",
      p1Hp: meta.p1Hp ?? null,
      p2Hp: meta.p2Hp ?? null,
      sessionMode: meta.sessionMode || "fighting_2p",
      matchMode: meta.matchMode || null,
      romName: meta.romName || null
    };

    this.entries.push(entry);
    this._pruneRingBuffer();
    this._saveIndex();
    return entry;
  }

  list(limit = 10) {
    this.entries = this._loadIndex();
    const n = Math.max(1, Math.min(50, Number(limit) || 10));
    const slice = this.entries.slice(-n).reverse();
    return {
      ffmpegAvailable: Boolean(this.ffmpegPath),
      maxReplays: this.maxReplays,
      replaysDir: `${this.liveRelDir}/replays`,
      latest: slice[0] || null,
      replays: slice
    };
  }

  getLatest() {
    this.entries = this._loadIndex();
    return this.entries.length ? this.entries[this.entries.length - 1] : null;
  }

  keepHighlight({ id = null, label = "highlight" } = {}) {
    this.entries = this._loadIndex();
    let target = null;
    if (id) {
      target = this.entries.find((e) => e.id === id || e.filename === id) || null;
    } else {
      target = this.entries[this.entries.length - 1] || null;
    }
    if (!target) {
      throw new Error(id ? `Replay "${id}" not found` : "No replays available to archive");
    }
    const srcPath = path.join(this.replaysDir, target.filename);
    if (!fs.existsSync(srcPath)) {
      throw new Error(`Replay file missing on disk: ${target.filename}`);
    }
    fs.mkdirSync(this.recordingsDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const safeLabel = sanitizeSlug(label, `${target.p2Fighter || "p2"}_vs_${target.p1Fighter || "p1"}`);
    const ext = path.extname(target.filename) || ".mp4";
    const destName = `${stamp}_${safeLabel}${ext}`;
    const destPath = path.join(this.recordingsDir, destName);
    fs.copyFileSync(srcPath, destPath);
    return {
      ok: true,
      sourceId: target.id,
      savedPath: destPath,
      relPath: `recordings/${destName}`,
      bytes: fs.statSync(destPath).size,
      durationSec: target.durationSec,
      p1Fighter: target.p1Fighter,
      p2Fighter: target.p2Fighter,
      outcome: target.outcome
    };
  }
}

module.exports = { ReplayStore, findFfmpegPath };
