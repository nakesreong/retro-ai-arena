// Retro AI Arena — Main Application Orchestrator (Sega Mega Drive + PlayStation 1)

import { Nostalgist } from "/vendor/nostalgist.js";
import { I18N, detectDefaultLang } from "./i18n.js";
import {
  ACTIONS_ORDER,
  CONSOLES,
  KEY_PRESETS,
  getActionToRetroPad,
  getButtonSubLabels,
  buildRetroarchInputConfig,
  getKeyEventForRetroPad,
  getActiveP1KeyMap,
  getActiveP1Labels,
  buildCodeToP1ActionMap,
  eventCodeToRetroarchKey,
  detectConsoleFromFile
} from "./consoles.js";
import {
  FIGHTERS,
  getRosterForRom,
  findFighterByQuery,
  isTekkenRom,
  formatMoveForPlayer
} from "./movelists.js";
import {
  saveRomToCache,
  listCachedRoms,
  getCachedRom,
  saveQuickState,
  loadQuickState
} from "./romstore.js";
import { ArenaVision, patchCanvasPreserveDrawingBuffer } from "./vision.js";
import { CombatTelemetry } from "./telemetry.js";
import { PartnerVoice } from "./voice.js";
import { PartnerBrain, TACTIC_LABELS, MOOD_LABELS, GAMBIT_CATALOG } from "./partner_brain.js";
import { TouchPadController } from "./touchpad.js";

const $ = (id) => document.getElementById(id);

// Track every WebAudio AudioContext created by Libretro/Emscripten cores so we can
// forcibly silence & close stale PS1/MD audio streams on manual drag-and-drop ROM swaps.
const trackedAudioContexts = [];
(function installAudioContextTracker() {
  const OrigAC = window.AudioContext || window.webkitAudioContext;
  if (!OrigAC || OrigAC.__arenaTracked) return;
  class TrackedAudioContext extends OrigAC {
    constructor(...args) {
      super(...args);
      trackedAudioContexts.push(this);
    }
  }
  TrackedAudioContext.__arenaTracked = true;
  if (window.AudioContext) window.AudioContext = TrackedAudioContext;
  if (window.webkitAudioContext) window.webkitAudioContext = TrackedAudioContext;
})();

async function closeAllTrackedAudioContexts() {
  while (trackedAudioContexts.length > 0) {
    const ctx = trackedAudioContexts.pop();
    try {
      if (ctx && ctx.state !== "closed") await ctx.close();
    } catch {
      // Ignore
    }
  }
}

let emuCanvas = $("emu-canvas");
const launcherOverlay = $("launcher-overlay");
const romLoadingPanel = $("rom-loading-panel");
const romLoadingLabel = $("rom-loading-label");
const romLoadingPct = $("rom-loading-pct");
const romLoadingFill = $("rom-loading-fill");
const statusPill = $("status-pill");
const dropArea = $("drop-area");
const romFileInput = $("rom-file-input");

const hudP1Name = $("hud-p1-name");
const hudP2Name = $("hud-p2-name");
const hudP1Hp = $("hud-p1-hp");
const hudP2Hp = $("hud-p2-hp");
const hudP1Val = $("hud-p1-val");
const hudP2Val = $("hud-p2-val");
const partnerQuipEl = $("partner-quip");
const consoleBadgeEl = $("console-badge");
const scoreBadgeEl = $("score-badge");
const tacticBadgeEl = $("tactic-badge");
const moodBadgeEl = $("mood-badge");
const gambitBadgeEl = $("gambit-badge");
const cortexBadgeEl = $("cortex-badge");
const bridgeDotEl = $("bridge-dot");

const leftMovesRail = $("left-moves-rail");
const tabMovesP1 = $("tab-moves-p1");
const tabMovesP2 = $("tab-moves-p2");
const selRailFighter = $("sel-rail-fighter");
const fighterTabsEl = $("fighter-tabs");
const movelistBodyEl = $("movelist-body");
const commentaryRail = $("commentary-rail");
const feedListEl = $("feed-list");
const arenaChatForm = $("arena-chat-form");
const arenaChatInput = $("arena-chat-input");
const btnQuickStand = $("btn-quick-stand");
const btnQuickGo = $("btn-quick-go");
const arenaSubtitleEl = $("arena-subtitle");
const subSpeakerEl = $("sub-speaker");
const subTextEl = $("sub-text");
const touchOverlay = $("touch-overlay");
const settingsModal = $("settings-modal");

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

// One-time v16 migration: default Russian partner label -> "Джемини"
if (!localStorage.getItem("arena_partner_migrated_v16")) {
  if (localStorage.getItem("arena_partner_name") === "Тигр") {
    localStorage.setItem("arena_partner_name", "Джемини");
  }
  localStorage.setItem("arena_partner_migrated_v16", "1");
}

// Persisted Preferences
const prefs = {
  lang: detectDefaultLang(),
  forcedConsole: "auto",
  playerName: localStorage.getItem("arena_player_name") || (detectDefaultLang() === "ru" ? "Искра" : "Player 1"),
  partnerName: localStorage.getItem("arena_partner_name") || (detectDefaultLang() === "ru" ? "Джемини" : "Partner AI"),
  persona: localStorage.getItem("arena_persona") || "rival",
  customPrompt: localStorage.getItem("arena_custom_prompt") || "",
  preset: localStorage.getItem("arena_key_preset_v2") || "wasd_arrows",
  customKeys: loadCustomKeys(),
  shader: localStorage.getItem("arena_shader") || "crt",
  p1Fighter: localStorage.getItem("arena_p1_fighter") || "Kung Lao",
  touchOpacity: Number(localStorage.getItem("arena_touch_opacity") || "0.78"),
  cortexProvider: localStorage.getItem("arena_cortex_provider_v2") || "agent",
  apiKey: localStorage.getItem("arena_api_key") || "",
  customEndpoint: localStorage.getItem("arena_custom_endpoint") || "",
  customModel: localStorage.getItem("arena_custom_model") || "",
  streamFrames: localStorage.getItem("arena_stream_frames") !== "false",
  autoJoinP2: localStorage.getItem("arena_auto_join_p2") !== "false",
  autoFollowPick: localStorage.getItem("arena_auto_follow_pick") !== "false",
  flowMode: localStorage.getItem("arena_flow_mode") || "sport"
};

let nostalgist = null;
let activeSystem = "md";
let currentRomName = null;
let currentRomFiles = null; // File | File[]
let serverBiosFiles = [];
let cachedServerRoms = [];
let romLoadingBusy = false;
let isPaused = false;
let visionLoopId = null;
let ws = null;
let lastStateSentAt = 0;
let lastTelemetrySentAt = 0;
let lastTelemetryPacket = null;
let lastFrameSentAt = 0;
let subtitleHideTimer = null;
let activeMovesSide = "p1"; // "p1" | "p2"
let p1FighterId = "kung_lao";
let p2FighterId = null;
let liveFightersSynced = false;
let remappingAction = null;
let keysDirtyForRunningRom = false;
let codeToP1Action = buildCodeToP1ActionMap(prefs.preset, prefs.customKeys);
const tabId = Math.random().toString(36).slice(2, 10);
let p1ActiveInSession = false;

const t = () => I18N[prefs.lang] || I18N.en;

patchCanvasPreserveDrawingBuffer(emuCanvas);
const vision = new ArenaVision(emuCanvas);
const telemetry = new CombatTelemetry();
const voice = new PartnerVoice();

function showPartnerLine(text, { speak = true, forceSpeak = false, pushFeed = true } = {}) {
  if (!text) return;
  partnerQuipEl.textContent = text;

  // Floating in-arena subtitle (visible right inside peripheral vision during a fight!)
  if (arenaSubtitleEl && subSpeakerEl && subTextEl) {
    subSpeakerEl.textContent = prefs.partnerName.toUpperCase();
    subTextEl.textContent = text;
    arenaSubtitleEl.classList.remove("hidden");
    arenaSubtitleEl.style.animation = "none";
    void arenaSubtitleEl.offsetWidth;
    arenaSubtitleEl.style.animation = "";
    if (subtitleHideTimer) clearTimeout(subtitleHideTimer);
    subtitleHideTimer = setTimeout(() => {
      arenaSubtitleEl.classList.add("hidden");
    }, 5800);
  }

  // Docked live commentary rail on wide monitors
  if (pushFeed && feedListEl) {
    const empty = feedListEl.querySelector(".feed-empty");
    if (empty) empty.remove();
    const now = new Date();
    const hhmmss = now.toTimeString().slice(0, 8);
    const tLabels = TACTIC_LABELS[prefs.lang] || TACTIC_LABELS.en;
    const tact = tLabels[partner.activeTactic] || "";

    const card = document.createElement("div");
    card.className = "feed-item";
    const head = document.createElement("div");
    head.className = "feed-item-head";
    const nameEl = document.createElement("span");
    nameEl.className = "feed-name";
    nameEl.textContent = prefs.partnerName;
    const metaEl = document.createElement("span");
    metaEl.className = "feed-meta";
    metaEl.textContent = tact ? `${tact} • ${hhmmss}` : hhmmss;
    head.append(nameEl, metaEl);

    const msgEl = document.createElement("p");
    msgEl.className = "feed-msg";
    msgEl.textContent = text;

    card.append(head, msgEl);
    feedListEl.appendChild(card);

    while (feedListEl.children.length > 40) {
      feedListEl.firstElementChild.remove();
    }
    feedListEl.scrollTop = feedListEl.scrollHeight;
  }

  if (speak) {
    voice.speak(text, { force: forceSpeak });
  }
}

