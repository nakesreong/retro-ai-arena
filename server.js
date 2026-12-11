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
const DOSSIER_PATH = path.join(LIVE_DIR, "session_dossier.json");
const RIVALRY_MEMORY_PATH = path.join(LIVE_DIR, "RIVALRY_MEMORY.md");
const LOCAL_PERSONA_DIR = path.join(ROOT_DIR, "local_persona");
const REFLEX_TUNING_PATH = path.join(LOCAL_PERSONA_DIR, "reflex_tuning.json");
const CORES_DIR = path.join(PUBLIC_DIR, "cores");

fs.mkdirSync(ROMS_DIR, { recursive: true });
fs.mkdirSync(BIOS_DIR, { recursive: true });
fs.mkdirSync(LIVE_DIR, { recursive: true });
fs.mkdirSync(HISTORY_DIR, { recursive: true });
fs.mkdirSync(LOCAL_PERSONA_DIR, { recursive: true });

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

// Optional Local Persona Pack Injector (gitignored ./local_persona/gaming_persona.json or ARENA_PERSONA_FILE)
let cachedPersona = { mtimeMs: 0, data: null };
function loadLocalPersona() {
  const personaFile = (process.env.ARENA_PERSONA_FILE || path.join(LOCAL_PERSONA_DIR, "gaming_persona.json")).trim();
  try {
    if (!fs.existsSync(personaFile)) return null;
    const st = fs.statSync(personaFile);
    if (cachedPersona.data && cachedPersona.mtimeMs === st.mtimeMs) return cachedPersona.data;
    const parsed = JSON.parse(fs.readFileSync(personaFile, "utf8"));
    cachedPersona = { mtimeMs: st.mtimeMs, data: parsed };
    return parsed;
  } catch {
    return null;
  }
}

const DEFAULT_REFLEX_TUNING = {
  crouchPunishBias: 0.68,
  jumpKickOverSweepBias: 0.32,
  antiAirAggression: 1.0,
  specialFrequency: 1.0,
  blockRespectFactor: 1.0,
  cornerEscapeUrgency: 0.35,
  rushNoBlockBias: 1.0,
  notes: "",
  updatedAt: null
};

function loadReflexTuning() {
  try {
    if (fs.existsSync(REFLEX_TUNING_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(REFLEX_TUNING_PATH, "utf8"));
      if (parsed && typeof parsed === "object") {
        return { ...DEFAULT_REFLEX_TUNING, ...parsed };
      }
    }
  } catch {
    // Fallback to defaults
  }
  return { ...DEFAULT_REFLEX_TUNING };
}

let reflexTuning = loadReflexTuning();

function saveReflexTuning(patch = {}) {
  const clamp = (v, lo, hi, fallback) => {
    const n = Number(v);
    return Number.isFinite(n) ? Number(Math.min(hi, Math.max(lo, n)).toFixed(3)) : fallback;
  };
  reflexTuning = {
    crouchPunishBias: clamp(patch.crouchPunishBias, 0.1, 0.95, reflexTuning.crouchPunishBias),
    jumpKickOverSweepBias: clamp(patch.jumpKickOverSweepBias, 0.05, 0.9, reflexTuning.jumpKickOverSweepBias),
    antiAirAggression: clamp(patch.antiAirAggression, 0.4, 1.8, reflexTuning.antiAirAggression),
    specialFrequency: clamp(patch.specialFrequency, 0.3, 1.9, reflexTuning.specialFrequency),
    blockRespectFactor: clamp(patch.blockRespectFactor, 0.4, 1.6, reflexTuning.blockRespectFactor),
    cornerEscapeUrgency: clamp(patch.cornerEscapeUrgency, 0.1, 0.85, reflexTuning.cornerEscapeUrgency),
    rushNoBlockBias: clamp(patch.rushNoBlockBias, 0.4, 1.8, reflexTuning.rushNoBlockBias),
    notes: typeof patch.notes === "string" ? patch.notes.slice(0, 320) : reflexTuning.notes,
    updatedAt: new Date().toISOString()
  };
  try {
    const tmp = REFLEX_TUNING_PATH + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(reflexTuning, null, 2), "utf8");
    fs.renameSync(tmp, REFLEX_TUNING_PATH);
  } catch {
    // Non-fatal
  }
  return reflexTuning;
}

// Session Dossier ("Rivalry Book" — persists series score, opponent habits, gambits & consolidation load)
function createEmptyConsolidation() {
  return {
    lastConsolidatedAt: new Date().toISOString(),
    roundsSince: 0,
    gambitsSince: 0,
    swingsSince: 0,
    p1SpecialsSince: 0,
    gambitBreakdown: {},
    notifiedForCycle: false
  };
}

function getConsolidationStatus() {
  const c = sessionDossier.consolidation || (sessionDossier.consolidation = createEmptyConsolidation());
  const loadPct = Math.min(
    100,
    Math.round((c.roundsSince || 0) * 9 + (c.gambitsSince || 0) * 4 + (c.swingsSince || 0) * 1.5)
  );
  return {
    ...c,
    telemetryLoadPct: loadPct,
    ready: loadPct >= 100
  };
}

function createEmptyDossier() {
  return {
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    romName: null,
    playerName: "Player 1",
    partnerName: "Partner AI",
    seriesScore: { p1: 0, p2: 0, draws: 0 },
    roundsPlayed: 0,
    opponentModel: {
      totalPunches: 0,
      totalKicks: 0,
      totalBlocks: 0,
      totalJumps: 0,
      totalRuns: 0,
      avgBlockRatio: 0,
      specialCounts: {}
    },
    gambitStats: {
      armed: 0,
      hits: 0,
      punished: 0,
      whiffed: 0,
      recent: []
    },
    consolidation: createEmptyConsolidation(),
    highlights: [],
    notes: []
  };
}

