// Settings Modal, Key Remapper, Shader, BIOS Status & Language Binding Module

import {
  ACTIONS_ORDER,
  KEY_PRESETS,
  getActiveP1KeyMap,
  getActiveP1Labels,
  eventCodeToRetroarchKey
} from "../consoles.js";
import { findFighterByQuery } from "../movelists.js";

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

export function createSettingsUi({
  $,
  prefs,
  getT,
  voice,
  partner,
  romLoader,
  isRomRunning,
  getRomName,
  onKeysChanged,
  onApplyControlsToRunningRom,
  onSyncPartnerConfig,
  onUpdateBadges,
  onRefreshServerInfo,
  onRenderMoveAndLegend,
  onManualP1Fighter,
  onFocusCanvas
}) {
  let remappingAction = null;
  let keysDirtyForRunningRom = false;
  const settingsModal = $("settings-modal");

  function applyShader(mode) {
    document.body.classList.remove("shader-crt", "shader-sharp", "shader-soft");
    document.body.classList.add(`shader-${mode}`);
    $("sel-shader").value = mode;
    prefs.shader = mode;
    localStorage.setItem("arena_shader", mode);
  }

  function renderBiosStatus() {
    const tr = getT();
    const box = $("bios-status-box");
    if (!box) return;
    const biosFiles = romLoader.getServerBiosFiles();
    if (biosFiles.length > 0) {
      box.textContent = `${tr.biosReal} ${biosFiles.map((b) => b.name).join(", ")}`;
      box.style.color = "#6ee7b7";
    } else {
      box.textContent = tr.biosHle;
      box.style.color = "";
    }
  }

  function renderRemapGrid() {
    const grid = $("remap-grid");
    if (!grid) return;
    const labels = getActiveP1Labels(prefs.preset, prefs.customKeys);
    const names = ACTION_NAMES[prefs.lang] || ACTION_NAMES.en;
    const tr = getT();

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

    $("remap-apply-bar").classList.toggle("hidden", !(keysDirtyForRunningRom && isRomRunning()));
  }

  function clearDirtyControls() {
    keysDirtyForRunningRom = false;
    $("remap-apply-bar")?.classList.add("hidden");
  }

  function syncCloudFieldsUi() {
    const show = prefs.cortexProvider === "gemini" || prefs.cortexProvider === "openai_compat";
    $("cloud-cortex-fields").classList.toggle("hidden", !show);
    $("compat-endpoint-wrap").classList.toggle("hidden", prefs.cortexProvider !== "openai_compat");
    const isAgent = prefs.cortexProvider === "agent";
    $("freehand-agent-banner")?.classList.toggle("hidden", !isAgent);
    const details = $("offline-presets-details");
    if (details) details.open = !isAgent;
  }

  function renderVoiceStatus(status = null) {
    const box = $("voice-status-box");
    if (!box) return;
    if (!status) {
      box.textContent = prefs.lang === "ru" ? "Оффлайн — доступен только браузерный Speech API." : "Offline — browser Speech API only.";
      box.style.color = "";
      return;
    }
    const sttTxt = status.sttReady
      ? `Whisper ${status.sttModel} (${String(status.sttDevice || "local").toUpperCase()}) READY`
      : status.sttLoading
      ? `Whisper ${status.sttModel} loading into VRAM...`
      : status.sttScriptAvailable
      ? `Whisper ${status.sttModel} on-demand (hold V or Preload)`
      : "Browser Web Speech fallback";
    const ttsTxt = status.ttsGeminiConfigured
      ? `Gemini TTS READY (${status.ttsDefaultModel})`
      : "Gemini TTS key not set in .env";
    box.textContent = `STT: ${sttTxt}  •  TTS: ${ttsTxt}`;
    box.style.color = status.sttReady || status.ttsGeminiConfigured ? "#6ee7b7" : "";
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
    if ($("sel-stt-mode")) $("sel-stt-mode").value = prefs.sttMode || "auto";
    if ($("sel-stt-lang")) $("sel-stt-lang").value = prefs.sttLang || "auto";
    if ($("sel-tts-provider")) $("sel-tts-provider").value = prefs.ttsProvider || "gemini";
    if ($("sel-tts-model")) $("sel-tts-model").value = prefs.ttsModel || "gemini-3.8-flash-lite-tts";
    if ($("sel-tts-voice")) $("sel-tts-voice").value = prefs.ttsVoice || "Fenrir";
    syncCloudFieldsUi();
  }

  function applyLanguage() {
    const tr = getT();
    voice.setLang(prefs.lang);
    document.documentElement.lang = prefs.lang;
    $("btn-lang").textContent = prefs.lang.toUpperCase();
    $("brand-title").textContent = tr.title;
    $("btn-load-rom").textContent = tr.btnLoadRom;
    if ($("btn-p2-start")) $("btn-p2-start").textContent = tr.btnP2Start;
    if ($("btn-p2-pick")) $("btn-p2-pick").textContent = tr.btnP2Pick;
    if ($("lbl-manual-p2")) $("lbl-manual-p2").textContent = tr.lblManualP2;
    $("btn-movelist").textContent = tr.btnMoves;
    $("feed-title").textContent = tr.feedTitle;
    const feedEmptyEl = $("feed-empty");
    if (feedEmptyEl) feedEmptyEl.textContent = tr.feedEmpty;
    const chatInput = $("arena-chat-input");
    if (chatInput) {
      chatInput.placeholder =
        typeof tr.chatPlaceholder === "function" ? tr.chatPlaceholder(prefs.partnerName) : tr.chatPlaceholder;
    }
    if ($("btn-quick-stand")) $("btn-quick-stand").textContent = tr.chatQuickStand;
    if ($("btn-quick-go")) $("btn-quick-go").textContent = tr.chatQuickGo;
    onUpdateBadges?.();

    const modeSel = $("sel-session-mode");
    if (modeSel && modeSel.options.length >= 3) {
      modeSel.options[0].textContent = tr.modeFighting;
      modeSel.options[1].textContent = tr.modeCoop;
      modeSel.options[2].textContent = tr.modeFreehand;
      if (modeSel.options.length >= 4 && tr.modeTowerSolo) {
        modeSel.options[3].textContent = tr.modeTowerSolo;
      }
    }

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
    if ($("lbl-voice-section")) $("lbl-voice-section").textContent = tr.lblVoiceSection;
    if ($("lbl-stt-mode")) $("lbl-stt-mode").textContent = tr.lblSttMode;
    if ($("lbl-stt-lang")) $("lbl-stt-lang").textContent = tr.lblSttLang;
    if ($("lbl-tts-provider")) $("lbl-tts-provider").textContent = tr.lblTtsProvider;
    if ($("lbl-tts-voice")) $("lbl-tts-voice").textContent = tr.lblTtsVoice;
    if ($("lbl-tts-model")) $("lbl-tts-model").textContent = tr.lblTtsModel;
    if ($("btn-test-voice")) $("btn-test-voice").textContent = tr.btnTestVoice;
    if ($("btn-warmup-stt")) $("btn-warmup-stt").textContent = tr.btnWarmupStt;
    $("lbl-phone-lan").textContent = tr.lblPhoneLan;
    $("phone-lan-note").textContent = tr.phoneLanNote;
    $("lbl-bridge").textContent = tr.lblBridge;
    $("bridge-note").textContent = tr.bridgeNote;
    $("chk-stream-label").textContent = tr.chkStreamFrames;
    $("lbl-flow-mode").textContent = tr.lblFlowMode;
    if ($("freehand-agent-banner")) $("freehand-agent-banner").textContent = tr.freehandBanner;
    if ($("lbl-offline-presets")) $("lbl-offline-presets").textContent = tr.offlinePresetsSummary;
    const flowSel = $("sel-flow-mode");
    if (flowSel && flowSel.options.length >= 4) {
      flowSel.options[0].textContent = tr.flowSport;
      flowSel.options[1].textContent = tr.flowPredator;
      flowSel.options[2].textContent = tr.flowMentor;
      flowSel.options[3].textContent = tr.flowFixed;
    }
    $("chk-auto-join-label").textContent = tr.chkAutoJoin;
    $("chk-auto-follow-label").textContent = tr.chkAutoFollow;

    if (!isRomRunning()) {
      $("status-pill").textContent = tr.waitingRom;
      $("partner-quip").textContent = tr.defaultWelcome(prefs.playerName, prefs.partnerName);
    }
    onSyncPartnerConfig?.();
    onRenderMoveAndLegend?.();
    renderRemapGrid();
    renderBiosStatus();
  }

  function handleRemapKeydown(e) {
    if (!remappingAction || settingsModal.classList.contains("hidden")) return false;
    e.preventDefault();
    e.stopPropagation();
    if (e.code === "Escape") {
      remappingAction = null;
      renderRemapGrid();
      return true;
    }
    const raKey = eventCodeToRetroarchKey(e.code);
    if (raKey) {
      const nextMap = getActiveP1KeyMap(prefs.preset, prefs.customKeys);
      const prevKey = nextMap[remappingAction];
      for (const [act, k] of Object.entries(nextMap)) {
        if (act !== remappingAction && k === raKey) nextMap[act] = prevKey;
      }
      nextMap[remappingAction] = raKey;
      prefs.customKeys = nextMap;
      localStorage.setItem("arena_custom_keys", JSON.stringify(nextMap));
      onKeysChanged?.();
      keysDirtyForRunningRom = isRomRunning();
      remappingAction = null;
      onRenderMoveAndLegend?.();
      renderRemapGrid();
    }
    return true;
  }

  function bindEvents() {
    $("btn-lang").addEventListener("click", () => {
      prefs.lang = prefs.lang === "en" ? "ru" : "en";
      localStorage.setItem("arena_lang", prefs.lang);
      applyLanguage();
      onRefreshServerInfo?.();
    });

    $("btn-settings").addEventListener("click", () => {
      remappingAction = null;
      syncSettingsInputs();
      renderRemapGrid();
      settingsModal.classList.remove("hidden");
      onRefreshServerInfo?.();
    });

    const closeSettingsModal = async () => {
      remappingAction = null;
      settingsModal.classList.add("hidden");
      if (keysDirtyForRunningRom && isRomRunning()) {
        await onApplyControlsToRunningRom?.();
      }
      onFocusCanvas?.();
    };
    $("btn-close-settings").addEventListener("click", closeSettingsModal);
    settingsModal.addEventListener("click", (e) => {
      if (e.target === settingsModal) closeSettingsModal();
    });

    $("btn-p2-start")?.addEventListener("click", () => {
      settingsModal.classList.add("hidden");
      onFocusCanvas?.();
      partner.pressStartP2();
    });
    $("btn-p2-pick")?.addEventListener("click", () => {
      settingsModal.classList.add("hidden");
      onFocusCanvas?.();
      partner.randomPickFighterP2();
    });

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
      onSyncPartnerConfig?.();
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
      onSyncPartnerConfig?.();
    });

    $("inp-player-name").addEventListener("input", (e) => {
      prefs.playerName = e.target.value.trim() || "Player 1";
      localStorage.setItem("arena_player_name", prefs.playerName);
      onSyncPartnerConfig?.();
    });
    $("inp-partner-name").addEventListener("input", (e) => {
      prefs.partnerName = e.target.value.trim() || "Partner AI";
      localStorage.setItem("arena_partner_name", prefs.partnerName);
      onSyncPartnerConfig?.();
    });
    $("sel-persona").addEventListener("change", (e) => {
      prefs.persona = e.target.value;
      localStorage.setItem("arena_persona", prefs.persona);
      onSyncPartnerConfig?.();
    });
    $("inp-custom-prompt").addEventListener("change", (e) => {
      prefs.customPrompt = e.target.value.trim();
      localStorage.setItem("arena_custom_prompt", prefs.customPrompt);
      onSyncPartnerConfig?.();
    });

    $("sel-key-preset").addEventListener("change", (e) => {
      prefs.preset = e.target.value;
      prefs.customKeys = null;
      localStorage.setItem("arena_key_preset_v2", prefs.preset);
      localStorage.removeItem("arena_custom_keys");
      onKeysChanged?.();
      keysDirtyForRunningRom = isRomRunning();
      onRenderMoveAndLegend?.();
      renderRemapGrid();
    });
    $("btn-reset-keys").addEventListener("click", () => {
      prefs.customKeys = null;
      remappingAction = null;
      localStorage.removeItem("arena_custom_keys");
      onKeysChanged?.();
      keysDirtyForRunningRom = isRomRunning();
      onRenderMoveAndLegend?.();
      renderRemapGrid();
    });
    $("btn-apply-keys").addEventListener("click", () => onApplyControlsToRunningRom?.());

    $("sel-p1-fighter").addEventListener("change", (e) => {
      prefs.p1Fighter = e.target.value;
      localStorage.setItem("arena_p1_fighter", prefs.p1Fighter);
      onSyncPartnerConfig?.();
      const found = findFighterByQuery(prefs.p1Fighter, getRomName());
      if (found) onManualP1Fighter?.(found.id);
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
      onSyncPartnerConfig?.();
      onRefreshServerInfo?.();
    });
    $("inp-api-key").addEventListener("change", (e) => {
      prefs.apiKey = e.target.value.trim();
      localStorage.setItem("arena_api_key", prefs.apiKey);
      onSyncPartnerConfig?.();
      onRefreshServerInfo?.();
    });
    $("inp-custom-endpoint").addEventListener("change", (e) => {
      prefs.customEndpoint = e.target.value.trim();
      localStorage.setItem("arena_custom_endpoint", prefs.customEndpoint);
      onSyncPartnerConfig?.();
      onRefreshServerInfo?.();
    });
    $("inp-custom-model").addEventListener("change", (e) => {
      prefs.customModel = e.target.value.trim();
      localStorage.setItem("arena_custom_model", prefs.customModel);
      onSyncPartnerConfig?.();
    });
    $("chk-stream-frames").addEventListener("change", (e) => {
      prefs.streamFrames = e.target.checked;
      localStorage.setItem("arena_stream_frames", String(prefs.streamFrames));
    });
    $("sel-flow-mode").addEventListener("change", (e) => {
      prefs.flowMode = e.target.value;
      localStorage.setItem("arena_flow_mode", prefs.flowMode);
      onSyncPartnerConfig?.();
    });
    $("chk-auto-join-p2").addEventListener("change", (e) => {
      prefs.autoJoinP2 = e.target.checked;
      localStorage.setItem("arena_auto_join_p2", String(prefs.autoJoinP2));
      onSyncPartnerConfig?.();
    });
    $("chk-auto-follow-pick").addEventListener("change", (e) => {
      prefs.autoFollowPick = e.target.checked;
      localStorage.setItem("arena_auto_follow_pick_v2", String(prefs.autoFollowPick));
      onSyncPartnerConfig?.();
    });
    $("sel-stt-mode")?.addEventListener("change", (e) => {
      prefs.sttMode = e.target.value;
      localStorage.setItem("arena_stt_mode", prefs.sttMode);
    });
    $("sel-stt-lang")?.addEventListener("change", (e) => {
      prefs.sttLang = e.target.value;
      localStorage.setItem("arena_stt_lang", prefs.sttLang);
    });
    $("sel-tts-provider")?.addEventListener("change", (e) => {
      prefs.ttsProvider = e.target.value;
      voice.configure({ provider: prefs.ttsProvider });
    });
    $("sel-tts-model")?.addEventListener("change", (e) => {
      prefs.ttsModel = e.target.value;
      voice.configure({ ttsModel: prefs.ttsModel });
    });
    $("sel-tts-voice")?.addEventListener("change", (e) => {
      prefs.ttsVoice = e.target.value;
      voice.configure({ ttsVoice: prefs.ttsVoice });
    });
    $("btn-test-voice")?.addEventListener("click", async () => {
      const btn = $("btn-test-voice");
      if (btn) btn.disabled = true;
      try {
        voice.configure({
          lang: prefs.lang,
          provider: prefs.ttsProvider,
          ttsModel: prefs.ttsModel,
          ttsVoice: prefs.ttsVoice,
          apiKey: prefs.apiKey
        });
        await voice.testVoice();
      } finally {
        if (btn) btn.disabled = false;
      }
    });
    $("btn-warmup-stt")?.addEventListener("click", async () => {
      const btn = $("btn-warmup-stt");
      if (btn) btn.disabled = true;
      try {
        await fetch("/api/stt/warmup", { method: "POST" });
        setTimeout(() => onRefreshServerInfo?.(), 1500);
        setTimeout(() => onRefreshServerInfo?.(), 5000);
      } catch {}
      if (btn) btn.disabled = false;
    });
  }

  return {
    applyShader,
    applyLanguage,
    renderBiosStatus,
    renderVoiceStatus,
    renderRemapGrid,
    clearDirtyControls,
    syncCloudFieldsUi,
    syncSettingsInputs,
    handleRemapKeydown,
    bindEvents
  };
}