function appendPlayerChatBubble(senderName, text) {
  if (!text || !feedListEl) return;
  const empty = feedListEl.querySelector(".feed-empty");
  if (empty) empty.remove();
  const hhmmss = new Date().toTimeString().slice(0, 8);

  const card = document.createElement("div");
  card.className = "feed-item from-player";
  const head = document.createElement("div");
  head.className = "feed-item-head";
  const nameEl = document.createElement("span");
  nameEl.className = "feed-name";
  nameEl.textContent = senderName || prefs.playerName;
  const metaEl = document.createElement("span");
  metaEl.className = "feed-meta";
  metaEl.textContent = `1P • ${hhmmss}`;
  head.append(nameEl, metaEl);

  const msgEl = document.createElement("p");
  msgEl.className = "feed-msg";
  msgEl.textContent = text;

  card.append(head, msgEl);
  feedListEl.appendChild(card);

  while (feedListEl.children.length > 50) {
    feedListEl.firstElementChild.remove();
  }
  feedListEl.scrollTop = feedListEl.scrollHeight;
}

async function sendPlayerChat(rawText) {
  const text = String(rawText || "").trim();
  if (!text) return;
  p1ActiveInSession = true;
  appendPlayerChatBubble(prefs.playerName, text);
  try {
    await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, sender: prefs.playerName, tabId })
    });
  } catch {
    // Offline fallback
  }
}

// Dispatch a real synthetic KeyboardEvent onto document so Emscripten's rwebinput
// receives full code/key/keyCode/preventDefault without Nostalgist num/keypad bugs!
function sendVirtualPad(type, rpBtn, player) {
  if (!nostalgist) return;
  if (type === "keydown" && isPaused) return;
  const evInit = getKeyEventForRetroPad(activeSystem, prefs.preset, player, rpBtn, prefs.customKeys, currentRomName);
  if (evInit) {
    const ev = new KeyboardEvent(type, {
      code: evInit.code,
      key: evInit.key,
      keyCode: evInit.keyCode,
      which: evInit.keyCode,
      bubbles: true,
      cancelable: true
    });
    document.dispatchEvent(ev);
    return;
  }
  if (type === "keydown") nostalgist.pressDown({ button: rpBtn, player });
  else nostalgist.pressUp({ button: rpBtn, player });
}

function updateMoodBadge(mood) {
  if (!moodBadgeEl) return;
  const labels = MOOD_LABELS[prefs.lang] || MOOD_LABELS.en;
  moodBadgeEl.textContent = labels[mood] || mood;
}

function updateGambitBadge(ev) {
  if (!gambitBadgeEl) return;
  if (!ev || ev.type === "expired" || ev.type === "resolved") {
    gambitBadgeEl.classList.add("hidden");
    gambitBadgeEl.classList.remove("triggered");
    return;
  }
  const id = ev.gambit?.id;
  const spec = GAMBIT_CATALOG[id];
  const label = spec ? (spec[prefs.lang] || spec.en) : id || "TRAP";
  gambitBadgeEl.textContent = ev.type === "triggered" ? `⚡ ${label}` : `🎯 ${label}`;
  gambitBadgeEl.classList.toggle("triggered", ev.type === "triggered");
  gambitBadgeEl.classList.remove("hidden");
}

function updateScoreBadge(dossier) {
  if (!scoreBadgeEl || !dossier?.seriesScore) return;
  const { p1 = 0, p2 = 0 } = dossier.seriesScore;
  scoreBadgeEl.textContent = `${p1} : ${p2}`;
}

const partner = new PartnerBrain({
  onPressP2: (rpBtn) => sendVirtualPad("keydown", rpBtn, 2),
  onReleaseP2: (rpBtn) => sendVirtualPad("keyup", rpBtn, 2),
  onQuip: (text) => {
    showPartnerLine(text, { speak: true, forceSpeak: false, pushFeed: true });
  },
  onTacticChange: (mode) => {
    const labels = TACTIC_LABELS[prefs.lang] || TACTIC_LABELS.en;
    tacticBadgeEl.textContent = labels[mode] || mode.toUpperCase();
  },
  onCortexMode: (label) => {
    cortexBadgeEl.textContent = label;
  },
  onMoodChange: (mood) => {
    updateMoodBadge(mood);
  },
  onGambitUpdate: (ev) => {
    updateGambitBadge(ev);
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ kind: "gambit_event", payload: ev }));
    }
  },
  onArenaEvent: (eventType, payload = {}) => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ kind: "arena_event", eventType, payload }));
    }
  },
  onFightersChange: ({ p1Id, p1Name, p2Id, p2Name, source }) => {
    if (p1Id) p1FighterId = p1Id;
    if (p1Name) {
      prefs.p1Fighter = p1Name;
      localStorage.setItem("arena_p1_fighter", p1Name);
    }
    if (p2Id !== undefined) p2FighterId = p2Id;
    liveFightersSynced = source === "agent";
    updateHudFighterLabels();
    renderMoveList();
  },
  getP1KeyLabels: () => getActiveP1Labels(prefs.preset, prefs.customKeys)
});

function updateHudFighterLabels() {
  const f1 = findFighterByQuery(p1FighterId || prefs.p1Fighter, currentRomName);
  const f2 = p2FighterId ? findFighterByQuery(p2FighterId, currentRomName) : null;
  const f1Tag = f1 ? (prefs.lang === "ru" ? f1.ru : f1.name).toUpperCase() : "";
  const f2Tag = f2 ? (prefs.lang === "ru" ? f2.ru : f2.name).toUpperCase() : "";
  hudP1Name.textContent = f1Tag
    ? `${prefs.playerName.toUpperCase()} (1P) • ${f1Tag}`
    : `${prefs.playerName.toUpperCase()} (1P)`;
  hudP2Name.textContent = f2Tag
    ? `${f2Tag} • ${prefs.partnerName.toUpperCase()} (2P)`
    : `${prefs.partnerName.toUpperCase()} (2P)`;
}

function syncPartnerConfig() {
  partner.configure({
    system: activeSystem,
    lang: prefs.lang,
    playerName: prefs.playerName,
    partnerName: prefs.partnerName,
    persona: prefs.persona,
    customPrompt: prefs.customPrompt,
    p1Fighter: prefs.p1Fighter,
    cortexProvider: prefs.cortexProvider,
    apiKey: prefs.apiKey,
    customEndpoint: prefs.customEndpoint,
    customModel: prefs.customModel,
    autoJoinP2: prefs.autoJoinP2,
    autoFollowPick: prefs.autoFollowPick,
    flowMode: prefs.flowMode
  });
  updateHudFighterLabels();
  updatePartnerToggleUi();
  if (arenaChatInput) {
    const ph = t().chatPlaceholder;
    arenaChatInput.placeholder = typeof ph === "function" ? ph(prefs.partnerName) : ph;
  }
}

// Console-aware Quick Special Macros for Mobile Touch Pad (Player 1)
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

function updateVoiceToggleUi() {
  const btn = $("btn-voice-toggle");
  const tr = t();
  btn.classList.toggle("active", voice.enabled);
  btn.textContent = voice.enabled ? tr.btnVoiceOn : tr.btnVoiceOff;
}

