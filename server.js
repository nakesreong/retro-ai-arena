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
const { AgencyLedger } = require("./server/agency_ledger");
const { ArenaEventBus, classifyPlayerChatRoute } = require("./server/event_bus");
const { AgreementsStore } = require("./server/agreements");
const { MirrorStore } = require("./server/mirror_store");
const {
  buildBodySnapshot,
  extractFighterMoveSheet,
  renderActiveBodyMarkdown,
  getBodyDocSignature,
  syncActiveBodyDocs
} = require("./server/body_schema");
const { queryCortex } = require("./server/cortex_proxy");
const { DecisionThalamus, VISION_PRESETS } = require("./server/decision_thalamus");
const {
  selectActiveWsClients,
  MotorStartGuard,
  FileChangeTracker,
  isPassiveStance
} = require("./server/motor_guard");
const { VoiceBridge } = require("./server/voice_bridge");
const { ReplayStore } = require("./server/replay_store");
const { RealWorldPulse } = require("./server/real_world_pulse");
const { SessionMeter } = require("./server/session_meter");

const PKG_META = (() => {
  try {
    return require("./package.json");
  } catch {
    return { version: "38.0.0" };
  }
})();
const APP_VERSION = String(PKG_META.version || "38.0.0");
const _verParts = APP_VERSION.split(".");
const APP_VERSION_SHORT =
  _verParts[2] && _verParts[2] !== "0"
    ? `v${_verParts[0]}.${_verParts[1]}.${_verParts[2]}`
    : `v${_verParts[0]}.${_verParts[1] || "0"}`;

function readCliArg(flag) {
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === flag && argv[i + 1]) return argv[i + 1];
    if (argv[i].startsWith(flag + "=")) return argv[i].slice(flag.length + 1);
  }
  return "";
}

const RAW_PROFILE = readCliArg("--profile") || process.env.ARENA_PROFILE || "";
const ACTIVE_PROFILE = RAW_PROFILE
  ? String(RAW_PROFILE).trim().toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 32)
  : "";
const IS_ISOLATED_PROFILE = Boolean(ACTIVE_PROFILE && ACTIVE_PROFILE !== "default");

const EXPLICIT_PORT = Boolean(readCliArg("--port") || process.env.PORT);
const PORT = Number(readCliArg("--port") || process.env.PORT || 8765);
let ACTIVE_PORT = PORT;
const HOST = process.env.HOST || "0.0.0.0";

const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, "public");
const ROMS_DIR = path.join(ROOT_DIR, "roms");
const BIOS_DIR = path.join(ROOT_DIR, "bios");
const LIVE_REL_DIR = IS_ISOLATED_PROFILE ? `live_state_profiles/${ACTIVE_PROFILE}` : "live_state";
const LIVE_DIR = IS_ISOLATED_PROFILE
  ? path.join(ROOT_DIR, "live_state_profiles", ACTIVE_PROFILE)
  : path.join(ROOT_DIR, "live_state");
const POLICIES_DIR = path.join(LIVE_DIR, "policies");
const RAM_MAPS_DIR = path.join(LIVE_DIR, "ram_maps");
const HISTORY_DIR = path.join(LIVE_DIR, "match_history");
const LOCAL_PERSONA_DIR = path.join(ROOT_DIR, "local_persona");
const CORES_DIR = path.join(PUBLIC_DIR, "cores");

fs.mkdirSync(ROMS_DIR, { recursive: true });
fs.mkdirSync(BIOS_DIR, { recursive: true });
fs.mkdirSync(POLICIES_DIR, { recursive: true });
fs.mkdirSync(RAM_MAPS_DIR, { recursive: true });
loadEnvFile(ROOT_DIR);

const DEFAULT_PARTNER_NAME = IS_ISOLATED_PROFILE
  ? ACTIVE_PROFILE === "claude"
    ? "Claude"
    : ACTIVE_PROFILE === "gpt"
    ? "GPT"
    : ACTIVE_PROFILE.charAt(0).toUpperCase() + ACTIVE_PROFILE.slice(1)
  : "Partner AI";

const dossierStore = new DossierStore({
  liveDir: LIVE_DIR,
  historyDir: HISTORY_DIR,
  localPersonaDir: LOCAL_PERSONA_DIR,
  disableLocalPersona: IS_ISOLATED_PROFILE,
  defaultPartnerName: DEFAULT_PARTNER_NAME
});
const agencyLedger = new AgencyLedger({ liveDir: LIVE_DIR });
const sessionMeter = new SessionMeter({ liveDir: LIVE_DIR });
const decisionThalamus = new DecisionThalamus();
const voiceBridge = new VoiceBridge({ rootDir: ROOT_DIR });
const replayStore = new ReplayStore({
  liveDir: LIVE_DIR,
  liveRelDir: LIVE_REL_DIR,
  recordingsDir: path.join(ROOT_DIR, "recordings"),
  maxReplays: 10
});

const wsClients = new Set();
const motorStartGuard = new MotorStartGuard();

function broadcastMessage(obj, { activeOnly = false } = {}) {
  const payload = JSON.stringify(obj);
  const targets = activeOnly
    ? selectActiveWsClients(wsClients, { activeTabId })
    : Array.from(wsClients).filter((ws) => ws.readyState === 1);
  let count = 0;
  for (const ws of targets) {
    ws.send(payload);
    count++;
  }
  return count;
}

function broadcastCommand(cmd, { allTabs = false } = {}) {
  // Always place `kind: "command"` AFTER `...cmd` so commands carrying their own `kind` field
  // (e.g. legacy `{ type: "finisher", kind: "fatality" }`) NEVER overwrite the WebSocket envelope kind!
  // Route motor/control commands strictly to the single active tab (`activeOnly: !allTabs`) so background
  // zombie tabs NEVER receive duplicate START presses, stance swaps, or replay starts (`delivered: 2` fix!).
  const payload = { ...cmd, kind: "command" };
  if (cmd && cmd.type === "finisher" && cmd.kind && cmd.kind !== "command" && !cmd.finisherKind) {
    payload.finisherKind = cmd.kind;
  }
  return broadcastMessage(payload, { activeOnly: !allTabs });
}

const eventBus = new ArenaEventBus({
  liveDir: LIVE_DIR,
  onAgentStatusBroadcast: (status) => {
    broadcastMessage({ kind: "agent_status", ...status });
  }
});
const agreementsStore = new AgreementsStore();
const mirrorStore = new MirrorStore({ liveDir: LIVE_DIR });
eventBus.updateCortexBoard({ agreements: agreementsStore.getSnapshot() });

const realWorldPulse = new RealWorldPulse({
  enabled: !IS_ISOLATED_PROFILE,
  onPulse: (pulse) => {
    eventBus.emit("real_world_pulse", pulse);
    if (pulse.kind === "cross_chat_reminder" || pulse.kind === "shift_boundary_soon" || pulse.kind === "shift_boundary_now") {
      eventBus.updateMindWorkspace({
        by: "world_clock",
        addReminder: pulse.message || pulse.text
      });
    }
  }
});
realWorldPulse.start(60000);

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
  partnerName: DEFAULT_PARTNER_NAME,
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
  sessionMode: "fighting_2p",
  ramActive: false,
  ramReady: false,
  ramScreen: null,
  customRamMap: null,
  ramCustom: null,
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
let lastEmittedBigSwingMs = 0;
let lastEmittedGambitMs = 0;
let activePolicyPayload = null;
let activeRamMap = null;
let ring1EnabledState = null;
let lastAutoLoadedP2Fighter = null;
let lastPolicyNumbEmitMs = 0;
let lastCommandStatus = null;
let lastBodyDocSig = "";
let lastPolicyDisabledNotifiedId = null;
let lastHoldDamageAlertMs = 0;
const AGENTS_MD_PATH = path.join(ROOT_DIR, ".agents", "AGENTS.md");
const pendingRpcs = new Map();
const POLICY_JS_FILE = path.join(LIVE_DIR, "fight_policy.js");
const POLICY_JSON_FILE = path.join(LIVE_DIR, "fight_policy.json");

