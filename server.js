const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { WebSocketServer } = require("ws");

const PORT = Number(process.env.PORT || 8765);
const HOST = process.env.HOST || "0.0.0.0";

const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, "public");
const ROMS_DIR = path.join(ROOT_DIR, "roms");
const BIOS_DIR = path.join(ROOT_DIR, "bios");
const LIVE_DIR = path.join(ROOT_DIR, "live_state");
const HISTORY_DIR = path.join(LIVE_DIR, "match_history");
const MATCH_LOG_PATH = path.join(LIVE_DIR, "match_log.jsonl");
const TELEMETRY_PATH = path.join(LIVE_DIR, "telemetry.json");
const CORES_DIR = path.join(PUBLIC_DIR, "cores");

fs.mkdirSync(ROMS_DIR, { recursive: true });
fs.mkdirSync(BIOS_DIR, { recursive: true });
fs.mkdirSync(LIVE_DIR, { recursive: true });
fs.mkdirSync(HISTORY_DIR, { recursive: true });

function appendMatchLog(entry) {
  try {
    const line = JSON.stringify({ ts: new Date().toISOString(), ...entry }) + "\n";
    fs.appendFileSync(MATCH_LOG_PATH, line, "utf8");
  } catch {
    // Non-fatal
  }
}

function readRecentMatchLog(limit = 60) {
  try {
    if (!fs.existsSync(MATCH_LOG_PATH)) return [];
    const lines = fs.readFileSync(MATCH_LOG_PATH, "utf8").trim().split(/\r?\n/).filter(Boolean);
    return lines.slice(-limit).map((l) => {
      try { return JSON.parse(l); } catch { return { raw: l }; }
    });
  } catch {
    return [];
  }
}

// Minimal .env loader (no external dependency)
function loadEnvFile() {
  const envPath = path.join(ROOT_DIR, ".env");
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
loadEnvFile();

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

function getInstalledCores() {
  const has = (id) =>
    fs.existsSync(path.join(CORES_DIR, `${id}_libretro.js`)) &&
    fs.existsSync(path.join(CORES_DIR, `${id}_libretro.wasm`));
  return {
    md: has("genesis_plus_gx"),
    psx: has("pcsx_rearmed")
  };
}

// Parse referenced .bin tracks from a .cue sheet inside ROMS_DIR
function parseCueTracks(cueFullPath) {
  try {
    const text = fs.readFileSync(cueFullPath, "utf8");
    const tracks = [];
    const regex = /FILE\s+"([^"]+)"|FILE\s+(\S+)/gi;
    let m;
    while ((m = regex.exec(text)) !== null) {
      const ref = path.basename(m[1] || m[2] || "");
      if (ref && fs.existsSync(path.join(ROMS_DIR, ref)) && !tracks.includes(ref)) {
        tracks.push(ref);
      }
    }
    return tracks;
  } catch {
    return [];
  }
}