function applyLanguage() {
  const tr = t();
  voice.setLang(prefs.lang);
  document.documentElement.lang = prefs.lang;
  $("btn-lang").textContent = prefs.lang.toUpperCase();
  $("brand-title").textContent = tr.title;
  $("btn-load-rom").textContent = tr.btnLoadRom;
  $("btn-p2-start").textContent = tr.btnP2Start;
  $("btn-p2-pick").textContent = tr.btnP2Pick;
  $("btn-movelist").textContent = tr.btnMoves;
  $("feed-title").textContent = tr.feedTitle;
  const calloutBtn = $("btn-callout");
  if (calloutBtn && tr.btnCallout) calloutBtn.textContent = tr.btnCallout;
  const feedEmptyEl = $("feed-empty");
  if (feedEmptyEl) feedEmptyEl.textContent = tr.feedEmpty;
  if (arenaChatInput) {
    arenaChatInput.placeholder =
      typeof tr.chatPlaceholder === "function" ? tr.chatPlaceholder(prefs.partnerName) : tr.chatPlaceholder;
  }
  if (btnQuickStand) btnQuickStand.textContent = tr.chatQuickStand;
  if (btnQuickGo) btnQuickGo.textContent = tr.chatQuickGo;
  updateVoiceToggleUi();
  updateMoodBadge(partner.mood);

  const diffSel = $("sel-difficulty");
  diffSel.options[0].textContent = tr.diffKitten;
  diffSel.options[1].textContent = tr.diffBalanced;
  diffSel.options[2].textContent = tr.diffFierce;

  const tacSel = $("sel-tactic");
  tacSel.options[0].textContent = tr.tacticAdaptive;
  tacSel.options[1].textContent = tr.tacticPlayful;
  tacSel.options[2].textContent = tr.tacticAggro;
  tacSel.options[3].textContent = tr.tacticZoner;
  tacSel.options[4].textContent = tr.tacticAntiAir;
  tacSel.options[5].textContent = tr.tacticDefensive;

  const shSel = $("sel-shader");
  shSel.options[0].textContent = tr.shaderCrt;
  shSel.options[1].textContent = tr.shaderSharp;
  shSel.options[2].textContent = tr.shaderSoft;

  $("launcher-title").textContent = tr.launcherTitle;
  $("launcher-sub").textContent = tr.launcherSub;
  $("pill-sys-auto").textContent = tr.consoleAuto;
  $("pill-sys-md").textContent = tr.consoleMd;
  $("pill-sys-psx").textContent = tr.consolePsx;
  $("btn-pick-file").textContent = tr.btnPickFile;
  $("drop-hint").textContent = tr.dropHint;
  $("server-roms-heading").textContent = tr.serverRomsHeading;
  $("cached-roms-heading").textContent = tr.cachedRomsHeading;

  $("movelist-title").textContent = tr.movelistTitle;
  $("settings-title").textContent = tr.settingsTitle;
  $("lbl-quick-presets").textContent = tr.lblQuickPresets;
  $("btn-preset-default").textContent = tr.btnPresetDefault;
  $("btn-preset-tiger").textContent = tr.btnPresetTiger;
  $("lbl-player-name").textContent = tr.lblPlayerName;
  $("lbl-partner-name").textContent = tr.lblPartnerName;
  $("lbl-partner-persona").textContent = tr.lblPartnerPersona;
  $("sel-persona").options[0].textContent = tr.personaPlayful;
  $("sel-persona").options[1].textContent = tr.personaRival;
  $("sel-persona").options[2].textContent = tr.personaCoach;
  $("lbl-custom-prompt").textContent = tr.lblCustomPrompt;

  $("lbl-key-preset").textContent = tr.lblKeyPreset;
  $("sel-key-preset").options[0].textContent = prefs.lang === "ru" ? KEY_PRESETS.wasd_arrows.labelRu : KEY_PRESETS.wasd_arrows.labelEn;
  $("sel-key-preset").options[1].textContent = prefs.lang === "ru" ? KEY_PRESETS.wasd.labelRu : KEY_PRESETS.wasd.labelEn;
  $("sel-key-preset").options[2].textContent = prefs.lang === "ru" ? KEY_PRESETS.arrows.labelRu : KEY_PRESETS.arrows.labelEn;
  $("lbl-remap-hint").textContent = tr.lblRemapHint;
  $("btn-reset-keys").textContent = tr.btnResetKeys;
  $("btn-apply-keys").textContent = tr.btnApplyKeys;
  $("key-preset-note").textContent = tr.keyPresetNote;
  $("lbl-fighter-hint").textContent = tr.lblFighterHint;
  $("lbl-touch-opacity").textContent = tr.lblTouchOpacity;

  $("lbl-cortex-provider").textContent = tr.lblCortexProvider;
  $("sel-cortex-provider").options[0].textContent = tr.providerAgent;
  $("sel-cortex-provider").options[1].textContent = tr.providerLocal;
  $("sel-cortex-provider").options[2].textContent = tr.providerGemini;
  $("sel-cortex-provider").options[3].textContent = tr.providerOpenai;
  $("lbl-api-key").textContent = tr.lblApiKey;
  $("lbl-custom-endpoint").textContent = tr.lblCustomEndpoint;
  $("lbl-custom-model").textContent = tr.lblCustomModel;
  $("lbl-psx-bios").textContent = tr.lblPsxBios;
  $("lbl-phone-lan").textContent = tr.lblPhoneLan;
  $("phone-lan-note").textContent = tr.phoneLanNote;
  $("lbl-bridge").textContent = tr.lblBridge;
  $("bridge-note").textContent = tr.bridgeNote;
  $("chk-stream-label").textContent = tr.chkStreamFrames;
  $("lbl-flow-mode").textContent = tr.lblFlowMode;
  const flowSel = $("sel-flow-mode");
  if (flowSel && flowSel.options.length >= 4) {
    flowSel.options[0].textContent = tr.flowSport;
    flowSel.options[1].textContent = tr.flowPredator;
    flowSel.options[2].textContent = tr.flowMentor;
    flowSel.options[3].textContent = tr.flowFixed;
  }
  $("chk-auto-join-label").textContent = tr.chkAutoJoin;
  $("chk-auto-follow-label").textContent = tr.chkAutoFollow;

  if (!nostalgist) {
    statusPill.textContent = tr.waitingRom;
    partnerQuipEl.textContent = tr.defaultWelcome(prefs.playerName, prefs.partnerName);
  }
  syncPartnerConfig();
  renderKeyLegends();
  renderMoveList();
  renderRemapGrid();
  renderBiosStatus();
}

const ACTION_NAMES = {
  en: {
    UP: "Up", DOWN: "Down", LEFT: "Left", RIGHT: "Right",
    HP: "High Punch", LP: "Low Punch", HK: "High Kick", LK: "Low Kick",
    BLK: "Block", RUN: "Run", START: "Start", MODE: "Mode"
  },
  ru: {
    UP: "Вверх", DOWN: "Вниз", LEFT: "Влево", RIGHT: "Вправо",
    HP: "Рука верх", LP: "Рука низ", HK: "Нога верх", LK: "Нога низ",
    BLK: "Блок", RUN: "Бег", START: "Start", MODE: "Mode"
  }
};

function renderRemapGrid() {
  const grid = $("remap-grid");
  if (!grid) return;
  const labels = getActiveP1Labels(prefs.preset, prefs.customKeys);
  const names = ACTION_NAMES[prefs.lang] || ACTION_NAMES.en;
  const tr = t();

  grid.innerHTML = ACTIONS_ORDER.map((act) => {
    const listening = remappingAction === act;
    const keyText = listening ? tr.pressKeyPrompt : labels[act];
    return `<button type="button" class="remap-btn${listening ? " listening" : ""}" data-remap-act="${act}">
      <span class="remap-act">${names[act] || act}</span>
      <span class="remap-key">${keyText}</span>
    </button>`;
  }).join("");

  grid.querySelectorAll(".remap-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      remappingAction = remappingAction === btn.dataset.remapAct ? null : btn.dataset.remapAct;
      renderRemapGrid();
    });
  });

  $("remap-apply-bar").classList.toggle("hidden", !(keysDirtyForRunningRom && nostalgist));
}

