// Retro AI Arena — Main Application Orchestrator (v21 Modular Edition)
// Coordinates Nostalgist Libretro WASM, Direct RAM Reader, Vision, Telemetry, PartnerBrain & UI Modules.

import { Nostalgist } from "/vendor/nostalgist.js";
import { I18N, detectDefaultLang } from "./i18n.js";
import {
  CONSOLES,
  GAME_CONTROLS_STORAGE_KEY,
  getActionToRetroPad,
  buildRetroarchInputConfig,
  buildP1ComboRouterMap,
  getKeyEventForRetroPad,
  getActiveP1Labels,
  buildCodeToP1ActionMap,
  resolveControlProfileForRom,
  normalizeRomProfileKey,
  detectConsoleFromFile,
  isFightingMode
} from "./consoles.js";
import { saveRomToCache, saveQuickState, loadQuickState } from "./romstore.js";
import { ArenaVision, patchCanvasPreserveDrawingBuffer } from "./vision.js";
import { ArenaRamReader } from "./ram_reader.js";
import { CombatTelemetry } from "./telemetry.js";
import { PartnerVoice } from "./voice.js";
import { PartnerBrain, TACTIC_LABELS } from "./partner_brain.js";
import { ReplayRecorder } from "./replay_recorder.js";
import { TouchPadController } from "./touchpad.js";
import { installAudioContextTracker, closeAllTrackedAudioContexts, resumeAllTrackedAudioContexts, createRomLoader } from "./rom_loader.js";
import { createBridgeClient } from "./bridge_client.js";
import { createChatPanel } from "./ui/chat_panel.js";
import { createMoveRail } from "./ui/move_rail.js";
import { createSettingsUi } from "./ui/settings_ui.js";
import { createVoiceInput } from "./ui/voice_input.js";
import { createMeterUi } from "./ui/meter_ui.js";

const $ = (id) => document.getElementById(id);

installAudioContextTracker();

let emuCanvas = $("emu-canvas");
const launcherOverlay = $("launcher-overlay");
const statusPill = $("status-pill");
const dropArea = $("drop-area");
const romFileInput = $("rom-file-input");
const hudP1Hp = $("hud-p1-hp");
const hudP2Hp = $("hud-p2-hp");
const hudP1Val = $("hud-p1-val");
const hudP2Val = $("hud-p2-val");
const partnerQuipEl = $("partner-quip");
const consoleBadgeEl = $("console-badge");
const tacticBadgeEl = $("tactic-badge");
const cortexBadgeEl = $("cortex-badge");
const commentaryRail = $("commentary-rail");
const arenaChatForm = $("arena-chat-form");
const arenaChatInput = $("arena-chat-input");
const touchOverlay = $("touch-overlay");
const settingsModal = $("settings-modal");
const meterModal = $("meter-modal");