function listLocalRoms() {
  try {
    const names = fs.readdirSync(ROMS_DIR);
    // Track .bin files referenced by any .cue so we don't list PS1 data tracks separately
    const cueReferencedBins = new Set();
    const cueTracksMap = new Map();

    for (const name of names) {
      if (path.extname(name).toLowerCase() === ".cue") {
        const tracks = parseCueTracks(path.join(ROMS_DIR, name));
        cueTracksMap.set(name, tracks);
        for (const t of tracks) cueReferencedBins.add(t.toLowerCase());
      }
    }

    const items = [];
    for (const name of names) {
      const ext = path.extname(name).toLowerCase();
      if (!ALL_ROM_EXTS.has(ext)) continue;
      if (ext === ".bin" && cueReferencedBins.has(name.toLowerCase())) continue;

      const full = path.join(ROMS_DIR, name);
      const st = fs.statSync(full);
      if (!st.isFile()) continue;

      let system = "md";
      if (PSX_EXTS.has(ext)) {
        system = "psx";
      } else if (ext === ".bin" && st.size > 32 * 1024 * 1024) {
        // Mega Drive carts are <= 16 MB; > 32 MB .bin is almost certainly a PS1 disc image
        system = "psx";
      }

      const files =
        ext === ".cue"
          ? [name, ...(cueTracksMap.get(name) || [])].map((f) => ({
              name: f,
              url: `/roms/${encodeURIComponent(f)}`
            }))
          : [{ name, url: `/roms/${encodeURIComponent(name)}` }];

      const totalSize = files.reduce((acc, f) => {
        try {
          return acc + fs.statSync(path.join(ROMS_DIR, f.name)).size;
        } catch {
          return acc;
        }
      }, 0);

      items.push({
        name,
        system,
        size: totalSize || st.size,
        url: `/roms/${encodeURIComponent(name)}`,
        files
      });
    }
    return items.sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

function listBiosFiles() {
  try {
    return fs
      .readdirSync(BIOS_DIR)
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

// Live Agent Bridge State
let latestState = {
  connected: false,
  updatedAt: null,
  system: "md",
  romName: null,
  running: false,
  paused: false,
  inMatch: false,
  p1Hp: 100,
  p2Hp: 100,
  distance: "mid",
  p1Airborne: false,
  partnerEnabled: true,
  partnerName: "Tiger",
  playerName: "Player 1",
  difficulty: "kitten",
  tactic: "adaptive",
  lastTaunt: null,
  p1FighterHint: "Kung Lao",
  recentEvents: []
};
let latestFrameBuffer = null;
let latestFrameUpdatedAt = null;
let latestTelemetry = {
  connected: false,
  updatedAt: null,
  inMatch: false,
  round: 1,
  roundSec: 0,
  p1Hp: 100,
  p2Hp: 100,
  hpLeadP2: 0,
  distance: "mid",
  cornered: "center",
  p1BlockingNow: false,
  p1RunningNow: false,
  p1JumpedRecently: false,
  p1RecentInputs: [],
  p1SpecialsSeen: [],
  p1Stats: { punches: 0, kicks: 0, blocks: 0, jumps: 0, runs: 0, specialAttempts: 0, blockRatio: 0 },
  p2Tactic: "playful",
  p2Difficulty: "kitten"
};
const wsClients = new Set();

function persistTelemetry() {
  try {
    const tmp = TELEMETRY_PATH + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(latestTelemetry, null, 2), "utf8");
    fs.renameSync(tmp, TELEMETRY_PATH);
  } catch {
    // Non-fatal
  }
}

function persistLiveState() {
  try {
    const out = path.join(LIVE_DIR, "match_state.json");
    const tmp = out + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(latestState, null, 2), "utf8");
    fs.renameSync(tmp, out);
  } catch {
    // Non-fatal
  }
}

function persistLiveFrame(buf) {
  try {
    const out = path.join(LIVE_DIR, "frame.png");
    const tmp = out + ".tmp";
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, out);
  } catch {
    // Non-fatal
  }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8").trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function broadcastCommand(cmd) {
  const payload = JSON.stringify({ kind: "command", ...cmd });
  let count = 0;
  for (const ws of wsClients) {
    if (ws.readyState === 1) {
      ws.send(payload);
      count++;
    }
  }
  return count;
}

// Optional ToS-clean Cortex Query:
// 1. Official Google Gemini API (user's own Google AI Studio key)
// 2. OpenAI-compatible / Local Ollama / LM Studio endpoint (e.g. http://localhost:11434/v1/chat/completions)
// 3. Falls back cleanly to built-in 100% offline Local Cortex
async function queryCortex(body) {
  const provider = (body.provider || "auto").toLowerCase();
  const lang = body.lang === "ru" ? "ru" : "en";
  const partnerName = (body.partnerName || "Partner AI").slice(0, 32);
  const playerName = (body.playerName || "Player 1").slice(0, 32);
  const persona = (body.persona || "warm, witty, supportive rival").slice(0, 180);

  const systemPrompt =
    lang === "ru"
      ? `Ты — ${partnerName}, ИИ-партнёр с живой личностью (${persona}), играющий на 2-м геймпаде против ${playerName} в классический ретро-файтинг. Ответь СТРОГО одним JSON без markdown: {"tactic":"aggro|zoner|anti_air|defensive|playful","taunt":"короткая живая реплика на русском до 80 символов"}`
      : `You are ${partnerName}, an AI partner with a distinct personality (${persona}), playing Player 2 in a classic retro fighting game against ${playerName}. Reply STRICTLY with one JSON object (no markdown): {"tactic":"aggro|zoner|anti_air|defensive|playful","taunt":"short lively in-character banter under 80 chars"}`;

  const userPrompt = `Console=${body.system || "md"}, P1Fighter=${body.fighter || "Fighter"}, P1_HP=${body.p1Hp}%, P2_HP=${body.p2Hp}%, Distance=${body.distance}, Jumps=${body.jumpRate}, Difficulty=${body.difficulty}, Event=${body.event || "tick"}`;

  // Option A: Local / Custom OpenAI-compatible endpoint (Ollama, LM Studio, OpenAI)
  const customEndpoint = (body.customEndpoint || process.env.CORTEX_OPENAI_URL || "").trim();
  if ((provider === "openai_compat" || (provider === "auto" && customEndpoint)) && customEndpoint) {
    const model = (body.customModel || process.env.CORTEX_OPENAI_MODEL || "llama3.2").trim();
    const key = (body.apiKey || process.env.CORTEX_OPENAI_KEY || "").trim();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const headers = { "Content-Type": "application/json" };
      if (key) headers["Authorization"] = `Bearer ${key}`;
      const resp = await fetch(customEndpoint, {
        method: "POST",
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          model,
          temperature: 0.85,
          max_tokens: 90,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt }
          ]
        })
      });
      if (!resp.ok) return { mode: "local", reason: `compat_http_${resp.status}` };
      const data = await resp.json();
      const rawText = (data?.choices?.[0]?.message?.content || "").trim();
      const jsonMatch = rawText.match(/\{[\s\S]*\}/);
      const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : rawText);
      return {
        mode: "cloud",
        label: `LLM ${model}`,
        tactic: parsed.tactic || "adaptive",
        taunt: typeof parsed.taunt === "string" ? parsed.taunt.slice(0, 110) : null
      };
    } catch (err) {
      return { mode: "local", reason: err.name === "AbortError" ? "timeout" : "compat_error" };
    } finally {
      clearTimeout(timer);
    }
  }

  // Option B: Official Google Gemini API (Google AI Studio API Key)
  const geminiKey = (body.apiKey || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
  if ((provider === "gemini" || provider === "auto") && geminiKey) {
    const model = (body.model || process.env.GEMINI_CORTEX_MODEL || "gemini-2.5-flash-lite").trim();
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ parts: [{ text: `${systemPrompt}\n${userPrompt}` }] }],
          generationConfig: {
            temperature: 0.85,
            maxOutputTokens: 90,
            responseMimeType: "application/json"
          }
        })
      });
      if (!resp.ok) return { mode: "local", reason: `gemini_http_${resp.status}` };
      const data = await resp.json();
      const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
      const parsed = JSON.parse(rawText);
      return {
        mode: "cloud",
        label: `GEMINI ${model}`,
        tactic: parsed.tactic || "adaptive",
        taunt: typeof parsed.taunt === "string" ? parsed.taunt.slice(0, 110) : null
      };
    } catch (err) {
      return { mode: "local", reason: err.name === "AbortError" ? "timeout" : "gemini_error" };
    } finally {
      clearTimeout(timer);
    }
  }

  return { mode: "local", reason: "offline_local_cortex" };
}

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const pathname = decodeURIComponent(reqUrl.pathname);

  // API Endpoints
  if (req.method === "GET" && pathname === "/api/info") {
    return sendJson(res, 200, {
      name: "Retro AI Arena",
      port: PORT,
      lanIps: getLanIps(),
      wsClients: wsClients.size,
      cores: getInstalledCores(),
      biosFiles: listBiosFiles(),
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY),
      openaiCompatConfigured: Boolean(process.env.CORTEX_OPENAI_URL),
      romsCount: listLocalRoms().length
    });
  }

  if (req.method === "GET" && pathname === "/api/roms") {
    return sendJson(res, 200, {
      roms: listLocalRoms(),
      bios: listBiosFiles()
    });
  }

  if (req.method === "GET" && pathname === "/api/state") {
    return sendJson(res, 200, {
      ...latestState,
      wsClients: wsClients.size,
      hasFrame: Boolean(latestFrameBuffer),
      frameUpdatedAt: latestFrameUpdatedAt
    });
  }

  if (req.method === "GET" && pathname === "/api/telemetry") {
    return sendJson(res, 200, latestTelemetry);
  }

  if (req.method === "GET" && pathname === "/api/frame.png") {
    if (!latestFrameBuffer) {
      return sendJson(res, 404, { error: "No frame captured yet. Launch a game in browser first." });
    }
    res.writeHead(200, {
      "Content-Type": "image/png",
      "Cache-Control": "no-store"
    });
    return res.end(latestFrameBuffer);
  }

  if (req.method === "GET" && pathname === "/api/log") {
    const limit = Math.min(200, Math.max(10, Number(reqUrl.searchParams.get("limit") || 60)));
    return sendJson(res, 200, { entries: readRecentMatchLog(limit) });
  }

  if (req.method === "POST" && pathname === "/api/match/summary") {
    try {
      const body = await readJsonBody(req);
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      const outPath = path.join(HISTORY_DIR, `match_${stamp}.md`);
      const md = [
        `# Match Chronicle — ${new Date().toISOString()}`,
        `- **ROM:** ${latestState.romName || "unknown"} (${latestState.system || "md"})`,
        `- **Players:** ${latestState.playerName || "Player 1"} vs ${latestState.partnerName || "Partner AI"}`,
        `- **Final HP Snapshot:** P1=${latestState.p1Hp}% | P2=${latestState.p2Hp}%`,
        "",
        "## Agent Notes & Highlights",
        body.summary || "(no summary provided)",
        ""
      ].join("\n");
      fs.writeFileSync(outPath, md, "utf8");
      appendMatchLog({ event: "match_summary_saved", file: path.basename(outPath), summary: body.summary || "" });
      return sendJson(res, 200, { ok: true, file: outPath });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  // Local Agent Bridge command endpoint (both /api/partner/command and legacy /api/tiger/command)
  if (req.method === "POST" && (pathname === "/api/partner/command" || pathname === "/api/tiger/command")) {
    try {
      const cmd = await readJsonBody(req);
      const delivered = broadcastCommand(cmd);
      appendMatchLog({ event: "partner_command", cmd, p1Hp: latestState.p1Hp, p2Hp: latestState.p2Hp });
      if (cmd.type === "say" && cmd.text) {
        latestState.lastTaunt = cmd.text;
        persistLiveState();
      }
      return sendJson(res, 200, { ok: true, delivered, cmd });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (req.method === "POST" && (pathname === "/api/partner/cortex" || pathname === "/api/tiger/cortex")) {
    try {
      const body = await readJsonBody(req);
      const result = await queryCortex(body);
      return sendJson(res, 200, result);
    } catch (err) {
      return sendJson(res, 400, { mode: "local", error: err.message });
    }
  }

  // Serve user-provided ROM files from ./roms/
  if (req.method === "GET" && pathname.startsWith("/roms/")) {
    const filename = path.basename(pathname.slice("/roms/".length));
    const fullPath = path.join(ROMS_DIR, filename);
    if (!ALL_ROM_EXTS.has(path.extname(filename).toLowerCase()) || !fs.existsSync(fullPath)) {
      res.writeHead(404);
      return res.end("ROM not found");
    }
    const ext = path.extname(filename).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      "Cache-Control": "public, max-age=3600"
    });
    return fs.createReadStream(fullPath).pipe(res);
  }

  // Serve optional user-provided BIOS files from ./bios/
  if (req.method === "GET" && pathname.startsWith("/bios/")) {
    const filename = path.basename(pathname.slice("/bios/".length));
    const fullPath = path.join(BIOS_DIR, filename);
    if (!filename.toLowerCase().endsWith(".bin") || !fs.existsSync(fullPath)) {
      res.writeHead(404);
      return res.end("BIOS not found");
    }
    res.writeHead(200, {
      "Content-Type": "application/octet-stream",
      "Cache-Control": "public, max-age=3600"
    });
    return fs.createReadStream(fullPath).pipe(res);
  }

  // Serve Static Files from ./public/
  const relPath = pathname === "/" ? "/index.html" : pathname;
  const safePath = path.normalize(relPath).replace(/^(\.\.[\/\\])+/, "");
  const filePath = path.join(PUBLIC_DIR, safePath);
  if (!filePath.startsWith(PUBLIC_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("Not Found");
  }

  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
    "Cache-Control": ext === ".wasm" ? "public, max-age=86400" : "no-cache"
  });
  fs.createReadStream(filePath).pipe(res);
});