async function applyControlsToRunningRom() {
  keysDirtyForRunningRom = false;
  $("remap-apply-bar").classList.add("hidden");
  codeToP1Action = buildCodeToP1ActionMap(prefs.preset, prefs.customKeys);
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

function applyShader(mode) {
  document.body.classList.remove("shader-crt", "shader-sharp", "shader-soft");
  document.body.classList.add(`shader-${mode}`);
  $("sel-shader").value = mode;
  prefs.shader = mode;
  localStorage.setItem("arena_shader", mode);
}

function renderKeyLegends() {
  const L = getActiveP1Labels(prefs.preset, prefs.customKeys);
  const sub = getButtonSubLabels(activeSystem, currentRomName);
  const tekken = activeSystem === "psx" && isTekkenRom(currentRomName);
  const isRu = prefs.lang === "ru";
  const tr = t();
  const atkPills = tekken
    ? [
        `<span class="kbd-pill">${isRu ? "Л.Рука" : "L.Punch"}(${sub.HP}): <strong>${L.HP}</strong></span>`,
        `<span class="kbd-pill">${isRu ? "П.Рука" : "R.Punch"}(${sub.LP}): <strong>${L.LP}</strong></span>`,
        `<span class="kbd-pill">${isRu ? "П.Нога" : "R.Kick"}(${sub.HK}): <strong>${L.HK}</strong></span>`,
        `<span class="kbd-pill">${isRu ? "Л.Нога" : "L.Kick"}(${sub.LK}): <strong>${L.LK}</strong></span>`,
        `<span class="kbd-pill">${isRu ? "Блок" : "Block"}: <strong>${L.LEFT}/${L.RIGHT}</strong></span>`
      ]
    : [
        `<span class="kbd-pill">HP(${sub.HP}): <strong>${L.HP}</strong></span>`,
        `<span class="kbd-pill">LP(${sub.LP}): <strong>${L.LP}</strong></span>`,
        `<span class="kbd-pill">HK(${sub.HK}): <strong>${L.HK}</strong></span>`,
        `<span class="kbd-pill">LK(${sub.LK}): <strong>${L.LK}</strong></span>`,
        `<span class="kbd-pill">BLK(${sub.BLK}): <strong>${L.BLK}</strong></span>`,
        `<span class="kbd-pill">RUN(${sub.RUN}): <strong>${L.RUN}</strong></span>`
      ];
  const html = [
    `<span class="kbd-pill">${tr.moveLabel}: <strong>${L.UP}${L.LEFT}${L.DOWN}${L.RIGHT}</strong></span>`,
    ...atkPills,
    `<span class="kbd-pill">Start: <strong>${L.START}</strong></span>`
  ].join("");
  $("quick-legend").innerHTML = html;
  $("kbd-strip").innerHTML = html + `<span class="kbd-pill">${tr.saveLabel}: <strong>F5 / F8</strong></span>`;
}

function renderMoveList() {
  const labels = getActiveP1Labels(prefs.preset, prefs.customKeys);
  const isRu = prefs.lang === "ru";
  const tr = t();
  const roster = getRosterForRom(currentRomName);
  const gameMode = isTekkenRom(currentRomName) ? "tekken" : "mk";

  const f1Obj = findFighterByQuery(p1FighterId, currentRomName) || roster[0];
  const f2Obj = p2FighterId ? findFighterByQuery(p2FighterId, currentRomName) : null;
  if (f1Obj) p1FighterId = f1Obj.id;

  // Update 1P / 2P rail tabs
  if (tabMovesP1 && tabMovesP2) {
    const f1Short = f1Obj ? (isRu ? f1Obj.ru : f1Obj.name) : "";
    const f2Short = f2Obj ? (isRu ? f2Obj.ru : f2Obj.name) : "—";
    tabMovesP1.textContent = `1P: ${f1Short}`;
    tabMovesP2.textContent = `2P: ${f2Short}`;
    tabMovesP1.classList.toggle("active", activeMovesSide === "p1");
    tabMovesP2.classList.toggle("active", activeMovesSide === "p2");
    tabMovesP2.classList.add("side-p2");
  }

  const currentId = activeMovesSide === "p1" ? p1FighterId : p2FighterId;
  const fighter = roster.find((f) => f.id === currentId) || (activeMovesSide === "p1" ? roster[0] : null);

  // Full roster dropdown (all 28 MK Trilogy or 10 Tekken 3 fighters)
  if (selRailFighter) {
    selRailFighter.innerHTML =
      (activeMovesSide === "p2" && !fighter ? `<option value="">— ${prefs.partnerName} (2P) —</option>` : "") +
      roster
        .map((f) => {
          const selected = fighter && f.id === fighter.id ? " selected" : "";
          const label = isRu ? `${f.ru} (${f.name})` : f.name;
          return `<option value="${f.id}"${selected}>${label}</option>`;
        })
        .join("");
  }

  // Compact pinned quick-access chips (keep rail super clean!)
  const quickList = roster.filter((f) => f.pinned);
  if (fighter && !quickList.some((x) => x.id === fighter.id)) {
    quickList.unshift(fighter);
  }
  const topChips = quickList.slice(0, 6);
  fighterTabsEl.innerHTML = topChips
    .map((f) => {
      const cls = ["fighter-tab", f.pinned ? "pinned" : "", fighter && f.id === fighter.id ? "active" : ""]
        .filter(Boolean)
        .join(" ");
      return `<button type="button" class="${cls}" data-fid="${f.id}">${f.pinned ? "★ " : ""}${isRu ? f.ru : f.name}</button>`;
    })
    .join("");

  fighterTabsEl.querySelectorAll(".fighter-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      const fid = btn.dataset.fid;
      if (activeMovesSide === "p1") {
        p1FighterId = fid;
        partner.setFighters({ p1: fid, source: "manual" });
      } else {
        p2FighterId = fid;
        partner.setFighters({ p2: fid, source: "manual" });
      }
      btn.blur();
      if (nostalgist) emuCanvas.focus();
    });
  });

  if (!fighter) {
    movelistBodyEl.innerHTML = `<div class="feed-empty">${tr.movesWaitingP2}</div>`;
    return;
  }

  const isP1 = activeMovesSide === "p1";
  const tip = isRu ? fighter.tipRu : fighter.tipEn;
  const renderRows = (items) =>
    `<div class="moves-grid">${(items || [])
      .map(
        (m) => `
      <div class="move-row">
        <span class="move-name">${isRu ? m.nameRu : m.nameEn}</span>
        <span class="move-input">${formatMoveForPlayer(m.input, labels, { isP1, gameMode })}</span>
      </div>`
      )
      .join("")}</div>`;

  const liveBadge = liveFightersSynced
    ? `<span class="fighter-live-pill${isP1 ? "" : " p2"}">${tr.movesLiveSync} ${isP1 ? "1P" : "2P"}</span>`
    : `<span class="fighter-live-pill${isP1 ? "" : " p2"}">${isP1 ? "1P" : "2P"}</span>`;

  movelistBodyEl.innerHTML = `
    <div class="fighter-head-row">
      <h3>${isRu ? `${fighter.ru} (${fighter.name})` : fighter.name}</h3>
      ${liveBadge}
    </div>
    ${tip ? `<div class="fighter-tip">${tip}</div>` : ""}
    ${fighter.specials?.length ? `<div class="move-group-title">${tr.specials}</div>${renderRows(fighter.specials)}` : ""}
    ${fighter.combos?.length ? `<div class="move-group-title">${tr.combos}</div>${renderRows(fighter.combos)}` : ""}
    ${fighter.finishers?.length ? `<div class="move-group-title">${tr.finishers}</div>${renderRows(fighter.finishers)}` : ""}
  `;
}

function renderBiosStatus() {
  const tr = t();
  const box = $("bios-status-box");
  if (!box) return;
  if (serverBiosFiles.length > 0) {
    box.textContent = `${tr.biosReal} ${serverBiosFiles.map((b) => b.name).join(", ")}`;
    box.style.color = "#6ee7b7";
  } else {
    box.textContent = tr.biosHle;
    box.style.color = "";
  }
}

function setRunningUi(running, romLabel = "", sysId = activeSystem) {
  ["btn-save-state", "btn-load-state", "btn-pause", "btn-reset", "btn-p2-start", "btn-p2-pick"].forEach((id) => {
    $(id).disabled = !running;
  });
  launcherOverlay.classList.toggle("hidden", running);
  const sys = CONSOLES[sysId] || CONSOLES.md;
  consoleBadgeEl.textContent = running ? sys.shortName.toUpperCase() : "SEGA MD / PS1";
  statusPill.textContent = running ? `${sys.shortName} • ${romLabel}` : t().waitingRom;
}

function setRomLoadingProgress(visible, label = "", pct = 0) {
  if (!romLoadingPanel) return;
  romLoadingPanel.classList.toggle("hidden", !visible);
  if (visible) {
    const clamped = Math.max(0, Math.min(100, Math.round(pct)));
    if (romLoadingLabel) romLoadingLabel.textContent = label;
    if (romLoadingPct) romLoadingPct.textContent = `${clamped}%`;
    if (romLoadingFill) romLoadingFill.style.width = `${clamped}%`;
  }
  document.querySelectorAll(".rom-chip").forEach((b) => {
    b.disabled = visible;
  });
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
  patchCanvasPreserveDrawingBuffer(emuCanvas);
  vision.emuCanvas = emuCanvas;
}

function snapshotFeedItems() {
  if (!feedListEl) return [];
  return Array.from(feedListEl.querySelectorAll(".feed-item"))
    .slice(-40)
    .map((el) => ({
      fromPlayer: el.classList.contains("from-player"),
      name: el.querySelector(".feed-name")?.textContent || "",
      meta: el.querySelector(".feed-meta")?.textContent || "",
      text: el.querySelector(".feed-msg")?.textContent || ""
    }))
    .filter((x) => x.text);
}

function restoreFeedItems(items) {
  if (!Array.isArray(items) || !items.length || !feedListEl) return;
  const empty = feedListEl.querySelector(".feed-empty");
  if (empty) empty.remove();
  for (const item of items) {
    const card = document.createElement("div");
    card.className = item.fromPlayer ? "feed-item from-player" : "feed-item";
    const head = document.createElement("div");
    head.className = "feed-item-head";
    const nameEl = document.createElement("span");
    nameEl.className = "feed-name";
    nameEl.textContent = item.name;
    const metaEl = document.createElement("span");
    metaEl.className = "feed-meta";
    metaEl.textContent = item.meta;
    head.append(nameEl, metaEl);
    const msgEl = document.createElement("p");
    msgEl.className = "feed-msg";
    msgEl.textContent = item.text;
    card.append(head, msgEl);
    feedListEl.appendChild(card);
  }
  feedListEl.scrollTop = feedListEl.scrollHeight;
}

const HOTSWAP_KEY = "arena_hotswap_v16";

// Cleanly tear down the running Emscripten WASM + AudioContext + 700MB MEMFS by reloading the tab
// while preserving chat history, fighter tabs & server-side live agent session seamlessly!
function triggerCleanRomReload({ romName, source, system }) {
  try {
    sessionStorage.setItem(
      HOTSWAP_KEY,
      JSON.stringify({
        romName,
        source,
        system,
        feed: snapshotFeedItems(),
        p1FighterId,
        p2FighterId,
        difficulty: $("sel-difficulty")?.value || "kitten",
        tactic: $("sel-tactic")?.value || "adaptive",
        partnerEnabled: partner.enabled,
        savedAt: Date.now()
      })
    );
  } catch {
    // Ignore quota errors
  }
  partner.releaseAll();
  if (ws) {
    ws.onclose = null;
    try {
      ws.close();
    } catch {
      // Ignore
    }
  }
  closeAllTrackedAudioContexts().finally(() => {
    window.location.reload();
  });
}