function loadCustomKeys() {
  try {
    const raw = localStorage.getItem("arena_custom_keys");
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function loadGameControlProfiles() {
  try {
    const raw = localStorage.getItem(GAME_CONTROLS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function saveGameControlProfiles(map) {
  try {
    localStorage.setItem(GAME_CONTROLS_STORAGE_KEY, JSON.stringify(map || {}));
  } catch {}
}

if (!localStorage.getItem("arena_partner_migrated_v16")) {
  if (localStorage.getItem("arena_partner_name") === "Тигр") {
    localStorage.setItem("arena_partner_name", "Джемини");
  }
  localStorage.setItem("arena_partner_migrated_v16", "1");
}

const initialGlobalPreset = localStorage.getItem("arena_key_preset_v2") || "wasd_arrows";
const initialGlobalCustomKeys = loadCustomKeys();

const prefs = {
  lang: detectDefaultLang(),
  forcedConsole: "auto",
  playerName: localStorage.getItem("arena_player_name") || "Player 1",
  partnerName: localStorage.getItem("arena_partner_name") || "Partner AI",
  globalPreset: initialGlobalPreset,
  globalCustomKeys: initialGlobalCustomKeys,
  gameProfiles: loadGameControlProfiles(),
  preset: initialGlobalPreset,
  customKeys: initialGlobalCustomKeys,
  controlProfileSource: "global",
  controlProfileRomKey: "",
  controlAutoPreset: null,
  shader: localStorage.getItem("arena_shader") || "crt",
  p1Fighter: localStorage.getItem("arena_p1_fighter") || "Kung Lao",
  touchOpacity: Number(localStorage.getItem("arena_touch_opacity") || "0.78"),
  cortexProvider: "agent",
  ring1Tactics: localStorage.getItem("arena_ring1_tactics") === "true",
  streamFrames: localStorage.getItem("arena_stream_frames") !== "false",
  autoJoinP2: localStorage.getItem("arena_auto_join_p2") !== "false",
  sttMode: localStorage.getItem("arena_stt_mode") || "auto",
  sttLang: localStorage.getItem("arena_stt_lang") || "auto",
  ttsProvider: localStorage.getItem("arena_tts_provider") || "gemini",
  ttsModel: localStorage.getItem("arena_tts_model") || "gemini-3.8-flash-lite-tts",
  ttsVoice: localStorage.getItem("arena_tts_voice") || "Fenrir"
};

let nostalgist = null;
let activeSystem = "md";
let currentRomName = null;
let currentRomFiles = null;
let isPaused = false;
let pauseSource = null; // "player" | "agent" | null
let visionLoopId = null;
let lastStateSentAt = 0;
let lastTelemetrySentAt = 0;
let lastTelemetryPacket = null;
let lastFrameSentAt = 0;
let sightedSnapInFlight = false;
let sightedSnapTimers = [];
let p1FighterId = "kung_lao";
let p2FighterId = null;
let liveFightersSynced = false;
let agentActive = false;
let doorbellArmed = false;
let wakePendingTimer = null;
let codeToP1Action = buildCodeToP1ActionMap(prefs.preset, prefs.customKeys);
let p1ComboRouter = buildP1ComboRouterMap(activeSystem, prefs.preset, prefs.customKeys, currentRomName);
const p1ComboHeldCodes = new Map();
const p1ComboRpRefCount = new Map();
const tabId = Math.random().toString(36).slice(2, 10);
let p1ActiveInSession = false;
let lastRamP1Hp = 100;
let lastRamP2Hp = 100;
let lastRamScreen = null;
let lastRamP1FighterId = null;
let lastRamP2FighterId = null;
let prevInMatchForReplay = false;
let replaySawMenuBetweenMatches = false;
let lastPixVisionAt = 0;
let lastPixVision = null;
let lastWorldShiftSampleAt = 0;

const t = () => I18N[prefs.lang] || I18N.en;

const vision = new ArenaVision(emuCanvas);
const ramReader = new ArenaRamReader();
const telemetry = new CombatTelemetry();
const voice = new PartnerVoice();
const replayRecorder = new ReplayRecorder({
  getCanvas: () => emuCanvas,
  getAudioTracks: () => window.__arenaAudioTap?.getAudioTracks?.() || [],
  onEvent: (eventType, payload = {}) => bridge.send({ kind: "arena_event", eventType, payload }),
  onError: (msg) => console.warn("[ReplayRecorder]", msg)
});

window.__arenaRam = () => ramReader.lastSnapshot;
window.__arenaDebug = () => ({
  ram: ramReader.lastSnapshot,
  hasNostalgist: Boolean(nostalgist),
  system: activeSystem,
  romName: currentRomName,
  sessionMode: partner.sessionMode,
  customRamMap: ramReader.customMap?.name || null,
  policyHeld: Array.from(partner.policyHeld || []),
  heapLen: nostalgist?.getEmscriptenModule?.()?.HEAPU8?.byteLength || 0,
  mdWramBase: ramReader.mdWramBase,
  ramBase: ramReader.ramBase,
  nostalgist
});

const chatPanel = createChatPanel({
  prefs,
  els: {
    partnerQuipEl,
    arenaSubtitleEl: $("arena-subtitle"),
    subSpeakerEl: $("sub-speaker"),
    subTextEl: $("sub-text"),
    feedListEl: $("feed-list"),
    tacticBadgeEl,
    moodBadgeEl: $("mood-badge"),
    gambitBadgeEl: $("gambit-badge"),
    scoreBadgeEl: $("score-badge")
  },
  voice,
  tabId,
  getActiveTactic: () => partner.activeTactic,
  onPlayerActivity: () => {
    p1ActiveInSession = true;
  }
});

const moveRail = createMoveRail({
  prefs,
  els: {
    hudP1Name: $("hud-p1-name"),
    hudP2Name: $("hud-p2-name"),
    quickLegendEl: $("quick-legend"),
    kbdStripEl: $("kbd-strip"),
    leftMovesRail: $("left-moves-rail"),
    movelistTitleEl: $("movelist-title"),
    movesControlsEl: document.querySelector("#left-moves-rail .moves-controls"),
    tabMovesP1: $("tab-moves-p1"),
    tabMovesP2: $("tab-moves-p2"),
    selRailFighter: $("sel-rail-fighter"),
    movelistBodyEl: $("movelist-body"),
    btnMovelist: $("btn-movelist"),
    btnCloseMovelist: $("btn-close-movelist")
  },
  getT: t,
  getActiveSystem: () => activeSystem,
  getRomName: () => currentRomName,
  getSessionMode: () => partner.sessionMode,
  getFighters: () => ({ p1Id: p1FighterId, p2Id: p2FighterId }),
  setP1FighterId: (id) => { p1FighterId = id; },
  getLiveSynced: () => liveFightersSynced,
  onFocusCanvas: () => { if (nostalgist) emuCanvas.focus(); },
  onManualFighterChange: (side, fid) => {
    if (side === "p1") {
      p1FighterId = fid;
      partner.setFighters({ p1: fid, source: "manual" });
    } else {
      p2FighterId = fid;
      partner.setFighters({ p2: fid, source: "manual" });
    }
  },
  onSaveControlProfile: (payload) => persistControlProfileChange(payload),
  onSyncPartnerConfig: () => syncPartnerConfig(),
  onSyncSettingsModal: () => {
    settingsUi.syncSettingsInputs();
    settingsUi.renderRemapGrid();
  },
  onOpenSettings: (focusTarget) => {
    settingsUi.syncSettingsInputs();
    settingsUi.renderRemapGrid();
    settingsModal.classList.remove("hidden");
    refreshServerInfo();
    if (focusTarget === "remap") {
      $("remap-grid")?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  },
  onVoiceConfigChange: (patch) => voice.configure(patch),
  onTestVoice: async () => {
    voice.configure({
      lang: prefs.lang,
      provider: prefs.ttsProvider,
      ttsModel: prefs.ttsModel,
      ttsVoice: prefs.ttsVoice
    });
    await voice.testVoice();
  },
  onWarmupStt: async () => {
    try {
      await fetch("/api/stt/warmup", { method: "POST" });
      setTimeout(() => refreshServerInfo(), 1500);
      setTimeout(() => refreshServerInfo(), 5000);
    } catch {}
  }
});

const meterUi = createMeterUi({
  prefs,
  t,
  getCurrentRomName: () => currentRomName,
  els: {
    btnMeter: $("btn-meter"),
    modal: meterModal,
    btnClose: $("btn-close-meter"),
    titleEl: $("meter-title"),
    hintEl: $("meter-hint"),
    inpLabel: $("inp-meter-label"),
    inpQuotaStart: $("inp-meter-qstart"),
    inpQuotaEnd: $("inp-meter-qend"),
    selScope: $("sel-meter-scope"),
    btnStart: $("btn-meter-start"),
    btnStop: $("btn-meter-stop"),
    btnRefresh: $("btn-meter-refresh"),
    liveGrid: $("meter-live-grid"),
    modelsBox: $("meter-models-box"),
    historyBox: $("meter-history-box")
  }
});

function updatePolicyBadge(status) {
  const el = $("policy-badge");
  if (!el) return;
  if (!status || !status.active || status.disabledByErrors) {
    el.classList.add("hidden");
    return;
  }
  const tr = t();
  el.classList.remove("hidden");
  if (status.secret) {
    el.textContent = tr.policyArmed;
    el.title = tr.policyTooltipSecret;
  } else {
    el.textContent = `🧠 ${(status.name || "POLICY").toUpperCase()}`;
    el.title = status.intent || tr.policyTooltipSecret;
  }
}

function updateMirrorBadge(status) {
  const el = $("mirror-badge");
  if (!el) return;
  const st = status || partner.getMirrorStatus();
  const isRu = prefs.lang === "ru";
  const mode = st?.mode || "blend";
  const rounds = Number(st?.rounds || 0);
  const fLabel = st?.fighter ? String(st.fighter).replace(/_/g, " ").toUpperCase() : "";
  el.classList.toggle("imitate", mode === "imitate");
  el.classList.toggle("off", mode === "off");
  if (mode === "imitate") {
    el.textContent = isRu
      ? `🪞 ПОВТОРЯЮ${fLabel ? `: ${fLabel}` : ""}`
      : `🪞 IMITATE${fLabel ? `: ${fLabel}` : ""}`;
  } else if (mode === "off") {
    el.textContent = isRu ? "🪞 УЧУСЬ (ФОН)" : "🪞 OBSERVE";
  } else {
    el.textContent = isRu
      ? `🪞 ЗЕРКАЛО${rounds > 0 ? ` (${rounds}р)` : ""}`
      : `🪞 MIRROR${rounds > 0 ? ` (${rounds}r)` : ""}`;
  }
  el.title = isRu
    ? `Обучение на тебе (${mode}${st?.archetype ? ` · ${st.archetype}` : ""}${rounds > 0 ? ` · ${rounds} раунд.` : ""}) — кликни, чтобы переключить: Зеркало → Повторяю → Фон`
    : `Player Mirror (${mode}${st?.archetype ? ` · ${st.archetype}` : ""}${rounds > 0 ? ` · ${rounds}r` : ""}) — click to cycle: Blend → Imitate → Observe`;
}

function updateAgreementBadge(ag) {
  const el = $("agreement-badge");
  if (!el) return;
  if (!ag || !ag.hasAnyActive) {
    el.classList.add("hidden");
    return;
  }
  const isRu = prefs.lang === "ru";
  const labels = [];
  if (ag.holdStill?.active) {
    labels.push(
      ag.holdStill.guard
        ? (isRu ? "СТОЮ (БЛОК)" : "HOLD (GUARD)")
        : (isRu ? "СТОЮ" : "HOLD")
    );
  }
  if (ag.noFinishers) labels.push(isRu ? "БЕЗ ФАТАЛИТИ" : "NO FATALITY");
  if (ag.noSpecials) labels.push(isRu ? "БЕЗ СПЕЦОВ" : "NO SPECIALS");
  if (ag.noThrows) labels.push(isRu ? "БЕЗ БРОСКОВ" : "NO THROWS");
  if (ag.noSweeps) labels.push(isRu ? "БЕЗ ПОДСЕЧЕК" : "NO SWEEPS");
  if (ag.noBlock) labels.push(isRu ? "БЕЗ БЛОКА" : "NO BLOCK");
  if (ag.noAttack) labels.push(isRu ? "НЕ БЬЮ" : "NO ATTACK");
  if (ag.letP1Finish) labels.push(isRu ? "ДОБИВАЙ" : "LET FINISH");
  if (!labels.length && ag.note) labels.push(ag.note.slice(0, 18).toUpperCase());

  el.classList.remove("hidden");
  el.textContent = `🤝 ${labels.slice(0, 2).join(" • ")}${labels.length > 2 ? ` +${labels.length - 2}` : ""}`;
  const fullDesc = [labels.join(", "), ag.note || ""].filter(Boolean).join(" — ");
  el.title = isRu
    ? `Активная договорённость: ${fullDesc} (кликни, чтобы сбросить)`
    : `Active agreement: ${fullDesc} (click to clear)`;
}

function sendVirtualPad(type, rpBtn, player) {
  if (!nostalgist) return;
  if (type === "keydown" && isPaused) return;
  const evInit = getKeyEventForRetroPad(activeSystem, prefs.preset, player, rpBtn, prefs.customKeys, currentRomName);
  if (evInit) {
    document.dispatchEvent(
      new KeyboardEvent(type, {
        code: evInit.code,
        key: evInit.key,
        keyCode: evInit.keyCode,
        which: evInit.keyCode,
        bubbles: true,
        cancelable: true
      })
    );
    return;
  }
  if (type === "keydown") nostalgist.pressDown({ button: rpBtn, player });
  else nostalgist.pressUp({ button: rpBtn, player });
}

function pressP1ComboKey(code, rpButtons) {
  if (p1ComboHeldCodes.has(code)) return;
  const btns = Array.isArray(rpButtons) ? rpButtons : [];
  p1ComboHeldCodes.set(code, btns);
  for (const rpBtn of btns) {
    const prev = p1ComboRpRefCount.get(rpBtn) || 0;
    p1ComboRpRefCount.set(rpBtn, prev + 1);
    if (prev === 0) sendVirtualPad("keydown", rpBtn, 1);
  }
}

function releaseP1ComboKey(code) {
  const btns = p1ComboHeldCodes.get(code);
  if (!btns) return;
  p1ComboHeldCodes.delete(code);
  for (const rpBtn of btns) {
    const next = Math.max(0, (p1ComboRpRefCount.get(rpBtn) || 0) - 1);
    if (next === 0) {
      p1ComboRpRefCount.delete(rpBtn);
      sendVirtualPad("keyup", rpBtn, 1);
    } else {
      p1ComboRpRefCount.set(rpBtn, next);
    }
  }
}

function releaseAllP1ComboKeys() {
  if (p1ComboRpRefCount.size > 0) {
    for (const rpBtn of Array.from(p1ComboRpRefCount.keys())) {
      sendVirtualPad("keyup", rpBtn, 1);
    }
  }
  p1ComboHeldCodes.clear();
  p1ComboRpRefCount.clear();
}

function rebuildP1InputMaps() {
  releaseAllP1ComboKeys();
  codeToP1Action = buildCodeToP1ActionMap(prefs.preset, prefs.customKeys);
  p1ComboRouter = buildP1ComboRouterMap(activeSystem, prefs.preset, prefs.customKeys, currentRomName);
}

function resolveAndApplyControlProfile(romName = currentRomName) {
  const resolved = resolveControlProfileForRom(romName, {
    globalPreset: prefs.globalPreset,
    globalCustomKeys: prefs.globalCustomKeys,
    gameProfiles: prefs.gameProfiles
  });
  prefs.preset = resolved.preset;
  prefs.customKeys = resolved.customKeys;
  prefs.controlProfileSource = resolved.source;
  prefs.controlProfileRomKey = resolved.romKey;
  prefs.controlAutoPreset = resolved.autoPreset;
  rebuildP1InputMaps();
}

function persistControlProfileChange({ preset, customKeys, scope = "auto" }) {
  const romKey = normalizeRomProfileKey(currentRomName);
  const useGameScope = scope === "game" || (scope === "auto" && Boolean(romKey));
  if (useGameScope && romKey) {
    prefs.gameProfiles[romKey] = {
      preset,
      customKeys: customKeys && typeof customKeys === "object" ? { ...customKeys } : null
    };
    saveGameControlProfiles(prefs.gameProfiles);
    resolveAndApplyControlProfile(currentRomName);
  } else {
    prefs.globalPreset = preset;
    prefs.globalCustomKeys = customKeys && typeof customKeys === "object" ? { ...customKeys } : null;
    localStorage.setItem("arena_key_preset_v2", prefs.globalPreset);
    if (prefs.globalCustomKeys) {
      localStorage.setItem("arena_custom_keys", JSON.stringify(prefs.globalCustomKeys));
    } else {
      localStorage.removeItem("arena_custom_keys");
    }
    resolveAndApplyControlProfile(currentRomName);
  }
}

function resetCurrentControlProfile() {
  const romKey = normalizeRomProfileKey(currentRomName);
  if (romKey) {
    if (prefs.gameProfiles[romKey]) {
      delete prefs.gameProfiles[romKey];
      saveGameControlProfiles(prefs.gameProfiles);
    }
    resolveAndApplyControlProfile(currentRomName);
  } else {
    prefs.globalCustomKeys = null;
    localStorage.removeItem("arena_custom_keys");
    resolveAndApplyControlProfile(null);
  }
}

const partner = new PartnerBrain({
  onPressP2: (rpBtn) => sendVirtualPad("keydown", rpBtn, 2),
  onReleaseP2: (rpBtn) => sendVirtualPad("keyup", rpBtn, 2),
  onQuip: (text) => chatPanel.showPartnerLine(text, { speak: true, forceSpeak: false, pushFeed: true }),
  onTacticChange: (mode) => chatPanel.updateTacticBadge(mode),
  onCortexMode: () => { updateWakeButtonUi(); },
  onMoodChange: (mood) => chatPanel.updateMoodBadge(mood),
  onGambitUpdate: (ev) => {
    chatPanel.updateGambitBadge(ev);
    bridge.send({ kind: "gambit_event", payload: ev });
  },
  onArenaEvent: (eventType, payload = {}) => bridge.send({ kind: "arena_event", eventType, payload }),
  onPolicyChange: (status) => updatePolicyBadge(status),
  onMirrorChange: (status) => updateMirrorBadge(status),
  onAgreementsChange: (ag) => updateAgreementBadge(ag),
  onRing1Change: (enabled) => {
    prefs.ring1Tactics = Boolean(enabled);
    try { localStorage.setItem("arena_ring1_tactics", prefs.ring1Tactics ? "true" : "false"); } catch {}
    if (typeof settingsUi !== "undefined") settingsUi.syncSettingsInputs();
  },
  onTowerAutoPause: (reason) => {
    if (!nostalgist || isPaused) return;
    if (replayRecorder.recording) {
      const outcome =
        replayRecorder.meta?.outcome && replayRecorder.meta.outcome !== "in_progress"
          ? replayRecorder.meta.outcome
          : "loss";
      replayRecorder.stopAndUpload({ outcome, reason: reason || "continue_auto_pause" }).catch(() => {});
    }
    setPausedState(true, { source: "agent" });
    if (bridge.isOpen()) {
      bridge.send({
        kind: "arena_event",
        eventType: "tower_auto_paused",
        payload: {
          reason,
          screen: lastRamScreen,
          towerColumn: partner.menuCopilot.towerColumn
        }
      });
    }
  },
  onPickAutoPause: (info = {}) => {
    if (!nostalgist || isPaused) return;
    setPausedState(true, { source: "agent" });
    scheduleSightedSnapshot("pick_paused_for_engram", { force: true });
    if (bridge.isOpen()) {
      bridge.send({
        kind: "arena_event",
        eventType: "pick_paused_for_engram",
        payload: {
          fighter: info.fighter || partner.p2FighterId || null,
          p1Fighter: partner.p1FighterId || null,
          screen: info.screen || lastRamScreen
        }
      });
    }
  },
  onEnsureUnpaused: () => {
    // Zero hidden auto-unpause rails: Pause/Resume is ALWAYS an explicit conscious hand action!
    return false;
  },
  onSessionModeChange: (mode) => {
    const sel = $("sel-session-mode");
    if (sel) sel.value = mode;
    telemetry.setSessionMode(mode);
    moveRail.updateHudFighterLabels();
    moveRail.renderKeyLegends();
    moveRail.renderMoveList();
  },
  onFightersChange: ({ p1Id, p1Name, p2Id, source }) => {
    if (p1Id !== undefined) p1FighterId = p1Id;
    if (p1Name) {
      prefs.p1Fighter = p1Name;
      localStorage.setItem("arena_p1_fighter", p1Name);
    }
    if (p2Id !== undefined) p2FighterId = p2Id;
    liveFightersSynced = source === "agent" || source === "ram";
    telemetry.setFighter(p1FighterId || (isFightingMode(partner.sessionMode) ? prefs.p1Fighter : null), currentRomName);
    moveRail.updateHudFighterLabels();
    moveRail.renderMoveList();
  },
  getP1KeyLabels: () => getActiveP1Labels(prefs.preset, prefs.customKeys),
  getRamSnapshot: () => ramReader.lastSnapshot,
  captureFrame: () => vision.captureFrameDataUrl(320, { checkBlank: true, mimeType: "image/jpeg", quality: 0.72 })
});

const bridge = createBridgeClient({
  tabId,
  bridgeDotEl: $("bridge-dot"),
  onCommand: (msg) => {
    partner.handleRemoteCommand(msg);
    if (msg.type === "tactic") {
      // Pure freehand: agent drives its own tactics without UI slider rails
    } else if (msg.type === "ai_toggle") {
      updatePartnerToggleUi();
    } else if (msg.type === "claim_p2") {
      prefs.autoJoinP2 = partner.autoJoinP2;
      settingsUi.syncSettingsInputs();
      updatePartnerToggleUi();
    } else if (msg.type === "set_flow" && msg.mode) {
      // Handled internally by PartnerBrain when requested by agent
    } else if (msg.type === "load_rom" && msg.query) {
      romLoader.handleRemoteLoadRom(msg.query);
    } else if (msg.type === "pause") {
      // Zero external muzzle: explicit pause/resume commands always execute; `pauseSource` is sensory context, not a lock.
      const wantPaused = msg.paused === undefined || msg.paused === "toggle" ? !isPaused : Boolean(msg.paused);
      setPausedState(wantPaused, { source: msg.source || "agent" });
      if (msg.say) chatPanel.showPartnerLine(String(msg.say), { speak: true, forceSpeak: true, pushFeed: true });
    } else if (msg.type === "set_replay_config") {
      const mode = replayRecorder.setAutoRecordMode(msg.autoRecordMode ?? msg.enabled);
      if (msg.postMatchTailMs !== undefined) replayRecorder.setPostMatchTailMs(msg.postMatchTailMs);
      if (msg.maxDurationMs !== undefined) replayRecorder.setMaxDurationMs(msg.maxDurationMs);
      bridge.send({
        kind: "arena_event",
        eventType: "replay_config_updated",
        payload: {
          autoRecordMode: mode,
          postMatchTailMs: replayRecorder.postMatchTailMs,
          maxDurationMs: replayRecorder.maxDurationMs
        }
      });
    } else if (msg.type === "replay_start") {
      if (msg.postMatchTailMs !== undefined) replayRecorder.setPostMatchTailMs(msg.postMatchTailMs);
      if (replayRecorder.recording && replayRecorder.hasPendingStop()) {
        replayRecorder.flushPendingStopNow({ reason: "manual_restart" }).catch(() => {});
      }
      replaySawMenuBetweenMatches = false;
      replayRecorder.start({
        p1Fighter: partner.p1FighterId || partner.p1Fighter,
        p2Fighter: partner.p2FighterId || partner.p2Fighter,
        sessionMode: partner.sessionMode,
        romName: currentRomName,
        maxDurationMs: msg.maxDurationMs
      });
    } else if (msg.type === "replay_stop") {
      const delayMs = Number(msg.delayMs);
      if (Number.isFinite(delayMs) && delayMs > 0) {
        replayRecorder.scheduleStopAndUpload(delayMs, { reason: "agent_stop" });
      } else {
        replayRecorder.stopAndUpload({ reason: "agent_stop" }).catch(() => {});
      }
    } else if (msg.type === "capture_frame") {
      const reqId = msg.requestId || null;
      const maxWidth = Math.min(800, Math.max(240, Number(msg.maxWidth) || 512));
      const mimeType = msg.format === "jpeg" ? "image/jpeg" : msg.format === "webp" ? "image/webp" : "image/png";
      const quality = Number(msg.quality) || 0.72;
      const ephemeral = Boolean(msg.ephemeral);
      const attemptCapture = (triesLeft) => {
        const dataUrl = nostalgist
          ? vision.captureFrameDataUrl(maxWidth, { checkBlank: triesLeft > 0, mimeType, quality })
          : null;
        if (!dataUrl && triesLeft > 0 && typeof requestAnimationFrame === "function") {
          requestAnimationFrame(() => attemptCapture(triesLeft - 1));
          return;
        }
        bridge.send({ kind: "frame", tabId, dataUrl: dataUrl || "", requestId: reqId, onDemand: true, ephemeral });
      };
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => attemptCapture(2));
      else attemptCapture(0);
    } else if (msg.type === "set_ram_map") {
      const res = ramReader.setCustomRamMap(msg.map || null);
      bridge.send({
        kind: "arena_event",
        eventType: "ram_map_loaded",
        payload: { name: res.name, active: res.active }
      });
    } else if (msg.type === "ram_scan") {
      const reqId = msg.requestId || null;
      ramReader
        .runRamScan(nostalgist, msg)
        .then((result) => bridge.send({ kind: "ram_scan_result", tabId, requestId: reqId, result }))
        .catch((err) =>
          bridge.send({
            kind: "ram_scan_result",
            tabId,
            requestId: reqId,
            result: { ok: false, error: err?.message || String(err) }
          })
        );
    }
  },
  onDossier: (dossier) => chatPanel.updateScoreBadge(dossier),
  onPlayerChat: (msg) => chatPanel.appendPlayerChatBubble(msg.sender || prefs.playerName, msg.text),
  onAgentStatus: (status) => {
    agentActive = Boolean(status?.agentActive);
    doorbellArmed = Boolean(status?.doorbellArmed);
    if (agentActive && wakePendingTimer) {
      clearTimeout(wakePendingTimer);
      wakePendingTimer = null;
    }
    updateWakeButtonUi();
  }
});

const romLoader = createRomLoader({
  launcherOverlay,
  romLoadingPanel: $("rom-loading-panel"),
  romLoadingLabel: $("rom-loading-label"),
  romLoadingPct: $("rom-loading-pct"),
  romLoadingFill: $("rom-loading-fill"),
  statusPill,
  feedListEl: $("feed-list"),
  serverRomsBlock: $("server-roms-block"),
  serverRomsList: $("server-roms-list"),
  cachedRomsBlock: $("cached-roms-block"),
  cachedRomsList: $("cached-roms-list"),
  isRomRunning: () => Boolean(nostalgist),
  getLang: () => prefs.lang,
  getForcedConsole: () => prefs.forcedConsole,
  onBiosUpdated: () => settingsUi.renderBiosStatus(),
  launchRom: (name, files, forced) => launchRom(name, files, forced),
  beforeReload: () => {
    partner.releaseAll();
    bridge.closeCleanly();
  },
  getSessionSnapshot: () => ({
    p1FighterId,
    p2FighterId,
    partnerEnabled: partner.enabled
  }),
  restoreSessionSnapshot: (pending) => {
    if (pending.p1FighterId) p1FighterId = pending.p1FighterId;
    if (pending.p2FighterId) p2FighterId = pending.p2FighterId;
    if (typeof pending.partnerEnabled === "boolean") {
      partner.setEnabled(pending.partnerEnabled);
      updatePartnerToggleUi();
    }
  }
});

const settingsUi = createSettingsUi({
  $,
  prefs,
  getT: t,
  voice,
  partner,
  romLoader,
  isRomRunning: () => Boolean(nostalgist),
  getRomName: () => currentRomName,
  onSaveControlProfile: (payload) => persistControlProfileChange(payload),
  onResetControlProfile: () => resetCurrentControlProfile(),
  onKeysChanged: () => { rebuildP1InputMaps(); },
  onApplyControlsToRunningRom: () => applyControlsToRunningRom(),
  onSyncPartnerConfig: () => syncPartnerConfig(),
  onUpdateBadges: () => {
    updateWakeButtonUi();
    updateVoiceToggleUi();
    chatPanel.updateMoodBadge(partner.mood);
    updatePolicyBadge(partner.getPolicyStatus());
    updateMirrorBadge(partner.getMirrorStatus());
    updateAgreementBadge(partner.getAgreementsSnapshot());
  },
  onRefreshServerInfo: () => refreshServerInfo(),
  onRenderMoveAndLegend: () => {
    moveRail.renderKeyLegends();
    moveRail.renderMoveList();
  },
  onSyncPreGameRail: () => {
    moveRail.syncPreGameInputs();
  },
  onManualP1Fighter: (fid) => {
    p1FighterId = fid;
    partner.setFighters({ p1: fid, source: "manual" });
  },
  onFocusCanvas: () => { if (nostalgist) emuCanvas.focus(); }
});

const voiceInput = createVoiceInput({
  prefs,
  els: {
    btnMicPtt: $("btn-mic-ptt")
  },
  voice,
  onTranscript: async (text) => {
    commentaryRail?.classList.remove("hidden");
    $("btn-feed-toggle")?.classList.add("active");
    await chatPanel.sendPlayerChat(text);
  },
  onStatus: (msg) => {
    if (partnerQuipEl && msg) partnerQuipEl.textContent = msg;
  },
  onMicOpened: () => {
    resumeAllTrackedAudioContexts();
  },
  onMicReleased: () => {
    resumeAllTrackedAudioContexts();
    setTimeout(() => resumeAllTrackedAudioContexts(), 120);
  },
  onFocusCanvas: () => { if (nostalgist) emuCanvas.focus(); }
});

function syncPartnerConfig() {
  voice.configure({
    lang: prefs.lang,
    provider: prefs.ttsProvider,
    ttsModel: prefs.ttsModel,
    ttsVoice: prefs.ttsVoice
  });
  partner.configure({
    system: activeSystem,
    lang: prefs.lang,
    playerName: prefs.playerName,
    partnerName: prefs.partnerName,
    persona: "",
    customPrompt: "",
    p1Fighter: prefs.p1Fighter,
    cortexProvider: "agent",
    ring1TacticsEnabled: Boolean(prefs.ring1Tactics),
    autoJoinP2: prefs.autoJoinP2,
    autoFollowPick: false
  });
  moveRail.updateHudFighterLabels();
  updatePartnerToggleUi();
  updateWakeButtonUi();
  if (arenaChatInput) {
    const ph = t().chatPlaceholder;
    arenaChatInput.placeholder = typeof ph === "function" ? ph(prefs.partnerName) : ph;
  }
}

async function runP1Macro(macroName) {
  if (!nostalgist || isPaused) return;
  const map = getActionToRetroPad(activeSystem, currentRomName);
  const facesRight = vision.state.p2FacesLeft;
  const fwd = facesRight ? "right" : "left";
  const back = facesRight ? "left" : "right";
  const tap = async (btns, ms = 75, gap = 25) => {
    for (const b of btns) sendVirtualPad("keydown", b, 1);
    await new Promise((r) => setTimeout(r, ms));
    for (const b of btns) sendVirtualPad("keyup", b, 1);
    if (gap) await new Promise((r) => setTimeout(r, gap));
  };
  if (macroName === "p1_teleport") {
    await tap(["down"], 65, 25);
    await tap(["up"], 95, 0);
  } else if (macroName === "p1_bf_lp") {
    await tap([back], 65, 25);
    await tap([fwd], 65, 25);
    await tap([map.LP], 100, 0);
  } else if (macroName === "p1_df_lp") {
    await tap(["down"], 65, 20);
    await tap([fwd], 65, 20);
    await tap([map.LP], 100, 0);
  } else if (macroName === "p1_uppercut") {
    await tap(["down"], 45, 0);
    await tap(["down", map.HP], 125, 0);
  }
}

const touchPad = new TouchPadController({
  dpadEl: $("touch-dpad"),
  actionButtons: Array.from(document.querySelectorAll("[data-action]")),
  quickButtons: Array.from(document.querySelectorAll("[data-macro]")),
  onPress: (rpBtn, action) => {
    p1ActiveInSession = true;
    telemetry.onP1ActionDown(action);
    if (vision.state.phase === "OUT_OF_MATCH") partner.onP1MenuAction(action);
    sendVirtualPad("keydown", rpBtn, 1);
  },
  onRelease: (rpBtn, action) => {
    telemetry.onP1ActionUp(action);
    sendVirtualPad("keyup", rpBtn, 1);
  },
  onMacro: (macro) => runP1Macro(macro)
});

function updatePartnerToggleUi() {
  const btn = $("btn-partner-toggle");
  const tr = t();
  btn.classList.toggle("active", partner.enabled);
  btn.textContent = `🎮 ${prefs.partnerName} 2P: ${partner.enabled ? tr.partnerOn : tr.partnerOff}`;
}

function updateWakeButtonUi() {
  const btn = $("btn-wake-agent");
  const tr = t();
  const waking = !agentActive && Boolean(wakePendingTimer);
  const offline = !agentActive && !doorbellArmed && !waking;

  if (btn) {
    btn.classList.toggle("agent-live", agentActive);
    btn.classList.toggle("waking", waking);
    btn.classList.toggle("agent-offline", offline);
    if (agentActive) {
      btn.textContent = tr.btnAgentLive(prefs.partnerName);
      btn.title = tr.btnAgentLiveTitle(prefs.partnerName);
    } else if (waking) {
      btn.textContent = tr.btnWakeSent(prefs.partnerName);
      btn.title = tr.btnWakeSent(prefs.partnerName);
    } else if (doorbellArmed) {
      btn.textContent = tr.btnWakeAgent(prefs.partnerName);
      btn.title = tr.btnWakeArmedTitle(prefs.partnerName);
    } else {
      btn.textContent = tr.btnAgentOffline(prefs.partnerName);
      btn.title = tr.btnAgentOfflineTitle(prefs.partnerName);
    }
  }

  const stateCls = agentActive ? "live" : doorbellArmed ? "armed" : "offline";
  const linkPill = $("agent-link-pill");
  if (linkPill) {
    linkPill.classList.remove("live", "armed", "offline");
    linkPill.classList.add(stateCls);
    linkPill.textContent = agentActive
      ? tr.linkAgentLive(prefs.partnerName)
      : doorbellArmed
      ? tr.linkDoorbellArmed
      : tr.linkAgentOffline;
  }

  if (cortexBadgeEl) {
    cortexBadgeEl.classList.remove("live", "armed", "offline");
    cortexBadgeEl.classList.add(stateCls);
    cortexBadgeEl.textContent = agentActive
      ? tr.badgeAgentLive
      : doorbellArmed
      ? tr.badgeDoorbellArmed
      : tr.badgeAgentOffline;
  }
}

function updateVoiceToggleUi() {
  const btn = $("btn-voice-toggle");
  const tr = t();
  btn.classList.toggle("active", voice.enabled);
  btn.textContent = voice.enabled ? tr.btnVoiceOn : tr.btnVoiceOff;
}

async function applyControlsToRunningRom() {
  settingsUi.clearDirtyControls();
  rebuildP1InputMaps();
  if (!nostalgist || !currentRomFiles || !currentRomName) return;
  try {
    const { state, thumbnail } = await nostalgist.saveState();
    await saveQuickState(currentRomName, state, thumbnail);
    await launchRom(currentRomName, currentRomFiles, activeSystem);
    await nostalgist.loadState(state);
  } catch {
    await launchRom(currentRomName, currentRomFiles, activeSystem);
  }
}

function setPausedState(nextPaused, { source = "player" } = {}) {
  if (!nostalgist) return;
  const want = Boolean(nextPaused);
  if (want === isPaused) {
    // If Player 1 clicks Pause while already auto-paused by agent, promote ownership to "player"
    if (want && source === "player" && pauseSource !== "player") {
      pauseSource = "player";
      if (bridge.isOpen()) {
        bridge.send({ kind: "arena_event", eventType: "paused_changed", payload: { paused: true, source: pauseSource } });
      }
    }
    return;
  }
  if (want) {
    nostalgist.pause();
    releaseAllP1ComboKeys();
    partner.setPaused(true);
    isPaused = true;
    pauseSource = source === "player" ? "player" : "agent";
    $("btn-pause").textContent = "▶";
    $("btn-pause").classList.add("paused");
  } else {
    nostalgist.resume();
    partner.setPaused(false);
    isPaused = false;
    pauseSource = null;
    $("btn-pause").textContent = "⏸";
    $("btn-pause").classList.remove("paused");
  }
  if (bridge.isOpen()) {
    bridge.send({ kind: "arena_event", eventType: "paused_changed", payload: { paused: isPaused, source: pauseSource } });
  }
}

function setRunningUi(running, romLabel = "", sysId = activeSystem) {
  ["btn-save-state", "btn-load-state", "btn-pause", "btn-reset", "btn-p2-start", "btn-p2-pick"].forEach((id) => {
    const el = $(id);
    if (el) el.disabled = !running;
  });
  launcherOverlay.classList.toggle("hidden", running);
  const sys = CONSOLES[sysId] || CONSOLES.md;
  consoleBadgeEl.textContent = running ? sys.shortName.toUpperCase() : "SEGA MD / PS1";
  statusPill.textContent = running ? `${sys.shortName} • ${romLabel}` : t().waitingRom;
}

function replaceEmuCanvas() {
  if (!emuCanvas || !emuCanvas.parentElement) return;
  const fresh = document.createElement("canvas");
  fresh.id = "emu-canvas";
  fresh.width = 640;
  fresh.height = 480;
  fresh.tabIndex = 0;
  emuCanvas.replaceWith(fresh);
  emuCanvas = fresh;
  vision.emuCanvas = emuCanvas;
}

async function launchRom(romName, fileOrFiles, systemOverride = null) {
  const filesArr = Array.isArray(fileOrFiles) ? fileOrFiles : [fileOrFiles];
  const primarySize = filesArr.reduce((acc, f) => acc + (f.size || 0), 0);
  const sysId = systemOverride || detectConsoleFromFile(romName, primarySize, prefs.forcedConsole);
  const sys = CONSOLES[sysId] || CONSOLES.md;

  try {
    statusPill.textContent = `${sys.shortName}: ${romName}...`;
    romLoader.setRomLoadingProgress(true, `${prefs.lang === "ru" ? "Запуск" : "Booting"} ${romName}...`, 96);
    partner.releaseAll();
    touchPad.releaseAll();
    replayRecorder.abort();
    prevInMatchForReplay = false;
    replaySawMenuBetweenMatches = false;
    if (visionLoopId) {
      clearInterval(visionLoopId);
      visionLoopId = null;
    }

    if (nostalgist) {
      try { await nostalgist.exit({ removeCanvas: false }); } catch {}
      nostalgist = null;
      await closeAllTrackedAudioContexts();
      replaceEmuCanvas();
    }

    activeSystem = sysId;
    currentRomName = romName;
    resolveAndApplyControlProfile(romName);
    settingsUi.syncSettingsInputs();
    touchPad.setSystem(sysId);
    syncPartnerConfig();
    moveRail.renderKeyLegends();

    vision.reset();
    ramReader.configure(sysId, romName);
    // v22.2 Zero-GPU-Readback Mode: only patch preserveDrawingBuffer:true on pixel-vision ROMs.
    // Native RAM ROMs (PS1 MKT) keep clean D3D11/WebGL flip-model swapchain (0 backbuffer copies/sec!).
    if (!ramReader.usesZeroGpuRamMode()) {
      patchCanvasPreserveDrawingBuffer(emuCanvas);
    }
    lastRamP1Hp = 100;
    lastRamP2Hp = 100;
    lastRamScreen = null;
    lastRamP1FighterId = null;
    lastRamP2FighterId = null;
    lastPixVisionAt = 0;
    lastPixVision = null;

    const romEntries = filesArr.map((f) => ({ fileName: f.name || romName, fileContent: f }));
    const romInput = romEntries.length === 1 ? romEntries[0] : romEntries;
    const biosFiles = romLoader.getServerBiosFiles();
    const biosParam = sysId === "psx" && biosFiles.length > 0 ? biosFiles.map((b) => b.url) : undefined;

    rebuildP1InputMaps();
    telemetry.resetRound();
    telemetry.clearHeld();
    const inputConfig = buildRetroarchInputConfig(sysId, prefs.preset, prefs.customKeys, romName);

    nostalgist = await Nostalgist.launch({
      element: emuCanvas,
      core: { name: sys.coreName, js: sys.coreJs, wasm: sys.coreWasm },
      rom: romInput,
      ...(biosParam ? { bios: biosParam } : {}),
      respondToGlobalEvents: true,
      retroarchConfig: { audio_volume: "0.0", video_smooth: false, ...inputConfig },
      retroarchCoreConfig: sys.retroarchCoreConfig,
      style: { width: "100%", height: "100%", backgroundColor: "#000" }
    });

    currentRomName = romName;
    currentRomFiles = filesArr;
    isPaused = false;
    partner.setPaused(false);
    p1ActiveInSession = false;
    $("btn-pause").textContent = "⏸";
    romLoader.setRomLoadingProgress(false);
    setRunningUi(true, romName, sysId);
    partner.onRomLoaded(sysId, romName);
    telemetry.setFighter(p1FighterId || prefs.p1Fighter, romName);
    moveRail.updateHudFighterLabels();
    moveRail.renderKeyLegends();
    moveRail.renderMoveList();

    if (tacticBadgeEl) {
      const tLabels = TACTIC_LABELS[prefs.lang] || TACTIC_LABELS.en;
      tacticBadgeEl.textContent = tLabels[partner.activeTactic] || "READY";
    }
    if (!agentActive) {
      chatPanel.showPartnerLine(t().loadedWelcome(sys.name, prefs.partnerName), { speak: true, forceSpeak: true, pushFeed: true });
    } else {
      partnerQuipEl.textContent = `${sys.shortName} • ${romName}`;
    }

    if (filesArr.length === 1) {
      saveRomToCache(romName, filesArr[0], sysId).then(() => romLoader.refreshRomLists()).catch(() => {});
    }

    visionLoopId = setInterval(onVisionTick, 20);
    emuCanvas.focus();
  } catch (err) {
    console.error("Failed to launch ROM:", err);
    romLoader.setRomLoadingProgress(false);
    statusPill.textContent = `Error: ${err.message}`;
    partnerQuipEl.textContent =
      prefs.lang === "ru"
        ? `Не удалось запустить (${err.message}). Проверь выбранную консоль (Sega MD / PS1) и формат образа.`
        : `Launch failed (${err.message}). Check selected console (Sega MD / PS1) and ROM format.`;
    setRunningUi(false);
  }
}

function scheduleSightedSnapshot(reason = "periodic", { maxWidth = 448, force = false, delayMs = 0 } = {}) {
  if (!nostalgist || !bridge.isOpen() || document.hidden || !prefs.streamFrames) return;
  const run = () => {
    if (!nostalgist || !bridge.isOpen() || document.hidden || sightedSnapInFlight) return;
    const now = performance.now();
    if (!force && now - lastFrameSentAt < 2200) return;
    sightedSnapInFlight = true;
    const attempt = (triesLeft) => {
      if (!nostalgist || !bridge.isOpen() || document.hidden) {
        sightedSnapInFlight = false;
        return;
      }
      const dataUrl = vision.captureFrameDataUrl(maxWidth, { checkBlank: true });
      if (dataUrl) {
        lastFrameSentAt = performance.now();
        sightedSnapInFlight = false;
        bridge.send({ kind: "frame", tabId, dataUrl, reason });
        return;
      }
      if (triesLeft > 0 && typeof requestAnimationFrame === "function") {
        requestAnimationFrame(() => attempt(triesLeft - 1));
      } else {
        sightedSnapInFlight = false;
      }
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => attempt(2));
    else attempt(0);
  };
  if (delayMs > 0) {
    const tid = setTimeout(() => {
      sightedSnapTimers = sightedSnapTimers.filter((x) => x !== tid);
      run();
    }, delayMs);
    sightedSnapTimers.push(tid);
  } else {
    run();
  }
}

function onVisionTick() {
  if (!nostalgist || isPaused) return;
  const now = performance.now();
  // v22.1 GPU-Safe Loop: read emulator WASM RAM FIRST (0 GPU cost!).
  // When direct RAM is active (PS1 MKT), skip 20Hz WebGL readbacks completely to prevent GPU/TDR driver stress.
  const ram = ramReader.sample(nostalgist);

  let v;
  if (ram.supported) {
    const p1DeltaHp = ram.roundReset ? 0 : ram.p1Hp - lastRamP1Hp;
    const p2DeltaHp = ram.roundReset ? 0 : ram.p2Hp - lastRamP2Hp;
    lastRamP1Hp = ram.p1Hp;
    lastRamP2Hp = ram.p2Hp;

    const p1Attacking = Boolean(ram.p1ActionInfo ? ram.p1ActionInfo.isAttacking : ram.p1Action);
    const p2Attacking = Boolean(ram.p2ActionInfo ? ram.p2ActionInfo.isAttacking : ram.p2Action);
    const p1HighThreat = Boolean(
      ram.p1ActionInfo?.isSpecial || ram.p1ActionInfo?.isSweep || ram.p1ActionInfo?.isUppercut || ram.p1ActionInfo?.isProjectile
    );

    v = {
      inMatch: ram.inMatch,
      phase: ram.phase,
      p1Hp: ram.p1Hp,
      p2Hp: ram.p2Hp,
      p1DeltaHp,
      p2DeltaHp,
      p1X: ram.p1NormX,
      p2X: ram.p2NormX,
      p1WorldX: ram.p1X,
      p2WorldX: ram.p2X,
      dx: ram.dx,
      dxDelta: ram.dxDelta || 0,
      p1Vx: ram.p1Vx || 0,
      p1Vy: ram.p1Vy || 0,
      p2Vx: ram.p2Vx || 0,
      p2Vy: ram.p2Vy || 0,
      p1YRel: ram.p1YRel || 0,
      p2YRel: ram.p2YRel || 0,
      p1Cornered: Boolean(ram.p1Cornered),
      p2Cornered: Boolean(ram.p2Cornered),
      p1Wins: ram.p1Wins,
      p2Wins: ram.p2Wins,
      distance: ram.distance,
      p1Airborne: ram.p1Airborne,
      p2Airborne: Boolean(ram.p2Airborne),
      p1SitDuck: Boolean(ram.p1SitDuck),
      p2SitDuck: Boolean(ram.p2SitDuck),
      p1Crouching: Boolean(ram.p1Crouching || ram.p1ActionInfo?.isCrouching),
      p1ActionMs: ram.p1ActionMs || 0,
      p1RecentProjectileMs: ram.p1RecentProjectileMs ?? null,
      p2FacesLeft: ram.p2FacesLeft,
      p1FacesLeft: Boolean(ram.p1FacesLeft),
      p2FacesLeftActual: ram.p2FacesLeftActual !== undefined ? Boolean(ram.p2FacesLeftActual) : Boolean(ram.p2FacesLeft),
      p1FacingMe: ram.p1FacingMe !== undefined ? Boolean(ram.p1FacingMe) : true,
      p1BackTurned: Boolean(ram.p1BackTurned),
      p2FacingP1: ram.p2FacingP1 !== undefined ? Boolean(ram.p2FacingP1) : true,
      p1Motion: p1Attacking ? (p1HighThreat ? 0.88 : 0.56) : 0.05,
      p2Motion: p2Attacking ? 0.62 : 0.05,
      p1Action: ram.p1Action || 0,
      p2Action: ram.p2Action || 0,
      p1ActionInfo: ram.p1ActionInfo || null,
      p2ActionInfo: ram.p2ActionInfo || null,
      screenStatic: false,
      roundReset: ram.roundReset,
      roundEnded: ram.roundEnded,
      roundWinner: ram.roundWinner,
      ramActive: true,
      ramScreen: ram.screen,
      ramCustom: ram.ramCustom || null,
      sessionMode: partner.sessionMode,
      system: activeSystem,
      romName: currentRomName,
      matchMode: ram.matchMode,
      p1Human: ram.p1Human,
      p2Human: ram.p2Human,
      winnerStays: ram.winnerStays,
      winnerStatus: ram.winnerStatus ?? 0,
      mercyDone: Boolean(ram.mercyDone)
    };
    vision.state.phase = v.phase;
    vision.state.inMatch = v.inMatch;
    vision.state.p2FacesLeft = v.p2FacesLeft;

    const screenChanged = ram.screen !== lastRamScreen;
    const syncScreen =
      ram.screen === "CHAR_SELECT" ||
      ram.screen === "VS_SCREEN" ||
      ram.inMatch ||
      ram.profile === "md_umkt";
    if (isFightingMode(partner.sessionMode) && syncScreen) {
      const p1RamChanged = Boolean(ram.p1FighterId && ram.p1FighterId !== lastRamP1FighterId);
      const p2CanSync = Boolean(ram.p2FighterId && (ram.p2Human || ram.inMatch || ram.screen === "VS_SCREEN"));
      const p2RamChanged = Boolean(p2CanSync && ram.p2FighterId !== lastRamP2FighterId);
      const forceSyncOnScreen =
        screenChanged && (ram.screen === "CHAR_SELECT" || ram.screen === "VS_SCREEN" || ram.screen === "FIGHTING");

      const nextP1 =
        ram.p1FighterId && (p1RamChanged || forceSyncOnScreen) && ram.p1FighterId !== p1FighterId
          ? ram.p1FighterId
          : null;
      const nextP2 =
        p2CanSync && (p2RamChanged || forceSyncOnScreen) && ram.p2FighterId !== p2FighterId
          ? ram.p2FighterId
          : null;

      if (ram.p1FighterId) lastRamP1FighterId = ram.p1FighterId;
      if (p2CanSync) lastRamP2FighterId = ram.p2FighterId;
      if (nextP1 || nextP2) partner.setFighters({ p1: nextP1, p2: nextP2, source: "ram" });
    }

    if (
      isFightingMode(partner.sessionMode) &&
      ram.screen === "CHAR_SELECT" &&
      !ram.p2Human &&
      partner.enabled &&
      partner.autoJoinP2 &&
      (p1ActiveInSession || partner.sessionMode === "tower_solo")
    ) {
      partner.menuCopilot.onRamCharSelectNeedsP2();
    }

    if (ram.supported && Array.isArray(ram.ramTriggers) && ram.ramTriggers.length > 0 && bridge.isOpen() && !document.hidden) {
      for (const trig of ram.ramTriggers) {
        bridge.send({
          kind: "arena_event",
          eventType: "ram_trigger",
          payload: {
            ...trig,
            romName: currentRomName,
            sessionMode: partner.sessionMode
          }
        });
      }
    }

    if (ram.screen !== lastRamScreen) {
      const prevScreen = lastRamScreen;
      lastRamScreen = ram.screen;
      if (isFightingMode(partner.sessionMode)) {
        partner.menuCopilot.onRamScreenChanged(ram.screen, {
          p1Human: ram.p1Human,
          p2Human: ram.p2Human,
          winnerStays: ram.winnerStays,
          sessionMode: partner.sessionMode
        });
      }
      if (prevScreen !== null && bridge.isOpen() && !document.hidden) {
        if (ram.screen === "CHAR_SELECT") {
          scheduleSightedSnapshot("char_select_entered", { delayMs: 1100, force: true });
        } else if (ram.screen === "FIGHTING") {
          scheduleSightedSnapshot("round_start", { delayMs: 1600 });
        }
        bridge.send({
          kind: "arena_event",
          eventType: "screen_changed",
          payload: {
            prevScreen,
            screen: ram.screen,
            matchMode: ram.matchMode,
            p1Human: ram.p1Human,
            p2Human: ram.p2Human,
            winnerStays: ram.winnerStays || null,
            p1Fighter: ram.p1FighterId,
            p2Fighter: ram.p2FighterId
          }
        });
      }
    }
  } else if (!isFightingMode(partner.sessionMode)) {
    // v27.0 -> v37.0 Co-op / Freehand Mode:
    // Skip 20Hz fighting-bar WebGL scans; use declarative RAM maps (`ramCustom`) + 1Hz `world_shift` below.
    v = {
      inMatch: true,
      phase: "IN_ROUND",
      p1Hp: 100,
      p2Hp: 100,
      p1DeltaHp: 0,
      p2DeltaHp: 0,
      p1X: 0.35,
      p2X: 0.65,
      distance: "mid",
      p1Airborne: false,
      p2FacesLeft: true,
      p1Motion: 0,
      p2Motion: 0,
      screenStatic: false,
      roundReset: false,
      roundEnded: false,
      roundWinner: null,
      ramActive: false,
      ramScreen: null,
      ramCustom: null,
      sessionMode: partner.sessionMode,
      system: activeSystem,
      romName: currentRomName
    };
  } else {
    // Pixel-only fighting ROMs (Sega UMKT, Tekken, etc.): never do WebGL readback while tab is hidden,
    // and throttle GPU readbacks to 10Hz (100ms) instead of 20Hz to keep RTX/WebGL drivers rock-solid.
    if (document.hidden && lastPixVision) {
      v = lastPixVision;
    } else if (!lastPixVision || now - lastPixVisionAt >= 100) {
      lastPixVisionAt = now;
      lastPixVision = vision.sample();
      v = lastPixVision;
    } else {
      v = { ...lastPixVision, p1DeltaHp: 0, p2DeltaHp: 0, roundReset: false, roundEnded: false, roundWinner: null };
    }
    v = { ...v, sessionMode: partner.sessionMode, ramCustom: null, system: activeSystem, romName: currentRomName };
  }

  // Ultra-light 1Hz 16x12 `world_shift` scene transition detector for Co-op / RPG / Freehand games
  // Runs cleanly BOTH before AND after a custom RAM map is loaded (192 px @ 1Hz = ~0 GPU overhead).
  if (!isFightingMode(partner.sessionMode) && !document.hidden && !isPaused && now - lastWorldShiftSampleAt >= 1000) {
    lastWorldShiftSampleAt = now;
    const ws = vision.sampleWorldShift(now);
    if (ws.shifted && bridge.isOpen()) {
      bridge.send({
        kind: "arena_event",
        eventType: "world_shift",
        payload: {
          transition: ws.transition,
          diff: ws.diff,
          meanLuma: ws.meanLuma,
          prevLuma: ws.prevLuma,
          romName: currentRomName,
          sessionMode: partner.sessionMode
        }
      });
    }
  }

  hudP1Hp.style.width = `${v.p1Hp}%`;
  hudP2Hp.style.width = `${v.p2Hp}%`;
  hudP1Val.textContent = v.inMatch ? `${v.p1Hp}%` : "--";
  hudP2Val.textContent = v.inMatch ? `${v.p2Hp}%` : "--";

  v.p1Pad = telemetry.getP1PadSnapshot(now);
  const activeSession = ram.supported ? ram.p1Human || ram.p2Human : p1ActiveInSession;
  partner.tick(v, lastTelemetryPacket, activeSession);
  const telPacket = telemetry.update(v, partner, ram);
  lastTelemetryPacket = telPacket;

  // Autonomous Self-VOD Film Study recorder (v30.0 -> v38.8 Fatality-Safe 10s Post-Match Tail):
  // Never cut recording immediately on transient OUT_OF_MATCH / gstate=0x00 blinks before FINISH HIM!
  // Hold a 10s tail after match exit: cancel it seamlessly if the same match resumes for a Fatality,
  // or flush & start fresh immediately if players actually enter a brand-new match.
  if (v.inMatch && !prevInMatchForReplay) {
    prevInMatchForReplay = true;
    const p2Participating = !ram.supported || ram.p2Human !== false;
    if (replayRecorder.recording && replayRecorder.hasPendingStop()) {
      const prevOutcome = replayRecorder.meta?.outcome;
      const isFreshNewMatch = Boolean(
        v.inFight &&
          v.p1Hp >= 85 &&
          v.p2Hp >= 85 &&
          (replaySawMenuBetweenMatches || prevOutcome === "win" || prevOutcome === "loss")
      );
      if (isFreshNewMatch) {
        replaySawMenuBetweenMatches = false;
        replayRecorder.flushPendingStopNow().catch(() => {});
        if (p2Participating && replayRecorder.shouldAutoRecord(partner.sessionMode)) {
          replayRecorder.start({
            p1Fighter: partner.p1FighterId || partner.p1Fighter,
            p2Fighter: partner.p2FighterId || partner.p2Fighter,
            sessionMode: partner.sessionMode,
            matchMode: ram.supported ? ram.matchMode : null,
            romName: currentRomName
          });
        }
      } else {
        // Same match resumed (e.g. PS1 MKT 750ms gstate=0x00 blink right before FINISH HIM / Fatality, or Round 2)!
        replaySawMenuBetweenMatches = false;
        replayRecorder.cancelPendingStop();
      }
    } else if (!replayRecorder.recording && p2Participating && replayRecorder.shouldAutoRecord(partner.sessionMode)) {
      replaySawMenuBetweenMatches = false;
      replayRecorder.start({
        p1Fighter: partner.p1FighterId || partner.p1Fighter,
        p2Fighter: partner.p2FighterId || partner.p2Fighter,
        sessionMode: partner.sessionMode,
        matchMode: ram.supported ? ram.matchMode : null,
        romName: currentRomName
      });
    }
  } else if (v.inMatch && replayRecorder.recording) {
    if (ram.supported && ram.matchMode === "ATTRACT_DEMO") {
      replayRecorder.abort();
      prevInMatchForReplay = false;
      replaySawMenuBetweenMatches = false;
    } else {
      if (replayRecorder.hasPendingStop()) {
        replayRecorder.cancelPendingStop();
      }
      const fightActiveForMeta =
        Boolean(v.inFight) && (!replayRecorder.meta || replayRecorder.meta.outcome === "in_progress");
      replayRecorder.noteMatchMetadata({
        ...(fightActiveForMeta
          ? {
              p1Fighter: partner.p1FighterId || partner.p1Fighter,
              p2Fighter: partner.p2FighterId || partner.p2Fighter,
              matchMode: ram.supported ? ram.matchMode : null
            }
          : {}),
        p1Hp: v.p1Hp,
        p2Hp: v.p2Hp
      });
      if (v.roundEnded && v.roundWinner) {
        if (v.roundWinner === "p2" && (ram.p2Wins >= 2 || (ram.p2Wins === 1 && v.p1Hp === 0))) {
          replayRecorder.noteMatchMetadata({ outcome: "win" });
        } else if (v.roundWinner === "p1" && (ram.p1Wins >= 2 || (ram.p1Wins === 1 && v.p2Hp === 0))) {
          replayRecorder.noteMatchMetadata({ outcome: "loss" });
        }
      }
    }
  } else if (!v.inMatch && prevInMatchForReplay && v.phase === "OUT_OF_MATCH") {
    prevInMatchForReplay = false;
    replaySawMenuBetweenMatches = false;
    if (replayRecorder.recording) {
      const inferredOutcome =
        replayRecorder.meta?.outcome && replayRecorder.meta.outcome !== "in_progress"
          ? replayRecorder.meta.outcome
          : v.ramScreen === "CONTINUE"
            ? "loss"
            : "match";
      replayRecorder.scheduleStopAndUpload(replayRecorder.postMatchTailMs, {
        outcome: inferredOutcome,
        reason: v.ramScreen || "match_exited"
      });
    }
  } else if (!v.inMatch && replayRecorder.recording && replayRecorder.hasPendingStop()) {
    if (
      v.ramScreen === "CHAR_SELECT" ||
      v.ramScreen === "VS_SCREEN" ||
      v.ramScreen === "POST_MATCH_MENU" ||
      v.ramScreen === "MODE_SELECT"
    ) {
      replaySawMenuBetweenMatches = true;
    }
  }
  // Isolate BOTH Arcade Tower modes (P1 vs CPU AND P2 vs CPU) from PvP score & streaks!
  const cpuOpponent = Boolean(
    ram.supported && (ram.matchMode === "TOWER_P1_VS_CPU" || ram.matchMode === "TOWER_P2_VS_CPU")
  );
  if (v.roundEnded && v.roundWinner && activeSession && !cpuOpponent) {
    partner.onRoundResult(v.roundWinner);
  }

  if (bridge.isOpen() && !document.hidden) {
    if (v.roundEnded && v.roundWinner && activeSession) {
      scheduleSightedSnapshot("round_end", { force: true });
      const p1Observation = !cpuOpponent
        ? partner.finalizePlayerRoundObservation({
            winner: v.roundWinner,
            p1Hp: v.p1Hp,
            p2Hp: v.p2Hp,
            p1Fighter: partner.p1FighterId,
            p2Fighter: partner.p2FighterId
          })
        : null;
      bridge.send({
        kind: "round_end",
        payload: {
          tabId,
          p1ActiveInSession: activeSession,
          cpuOpponent,
          matchMode: ram.supported ? ram.matchMode : null,
          winner: v.roundWinner,
          p1Hp: v.p1Hp,
          p2Hp: v.p2Hp,
          p1Wins: ram.supported ? ram.p1Wins : null,
          p2Wins: ram.supported ? ram.p2Wins : null,
          p1Stats: telPacket.p1Stats,
          ...(p1Observation ? { p1Observation } : {})
        }
      });
    }

    if (now - lastTelemetrySentAt >= 250) {
      lastTelemetrySentAt = now;
      bridge.send({
        kind: "telemetry",
        payload: { ...telPacket, tabId, documentHidden: document.hidden, p1ActiveInSession: activeSession }
      });
    }

    if (now - lastStateSentAt >= 450) {
      lastStateSentAt = now;
      bridge.send({
        kind: "state",
        payload: {
          tabId,
          documentHidden: document.hidden,
          p1ActiveInSession: activeSession,
          sessionMode: partner.sessionMode,
          ramActive: Boolean(ram.supported),
          ramReady: ramReader.isRamReady(nostalgist),
          ramScreen: ram.supported ? ram.screen : null,
          customRamMap: ramReader.customMap?.name || null,
          ramCustom: ram.ramCustom || null,
          matchMode: ram.supported ? ram.matchMode : null,
          p1Human: ram.supported ? ram.p1Human : null,
          p2Human: ram.supported ? ram.p2Human : null,
          winnerStays: ram.supported ? ram.winnerStays || null : null,
          holdStillActive: partner.isHoldingStill(),
          agreements: partner.getAgreementsSnapshot(),
          bodyState: partner.getBodyTelemetry(),
          screenStatic: Boolean(v.screenStatic),
          system: activeSystem,
          romName: currentRomName,
          running: true,
          paused: isPaused,
          pauseSource: isPaused ? pauseSource : null,
          inMatch: v.inMatch,
          phase: v.phase,
          p1Hp: v.p1Hp,
          p2Hp: v.p2Hp,
          distance: v.distance,
          p1Airborne: v.p1Airborne,
          partnerEnabled: partner.enabled,
          partnerName: prefs.partnerName,
          playerName: prefs.playerName,
          difficulty: partner.difficulty,
          tactic: partner.activeTactic,
          mood: partner.mood,
          flowMode: partner.flowMode,
          autoJoinP2: partner.autoJoinP2,
          menuState: partner._menuState,
          p1FighterHint: partner.p1Fighter,
          p1Fighter: partner.p1FighterId,
          p2Fighter: partner.p2FighterId || partner.p2Fighter,
          p2AvailableSpecials: partner.getP2RunnableSpecials(),
          pendingFighter: partner.menuCopilot.pendingFighter || null,
          towerColumn: partner.menuCopilot.towerColumn,
          autoPauseOnContinue: partner.menuCopilot.autoPauseOnContinue,
          replay: replayRecorder.getStatus(),
          policy: partner.getPolicyStatus(),
          mirror: partner.getMirrorStatus(),
          lastTaunt: partnerQuipEl.textContent,
          recentEvents: partner.recentEvents
        }
      });
    }

    // v38.6 Periodic Sighted Snapshots (Native Multimodal Vision without GPU TDR!):
    // - On native RAM ROMs (PS1 MKT): 1 lightweight rAF-synced 448px snapshot every 6.5s during live FIGHTING
    //   (0.15 Hz — zero TDR risk!) + event triggers on char_select/round_start/round_end so `live_state/frame.png`
    //   is always fresh whenever the LLM wants to look at the arena with its own eyes!
    // - On pixel-vision fighting ROMs: 2.8s cadence.
    const isNativeRamFight = ram.supported && ramReader.usesZeroGpuRamMode();
    const frameInterval = isNativeRamFight ? 6500 : (v.inMatch ? 2800 : 2400);
    if (
      prefs.streamFrames &&
      isFightingMode(partner.sessionMode) &&
      (!isNativeRamFight || (v.inMatch && ram.screen === "FIGHTING")) &&
      now - lastFrameSentAt >= frameInterval
    ) {
      scheduleSightedSnapshot(isNativeRamFight ? "fight_pulse" : "pixel_pulse", {
        maxWidth: isNativeRamFight ? 448 : 384
      });
    }
  }
}

async function handlePickedFileList(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  files.sort((a, b) => {
    const aCue = a.name.toLowerCase().endsWith(".cue") ? -1 : 0;
    const bCue = b.name.toLowerCase().endsWith(".cue") ? -1 : 0;
    return aCue - bCue;
  });
  await launchRom(files[0].name, files);
}

async function refreshServerInfo() {
  try {
    const resp = await fetch("/api/info");
    if (!resp.ok) return;
    const info = await resp.json();
    const verEl = $("app-version-badge");
    if (verEl && (info.versionShort || info.version)) {
      verEl.textContent = info.versionShort || `v${info.version}`;
      verEl.title = `${info.name || "Retro AI Console"} ${info.version || ""}`.trim();
    }
    romLoader.setServerBiosFiles(info.biosFiles || []);
    settingsUi.renderBiosStatus();
    moveRail.setPreGameServerStatus({
      biosFiles: info.biosFiles || [],
      decisionRing1: info.decisionRing1 || null
    });
    if (info.voice) {
      const sttAvail = Boolean(
        info.voice.sttServerReady ||
        info.voice.sttGeminiConfigured ||
        info.voice.sttReady ||
        info.voice.sttWhisperInstalled
      );
      voiceInput.setServerAvailable(sttAvail);
      settingsUi.renderVoiceStatus(info.voice);
    }
    if (info.decisionRing1) {
      settingsUi.renderDecisionStatus?.(info.decisionRing1);
    }
    if (typeof info.ffmpegAvailable === "boolean") {
      replayRecorder.preferMp4 = !info.ffmpegAvailable;
    }
    if (typeof info.agentActive === "boolean" || info.agentStatus) {
      agentActive = Boolean(info.agentStatus?.agentActive ?? info.agentActive);
      doorbellArmed = Boolean(info.agentStatus?.doorbellArmed);
      updateWakeButtonUi();
    }
    const urls = (info.lanIps || []).map((x) => `http://${x.ip}:${info.port}`);
    const lanText = urls.length ? urls.join("  |  ") : `http://localhost:${info.port}`;
    $("lan-banner").textContent = `${t().lanPrefix} ${lanText}`;
    $("settings-lan-urls").innerHTML = urls.length
      ? urls.map((u) => `<div>${u}</div>`).join("")
      : `<div>http://localhost:${info.port}</div>`;
  } catch {
    $("lan-banner").textContent = t().offlinePwa;
  }
}

function bindUiEvents() {
  $("btn-load-rom").addEventListener("click", () => {
    launcherOverlay.classList.toggle("hidden");
    romLoader.refreshRomLists();
  });

  $("console-pills").querySelectorAll(".c-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      prefs.forcedConsole = pill.dataset.sys;
      $("console-pills").querySelectorAll(".c-pill").forEach((p) => p.classList.toggle("active", p === pill));
      if (prefs.forcedConsole === "md" || prefs.forcedConsole === "psx") {
        activeSystem = prefs.forcedConsole;
        touchPad.setSystem(activeSystem);
        moveRail.renderKeyLegends();
        moveRail.renderMoveList();
      } else if (!nostalgist) {
        activeSystem = "md";
        touchPad.setSystem("md");
        moveRail.renderKeyLegends();
        moveRail.renderMoveList();
      }
    });
  });

  $("btn-pick-file").addEventListener("click", () => romFileInput.click());
  romFileInput.addEventListener("change", async (e) => {
    await handlePickedFileList(e.target.files);
    romFileInput.value = "";
  });

  ["dragenter", "dragover"].forEach((ev) => {
    dropArea.addEventListener(ev, (e) => { e.preventDefault(); dropArea.classList.add("dragover"); });
  });
  ["dragleave", "drop"].forEach((ev) => {
    dropArea.addEventListener(ev, (e) => { e.preventDefault(); dropArea.classList.remove("dragover"); });
  });
  dropArea.addEventListener("drop", async (e) => handlePickedFileList(e.dataTransfer?.files));

  $("btn-partner-toggle").addEventListener("click", () => {
    partner.setEnabled(!partner.enabled);
    updatePartnerToggleUi();
    partnerQuipEl.textContent = partner.enabled
      ? t().partnerEnabledMsg(prefs.partnerName)
      : t().partnerDisabledMsg(prefs.partnerName);
  });

  $("mirror-badge")?.addEventListener("click", async () => {
    const order = ["blend", "imitate", "off"];
    const cur = partner.getMirrorStatus().mode || "blend";
    const next = order[(order.indexOf(cur) + 1) % order.length];
    partner.playerMirror.setMode(next);
    updateMirrorBadge(partner.getMirrorStatus());
    try {
      await fetch("/api/mirror/mode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: next, by: "player" })
      });
    } catch {}
    if (nostalgist) emuCanvas.focus();
  });

  $("agreement-badge")?.addEventListener("click", async () => {
    partner.setAgreements(null);
    try {
      await fetch("/api/agreements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clear: true, by: "player" })
      });
    } catch {}
    if (nostalgist) emuCanvas.focus();
  });

  $("btn-wake-agent")?.addEventListener("click", async () => {
    if (nostalgist) emuCanvas.focus();
    p1ActiveInSession = true;
    const tr = t();
    if (!agentActive && doorbellArmed) {
      if (wakePendingTimer) clearTimeout(wakePendingTimer);
      wakePendingTimer = setTimeout(() => { wakePendingTimer = null; updateWakeButtonUi(); }, 15000);
      updateWakeButtonUi();
    }
    try {
      await fetch("/api/callout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: `${prefs.playerName} woke ${prefs.partnerName} from the arena (${currentRomName || "launcher"})!` })
      });
      if (agentActive) {
        partnerQuipEl.textContent = tr.wakePingLive(prefs.partnerName);
      } else if (doorbellArmed) {
        partnerQuipEl.textContent = tr.wakeSentArmed(prefs.partnerName);
      } else {
        partnerQuipEl.textContent = tr.wakeNoListener(prefs.partnerName);
      }
      if (agentActive || doorbellArmed) {
        chatPanel.appendPlayerChatBubble(prefs.playerName, prefs.lang === "ru" ? "⚡ Разбудила партнёра в IDE" : "⚡ Woke AI partner in IDE");
      }
    } catch {}
  });

  $("sel-session-mode")?.addEventListener("change", (e) => {
    partner.setSessionMode(e.target.value, { source: "player" });
    e.target.blur();
    if (nostalgist) emuCanvas.focus();
  });

  $("sel-shader").addEventListener("change", (e) => {
    settingsUi.applyShader(e.target.value);
    e.target.blur();
    emuCanvas.focus();
  });

  [".topbar", ".console-deck"].forEach((sel) => {
    document.querySelector(sel)?.addEventListener("click", (e) => {
      const btn = e.target?.closest?.("button");
      if (btn && nostalgist && settingsModal.classList.contains("hidden")) {
        btn.blur();
        setTimeout(() => emuCanvas.focus(), 0);
      }
    });
  });

  $("btn-save-state").addEventListener("click", async () => {
    if (!nostalgist || !currentRomName) return;
    const { state, thumbnail } = await nostalgist.saveState();
    await saveQuickState(currentRomName, state, thumbnail);
    partnerQuipEl.textContent = t().saveDone;
  });
  $("btn-load-state").addEventListener("click", async () => {
    if (!nostalgist || !currentRomName) return;
    const saved = await loadQuickState(currentRomName);
    if (!saved?.state) { partnerQuipEl.textContent = t().loadMissing; return; }
    await nostalgist.loadState(saved.state);
    partnerQuipEl.textContent = t().loadDone;
  });
  $("btn-pause").addEventListener("click", () => {
    setPausedState(!isPaused, { source: "player" });
  });
  $("btn-reset").addEventListener("click", () => {
    if (!nostalgist) return;
    partner.releaseAll();
    partner.setPaused(false);
    vision.reset();
    nostalgist.restart();
    isPaused = false;
    pauseSource = null;
    $("btn-pause").textContent = "⏸";
    $("btn-pause").classList.remove("paused");
  });

  $("btn-touch-toggle").addEventListener("click", () => touchOverlay.classList.toggle("hidden"));
  $("btn-voice-toggle").addEventListener("click", () => {
    voice.setEnabled(!voice.enabled);
    updateVoiceToggleUi();
    chatPanel.updateMoodBadge(partner.mood);
    emuCanvas.focus();
    if (voice.enabled) {
      const sample = prefs.lang === "ru"
        ? `Голос подключён! Слышишь меня, ${prefs.playerName}? Погнали!`
        : `Voice online! Loud and clear, ${prefs.playerName}!`;
      chatPanel.showPartnerLine(sample, { speak: true, forceSpeak: true, pushFeed: true });
    }
  });

  $("btn-feed-toggle").addEventListener("click", () => {
    commentaryRail.classList.toggle("hidden");
    $("btn-feed-toggle").classList.toggle("active", !commentaryRail.classList.contains("hidden"));
    emuCanvas.focus();
  });
  $("btn-close-feed").addEventListener("click", () => {
    commentaryRail.classList.add("hidden");
    $("btn-feed-toggle").classList.remove("active");
    emuCanvas.focus();
  });

  arenaChatForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const txt = arenaChatInput?.value || "";
    if (!txt.trim()) {
      if (nostalgist && !isPaused) {
        arenaChatInput?.blur();
        emuCanvas.focus();
      }
      return;
    }
    if (arenaChatInput) arenaChatInput.value = "";
    // Keep focus inside chat while emulator is paused so multi-message conversations never drop leading keys;
    // during live unpaused combat, immediately return focus to the game canvas.
    if (nostalgist && !isPaused) {
      arenaChatInput?.blur();
      emuCanvas.focus();
    }
    await chatPanel.sendPlayerChat(txt);
  });

  commentaryRail?.addEventListener("click", (e) => {
    if (!arenaChatInput) return;
    if (e.target?.closest?.("button, select, option, input, textarea, a")) return;
    if (window.getSelection?.()?.toString()) return;
    arenaChatInput.focus();
  });

  $("btn-fullscreen").addEventListener("click", () => {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
    else document.exitFullscreen?.().catch(() => {});
  });

  moveRail.bindEvents();
  settingsUi.bindEvents();
  voiceInput.bindEvents();
  meterUi.bindEvents();
  $("btn-lang")?.addEventListener("click", () => meterUi.render());

  const releaseAllStuckInputs = () => {
    releaseAllP1ComboKeys();
    if (nostalgist && telemetry.heldActions.size > 0) {
      const map = getActionToRetroPad(activeSystem, currentRomName);
      for (const act of Array.from(telemetry.heldActions)) {
        const rp = map[act];
        if (rp) sendVirtualPad("keyup", rp, 1);
      }
    }
    telemetry.clearHeld();
    partner.releaseAll();
    voiceInput.cancelRecording?.();
  };

  arenaChatInput?.addEventListener("focus", () => {
    releaseAllStuckInputs();
  });

  const isTextInputEl = (el) =>
    Boolean(el && (el.isContentEditable || ["INPUT", "SELECT", "TEXTAREA"].includes(el.tagName)));

  window.addEventListener("keydown", (e) => {
    // CRITICAL: Never intercept synthetic virtual-pad events (`!e.isTrusted`)!
    // Previously, when Player 1 had focus in `arenaChatInput`, this capture-phase handler called
    // `e.stopImmediatePropagation()` on synthetic P2 KeyboardEvents — silently killing P2 START & CHAR_SELECT arrows!
    if (!e.isTrusted) return;
    if (settingsUi.handleRemapKeydown(e)) return;

    if (isTextInputEl(e.target) || isTextInputEl(document.activeElement)) {
      if (e.code === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        (isTextInputEl(document.activeElement) ? document.activeElement : e.target)?.blur?.();
        if (nostalgist) emuCanvas.focus();
      } else {
        e.stopImmediatePropagation();
      }
      return;
    }

    const modalsClosed =
      settingsModal.classList.contains("hidden") &&
      (!meterModal || meterModal.classList.contains("hidden"));

    // P1 Combo Router: intercepts physical presses for combo triggers & shared RetroPad buttons
    // using ref-counting so transitioning e.g. Fire Forward (→) -> Fire Up (↑) never drops fire!
    if (e.isTrusted && nostalgist && !isPaused && modalsClosed && p1ComboRouter.has(e.code)) {
      const entry = p1ComboRouter.get(e.code);
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) {
        p1ActiveInSession = true;
        telemetry.onP1ActionDown(entry.action);
        if (vision.state.phase === "OUT_OF_MATCH") partner.onP1MenuAction(entry.action);
        pressP1ComboKey(e.code, entry.rpButtons);
      }
      return;
    }

    if (e.isTrusted && !e.repeat && nostalgist && !isPaused) {
      const p1Act = codeToP1Action.get(e.code);
      if (p1Act) {
        p1ActiveInSession = true;
        telemetry.onP1ActionDown(p1Act);
        if (vision.state.phase === "OUT_OF_MATCH") partner.onP1MenuAction(p1Act);
      }
    }

    if (
      nostalgist &&
      modalsClosed &&
      ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Tab", "Space", "Enter", "AltLeft", "AltRight"].includes(e.code)
    ) {
      e.preventDefault();
    }
    if (e.isTrusted) {
      if (e.code === "F5") { e.preventDefault(); $("btn-save-state").click(); }
      else if (e.code === "F8") { e.preventDefault(); $("btn-load-state").click(); }
      else if (e.code === "Escape" && meterModal && !meterModal.classList.contains("hidden")) {
        meterUi.close();
      } else if (e.code === "Escape" && nostalgist && !launcherOverlay.classList.contains("hidden") && !romLoader.isBusy()) {
        launcherOverlay.classList.add("hidden");
        emuCanvas.focus();
      } else if (e.code === "KeyM" && modalsClosed) { $("btn-movelist").click(); }
      else if (
        (e.code === "Pause" || e.code === "F9" || (e.code === "KeyP" && !codeToP1Action.has("KeyP"))) &&
        nostalgist &&
        modalsClosed
      ) {
        e.preventDefault();
        setPausedState(!isPaused, { source: "player" });
      }
      else if (e.code === "KeyV" && modalsClosed) {
        voiceInput.handleKeyDown(e);
      }
      // Require Latin 't'/'T' (NOT physical KeyT!) so Russian 'е' typed before focusing chat never silently
      // hijacks focus mid-word and swallows the leading prefix ("буд[е]шь" -> "шь", "п[е]рестань" -> "рестань").
      else if ((e.key === "t" || e.key === "T") && !e.ctrlKey && !e.altKey && !e.metaKey && modalsClosed && arenaChatInput) {
        e.preventDefault();
        e.stopImmediatePropagation();
        commentaryRail.classList.remove("hidden");
        $("btn-feed-toggle").classList.add("active");
        releaseAllStuckInputs();
        arenaChatInput.focus();
      }
    }
  }, true);

  window.addEventListener("keypress", (e) => {
    if (!e.isTrusted) return;
    if (isTextInputEl(e.target) || isTextInputEl(document.activeElement)) {
      e.stopImmediatePropagation();
    }
  }, true);

  window.addEventListener("keyup", (e) => {
    if (!e.isTrusted) return;
    if (isTextInputEl(e.target) || isTextInputEl(document.activeElement)) {
      e.stopImmediatePropagation();
      return;
    }
    if (e.isTrusted) {
      if (e.code === "KeyV") voiceInput.handleKeyUp(e);
      const modalsClosed =
        settingsModal.classList.contains("hidden") &&
        (!meterModal || meterModal.classList.contains("hidden"));
      if (p1ComboHeldCodes.has(e.code) || (nostalgist && modalsClosed && p1ComboRouter.has(e.code))) {
        e.preventDefault();
        e.stopImmediatePropagation();
        const entry = p1ComboRouter.get(e.code);
        if (entry) telemetry.onP1ActionUp(entry.action);
        releaseP1ComboKey(e.code);
        return;
      }
      const p1Act = codeToP1Action.get(e.code);
      if (p1Act) telemetry.onP1ActionUp(p1Act);
    }
  }, true);

  window.addEventListener("blur", releaseAllStuckInputs);
  document.addEventListener("visibilitychange", () => { if (document.hidden) releaseAllStuckInputs(); });
}

async function init() {
  settingsUi.applyShader(prefs.shader);
  settingsUi.applyLanguage();
  settingsUi.syncSettingsInputs();
  telemetry.setFighter(p1FighterId || prefs.p1Fighter, currentRomName);
  bindUiEvents();
  await romLoader.refreshRomLists();
  refreshServerInfo();
  bridge.connect();
  await romLoader.maybeResumeCleanRomSwap();

  if (window.matchMedia("(pointer: coarse)").matches || navigator.maxTouchPoints > 0) {
    touchOverlay.classList.remove("hidden");
  }
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }
}

init();