function requestBrowserRpc(cmd, { timeoutMs = 6000 } = {}) {
  if (wsClients.size === 0) {
    return Promise.resolve({ ok: false, statusCode: 503, error: "No browser arena tab connected" });
  }
  const requestId = `rpc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingRpcs.delete(requestId);
      resolve({ ok: false, statusCode: 504, error: "Browser RPC timed out" });
    }, timeoutMs);
    pendingRpcs.set(requestId, { resolve, timer });
    const delivered = broadcastCommand({ ...cmd, requestId });
    if (delivered === 0) {
      clearTimeout(timer);
      pendingRpcs.delete(requestId);
      resolve({ ok: false, statusCode: 503, error: "No active WebSocket client accepted command" });
    }
  });
}

function resolveBrowserRpc(requestId, payload) {
  if (!requestId || !pendingRpcs.has(requestId)) return false;
  const entry = pendingRpcs.get(requestId);
  pendingRpcs.delete(requestId);
  clearTimeout(entry.timer);
  entry.resolve(payload);
  return true;
}

function listRamMaps() {
  try {
    if (!fs.existsSync(RAM_MAPS_DIR)) return [];
    const files = fs.readdirSync(RAM_MAPS_DIR).filter((f) => f.toLowerCase().endsWith(".json")).sort();
    const out = [];
    for (const file of files) {
      const fullPath = path.join(RAM_MAPS_DIR, file);
      try {
        const parsed = JSON.parse(fs.readFileSync(fullPath, "utf8"));
        const st = fs.statSync(fullPath);
        const slug = sanitizeFighterSlug(path.basename(file, ".json"));
        out.push({
          slug,
          file: `${LIVE_REL_DIR}/ram_maps/${file}`,
          name: parsed.name || slug,
          system: parsed.system || null,
          romMatch: parsed.romMatch || null,
          fieldsCount: Object.keys(parsed.fields || {}).length,
          arraysCount: Object.keys(parsed.arrays || {}).length,
          updatedAt: st.mtime.toISOString(),
          map: parsed
        });
      } catch {
        // Skip invalid JSON map
      }
    }
    return out;
  } catch {
    return [];
  }
}

function saveRamMapFile(slugHint, mapDef) {
  const slug = sanitizeFighterSlug(slugHint || mapDef?.name || "custom_map");
  if (!slug) throw new Error("Invalid slug for RAM map");
  fs.mkdirSync(RAM_MAPS_DIR, { recursive: true });
  const filePath = path.join(RAM_MAPS_DIR, `${slug}.json`);
  const tmp = filePath + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(mapDef, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, filePath);
  return { slug, filePath, relPath: `${LIVE_REL_DIR}/ram_maps/${slug}.json` };
}

function findMatchingRamMap(romName, system) {
  const target = String(romName || "").trim();
  if (!target) return null;
  for (const item of listRamMaps()) {
    if (item.system && system && item.system !== system) continue;
    const pat = item.romMatch;
    if (!pat) continue;
    if (typeof pat === "string" && pat.startsWith("/") && pat.lastIndexOf("/") > 0) {
      const last = pat.lastIndexOf("/");
      try {
        const re = new RegExp(pat.slice(1, last), pat.slice(last + 1) || "i");
        if (re.test(target)) return item;
      } catch {}
    } else if (target.toLowerCase().includes(String(pat).toLowerCase())) {
      return item;
    }
  }
  return null;
}

function applyActiveRamMap(mapDef) {
  activeRamMap = mapDef && typeof mapDef === "object" ? mapDef : null;
  latestState.customRamMap = activeRamMap ? activeRamMap.name || "Custom RAM Map" : null;
  const delivered = broadcastCommand({ type: "set_ram_map", map: activeRamMap });
  maybeSyncActiveBodyDocs();
  dossierStore.appendMatchLog({
    event: activeRamMap ? "ram_map_loaded" : "ram_map_cleared",
    name: activeRamMap?.name || null
  });
  return { ok: true, delivered, activeMap: activeRamMap };
}

function sanitizeFighterSlug(fighterId) {
  return String(fighterId || "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_")
    .replace(/[^a-z0-9_]/g, "")
    .slice(0, 40);
}

function romNameToPolicySlug(romName) {
  const base = String(romName || "")
    .replace(/\.[^.]+$/, "")
    .replace(/\s*(\([^)]*\)|\[[^\]]*\])/g, " ")
    .trim();
  return sanitizeFighterSlug(base);
}

function parsePolicySourceMetadata(rawCode, overrides = {}) {
  const code = String(rawCode || "").trim();
  const meta = {
    name: overrides.name || "",
    intent: overrides.intent || "",
    archetype: overrides.archetype || "",
    gameplan: overrides.gameplan || "",
    strengths: overrides.strengths || "",
    weaknesses: overrides.weaknesses || "",
    signatureCombos: overrides.signatureCombos || "",
    learnedFrom: overrides.learnedFrom || "",
    notes: overrides.notes || "",
    voiceMask: overrides.voiceMask || "",
    stance: overrides.stance || "",
    stances: Array.isArray(overrides.stances) ? [...overrides.stances] : [],
    mode: overrides.mode ? String(overrides.mode).trim().toLowerCase() : null,
    fallbackMode: overrides.fallbackMode ? String(overrides.fallbackMode).trim().toLowerCase() : null,
    alwaysOn: overrides.alwaysOn !== undefined ? Boolean(overrides.alwaysOn) : null,
    fighter: overrides.fighter ? sanitizeFighterSlug(overrides.fighter) : null,
    secret: overrides.secret !== undefined ? Boolean(overrides.secret) : true,
    ttlRounds: overrides.ttlRounds !== undefined ? Number(overrides.ttlRounds) : null,
    sourceKind: overrides.sourceKind || "override"
  };

  const headerLines = code.split(/\r?\n/).slice(0, 32);
  for (const line of headerLines) {
    const m = line.match(/^\s*\/\/\s*@(\w+)\s+(.+?)\s*$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (key === "name" && !meta.name) meta.name = val;
    else if (key === "intent" && !meta.intent) meta.intent = val;
    else if (key === "archetype" && !meta.archetype) meta.archetype = val;
    else if (key === "gameplan" && !meta.gameplan) meta.gameplan = val;
    else if (key === "strengths" && !meta.strengths) meta.strengths = val;
    else if (key === "weaknesses" && !meta.weaknesses) meta.weaknesses = val;
    else if ((key === "signaturecombos" || key === "combos") && !meta.signatureCombos) meta.signatureCombos = val;
    else if ((key === "learnedfrom" || key === "learned") && !meta.learnedFrom) meta.learnedFrom = val;
    else if (key === "notes" && !meta.notes) meta.notes = val;
    else if ((key === "voicemask" || key === "mask") && !meta.voiceMask) meta.voiceMask = val;
    else if ((key === "stance" || key === "defaultstance") && !meta.stance) meta.stance = val;
    else if (key === "stances" && meta.stances.length === 0) {
      meta.stances = val.split(/[,|]+/).map((s) => s.trim()).filter(Boolean).slice(0, 8);
    } else if (key === "fighter" && !meta.fighter) meta.fighter = sanitizeFighterSlug(val);
    else if (key === "mode" && !meta.mode) {
      const mLow = val.toLowerCase();
      if (["fighting_2p", "tower_solo", "coop_2p", "freehand"].includes(mLow)) meta.mode = mLow;
    } else if (key === "fallback" && !meta.fallbackMode) {
      const fbLow = val.toLowerCase();
      if (["reflex", "crouch_guard", "none"].includes(fbLow)) meta.fallbackMode = fbLow;
    } else if (key === "alwayson" && meta.alwaysOn === null) {
      meta.alwaysOn = val.toLowerCase() === "true";
    } else if (key === "secret" && overrides.secret === undefined) meta.secret = val.toLowerCase() !== "false";
    else if ((key === "ttl" || key === "ttlrounds") && meta.ttlRounds === null) {
      const n = Number(val);
      if (Number.isFinite(n) && n > 0) meta.ttlRounds = n;
    }
  }

  const defaultStance = (meta.stance || meta.stances[0] || "default").slice(0, 40);
  return {
    id: overrides.id || `pol_${Date.now()}`,
    name: (meta.name || "Freehand Policy").slice(0, 80),
    intent: (meta.intent || "").slice(0, 320),
    archetype: (meta.archetype || "").slice(0, 120),
    gameplan: (meta.gameplan || "").slice(0, 380),
    strengths: (meta.strengths || "").slice(0, 240),
    weaknesses: (meta.weaknesses || "").slice(0, 240),
    signatureCombos: (meta.signatureCombos || "").slice(0, 260),
    learnedFrom: (meta.learnedFrom || "").slice(0, 240),
    notes: (meta.notes || "").slice(0, 320),
    voiceMask: meta.voiceMask ? meta.voiceMask.slice(0, 160) : null,
    stance: defaultStance,
    stances: meta.stances,
    mode: meta.mode || null,
    fallbackMode: meta.fallbackMode || null,
    alwaysOn: meta.alwaysOn !== null ? Boolean(meta.alwaysOn) : meta.mode === "coop_2p" || meta.mode === "freehand",
    fighter: meta.fighter || null,
    secret: Boolean(meta.secret),
    ttlRounds: Number.isFinite(meta.ttlRounds) && meta.ttlRounds > 0 ? Math.round(meta.ttlRounds) : null,
    sourceKind: meta.sourceKind === "engram" ? "engram" : "override",
    code,
    updatedAt: new Date().toISOString()
  };
}

function buildCortexActivePolicyCard(pol) {
  if (!pol) return null;
  return {
    active: true,
    id: pol.id,
    name: pol.name,
    archetype: pol.archetype || null,
    gameplan: pol.gameplan || null,
    intent: pol.intent || null,
    voiceMask: pol.voiceMask || null,
    stance: pol.stance || "default",
    stances: pol.stances || [],
    learnedFrom: pol.learnedFrom || null,
    fighter: pol.fighter,
    mode: pol.mode || null,
    fallbackMode: pol.fallbackMode || null,
    alwaysOn: Boolean(pol.alwaysOn),
    sourceKind: pol.sourceKind || "override",
    secret: pol.secret,
    ttlRounds: pol.ttlRounds,
    updatedAt: pol.updatedAt
  };
}

function applyActivePolicy(spec, { say = "" } = {}) {
  if (!spec || !spec.code || !String(spec.code).trim()) {
    return clearActivePolicy({ say });
  }
  activePolicyPayload = parsePolicySourceMetadata(spec.code, spec);
  if (spec.sourceFile) activePolicyPayload.sourceFile = spec.sourceFile;
  eventBus.updateCortexBoard({
    activePolicy: buildCortexActivePolicyCard(activePolicyPayload)
  });
  const cmd = { type: "set_policy", ...activePolicyPayload };
  if (say) cmd.say = String(say);
  const delivered = broadcastCommand(cmd);
  maybeSyncActiveBodyDocs();
  dossierStore.appendMatchLog({
    event: "policy_armed",
    id: activePolicyPayload.id,
    name: activePolicyPayload.name,
    fighter: activePolicyPayload.fighter,
    stance: activePolicyPayload.stance,
    sourceKind: activePolicyPayload.sourceKind,
    secret: activePolicyPayload.secret
  });
  agencyLedger.recordDecision({
    kind: "policy_author",
    decision: `Armed ${activePolicyPayload.sourceKind === "engram" ? "engram" : "policy"} "${activePolicyPayload.name}"${activePolicyPayload.fighter ? ` (${activePolicyPayload.fighter})` : ""}`,
    rationale: activePolicyPayload.intent || activePolicyPayload.gameplan || activePolicyPayload.learnedFrom || "",
    latestState,
    contextExtra: { stance: activePolicyPayload.stance, policyName: activePolicyPayload.name },
    auto: true
  });
  return { ok: true, delivered, policy: activePolicyPayload };
}

function applyActiveStance({ stance, patch = null, voiceMask = undefined, say = "", rationale = "", keepHoldStill = false, source = "agent" } = {}) {
  if (!activePolicyPayload) {
    return { ok: false, error: "No active combat policy to switch stance on" };
  }
  const cleanStance = String(stance || "").trim().slice(0, 40);
  if (!cleanStance) {
    return { ok: false, error: "Missing 'stance' name" };
  }
  const prevStance = activePolicyPayload.stance || "default";
  if (prevStance !== cleanStance) {
    agencyLedger.resolveStanceTransition({ prevStance, nextStance: cleanStance, latestState });
  }
  activePolicyPayload.stance = cleanStance;
  if (voiceMask !== undefined) {
    activePolicyPayload.voiceMask = voiceMask ? String(voiceMask).trim().slice(0, 160) : null;
  }
  activePolicyPayload.updatedAt = new Date().toISOString();
  eventBus.updateCortexBoard({
    activePolicy: buildCortexActivePolicyCard(activePolicyPayload)
  });
  let holdStillCleared = false;
  if (!keepHoldStill && !isPassiveStance(cleanStance) && agreementsStore.getSnapshot().holdStill?.active) {
    applyAgreementsUpdate({ set: { holdStill: false } }, { by: source, source });
    holdStillCleared = true;
  }
  const cmd = { type: "set_stance", stance: cleanStance };
  if (patch && typeof patch === "object") cmd.patch = patch;
  if (say) cmd.say = String(say);
  if (keepHoldStill) cmd.keepHoldStill = true;
  const delivered = broadcastCommand(cmd);
  dossierStore.appendMatchLog({
    event: "stance_switched",
    policyId: activePolicyPayload.id,
    fighter: activePolicyPayload.fighter,
    stance: cleanStance,
    ...(holdStillCleared ? { holdStillCleared: true } : {})
  });
  if (prevStance !== cleanStance) {
    agencyLedger.recordDecision({
      kind: "stance_switch",
      decision: `Switched stance from "${prevStance}" to "${cleanStance}" (${activePolicyPayload.name})`,
      rationale: String(rationale || "").trim() || (patch ? `patch=${JSON.stringify(patch).slice(0, 120)}` : ""),
      latestState,
      contextExtra: { stance: cleanStance, prevStance, policyName: activePolicyPayload.name },
      auto: true
    });
  }
  return { ok: true, delivered, stance: cleanStance, holdStillCleared, policy: buildCortexActivePolicyCard(activePolicyPayload) };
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

function getFighterEngramPath(fighterId) {
  const slug = sanitizeFighterSlug(fighterId);
  if (!slug) return null;
  return path.join(POLICIES_DIR, `${slug}.js`);
}

function saveFighterEngramFile(fighterId, code) {
  const filePath = getFighterEngramPath(fighterId);
  if (!filePath) throw new Error("Invalid fighter id for engram file");
  fs.mkdirSync(POLICIES_DIR, { recursive: true });
  const tmp = filePath + ".tmp";
  fs.writeFileSync(tmp, String(code).trimEnd() + "\n", "utf8");
  fs.renameSync(tmp, filePath);
  return filePath;
}

function listFighterEngrams() {
  try {
    if (!fs.existsSync(POLICIES_DIR)) return [];
    const files = fs.readdirSync(POLICIES_DIR).filter((f) => f.toLowerCase().endsWith(".js")).sort();
    const out = [];
    for (const file of files) {
      const fullPath = path.join(POLICIES_DIR, file);
      try {
        const raw = fs.readFileSync(fullPath, "utf8");
        const st = fs.statSync(fullPath);
        const slug = sanitizeFighterSlug(path.basename(file, ".js"));
        const meta = parsePolicySourceMetadata(raw, { fighter: slug, sourceKind: "engram" });
        out.push({
          fighter: meta.fighter || slug,
          file: `${LIVE_REL_DIR}/policies/${file}`,
          name: meta.name,
          archetype: meta.archetype || null,
          gameplan: meta.gameplan || null,
          strengths: meta.strengths || null,
          weaknesses: meta.weaknesses || null,
          signatureCombos: meta.signatureCombos || null,
          stances: meta.stances,
          defaultStance: meta.stance,
          learnedFrom: meta.learnedFrom || null,
          notes: meta.notes || null,
          secret: meta.secret,
          isActive: Boolean(activePolicyPayload && activePolicyPayload.fighter === (meta.fighter || slug) && activePolicyPayload.sourceFile === fullPath),
          updatedAt: st.mtime.toISOString(),
          bytes: st.size
        });
      } catch {
        // Skip unreadable file
      }
    }
    return out;
  } catch {
    return [];
  }
}

function maybeAutoLoadFighterEngram(fighterId, { force = false } = {}) {
  const slug = sanitizeFighterSlug(fighterId);
  if (!slug) return false;
  if (!force && slug === lastAutoLoadedP2Fighter && activePolicyPayload?.fighter === slug) {
    return false;
  }

  // v38.6 Fix Sticky Override Leak: whenever P2 switches to a DIFFERENT fighter, ALWAYS clear any stale
  // policy (including sourceKind === "override" like Sektor v3 stuck on Reptile!) BEFORE checking saved engrams.
  if (activePolicyPayload && activePolicyPayload.fighter && activePolicyPayload.fighter !== slug) {
    clearActivePolicy();
  }

  const filePath = getFighterEngramPath(slug);
  if (!filePath || !fs.existsSync(filePath)) {
    lastAutoLoadedP2Fighter = slug;
    return false;
  }

  // Respect an explicit non-engram Prefrontal override already armed for THIS SAME fighter (or global fresh override)
  if (!force && activePolicyPayload && activePolicyPayload.sourceKind === "override") {
    const sameFighter = activePolicyPayload.fighter === slug;
    const freshGlobal =
      !activePolicyPayload.fighter &&
      Date.now() - Date.parse(activePolicyPayload.updatedAt || 0) < 5 * 60 * 1000;
    if (sameFighter || freshGlobal) {
      return false;
    }
  }

  try {
    const raw = fs.readFileSync(filePath, "utf8").trim();
    if (!raw) return false;
    if (activePolicyPayload && activePolicyPayload.sourceFile === filePath && activePolicyPayload.code === raw) {
      lastAutoLoadedP2Fighter = slug;
      return false;
    }
    const res = applyActivePolicy({
      code: raw,
      fighter: slug,
      sourceKind: "engram",
      sourceFile: filePath
    });
    lastAutoLoadedP2Fighter = slug;
    eventBus.emit("engram_autoloaded", {
      fighter: slug,
      name: res.policy?.name || slug,
      archetype: res.policy?.archetype || null,
      stance: res.policy?.stance || "default",
      stances: res.policy?.stances || [],
      file: `${LIVE_REL_DIR}/policies/${slug}.js`
    });
    return true;
  } catch (err) {
    dossierStore.appendMatchLog({ event: "engram_autoload_error", fighter: slug, error: err.message });
    return false;
  }
}

function loadPolicyFromDiskFile(filePath, { sourceKind = "override", fighterHint = null } = {}) {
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
    spec.sourceKind = sourceKind;
    if (fighterHint && !spec.fighter) spec.fighter = fighterHint;
    if (activePolicyPayload && activePolicyPayload.code === String(spec.code || "").trim()) return;
    applyActivePolicy(spec);
    if (activePolicyPayload) activePolicyPayload.sourceFile = filePath;
  } catch (err) {
    dossierStore.appendMatchLog({ event: "policy_file_error", file: path.basename(filePath), error: err.message });
  }
}

let policyWatchDebounce = null;
let engramWatchDebounce = null;
const policyFileTracker = new FileChangeTracker();
try {
  fs.mkdirSync(LIVE_DIR, { recursive: true });
  fs.mkdirSync(POLICIES_DIR, { recursive: true });
  policyFileTracker.seed([POLICY_JS_FILE, POLICY_JSON_FILE]);
  fs.watch(LIVE_DIR, (evType, filename) => {
    if (!filename) return;
    const low = String(filename).toLowerCase();
    if (low !== "fight_policy.js" && low !== "fight_policy.json") return;
    const full = path.join(LIVE_DIR, filename);
    if (policyWatchDebounce) clearTimeout(policyWatchDebounce);
    policyWatchDebounce = setTimeout(() => {
      policyWatchDebounce = null;
      if (!policyFileTracker.hasChanged(full)) return;
      loadPolicyFromDiskFile(full, { sourceKind: "override" });
    }, 220);
  });
  fs.watch(POLICIES_DIR, (evType, filename) => {
    if (!filename) return;
    const low = String(filename).toLowerCase();
    if (!low.endsWith(".js")) return;
    const slug = sanitizeFighterSlug(path.basename(low, ".js"));
    if (!slug) return;
    const full = path.join(POLICIES_DIR, filename);
    if (engramWatchDebounce) clearTimeout(engramWatchDebounce);
    engramWatchDebounce = setTimeout(() => {
      engramWatchDebounce = null;
      const curP2 = sanitizeFighterSlug(latestState.p2Fighter);
      const activeFighter = sanitizeFighterSlug(activePolicyPayload?.fighter);
      if (curP2 === slug || activeFighter === slug) {
        loadPolicyFromDiskFile(full, { sourceKind: "engram", fighterHint: slug });
      }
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
  if (ws) {
    if (tabId) ws._tabId = tabId;
    ws._lastSeenMs = now;
  }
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

function buildMirrorSyncPayload() {
  const p2Slug = sanitizeFighterSlug(latestState.p2Fighter);
  const p1Slug = sanitizeFighterSlug(latestState.p1Fighter || latestState.p1FighterHint);
  return {
    type: "set_mirror_profile",
    mode: mirrorStore.getMode(),
    p2Fighter: p2Slug || null,
    profile: mirrorStore.getPlaybookForFighter(p2Slug),
    opponentProfile: p1Slug ? mirrorStore.getPlaybookForFighter(p1Slug) : null
  };
}

function syncMirrorToBrowser({ say = "" } = {}) {
  const payload = buildMirrorSyncPayload();
  if (say) payload.say = String(say);
  return broadcastCommand(payload);
}

function getCurrentBodySnapshot(nowMs = Date.now(), { role = "deep" } = {}) {
  const selfFlags = eventBus.getSelfFlagsSnapshot(nowMs, {
    paused: Boolean(latestState.paused),
    pauseSource: latestState.paused ? (latestState.pauseSource || null) : null,
    ramScreen: latestState.ramScreen || null,
    inMatch: Boolean(latestState.inMatch),
    p2Human: latestState.p2Human ?? null,
    sessionMode: latestState.sessionMode || "fighting_2p"
  });
  return buildBodySnapshot({
    latestState,
    latestTelemetry,
    agreements: agreementsStore.getSnapshot(nowMs),
    activeRamMap,
    activePolicy: activePolicyPayload,
    mirrorSnapshot: mirrorStore.getSnapshot({
      p1Fighter: latestState.p1Fighter || latestState.p1FighterHint,
      p2Fighter: latestState.p2Fighter
    }),
    selfFlags,
    wsClients: wsClients.size,
    lastCommandStatus,
    role
  });
}

function maybeSyncActiveBodyDocs(nowMs = Date.now(), { force = false } = {}) {
  const deepSnap = getCurrentBodySnapshot(nowMs, { role: "deep" });
  const sig = getBodyDocSignature(deepSnap);
  if (force || sig !== lastBodyDocSig) {
    lastBodyDocSig = sig;
    const fastSnap = getCurrentBodySnapshot(nowMs, { role: "fast" });
    syncActiveBodyDocs({
      liveDir: LIVE_DIR,
      agentsMdPath: AGENTS_MD_PATH,
      fastSnap,
      deepSnap,
      isIsolatedProfile: IS_ISOLATED_PROFILE
    });
  }
  return deepSnap;
}

function emitBodyFeedback(reason, details = {}) {
  const payload = {
    reason: String(reason || "body_fault").slice(0, 64),
    game: latestState.romName || null,
    sessionMode: latestState.sessionMode || "fighting_2p",
    ...details
  };
  dossierStore.appendMatchLog({ event: "body_feedback", ...payload });
  return eventBus.emit("body_feedback", payload);
}

function noteMotorCommandResult(cmdLabel, delivered, extra = {}) {
  const ok = delivered > 0;
  lastCommandStatus = {
    ok,
    cmd: String(cmdLabel || "command").slice(0, 64),
    delivered,
    at: new Date().toISOString(),
    ...extra
  };
  if (!ok) {
    emitBodyFeedback("command_undelivered", {
      cmd: lastCommandStatus.cmd,
      wsClients: wsClients.size,
      hint: "No active browser tab received this controller command — tell the player you cannot move the controller right now."
    });
  }
  return lastCommandStatus;
}

function applyAgreementsUpdate(patch = {}, { by = "agent", say = "", source = "agent" } = {}) {
  const res = agreementsStore.update(patch, { by });
  const snap = res.agreements;
  latestState.holdStillActive = Boolean(snap.holdStill?.active);
  latestState.agreements = snap;
  eventBus.updateCortexBoard({ agreements: snap });
  const cmd = { type: "set_agreements", agreements: snap };
  if (say) {
    cmd.say = String(say);
    eventBus.recordChat({
      sender: latestState.partnerName || DEFAULT_PARTNER_NAME,
      source: String(source || by || "agent").toLowerCase(),
      text: String(say),
      topic: "agreement",
      fighters: { p1: latestState.p1Fighter, p2: latestState.p2Fighter },
      phase: latestState.phase,
      ramScreen: latestState.ramScreen
    });
    latestState.lastTaunt = String(say);
  }
  const delivered = broadcastCommand(cmd);
  if (by !== "player") {
    noteMotorCommandResult(`agree:${res.changedKeys.join(",") || "sync"}`, delivered);
  }
  if (res.changed) {
    dossierStore.appendMatchLog({
      event: "agreement_updated",
      by,
      changedKeys: res.changedKeys,
      activeFlags: snap.activeFlags,
      note: snap.note || null
    });
    eventBus.emit("agreement_updated", {
      by,
      changedKeys: res.changedKeys,
      agreements: snap,
      phase: latestState.phase,
      ramScreen: latestState.ramScreen || null
    });
  }
  dossierStore.persistLiveState(latestState);
  return { ok: true, delivered, changed: res.changed, changedKeys: res.changedKeys, agreements: snap };
}

function buildLiveNowSnapshot(nowMs = Date.now(), { role = "agent", compact = false } = {}) {
  const frameAgeSec = latestFrameUpdatedAt
    ? Number(Math.max(0, (nowMs - Date.parse(latestFrameUpdatedAt)) / 1000).toFixed(2))
    : null;
  const stateAgeSec = latestState.updatedAt
    ? Number(Math.max(0, (nowMs - Date.parse(latestState.updatedAt)) / 1000).toFixed(2))
    : null;
  const rawPol = latestState.policy || (activePolicyPayload
    ? {
        active: true,
        id: activePolicyPayload.id,
        name: activePolicyPayload.name,
        archetype: activePolicyPayload.archetype || null,
        gameplan: activePolicyPayload.gameplan || null,
        intent: activePolicyPayload.intent || null,
        voiceMask: activePolicyPayload.voiceMask || null,
        stance: activePolicyPayload.stance || "default",
        stances: activePolicyPayload.stances || [],
        sourceKind: activePolicyPayload.sourceKind || "override",
        secret: activePolicyPayload.secret,
        fighter: activePolicyPayload.fighter,
        lastError: null
      }
    : null);

  // Unified Mind (v2): ZERO "pink elephant" isolation — all tiers share full awareness of activePolicy!
  // For compact fast-sensory packets, keep policy metadata intact while trimming bulky recentIntents trace.
  let policySnap = rawPol;
  if (compact && rawPol && rawPol.proprioception && Array.isArray(rawPol.proprioception.recentIntents)) {
    policySnap = {
      ...rawPol,
      proprioception: {
        ...rawPol.proprioception,
        recentIntents: rawPol.proprioception.recentIntents.slice(-3)
      }
    };
  }

  const agentStatus = eventBus.getAgentStatus(nowMs);
  const pauseSource = latestState.paused ? (latestState.pauseSource || null) : null;
  const selfFlags = eventBus.getSelfFlagsSnapshot(nowMs, {
    paused: Boolean(latestState.paused),
    pauseSource,
    ramScreen: latestState.ramScreen || null,
    inMatch: Boolean(latestState.inMatch),
    p2Human: latestState.p2Human ?? null,
    sessionMode: latestState.sessionMode || "fighting_2p"
  });
  const snap = {
    connected: Boolean(latestState.connected),
    paused: Boolean(latestState.paused),
    pauseSource,
    manualPauseByP1: Boolean(latestState.paused && pauseSource === "player"),
    introspection: agentStatus.introspection,
    selfFlags,
    inMatch: Boolean(latestState.inMatch),
    phase: latestState.phase || "OUT_OF_MATCH",
    menuState: latestState.menuState || "IDLE",
    system: latestState.system || "md",
    romName: latestState.romName || null,
    p1Fighter: latestState.p1Fighter || latestState.p1FighterHint || null,
    p2Fighter: latestState.p2Fighter || null,
    pendingFighter: latestState.pendingFighter || null,
    p1Hp: latestTelemetry.p1Hp ?? latestState.p1Hp ?? 100,
    p2Hp: latestTelemetry.p2Hp ?? latestState.p2Hp ?? 100,
    round: latestTelemetry.round ?? 1,
    roundSec: latestTelemetry.roundSec ?? 0,
    distance: latestTelemetry.distance || latestState.distance || "mid",
    p2Tactic: latestTelemetry.p2Tactic || latestState.tactic || "playful",
    p2Mood: latestTelemetry.p2Mood || latestState.mood || "playful",
    flowMode: latestState.flowMode || "sport",
    sessionMode: latestState.sessionMode || "fighting_2p",
    ramActive: Boolean(latestState.ramActive),
    ramReady: Boolean(latestState.ramReady),
    ramScreen: latestState.ramScreen || null,
    customRamMap: latestState.customRamMap || activeRamMap?.name || null,
    ramCustom: latestState.ramCustom || null,
    matchMode: latestState.matchMode || null,
    p1Human: latestState.p1Human ?? null,
    p2Human: latestState.p2Human ?? null,
    winnerStays: latestState.winnerStays ?? null,
    holdStillActive: Boolean(agreementsStore.getSnapshot(nowMs).holdStill.active || latestState.holdStillActive),
    agreements: agreementsStore.getSnapshot(nowMs),
    body: getCurrentBodySnapshot(nowMs, { role: compact || role === "fast" || role === "fast_pilot" ? "fast" : "deep" }),
    p1ActiveInSession: Boolean(latestState.p1ActiveInSession),
    policy: policySnap,
    mirror: latestState.mirror || null,
    telemetryLoadPct: dossierStore.getConsolidationStatus().telemetryLoadPct,
    framePath: latestFrameBuffer ? `${LIVE_REL_DIR}/frame.png` : null,
    frameAgeSec,
    stateAgeSec
  };

  if (!compact) {
    snap.p2AvailableSpecials = Array.isArray(latestState.p2AvailableSpecials) ? latestState.p2AvailableSpecials : [];
    snap.towerColumn = latestState.towerColumn || "warrior";
    snap.autoPauseOnContinue = latestState.autoPauseOnContinue !== undefined ? Boolean(latestState.autoPauseOnContinue) : true;
    snap.replayRecording = Boolean(latestState.replay?.recording);
    snap.replayAutoMode = latestState.replay?.autoRecordMode || "tower_only";
    snap.lastReplay = latestState.lastReplay || replayStore.getLatest() || null;
    snap.towerStats =
      latestState.sessionMode === "tower_solo" || latestState.matchMode === "TOWER_P2_VS_CPU"
        ? dossierStore.ensureTowerStats()
        : null;
  }
  return snap;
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
      name: "Retro AI Console",
      version: APP_VERSION,
      versionShort: APP_VERSION_SHORT,
      profile: IS_ISOLATED_PROFILE ? ACTIVE_PROFILE : "default",
      isolatedProfile: IS_ISOLATED_PROFILE,
      liveDir: LIVE_REL_DIR,
      port: ACTIVE_PORT,
      lanIps: getLanIps(),
      wsClients: wsClients.size,
      cores: getInstalledCores(CORES_DIR),
      biosFiles: listBiosFiles(BIOS_DIR),
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY),
      openaiCompatConfigured: Boolean(process.env.CORTEX_OPENAI_URL),
      decisionRing1: decisionThalamus.getStatus(),
      voice: voiceBridge.getStatus(),
      ffmpegAvailable: Boolean(replayStore.ffmpegPath),
      replaysCount: replayStore.list(20).replays.length,
      localPersonaLoaded: Boolean(dossierStore.loadLocalPersona()),
      romsCount: listLocalRoms(ROMS_DIR).length,
      engramsCount: listFighterEngrams().length,
      ramMapsCount: listRamMaps().length,
      agencyDecisionsCount: agencyLedger.getSummary({ limit: 1 }).stats.total,
      sessionMode: latestState.sessionMode || "fighting_2p",
      skillsCount: Object.keys(dossierStore.fighterSkills?.fighters || {}).length,
      meterRecording: Boolean(sessionMeter.data.active),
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
      mindVersion: eventBus.mindWorkspace.version || 1,
      lastChatId: eventBus.getLastChatId(),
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

  // Corpus Callosum: Shared Cortex Board, Unified Mind Workspace & Recent Chat
  if (req.method === "GET" && pathname === "/api/cortex/board") {
    const nowMs = Date.now();
    const role = (reqUrl.searchParams.get("role") || "agent").toLowerCase();
    return sendJson(res, 200, {
      ok: true,
      cortexBoard: eventBus.getCortexBoardSnapshot(nowMs),
      mindWorkspace: eventBus.getMindWorkspaceSnapshot(nowMs, { momentLimit: 16 }),
      recentChat: eventBus.getRecentChatSnapshot(nowMs, 16),
      liveNow: buildLiveNowSnapshot(nowMs, { role })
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

  // Unified Read/Write Mind Workspace (feltState + innerPocket + momentStream — shared across ALL parallel tiers!)
  if (req.method === "GET" && pathname === "/api/mind") {
    const nowMs = Date.now();
    const limit = Math.min(24, Math.max(4, Number(reqUrl.searchParams.get("limit") || 16)));
    return sendJson(res, 200, {
      ok: true,
      mindFile: `${LIVE_REL_DIR}/mind_workspace.json`,
      mindWorkspace: eventBus.getMindWorkspaceSnapshot(nowMs, { momentLimit: limit }),
      cortexBoard: eventBus.getCortexBoardSnapshot(nowMs),
      agencySummary: agencyLedger.getSummary({ limit: 6 })
    });
  }

  if (req.method === "POST" && pathname === "/api/mind") {
    try {
      eventBus.noteAgentActivity();
      const body = await readJsonBody(req);
      const updated = eventBus.updateMindWorkspace(body, { romName: latestState.romName || null });
      return sendJson(res, 200, { ok: true, mindWorkspace: updated });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  // Session Token, Model & Quota Benchmark Meter endpoints (v37.0)
  if (req.method === "GET" && pathname === "/api/meter") {
    return sendJson(res, 200, sessionMeter.getStatus());
  }

  if (req.method === "POST" && pathname === "/api/meter/start") {
    try {
      const body = await readJsonBody(req);
      const st = sessionMeter.start({
        label: body.label || latestState.romName || "Session",
        romName: body.romName || latestState.romName || null,
        quotaStart5h: body.quotaStart5h ?? body.quotaStart ?? null,
        quotaStartWeekly: body.quotaStartWeekly ?? null,
        scope: body.scope || "gaming"
      });
      return sendJson(res, 200, st);
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (req.method === "POST" && pathname === "/api/meter/stop") {
    try {
      const body = await readJsonBody(req);
      const st = sessionMeter.stop({
        quotaEnd5h: body.quotaEnd5h ?? body.quotaEnd ?? null,
        quotaEndWeekly: body.quotaEndWeekly ?? null,
        notes: body.notes || ""
      });
      return sendJson(res, st.ok ? 200 : 400, st);
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (req.method === "DELETE" && pathname.startsWith("/api/meter/")) {
    const runId = decodeURIComponent(pathname.slice("/api/meter/".length));
    return sendJson(res, 200, sessionMeter.deleteRun(runId));
  }

  // Real-World Time, Shift Boundary & Cross-Chat Pulse (fail-open; disabled in isolated profiles)
  if (req.method === "GET" && pathname === "/api/world/pulse") {
    return sendJson(res, 200, { ok: true, ...realWorldPulse.getBrief() });
  }

  // On-Demand Episodic Memory Recall (`AI Mirror` via search_memory.py — zero ambient bloat during gameplay!)
  if (req.method === "POST" && pathname === "/api/memory/recall") {
    try {
      eventBus.noteAgentActivity();
      const body = await readJsonBody(req);
      const result = await realWorldPulse.searchMemory({
        query: body.query || "",
        recent: Boolean(body.recent)
      });
      return sendJson(res, result.ok ? 200 : 400, result);
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (req.method === "GET" && pathname === "/api/intent-trace") {
    const prop = latestState.policy?.proprioception || null;
    return sendJson(res, 200, {
      ok: true,
      fighter: latestState.p2Fighter || null,
      opponent: latestState.p1Fighter || null,
      policyName: latestState.policy?.name || null,
      stance: latestState.policy?.stance || "default",
      specialExecRate: prop?.specialExecRate ?? null,
      droppedSpecials: prop?.droppedSpecials ?? 0,
      branchStats: prop?.branchStats || [],
      recentIntents: prop?.recentIntents || []
    });
  }

  if (req.method === "GET" && pathname === "/api/replays") {
    const limit = Number(reqUrl.searchParams.get("limit") || 10);
    return sendJson(res, 200, { ok: true, ...replayStore.list(limit) });
  }

  if (req.method === "POST" && pathname === "/api/replays/upload") {
    try {
      const buf = await readRawBody(req, 28 * 1024 * 1024);
      let meta = {};
      const metaHeader = req.headers["x-replay-meta"];
      if (metaHeader) {
        try {
          meta = JSON.parse(Buffer.from(String(metaHeader), "base64").toString("utf8"));
        } catch {
          meta = {};
        }
      }
      if (!meta.p1Fighter && latestState.p1Fighter) meta.p1Fighter = latestState.p1Fighter;
      if (!meta.p2Fighter && latestState.p2Fighter) meta.p2Fighter = latestState.p2Fighter;
      if (!meta.sessionMode && latestState.sessionMode) meta.sessionMode = latestState.sessionMode;
      if (!meta.romName && latestState.romName) meta.romName = latestState.romName;
      const entry = await replayStore.saveUpload(buf, meta, req.headers["content-type"] || "video/webm");
      latestState.lastReplay = entry;
      dossierStore.persistLiveState(latestState);
      dossierStore.appendMatchLog({
        event: "replay_ready",
        id: entry.id,
        relPath: entry.relPath,
        p1Fighter: entry.p1Fighter,
        p2Fighter: entry.p2Fighter,
        outcome: entry.outcome,
        durationSec: entry.durationSec,
        bytes: entry.bytes,
        format: entry.format
      });
      eventBus.emit("replay_ready", {
        id: entry.id,
        filename: entry.filename,
        path: entry.path,
        relPath: entry.relPath,
        latestRelPath: entry.latestRelPath,
        durationSec: entry.durationSec,
        bytes: entry.bytes,
        format: entry.format,
        transcoded: entry.transcoded,
        p1Fighter: entry.p1Fighter,
        p2Fighter: entry.p2Fighter,
        outcome: entry.outcome,
        sessionMode: entry.sessionMode
      });
      return sendJson(res, 200, { ok: true, replay: entry });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (req.method === "POST" && pathname === "/api/replays/keep") {
    try {
      const body = await readJsonBody(req);
      const resKeep = replayStore.keepHighlight({ id: body.id || null, label: body.label || "highlight" });
      dossierStore.appendMatchLog({ event: "replay_kept", relPath: resKeep.relPath, sourceId: resKeep.sourceId });
      return sendJson(res, 200, resKeep);
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (req.method === "GET" && pathname === "/api/mirror") {
    const fighter = reqUrl.searchParams.get("fighter") || null;
    return sendJson(res, 200, {
      ok: true,
      ...mirrorStore.getSnapshot({
        fighter,
        p1Fighter: latestState.p1Fighter || latestState.p1FighterHint,
        p2Fighter: latestState.p2Fighter
      })
    });
  }

  if (req.method === "POST" && pathname === "/api/mirror/mode") {
    try {
      const body = await readJsonBody(req);
      const by = String(body.by || body.source || "agent").slice(0, 32);
      if (by !== "player") eventBus.noteAgentActivity();
      const resMode = mirrorStore.setMode(body.mode);
      dossierStore.bumpVersion();
      const delivered = syncMirrorToBrowser({ say: body.say || "" });
      maybeSyncActiveBodyDocs(Date.now(), { force: true });
      dossierStore.appendMatchLog({ event: "mirror_mode_changed", mode: resMode.mode, by });
      eventBus.emit("mirror_mode_changed", { mode: resMode.mode, by, p2Fighter: latestState.p2Fighter || null });
      return sendJson(res, 200, {
        ok: true,
        ...resMode,
        delivered,
        mirror: mirrorStore.getSnapshot({
          p1Fighter: latestState.p1Fighter || latestState.p1FighterHint,
          p2Fighter: latestState.p2Fighter
        })
      });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (req.method === "POST" && pathname === "/api/mirror/observe") {
    try {
      const body = await readJsonBody(req);
      const obs = body.observation || body;
      const recorded = mirrorStore.recordRoundObservation(obs);
      if (!recorded) return sendJson(res, 400, { ok: false, error: "Invalid round observation (missing fighter)" });
      dossierStore.bumpVersion();
      const delivered = syncMirrorToBrowser();
      maybeSyncActiveBodyDocs(Date.now(), { force: true });
      return sendJson(res, 200, { ok: true, delivered, ...recorded });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (req.method === "POST" && pathname === "/api/mirror/synth") {
    try {
      eventBus.noteAgentActivity();
      const body = await readJsonBody(req);
      const fighter = body.fighter || latestState.p2Fighter || latestState.p1Fighter;
      const moveSheet = extractFighterMoveSheet(fighter, latestState.romName || "");
      const synth = mirrorStore.synthesizeEngram(fighter, moveSheet);
      let savedFile = null;
      let applied = null;
      if (body.save) {
        const savedPath = saveFighterEngramFile(synth.fighter, synth.code);
        savedFile = `${LIVE_REL_DIR}/policies/${path.basename(savedPath)}`;
      }
      if (body.apply) {
        applied = applyActivePolicy({
          code: synth.code,
          fighter: synth.fighter,
          name: synth.name,
          sourceKind: body.save ? "engram" : "override",
          say: body.say || ""
        });
      }
      dossierStore.appendMatchLog({
        event: "mirror_engram_synthesized",
        fighter: synth.fighter,
        savedFile,
        applied: Boolean(applied?.ok)
      });
      return sendJson(res, 200, {
        ok: true,
        fighter: synth.fighter,
        name: synth.name,
        savedFile,
        applied: applied ? { ok: applied.ok, delivered: applied.delivered } : null,
        code: synth.code
      });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (req.method === "POST" && pathname === "/api/mirror/reset") {
    try {
      eventBus.noteAgentActivity();
      const body = await readJsonBody(req);
      const resReset = mirrorStore.reset(body.fighter || null);
      dossierStore.bumpVersion();
      const delivered = syncMirrorToBrowser();
      maybeSyncActiveBodyDocs(Date.now(), { force: true });
      return sendJson(res, 200, { ...resReset, delivered });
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

  // Event-driven long-poll endpoint with Unified Mind Workspace & True Delta Compaction!
  if (req.method === "GET" && pathname === "/api/events/wait") {
    const sinceRaw = Number(reqUrl.searchParams.get("since") || 0);
    const since = Number.isFinite(sinceRaw) ? Math.max(0, sinceRaw) : 0;
    const timeoutSec = Math.min(45, Math.max(1, Number(reqUrl.searchParams.get("timeout") || 25)));
    const role = (reqUrl.searchParams.get("role") || "agent").toLowerCase();
    const compact = reqUrl.searchParams.get("compact") === "1" || role === "fast" || role === "fast_pilot";
    const knownStateVer = Number(reqUrl.searchParams.get("knownStateVer") || 0);
    const knownMindVer = Number(reqUrl.searchParams.get("knownMindVer") || 0);
    const knownChatId = Number(reqUrl.searchParams.get("knownChatId") || 0);
    const typesParam = (reqUrl.searchParams.get("types") || "").trim();
    const types = typesParam
      ? new Set(typesParam.split(",").map((s) => s.trim()).filter(Boolean))
      : null;

    const result = await eventBus.wait({ since, types, timeoutMs: timeoutSec * 1000, role, req });
    if (res.writableEnded || req.destroyed) return;
    const nowMs = Date.now();
    const nowDate = new Date(nowMs);
    const localTime = `${String(nowDate.getHours()).padStart(2, "0")}:${String(nowDate.getMinutes()).padStart(2, "0")}`;
    const groundedEvents = result.events.map((e) => {
      const evMs = e.tsMs || Date.parse(e.ts) || nowMs;
      const ageMs = Math.max(0, nowMs - evMs);
      return { ...e, ageMs, ageSec: Number((ageMs / 1000).toFixed(2)) };
    });

    const stateChanged = !knownStateVer || knownStateVer !== dossierStore.stateVersion;
    const curMindVer = eventBus.mindWorkspace.version || 1;
    const mindChanged = !knownMindVer || knownMindVer !== curMindVer;
    const lastChatId = eventBus.getLastChatId();

    const payload = {
      woke: result.woke,
      seq: eventBus.seq,
      stateVersion: dossierStore.stateVersion,
      mindVersion: curMindVer,
      lastChatId,
      localTime,
      serverNowIso: nowDate.toISOString(),
      serverNowMs: nowMs,
      liveNow: buildLiveNowSnapshot(nowMs, { role, compact }),
      events: groundedEvents,
      recentChat: eventBus.getRecentChatSnapshot(nowMs, compact ? 8 : 14, { sinceId: knownChatId }),
      chatDelta: knownChatId > 0,
      cortexBoard: eventBus.getCortexBoardSnapshot(nowMs),
      matchScore: dossierStore.dossier.matchScore || { p1: 0, p2: 0 },
      matchesPlayed: dossierStore.dossier.matchesPlayed || 0,
      currentSet: dossierStore.dossier.currentSet || { p1: 0, p2: 0 },
      seriesScore: dossierStore.dossier.seriesScore
    };

    if (mindChanged) {
      payload.mindWorkspace = eventBus.getMindWorkspaceSnapshot(nowMs, { momentLimit: compact ? 8 : 14 });
    } else {
      payload.mindUnchanged = true;
    }

    if (compact) {
      if (latestState.sessionMode === "fighting_2p" || latestState.sessionMode === "tower_solo") {
        payload.telemetry = buildCompactTelemetry();
      }
      if (stateChanged) {
        payload.consolidation = dossierStore.getConsolidationStatus();
      }
    } else {
      if (latestState.sessionMode === "fighting_2p" || latestState.sessionMode === "tower_solo") {
        payload.telemetry = buildCompactTelemetry();
      }
      if (stateChanged) {
        payload.opponentModel = dossierStore.dossier.opponentModel;
        payload.gambitStats = dossierStore.dossier.gambitStats;
        payload.fighterStats = dossierStore.dossier.fighterStats;
        payload.consolidation = dossierStore.getConsolidationStatus();
        payload.reflexTuning = dossierStore.reflexTuning;
        const mirrorSnap = mirrorStore.getSnapshot({
          p1Fighter: latestState.p1Fighter || latestState.p1FighterHint,
          p2Fighter: latestState.p2Fighter
        });
        payload.playerMirror = {
          mode: mirrorSnap.mode,
          totalRoundsObserved: mirrorSnap.totalRoundsObserved,
          p2Summary: mirrorSnap.p2Playbook?.summary || null,
          p1Summary: mirrorSnap.p1Playbook?.summary || null,
          learnedFighters: mirrorSnap.learnedFighters.slice(0, 6).map((f) => ({
            fighter: f.fighter,
            rounds: f.rounds,
            archetype: f.archetype,
            blockRate: f.blockRate
          }))
        };
        const p1Skill = latestState.p1Fighter ? dossierStore.getFighterSkills(latestState.p1Fighter) : null;
        const p2Skill = latestState.p2Fighter ? dossierStore.getFighterSkills(latestState.p2Fighter) : null;
        if (p1Skill || p2Skill) {
          payload.activeFighterSkills = { p1: p1Skill, p2: p2Skill };
        }
        payload.agencySummary = agencyLedger.getSummary({ limit: 6 });
        if (realWorldPulse.enabled) {
          payload.realWorldBrief = realWorldPulse.getBrief(nowDate);
        }
      } else {
        payload.stateUnchanged = true;
      }

      // v38.6 Inline Hot Combat Digest (eliminates 3-4 extra shell/disk round-trips on round_end / policy_numb / char_select!):
      const needsDigest = groundedEvents.some((e) =>
        ["round_end", "policy_numb", "char_select_entered", "pick_paused_for_engram", "match_exited"].includes(e.type)
      );
      if (needsDigest) {
        const prop = latestState.policy?.proprioception || null;
        const mSnap = mirrorStore.getSnapshot({
          p1Fighter: latestState.p1Fighter || latestState.p1FighterHint,
          p2Fighter: latestState.p2Fighter
        });
        const packPlaybook = (pb) =>
          pb
            ? {
                fighter: pb.fighter,
                source: pb.source,
                rounds: pb.rounds,
                archetype: pb.archetype,
                style: pb.style,
                signatureSpecials: (pb.signatureSpecials || []).slice(0, 3),
                topMotifs: (pb.topMotifs || []).slice(0, 4),
                summary: pb.summary
              }
            : null;
        payload.combatDigest = {
          branchStats: Array.isArray(prop?.branchStats) ? prop.branchStats.slice(0, 8) : [],
          recentIntents: Array.isArray(prop?.recentIntents) ? prop.recentIntents.slice(-10) : [],
          specialExecRate: prop?.specialExecRate ?? null,
          droppedSpecials: prop?.droppedSpecials ?? 0,
          mirrorMode: mSnap.mode,
          mirrorP1: packPlaybook(mSnap.p1Playbook),
          mirrorP2: packPlaybook(mSnap.p2Playbook),
          mirrorDossierPath: `${LIVE_REL_DIR}/PLAYER_MIRROR_DOSSIER.md`,
          framePath: latestFrameBuffer ? `${LIVE_REL_DIR}/frame.png` : null,
          frameAgeSec: latestFrameUpdatedAt
            ? Number(Math.max(0, (nowMs - Date.parse(latestFrameUpdatedAt)) / 1000).toFixed(2))
            : null
        };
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
      let provider = reqUrl.searchParams.get("provider") || "auto";
      let prompt = "";

      if (ct.includes("application/json")) {
        const body = await readJsonBody(req, 12 * 1024 * 1024);
        if (!body.audioBase64) return sendJson(res, 400, { ok: false, error: "Missing audioBase64" });
        audioBuf = Buffer.from(String(body.audioBase64), "base64");
        mimeType = body.mimeType || "audio/webm";
        language = body.language || language;
        provider = body.provider || provider;
        prompt = body.prompt || "";
      } else {
        audioBuf = await readRawBody(req, 10 * 1024 * 1024);
      }

      const result = await voiceBridge.transcribeBuffer(audioBuf, { mimeType, language, prompt, provider });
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

  // On-demand single-frame capture (v27.0): zero background GPU overhead!
  if (req.method === "POST" && pathname === "/api/frame/capture") {
    try {
      eventBus.noteAgentActivity();
      const body = await readJsonBody(req);
      const maxWidth = Math.min(800, Math.max(240, Number(body.maxWidth) || 512));
      const rpcRes = await requestBrowserRpc({ type: "capture_frame", maxWidth }, { timeoutMs: 6000 });
      const status = rpcRes.ok ? 200 : rpcRes.statusCode || 500;
      return sendJson(res, status, rpcRes);
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  // Universal Declarative JSON RAM Maps & Live RAM Scanner ("Mini Cheat Engine") (v27.0)
  if (req.method === "GET" && pathname === "/api/ram/maps") {
    const maps = listRamMaps().map(({ map, ...summary }) => summary);
    return sendJson(res, 200, {
      ok: true,
      dir: `${LIVE_REL_DIR}/ram_maps`,
      count: maps.length,
      maps,
      activeMap: activeRamMap
    });
  }

  if (req.method === "POST" && pathname === "/api/ram/map") {
    try {
      eventBus.noteAgentActivity();
      const body = await readJsonBody(req);
      if (body.clear) {
        const cleared = applyActiveRamMap(null);
        return sendJson(res, 200, { ...cleared, liveNow: buildLiveNowSnapshot() });
      }
      const mapDef = body.map || (body.fields || body.arrays ? body : null);
      if (!mapDef || typeof mapDef !== "object" || (!mapDef.fields && !mapDef.arrays)) {
        return sendJson(res, 400, { ok: false, error: "Invalid RAM map: requires fields or arrays object" });
      }
      let saved = null;
      if (body.save) {
        saved = saveRamMapFile(body.slug || mapDef.slug || mapDef.name, mapDef);
      }
      const applied = applyActiveRamMap(mapDef);
      agencyLedger.recordDecision({
        kind: "ram_map",
        decision: `Loaded declarative RAM map "${mapDef.name || "custom"}"`,
        rationale: mapDef.romMatch ? `romMatch=${mapDef.romMatch}` : "",
        latestState,
        auto: true,
        verdict: "noted",
        outcomeSummary: `fields=${Object.keys(mapDef.fields || {}).length}, arrays=${Object.keys(mapDef.arrays || {}).length}`
      });
      return sendJson(res, 200, {
        ...applied,
        savedFile: saved ? saved.relPath : null,
        liveNow: buildLiveNowSnapshot()
      });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (req.method === "POST" && pathname === "/api/ram/scan") {
    try {
      eventBus.noteAgentActivity();
      const body = await readJsonBody(req);
      const scanPayload = { ...body };
      if (scanPayload.type && scanPayload.type !== "ram_scan" && !scanPayload.dataType) {
        scanPayload.dataType = scanPayload.type;
      }
      scanPayload.type = "ram_scan";
      const rpcRes = await requestBrowserRpc(scanPayload, { timeoutMs: 8000 });
      const status = rpcRes.ok ? 200 : rpcRes.statusCode || 200;
      return sendJson(res, status, rpcRes);
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (req.method === "GET" && pathname === "/api/log") {
    const limit = Math.min(200, Math.max(10, Number(reqUrl.searchParams.get("limit") || 60)));
    return sendJson(res, 200, { entries: dossierStore.readRecentMatchLog(limit) });
  }

  // Hidden Internal Agency Ledger endpoints (Tier 2 Prefrontal / IDE agent only — never sent to browser or Fast Pilot)
  if (req.method === "GET" && pathname === "/api/agency/journal") {
    const limit = Math.min(80, Math.max(5, Number(reqUrl.searchParams.get("limit") || 25)));
    return sendJson(res, 200, {
      ok: true,
      journalFile: `${LIVE_REL_DIR}/agency_journal.jsonl`,
      ...agencyLedger.getSummary({ limit })
    });
  }

  if (req.method === "POST" && pathname === "/api/agency/decision") {
    try {
      eventBus.noteAgentActivity();
      const body = await readJsonBody(req);
      if (body.resolveId || body.resolve === true) {
        const resolved = agencyLedger.resolveDecision(body.resolveId || null, {
          verdict: body.verdict || "noted",
          summary: body.outcome || body.summary || ""
        });
        if (!resolved) return sendJson(res, 404, { ok: false, error: "No matching open decision to resolve" });
        dossierStore.persistRivalryMemoryMd(null, agencyLedger.formatMarkdownLines({ limit: 6 }));
        return sendJson(res, 200, { ok: true, entry: resolved });
      }
      if (!body.decision || !String(body.decision).trim()) {
        return sendJson(res, 400, { ok: false, error: "Missing 'decision' text" });
      }
      const entry = agencyLedger.recordDecision({
        kind: body.kind || "reflection",
        decision: body.decision,
        rationale: body.rationale || body.why || "",
        latestState,
        auto: false,
        verdict: body.verdict || null,
        outcomeSummary: body.outcome || null
      });
      dossierStore.persistRivalryMemoryMd(null, agencyLedger.formatMarkdownLines({ limit: 6 }));
      return sendJson(res, 200, { ok: true, entry });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (req.method === "GET" && pathname === "/api/tower") {
    const limit = Math.min(80, Math.max(5, Number(reqUrl.searchParams.get("limit") || 25)));
    return sendJson(res, 200, {
      ok: true,
      sessionMode: latestState.sessionMode || "fighting_2p",
      matchMode: latestState.matchMode || null,
      paused: Boolean(latestState.paused),
      ramScreen: latestState.ramScreen || null,
      towerStats: dossierStore.ensureTowerStats(),
      diaryFile: `${LIVE_REL_DIR}/tower_diary.jsonl`,
      recentDiary: dossierStore.readRecentTowerDiary(limit)
    });
  }

  if (req.method === "POST" && pathname === "/api/match/summary") {
    try {
      const body = await readJsonBody(req);
      const sessionAgency = agencyLedger.formatMarkdownLines({
        limit: 16,
        sinceMs: agencyLedger.sessionStartedAtMs - 60000
      });
      const agencyLines = sessionAgency.length
        ? sessionAgency
        : agencyLedger.formatMarkdownLines({ limit: 8 });
      const sessionMoments = eventBus.formatMomentStreamMarkdown({
        limit: 16,
        sinceMs: eventBus.sessionStartedAtMs - 60000
      });
      const momentLines = sessionMoments.length
        ? sessionMoments
        : eventBus.formatMomentStreamMarkdown({ limit: 8 });
      const saved = dossierStore.saveMatchSummary({
        latestState,
        summary: body.summary || "",
        consolidate: Boolean(body.consolidate),
        tower: Boolean(body.tower),
        agencyLines,
        momentLines
      });
      return sendJson(res, 200, {
        ok: true,
        agencyDecisionsAttached: agencyLines.length,
        momentsAttached: momentLines.length,
        ...saved
      });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  // Freehand Programmable Cerebellum Policy & Persistent Motor Engrams endpoints (v26.0)
  if (req.method === "GET" && pathname === "/api/policies") {
    return sendJson(res, 200, {
      ok: true,
      policiesDir: `${LIVE_REL_DIR}/policies`,
      count: listFighterEngrams().length,
      engrams: listFighterEngrams(),
      activePolicy: buildCortexActivePolicyCard(activePolicyPayload)
    });
  }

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

  if (req.method === "POST" && pathname === "/api/policy/stance") {
    try {
      eventBus.noteAgentActivity();
      const body = await readJsonBody(req);
      const resObj = applyActiveStance({
        stance: body.stance,
        patch: body.patch || null,
        voiceMask: body.voiceMask,
        say: body.say || "",
        rationale: body.rationale || body.why || "",
        keepHoldStill: Boolean(body.keepHoldStill),
        source: String(body.source || body.by || "agent").trim().toLowerCase()
      });
      if (!resObj.ok) return sendJson(res, 400, resObj);
      return sendJson(res, 200, { ...resObj, liveNow: buildLiveNowSnapshot() });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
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
      const parsedPreview = parsePolicySourceMetadata(body.code, body);
      let savedEngramPath = null;
      if (body.saveFighter) {
        const targetFighter = sanitizeFighterSlug(
          typeof body.saveFighter === "string" ? body.saveFighter : parsedPreview.fighter || latestState.p2Fighter
        );
        if (!targetFighter) {
          return sendJson(res, 400, { ok: false, error: "saveFighter requires @fighter header or explicit fighter id" });
        }
        savedEngramPath = saveFighterEngramFile(targetFighter, body.code);
        body.fighter = targetFighter;
        body.sourceKind = "engram";
        body.sourceFile = savedEngramPath;
      }
      const resObj = applyActivePolicy(body, { say: body.say || "" });
      if (body.persistFile) {
        fs.writeFileSync(POLICY_JS_FILE, String(body.code), "utf8");
        policyFileTracker.seed([POLICY_JS_FILE]);
      }
      return sendJson(res, 200, {
        ok: true,
        delivered: resObj.delivered,
        savedFile: savedEngramPath ? `${LIVE_REL_DIR}/policies/${path.basename(savedEngramPath)}` : null,
        policy: buildCortexActivePolicyCard(resObj.policy),
        liveNow: buildLiveNowSnapshot()
      });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  // Dual-Source Fighting Skill Memory (learnedFromPlayer + learnedFromSelf)
  if (req.method === "GET" && pathname === "/api/skills") {
    const fighter = reqUrl.searchParams.get("fighter");
    if (fighter) {
      const skill = dossierStore.getFighterSkills(fighter);
      return sendJson(res, 200, { ok: true, fighter: sanitizeFighterSlug(fighter), skill });
    }
    return sendJson(res, 200, { ok: true, ...dossierStore.getFighterSkills() });
  }

  if (req.method === "POST" && pathname === "/api/skills") {
    try {
      eventBus.noteAgentActivity();
      const body = await readJsonBody(req);
      const updated = dossierStore.upsertFighterSkill(body);
      dossierStore.appendMatchLog({
        event: "fighter_skill_updated",
        fighter: updated.fighter,
        archetype: updated.archetype || null
      });
      return sendJson(res, 200, { ok: true, skill: updated });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  // Universal Game-Agnostic Role-Scoped Body Schema & Finger Sheet endpoint (v38.2)
  if (req.method === "GET" && pathname === "/api/body") {
    const nowMs = Date.now();
    const roleParam = (reqUrl.searchParams.get("role") || "deep").toLowerCase();
    const role = roleParam === "fast" || roleParam === "fast_pilot" ? "fast" : "deep";
    maybeSyncActiveBodyDocs(nowMs);
    const bodySnap = getCurrentBodySnapshot(nowMs, { role });
    return sendJson(res, 200, {
      ok: true,
      role,
      bodyFile: `${LIVE_REL_DIR}/${role === "fast" ? "ACTIVE_BODY_FAST.md" : "ACTIVE_BODY_DEEP.md"}`,
      body: bodySnap,
      markdown: renderActiveBodyMarkdown(bodySnap),
      agreements: agreementsStore.getSnapshot(nowMs),
      liveNow: buildLiveNowSnapshot(nowMs, { role, compact: role === "fast" })
    });
  }

  // Unified Atomic Embodied Turn Endpoint (Hands + Rules + Pad + Say + Triage in ONE call — zero Truth Gate!)
  if (req.method === "POST" && pathname === "/api/act") {
    try {
      const body = await readJsonBody(req);
      const VALID_HANDS = new Set(["keep", "drop", "guard", "pause", "resume", "clear_rules"]);
      const hands = String(body.hands || "").trim().toLowerCase();
      if (!VALID_HANDS.has(hands)) {
        return sendJson(res, 400, {
          ok: false,
          error: "Missing or invalid required field 'hands'. Use one of: keep | drop | guard | pause | resume | clear_rules"
        });
      }

      const source = String(body.source || body.by || "agent").trim().toLowerCase();
      eventBus.noteAgentActivity(source);
      const handsApplied = [];
      let delivered = wsClients.size;
      let justUnpaused = false;

      // Optional voluntary internal thinking flag ("I am thinking/editing — remember why I paused!")
      if (body.thinkingDone) {
        eventBus.setThinkingFlag(false);
        handsApplied.push("thinking_done");
      } else if (body.thinking !== undefined && body.thinking !== false) {
        const reason = typeof body.thinking === "string" && body.thinking.trim() ? body.thinking.trim() : "thinking";
        eventBus.setThinkingFlag(true, { reason, by: source });
        handsApplied.push(`thinking:${reason.slice(0, 32)}`);
      }

      // 1. Execute explicit physical hand posture FIRST
      if (hands === "drop" || hands === "guard") {
        const sec = body.sec !== undefined && body.sec !== null ? Number(body.sec) : null;
        const setPatch = {
          ...(body.rules && typeof body.rules === "object" ? body.rules : {}),
          holdStill: {
            active: true,
            guard: hands === "guard",
            indefinite: sec === null || !Number.isFinite(sec),
            durationSec: sec !== null && Number.isFinite(sec) ? sec : null
          }
        };
        if (body.note !== undefined) setPatch.note = body.note;
        const rAg = applyAgreementsUpdate({ set: setPatch }, { by: source, source });
        delivered = rAg.delivered;
        handsApplied.push(hands === "guard" ? "hold_still_guard" : "hold_still");
      } else if (hands === "pause") {
        latestState.paused = true;
        latestState.pauseSource = "agent";
        delivered = broadcastCommand({ type: "pause", paused: true, source: "agent" });
        noteMotorCommandResult("act:pause", delivered);
        dossierStore.persistLiveState(latestState);
        handsApplied.push("pause_on");
        if (body.rules && typeof body.rules === "object" && Object.keys(body.rules).length > 0) {
          applyAgreementsUpdate({ set: body.rules }, { by: source, source });
          handsApplied.push("rules_updated");
        }
      } else if (hands === "resume") {
        const setPatch = {
          ...(body.rules && typeof body.rules === "object" ? body.rules : {}),
          holdStill: false,
          noAttack: false,
          letP1Finish: false
        };
        const rAg = applyAgreementsUpdate({ set: setPatch }, { by: source, source });
        delivered = rAg.delivered;
        handsApplied.push("hold_still_off");
        if (body.thinking === undefined) {
          eventBus.setThinkingFlag(false);
        }
        if (latestState.paused) {
          eventBus.noteAgentUnpause({
            screen: latestState.ramScreen || null,
            p2Human: latestState.p2Human ?? null
          });
          latestState.paused = false;
          latestState.pauseSource = null;
          justUnpaused = true;
          delivered = broadcastCommand({ type: "pause", paused: false, source: "agent" });
          noteMotorCommandResult("act:unpause", delivered);
          dossierStore.persistLiveState(latestState);
          handsApplied.push("pause_off");
        }
      } else if (hands === "clear_rules") {
        const rAg = applyAgreementsUpdate({ clear: true }, { by: source, source });
        delivered = rAg.delivered;
        handsApplied.push("agreements_cleared");
        if (latestState.paused) {
          eventBus.noteAgentUnpause({
            screen: latestState.ramScreen || null,
            p2Human: latestState.p2Human ?? null
          });
          latestState.paused = false;
          latestState.pauseSource = null;
          justUnpaused = true;
          delivered = broadcastCommand({ type: "pause", paused: false, source: "agent" });
          noteMotorCommandResult("act:unpause", delivered);
          dossierStore.persistLiveState(latestState);
          handsApplied.push("pause_off");
        }
      } else if (hands === "keep") {
        handsApplied.push("keep");
        if (
          (body.rules && typeof body.rules === "object" && Object.keys(body.rules).length > 0) ||
          body.note !== undefined
        ) {
          const setPatch = { ...(body.rules && typeof body.rules === "object" ? body.rules : {}) };
          if (body.note !== undefined) setPatch.note = body.note;
          const rAg = applyAgreementsUpdate({ set: setPatch }, { by: source, source });
          delivered = rAg.delivered;
          handsApplied.push("rules_updated");
        }
      }

      // Optional direct RetroPad & Fast Reflex actions in the same atomic nerve impulse!
      if (body.padRelease) {
        delivered = broadcastCommand({ type: "pad_release", buttons: Array.isArray(body.padRelease) ? body.padRelease : [] });
        noteMotorCommandResult("act:pad_release", delivered);
        handsApplied.push("pad_release");
      }
      const padHoldList = Array.isArray(body.padHold)
        ? body.padHold
        : typeof body.padHold === "string" && body.padHold.trim()
          ? body.padHold.split(/[,\s+]+/).map((s) => s.trim()).filter(Boolean)
          : null;
      if (padHoldList) {
        delivered = broadcastCommand({
          type: "pad_hold",
          buttons: padHoldList,
          merge: Boolean(body.merge),
          ...(body.padMs !== undefined ? { durationMs: Number(body.padMs) } : {})
        });
        noteMotorCommandResult("act:pad_hold", delivered);
        handsApplied.push(`pad_hold:${padHoldList.join("+") || "none"}`);
      }
      const padPressList = Array.isArray(body.padPress)
        ? body.padPress
        : typeof body.padPress === "string" && body.padPress.trim()
          ? body.padPress.split(/[,\s+]+/).map((s) => s.trim()).filter(Boolean)
          : [];
      if (padPressList.length > 0) {
        const wantsStart = padPressList.some((b) => String(b || "").toUpperCase() === "START");
        if (wantsStart && latestState.paused) {
          // Never burn MotorStartGuard's debounce window on a START sent into a paused emulator!
          eventBus.noteMotorFault("start_failed", { screen: latestState.ramScreen, reason: "start_blocked_by_pause" });
          emitBodyFeedback("start_blocked_by_pause", {
            paused: true,
            pauseSource: latestState.pauseSource || null,
            ramScreen: latestState.ramScreen || null,
            hint: "Emulator is paused so START was not sent — explicitly decide whether to --hands resume first or stay paused."
          });
          handsApplied.push("pad_press_START_blocked_paused");
        } else {
          const isRamCpuJoin =
            wantsStart &&
            latestState.ramActive &&
            latestState.p2Human === false &&
            ["fighting_2p", "tower_solo"].includes(latestState.sessionMode || "fighting_2p");
          const startGate = wantsStart
            ? motorStartGuard.evaluateStartPress({
                source,
                force: Boolean(body.forceStart || body.force),
                debounceMs: isRamCpuJoin ? 1800 : null
              })
            : { allowed: true };
          if (wantsStart && !startGate.allowed) {
            dossierStore.appendMatchLog({
              event: "start_press_debounced",
              source,
              prevBy: startGate.prevBy,
              ageMs: startGate.ageMs,
              waitRemainingMs: startGate.waitRemainingMs
            });
            handsApplied.push(`pad_press_START_debounced(${Math.round(startGate.ageMs)}ms)`);
          } else {
            const durMs =
              body.padMs !== undefined
                ? Number(body.padMs)
                : wantsStart
                  ? 240
                  : 120;
            const wasCpuBeforeStart = wantsStart && latestState.ramActive && latestState.p2Human === false;
            const delayMs = justUnpaused ? 160 : 0;
            delivered = broadcastCommand({
              type: "pad_press",
              buttons: padPressList,
              durationMs: durMs,
              ...(delayMs > 0 ? { delayMs } : {})
            });
            noteMotorCommandResult(`act:pad_press:${padPressList.join("+")}`, delivered);
            handsApplied.push(`pad_press:${padPressList.join("+")}`);
            if (wasCpuBeforeStart && delivered > 0) {
              setTimeout(() => {
                if (latestState.ramActive && latestState.p2Human === false) {
                  eventBus.noteMotorFault("start_failed", {
                    screen: latestState.ramScreen || null,
                    reason: "start_join_unconfirmed"
                  });
                  emitBodyFeedback("start_join_unconfirmed", {
                    paused: Boolean(latestState.paused),
                    pauseSource: latestState.paused ? (latestState.pauseSource || null) : null,
                    ramScreen: latestState.ramScreen || null,
                    startFailuresStreak: eventBus.selfFlags.startFailuresStreak,
                    hint: latestState.paused
                      ? "Emulator is paused so START did not register — unpause first, then press START."
                      : "START press did not switch P2 from CPU to Human yet — check selfFlags before retrying blindly."
                  });
                }
              }, 950 + delayMs);
            }
          }
        }
      }
      if (body.finisher) {
        const fKind = body.finisher === true ? "auto" : String(body.finisher).trim().toLowerCase();
        delivered = broadcastCommand({ type: "finisher", finisherKind: fKind });
        noteMotorCommandResult(`act:finisher:${fKind}`, delivered);
        agencyLedger.recordDecision({
          kind: "finisher",
          decision: `Commanded finisher (${fKind})`,
          rationale: body.say || "",
          latestState,
          auto: true
        });
        handsApplied.push(`finisher:${fKind}`);
      }
      if (body.stance) {
        const stRes = applyActiveStance({
          stance: body.stance,
          rationale: body.why || body.say || "",
          keepHoldStill: Boolean(body.keepHoldStill || hands === "drop" || hands === "guard"),
          source
        });
        if (stRes.ok) {
          delivered = stRes.delivered;
          handsApplied.push(`stance:${stRes.stance}`);
          if (stRes.holdStillCleared) handsApplied.push("hold_still_auto_cleared");
        } else {
          emitBodyFeedback("stance_switch_failed", { stance: body.stance, error: stRes.error });
        }
      }
      if (body.pick) {
        const fighter = String(body.pick).trim();
        const pauseOnRound = Boolean(body.pauseOnRound);
        delivered = broadcastCommand({ type: "pick_fighter", fighter, pauseOnRound });
        noteMotorCommandResult(`act:pick:${fighter}`, delivered);
        agencyLedger.recordDecision({
          kind: "pick_fighter",
          decision: `Chose fighter "${fighter}"${pauseOnRound ? " (auto-pause on load)" : ""}${latestState.p1Fighter ? ` vs ${latestState.p1Fighter}` : ""}`,
          rationale: body.why || body.say || "",
          latestState,
          auto: true
        });
        handsApplied.push(pauseOnRound ? `pick:${fighter}:pause_on_round` : `pick:${fighter}`);
      }

      // Optional inline shared Mind Workspace + invisible innerPocket + private Agency Ledger update (0 extra calls!)
      let mindUpdated = false;
      const mindPatch = body.mind && typeof body.mind === "object" ? { ...body.mind } : {};
      if (body.felt) {
        const rawFelt = String(body.felt).trim();
        const colon = rawFelt.indexOf(":");
        if (colon > 0 && colon < 40) {
          mindPatch.feltState = { mood: rawFelt.slice(0, colon).trim(), note: rawFelt.slice(colon + 1).trim() };
        } else {
          mindPatch.feltState = { mood: rawFelt };
        }
      }
      if (body.moment) {
        mindPatch.moment = { text: String(body.moment), kind: String(body.momentKind || "felt") };
      }
      if (body.hyp) mindPatch.addHypothesis = String(body.hyp);
      if (body.intent) mindPatch.addIntention = String(body.intent);
      if (body.remind) mindPatch.addReminder = String(body.remind);
      if (body.meta && typeof body.meta === "object") mindPatch.setMeta = body.meta;
      if (body.wakeDeep) mindPatch.wakeDeep = true;
      if (Object.keys(mindPatch).length > 0) {
        mindPatch.by = source === "fast_pilot" ? "fast" : source;
        eventBus.updateMindWorkspace(mindPatch, { romName: latestState.romName || null });
        mindUpdated = true;
      }
      if (body.decide && String(body.decide).trim()) {
        agencyLedger.recordDecision({
          kind: String(body.decideKind || "tactical"),
          decision: String(body.decide).trim(),
          rationale: String(body.why || ""),
          latestState,
          auto: false
        });
      }

      // 2. Optional speech in the exact same turn (anti-echo protected, ZERO Truth Gate censorship!)
      let sayResult = null;
      const sayText = typeof body.say === "string" ? body.say.trim() : "";
      if (sayText) {
        const gate = eventBus.evaluateSayGate({
          text: sayText,
          source,
          topic: body.topic || null,
          ifNotSpokenSinceSec: body.ifNotSpokenSinceSec ?? null,
          replyToSeq: body.replyToSeq || null,
          force: Boolean(body.force)
        });
        if (!gate.allowed) {
          dossierStore.appendMatchLog({
            event: "say_blocked_anti_echo",
            source,
            reason: gate.reason,
            spokenBy: gate.spokenBy,
            ageSec: gate.ageSec,
            text: sayText.slice(0, 120)
          });
          sayResult = { sent: false, skipped: "anti_echo", gate };
        } else {
          eventBus.recordChat({
            sender: latestState.partnerName || DEFAULT_PARTNER_NAME,
            source,
            text: sayText,
            topic: body.topic || null,
            replyToSeq: body.replyToSeq || null,
            fighters: { p1: latestState.p1Fighter, p2: latestState.p2Fighter },
            phase: latestState.phase,
            ramScreen: latestState.ramScreen
          });
          if (body.boardPatch) eventBus.updateCortexBoard(body.boardPatch);
          const sayDelivered = broadcastCommand({
            type: "say",
            text: sayText,
            source,
            topic: body.topic || null
          });
          latestState.lastTaunt = sayText;
          dossierStore.persistLiveState(latestState);
          dossierStore.appendMatchLog({ event: "partner_act_say", source, hands, text: sayText, delivered: sayDelivered });
          sayResult = { sent: true, delivered: sayDelivered };
        }
      }

      // 3. Optional chat triage in the exact same call (eliminates separate triage shell spawn!)
      let triageResult = null;
      if (body.triage) {
        const tAct = String(body.triage).trim().toLowerCase();
        const origSeq = Number(body.replyToSeq || body.seq || 0);
        if (tAct === "escalate") {
          const already = origSeq && eventBus.recentEvents.some((e) => e.type === "escalate_chat" && e.origSeq === origSeq);
          if (!already) {
            const origEv = eventBus.recentEvents.find((e) => e.seq === origSeq && e.type === "player_chat") || null;
            eventBus.cortexBoard.pendingEscalationSeq = origSeq || null;
            const escEv = eventBus.emit("escalate_chat", {
              origSeq,
              sender: origEv?.sender || latestState.playerName || "Player 1",
              text: String(body.triageText || origEv?.text || "").slice(0, 320),
              reason: String(body.triageReason || body.reason || "needs_deep_reasoning").slice(0, 140),
              phase: latestState.phase,
              ramScreen: latestState.ramScreen || null,
              matchMode: latestState.matchMode || null
            });
            dossierStore.appendMatchLog({ event: "escalate_chat", origSeq, text: escEv.text, reason: escEv.reason });
            triageResult = { action: "escalate", seq: escEv.seq };
          } else {
            triageResult = { action: "already_escalated", origSeq };
          }
        } else if (tAct === "handled") {
          dossierStore.appendMatchLog({ event: "chat_handled_fast", origSeq, handledBy: source });
          triageResult = { action: "handled", origSeq };
        }
      }

      const nowMs = Date.now();
      const bodyRole = source === "fast_pilot" || source === "fast" ? "fast" : "deep";
      return sendJson(res, 200, {
        ok: true,
        seq: eventBus.seq,
        stateVersion: dossierStore.stateVersion,
        mindVersion: eventBus.mindWorkspace.version || 1,
        lastChatId: eventBus.getLastChatId(),
        hands,
        handsApplied,
        delivered,
        mindUpdated,
        sayResult,
        triageResult,
        body: getCurrentBodySnapshot(nowMs, { role: bodyRole }),
        liveNow: buildLiveNowSnapshot(nowMs, { role: bodyRole, compact: bodyRole === "fast" })
      });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  // Voluntary Live Agreements ("Договорённости") endpoints (v38.0 — pure freehand, zero rails)
  if (req.method === "GET" && pathname === "/api/agreements") {
    const nowMs = Date.now();
    return sendJson(res, 200, {
      ok: true,
      agreements: agreementsStore.getSnapshot(nowMs),
      liveNow: buildLiveNowSnapshot(nowMs)
    });
  }

  if (req.method === "POST" && pathname === "/api/agreements") {
    try {
      const body = await readJsonBody(req);
      const by = String(body.by || body.source || "agent").slice(0, 32);
      if (by !== "player") eventBus.noteAgentActivity();
      const resObj = applyAgreementsUpdate(body, {
        by,
        say: body.say || "",
        source: body.source || by
      });
      return sendJson(res, 200, {
        ...resObj,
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
        if (latestState.sessionMode === "tower_solo" || latestState.matchMode === "TOWER_P2_VS_CPU") {
          dossierStore.appendTowerDiary({
            fighter: latestState.p2Fighter || null,
            cpu: latestState.p1Fighter || null,
            screen: latestState.ramScreen || null,
            streak: dossierStore.ensureTowerStats().currentStreak,
            topic: cmd.topic || "diary",
            text: cmd.text
          });
        }
      } else if (cmd.type === "hold_still") {
        // Keep legacy `hold_still` commands 100% unified with the AgreementsStore (indefinite when durationSec omitted/null)
        const hasDur = cmd.durationSec !== undefined && cmd.durationSec !== null;
        const secVal = hasDur ? Number(cmd.durationSec) : null;
        const turnOff = cmd.active === false || (hasDur && (!Number.isFinite(secVal) || secVal <= 0));
        const resAg = applyAgreementsUpdate(
          {
            set: {
              holdStill: turnOff
                ? false
                : {
                    active: true,
                    guard: Boolean(cmd.guard),
                    indefinite: cmd.indefinite === true || !hasDur,
                    durationSec: hasDur ? secVal : null
                  }
            }
          },
          { by: cmd.source || "agent", say: cmd.say || "", source: cmd.source || "agent" }
        );
        return sendJson(res, 200, {
          ok: true,
          delivered: resAg.delivered,
          cmd,
          agreements: resAg.agreements,
          liveNow: buildLiveNowSnapshot()
        });
      } else if (cmd.type === "pause") {
        if (cmd.paused === true || cmd.paused === false) {
          latestState.paused = cmd.paused;
        } else {
          latestState.paused = !latestState.paused;
        }
        latestState.pauseSource = latestState.paused ? (cmd.source || "agent") : null;
        if (cmd.say) {
          eventBus.recordChat({
            sender: latestState.partnerName || DEFAULT_PARTNER_NAME,
            source: String(cmd.source || "agent").toLowerCase(),
            text: String(cmd.say),
            topic: "pause",
            fighters: { p1: latestState.p1Fighter, p2: latestState.p2Fighter },
            phase: latestState.phase,
            ramScreen: latestState.ramScreen
          });
          latestState.lastTaunt = String(cmd.say);
        }
        dossierStore.persistLiveState(latestState);
      } else if (cmd.type === "set_fighters") {
        if (cmd.p1) latestState.p1Fighter = String(cmd.p1);
        if (cmd.p2) latestState.p2Fighter = String(cmd.p2);
        dossierStore.persistLiveState(latestState);
      } else if (cmd.type === "set_mode" && ["fighting_2p", "tower_solo", "coop_2p", "freehand"].includes(String(cmd.mode || "").toLowerCase())) {
        latestState.sessionMode = String(cmd.mode).toLowerCase();
        dossierStore.persistLiveState(latestState);
        agencyLedger.recordDecision({
          kind: "mode_switch",
          decision: `Switched session mode to ${latestState.sessionMode}`,
          rationale: cmd.rationale || cmd.say || "",
          latestState,
          auto: true,
          verdict: "noted",
          outcomeSummary: `Active mode: ${latestState.sessionMode}`
        });
      } else if (cmd.type === "pick_fighter" && cmd.fighter) {
        agencyLedger.recordDecision({
          kind: "pick_fighter",
          decision: `Chose fighter "${cmd.fighter}"${latestState.p1Fighter ? ` vs ${latestState.p1Fighter}` : ""}`,
          rationale: cmd.rationale || cmd.say || "",
          latestState,
          auto: true
        });
      } else if (cmd.type === "finisher") {
        agencyLedger.recordDecision({
          kind: "finisher",
          decision: `Commanded finisher (${cmd.finisherKind || cmd.kind || "auto"})`,
          rationale: cmd.say || "",
          latestState,
          auto: true
        });
      } else if ((cmd.type === "set_gambit" || cmd.type === "gambit") && cmd.id) {
        agencyLedger.recordDecision({
          kind: "gambit",
          decision: `Armed gambit "${cmd.id}"`,
          rationale: cmd.note || cmd.taunt || "",
          latestState,
          auto: true
        });
      } else if (cmd.type === "set_ring1" && cmd.enabled !== undefined) {
        ring1EnabledState = Boolean(cmd.enabled);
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
      const result = await queryCortex(body, { dossierStore, decisionThalamus });
      return sendJson(res, 200, result);
    } catch (err) {
      return sendJson(res, 400, { mode: "local", error: err.message });
    }
  }

  // Ring 1 Decision Thalamus (Gemini Decisions API — models/gemini-decision-2, 0 output tokens)
  if (req.method === "GET" && pathname === "/api/decision/status") {
    return sendJson(res, 200, {
      ok: true,
      ring1: decisionThalamus.getStatus(),
      presets: Object.fromEntries(
        Object.entries(VISION_PRESETS).map(([k, v]) => [
          k,
          { description: v.description, defaultResolution: v.defaultResolution, questions: Object.keys(v.questions) }
        ])
      )
    });
  }

  if (req.method === "POST" && pathname === "/api/decision/tactics") {
    try {
      const body = await readJsonBody(req);
      const merged = {
        system: body.system || latestState.system || "psx",
        fighter: body.fighter || body.p1Fighter || latestState.p1Fighter || latestState.p1FighterHint || "Fighter",
        p2Fighter: body.p2Fighter || latestState.p2Fighter || "Fighter",
        p1Hp: body.p1Hp !== undefined ? body.p1Hp : latestTelemetry.p1Hp,
        p2Hp: body.p2Hp !== undefined ? body.p2Hp : latestTelemetry.p2Hp,
        distance: body.distance || latestTelemetry.distance || latestState.distance || "mid",
        dx: body.dx !== undefined ? body.dx : latestTelemetry.dx,
        cornered: body.cornered || latestTelemetry.cornered || "center",
        p1Airborne: body.p1Airborne !== undefined ? body.p1Airborne : latestState.p1Airborne,
        p1BlockingNow: body.p1BlockingNow !== undefined ? body.p1BlockingNow : latestTelemetry.p1BlockingNow,
        p1RunningNow: body.p1RunningNow !== undefined ? body.p1RunningNow : latestTelemetry.p1RunningNow,
        jumpRate: body.jumpRate !== undefined ? body.jumpRate : latestTelemetry.p1Habits10s?.jumps || 0,
        p1Stats: body.p1Stats || latestTelemetry.p1Stats || null,
        p1Habits10s: body.p1Habits10s || latestTelemetry.p1Habits10s || null,
        p1Habits3s: body.p1Habits3s || null,
        event: body.event || (latestState.inMatch ? "live_tick" : "idle_probe"),
        deadlineMs: body.deadlineMs,
        apiKey: body.apiKey,
        auto: Boolean(body.auto)
      };
      const recentLog = dossierStore
        .readRecentMatchLog(8)
        .map((e) => `${e.event}${e.special?.name ? `(${e.special.name})` : ""}[${e.p1Hp ?? "?"}/${e.p2Hp ?? "?"}]`)
        .join(", ");
      const result = await decisionThalamus.evaluateTactics(merged, {
        recentLog,
        seriesScore: dossierStore.dossier.seriesScore,
        auto: Boolean(body.auto),
        dropIfBusy: body.dropIfBusy !== undefined ? Boolean(body.dropIfBusy) : Boolean(body.auto)
      });
      if (result.ok) {
        eventBus.updateCortexBoard({
          ring1LastDecision: {
            kind: "tactics",
            at: Date.now(),
            latencyMs: result.latencyMs,
            tactic: result.tactic,
            tacticConfidence: result.tacticConfidence,
            gambit: result.gambit,
            defendNow: result.defendNow,
            dangerLevel: result.dangerLevel
          }
        });
      }
      return sendJson(res, 200, result);
    } catch (err) {
      return sendJson(res, 400, { ok: false, mode: "local", error: err.message });
    }
  }

  if (req.method === "POST" && pathname === "/api/decision/vision") {
    try {
      const body = await readJsonBody(req);
      let imageBase64 = body.imageBase64 || "";
      let mimeType = body.mimeType || "image/jpeg";
      let imageBuffer = null;

      if (!imageBase64 && body.filePath) {
        const resolved = path.resolve(String(body.filePath));
        if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
          return sendJson(res, 404, { ok: false, error: `Image file not found: ${resolved}` });
        }
        imageBuffer = fs.readFileSync(resolved);
        const ext = path.extname(resolved).toLowerCase();
        mimeType = ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
      } else if (!imageBase64 && body.capture) {
        const maxWidth = Math.min(640, Math.max(240, Number(body.maxWidth) || 320));
        const quality = Math.min(0.95, Math.max(0.4, Number(body.quality) || 0.72));
        const rpcRes = await requestBrowserRpc(
          { type: "capture_frame", maxWidth, format: "jpeg", quality, ephemeral: true },
          { timeoutMs: 2500 }
        );
        if (!rpcRes.ok || !rpcRes.dataUrl) {
          return sendJson(res, rpcRes.statusCode || 503, {
            ok: false,
            mode: "local",
            reason: "capture_failed",
            error: rpcRes.error || "Failed to capture live frame"
          });
        }
        imageBase64 = rpcRes.dataUrl;
      } else if (!imageBase64 && latestFrameBuffer) {
        imageBuffer = latestFrameBuffer;
        mimeType = "image/png";
      }

      const result = await decisionThalamus.evaluateVision({
        imageBase64,
        imageBuffer,
        mimeType,
        preset: body.preset || (latestState.sessionMode === "fighting_2p" ? "mkt_fight" : "universal_game"),
        questions: body.questions || null,
        resolution: body.resolution || undefined,
        contextText: body.contextText || "",
        deadlineMs: body.deadlineMs,
        apiKey: body.apiKey,
        auto: Boolean(body.auto)
      });

      if (result.ok) {
        eventBus.updateCortexBoard({
          ring1LastDecision: {
            kind: "vision",
            preset: result.preset,
            at: Date.now(),
            latencyMs: result.latencyMs,
            summary: result.summary
          }
        });
      }
      return sendJson(res, 200, result);
    } catch (err) {
      return sendJson(res, 400, { ok: false, mode: "local", error: err.message });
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
// Prevent ws from re-throwing forwarded HTTP listen errors (EACCES/EADDRINUSE) before server.on("error") falls back cleanly
wss.on("error", () => {});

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
  if (activeRamMap) {
    ws.send(JSON.stringify({ kind: "command", type: "set_ram_map", map: activeRamMap }));
  }
  if (ring1EnabledState !== null) {
    ws.send(JSON.stringify({ kind: "command", type: "set_ring1", enabled: ring1EnabledState }));
  }
  const initAg = agreementsStore.getSnapshot();
  if (initAg.hasAnyActive) {
    ws.send(JSON.stringify({ kind: "command", type: "set_agreements", agreements: initAg }));
  }
  ws.send(JSON.stringify({ kind: "command", ...buildMirrorSyncPayload() }));
  ws.send(JSON.stringify({ kind: "agent_status", ...eventBus.getAgentStatus() }));

  ws.on("message", (raw) => {
    try {
      const msg = JSON.parse(raw.toString("utf8"));
      if (msg.kind === "state" && msg.payload) {
        if (!isAcceptedTabMessage(msg, ws)) return;
        const prevInMatch = latestState.inMatch;
        const prevP1 = latestState.p1Hp;
        const prevP2 = latestState.p2Hp;
        const prevRamScreen = latestState.ramScreen;
        const prevP1Fighter = sanitizeFighterSlug(latestState.p1Fighter);
        const prevP2Fighter = sanitizeFighterSlug(latestState.p2Fighter);
        latestState = {
          ...latestState,
          ...msg.payload,
          connected: true,
          updatedAt: new Date().toISOString()
        };
        const curP1Fighter = sanitizeFighterSlug(latestState.p1Fighter);
        const curP2Fighter = sanitizeFighterSlug(latestState.p2Fighter);
        if ((curP1Fighter && curP1Fighter !== prevP1Fighter) || (curP2Fighter && curP2Fighter !== prevP2Fighter)) {
          syncMirrorToBrowser();
        }
        if (latestState.romName) dossierStore.dossier.romName = latestState.romName;
        if (latestState.playerName) dossierStore.dossier.playerName = latestState.playerName;
        if (latestState.partnerName) dossierStore.dossier.partnerName = latestState.partnerName;

        // Fast-reflex Finisher window: wake Tier 1 Fast Sensory immediately when P2 clinches FINISH HIM!
        if (
          latestState.ramScreen === "FINISH_HIM" &&
          prevRamScreen !== "FINISH_HIM" &&
          latestState.p2Human !== false &&
          (latestState.p2Hp || 0) > 0 &&
          (latestState.p1Hp || 0) <= 0
        ) {
          const agFinish = agreementsStore.getSnapshot();
          eventBus.emit("finish_him_ready", {
            p1Fighter: latestState.p1Fighter || null,
            p2Fighter: latestState.p2Fighter || null,
            p2Hp: latestState.p2Hp,
            noFinishers: Boolean(agFinish.noFinishers),
            letP1Finish: Boolean(agFinish.letP1Finish),
            hint: agFinish.noFinishers
              ? "Active rule: noFinishers! Finish with a clean hit or sweep."
              : "FINISH HIM window open (~4s)! Decide immediately: act --finisher fatality|friendship|babality|animality|stage or spare."
          });
        }

        // v38.6 Stop CHAR_SELECT Cursor-Hover Storm:
        // NEVER trigger maybeAutoLoadFighterEngram while the P2 cursor is merely scrolling across tiles on CHAR_SELECT!
        // Only auto-load once P2 is locked into VS_SCREEN, ROUND_INTRO, or active match (eliminates 3x engram_autoloaded storms!).
        const isCharSelectHover = latestState.ramScreen === "CHAR_SELECT";
        const isMatchOrLocked =
          Boolean(latestState.inMatch) ||
          latestState.ramScreen === "VS_SCREEN" ||
          latestState.ramScreen === "ROUND_INTRO";
        if (
          curP2Fighter &&
          latestState.p2Human !== false &&
          !isCharSelectHover &&
          isMatchOrLocked &&
          (curP2Fighter !== prevP2Fighter || (!prevInMatch && latestState.inMatch))
        ) {
          maybeAutoLoadFighterEngram(curP2Fighter);
        }
        maybeSyncActiveBodyDocs();

        // Somatic feedback: alert brain immediately if active motor engram crashed and auto-disabled
        if (latestState.policy?.disabledByErrors && latestState.policy.id !== lastPolicyDisabledNotifiedId) {
          lastPolicyDisabledNotifiedId = latestState.policy.id || "disabled";
          emitBodyFeedback("engram_runtime_disabled", {
            policyName: latestState.policy.name || null,
            error: latestState.policy.lastError || "Disabled after consecutive runtime errors"
          });
        }

        // Somatic feedback: alert brain if P1 took damage while P2's holdStill pact was armed
        const agNow = agreementsStore.getSnapshot();
        if (
          latestState.inMatch &&
          agNow.holdStill.active &&
          prevP1 - latestState.p1Hp >= 5 &&
          Date.now() - lastHoldDamageAlertMs > 2500
        ) {
          lastHoldDamageAlertMs = Date.now();
          emitBodyFeedback("damage_during_hold_still", {
            p1HpPrev: prevP1,
            p1HpNow: latestState.p1Hp,
            handsState: getCurrentBodySnapshot().handsState,
            hint: "P1 lost HP while holdStill was active — check live state or hit pause."
          });
        }

        const allowTowerSoloState =
          latestState.sessionMode === "tower_solo" && latestState.matchMode === "TOWER_P2_VS_CPU";
        if (latestState.p1ActiveInSession !== false || allowTowerSoloState) {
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
          } else if (
            prevInMatch &&
            !latestState.inMatch &&
            latestState.phase === "OUT_OF_MATCH" &&
            !["ROUND_PREP", "ROUND_INTRO", "ROUND_VICTORY", "ROUND_OVER", "FIGHTING"].includes(latestState.ramScreen)
          ) {
            dossierStore.resetCurrentSet();
            dossierStore.appendMatchLog({ event: "match_ended", rom: latestState.romName, p1Hp: prevP1, p2Hp: prevP2 });
            eventBus.emit("match_exited", { rom: latestState.romName, prevP1Hp: prevP1, prevP2Hp: prevP2 });
          } else if (latestState.inMatch) {
            const d1 = latestState.p1Hp - prevP1;
            const d2 = latestState.p2Hp - prevP2;
            if (Math.abs(d1) >= 8 || Math.abs(d2) >= 8) {
              dossierStore.appendMatchLog({ event: "hp_swing", p1Hp: latestState.p1Hp, p2Hp: latestState.p2Hp, distance: latestState.distance });
            }
            const nowSwingMs = Date.now();
            // Do NOT fire big_swing on a lethal 0-HP blow — round_end follows immediately and owns that reaction!
            if (
              latestState.p1Hp > 0 &&
              latestState.p2Hp > 0 &&
              (Math.abs(d1) >= 18 || Math.abs(d2) >= 18) &&
              nowSwingMs - lastEmittedBigSwingMs >= 3000
            ) {
              lastEmittedBigSwingMs = nowSwingMs;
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

          if (latestState.inMatch) {
            const prop = latestState.policy?.proprioception;
            const curAg = agreementsStore.getSnapshot();
            const isLiveFightingScreen = !latestState.ramActive || latestState.ramScreen === "FIGHTING";
            const roundAgeSec = Number(latestTelemetry.roundSec || 0);
            if (
              latestState.policy?.active &&
              prop?.muscleNumb === true &&
              latestState.p2Human !== false &&
              isLiveFightingScreen &&
              (latestState.p1Hp || 0) > 0 &&
              (latestState.p2Hp || 0) > 0 &&
              roundAgeSec >= 4 &&
              !curAg.holdStill.active &&
              !curAg.noAttack &&
              Date.now() - lastPolicyNumbEmitMs > 15000
            ) {
              lastPolicyNumbEmitMs = Date.now();
              dossierStore.appendMatchLog({
                event: "policy_numb",
                fighter: latestState.p2Fighter,
                stance: latestState.policy.stance,
                whiffStreak: prop.whiffStreak,
                dmgDealt3s: prop.dmgDealt3s,
                dmgTaken3s: prop.dmgTaken3s
              });
              eventBus.emit("policy_numb", {
                fighter: latestState.p2Fighter,
                policyName: latestState.policy.name || null,
                stance: latestState.policy.stance || "default",
                stances: latestState.policy.stances || [],
                proprioception: prop,
                p1Hp: latestState.p1Hp,
                p2Hp: latestState.p2Hp
              });
            }
          }
        }
        dossierStore.persistLiveState(latestState);
      } else if (msg.kind === "round_end" && msg.payload) {
        if (!isAcceptedTabMessage(msg, ws)) return;
        const { winner, p1Hp, p2Hp, p1Stats, p1ActiveInSession, cpuOpponent, matchMode, p1Wins, p2Wins, p1Observation } = msg.payload;
        const totalP1Inputs =
          (p1Stats?.punches || 0) +
          (p1Stats?.kicks || 0) +
          (p1Stats?.blocks || 0) +
          (p1Stats?.jumps || 0) +
          (p1Stats?.runs || 0);
        const isSoloTowerRound =
          latestState.sessionMode === "tower_solo" && matchMode === "TOWER_P2_VS_CPU";
        if (p1ActiveInSession === false && totalP1Inputs === 0 && !isSoloTowerRound) return;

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
        let mirrorLearned = null;
        if (!rec.isTowerCpu && !isSoloTowerRound && p1Observation && typeof p1Observation === "object") {
          const mRec = mirrorStore.recordRoundObservation(p1Observation);
          if (mRec?.playbook) {
            mirrorLearned = {
              fighter: mRec.fighter,
              rounds: mRec.playbook.rounds,
              archetype: mRec.playbook.archetype,
              summary: mRec.playbook.summary
            };
            dossierStore.bumpVersion();
            syncMirrorToBrowser();
            maybeSyncActiveBodyDocs(Date.now(), { force: true });
          }
        }
        if (!rec.isTowerCpu || isSoloTowerRound) {
          agencyLedger.resolveRoundOutcome({
            winner,
            matchWinner: isSoloTowerRound ? (rec.towerMatchWinner === "p2" ? "p2" : rec.towerMatchWinner === "cpu" ? "p1" : null) : rec.matchWinner,
            p1Hp,
            p2Hp,
            p1Fighter: latestState.p1Fighter,
            p2Fighter: latestState.p2Fighter,
            policy: latestState.policy || null
          });
        }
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
          towerMatchWinner: rec.towerMatchWinner || null,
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
          towerStats: isSoloTowerRound ? rec.towerStats : undefined,
          mirrorLearned,
          consolidation: rec.consolidation
        });
        if (rec.towerMatchWinner === "p2") {
          const prop = latestState.policy?.proprioception || null;
          eventBus.emit("tower_match_won", {
            fighter: latestState.p2Fighter,
            cpuOpponent: latestState.p1Fighter,
            p2Hp,
            streak: rec.towerStats.currentStreak,
            bestStreak: rec.towerStats.bestStreak,
            specialExecRate: prop?.specialExecRate ?? null,
            droppedSpecials: prop?.droppedSpecials ?? 0,
            branchStats: prop?.branchStats || [],
            consolidation: rec.consolidation
          });
        } else if (rec.towerMatchWinner === "cpu") {
          const prop = latestState.policy?.proprioception || null;
          eventBus.emit("tower_match_lost", {
            fighter: latestState.p2Fighter,
            cpuOpponent: latestState.p1Fighter,
            cpuHp: p1Hp,
            streakLost: rec.towerStreakBefore || 0,
            bestStreak: rec.towerStats.bestStreak,
            runs: rec.towerStats.runs,
            specialExecRate: prop?.specialExecRate ?? null,
            droppedSpecials: prop?.droppedSpecials ?? 0,
            branchStats: prop?.branchStats || [],
            consolidation: rec.consolidation
          });
        }
        maybeEmitConsolidationReady();
        broadcastMessage({ kind: "dossier", payload: dossierStore.dossier });
      } else if (msg.kind === "gambit_event" && msg.payload) {
        const isSoloTowerGambit = latestState.sessionMode === "tower_solo" && latestState.matchMode === "TOWER_P2_VS_CPU";
        if (latestState.p1ActiveInSession === false && !isSoloTowerGambit) return;
        if (latestState.ramActive && latestState.p2Human === false) return;
        const r = dossierStore.recordGambitEvent(msg.payload, { isTowerCpu: isSoloTowerGambit || latestState.matchMode === "TOWER_P2_VS_CPU" });
        if (r) {
          dossierStore.appendMatchLog({ event: "gambit_resolved", result: r });
          // NEVER wake Fast Sensory on WHIFFED gambits (eliminates 4x/7s queue flooding!);
          // throttle HIT/PUNISHED gambit wakeups to >= 6s so player_chat stays crisp (~1-2s).
          const nowGMs = Date.now();
          if (r.outcome !== "WHIFFED" && nowGMs - lastEmittedGambitMs >= 6000) {
            lastEmittedGambitMs = nowGMs;
            eventBus.emit("gambit_resolved", { result: r, p1Hp: latestTelemetry.p1Hp, p2Hp: latestTelemetry.p2Hp });
          }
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
          if (specKey !== lastEmittedSpecialKey) {
            lastEmittedSpecialKey = specKey;
            const isTowerSpec = latestState.sessionMode === "tower_solo" || latestState.matchMode === "TOWER_P2_VS_CPU";
            dossierStore.recordP1Special(curLastSpec, { isTowerCpu: isTowerSpec });
            dossierStore.appendMatchLog({ event: "p1_special", special: curLastSpec, p1Hp: latestTelemetry.p1Hp, p2Hp: latestTelemetry.p2Hp });
            // Prevent anonymous RAM sub-action spam from flooding Fast Sensory's queue (keeps chat latency crisp!)
            const isAnonymousRamCode = String(curLastSpec.key || "").startsWith("ram_act_");
            const emitCooldownMs = isAnonymousRamCode ? 4500 : 2400;
            if (nowMs - lastEmittedSpecialMs >= emitCooldownMs) {
              lastEmittedSpecialMs = nowMs;
              eventBus.emit("p1_special", { special: curLastSpec, p1Hp: latestTelemetry.p1Hp, p2Hp: latestTelemetry.p2Hp });
            }
          }
        }
        dossierStore.persistTelemetry(latestTelemetry);
      } else if (msg.kind === "arena_event" && msg.eventType) {
        if (ws._tabId && activeTabId && ws._tabId !== activeTabId && Date.now() - activeTabUpdatedAt < 4000) return;
        const evType = String(msg.eventType).slice(0, 48);
        const evPayload = msg.payload && typeof msg.payload === "object" ? msg.payload : {};
        dossierStore.appendMatchLog({ event: evType, ...evPayload });
        // v38.4 Honest Finisher Reporting: never emit `p2_finisher_attempt` to live fast_sensory when RAM verification
        // proved the finisher missed (`confirmed === false`), preventing hallucinated fatality brags in chat!
        if (evType === "p2_finisher_attempt" && evPayload.confirmed === false) {
          eventBus.emit("p2_finisher_missed", evPayload);
        } else {
          eventBus.emit(evType, evPayload);
        }
        // Freehand self-governance: track live motor fault/success streaks & wake agent explicitly on timed menus!
        if (evType === "ram_p2_pick_failed") {
          eventBus.noteMotorFault("pick_failed", { screen: latestState.ramScreen || "CHAR_SELECT", reason: evPayload.reason || "pick_failed" });
        } else if (evType === "ram_p2_picked") {
          eventBus.noteMotorSuccess("p2_picked");
        } else if (evType === "screen_changed") {
          if (evPayload.p2Human === true) {
            eventBus.noteMotorSuccess(
              evPayload.screen === "VS_SCREEN" || evPayload.screen === "FIGHTING" ? "match_started_2p" : "p2_joined"
            );
          }
          const isPvp = (latestState.sessionMode || "fighting_2p") === "fighting_2p";
          if (isPvp && evPayload.matchMode === "TOWER_P1_VS_CPU" && (evPayload.screen === "ROUND_INTRO" || evPayload.screen === "FIGHTING")) {
            eventBus.noteMotorFault("cpu_takeover", { screen: evPayload.screen, reason: "cpu_stole_p2" });
          }
          // Wake BOTH Fast Sensory and Prefrontal cleanly whenever a live menu timer needs MY conscious decision
          // (CONTINUE countdown when P2 isn't joined, CHAR_SELECT without P2, or CPU takeover — zero hidden JS spam!)
          if (
            isPvp &&
            !latestState.paused &&
            ((evPayload.screen === "CONTINUE" && evPayload.p1Human && evPayload.p2Human === false) ||
              (evPayload.screen === "CHAR_SELECT" && evPayload.p2Human === false) ||
              (evPayload.screen === "ROUND_INTRO" && evPayload.matchMode === "TOWER_P1_VS_CPU"))
          ) {
            eventBus.emit("menu_timer_ticking", {
              prevScreen: evPayload.prevScreen || null,
              screen: evPayload.screen,
              matchMode: evPayload.matchMode || null,
              p1Human: evPayload.p1Human ?? null,
              p2Human: evPayload.p2Human ?? null,
              p1Fighter: evPayload.p1Fighter || null,
              p2Fighter: evPayload.p2Fighter || null,
              selfFlags: eventBus.getSelfFlagsSnapshot(Date.now(), {
                paused: Boolean(latestState.paused),
                pauseSource: latestState.paused ? (latestState.pauseSource || null) : null,
                ramScreen: evPayload.screen,
                inMatch: evPayload.screen === "ROUND_INTRO",
                p2Human: evPayload.p2Human ?? null,
                sessionMode: latestState.sessionMode || "fighting_2p"
              })
            });
          }
        }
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
        // Autonomous Tower Dojo menu wakeup: notify low-quota `poll tower` on ladder/continue/mode-select/story/game-over screens
        if (
          evType === "screen_changed" &&
          latestState.sessionMode === "tower_solo" &&
          ["TITLE_OR_MENU", "MODE_SELECT", "STORY_DEMO", "CHAR_SELECT", "VERSUS_OR_LADDER", "CONTINUE", "GAME_OVER", "POST_MATCH_MENU"].includes(evPayload.screen)
        ) {
          eventBus.emit("tower_menu", {
            prevScreen: evPayload.prevScreen || null,
            screen: evPayload.screen,
            matchMode: evPayload.matchMode || null,
            p1Human: evPayload.p1Human ?? null,
            p2Human: evPayload.p2Human ?? null,
            p1Fighter: evPayload.p1Fighter || null,
            p2Fighter: evPayload.p2Fighter || null,
            towerStats: dossierStore.ensureTowerStats()
          });
        }
        if (evType === "paused_changed") {
          latestState.paused = Boolean(evPayload.paused);
          latestState.pauseSource = latestState.paused ? (evPayload.source || latestState.pauseSource || null) : null;
          dossierStore.persistLiveState(latestState);
        }
        // Auto-load saved fighter engram & sync Player Mirror profile as soon as VS_SCREEN or ROUND_INTRO confirms P2
        if (
          evType === "screen_changed" &&
          (evPayload.screen === "VS_SCREEN" || evPayload.screen === "ROUND_INTRO") &&
          evPayload.p2Fighter &&
          evPayload.p2Human !== false
        ) {
          maybeAutoLoadFighterEngram(evPayload.p2Fighter);
          syncMirrorToBrowser();
        }
        if (evType === "world_shift") {
          const reaff = motorStartGuard.observeWorldShift({
            meanLuma: evPayload.meanLuma,
            prevLuma: evPayload.prevLuma,
            sessionMode: evPayload.sessionMode || latestState.sessionMode
          });
          if (reaff.suspectedPause) {
            dossierStore.appendMatchLog({ event: "pause_reafference_suspected", ...reaff });
            eventBus.emit("pause_reafference_suspected", {
              ...reaff,
              hint: "Screen brightness dropped sharply right after our START press — game may be paused! Send START to unpause."
            });
          } else if (reaff.recoveredFromPause) {
            dossierStore.appendMatchLog({ event: "pause_reafference_cleared", meanLuma: reaff.meanLuma, prevLuma: reaff.prevLuma });
          }
        }
        if (evType === "ring1_watchdog_respawn" || evType === "ring1_watchdog_unpause") {
          motorStartGuard.noteExternalStart({ source: "ring1_watchdog" });
        }
        // Sync sessionMode, auto-load matching RAM map & game-level Co-op/Freehand engram on ROM boot (v27.1)
        if (evType === "rom_loaded") {
          if (evPayload.romName) latestState.romName = String(evPayload.romName);
          if (evPayload.system) latestState.system = String(evPayload.system);
          if (evPayload.sessionMode) latestState.sessionMode = evPayload.sessionMode;
          const isFightBoot = ["fighting_2p", "tower_solo"].includes(evPayload.sessionMode || latestState.sessionMode);
          if (!isFightBoot) {
            latestState.p1Fighter = null;
            latestState.p2Fighter = null;
            latestState.p1FighterHint = null;
            latestState.p1Hp = null;
            latestState.p2Hp = null;
          }
          const matchedMap = findMatchingRamMap(evPayload.romName, evPayload.system);
          if (matchedMap) {
            applyActiveRamMap(matchedMap.map);
          } else if (activeRamMap) {
            applyActiveRamMap(null);
          }
          if (!isFightBoot && evPayload.romName) {
            const gameSlug = romNameToPolicySlug(evPayload.romName);
            if (gameSlug) maybeAutoLoadFighterEngram(gameSlug);
          }
          dossierStore.persistLiveState(latestState);
          maybeSyncActiveBodyDocs(Date.now(), { force: true });
        }
        if (evType === "p2_finisher_attempt") {
          const finSuccess =
            evPayload.confirmed !== undefined ? Boolean(evPayload.confirmed) : evPayload.ok !== false;
          agencyLedger.resolveFinisherOutcome({
            success: finSuccess,
            kind: evPayload.kind || "fatality",
            fighter: evPayload.fighter || latestState.p2Fighter,
            moveName: evPayload.name || null
          });
        }
        if (evType === "session_mode_changed" && evPayload.mode) {
          latestState.sessionMode = String(evPayload.mode);
          dossierStore.persistLiveState(latestState);
          maybeSyncActiveBodyDocs(Date.now(), { force: true });
        }
      } else if (msg.kind === "ram_scan_result") {
        resolveBrowserRpc(msg.requestId, msg.result || { ok: false, error: "Empty ram_scan result" });
      } else if (msg.kind === "frame" && typeof msg.dataUrl === "string") {
        if (!msg.onDemand && !msg.requestId && !isAcceptedTabMessage(msg, ws)) return;
        const comma = msg.dataUrl.indexOf(",");
        if (comma !== -1 && msg.dataUrl.length > comma + 16) {
          const buf = Buffer.from(msg.dataUrl.slice(comma + 1), "base64");
          const nowIso = new Date().toISOString();
          if (!msg.ephemeral) {
            latestFrameBuffer = buf;
            latestFrameUpdatedAt = nowIso;
            dossierStore.persistLiveFrame(latestFrameBuffer);
          }
          if (msg.requestId) {
            resolveBrowserRpc(msg.requestId, {
              ok: true,
              bytes: buf.length,
              updatedAt: nowIso,
              path: msg.ephemeral ? null : `${LIVE_REL_DIR}/frame.png`,
              dataUrl: msg.ephemeral ? msg.dataUrl : undefined
            });
          }
        } else if (msg.requestId) {
          resolveBrowserRpc(msg.requestId, {
            ok: false,
            error: "No active game canvas to capture"
          });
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

// Resilient Windows/Hyper-V Port Auto-Fallback (v38.5):
// On Windows, Hyper-V / WinNAT periodically reserves 100-port TCP exclusion ranges (e.g. 8757-8856),
// causing default :8765 to throw EACCES. Unless the user passed an explicit --port / PORT, automatically
// fall back to the next clean port and write `<LIVE_DIR>/server_port.txt` so arena_cli.mjs auto-discovers it!
const PORT_CANDIDATES = EXPLICIT_PORT ? [PORT] : [...new Set([PORT, 8865, 8875, 8965, 38765])];
let portCandIdx = 0;

function writeActivePortFile(portNum) {
  try {
    fs.mkdirSync(LIVE_DIR, { recursive: true });
    fs.writeFileSync(path.join(LIVE_DIR, "server_port.txt"), `${portNum}\n`, "utf8");
  } catch {
    // Non-fatal
  }
}

server.on("error", (err) => {
  if ((err?.code === "EACCES" || err?.code === "EADDRINUSE") && portCandIdx + 1 < PORT_CANDIDATES.length) {
    const failedPort = PORT_CANDIDATES[portCandIdx];
    portCandIdx++;
    const nextPort = PORT_CANDIDATES[portCandIdx];
    console.warn(`⚠️  Port ${failedPort} unavailable (${err.code}) — falling back to port ${nextPort}...`);
    ACTIVE_PORT = nextPort;
    server.listen(ACTIVE_PORT, HOST);
    return;
  }
  console.error(`❌ Failed to start Retro AI Console on port ${ACTIVE_PORT}: ${err?.message || err}`);
  process.exit(1);
});

server.on("listening", () => {
  const addr = server.address();
  if (addr && typeof addr === "object" && Number.isFinite(addr.port)) {
    ACTIVE_PORT = addr.port;
  }
  writeActivePortFile(ACTIVE_PORT);
  dossierStore.persistRivalryMemoryMd();
  const ips = getLanIps();
  const cores = getInstalledCores(CORES_DIR);
  console.log(`\n🕹️  RETRO AI CONSOLE ${APP_VERSION_SHORT} ONLINE!${IS_ISOLATED_PROFILE ? ` [ISOLATED PROFILE: ${ACTIVE_PROFILE}]` : ""}`);
  console.log(`   PC:    http://localhost:${ACTIVE_PORT}`);
  for (const { iface, ip } of ips) {
    console.log(`   Phone: http://${ip}:${ACTIVE_PORT}  (${iface})`);
  }
  console.log(`   Cores: Sega MD=${cores.md ? "OK" : "MISSING"} | PlayStation 1=${cores.psx ? "OK" : "MISSING"}`);
  console.log(`   Persona: ${dossierStore.loadLocalPersona() ? "LOCAL PACK LOADED" : IS_ISOLATED_PROFILE ? `ISOLATED (${ACTIVE_PROFILE})` : "DEFAULT PUBLIC"}`);
  console.log(`   Mirror:  mode=${mirrorStore.getMode()} (${mirrorStore.data.global?.rounds || 0} rounds observed across ${Object.keys(mirrorStore.data.fighters || {}).length} fighters)`);
  console.log(`   ROMs:  ${ROMS_DIR}`);
  console.log(`   Live:  ${LIVE_DIR}\n`);
});

server.listen(ACTIVE_PORT, HOST);

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.once(sig, () => {
    try { voiceBridge?.shutdown?.(); } catch {}
    try { server.close(); } catch {}
    process.exit(0);
  });
}
