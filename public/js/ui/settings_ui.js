// Settings Modal, Key Remapper, Shader, BIOS Status & Language Binding Module
// Pure hardware, voice & Freehand Live Agent Bridge settings — zero AI behavioral/personality rails.

import {
  KEY_PRESETS,
  KEY_PRESET_IDS,
  getPresetActionsOrder,
  getPresetActionLabels,
  getPresetCombos,
  formatRomProfileDisplayName,
  getActiveP1KeyMap,
  getActiveP1Labels,
  eventCodeToRetroarchKey
} from "../consoles.js";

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
  onSaveControlProfile,
  onResetControlProfile,
  onKeysChanged,
  onApplyControlsToRunningRom,
  onSyncPartnerConfig,
  onUpdateBadges,
  onRefreshServerInfo,
  onRenderMoveAndLegend,
  onSyncPreGameRail,
  onFocusCanvas
}) {
  let remappingAction = null;
  let keysDirtyForRunningRom = false;
  const settingsModal = $("settings-modal");

  function applyShader(mode) {
    document.body.classList.remove("shader-crt", "shader-sharp", "shader-soft");
    document.body.classList.add(`shader-${mode}`);
    if ($("sel-shader")) $("sel-shader").value = mode;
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
      box.style.color = "#00ff85";
    } else {
      box.textContent = tr.biosHle;
      box.style.color = "";
    }
  }

  function renderControlProfileBar() {
    const scopeEl = $("control-profile-scope");
    const badgeEl = $("control-profile-badge");
    const tr = getT();
    const romName = getRomName?.() || "";
    const niceName = formatRomProfileDisplayName(romName);
    if (scopeEl) {
      scopeEl.textContent = niceName
        ? `${tr.profileScopeGame}: ${niceName}`
        : tr.profileScopeGlobal;
    }
    if (badgeEl) {
      const src = prefs.controlProfileSource || "global";
      badgeEl.classList.remove("is-auto", "is-saved", "is-global");
      if (niceName && src === "game_saved") {
        badgeEl.textContent = tr.profileBadgeSaved;
        badgeEl.classList.add("is-saved");
      } else if (niceName && src === "game_auto") {
        badgeEl.textContent = tr.profileBadgeAuto;
        badgeEl.classList.add("is-auto");
      } else {
        badgeEl.textContent = tr.profileBadgeGlobal;
        badgeEl.classList.add("is-global");
      }
    }
  }

  function renderRemapGrid() {
    renderControlProfileBar();
    const grid = $("remap-grid");
    if (!grid) return;
    const labels = getActiveP1Labels(prefs.preset, prefs.customKeys);
    const order = getPresetActionsOrder(prefs.preset);
    const presetNames = getPresetActionLabels(prefs.preset, prefs.lang);
    const fallbackNames = ACTION_NAMES[prefs.lang] || ACTION_NAMES.en;
    const combos = getPresetCombos(prefs.preset);
    const tr = getT();

    grid.innerHTML = order.map((act) => {
      const listening = remappingAction === act;
      const keyText = listening ? tr.pressKeyPrompt : (labels[act] || "—");
      const labelText = (presetNames && presetNames[act]) || fallbackNames[act] || act;
      const isCombo = Boolean(combos[act]);
      const comboTag = isCombo ? `<span class="remap-combo-tag">${tr.comboBadge}</span>` : "";
      return `<button type="button" class="remap-btn${listening ? " listening" : ""}${isCombo ? " is-combo" : ""}" data-remap-act="${act}">
        <span class="remap-act-wrap"><span class="remap-act">${labelText}</span>${comboTag}</span>
        <span class="remap-key">${keyText}</span>
      </button>`;
    }).join("");

    grid.querySelectorAll(".remap-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        remappingAction = remappingAction === btn.dataset.remapAct ? null : btn.dataset.remapAct;
        renderRemapGrid();
      });
    });

    $("remap-apply-bar")?.classList.toggle("hidden", !(keysDirtyForRunningRom && isRomRunning()));
  }

  function clearDirtyControls() {
    keysDirtyForRunningRom = false;
    $("remap-apply-bar")?.classList.add("hidden");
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
      : status.sttWhisperInstalled
      ? `Whisper ${status.sttModel} on-demand (hold V or Preload)`
      : status.sttGeminiConfigured
      ? `Gemini Flash STT READY (${status.sttGeminiModel || "gemini-3.5-flash"})`
      : "Browser Web Speech fallback";
    const ttsTxt = status.ttsGeminiConfigured
      ? `Gemini TTS READY (${status.ttsDefaultModel})`
      : "Gemini TTS key not set in .env";
    box.textContent = `STT: ${sttTxt}  •  TTS: ${ttsTxt}`;
    box.style.color = status.sttServerReady || status.sttReady || status.ttsGeminiConfigured ? "#00ff85" : "";
  }

  function renderDecisionStatus(ring1 = null) {
    const box = $("ring1-status-box");
    if (!box) return;
    if (!ring1 || !ring1.configured) {
      box.textContent =
        prefs.lang === "ru"
          ? "Ring 1 не настроен (нужен бесплатный ключ gemini_key_free.txt или GEMINI_DECISION_API_KEY)."
          : "Ring 1 not configured (needs free key gemini_key_free.txt or GEMINI_DECISION_API_KEY).";
      box.style.color = "";
      return;
    }
    const p50 = ring1.p50Ms != null ? `p50 ${ring1.p50Ms}ms` : "untested";
    const cd = ring1.cooldownRemainingMs > 0 ? ` · COOLDOWN ${Math.ceil(ring1.cooldownRemainingMs / 1000)}s` : "";
    const last = ring1.lastTactics ? ` · last: ${ring1.lastTactics.tactic} (${ring1.lastTactics.latencyMs}ms)` : "";
    box.textContent = `READY (${ring1.keySource} ${ring1.keyTail || ""}) · ${p50} · ${ring1.rpmUsed60s}/${ring1.maxRpm} RPM${cd}${last}`;
    box.style.color = ring1.cooldownRemainingMs > 0 ? "#ffb84d" : "#00ff85";
  }

  function syncSettingsInputs() {
    if ($("inp-player-name")) $("inp-player-name").value = prefs.playerName;
    if ($("inp-partner-name")) $("inp-partner-name").value = prefs.partnerName;
    if ($("sel-key-preset")) $("sel-key-preset").value = prefs.preset;
    if ($("inp-touch-opacity")) $("inp-touch-opacity").value = String(prefs.touchOpacity);
    if ($("chk-stream-frames")) $("chk-stream-frames").checked = prefs.streamFrames;
    if ($("chk-ring1-tactics")) $("chk-ring1-tactics").checked = Boolean(prefs.ring1Tactics);
    if ($("chk-auto-join-p2")) $("chk-auto-join-p2").checked = prefs.autoJoinP2;
    if ($("sel-stt-mode")) $("sel-stt-mode").value = prefs.sttMode || "auto";
    if ($("sel-stt-lang")) $("sel-stt-lang").value = prefs.sttLang || "auto";
    if ($("sel-tts-provider")) $("sel-tts-provider").value = prefs.ttsProvider || "gemini";
    if ($("sel-tts-model")) $("sel-tts-model").value = prefs.ttsModel || "gemini-3.8-flash-lite-tts";
    if ($("sel-tts-voice")) $("sel-tts-voice").value = prefs.ttsVoice || "Fenrir";
  }

  function applyLanguage() {
    const tr = getT();
    voice.setLang(prefs.lang);
    document.documentElement.lang = prefs.lang;
    if ($("btn-lang")) $("btn-lang").textContent = prefs.lang.toUpperCase();
    if ($("brand-title")) $("brand-title").textContent = tr.title;
    if ($("btn-load-rom")) $("btn-load-rom").textContent = tr.btnLoadRom;
    if ($("btn-p2-start")) $("btn-p2-start").textContent = tr.btnP2Start;
    if ($("lbl-manual-p2")) $("lbl-manual-p2").textContent = tr.lblManualP2;
    if ($("btn-movelist")) $("btn-movelist").textContent = tr.btnMoves;
    if ($("feed-title")) $("feed-title").textContent = tr.feedTitle;
    if ($("freehand-tag")) $("freehand-tag").textContent = tr.freehandTag;
    const feedEmptyEl = $("feed-empty");
    if (feedEmptyEl) feedEmptyEl.textContent = tr.feedEmpty;
    const chatInput = $("arena-chat-input");
    if (chatInput) {
      chatInput.placeholder =
        typeof tr.chatPlaceholder === "function" ? tr.chatPlaceholder(prefs.partnerName) : tr.chatPlaceholder;
    }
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

    const shSel = $("sel-shader");
    if (shSel && shSel.options.length >= 3) {
      shSel.options[0].textContent = tr.shaderCrt;
      shSel.options[1].textContent = tr.shaderSharp;
      shSel.options[2].textContent = tr.shaderSoft;
    }

    if ($("launcher-title")) $("launcher-title").textContent = tr.launcherTitle;
    if ($("launcher-sub")) $("launcher-sub").textContent = tr.launcherSub;
    if ($("pill-sys-auto")) $("pill-sys-auto").textContent = tr.consoleAuto;
    if ($("pill-sys-md")) $("pill-sys-md").textContent = tr.consoleMd;
    if ($("pill-sys-psx")) $("pill-sys-psx").textContent = tr.consolePsx;
    if ($("btn-pick-file")) $("btn-pick-file").textContent = tr.btnPickFile;
    if ($("drop-hint")) $("drop-hint").textContent = tr.dropHint;
    if ($("server-roms-heading")) $("server-roms-heading").textContent = tr.serverRomsHeading;
    if ($("cached-roms-heading")) $("cached-roms-heading").textContent = tr.cachedRomsHeading;

    if ($("movelist-title")) $("movelist-title").textContent = tr.movelistTitle;
    if ($("settings-title")) $("settings-title").textContent = tr.settingsTitle;
    if ($("lbl-player-name")) $("lbl-player-name").textContent = tr.lblPlayerName;
    if ($("lbl-partner-name")) $("lbl-partner-name").textContent = tr.lblPartnerName;

    if ($("lbl-key-preset")) $("lbl-key-preset").textContent = tr.lblKeyPreset;
    const keySel = $("sel-key-preset");
    if (keySel) {
      KEY_PRESET_IDS.forEach((pid) => {
        const opt = keySel.querySelector(`option[value="${pid}"]`);
        if (opt && KEY_PRESETS[pid]) {
          opt.textContent = prefs.lang === "ru" ? KEY_PRESETS[pid].labelRu : KEY_PRESETS[pid].labelEn;
        }
      });
    }
    if ($("lbl-remap-hint")) $("lbl-remap-hint").textContent = tr.lblRemapHint;
    if ($("btn-reset-keys")) $("btn-reset-keys").textContent = tr.btnResetKeys;
    if ($("btn-apply-keys")) $("btn-apply-keys").textContent = tr.btnApplyKeys;
    if ($("key-preset-note")) $("key-preset-note").textContent = tr.keyPresetNote;
    if ($("lbl-touch-opacity")) $("lbl-touch-opacity").textContent = tr.lblTouchOpacity;

    if ($("lbl-psx-bios")) $("lbl-psx-bios").textContent = tr.lblPsxBios;
    if ($("lbl-voice-section")) $("lbl-voice-section").textContent = tr.lblVoiceSection;
    if ($("lbl-stt-mode")) $("lbl-stt-mode").textContent = tr.lblSttMode;
    if ($("lbl-stt-lang")) $("lbl-stt-lang").textContent = tr.lblSttLang;
    if ($("lbl-tts-provider")) $("lbl-tts-provider").textContent = tr.lblTtsProvider;
    if ($("lbl-tts-voice")) $("lbl-tts-voice").textContent = tr.lblTtsVoice;
    if ($("lbl-tts-model")) $("lbl-tts-model").textContent = tr.lblTtsModel;
    if ($("btn-test-voice")) $("btn-test-voice").textContent = tr.btnTestVoice;
    if ($("btn-warmup-stt")) $("btn-warmup-stt").textContent = tr.btnWarmupStt;
    if ($("lbl-phone-lan")) $("lbl-phone-lan").textContent = tr.lblPhoneLan;
    if ($("phone-lan-note")) $("phone-lan-note").textContent = tr.phoneLanNote;
    if ($("lbl-bridge")) $("lbl-bridge").textContent = tr.lblBridge;
    if ($("bridge-note")) $("bridge-note").textContent = tr.bridgeNote;
    if ($("freehand-agent-banner")) $("freehand-agent-banner").textContent = tr.freehandBanner;
    if ($("chk-stream-label")) $("chk-stream-label").textContent = tr.chkStreamFrames;
    if ($("chk-auto-join-label")) $("chk-auto-join-label").textContent = tr.chkAutoJoin;

    if (!isRomRunning()) {
      if ($("status-pill")) $("status-pill").textContent = tr.waitingRom;
      if ($("partner-quip")) $("partner-quip").textContent = tr.defaultWelcome(prefs.playerName, prefs.partnerName);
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
      if (onSaveControlProfile) {
        onSaveControlProfile({ preset: prefs.preset, customKeys: nextMap, scope: "auto" });
      } else {
        prefs.customKeys = nextMap;
        localStorage.setItem("arena_custom_keys", JSON.stringify(nextMap));
        onKeysChanged?.();
      }
      keysDirtyForRunningRom = isRomRunning();
      remappingAction = null;
      onRenderMoveAndLegend?.();
      renderRemapGrid();
    }
    return true;
  }

  function bindEvents() {
    $("btn-lang")?.addEventListener("click", () => {
      prefs.lang = prefs.lang === "en" ? "ru" : "en";
      localStorage.setItem("arena_lang", prefs.lang);
      applyLanguage();
      onRefreshServerInfo?.();
    });

    $("btn-settings")?.addEventListener("click", () => {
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
    $("btn-close-settings")?.addEventListener("click", closeSettingsModal);
    settingsModal?.addEventListener("click", (e) => {
      if (e.target === settingsModal) closeSettingsModal();
    });

    $("btn-p2-start")?.addEventListener("click", () => {
      settingsModal.classList.add("hidden");
      onFocusCanvas?.();
      partner.pressStartP2();
    });

    $("inp-player-name")?.addEventListener("input", (e) => {
      prefs.playerName = e.target.value.trim() || "Player 1";
      localStorage.setItem("arena_player_name", prefs.playerName);
      onSyncPartnerConfig?.();
      onSyncPreGameRail?.();
    });
    $("inp-partner-name")?.addEventListener("input", (e) => {
      prefs.partnerName = e.target.value.trim() || "Partner AI";
      localStorage.setItem("arena_partner_name", prefs.partnerName);
      onSyncPartnerConfig?.();
      onSyncPreGameRail?.();
    });

    $("sel-key-preset")?.addEventListener("change", (e) => {
      const nextPreset = e.target.value;
      if (onSaveControlProfile) {
        onSaveControlProfile({ preset: nextPreset, customKeys: null, scope: "auto" });
      } else {
        prefs.preset = nextPreset;
        prefs.customKeys = null;
        localStorage.setItem("arena_key_preset_v2", prefs.preset);
        localStorage.removeItem("arena_custom_keys");
        onKeysChanged?.();
      }
      keysDirtyForRunningRom = isRomRunning();
      onRenderMoveAndLegend?.();
      renderRemapGrid();
    });
    $("btn-reset-keys")?.addEventListener("click", () => {
      remappingAction = null;
      if (onResetControlProfile) {
        onResetControlProfile();
        syncSettingsInputs();
      } else {
        prefs.customKeys = null;
        localStorage.removeItem("arena_custom_keys");
        onKeysChanged?.();
      }
      keysDirtyForRunningRom = isRomRunning();
      onRenderMoveAndLegend?.();
      renderRemapGrid();
    });
    $("btn-apply-keys")?.addEventListener("click", () => onApplyControlsToRunningRom?.());

    document.documentElement.style.setProperty("--touch-opacity", String(prefs.touchOpacity));
    $("inp-touch-opacity")?.addEventListener("input", (e) => {
      prefs.touchOpacity = Number(e.target.value);
      localStorage.setItem("arena_touch_opacity", String(prefs.touchOpacity));
      document.documentElement.style.setProperty("--touch-opacity", String(prefs.touchOpacity));
    });

    $("chk-stream-frames")?.addEventListener("change", (e) => {
      prefs.streamFrames = e.target.checked;
      localStorage.setItem("arena_stream_frames", String(prefs.streamFrames));
      onSyncPreGameRail?.();
    });
    $("chk-ring1-tactics")?.addEventListener("change", (e) => {
      prefs.ring1Tactics = e.target.checked;
      localStorage.setItem("arena_ring1_tactics", String(prefs.ring1Tactics));
      onSyncPartnerConfig?.();
      onSyncPreGameRail?.();
    });
    $("btn-test-ring1")?.addEventListener("click", async () => {
      const btn = $("btn-test-ring1");
      const box = $("ring1-status-box");
      if (btn) btn.disabled = true;
      if (box) {
        box.textContent = prefs.lang === "ru" ? "Замеряю пинг Ring 1 (gemini-decision-2)..." : "Probing Ring 1 (gemini-decision-2)...";
        box.style.color = "";
      }
      try {
        const resp = await fetch("/api/decision/tactics", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ auto: false, event: "ui_ping_test" })
        });
        const data = await resp.json();
        if (data.ok && box) {
          box.textContent = `OK ${data.latencyMs}ms · tactic=${data.tactic} (${Math.round((data.tacticConfidence || 0) * 100)}%) · danger=${data.dangerLevel}`;
          box.style.color = "#00ff85";
        } else if (box) {
          box.textContent = `Fallback (${data.reason || data.error || "unavailable"})`;
          box.style.color = "#ffb84d";
        }
      } catch (err) {
        if (box) {
          box.textContent = `Error: ${err.message}`;
          box.style.color = "#ff6b6b";
        }
      } finally {
        if (btn) btn.disabled = false;
      }
    });
    $("chk-auto-join-p2")?.addEventListener("change", (e) => {
      prefs.autoJoinP2 = e.target.checked;
      localStorage.setItem("arena_auto_join_p2", String(prefs.autoJoinP2));
      onSyncPartnerConfig?.();
      onSyncPreGameRail?.();
    });

    $("sel-stt-mode")?.addEventListener("change", (e) => {
      prefs.sttMode = e.target.value;
      localStorage.setItem("arena_stt_mode", prefs.sttMode);
      onSyncPreGameRail?.();
    });
    $("sel-stt-lang")?.addEventListener("change", (e) => {
      prefs.sttLang = e.target.value;
      localStorage.setItem("arena_stt_lang", prefs.sttLang);
    });
    $("sel-tts-provider")?.addEventListener("change", (e) => {
      prefs.ttsProvider = e.target.value;
      voice.configure({ provider: prefs.ttsProvider });
      onSyncPreGameRail?.();
    });
    $("sel-tts-model")?.addEventListener("change", (e) => {
      prefs.ttsModel = e.target.value;
      voice.configure({ ttsModel: prefs.ttsModel });
    });
    $("sel-tts-voice")?.addEventListener("change", (e) => {
      prefs.ttsVoice = e.target.value;
      voice.configure({ ttsVoice: prefs.ttsVoice });
      onSyncPreGameRail?.();
    });
    $("btn-test-voice")?.addEventListener("click", async () => {
      const btn = $("btn-test-voice");
      if (btn) btn.disabled = true;
      try {
        voice.configure({
          lang: prefs.lang,
          provider: prefs.ttsProvider,
          ttsModel: prefs.ttsModel,
          ttsVoice: prefs.ttsVoice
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
    renderDecisionStatus,
    renderRemapGrid,
    clearDirtyControls,
    syncSettingsInputs,
    handleRemapKeydown,
    bindEvents
  };
}