// Launch Sega Mega Drive OR PlayStation 1 ROM via offline Nostalgist + Libretro WASM
async function launchRom(romName, fileOrFiles, systemOverride = null) {
  const filesArr = Array.isArray(fileOrFiles) ? fileOrFiles : [fileOrFiles];
  const primarySize = filesArr.reduce((acc, f) => acc + (f.size || 0), 0);
  const sysId = systemOverride || detectConsoleFromFile(romName, primarySize, prefs.forcedConsole);
  const sys = CONSOLES[sysId] || CONSOLES.md;

  try {
    statusPill.textContent = `${sys.shortName}: ${romName}...`;
    setRomLoadingProgress(true, `${prefs.lang === "ru" ? "Запуск" : "Booting"} ${romName}...`, 96);
    partner.releaseAll();
    touchPad.releaseAll();
    if (visionLoopId) {
      clearInterval(visionLoopId);
      visionLoopId = null;
    }

    if (nostalgist) {
      try {
        await nostalgist.exit({ removeCanvas: false });
      } catch {
        // Ignore previous cleanup errors
      }
      nostalgist = null;
      await closeAllTrackedAudioContexts();
      replaceEmuCanvas();
    }

    activeSystem = sysId;
    currentRomName = romName;
    touchPad.setSystem(sysId);
    syncPartnerConfig();
    renderKeyLegends();

    patchCanvasPreserveDrawingBuffer(emuCanvas);
    vision.reset();

    // Pass explicit { fileName, fileContent } so Nostalgist preserves exact .cue / Track XX.bin names in Emscripten FS!
    const romEntries = filesArr.map((f) => ({
      fileName: f.name || romName,
      fileContent: f
    }));
    const romInput = romEntries.length === 1 ? romEntries[0] : romEntries;

    // Optional PS1 BIOS files from ./bios/ (if user placed any; HLE BIOS works automatically without them)
    let biosParam;
    if (sysId === "psx" && serverBiosFiles.length > 0) {
      biosParam = serverBiosFiles.map((b) => b.url);
    }

    codeToP1Action = buildCodeToP1ActionMap(prefs.preset, prefs.customKeys);
    telemetry.resetRound();
    telemetry.clearHeld();
    const inputConfig = buildRetroarchInputConfig(sysId, prefs.preset, prefs.customKeys, romName);

    nostalgist = await Nostalgist.launch({
      element: emuCanvas,
      core: {
        name: sys.coreName,
        js: sys.coreJs,
        wasm: sys.coreWasm
      },
      rom: romInput,
      ...(biosParam ? { bios: biosParam } : {}),
      respondToGlobalEvents: true,
      retroarchConfig: {
        audio_volume: "0.0",
        video_smooth: false,
        ...inputConfig
      },
      retroarchCoreConfig: sys.retroarchCoreConfig,
      style: {
        width: "100%",
        height: "100%",
        backgroundColor: "#000"
      }
    });

    currentRomName = romName;
    currentRomFiles = filesArr;
    isPaused = false;
    p1ActiveInSession = false;
    $("btn-pause").textContent = "⏸";
    setRomLoadingProgress(false);
    setRunningUi(true, romName, sysId);
    partner.onRomLoaded(sysId, romName);
    renderKeyLegends();
    renderMoveList();

    const tLabels = TACTIC_LABELS[prefs.lang] || TACTIC_LABELS.en;
    tacticBadgeEl.textContent = tLabels[partner.activeTactic] || "READY";
    showPartnerLine(t().loadedWelcome(sys.name, prefs.partnerName), { speak: true, forceSpeak: true, pushFeed: true });

    // Cache single-file carts (<= 64MB) offline in IndexedDB
    if (filesArr.length === 1) {
      saveRomToCache(romName, filesArr[0], sysId).then(refreshRomLists).catch(() => {});
    }

    visionLoopId = setInterval(onVisionTick, 50);
    emuCanvas.focus();
  } catch (err) {
    console.error("Failed to launch ROM:", err);
    setRomLoadingProgress(false);
    statusPill.textContent = `Error: ${err.message}`;
    partnerQuipEl.textContent =
      prefs.lang === "ru"
        ? `Не удалось запустить (${err.message}). Проверь выбранную консоль (Sega MD / PS1) и формат образа.`
        : `Launch failed (${err.message}). Check selected console (Sega MD / PS1) and ROM format.`;
    setRunningUi(false);
  }
}

function onVisionTick() {
  if (!nostalgist || isPaused) return;
  const v = vision.sample();

  hudP1Hp.style.width = `${v.p1Hp}%`;
  hudP2Hp.style.width = `${v.p2Hp}%`;
  hudP1Val.textContent = v.inMatch ? `${v.p1Hp}%` : "--";
  hudP2Val.textContent = v.inMatch ? `${v.p2Hp}%` : "--";

  partner.tick(v, lastTelemetryPacket, p1ActiveInSession);
  const telPacket = telemetry.update(v, partner);
  lastTelemetryPacket = telPacket;

  const now = performance.now();
  if (v.roundEnded && v.roundWinner && p1ActiveInSession) {
    partner.onRoundResult(v.roundWinner);
  }
  // Background tabs never fight over server live state or stream stale frames
  if (ws && ws.readyState === WebSocket.OPEN && !document.hidden) {
    if (v.roundEnded && v.roundWinner && p1ActiveInSession) {
      ws.send(
        JSON.stringify({
          kind: "round_end",
          payload: {
            tabId,
            p1ActiveInSession,
            winner: v.roundWinner,
            p1Hp: v.p1Hp,
            p2Hp: v.p2Hp,
            p1Stats: telPacket.p1Stats
          }
        })
      );
    }

    if (now - lastTelemetrySentAt >= 250) {
      lastTelemetrySentAt = now;
      ws.send(JSON.stringify({ kind: "telemetry", payload: { ...telPacket, tabId, documentHidden: document.hidden, p1ActiveInSession } }));
    }

    if (now - lastStateSentAt >= 450) {
      lastStateSentAt = now;
      ws.send(
        JSON.stringify({
          kind: "state",
          payload: {
            tabId,
            documentHidden: document.hidden,
            p1ActiveInSession,
            holdStillActive: partner.isHoldingStill(),
            system: activeSystem,
            romName: currentRomName,
            running: true,
            paused: isPaused,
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
            p2Fighter: partner.p2FighterId,
            lastTaunt: partnerQuipEl.textContent,
            recentEvents: partner.recentEvents
          }
        })
      );
    }

    // Light periodic frame capture (~2.2s); live AI agents read fast telemetry.json and peek frames occasionally!
    const frameInterval = v.inMatch ? 2200 : 1800;
    if (prefs.streamFrames && now - lastFrameSentAt >= frameInterval) {
      lastFrameSentAt = now;
      const dataUrl = vision.captureFrameDataUrl(384);
      if (dataUrl) ws.send(JSON.stringify({ kind: "frame", tabId, dataUrl }));
    }
  }
}

async function handlePickedFileList(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  // Sort so .cue comes first when user selects .cue + .bin together for PS1!
  files.sort((a, b) => {
    const aCue = a.name.toLowerCase().endsWith(".cue") ? -1 : 0;
    const bCue = b.name.toLowerCase().endsWith(".cue") ? -1 : 0;
    return aCue - bCue;
  });
  await launchRom(files[0].name, files);
}

async function loadServerRom(rom, { allowCleanReload = true } = {}) {
  if (!rom || romLoadingBusy) return;
  if (nostalgist && allowCleanReload) {
    triggerCleanRomReload({ romName: rom.name, source: "server", system: rom.system });
    return;
  }
  romLoadingBusy = true;
  launcherOverlay.classList.remove("hidden");
  const totalMb = (rom.size || 0) / 1048576;
  const list = rom.files || [{ name: rom.name, url: rom.url }];
  const loadingWord = prefs.lang === "ru" ? "Загружаю" : "Loading";
  statusPill.textContent = `${loadingWord} ${rom.name}...`;
  setRomLoadingProgress(
    true,
    list.length > 1
      ? `${loadingWord} ${rom.name} (0/${list.length} • ${totalMb.toFixed(0)} MB)...`
      : `${loadingWord} ${rom.name} (${totalMb.toFixed(1)} MB)...`,
    4
  );

  try {
    const fetchedFiles = new Array(list.length);
    let doneCount = 0;
    let loadedBytes = 0;
    const concurrency = Math.min(4, list.length);
    let cursor = 0;
    const worker = async () => {
      while (cursor < list.length) {
        const i = cursor++;
        const f = list[i];
        const res = await fetch(f.url);
        if (!res.ok) throw new Error(`HTTP ${res.status} loading ${f.name}`);
        const blob = await res.blob();
        fetchedFiles[i] = new File([blob], f.name, { type: "application/octet-stream" });
        doneCount++;
        loadedBytes += blob.size || 0;
        const pct = rom.size > 0 ? Math.min(94, (loadedBytes / rom.size) * 94) : (doneCount / list.length) * 94;
        const loadedMb = (loadedBytes / 1048576).toFixed(0);
        const label =
          list.length > 1
            ? `${loadingWord} ${rom.name} (${doneCount}/${list.length} • ${loadedMb}/${totalMb.toFixed(0)} MB)`
            : `${loadingWord} ${rom.name} (${loadedMb} MB)`;
        statusPill.textContent = label;
        setRomLoadingProgress(true, label, pct);
      }
    };
    await Promise.all(Array.from({ length: concurrency }, worker));
    const forced = prefs.forcedConsole === "auto" ? rom.system : prefs.forcedConsole;
    await launchRom(rom.name, fetchedFiles, forced);
  } catch (err) {
    console.error("Failed to fetch server ROM:", err);
    setRomLoadingProgress(false);
    statusPill.textContent = `Error: ${err.message}`;
  } finally {
    romLoadingBusy = false;
  }
}

