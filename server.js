const http = require("http");
const fs = require("fs");
const path = require("path");
const { WebSocketServer } = require("ws");

const {
  MIME_TYPES,
  ALL_ROM_EXTS,
  loadEnvFile,
  getLanIps,
  getInstalledCores,
  listLocalRoms,
  listBiosFiles
} = require("./server/roms");
const { DossierStore } = require("./server/dossier_store");
const { ArenaEventBus, classifyPlayerChatRoute } = require("./server/event_bus");
const { queryCortex } = require("./server/cortex_proxy");
const { VoiceBridge } = require("./server/voice_bridge");

const PORT = Number(process.env.PORT || 8765);
const HOST = process.env.HOST || "0.0.0.0";

const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, "public");
const ROMS_DIR = path.join(ROOT_DIR, "roms");
const BIOS_DIR = path.join(ROOT_DIR, "bios");
const LIVE_DIR = path.join(ROOT_DIR, "live_state");
const HISTORY_DIR = path.join(LIVE_DIR, "match_history");
const LOCAL_PERSONA_DIR = path.join(ROOT_DIR, "local_persona");
const CORES_DIR = path.join(PUBLIC_DIR, "cores");

fs.mkdirSync(ROMS_DIR, { recursive: true });
fs.mkdirSync(BIOS_DIR, { recursive: true });
loadEnvFile(ROOT_DIR);

const dossierStore = new DossierStore({
  liveDir: LIVE_DIR,
  historyDir: HISTORY_DIR,
  localPersonaDir: LOCAL_PERSONA_DIR
});
const voiceBridge = new VoiceBridge({ rootDir: ROOT_DIR });

const wsClients = new Set();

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

const eventBus = new ArenaEventBus({
  onAgentStatusBroadcast: (status) => {
    broadcastMessage({ kind: "agent_status", ...status });
  }
});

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
  ramActive: false,
  ramScreen: null,
  matchMode: null,
  p1Human: null,
  p2Human: null,
  winnerStays: null,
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

let activeTabId = null;
let activeTabUpdatedAt = 0;
let lastEmittedSpecialKey = "";
let lastEmittedSpecialMs = 0;
let activePolicyPayload = null;
const POLICY_JS_FILE = path.join(LIVE_DIR, "fight_policy.js");
const POLICY_JSON_FILE = path.join(LIVE_DIR, "fight_policy.json");