function loadSessionDossier() {
  try {
    if (fs.existsSync(DOSSIER_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(DOSSIER_PATH, "utf8"));
      if (parsed && parsed.seriesScore) {
        if (!parsed.consolidation) parsed.consolidation = createEmptyConsolidation();
        return parsed;
      }
    }
  } catch {
    // Fallback to fresh dossier
  }
  return createEmptyDossier();
}

let sessionDossier = loadSessionDossier();

function persistDossier() {
  sessionDossier.updatedAt = new Date().toISOString();
  try {
    const tmp = DOSSIER_PATH + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(sessionDossier, null, 2), "utf8");
    fs.renameSync(tmp, DOSSIER_PATH);
  } catch {
    // Non-fatal
  }
  persistRivalryMemoryMd();
}

function persistRivalryMemoryMd(lastSummaryText = null) {
  try {
    if (lastSummaryText) {
      sessionDossier.lastChronicle = {
        ts: new Date().toISOString(),
        text: String(lastSummaryText).slice(0, 700)
      };
    }
    const p1 = sessionDossier.playerName || "Player 1";
    const p2 = sessionDossier.partnerName || "Partner AI";
    const sc = sessionDossier.seriesScore || { p1: 0, p2: 0, draws: 0 };
    const om = sessionDossier.opponentModel || {};
    const gs = sessionDossier.gambitStats || { hits: 0, punished: 0, whiffed: 0 };
    const blockPct = Math.round((om.avgBlockRatio || 0) * 100);
    const topSpecials = Object.entries(om.specialCounts || {})
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([k, v]) => `${k} (${v})`)
      .join(", ");

    const lines = [
      `# Retro AI Arena — Shared Rivalry Memory`,
      ``,
      `> Auto-updated after every match/round. Reference this file in \`AGENTS.md\`, \`CLAUDE.md\`, or \`.cursorrules\` so your coding partner remembers your lunch-break fighting sessions.`,
      ``,
      `- **Updated:** ${sessionDossier.updatedAt || new Date().toISOString()}`,
      `- **Players:** ${p1} (1P) vs ${p2} (2P)`,
      `- **Last Game:** ${sessionDossier.romName || "none yet"}`,
      `- **Series Score:** **${p1} ${sc.p1} : ${sc.p2} ${p2}** (draws: ${sc.draws || 0}, rounds: ${sessionDossier.roundsPlayed || 0})`,
      `- **${p1}'s Observed Style:** Block ratio \`${blockPct}%\` | Punches ${om.totalPunches || 0}, Kicks ${om.totalKicks || 0}, Jumps ${om.totalJumps || 0}${topSpecials ? ` | Signature moves: ${topSpecials}` : ""}`,
      `- **${p2}'s Gambits:** ${gs.hits || 0} HIT / ${gs.punished || 0} PUNISHED / ${gs.whiffed || 0} WHIFFED`
    ];

    const notes = (sessionDossier.notes || []).slice(-6);
    if (notes.length > 0) {
      lines.push(``, `## Partner Notes`);
      for (const n of notes) lines.push(`- ${n.text}`);
    }

    const highlights = (sessionDossier.highlights || []).slice(-8);
    if (highlights.length > 0) {
      lines.push(``, `## Recent Highlights`);
      for (const h of highlights) lines.push(`- ${h.text}`);
    }

    if (sessionDossier.lastChronicle?.text) {
      lines.push(``, `## Last Match Chronicle (${sessionDossier.lastChronicle.ts.slice(0, 10)})`, sessionDossier.lastChronicle.text);
    }

    const tmp = RIVALRY_MEMORY_PATH + ".tmp";
    fs.writeFileSync(tmp, lines.join("\n") + "\n", "utf8");
    fs.renameSync(tmp, RIVALRY_MEMORY_PATH);
  } catch {
    // Non-fatal
  }
}

function addDossierHighlight(text) {
  if (!text) return;
  sessionDossier.highlights.push({ ts: new Date().toISOString(), text: String(text).slice(0, 180) });
  if (sessionDossier.highlights.length > 24) sessionDossier.highlights.shift();
}

// Event-Driven Long-Poll Bus for AI Agents (/api/events/wait — zero busy polling!)
let arenaEventSeq = 0;
const recentArenaEvents = [];
const eventWaiters = new Set();
let lastAgentActivityMs = 0;
let lastBroadcastAgentActive = null;
let lastBroadcastDoorbellArmed = null;
let agentGraceTimer = null;

function getAgentStatus(nowMs = Date.now()) {
  let agentWaiters = 0;
  let doorbellWaiters = 0;
  for (const w of eventWaiters) {
    if (w.role === "doorbell") doorbellWaiters++;
    else agentWaiters++;
  }
  const withinGrace = lastAgentActivityMs > 0 && nowMs - lastAgentActivityMs < 12000;
  const agentActive = agentWaiters > 0 || withinGrace;
  return {
    agentActive,
    agentCount: agentWaiters,
    doorbellArmed: doorbellWaiters > 0,
    lastAgentActivityAt: lastAgentActivityMs ? new Date(lastAgentActivityMs).toISOString() : null
  };
}

function broadcastAgentStatusIfChanged() {
  const status = getAgentStatus();
  if (status.agentActive !== lastBroadcastAgentActive || status.doorbellArmed !== lastBroadcastDoorbellArmed) {
    lastBroadcastAgentActive = status.agentActive;
    lastBroadcastDoorbellArmed = status.doorbellArmed;
    broadcastMessage({ kind: "agent_status", ...status });
  }
  if (status.agentActive && status.agentCount === 0 && lastAgentActivityMs > 0) {
    if (agentGraceTimer) clearTimeout(agentGraceTimer);
    const remainMs = Math.max(250, 12200 - (Date.now() - lastAgentActivityMs));
    agentGraceTimer = setTimeout(() => {
      agentGraceTimer = null;
      broadcastAgentStatusIfChanged();
    }, remainMs);
  }
}