async function loadCachedRomByName(name, { allowCleanReload = true } = {}) {
  if (!name || romLoadingBusy) return;
  const item = await getCachedRom(name);
  if (!item?.blob) return;
  if (nostalgist && allowCleanReload) {
    triggerCleanRomReload({ romName: item.name, source: "cache", system: item.system || "md" });
    return;
  }
  romLoadingBusy = true;
  try {
    const f = new File([item.blob], item.name, { type: "application/octet-stream" });
    const forced = prefs.forcedConsole === "auto" ? item.system || "md" : prefs.forcedConsole;
    await launchRom(item.name, [f], forced);
  } finally {
    romLoadingBusy = false;
  }
}

async function handleRemoteLoadRom(query) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return;
  if (!cachedServerRoms.length) {
    await refreshRomLists();
  }
  const found =
    cachedServerRoms.find((r) => r.name.toLowerCase() === q) ||
    cachedServerRoms.find((r) => r.name.toLowerCase().includes(q));
  if (found) {
    await loadServerRom(found);
  }
}

async function refreshRomLists() {
  const serverBlock = $("server-roms-block");
  const serverList = $("server-roms-list");
  const cachedBlock = $("cached-roms-block");
  const cachedList = $("cached-roms-list");

  try {
    const resp = await fetch("/api/roms");
    if (resp.ok) {
      const { roms, bios } = await resp.json();
      cachedServerRoms = roms || [];
      serverBiosFiles = bios || [];
      renderBiosStatus();
      if (roms && roms.length > 0) {
        serverBlock.classList.remove("hidden");
        serverList.innerHTML = roms
          .map((r, idx) => {
            const icon = r.system === "psx" ? "💿" : "📀";
            const cls = r.system === "psx" ? "rom-chip psx" : "rom-chip";
            const tag = r.system === "psx" ? "PS1" : "MD";
            return `<button class="${cls}" data-idx="${idx}">${icon} [${tag}] ${r.name} (${(r.size / 1048576).toFixed(1)} MB)</button>`;
          })
          .join("");
        serverList.querySelectorAll(".rom-chip").forEach((btn) => {
          btn.addEventListener("click", () => {
            const rom = roms[Number(btn.dataset.idx)];
            if (rom) loadServerRom(rom);
          });
        });
      } else {
        serverBlock.classList.add("hidden");
      }
    }
  } catch {
    serverBlock.classList.add("hidden");
  }

  try {
    const cached = await listCachedRoms();
    if (cached.length > 0) {
      cachedBlock.classList.remove("hidden");
      cachedList.innerHTML = cached
        .map((r) => {
          const tag = r.system === "psx" ? "PS1" : "MD";
          const cls = r.system === "psx" ? "rom-chip psx" : "rom-chip";
          return `<button class="${cls}" data-cache-name="${r.name}">⚡ [${tag}] ${r.name} (${(r.size / 1048576).toFixed(1)} MB)</button>`;
        })
        .join("");
      cachedList.querySelectorAll(".rom-chip").forEach((btn) => {
        btn.addEventListener("click", () => loadCachedRomByName(btn.dataset.cacheName));
      });
    } else {
      cachedBlock.classList.add("hidden");
    }
  } catch {
    cachedBlock.classList.add("hidden");
  }
}

async function refreshServerInfo() {
  try {
    const resp = await fetch("/api/info");
    if (!resp.ok) return;
    const info = await resp.json();
    serverBiosFiles = info.biosFiles || [];
    renderBiosStatus();

    const urls = (info.lanIps || []).map((x) => `http://${x.ip}:${info.port}`);
    const lanText = urls.length ? urls.join("  |  ") : `http://localhost:${info.port}`;
    $("lan-banner").textContent = `${t().lanPrefix} ${lanText}`;
    $("settings-lan-urls").innerHTML = urls.length
      ? urls.map((u) => `<div>${u}</div>`).join("")
      : `<div>http://localhost:${info.port}</div>`;

    if (prefs.cortexProvider === "agent") {
      cortexBadgeEl.textContent = "LIVE AGENT";
    } else if (prefs.cortexProvider === "gemini" && (prefs.apiKey || info.geminiConfigured)) {
      cortexBadgeEl.textContent = "GEMINI API READY";
    } else if (prefs.cortexProvider === "openai_compat" && (prefs.customEndpoint || info.openaiCompatConfigured)) {
      cortexBadgeEl.textContent = "LLM API READY";
    } else {
      cortexBadgeEl.textContent = "LOCAL CORTEX";
    }
  } catch {
    $("lan-banner").textContent = t().offlinePwa;
  }
}

function connectBridge() {
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  try {
    ws = new WebSocket(`${proto}//${location.host}/ws`);
    ws.onopen = () => bridgeDotEl.classList.add("online");
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.kind === "command") {
          partner.handleRemoteCommand(msg);
          if (msg.type === "tactic") {
            if (msg.difficulty) $("sel-difficulty").value = msg.difficulty;
            if (msg.mode) $("sel-tactic").value = msg.mode;
          } else if (msg.type === "ai_toggle") {
            updatePartnerToggleUi();
          } else if (msg.type === "claim_p2") {
            prefs.autoJoinP2 = partner.autoJoinP2;
            prefs.autoFollowPick = partner.autoFollowPick;
            if (msg.flow) prefs.flowMode = partner.flowMode;
            syncSettingsInputs();
            updatePartnerToggleUi();
          } else if (msg.type === "set_flow" && msg.mode) {
            prefs.flowMode = partner.flowMode;
            $("sel-flow-mode").value = prefs.flowMode;
          } else if (msg.type === "load_rom" && msg.query) {
            handleRemoteLoadRom(msg.query);
          }
        } else if (msg.kind === "dossier" && msg.payload) {
          updateScoreBadge(msg.payload);
        } else if (msg.kind === "player_chat" && msg.text && msg.sourceTabId !== tabId) {
          appendPlayerChatBubble(msg.sender || prefs.playerName, msg.text);
        }
      } catch {
        // Ignore
      }
    };
    ws.onclose = () => {
      bridgeDotEl.classList.remove("online");
      setTimeout(connectBridge, 3000);
    };
    ws.onerror = () => bridgeDotEl.classList.remove("online");
  } catch {
    // Offline PWA
  }
}

function syncCloudFieldsUi() {
  const show = prefs.cortexProvider === "gemini" || prefs.cortexProvider === "openai_compat";
  $("cloud-cortex-fields").classList.toggle("hidden", !show);
  $("compat-endpoint-wrap").classList.toggle("hidden", prefs.cortexProvider !== "openai_compat");
}

function syncSettingsInputs() {
  $("inp-player-name").value = prefs.playerName;
  $("inp-partner-name").value = prefs.partnerName;
  $("sel-persona").value = prefs.persona;
  $("inp-custom-prompt").value = prefs.customPrompt;
  $("sel-key-preset").value = prefs.preset;
  $("sel-p1-fighter").value = prefs.p1Fighter;
  $("inp-touch-opacity").value = String(prefs.touchOpacity);
  $("sel-cortex-provider").value = prefs.cortexProvider;
  $("inp-api-key").value = prefs.apiKey;
  $("inp-custom-endpoint").value = prefs.customEndpoint;
  $("inp-custom-model").value = prefs.customModel;
  $("chk-stream-frames").checked = prefs.streamFrames;
  $("sel-flow-mode").value = prefs.flowMode;
  $("chk-auto-join-p2").checked = prefs.autoJoinP2;
  $("chk-auto-follow-pick").checked = prefs.autoFollowPick;
  syncCloudFieldsUi();
}