function parsePolicySourceMetadata(rawCode, overrides = {}) {
  const code = String(rawCode || "").trim();
  const meta = {
    name: overrides.name || "",
    intent: overrides.intent || "",
    fighter: overrides.fighter || null,
    secret: overrides.secret !== undefined ? Boolean(overrides.secret) : true,
    ttlRounds: overrides.ttlRounds !== undefined ? Number(overrides.ttlRounds) : null
  };
  const headerLines = code.split(/\r?\n/).slice(0, 12);
  for (const line of headerLines) {
    const m = line.match(/^\s*\/\/\s*@(\w+)\s+(.+?)\s*$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (key === "name" && !meta.name) meta.name = val;
    else if (key === "intent" && !meta.intent) meta.intent = val;
    else if (key === "fighter" && !meta.fighter) meta.fighter = val.toLowerCase();
    else if (key === "secret" && overrides.secret === undefined) meta.secret = val.toLowerCase() !== "false";
    else if ((key === "ttl" || key === "ttlrounds") && meta.ttlRounds === null) {
      const n = Number(val);
      if (Number.isFinite(n) && n > 0) meta.ttlRounds = n;
    }
  }
  return {
    id: overrides.id || `pol_${Date.now()}`,
    name: (meta.name || "Freehand Policy").slice(0, 80),
    intent: (meta.intent || "").slice(0, 320),
    fighter: meta.fighter || null,
    secret: Boolean(meta.secret),
    ttlRounds: Number.isFinite(meta.ttlRounds) && meta.ttlRounds > 0 ? Math.round(meta.ttlRounds) : null,
    code,
    updatedAt: new Date().toISOString()
  };
}

function applyActivePolicy(spec, { say = "" } = {}) {
  if (!spec || !spec.code || !String(spec.code).trim()) {
    return clearActivePolicy({ say });
  }
  activePolicyPayload = parsePolicySourceMetadata(spec.code, spec);
  eventBus.updateCortexBoard({
    activePolicy: {
      active: true,
      id: activePolicyPayload.id,
      name: activePolicyPayload.name,
      intent: activePolicyPayload.intent || null,
      fighter: activePolicyPayload.fighter,
      secret: activePolicyPayload.secret,
      ttlRounds: activePolicyPayload.ttlRounds,
      updatedAt: activePolicyPayload.updatedAt
    }
  });
  const cmd = { type: "set_policy", ...activePolicyPayload };
  if (say) cmd.say = String(say);
  const delivered = broadcastCommand(cmd);
  dossierStore.appendMatchLog({
    event: "policy_armed",
    id: activePolicyPayload.id,
    name: activePolicyPayload.name,
    fighter: activePolicyPayload.fighter,
    secret: activePolicyPayload.secret
  });
  return { ok: true, delivered, policy: activePolicyPayload };
}

function clearActivePolicy({ say = "" } = {}) {
  activePolicyPayload = null;
  eventBus.updateCortexBoard({ activePolicy: null });
  const cmd = { type: "clear_policy" };
  if (say) cmd.say = String(say);
  const delivered = broadcastCommand(cmd);
  dossierStore.appendMatchLog({ event: "policy_cleared" });
  return { ok: true, delivered, policy: null };
}

function loadPolicyFromDiskFile(filePath) {
  try {
    if (!fs.existsSync(filePath)) {
      if (activePolicyPayload?.sourceFile === filePath) clearActivePolicy();
      return;
    }
    const raw = fs.readFileSync(filePath, "utf8").trim();
    if (!raw) {
      if (activePolicyPayload?.sourceFile === filePath) clearActivePolicy();
      return;
    }
    let spec;
    if (filePath.endsWith(".json")) {
      spec = JSON.parse(raw);
    } else {
      spec = { code: raw };
    }
    spec.sourceFile = filePath;
    if (activePolicyPayload && activePolicyPayload.code === String(spec.code || "").trim()) return;
    applyActivePolicy(spec);
    if (activePolicyPayload) activePolicyPayload.sourceFile = filePath;
  } catch (err) {
    dossierStore.appendMatchLog({ event: "policy_file_error", file: path.basename(filePath), error: err.message });
  }
}

let policyWatchDebounce = null;
try {
  fs.mkdirSync(LIVE_DIR, { recursive: true });
  fs.watch(LIVE_DIR, (evType, filename) => {
    if (!filename) return;
    const low = String(filename).toLowerCase();
    if (low !== "fight_policy.js" && low !== "fight_policy.json") return;
    const full = path.join(LIVE_DIR, filename);
    if (policyWatchDebounce) clearTimeout(policyWatchDebounce);
    policyWatchDebounce = setTimeout(() => {
      policyWatchDebounce = null;
      loadPolicyFromDiskFile(full);
    }, 220);
  });
} catch {
  // fs.watch optional fallback; POST /api/policy still works everywhere
}

// Strict Single-Active-Tab Lock:
// Hidden/background tabs NEVER overwrite live match state, telemetry, or frames!
// Prevents multi-tab stomping storms (e.g. a forgotten verifier tab overwriting active fights).
function isAcceptedTabMessage(msg, ws = null) {
  const tabId = msg?.payload?.tabId || msg?.tabId || null;
  const hidden = Boolean(msg?.payload?.documentHidden);
  const now = Date.now();
  if (ws && tabId) ws._tabId = tabId;
  if (hidden) return false;
  if (!tabId) return true;

  const hasRealInput = Boolean(msg?.payload?.p1ActiveInSession);
  if (!activeTabId || activeTabId === tabId) {
    activeTabId = tabId;
    activeTabUpdatedAt = now;
    return true;
  }
  // Allow a newly active visible tab with real P1 input (or after 4s silence from previous tab) to take ownership cleanly
  if (hasRealInput || now - activeTabUpdatedAt > 4000) {
    activeTabId = tabId;
    activeTabUpdatedAt = now;
    return true;
  }
  return false;
}

function maybeEmitConsolidationReady() {
  const status = dossierStore.getConsolidationStatus();
  if (status.ready && !dossierStore.dossier.consolidation.notifiedForCycle) {
    dossierStore.dossier.consolidation.notifiedForCycle = true;
    dossierStore.persistDossier();
    eventBus.emit("consolidation_ready", {
      telemetryLoadPct: status.telemetryLoadPct,
      roundsSince: status.roundsSince,
      gambitsSince: status.gambitsSince,
      swingsSince: status.swingsSince,
      gambitBreakdown: status.gambitBreakdown,
      seriesScore: dossierStore.dossier.seriesScore,
      opponentModel: dossierStore.dossier.opponentModel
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
    p2AvailableSpecials: Array.isArray(latestState.p2AvailableSpecials) ? latestState.p2AvailableSpecials : [],
    pendingFighter: latestState.pendingFighter || null,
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
    winnerStays: latestState.winnerStays ?? null,
    holdStillActive: Boolean(latestState.holdStillActive),
    p1ActiveInSession: Boolean(latestState.p1ActiveInSession),
    policy: latestState.policy || (activePolicyPayload
      ? {
          active: true,
          id: activePolicyPayload.id,
          name: activePolicyPayload.name,
          secret: activePolicyPayload.secret,
          fighter: activePolicyPayload.fighter,
          lastError: null
        }
      : null),
    telemetryLoadPct: dossierStore.getConsolidationStatus().telemetryLoadPct,
    frameAgeSec,
    stateAgeSec
  };
}

function buildCompactTelemetry() {
  return {
    round: latestTelemetry.round,
    roundSec: latestTelemetry.roundSec,
    p1Hp: latestTelemetry.p1Hp,
    p2Hp: latestTelemetry.p2Hp,
    hpLeadP2: latestTelemetry.hpLeadP2,
    distance: latestTelemetry.distance,
    cornered: latestTelemetry.cornered,
    p1BlockingNow: latestTelemetry.p1BlockingNow,
    p1Habits10s: latestTelemetry.p1Habits10s,
    p1Stats: latestTelemetry.p1Stats,
    p1RecentSpecials: (latestTelemetry.p1SpecialsSeen || []).slice(-4),
    p2ActiveGambit: latestTelemetry.p2ActiveGambit,
    p2RecentGambits: (latestTelemetry.p2GambitHistory || []).slice(-3)
  };
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(body);
}

function readRawBody(req, maxBytes = 10 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error("Audio payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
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

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const pathname = decodeURIComponent(reqUrl.pathname);

  if (req.method === "GET" && pathname === "/api/info") {
    const agentStatus = eventBus.getAgentStatus();
    return sendJson(res, 200, {
      name: "Retro AI Arena",
      version: "25.0",
      port: PORT,
      lanIps: getLanIps(),
      wsClients: wsClients.size,
      cores: getInstalledCores(CORES_DIR),
      biosFiles: listBiosFiles(BIOS_DIR),
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY),
      openaiCompatConfigured: Boolean(process.env.CORTEX_OPENAI_URL),
      voice: voiceBridge.getStatus(),
      localPersonaLoaded: Boolean(dossierStore.loadLocalPersona()),
      romsCount: listLocalRoms(ROMS_DIR).length,
      agentActive: agentStatus.agentActive,
      agentStatus
    });
  }

  if (req.method === "GET" && pathname === "/api/roms") {
    return sendJson(res, 200, {
      roms: listLocalRoms(ROMS_DIR),
      bios: listBiosFiles(BIOS_DIR)
    });
  }

  if (req.method === "GET" && pathname === "/api/state") {
    const nowMs = Date.now();
    const agentStatus = eventBus.getAgentStatus(nowMs);
    return sendJson(res, 200, {
      ...latestState,
      serverNowIso: new Date(nowMs).toISOString(),
      serverNowMs: nowMs,
      liveNow: buildLiveNowSnapshot(nowMs),
      wsClients: wsClients.size,
      hasFrame: Boolean(latestFrameBuffer),
      frameUpdatedAt: latestFrameUpdatedAt,
      eventSeq: eventBus.seq,
      stateVersion: dossierStore.stateVersion,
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
      eventSeq: eventBus.seq,
      seriesScore: dossierStore.dossier.seriesScore
    });
  }

  if (req.method === "GET" && pathname === "/api/dossier") {
    return sendJson(res, 200, {
      ...dossierStore.dossier,
      stateVersion: dossierStore.stateVersion,
      consolidation: dossierStore.getConsolidationStatus(),
      reflexTuning: dossierStore.reflexTuning
    });
  }

  // Corpus Callosum: Shared Cortex Board & Unified Recent Chat
  if (req.method === "GET" && pathname === "/api/cortex/board") {
    const nowMs = Date.now();
    return sendJson(res, 200, {
      ok: true,
      cortexBoard: eventBus.getCortexBoardSnapshot(nowMs),
      recentChat: eventBus.getRecentChatSnapshot(nowMs, 16),
      liveNow: buildLiveNowSnapshot(nowMs)
    });
  }

  if (req.method === "POST" && pathname === "/api/cortex/board") {
    try {
      eventBus.noteAgentActivity();
      const body = await readJsonBody(req);
      const updated = eventBus.updateCortexBoard(body);
      return sendJson(res, 200, { ok: true, cortexBoard: updated });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (req.method === "GET" && pathname === "/api/reflex/tuning") {
    return sendJson(res, 200, { ok: true, tuning: dossierStore.reflexTuning });
  }

  if (req.method === "POST" && pathname === "/api/reflex/tuning") {
    try {
      const body = await readJsonBody(req);
      const updated = dossierStore.saveReflexTuning(body.tuning || body);
      const delivered = broadcastCommand({ type: "tune_reflex", tuning: updated });
      dossierStore.appendMatchLog({ event: "reflex_tuned", tuning: updated });
      return sendJson(res, 200, { ok: true, delivered, tuning: updated });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (req.method === "POST" && pathname === "/api/consolidation/done") {
    const consolidation = dossierStore.resetConsolidation();
    dossierStore.appendMatchLog({ event: "consolidation_done" });
    return sendJson(res, 200, { ok: true, consolidation });
  }

  // Live Player 1 -> AI Partner Arena Chat with 0ms direct routing to Prefrontal for deep/question messages!
  if (req.method === "POST" && pathname === "/api/chat") {
    try {
      const body = await readJsonBody(req);
      const text = String(body.text || "").trim().slice(0, 420);
      if (!text) return sendJson(res, 400, { ok: false, error: "Empty chat message" });
      const sender = String(body.sender || latestState.playerName || "Player 1").slice(0, 32);
      const route = classifyPlayerChatRoute(text);
      const ev = eventBus.emit("player_chat", {
        sender,
        text,
        autoRoutedToPrefrontal: route.directPrefrontal,
        p1Hp: latestTelemetry.p1Hp,
        p2Hp: latestTelemetry.p2Hp,
        phase: latestState.phase,
        ramScreen: latestState.ramScreen || null,
        matchMode: latestState.matchMode || null
      });
      eventBus.recordChat({
        sender,
        source: "player",
        text,
        seq: ev.seq,
        fighters: { p1: latestState.p1Fighter, p2: latestState.p2Fighter },
        phase: latestState.phase,
        ramScreen: latestState.ramScreen
      });
      dossierStore.appendMatchLog({
        event: "player_chat",
        seq: ev.seq,
        sender,
        text,
        phase: latestState.phase,
        autoRouted: route.directPrefrontal
      });
      if (route.directPrefrontal) {
        eventBus.cortexBoard.pendingEscalationSeq = ev.seq;
        const escEv = eventBus.emit("escalate_chat", {
          origSeq: ev.seq,
          sender,
          text,
          reason: route.reason,
          autoRouted: true,
          phase: latestState.phase,
          ramScreen: latestState.ramScreen || null,
          matchMode: latestState.matchMode || null
        });
        dossierStore.appendMatchLog({ event: "escalate_chat", origSeq: ev.seq, text, reason: route.reason, autoRouted: true, seq: escEv.seq });
      }
      broadcastMessage({ kind: "player_chat", sender, text, ts: ev.ts, sourceTabId: body.tabId || null });
      return sendJson(res, 200, { ok: true, event: ev, autoRouted: route.directPrefrontal, liveNow: buildLiveNowSnapshot() });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  // Dual-Brain Chat Triage
  if (req.method === "POST" && pathname === "/api/chat/triage") {
    try {
      eventBus.noteAgentActivity();
      const body = await readJsonBody(req);
      const action = String(body.action || "escalate").toLowerCase();
      const origSeq = Number(body.seq || 0);
      const origEv = eventBus.recentEvents.find((e) => e.seq === origSeq && e.type === "player_chat") || null;
      if (action === "escalate") {
        // Avoid duplicate escalate_chat when server already auto-routed this seq directly in 0ms!
        if (origSeq && eventBus.recentEvents.some((e) => e.type === "escalate_chat" && e.origSeq === origSeq)) {
          return sendJson(res, 200, { ok: true, action: "already_escalated", origSeq });
        }
        eventBus.cortexBoard.pendingEscalationSeq = origSeq || null;
        const ev = eventBus.emit("escalate_chat", {
          origSeq,
          sender: body.sender || origEv?.sender || latestState.playerName || "Player 1",
          text: String(body.text || origEv?.text || "").slice(0, 320),
          reason: String(body.reason || "needs_deep_reasoning").slice(0, 140),
          phase: latestState.phase,
          ramScreen: latestState.ramScreen || null,
          matchMode: latestState.matchMode || null
        });
        dossierStore.appendMatchLog({ event: "escalate_chat", origSeq, text: ev.text, reason: ev.reason });
        return sendJson(res, 200, { ok: true, action: "escalate", event: ev });
      }
      dossierStore.appendMatchLog({ event: "chat_handled_fast", origSeq, handledBy: body.handledBy || "fast_pilot" });
      return sendJson(res, 200, { ok: true, action: "handled", origSeq });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (req.method === "POST" && pathname === "/api/dossier/reset") {
    const dossier = dossierStore.resetDossier({
      romName: latestState.romName,
      playerName: latestState.playerName,
      partnerName: latestState.partnerName
    });
    broadcastMessage({ kind: "dossier", payload: dossier });
    return sendJson(res, 200, { ok: true, dossier });
  }

  if (req.method === "POST" && pathname === "/api/dossier/note") {
    try {
      const body = await readJsonBody(req);
      const notesCount = dossierStore.addNote(body.note);
      return sendJson(res, 200, { ok: true, notesCount });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (req.method === "GET" && pathname === "/api/persona") {
    const p = dossierStore.loadLocalPersona();
    return sendJson(res, 200, p ? { loaded: true, ...p } : { loaded: false });
  }

  // Event-driven long-poll endpoint with Corpus Callosum (recentChat + cortexBoard) & Delta Compaction!
  if (req.method === "GET" && pathname === "/api/events/wait") {
    const since = Math.max(0, Number(reqUrl.searchParams.get("since") || 0));
    const timeoutSec = Math.min(45, Math.max(1, Number(reqUrl.searchParams.get("timeout") || 20)));
    const role = (reqUrl.searchParams.get("role") || "agent").toLowerCase();
    const compact = reqUrl.searchParams.get("compact") === "1" || role === "fast" || role === "fast_pilot";
    const knownStateVer = Number(reqUrl.searchParams.get("knownStateVer") || 0);
    const typesParam = (reqUrl.searchParams.get("types") || "").trim();
    const types = typesParam
      ? new Set(typesParam.split(",").map((s) => s.trim()).filter(Boolean))
      : null;

    const result = await eventBus.wait({ since, types, timeoutMs: timeoutSec * 1000, role, req });
    if (res.writableEnded || req.destroyed) return;
    const nowMs = Date.now();
    const groundedEvents = result.events.map((e) => {
      const evMs = e.tsMs || Date.parse(e.ts) || nowMs;
      const ageMs = Math.max(0, nowMs - evMs);
      return { ...e, ageMs, ageSec: Number((ageMs / 1000).toFixed(2)) };
    });

    const stateChanged = !knownStateVer || knownStateVer !== dossierStore.stateVersion;
    const payload = {
      woke: result.woke,
      seq: eventBus.seq,
      stateVersion: dossierStore.stateVersion,
      serverNowIso: new Date(nowMs).toISOString(),
      serverNowMs: nowMs,
      liveNow: buildLiveNowSnapshot(nowMs),
      events: groundedEvents,
      recentChat: eventBus.getRecentChatSnapshot(nowMs, compact ? 10 : 14),
      cortexBoard: eventBus.getCortexBoardSnapshot(nowMs),
      matchScore: dossierStore.dossier.matchScore || { p1: 0, p2: 0 },
      matchesPlayed: dossierStore.dossier.matchesPlayed || 0,
      currentSet: dossierStore.dossier.currentSet || { p1: 0, p2: 0 },
      seriesScore: dossierStore.dossier.seriesScore
    };

    if (compact) {
      payload.telemetry = buildCompactTelemetry();
      if (stateChanged) {
        payload.consolidation = dossierStore.getConsolidationStatus();
      }
    } else {
      payload.telemetry = buildCompactTelemetry();
      if (stateChanged) {
        payload.opponentModel = dossierStore.dossier.opponentModel;
        payload.gambitStats = dossierStore.dossier.gambitStats;
        payload.fighterStats = dossierStore.dossier.fighterStats;
        payload.consolidation = dossierStore.getConsolidationStatus();
        payload.reflexTuning = dossierStore.reflexTuning;
      } else {
        payload.stateUnchanged = true;
      }
    }
    return sendJson(res, 200, payload);
  }

  if (req.method === "GET" && pathname === "/api/voice/status") {
    return sendJson(res, 200, voiceBridge.getStatus());
  }

  if (req.method === "POST" && pathname === "/api/stt/warmup") {
    try {
      voiceBridge.ensureSttWorker().catch(() => {});
      return sendJson(res, 200, { ok: true, status: voiceBridge.getStatus() });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  }

  if (req.method === "POST" && pathname === "/api/stt") {
    try {
      const ct = String(req.headers["content-type"] || "audio/webm").toLowerCase();
      let audioBuf;
      let mimeType = ct;
      let language = reqUrl.searchParams.get("lang") || "auto";
      let prompt = "";

      if (ct.includes("application/json")) {
        const body = await readJsonBody(req, 12 * 1024 * 1024);
        if (!body.audioBase64) return sendJson(res, 400, { ok: false, error: "Missing audioBase64" });
        audioBuf = Buffer.from(String(body.audioBase64), "base64");
        mimeType = body.mimeType || "audio/webm";
        language = body.language || language;
        prompt = body.prompt || "";
      } else {
        audioBuf = await readRawBody(req, 10 * 1024 * 1024);
      }

      const result = await voiceBridge.transcribeBuffer(audioBuf, { mimeType, language, prompt });
      return sendJson(res, 200, result);
    } catch (err) {
      return sendJson(res, 503, { ok: false, error: err.message });
    }
  }

  if (req.method === "POST" && pathname === "/api/tts") {
    try {
      const body = await readJsonBody(req);
      const out = await voiceBridge.synthesizeGeminiTts({
        text: body.text || "",
        lang: body.lang || "ru",
        voice: body.voice || "",
        model: body.model || "",
        stylePrompt: body.stylePrompt || "",
        apiKey: body.apiKey || ""
      });
      res.writeHead(200, {
        "Content-Type": "audio/wav",
        "Cache-Control": "no-store",
        "X-TTS-Model": out.model,
        "X-TTS-Voice": out.voice,
        "X-TTS-Cached": out.cached ? "1" : "0"
      });
      return res.end(out.wav);
    } catch (err) {
      return sendJson(res, err.statusCode || 500, { ok: false, error: err.message });
    }
  }

  if (req.method === "POST" && pathname === "/api/callout") {
    try {
      const body = await readJsonBody(req);
      const ev = eventBus.emit("callout", {
        message: String(body.message || "Player pinged AI partner!").slice(0, 200),
        p1Hp: latestTelemetry.p1Hp,
        p2Hp: latestTelemetry.p2Hp
      });
      dossierStore.appendMatchLog({ event: "callout", message: ev.message });
      return sendJson(res, 200, { ok: true, event: ev });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (req.method === "GET" && pathname === "/api/frame.png") {
    if (!latestFrameBuffer) {
      return sendJson(res, 404, { error: "No frame captured yet. Launch a game in browser first." });
    }
    res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "no-store" });
    return res.end(latestFrameBuffer);
  }

  if (req.method === "GET" && pathname === "/api/log") {
    const limit = Math.min(200, Math.max(10, Number(reqUrl.searchParams.get("limit") || 60)));
    return sendJson(res, 200, { entries: dossierStore.readRecentMatchLog(limit) });
  }

  if (req.method === "POST" && pathname === "/api/match/summary") {
    try {
      const body = await readJsonBody(req);
      const saved = dossierStore.saveMatchSummary({
        latestState,
        summary: body.summary || "",
        consolidate: Boolean(body.consolidate)
      });
      return sendJson(res, 200, { ok: true, ...saved });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  // Freehand Programmable Cerebellum Policy endpoints (hot-loads pure JS decide() into Tier 0)
  if (req.method === "GET" && pathname === "/api/policy") {
    return sendJson(res, 200, {
      active: Boolean(activePolicyPayload),
      policy: activePolicyPayload,
      runtime: latestState.policy || null,
      liveNow: buildLiveNowSnapshot()
    });
  }

  if (req.method === "DELETE" && pathname === "/api/policy") {
    eventBus.noteAgentActivity();
    const resObj = clearActivePolicy();
    return sendJson(res, 200, { ...resObj, liveNow: buildLiveNowSnapshot() });
  }

  if (req.method === "POST" && pathname === "/api/policy") {
    try {
      eventBus.noteAgentActivity();
      const body = await readJsonBody(req);
      if (body.clear) {
        const resObj = clearActivePolicy({ say: body.say || "" });
        return sendJson(res, 200, { ...resObj, liveNow: buildLiveNowSnapshot() });
      }
      if (!body.code || !String(body.code).trim()) {
        return sendJson(res, 400, { ok: false, error: "Missing 'code' string for policy" });
      }
      const resObj = applyActivePolicy(body, { say: body.say || "" });
      if (body.persistFile) {
        fs.writeFileSync(POLICY_JS_FILE, String(body.code), "utf8");
      }
      return sendJson(res, 200, {
        ok: true,
        delivered: resObj.delivered,
        policy: {
          id: resObj.policy.id,
          name: resObj.policy.name,
          intent: resObj.policy.intent,
          fighter: resObj.policy.fighter,
          secret: resObj.policy.secret,
          ttlRounds: resObj.policy.ttlRounds
        },
        liveNow: buildLiveNowSnapshot()
      });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  // Local Agent Bridge command endpoint with Anti-Echo gate & Corpus Callosum logging
  if (req.method === "POST" && (pathname === "/api/partner/command" || pathname === "/api/tiger/command")) {
    try {
      eventBus.noteAgentActivity();
      const cmd = await readJsonBody(req);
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

      if (cmd.type === "say" && cmd.text) {
        const source = String(cmd.source || "agent").toLowerCase();
        const gate = eventBus.evaluateSayGate({
          text: cmd.text,
          source,
          topic: cmd.topic || null,
          ifNotSpokenSinceSec: cmd.ifNotSpokenSinceSec ?? null,
          replyToSeq: cmd.replyToSeq || null,
          force: Boolean(cmd.force)
        });
        if (!gate.allowed) {
          dossierStore.appendMatchLog({
            event: "say_blocked_anti_echo",
            source,
            reason: gate.reason,
            spokenBy: gate.spokenBy,
            ageSec: gate.ageSec,
            text: String(cmd.text).slice(0, 120)
          });
          return sendJson(res, 200, {
            ok: true,
            skipped: "anti_echo",
            gate,
            recentChat: eventBus.getRecentChatSnapshot(Date.now(), 8),
            liveNow: buildLiveNowSnapshot()
          });
        }
        eventBus.recordChat({
          sender: latestState.partnerName || "Partner AI",
          source,
          text: cmd.text,
          topic: cmd.topic || null,
          replyToSeq: cmd.replyToSeq || null,
          fighters: { p1: latestState.p1Fighter, p2: latestState.p2Fighter },
          phase: latestState.phase,
          ramScreen: latestState.ramScreen
        });
        if (cmd.boardPatch) eventBus.updateCortexBoard(cmd.boardPatch);
      }

      const delivered = broadcastCommand(cmd);
      dossierStore.appendMatchLog({ event: "partner_command", cmd, p1Hp: latestState.p1Hp, p2Hp: latestState.p2Hp });
      if (cmd.type === "say" && cmd.text) {
        latestState.lastTaunt = cmd.text;
        dossierStore.persistLiveState(latestState);
      } else if (cmd.type === "set_fighters") {
        if (cmd.p1) latestState.p1Fighter = String(cmd.p1);
        if (cmd.p2) latestState.p2Fighter = String(cmd.p2);
        dossierStore.persistLiveState(latestState);
      } else if (cmd.type === "tune_reflex" && cmd.tuning) {
        dossierStore.saveReflexTuning(cmd.tuning);
      }
      return sendJson(res, 200, {
        ok: true,
        delivered,
        cmd,
        recentChat: cmd.type === "say" ? eventBus.getRecentChatSnapshot(Date.now(), 6) : undefined,
        liveNow: buildLiveNowSnapshot()
      });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (req.method === "POST" && (pathname === "/api/partner/cortex" || pathname === "/api/tiger/cortex")) {
    try {
      const body = await readJsonBody(req);
      const result = await queryCortex(body, { dossierStore });
      return sendJson(res, 200, result);
    } catch (err) {
      return sendJson(res, 400, { mode: "local", error: err.message });
    }
  }

  // Serve user-provided ROM files from ./roms/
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
  dossierStore.persistLiveState(latestState);

  ws.send(JSON.stringify({ kind: "hello", message: "Local Agent Bridge Connected" }));
  ws.send(JSON.stringify({ kind: "dossier", payload: dossierStore.dossier }));
  ws.send(JSON.stringify({ kind: "command", type: "tune_reflex", tuning: dossierStore.reflexTuning }));
  if (activePolicyPayload) {
    ws.send(JSON.stringify({ kind: "command", type: "set_policy", ...activePolicyPayload }));
  }
  ws.send(JSON.stringify({ kind: "agent_status", ...eventBus.getAgentStatus() }));

  ws.on("message", (raw) => {
    try {
      const msg = JSON.parse(raw.toString("utf8"));
      if (msg.kind === "state" && msg.payload) {
        if (!isAcceptedTabMessage(msg, ws)) return;
        const prevInMatch = latestState.inMatch;
        const prevP1 = latestState.p1Hp;
        const prevP2 = latestState.p2Hp;
        latestState = {
          ...latestState,
          ...msg.payload,
          connected: true,
          updatedAt: new Date().toISOString()
        };
        if (latestState.romName) dossierStore.dossier.romName = latestState.romName;
        if (latestState.playerName) dossierStore.dossier.playerName = latestState.playerName;
        if (latestState.partnerName) dossierStore.dossier.partnerName = latestState.partnerName;

        if (latestState.p1ActiveInSession !== false) {
          if (!prevInMatch && latestState.inMatch) {
            dossierStore.appendMatchLog({
              event: "match_started",
              rom: latestState.romName,
              p1Hp: latestState.p1Hp,
              p2Hp: latestState.p2Hp,
              p1Fighter: latestState.p1Fighter,
              p2Fighter: latestState.p2Fighter,
              matchMode: latestState.matchMode
            });
            eventBus.emit("round_start", {
              p1Hp: latestState.p1Hp,
              p2Hp: latestState.p2Hp,
              rom: latestState.romName,
              p1Fighter: latestState.p1Fighter,
              p2Fighter: latestState.p2Fighter,
              matchMode: latestState.matchMode
            });
          } else if (prevInMatch && !latestState.inMatch && latestState.phase === "OUT_OF_MATCH") {
            dossierStore.resetCurrentSet();
            dossierStore.appendMatchLog({ event: "match_ended", rom: latestState.romName, p1Hp: prevP1, p2Hp: prevP2 });
            eventBus.emit("match_exited", { rom: latestState.romName, prevP1Hp: prevP1, prevP2Hp: prevP2 });
          } else if (latestState.inMatch) {
            const d1 = latestState.p1Hp - prevP1;
            const d2 = latestState.p2Hp - prevP2;
            if (Math.abs(d1) >= 8 || Math.abs(d2) >= 8) {
              dossierStore.appendMatchLog({ event: "hp_swing", p1Hp: latestState.p1Hp, p2Hp: latestState.p2Hp, distance: latestState.distance });
            }
            if (Math.abs(d1) >= 14 || Math.abs(d2) >= 14) {
              if (dossierStore.dossier.consolidation) {
                dossierStore.dossier.consolidation.swingsSince = (dossierStore.dossier.consolidation.swingsSince || 0) + 1;
              }
              eventBus.emit("big_swing", {
                p1Hp: latestState.p1Hp,
                p2Hp: latestState.p2Hp,
                d1,
                d2,
                distance: latestState.distance
              });
            }
          }
        }
        dossierStore.persistLiveState(latestState);
      } else if (msg.kind === "round_end" && msg.payload) {
        if (!isAcceptedTabMessage(msg, ws)) return;
        const { winner, p1Hp, p2Hp, p1Stats, p1ActiveInSession, cpuOpponent, matchMode, p1Wins, p2Wins } = msg.payload;
        const totalP1Inputs =
          (p1Stats?.punches || 0) +
          (p1Stats?.kicks || 0) +
          (p1Stats?.blocks || 0) +
          (p1Stats?.jumps || 0) +
          (p1Stats?.runs || 0);
        if (p1ActiveInSession === false && totalP1Inputs === 0) return;

        const rec = dossierStore.recordRoundEnd({
          winner,
          p1Hp,
          p2Hp,
          p1Stats,
          cpuOpponent,
          matchMode,
          p1Fighter: latestState.p1Fighter,
          p2Fighter: latestState.p2Fighter,
          p1Wins,
          p2Wins
        });
        dossierStore.appendMatchLog({
          event: "round_end",
          winner,
          matchWinner: rec.matchWinner,
          p1Hp,
          p2Hp,
          cpuOpponent: rec.isTowerCpu,
          matchMode: matchMode || null,
          p1Fighter: latestState.p1Fighter,
          p2Fighter: latestState.p2Fighter,
          matchScore: rec.matchScore,
          currentSet: rec.currentSet,
          seriesScore: rec.seriesScore
        });
        eventBus.emit("round_end", {
          winner,
          matchWinner: rec.matchWinner,
          p1Hp,
          p2Hp,
          cpuOpponent: rec.isTowerCpu,
          matchMode: matchMode || null,
          p1Fighter: latestState.p1Fighter,
          p2Fighter: latestState.p2Fighter,
          matchScore: rec.matchScore,
          matchesPlayed: rec.matchesPlayed,
          currentSet: rec.currentSet,
          seriesScore: rec.seriesScore,
          consolidation: rec.consolidation
        });
        maybeEmitConsolidationReady();
        broadcastMessage({ kind: "dossier", payload: dossierStore.dossier });
      } else if (msg.kind === "gambit_event" && msg.payload) {
        if (latestState.p1ActiveInSession === false) return;
        if (latestState.ramActive && latestState.p2Human === false) return;
        const r = dossierStore.recordGambitEvent(msg.payload);
        if (r) {
          dossierStore.appendMatchLog({ event: "gambit_resolved", result: r });
          eventBus.emit("gambit_resolved", { result: r, p1Hp: latestTelemetry.p1Hp, p2Hp: latestTelemetry.p2Hp });
          maybeEmitConsolidationReady();
        }
      } else if (msg.kind === "telemetry" && msg.payload) {
        if (!isAcceptedTabMessage(msg, ws)) return;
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
          const specKey = `${latestTelemetry.round || 1}:${curLastSpec.name}:${curLastSpec.at}`;
          const nowMs = Date.now();
          if (specKey !== lastEmittedSpecialKey && nowMs - lastEmittedSpecialMs >= 420) {
            lastEmittedSpecialKey = specKey;
            lastEmittedSpecialMs = nowMs;
            dossierStore.recordP1Special(curLastSpec);
            dossierStore.appendMatchLog({ event: "p1_special", special: curLastSpec, p1Hp: latestTelemetry.p1Hp, p2Hp: latestTelemetry.p2Hp });
            eventBus.emit("p1_special", { special: curLastSpec, p1Hp: latestTelemetry.p1Hp, p2Hp: latestTelemetry.p2Hp });
          }
        }
        dossierStore.persistTelemetry(latestTelemetry);
      } else if (msg.kind === "arena_event" && msg.eventType) {
        if (ws._tabId && activeTabId && ws._tabId !== activeTabId && Date.now() - activeTabUpdatedAt < 4000) return;
        const evType = String(msg.eventType).slice(0, 48);
        const evPayload = msg.payload && typeof msg.payload === "object" ? msg.payload : {};
        dossierStore.appendMatchLog({ event: evType, ...evPayload });
        eventBus.emit(evType, evPayload);
        // Freehand agency: wake Prefrontal the moment CHAR_SELECT opens so it can choose to pick FIRST or wait for P1!
        if (evType === "screen_changed" && evPayload.screen === "CHAR_SELECT") {
          eventBus.emit("char_select_entered", {
            prevScreen: evPayload.prevScreen || null,
            matchMode: evPayload.matchMode || null,
            p1Human: evPayload.p1Human ?? null,
            p2Human: evPayload.p2Human ?? null,
            winnerStays: evPayload.winnerStays || null,
            p1Fighter: evPayload.p1Fighter || null,
            p2Fighter: evPayload.p2Fighter || null
          });
        }
      } else if (msg.kind === "frame" && typeof msg.dataUrl === "string") {
        if (!isAcceptedTabMessage(msg, ws)) return;
        const comma = msg.dataUrl.indexOf(",");
        if (comma !== -1) {
          latestFrameBuffer = Buffer.from(msg.dataUrl.slice(comma + 1), "base64");
          latestFrameUpdatedAt = new Date().toISOString();
          dossierStore.persistLiveFrame(latestFrameBuffer);
        }
      }
    } catch {
      // Ignore malformed messages
    }
  });

  ws.on("close", () => {
    wsClients.delete(ws);
    if (ws._tabId && ws._tabId === activeTabId) {
      activeTabId = null;
      activeTabUpdatedAt = 0;
    }
    if (wsClients.size === 0) {
      latestState.connected = false;
      latestState.running = false;
      latestState.updatedAt = new Date().toISOString();
      dossierStore.persistLiveState(latestState);
    }
  });
});

server.listen(PORT, HOST, () => {
  dossierStore.persistRivalryMemoryMd();
  const ips = getLanIps();
  const cores = getInstalledCores(CORES_DIR);
  console.log(`\n🕹️  RETRO AI ARENA v25.0 ONLINE!`);
  console.log(`   PC:    http://localhost:${PORT}`);
  for (const { iface, ip } of ips) {
    console.log(`   Phone: http://${ip}:${PORT}  (${iface})`);
  }
  console.log(`   Cores: Sega MD=${cores.md ? "OK" : "MISSING"} | PlayStation 1=${cores.psx ? "OK" : "MISSING"}`);
  console.log(`   Persona: ${dossierStore.loadLocalPersona() ? "LOCAL PACK LOADED" : "DEFAULT PUBLIC"}`);
  console.log(`   ROMs:  ${ROMS_DIR}`);
  console.log(`   Live:  ${LIVE_DIR}\n`);
});