const wss = new WebSocketServer({ server, path: "/ws" });

wss.on("connection", (ws) => {
  wsClients.add(ws);
  latestState.connected = true;
  latestState.updatedAt = new Date().toISOString();
  persistLiveState();

  ws.send(JSON.stringify({ kind: "hello", message: "Local Agent Bridge Connected" }));

  ws.on("message", (raw) => {
    try {
      const msg = JSON.parse(raw.toString("utf8"));
      if (msg.kind === "state" && msg.payload) {
        const prevInMatch = latestState.inMatch;
        const prevP1 = latestState.p1Hp;
        const prevP2 = latestState.p2Hp;
        latestState = {
          ...latestState,
          ...msg.payload,
          connected: true,
          updatedAt: new Date().toISOString()
        };
        if (!prevInMatch && latestState.inMatch) {
          appendMatchLog({ event: "match_started", rom: latestState.romName, p1Hp: latestState.p1Hp, p2Hp: latestState.p2Hp });
        } else if (prevInMatch && !latestState.inMatch) {
          appendMatchLog({ event: "match_ended", rom: latestState.romName, p1Hp: prevP1, p2Hp: prevP2 });
        } else if (latestState.inMatch && (Math.abs(latestState.p1Hp - prevP1) >= 8 || Math.abs(latestState.p2Hp - prevP2) >= 8)) {
          appendMatchLog({ event: "hp_swing", p1Hp: latestState.p1Hp, p2Hp: latestState.p2Hp, distance: latestState.distance });
        }
        persistLiveState();
      } else if (msg.kind === "telemetry" && msg.payload) {
        const prevSpecLen = (latestTelemetry.p1SpecialsSeen || []).length;
        latestTelemetry = {
          ...latestTelemetry,
          ...msg.payload,
          connected: true,
          romName: latestState.romName,
          system: latestState.system,
          playerName: latestState.playerName,
          partnerName: latestState.partnerName,
          updatedAt: new Date().toISOString()
        };
        const curSpecs = latestTelemetry.p1SpecialsSeen || [];
        if (curSpecs.length > prevSpecLen && curSpecs.length > 0) {
          appendMatchLog({ event: "p1_special", special: curSpecs[curSpecs.length - 1], p1Hp: latestTelemetry.p1Hp, p2Hp: latestTelemetry.p2Hp });
        }
        persistTelemetry();
      } else if (msg.kind === "frame" && typeof msg.dataUrl === "string") {
        const comma = msg.dataUrl.indexOf(",");
        if (comma !== -1) {
          latestFrameBuffer = Buffer.from(msg.dataUrl.slice(comma + 1), "base64");
          latestFrameUpdatedAt = new Date().toISOString();
          persistLiveFrame(latestFrameBuffer);
        }
      }
    } catch {
      // Ignore malformed messages
    }
  });

  ws.on("close", () => {
    wsClients.delete(ws);
    if (wsClients.size === 0) {
      latestState.connected = false;
      latestState.running = false;
      latestState.updatedAt = new Date().toISOString();
      persistLiveState();
    }
  });
});

server.listen(PORT, HOST, () => {
  const ips = getLanIps();
  const cores = getInstalledCores();
  console.log(`\n🕹️  RETRO AI ARENA ONLINE!`);
  console.log(`   PC:    http://localhost:${PORT}`);
  for (const { iface, ip } of ips) {
    console.log(`   Phone: http://${ip}:${PORT}  (${iface})`);
  }
  console.log(`   Cores: Sega MD=${cores.md ? "OK" : "MISSING"} | PlayStation 1=${cores.psx ? "OK" : "MISSING"}`);
  console.log(`   ROMs:  ${ROMS_DIR}`);
  console.log(`   BIOS:  ${BIOS_DIR} (optional for PS1; built-in HLE works without BIOS)`);
  console.log(`   Live:  ${LIVE_DIR}\n`);
});