function bindUiEvents() {
  $("btn-load-rom").addEventListener("click", () => {
    launcherOverlay.classList.toggle("hidden");
    refreshRomLists();
  });

  $("console-pills").querySelectorAll(".c-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      prefs.forcedConsole = pill.dataset.sys;
      $("console-pills").querySelectorAll(".c-pill").forEach((p) => p.classList.toggle("active", p === pill));
      if (prefs.forcedConsole === "md" || prefs.forcedConsole === "psx") {
        activeSystem = prefs.forcedConsole;
        touchPad.setSystem(activeSystem);
        renderKeyLegends();
      } else if (!nostalgist) {
        activeSystem = "md";
        touchPad.setSystem("md");
        renderKeyLegends();
      }
    });
  });

  $("btn-pick-file").addEventListener("click", () => romFileInput.click());
  romFileInput.addEventListener("change", async (e) => {
    await handlePickedFileList(e.target.files);
    romFileInput.value = "";
  });

  ["dragenter", "dragover"].forEach((ev) => {
    dropArea.addEventListener(ev, (e) => {
      e.preventDefault();
      dropArea.classList.add("dragover");
    });
  });
  ["dragleave", "drop"].forEach((ev) => {
    dropArea.addEventListener(ev, (e) => {
      e.preventDefault();
      dropArea.classList.remove("dragover");
    });
  });
  dropArea.addEventListener("drop", async (e) => {
    await handlePickedFileList(e.dataTransfer?.files);
  });

  $("btn-partner-toggle").addEventListener("click", () => {
    partner.setEnabled(!partner.enabled);
    updatePartnerToggleUi();
    partnerQuipEl.textContent = partner.enabled
      ? t().partnerEnabledMsg(prefs.partnerName)
      : t().partnerDisabledMsg(prefs.partnerName);
  });

  $("btn-p2-start").addEventListener("click", () => {
    emuCanvas.focus();
    partner.pressStartP2();
  });
  $("btn-p2-pick").addEventListener("click", () => {
    emuCanvas.focus();
    partner.randomPickFighterP2();
  });

  $("sel-difficulty").addEventListener("change", (e) => {
    partner.setDifficulty(e.target.value);
    e.target.blur();
    emuCanvas.focus();
  });

  $("sel-tactic").addEventListener("change", (e) => {
    partner.setTactic(e.target.value);
    const labels = TACTIC_LABELS[prefs.lang] || TACTIC_LABELS.en;
    tacticBadgeEl.textContent = labels[e.target.value] || e.target.value.toUpperCase();
    e.target.blur();
    emuCanvas.focus();
  });

  $("sel-shader").addEventListener("change", (e) => {
    applyShader(e.target.value);
    e.target.blur();
    emuCanvas.focus();
  });

  // Keep toolbar buttons from stealing Enter/Space focus while a game is running
  document.querySelector(".topbar")?.addEventListener("click", (e) => {
    const btn = e.target?.closest?.("button");
    if (btn && nostalgist && settingsModal.classList.contains("hidden")) {
      btn.blur();
      setTimeout(() => emuCanvas.focus(), 0);
    }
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
    if (!saved?.state) {
      partnerQuipEl.textContent = t().loadMissing;
      return;
    }
    await nostalgist.loadState(saved.state);
    partnerQuipEl.textContent = t().loadDone;
  });

  $("btn-pause").addEventListener("click", () => {
    if (!nostalgist) return;
    if (isPaused) {
      nostalgist.resume();
      isPaused = false;
      $("btn-pause").textContent = "⏸";
    } else {
      nostalgist.pause();
      partner.releaseAll();
      isPaused = true;
      $("btn-pause").textContent = "▶";
    }
  });

  $("btn-reset").addEventListener("click", () => {
    if (!nostalgist) return;
    partner.releaseAll();
    vision.reset();
    nostalgist.restart();
    isPaused = false;
    $("btn-pause").textContent = "⏸";
  });

  $("btn-touch-toggle").addEventListener("click", () => touchOverlay.classList.toggle("hidden"));
  $("btn-voice-toggle").addEventListener("click", () => {
    voice.setEnabled(!voice.enabled);
    updateVoiceToggleUi();
  updateMoodBadge(partner.mood);
    emuCanvas.focus();
    if (voice.enabled) {
      const sample =
        prefs.lang === "ru"
          ? `Голос подключён! Слышишь меня, ${prefs.playerName}? Погнали!`
          : `Voice online! Loud and clear, ${prefs.playerName}!`;
      showPartnerLine(sample, { speak: true, forceSpeak: true, pushFeed: true });
    }
  });
  $("btn-feed-toggle").addEventListener("click", () => {
    commentaryRail.classList.toggle("hidden");
    $("btn-feed-toggle").classList.toggle("active", !commentaryRail.classList.contains("hidden"));
    emuCanvas.focus();
  });
  $("btn-callout")?.addEventListener("click", async () => {
    emuCanvas.focus();
    try {
      await fetch("/api/callout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: `${prefs.playerName} pinged ${prefs.partnerName} from the arena!` })
      });
      const note =
        prefs.lang === "ru"
          ? `Вызов отправлен ${prefs.partnerName} — сейчас подхвачу 2P.`
          : `Wake signal sent to ${prefs.partnerName} — joining Player 2.`;
      partnerQuipEl.textContent = note;
      appendPlayerChatBubble(prefs.playerName, prefs.lang === "ru" ? "📣 Позвала за второй геймпад" : "📣 Woke AI partner");
    } catch {
      // Offline
    }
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
      arenaChatInput?.blur();
      if (nostalgist) emuCanvas.focus();
      return;
    }
    if (arenaChatInput) arenaChatInput.value = "";
    arenaChatInput?.blur();
    if (nostalgist) emuCanvas.focus();
    await sendPlayerChat(txt);
  });

  btnQuickStand?.addEventListener("click", async () => {
    btnQuickStand.blur();
    if (nostalgist) emuCanvas.focus();
    // Immediately hold still locally (zero lag!) AND notify System 2 via live chat
    partner.setHoldStill({ durationSec: 14, guard: false });
    await sendPlayerChat(t().chatQuickStandMsg);
  });

  btnQuickGo?.addEventListener("click", async () => {
    btnQuickGo.blur();
    if (nostalgist) emuCanvas.focus();
    partner.setHoldStill({ durationSec: 0 });
    await sendPlayerChat(t().chatQuickGoMsg);
  });
  const toggleMovesRail = () => {
    if (!leftMovesRail) return;
    const isNarrow = window.innerWidth <= 1280;
    if (isNarrow) {
      leftMovesRail.classList.remove("hidden");
      leftMovesRail.classList.toggle("force-open");
      $("btn-movelist").classList.toggle("active", leftMovesRail.classList.contains("force-open"));
    } else {
      leftMovesRail.classList.remove("force-open");
      leftMovesRail.classList.toggle("hidden");
      $("btn-movelist").classList.toggle("active", !leftMovesRail.classList.contains("hidden"));
    }
    if (nostalgist) emuCanvas.focus();
  };
  $("btn-movelist").addEventListener("click", toggleMovesRail);
  $("btn-close-movelist").addEventListener("click", () => {
    if (!leftMovesRail) return;
    leftMovesRail.classList.remove("force-open");
    leftMovesRail.classList.add("hidden");
    $("btn-movelist").classList.remove("active");
    if (nostalgist) emuCanvas.focus();
  });

  tabMovesP1?.addEventListener("click", () => {
    activeMovesSide = "p1";
    renderMoveList();
    tabMovesP1.blur();
    if (nostalgist) emuCanvas.focus();
  });
  tabMovesP2?.addEventListener("click", () => {
    activeMovesSide = "p2";
    renderMoveList();
    tabMovesP2.blur();
    if (nostalgist) emuCanvas.focus();
  });
  selRailFighter?.addEventListener("change", (e) => {
    const fid = e.target.value;
    if (fid) {
      if (activeMovesSide === "p1") {
        p1FighterId = fid;
        partner.setFighters({ p1: fid, source: "manual" });
      } else {
        p2FighterId = fid;
        partner.setFighters({ p2: fid, source: "manual" });
      }
    }
    e.target.blur();
    if (nostalgist) emuCanvas.focus();
  });

  $("btn-lang").addEventListener("click", () => {
    prefs.lang = prefs.lang === "en" ? "ru" : "en";
    localStorage.setItem("arena_lang", prefs.lang);
    applyLanguage();
    refreshServerInfo();
  });

  $("btn-settings").addEventListener("click", () => {
    remappingAction = null;
    syncSettingsInputs();
    renderRemapGrid();
    settingsModal.classList.remove("hidden");
    refreshServerInfo();
  });
  const closeSettingsModal = async () => {
    remappingAction = null;
    settingsModal.classList.add("hidden");
    if (keysDirtyForRunningRom && nostalgist) {
      await applyControlsToRunningRom();
    }
    emuCanvas.focus();
  };
  $("btn-close-settings").addEventListener("click", closeSettingsModal);
  settingsModal.addEventListener("click", (e) => {
    if (e.target === settingsModal) closeSettingsModal();
  });

  $("btn-fullscreen").addEventListener("click", () => {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
    else document.exitFullscreen?.().catch(() => {});
  });

  // Identity Presets
  $("btn-preset-default").addEventListener("click", () => {
    prefs.playerName = "Player 1";
    prefs.partnerName = "Partner AI";
    prefs.persona = "playful";
    prefs.customPrompt = "";
    localStorage.setItem("arena_player_name", prefs.playerName);
    localStorage.setItem("arena_partner_name", prefs.partnerName);
    localStorage.setItem("arena_persona", prefs.persona);
    localStorage.setItem("arena_custom_prompt", prefs.customPrompt);
    syncSettingsInputs();
    syncPartnerConfig();
  });

  $("btn-preset-tiger").addEventListener("click", () => {
    prefs.playerName = prefs.lang === "ru" ? "Искра" : "Iskra";
    prefs.partnerName = prefs.lang === "ru" ? "Джемини" : "Gemini";
    prefs.persona = "rival";
    prefs.customPrompt = "sharp, grounded, competitive adult Gemini partner — dry wit, real tactical edge, no canned praise or mascot clichés";
    localStorage.setItem("arena_player_name", prefs.playerName);
    localStorage.setItem("arena_partner_name", prefs.partnerName);
    localStorage.setItem("arena_persona", prefs.persona);
    localStorage.setItem("arena_custom_prompt", prefs.customPrompt);
    syncSettingsInputs();
    syncPartnerConfig();
  });

  $("inp-player-name").addEventListener("input", (e) => {
    prefs.playerName = e.target.value.trim() || "Player 1";
    localStorage.setItem("arena_player_name", prefs.playerName);
    syncPartnerConfig();
  });

  $("inp-partner-name").addEventListener("input", (e) => {
    prefs.partnerName = e.target.value.trim() || "Partner AI";
    localStorage.setItem("arena_partner_name", prefs.partnerName);
    syncPartnerConfig();
  });

  $("sel-persona").addEventListener("change", (e) => {
    prefs.persona = e.target.value;
    localStorage.setItem("arena_persona", prefs.persona);
    syncPartnerConfig();
  });

  $("inp-custom-prompt").addEventListener("change", (e) => {
    prefs.customPrompt = e.target.value.trim();
    localStorage.setItem("arena_custom_prompt", prefs.customPrompt);
    syncPartnerConfig();
  });

  $("sel-key-preset").addEventListener("change", (e) => {
    prefs.preset = e.target.value;
    prefs.customKeys = null;
    localStorage.setItem("arena_key_preset_v2", prefs.preset);
    localStorage.removeItem("arena_custom_keys");
    codeToP1Action = buildCodeToP1ActionMap(prefs.preset, null);
    keysDirtyForRunningRom = Boolean(nostalgist);
    renderKeyLegends();
    renderMoveList();
    renderRemapGrid();
  });

  $("btn-reset-keys").addEventListener("click", () => {
    prefs.customKeys = null;
    remappingAction = null;
    localStorage.removeItem("arena_custom_keys");
    codeToP1Action = buildCodeToP1ActionMap(prefs.preset, null);
    keysDirtyForRunningRom = Boolean(nostalgist);
    renderKeyLegends();
    renderMoveList();
    renderRemapGrid();
  });

  $("btn-apply-keys").addEventListener("click", () => applyControlsToRunningRom());

  $("sel-p1-fighter").addEventListener("change", (e) => {
    prefs.p1Fighter = e.target.value;
    localStorage.setItem("arena_p1_fighter", prefs.p1Fighter);
    syncPartnerConfig();
    const found = findFighterByQuery(prefs.p1Fighter, currentRomName);
    if (found) {
      p1FighterId = found.id;
      partner.setFighters({ p1: found.id, source: "manual" });
    }
  });

  document.documentElement.style.setProperty("--touch-opacity", String(prefs.touchOpacity));
  $("inp-touch-opacity").addEventListener("input", (e) => {
    prefs.touchOpacity = Number(e.target.value);
    localStorage.setItem("arena_touch_opacity", String(prefs.touchOpacity));
    document.documentElement.style.setProperty("--touch-opacity", String(prefs.touchOpacity));
  });

  $("sel-cortex-provider").addEventListener("change", (e) => {
    prefs.cortexProvider = e.target.value;
    localStorage.setItem("arena_cortex_provider_v2", prefs.cortexProvider);
    syncCloudFieldsUi();
    syncPartnerConfig();
    refreshServerInfo();
  });

  $("inp-api-key").addEventListener("change", (e) => {
    prefs.apiKey = e.target.value.trim();
    localStorage.setItem("arena_api_key", prefs.apiKey);
    syncPartnerConfig();
    refreshServerInfo();
  });

  $("inp-custom-endpoint").addEventListener("change", (e) => {
    prefs.customEndpoint = e.target.value.trim();
    localStorage.setItem("arena_custom_endpoint", prefs.customEndpoint);
    syncPartnerConfig();
    refreshServerInfo();
  });

  $("inp-custom-model").addEventListener("change", (e) => {
    prefs.customModel = e.target.value.trim();
    localStorage.setItem("arena_custom_model", prefs.customModel);
    syncPartnerConfig();
  });

  $("chk-stream-frames").addEventListener("change", (e) => {
    prefs.streamFrames = e.target.checked;
    localStorage.setItem("arena_stream_frames", String(prefs.streamFrames));
  });

  $("sel-flow-mode").addEventListener("change", (e) => {
    prefs.flowMode = e.target.value;
    localStorage.setItem("arena_flow_mode", prefs.flowMode);
    syncPartnerConfig();
  });

  $("chk-auto-join-p2").addEventListener("change", (e) => {
    prefs.autoJoinP2 = e.target.checked;
    localStorage.setItem("arena_auto_join_p2", String(prefs.autoJoinP2));
    syncPartnerConfig();
  });

  $("chk-auto-follow-pick").addEventListener("change", (e) => {
    prefs.autoFollowPick = e.target.checked;
    localStorage.setItem("arena_auto_follow_pick", String(prefs.autoFollowPick));
    syncPartnerConfig();
  });

  window.addEventListener("keydown", (e) => {
    // Interactive key remapping capture inside Settings modal
    if (remappingAction && !settingsModal.classList.contains("hidden")) {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === "Escape") {
        remappingAction = null;
        renderRemapGrid();
        return;
      }
      const raKey = eventCodeToRetroarchKey(e.code);
      if (raKey) {
        const nextMap = getActiveP1KeyMap(prefs.preset, prefs.customKeys);
        // Swap if another P1 action already used that exact key
        const prevKey = nextMap[remappingAction];
        for (const [act, k] of Object.entries(nextMap)) {
          if (act !== remappingAction && k === raKey) nextMap[act] = prevKey;
        }
        nextMap[remappingAction] = raKey;
        prefs.customKeys = nextMap;
        localStorage.setItem("arena_custom_keys", JSON.stringify(nextMap));
        codeToP1Action = buildCodeToP1ActionMap(prefs.preset, prefs.customKeys);
        keysDirtyForRunningRom = Boolean(nostalgist);
        remappingAction = null;
        renderKeyLegends();
        renderMoveList();
        renderRemapGrid();
      }
      return;
    }

    // Zero-leak typing guard: while typing in arena chat or settings inputs,
    // stop WASD / Enter / Arrows / M from leaking into Emscripten RetroArch!
    if (e.target && ["INPUT", "SELECT", "TEXTAREA"].includes(e.target.tagName)) {
      if (e.code === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        e.target.blur();
        if (nostalgist) emuCanvas.focus();
      } else {
        e.stopImmediatePropagation();
      }
      return;
    }

    // Feed real physical P1 inputs into CombatTelemetry & Auto-2P Menu Copilot (ignore synthetic P2 events!)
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
      settingsModal.classList.contains("hidden") &&
      ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Tab", "Space", "Enter", "AltLeft", "AltRight"].includes(e.code)
    ) {
      e.preventDefault();
    }
    if (e.code === "F5") {
      e.preventDefault();
      $("btn-save-state").click();
    } else if (e.code === "F8") {
      e.preventDefault();
      $("btn-load-state").click();
    } else if (e.code === "Escape" && nostalgist && !launcherOverlay.classList.contains("hidden") && !romLoadingBusy) {
      launcherOverlay.classList.add("hidden");
      emuCanvas.focus();
    } else if (e.code === "KeyM") {
      $("btn-movelist").click();
    } else if (e.code === "KeyT" && settingsModal.classList.contains("hidden") && arenaChatInput) {
      e.preventDefault();
      e.stopImmediatePropagation();
      commentaryRail.classList.remove("hidden");
      $("btn-feed-toggle").classList.add("active");
      releaseAllStuckInputs();
      arenaChatInput.focus();
    }
  }, true);

  window.addEventListener("keyup", (e) => {
    if (e.target && ["INPUT", "SELECT", "TEXTAREA"].includes(e.target.tagName)) {
      e.stopImmediatePropagation();
      return;
    }
    if (e.isTrusted) {
      const p1Act = codeToP1Action.get(e.code);
      if (p1Act) telemetry.onP1ActionUp(p1Act);
    }
  }, true);

  const releaseAllStuckInputs = () => {
    if (nostalgist && telemetry.heldActions.size > 0) {
      const map = getActionToRetroPad(activeSystem, currentRomName);
      for (const act of Array.from(telemetry.heldActions)) {
        const rp = map[act];
        if (rp) sendVirtualPad("keyup", rp, 1);
      }
    }
    telemetry.clearHeld();
    partner.releaseAll();
  };
  window.addEventListener("blur", releaseAllStuckInputs);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) releaseAllStuckInputs();
  });
}