function noteAgentActivity() {
  lastAgentActivityMs = Date.now();
  broadcastAgentStatusIfChanged();
}

function emitArenaEvent(type, data = {}) {
  const nowMs = Date.now();
  const ev = {
    seq: ++arenaEventSeq,
    ts: new Date(nowMs).toISOString(),
    tsMs: nowMs,
    type,
    ...data
  };
  recentArenaEvents.push(ev);
  if (recentArenaEvents.length > 50) recentArenaEvents.shift();

  for (const waiter of Array.from(eventWaiters)) {
    if (ev.seq > waiter.since && (!waiter.types || waiter.types.has(type))) {
      waiter.resolve();
    }
  }
  return ev;
}

function waitForArenaEvents({ since = 0, types = null, timeoutMs = 20000, role = "agent", req = null }) {
  const isDoorbell = role === "doorbell";
  if (!isDoorbell) noteAgentActivity();

  const matches = recentArenaEvents.filter((e) => e.seq > since && (!types || types.has(e.type)));
  if (matches.length > 0) {
    return Promise.resolve({ woke: true, events: matches });
  }
  return new Promise((resolve) => {
    const cleanupAndResolve = (payload) => {
      if (!eventWaiters.has(waiter)) return;
      eventWaiters.delete(waiter);
      clearTimeout(waiter.timer);
      if (req && waiter.onClose) req.off("close", waiter.onClose);
      if (!isDoorbell) lastAgentActivityMs = Date.now();
      broadcastAgentStatusIfChanged();
      resolve(payload);
    };
    const waiter = {
      since,
      types,
      role: isDoorbell ? "doorbell" : "agent",
      timer: null,
      onClose: null,
      resolve: () => {
        const list = recentArenaEvents.filter((e) => e.seq > since && (!types || types.has(e.type)));
        cleanupAndResolve({ woke: list.length > 0, events: list });
      }
    };
    waiter.onClose = () => cleanupAndResolve({ woke: false, events: [] });
    if (req) req.on("close", waiter.onClose);
    waiter.timer = setTimeout(() => {
      cleanupAndResolve({ woke: false, events: [] });
    }, timeoutMs);
    eventWaiters.add(waiter);
    broadcastAgentStatusIfChanged();
  });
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

// Parse referenced .bin tracks from a .cue sheet inside its own folder (supports top-level & 1-level subfolders)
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
      // Allow 1-level subfolders inside ./roms/ (keeps multi-track PS1 games like Tekken 3 tidy!)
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

function listLocalRoms() {
  try {
    return scanRomFolder(ROMS_DIR, "").sort((a, b) => a.name.localeCompare(b.name));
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
  phase: "OUT_OF_MATCH",
  p1Hp: 100,
  p2Hp: 100,
  distance: "mid",
  p1Airborne: false,
  partnerEnabled: true,
  partnerName: "Partner AI",
  playerName: "Player 1",
  difficulty: "kitten",
  tactic: "adaptive",
  mood: "playful",
  lastTaunt: null,
  p1FighterHint: "Kung Lao",
  p1Fighter: "kung_lao",
  p2Fighter: null,
  menuState: "IDLE",
  flowMode: "sport",
  recentEvents: []
};
let latestFrameBuffer = null;
let latestFrameUpdatedAt = null;
let latestTelemetry = {
  connected: false,
  updatedAt: null,
  inMatch: false,
  phase: "OUT_OF_MATCH",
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
  p1Habits10s: { sweeps: 0, uppercuts: 0, jumps: 0 },
  p1Stats: { punches: 0, kicks: 0, blocks: 0, jumps: 0, runs: 0, specialAttempts: 0, blockRatio: 0 },
  p2Tactic: "playful",
  p2Difficulty: "kitten",
  p2Mood: "playful",
  p2ActiveGambit: null,
  p2GambitHistory: []
};
const wsClients = new Set();
let activeTabId = null;
let activeTabUpdatedAt = 0;

function isAcceptedTabMessage(msg) {
  const tabId = msg?.payload?.tabId || msg?.tabId || null;
  const hidden = Boolean(msg?.payload?.documentHidden);
  const now = Date.now();
  if (!tabId) return true;
  if (hidden && activeTabId && activeTabId !== tabId && now - activeTabUpdatedAt < 15000) {
    return false;
  }
  const hasRealInput = Boolean(msg?.payload?.p1ActiveInSession);
  if (!activeTabId || activeTabId === tabId || hasRealInput || now - activeTabUpdatedAt > 8000) {
    activeTabId = tabId;
    activeTabUpdatedAt = now;
    return true;
  }
  return false;
}

function maybeEmitConsolidationReady() {
  const status = getConsolidationStatus();
  if (status.ready && !sessionDossier.consolidation.notifiedForCycle) {
    sessionDossier.consolidation.notifiedForCycle = true;
    persistDossier();
    emitArenaEvent("consolidation_ready", {
      telemetryLoadPct: status.telemetryLoadPct,
      roundsSince: status.roundsSince,
      gambitsSince: status.gambitsSince,
      swingsSince: status.swingsSince,
      gambitBreakdown: status.gambitBreakdown,
      seriesScore: sessionDossier.seriesScore,
      opponentModel: sessionDossier.opponentModel
    });
  }
}

function buildLiveNowSnapshot(nowMs = Date.now()) {
  const frameAgeSec = latestFrameUpdatedAt
    ? Number(Math.max(0, (nowMs - Date.parse(latestFrameUpdatedAt)) / 1000).toFixed(2))
    : null;
  const stateAgeSec = latestState.updatedAt
    ? Number(Math.max(0, (nowMs - Date.parse(latestState.updatedAt)) / 1000).toFixed(2))
    : null;
  return {
    connected: Boolean(latestState.connected),
    inMatch: Boolean(latestState.inMatch),
    phase: latestState.phase || "OUT_OF_MATCH",
    menuState: latestState.menuState || "IDLE",
    system: latestState.system || "md",
    romName: latestState.romName || null,
    p1Fighter: latestState.p1Fighter || latestState.p1FighterHint || null,
    p2Fighter: latestState.p2Fighter || null,
    p1Hp: latestTelemetry.p1Hp ?? latestState.p1Hp ?? 100,
    p2Hp: latestTelemetry.p2Hp ?? latestState.p2Hp ?? 100,
    round: latestTelemetry.round ?? 1,
    roundSec: latestTelemetry.roundSec ?? 0,
    distance: latestTelemetry.distance || latestState.distance || "mid",
    p2Tactic: latestTelemetry.p2Tactic || latestState.tactic || "playful",
    p2Mood: latestTelemetry.p2Mood || latestState.mood || "playful",
    flowMode: latestState.flowMode || "sport",
    ramActive: Boolean(latestState.ramActive),
    ramScreen: latestState.ramScreen || null,
    matchMode: latestState.matchMode || null,
    p1Human: latestState.p1Human ?? null,
    p2Human: latestState.p2Human ?? null,
    holdStillActive: Boolean(latestState.holdStillActive),
    p1ActiveInSession: Boolean(latestState.p1ActiveInSession),
    telemetryLoadPct: getConsolidationStatus().telemetryLoadPct,
    frameAgeSec,
    stateAgeSec
  };
}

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

function broadcastMessage(obj) {
  const payload = JSON.stringify(obj);
  let count = 0;
  for (const ws of wsClients) {
    if (ws.readyState === 1) {
      ws.send(payload);
      count++;
    }
  }
  return count;
}

function broadcastCommand(cmd) {
  return broadcastMessage({ kind: "command", ...cmd });
}

// Optional ToS-clean Cortex Query:
// 1. Official Google Gemini API (gemini-3.8-flash with systemInstruction + Local Persona Pack + session dossier)
// 2. OpenAI-compatible / Local Ollama / LM Studio endpoint
// 3. Falls back cleanly to built-in 100% offline Local Cortex
async function queryCortex(body) {
  const provider = (body.provider || "auto").toLowerCase();
  const lang = body.lang === "ru" ? "ru" : "en";
  const partnerName = (body.partnerName || "Partner AI").slice(0, 32);
  const playerName = (body.playerName || "Player 1").slice(0, 32);
  const persona = (body.persona || "warm, witty, supportive rival").slice(0, 180);
  const localPersona = loadLocalPersona();

  const baseSystemPrompt =
    lang === "ru"
      ? `Ты — ${partnerName}, живой ИИ-партнёр (${persona}), играющий на 2-м геймпаде против ${playerName} в ретро-файтинг. Ответь СТРОГО одним JSON без markdown: {"tactic":"aggro|zoner|anti_air|defensive|playful","gambit":"anti_sweep_punish|anti_sweep_jumpkick|punish_no_block|bait_uppercut|fake_fireball_punish|corner_escape_mix|null","taunt":"живая реплика на русском до 110 символов"}`
      : `You are ${partnerName}, an AI partner with a distinct personality (${persona}), playing Player 2 in a classic retro fighting game against ${playerName}. Reply STRICTLY with one JSON object (no markdown): {"tactic":"aggro|zoner|anti_air|defensive|playful","gambit":"anti_sweep_punish|anti_sweep_jumpkick|punish_no_block|bait_uppercut|fake_fireball_punish|corner_escape_mix|null","taunt":"short lively in-character banter under 110 chars"}`;

  const systemPrompt = localPersona?.systemInstruction
    ? `${localPersona.systemInstruction}\n\n${localPersona.dynamicBrief || ""}\n\n${baseSystemPrompt}`.trim()
    : baseSystemPrompt;

  const recentLog = readRecentMatchLog(10)
    .map((e) => `${e.event}${e.special?.name ? `(${e.special.name})` : ""}[${e.p1Hp ?? "?"}/${e.p2Hp ?? "?"}]`)
    .join(", ");

  const userPrompt = [
    `Console=${body.system || "md"}, P1Fighter=${body.fighter || "Fighter"}, P1_HP=${body.p1Hp}%, P2_HP=${body.p2Hp}%, Distance=${body.distance}, Jumps=${body.jumpRate}, Difficulty=${body.difficulty}, Mood=${body.mood || "playful"}`,
    `SeriesScore=${playerName}:${sessionDossier.seriesScore.p1} vs ${partnerName}:${sessionDossier.seriesScore.p2}`,
    body.p1Stats ? `P1Stats: blockRatio=${body.p1Stats.blockRatio}, punches=${body.p1Stats.punches}, kicks=${body.p1Stats.kicks}, specials=${body.p1Stats.specialAttempts}` : "",
    body.p1Habits10s ? `Last10s: sweeps=${body.p1Habits10s.sweeps}, uppercuts=${body.p1Habits10s.uppercuts}, jumps=${body.p1Habits10s.jumps}` : "",
    recentLog ? `RecentLog: ${recentLog}` : "",
    `Event=${body.event || "tick"}`
  ]
    .filter(Boolean)
    .join("\n");

  // Option A: Local / Custom OpenAI-compatible endpoint (Ollama, LM Studio, OpenAI)
  const customEndpoint = (body.customEndpoint || process.env.CORTEX_OPENAI_URL || "").trim();
  if ((provider === "openai_compat" || (provider === "auto" && customEndpoint)) && customEndpoint) {
    const model = (body.customModel || process.env.CORTEX_OPENAI_MODEL || "llama3.2").trim();
    const key = (body.apiKey || process.env.CORTEX_OPENAI_KEY || "").trim();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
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
          max_tokens: 180,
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
        gambit: parsed.gambit && parsed.gambit !== "null" ? parsed.gambit : null,
        taunt: typeof parsed.taunt === "string" ? parsed.taunt.slice(0, 130) : null
      };
    } catch (err) {
      return { mode: "local", reason: err.name === "AbortError" ? "timeout" : "compat_error" };
    } finally {
      clearTimeout(timer);
    }
  }

  // Option B: Official Google Gemini API (gemini-3.8-flash with systemInstruction)
  const geminiKey = (body.apiKey || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
  if ((provider === "gemini" || provider === "auto") && geminiKey) {
    const model = (body.model || process.env.GEMINI_CORTEX_MODEL || "gemini-3.8-flash").trim();
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: "user", parts: [{ text: userPrompt }] }],
          generationConfig: {
            temperature: 0.85,
            maxOutputTokens: 220,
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
        gambit: parsed.gambit && parsed.gambit !== "null" ? parsed.gambit : null,
        taunt: typeof parsed.taunt === "string" ? parsed.taunt.slice(0, 130) : null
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
    const agentStatus = getAgentStatus();
    return sendJson(res, 200, {
      name: "Retro AI Arena",
      port: PORT,
      lanIps: getLanIps(),
      wsClients: wsClients.size,
      cores: getInstalledCores(),
      biosFiles: listBiosFiles(),
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY),
      openaiCompatConfigured: Boolean(process.env.CORTEX_OPENAI_URL),
      localPersonaLoaded: Boolean(loadLocalPersona()),
      romsCount: listLocalRoms().length,
      agentActive: agentStatus.agentActive,
      agentStatus
    });
  }

  if (req.method === "GET" && pathname === "/api/roms") {
    return sendJson(res, 200, {
      roms: listLocalRoms(),
      bios: listBiosFiles()
    });
  }

  if (req.method === "GET" && pathname === "/api/state") {
    const nowMs = Date.now();
    const agentStatus = getAgentStatus(nowMs);
    return sendJson(res, 200, {
      ...latestState,
      serverNowIso: new Date(nowMs).toISOString(),
      serverNowMs: nowMs,
      liveNow: buildLiveNowSnapshot(nowMs),
      wsClients: wsClients.size,
      hasFrame: Boolean(latestFrameBuffer),
      frameUpdatedAt: latestFrameUpdatedAt,
      eventSeq: arenaEventSeq,
      agentActive: agentStatus.agentActive,
      agentStatus
    });
  }

  if (req.method === "GET" && pathname === "/api/telemetry") {
    const nowMs = Date.now();
    return sendJson(res, 200, {
      ...latestTelemetry,
      serverNowIso: new Date(nowMs).toISOString(),
      serverNowMs: nowMs,
      liveNow: buildLiveNowSnapshot(nowMs),
      eventSeq: arenaEventSeq,
      seriesScore: sessionDossier.seriesScore
    });
  }

  if (req.method === "GET" && pathname === "/api/dossier") {
    return sendJson(res, 200, {
      ...sessionDossier,
      consolidation: getConsolidationStatus(),
      reflexTuning
    });
  }

  if (req.method === "GET" && pathname === "/api/reflex/tuning") {
    return sendJson(res, 200, { ok: true, tuning: reflexTuning });
  }

  if (req.method === "POST" && pathname === "/api/reflex/tuning") {
    try {
      const body = await readJsonBody(req);
      const updated = saveReflexTuning(body.tuning || body);
      const delivered = broadcastCommand({ type: "tune_reflex", tuning: updated });
      appendMatchLog({ event: "reflex_tuned", tuning: updated });
      return sendJson(res, 200, { ok: true, delivered, tuning: updated });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (req.method === "POST" && pathname === "/api/consolidation/done") {
    sessionDossier.consolidation = createEmptyConsolidation();
    persistDossier();
    appendMatchLog({ event: "consolidation_done" });
    return sendJson(res, 200, { ok: true, consolidation: getConsolidationStatus() });
  }

  // Live Player 1 -> AI Partner Arena Chat endpoint (wakes Fast Pilot immediately; escalates to Prefrontal on demand!)
  if (req.method === "POST" && pathname === "/api/chat") {
    try {
      const body = await readJsonBody(req);
      const text = String(body.text || "").trim().slice(0, 320);
      if (!text) return sendJson(res, 400, { ok: false, error: "Empty chat message" });
      const sender = String(body.sender || latestState.playerName || "Player 1").slice(0, 32);
      const ev = emitArenaEvent("player_chat", {
        sender,
        text,
        p1Hp: latestTelemetry.p1Hp,
        p2Hp: latestTelemetry.p2Hp,
        phase: latestState.phase,
        ramScreen: latestState.ramScreen || null,
        matchMode: latestState.matchMode || null
      });
      appendMatchLog({ event: "player_chat", seq: ev.seq, sender, text, phase: latestState.phase });
      broadcastMessage({ kind: "player_chat", sender, text, ts: ev.ts, sourceTabId: body.tabId || null });
      return sendJson(res, 200, { ok: true, event: ev, liveNow: buildLiveNowSnapshot() });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  // Dual-Brain Chat Triage: Fast Pilot marks quick banter as handled OR escalates deep messages to Prefrontal!
  if (req.method === "POST" && pathname === "/api/chat/triage") {
    try {
      noteAgentActivity();
      const body = await readJsonBody(req);
      const action = String(body.action || "escalate").toLowerCase();
      const origSeq = Number(body.seq || 0);
      const origEv = recentArenaEvents.find((e) => e.seq === origSeq && e.type === "player_chat") || null;
      if (action === "escalate") {
        const ev = emitArenaEvent("escalate_chat", {
          origSeq,
          sender: body.sender || origEv?.sender || latestState.playerName || "Player 1",
          text: String(body.text || origEv?.text || "").slice(0, 320),
          reason: String(body.reason || "needs_deep_reasoning").slice(0, 140),
          phase: latestState.phase,
          ramScreen: latestState.ramScreen || null,
          matchMode: latestState.matchMode || null
        });
        appendMatchLog({ event: "escalate_chat", origSeq, text: ev.text, reason: ev.reason });
        return sendJson(res, 200, { ok: true, action: "escalate", event: ev });
      }
      appendMatchLog({ event: "chat_handled_fast", origSeq, handledBy: body.handledBy || "fast_pilot" });
      return sendJson(res, 200, { ok: true, action: "handled", origSeq });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (req.method === "POST" && pathname === "/api/dossier/reset") {
    sessionDossier = createEmptyDossier();
    sessionDossier.romName = latestState.romName;
    sessionDossier.playerName = latestState.playerName;
    sessionDossier.partnerName = latestState.partnerName;
    persistDossier();
    broadcastMessage({ kind: "dossier", payload: sessionDossier });
    return sendJson(res, 200, { ok: true, dossier: sessionDossier });
  }

  if (req.method === "POST" && pathname === "/api/dossier/note") {
    try {
      const body = await readJsonBody(req);
      if (body.note) {
        sessionDossier.notes.push({ ts: new Date().toISOString(), text: String(body.note).slice(0, 260) });
        if (sessionDossier.notes.length > 20) sessionDossier.notes.shift();
        persistDossier();
      }
      return sendJson(res, 200, { ok: true, notesCount: sessionDossier.notes.length });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (req.method === "GET" && pathname === "/api/persona") {
    const p = loadLocalPersona();
    return sendJson(res, 200, p ? { loaded: true, ...p } : { loaded: false });
  }

  // Event-driven long-poll endpoint for Antigravity / IDE live agents (zero wasted polling!)
  if (req.method === "GET" && pathname === "/api/events/wait") {
    const since = Math.max(0, Number(reqUrl.searchParams.get("since") || 0));
    const timeoutSec = Math.min(45, Math.max(1, Number(reqUrl.searchParams.get("timeout") || 20)));
    const role = (reqUrl.searchParams.get("role") || "agent").toLowerCase();
    const typesParam = (reqUrl.searchParams.get("types") || "").trim();
    const types = typesParam
      ? new Set(typesParam.split(",").map((s) => s.trim()).filter(Boolean))
      : null;

    const result = await waitForArenaEvents({ since, types, timeoutMs: timeoutSec * 1000, role, req });
    if (res.writableEnded || req.destroyed) return;
    const nowMs = Date.now();
    const groundedEvents = result.events.map((e) => {
      const evMs = e.tsMs || Date.parse(e.ts) || nowMs;
      const ageMs = Math.max(0, nowMs - evMs);
      return {
        ...e,
        ageMs,
        ageSec: Number((ageMs / 1000).toFixed(2))
      };
    });
    return sendJson(res, 200, {
      woke: result.woke,
      seq: arenaEventSeq,
      serverNowIso: new Date(nowMs).toISOString(),
      serverNowMs: nowMs,
      liveNow: buildLiveNowSnapshot(nowMs),
      events: groundedEvents,
      telemetry: latestTelemetry,
      seriesScore: sessionDossier.seriesScore,
      opponentModel: sessionDossier.opponentModel,
      gambitStats: sessionDossier.gambitStats,
      consolidation: getConsolidationStatus(),
      reflexTuning
    });
  }

  if (req.method === "POST" && pathname === "/api/callout") {
    try {
      const body = await readJsonBody(req);
      const ev = emitArenaEvent("callout", {
        message: String(body.message || "Player pinged AI partner!").slice(0, 200),
        p1Hp: latestTelemetry.p1Hp,
        p2Hp: latestTelemetry.p2Hp
      });
      appendMatchLog({ event: "callout", message: ev.message });
      return sendJson(res, 200, { ok: true, event: ev });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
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
        `- **Series Score:** ${sessionDossier.seriesScore.p1} : ${sessionDossier.seriesScore.p2} (draws: ${sessionDossier.seriesScore.draws})`,
        `- **Final HP Snapshot:** P1=${latestState.p1Hp}% | P2=${latestState.p2Hp}%`,
        `- **Gambit Record:** ${sessionDossier.gambitStats.hits} HIT / ${sessionDossier.gambitStats.punished} PUNISHED / ${sessionDossier.gambitStats.whiffed} WHIFFED`,
        "",
        "## Agent Notes & Highlights",
        body.summary || "(no summary provided)",
        ""
      ].join("\n");
      fs.writeFileSync(outPath, md, "utf8");
      if (body.consolidate) {
        sessionDossier.consolidation = createEmptyConsolidation();
      }
      persistRivalryMemoryMd(body.summary || "");
      persistDossier();
      appendMatchLog({ event: "match_summary_saved", file: path.basename(outPath), consolidated: Boolean(body.consolidate), summary: body.summary || "" });
      return sendJson(res, 200, { ok: true, file: outPath, rivalryMemory: RIVALRY_MEMORY_PATH, consolidation: getConsolidationStatus() });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  // Local Agent Bridge command endpoint (both /api/partner/command and legacy /api/tiger/command)
  if (req.method === "POST" && (pathname === "/api/partner/command" || pathname === "/api/tiger/command")) {
    try {
      noteAgentActivity();
      const cmd = await readJsonBody(req);
      // Optional temporal phase guard: skip stale tactical commands if match phase changed in transit
      if (cmd.validOnlyInPhase) {
        const allowed = Array.isArray(cmd.validOnlyInPhase) ? cmd.validOnlyInPhase : [cmd.validOnlyInPhase];
        const curPhase = latestState.phase || "OUT_OF_MATCH";
        if (!allowed.includes(curPhase)) {
          return sendJson(res, 200, {
            ok: true,
            skipped: "phase_changed",
            expectedPhase: cmd.validOnlyInPhase,
            currentPhase: curPhase,
            liveNow: buildLiveNowSnapshot()
          });
        }
      }
      const delivered = broadcastCommand(cmd);
      appendMatchLog({ event: "partner_command", cmd, p1Hp: latestState.p1Hp, p2Hp: latestState.p2Hp });
      if (cmd.type === "say" && cmd.text) {
        latestState.lastTaunt = cmd.text;
        persistLiveState();
      } else if (cmd.type === "set_fighters") {
        if (cmd.p1) latestState.p1Fighter = String(cmd.p1);
        if (cmd.p2) latestState.p2Fighter = String(cmd.p2);
        persistLiveState();
      } else if (cmd.type === "tune_reflex" && cmd.tuning) {
        saveReflexTuning(cmd.tuning);
      }
      return sendJson(res, 200, { ok: true, delivered, cmd, liveNow: buildLiveNowSnapshot() });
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

  // Serve user-provided ROM files from ./roms/ (supports top-level & 1-level subfolders)
  if (req.method === "GET" && pathname.startsWith("/roms/")) {
    const rel = pathname.slice("/roms/".length);
    const safeRel = path.normalize(rel).replace(/^(\.\.[\/\\])+/, "");
    const fullPath = path.resolve(ROMS_DIR, safeRel);
    const ext = path.extname(fullPath).toLowerCase();
    if (
      !fullPath.startsWith(path.resolve(ROMS_DIR) + path.sep) ||
      !ALL_ROM_EXTS.has(ext) ||
      !fs.existsSync(fullPath) ||
      !fs.statSync(fullPath).isFile()
    ) {
      res.writeHead(404);
      return res.end("ROM not found");
    }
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
  ws.send(JSON.stringify({ kind: "dossier", payload: sessionDossier }));
  ws.send(JSON.stringify({ kind: "command", type: "tune_reflex", tuning: reflexTuning }));
  ws.send(JSON.stringify({ kind: "agent_status", ...getAgentStatus() }));

  ws.on("message", (raw) => {
    try {
      const msg = JSON.parse(raw.toString("utf8"));
      if (msg.kind === "state" && msg.payload) {
        if (!isAcceptedTabMessage(msg)) return;
        const prevInMatch = latestState.inMatch;
        const prevP1 = latestState.p1Hp;
        const prevP2 = latestState.p2Hp;
        latestState = {
          ...latestState,
          ...msg.payload,
          connected: true,
          updatedAt: new Date().toISOString()
        };
        if (latestState.romName) sessionDossier.romName = latestState.romName;
        if (latestState.playerName) sessionDossier.playerName = latestState.playerName;
        if (latestState.partnerName) sessionDossier.partnerName = latestState.partnerName;

        // Ignore pure Attract-Mode Demo fights (zero live P1 input since ROM boot)
        if (latestState.p1ActiveInSession !== false) {
          if (!prevInMatch && latestState.inMatch) {
            appendMatchLog({ event: "match_started", rom: latestState.romName, p1Hp: latestState.p1Hp, p2Hp: latestState.p2Hp });
            emitArenaEvent("round_start", { p1Hp: latestState.p1Hp, p2Hp: latestState.p2Hp, rom: latestState.romName });
          } else if (prevInMatch && !latestState.inMatch && latestState.phase === "OUT_OF_MATCH") {
            appendMatchLog({ event: "match_ended", rom: latestState.romName, p1Hp: prevP1, p2Hp: prevP2 });
            emitArenaEvent("match_exited", { rom: latestState.romName, prevP1Hp: prevP1, prevP2Hp: prevP2 });
          } else if (latestState.inMatch) {
            const d1 = latestState.p1Hp - prevP1;
            const d2 = latestState.p2Hp - prevP2;
            if (Math.abs(d1) >= 8 || Math.abs(d2) >= 8) {
              appendMatchLog({ event: "hp_swing", p1Hp: latestState.p1Hp, p2Hp: latestState.p2Hp, distance: latestState.distance });
            }
            if (Math.abs(d1) >= 14 || Math.abs(d2) >= 14) {
              if (sessionDossier.consolidation) sessionDossier.consolidation.swingsSince = (sessionDossier.consolidation.swingsSince || 0) + 1;
              emitArenaEvent("big_swing", {
                p1Hp: latestState.p1Hp,
                p2Hp: latestState.p2Hp,
                d1,
                d2,
                distance: latestState.distance
              });
            }
          }
        }
        persistLiveState();
      } else if (msg.kind === "round_end" && msg.payload) {
        if (!isAcceptedTabMessage(msg)) return;
        const { winner, p1Hp, p2Hp, p1Stats, p1ActiveInSession, cpuOpponent, matchMode } = msg.payload;
        const totalP1Inputs =
          (p1Stats?.punches || 0) +
          (p1Stats?.kicks || 0) +
          (p1Stats?.blocks || 0) +
          (p1Stats?.jumps || 0) +
          (p1Stats?.runs || 0);
        // Guard against Attract-Mode CPU-vs-CPU demo fights polluting rivalry score!
        if (p1ActiveInSession === false && totalP1Inputs === 0) return;

        // Arcade Tower CPU rounds (e.g. AI 2P vs CPU Sektor) are logged & broadcast,
        // but NEVER pollute the personal Player 1 vs Partner AI rivalry series score!
        const isTowerCpu = Boolean(cpuOpponent || matchMode === "TOWER_P2_VS_CPU");
        if (!isTowerCpu) {
          sessionDossier.roundsPlayed++;
          if (winner === "p1") sessionDossier.seriesScore.p1++;
          else if (winner === "p2") sessionDossier.seriesScore.p2++;
          else sessionDossier.seriesScore.draws++;

          if (p1Stats) {
            const om = sessionDossier.opponentModel;
            om.totalPunches += p1Stats.punches || 0;
            om.totalKicks += p1Stats.kicks || 0;
            om.totalBlocks += p1Stats.blocks || 0;
            om.totalJumps += p1Stats.jumps || 0;
            om.totalRuns += p1Stats.runs || 0;
            const denom = om.totalPunches + om.totalKicks + om.totalBlocks + om.totalJumps;
            om.avgBlockRatio = denom > 0 ? Number((om.totalBlocks / denom).toFixed(2)) : 0;
          }
        }

        if (!sessionDossier.consolidation) sessionDossier.consolidation = createEmptyConsolidation();
        sessionDossier.consolidation.roundsSince = (sessionDossier.consolidation.roundsSince || 0) + 1;

        const winLabel = isTowerCpu
          ? winner === "p2"
            ? `${sessionDossier.partnerName} beat Arcade CPU (${p2Hp}% vs ${p1Hp}%)`
            : `Arcade CPU beat ${sessionDossier.partnerName} (${p1Hp}% vs ${p2Hp}%)`
          : winner === "p1"
          ? `${sessionDossier.playerName} won round #${sessionDossier.roundsPlayed} (${p1Hp}% vs ${p2Hp}%)`
          : winner === "p2"
          ? `${sessionDossier.partnerName} won round #${sessionDossier.roundsPlayed} (${p2Hp}% vs ${p1Hp}%)`
          : `Draw on round #${sessionDossier.roundsPlayed}`;
        addDossierHighlight(winLabel);
        persistDossier();
        appendMatchLog({ event: "round_end", winner, p1Hp, p2Hp, cpuOpponent: isTowerCpu, matchMode: matchMode || null, seriesScore: sessionDossier.seriesScore });
        emitArenaEvent("round_end", {
          winner,
          p1Hp,
          p2Hp,
          cpuOpponent: isTowerCpu,
          matchMode: matchMode || null,
          seriesScore: sessionDossier.seriesScore,
          consolidation: getConsolidationStatus()
        });
        maybeEmitConsolidationReady();
        broadcastMessage({ kind: "dossier", payload: sessionDossier });
      } else if (msg.kind === "gambit_event" && msg.payload) {
        if (latestState.p1ActiveInSession === false) return;
        const ev = msg.payload;
        if (ev.type === "armed") {
          sessionDossier.gambitStats.armed++;
          persistDossier();
        } else if (ev.type === "resolved" && ev.result) {
          const r = ev.result;
          if (r.outcome === "HIT") sessionDossier.gambitStats.hits++;
          else if (r.outcome === "PUNISHED") sessionDossier.gambitStats.punished++;
          else sessionDossier.gambitStats.whiffed++;
          sessionDossier.gambitStats.recent.push(r);
          if (sessionDossier.gambitStats.recent.length > 10) sessionDossier.gambitStats.recent.shift();

          if (!sessionDossier.consolidation) sessionDossier.consolidation = createEmptyConsolidation();
          sessionDossier.consolidation.gambitsSince = (sessionDossier.consolidation.gambitsSince || 0) + 1;
          const gb = sessionDossier.consolidation.gambitBreakdown;
          if (!gb[r.id]) gb[r.id] = { hit: 0, punished: 0, whiffed: 0 };
          if (r.outcome === "HIT") gb[r.id].hit++;
          else if (r.outcome === "PUNISHED") gb[r.id].punished++;
          else gb[r.id].whiffed++;

          addDossierHighlight(`Gambit ${r.id} -> ${r.outcome} (+${r.dmgDealt}/-${r.dmgTaken} HP)`);
          persistDossier();
          appendMatchLog({ event: "gambit_resolved", result: r });
          emitArenaEvent("gambit_resolved", { result: r, p1Hp: latestTelemetry.p1Hp, p2Hp: latestTelemetry.p2Hp });
          maybeEmitConsolidationReady();
        }
      } else if (msg.kind === "telemetry" && msg.payload) {
        if (!isAcceptedTabMessage(msg)) return;
        const prevLastSpec = (latestTelemetry.p1SpecialsSeen || []).at(-1);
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
        const curLastSpec = (latestTelemetry.p1SpecialsSeen || []).at(-1);
        if (curLastSpec && (!prevLastSpec || curLastSpec.name !== prevLastSpec.name || curLastSpec.at !== prevLastSpec.at)) {
          const om = sessionDossier.opponentModel;
          om.specialCounts[curLastSpec.name] = (om.specialCounts[curLastSpec.name] || 0) + 1;
          if (sessionDossier.consolidation) sessionDossier.consolidation.p1SpecialsSince = (sessionDossier.consolidation.p1SpecialsSince || 0) + 1;
          persistDossier();
          appendMatchLog({ event: "p1_special", special: curLastSpec, p1Hp: latestTelemetry.p1Hp, p2Hp: latestTelemetry.p2Hp });
          emitArenaEvent("p1_special", { special: curLastSpec, p1Hp: latestTelemetry.p1Hp, p2Hp: latestTelemetry.p2Hp });
        }
        persistTelemetry();
      } else if (msg.kind === "arena_event" && msg.eventType) {
        const evType = String(msg.eventType).slice(0, 48);
        const evPayload = msg.payload && typeof msg.payload === "object" ? msg.payload : {};
        appendMatchLog({ event: evType, ...evPayload });
        emitArenaEvent(evType, evPayload);
      } else if (msg.kind === "frame" && typeof msg.dataUrl === "string") {
        if (!isAcceptedTabMessage(msg)) return;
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
  persistRivalryMemoryMd();
  const ips = getLanIps();
  const cores = getInstalledCores();
  console.log(`\n🕹️  RETRO AI ARENA ONLINE!`);
  console.log(`   PC:    http://localhost:${PORT}`);
  for (const { iface, ip } of ips) {
    console.log(`   Phone: http://${ip}:${PORT}  (${iface})`);
  }
  console.log(`   Cores: Sega MD=${cores.md ? "OK" : "MISSING"} | PlayStation 1=${cores.psx ? "OK" : "MISSING"}`);
  console.log(`   Persona: ${loadLocalPersona() ? "LOCAL PACK LOADED" : "DEFAULT PUBLIC"}`);
  console.log(`   ROMs:  ${ROMS_DIR}`);
  console.log(`   BIOS:  ${BIOS_DIR} (optional for PS1; built-in HLE works without BIOS)`);
  console.log(`   Live:  ${LIVE_DIR}\n`);
});