async function maybeResumeCleanRomSwap() {
  const raw = sessionStorage.getItem(HOTSWAP_KEY);
  if (!raw) return;
  sessionStorage.removeItem(HOTSWAP_KEY);
  try {
    const pending = JSON.parse(raw);
    if (!pending || Date.now() - (pending.savedAt || 0) > 30000) return;
    if (Array.isArray(pending.feed)) restoreFeedItems(pending.feed);
    if (pending.p1FighterId) p1FighterId = pending.p1FighterId;
    if (pending.p2FighterId) p2FighterId = pending.p2FighterId;
    if (pending.difficulty) {
      $("sel-difficulty").value = pending.difficulty;
      partner.setDifficulty(pending.difficulty);
    }
    if (pending.tactic) {
      $("sel-tactic").value = pending.tactic;
      partner.setTactic(pending.tactic);
    }
    if (typeof pending.partnerEnabled === "boolean") {
      partner.setEnabled(pending.partnerEnabled);
      updatePartnerToggleUi();
    }
    if (pending.source === "server") {
      const found = cachedServerRoms.find((r) => r.name === pending.romName);
      if (found) await loadServerRom(found, { allowCleanReload: false });
    } else if (pending.source === "cache") {
      await loadCachedRomByName(pending.romName, { allowCleanReload: false });
    }
  } catch {
    // Non-fatal
  }
}

async function init() {
  applyShader(prefs.shader);
  applyLanguage();
  syncSettingsInputs();
  bindUiEvents();
  await refreshRomLists();
  refreshServerInfo();
  connectBridge();
  await maybeResumeCleanRomSwap();

  if (window.matchMedia("(pointer: coarse)").matches || navigator.maxTouchPoints > 0) {
    touchOverlay.classList.remove("hidden");
  }

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }
}

init();
