// Dynamic Game-Aware Left Guide Rail, Key Legend Strip & HUD Fighter Labels UI Module
// Automatically switches between:
//   - Fighting Games (MK / Tekken): 1P/2P Fighter Moves, Combos & Finishers
//   - Non-Fighting Games (Diablo PS1, Metal Slug X, Resident Evil 2, Generic PS1/MD): Live Keybind Control Guide

import {
  KEY_PRESETS,
  KEY_PRESET_IDS,
  getButtonSubLabels,
  getActiveP1Labels,
  getActiveP1PsxExtraLabels
} from "../consoles.js";
import { getRosterForRom, findFighterByQuery, isTekkenRom, formatMoveForPlayer } from "../movelists.js";
import { isFighterGuideRom, buildGameGuide } from "../game_guides.js";

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const VOICE_OPTIONS = [
  { value: "Fenrir", en: "Fenrir (Dry Baritone)", ru: "Fenrir (Сухой баритон)" },
  { value: "Alnilam", en: "Alnilam (Warm Relaxed)", ru: "Alnilam (Тёплый спокойный)" },
  { value: "Charon", en: "Charon (Deep Announcer)", ru: "Charon (Глубокий диктор)" },
  { value: "Orus", en: "Orus (Firm Adult)", ru: "Orus (Твёрдый взрослый)" },
  { value: "Enceladus", en: "Enceladus (Smooth Low)", ru: "Enceladus (Мягкий низкий)" },
  { value: "Puck", en: "Puck (Lively)", ru: "Puck (Живой)" }
];

export function createMoveRail({
  prefs,
  els,
  getT,
  getActiveSystem,
  getRomName,
  getSessionMode,
  getFighters,
  setP1FighterId,
  getLiveSynced,
  onFocusCanvas,
  onManualFighterChange,
  onSaveControlProfile,
  onSyncPartnerConfig,
  onSyncSettingsModal,
  onOpenSettings,
  onVoiceConfigChange,
  onTestVoice,
  onWarmupStt
}) {
  let activeMovesSide = "p1";
  let lastRenderedMoveKey = null;
  let lastBiosSummary = null;
  let lastRing1Summary = null;

  const DEFAULT_SECTIONS = { specials: true, combos: true, finishers: false };
  let sectionOpen = { ...DEFAULT_SECTIONS };
  try {
    const raw = localStorage.getItem("arena_move_sections_v1");
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        sectionOpen = {
          specials: parsed.specials !== false,
          combos: parsed.combos !== false,
          finishers: Boolean(parsed.finishers)
        };
      }
    }
  } catch {}

  function saveSectionState() {
    try {
      localStorage.setItem("arena_move_sections_v1", JSON.stringify(sectionOpen));
    } catch {}
  }

  const FINISHER_TAGS = {
    fatality: { en: "FATALITY", ru: "FATALITY", cls: "tag-fatality" },
    animality: { en: "ANIMALITY", ru: "ANIMALITY", cls: "tag-animality" },
    friendship: { en: "FRIENDSHIP", ru: "FRIENDSHIP", cls: "tag-friendship" },
    babality: { en: "BABALITY", ru: "BABALITY", cls: "tag-babality" },
    stage: { en: "STAGE", ru: "STAGE", cls: "tag-stage" },
    brutality: { en: "BRUTALITY", ru: "BRUTALITY", cls: "tag-brutality" },
    throw: { en: "THROW", ru: "БРОСОК", cls: "tag-throw" }
  };

  function isPreGameMode() {
    return !String(getRomName() || "").trim();
  }

  function inFighterGuideMode() {
    if (isPreGameMode()) return false;
    return isFighterGuideRom(getRomName(), getSessionMode?.() || "fighting_2p");
  }

  function updateHudFighterLabels() {
    const romName = getRomName();
    if (!romName || !inFighterGuideMode()) {
      els.hudP1Name.textContent = `${prefs.playerName.toUpperCase()} (1P)`;
      els.hudP2Name.textContent = `${prefs.partnerName.toUpperCase()} (2P)`;
      return;
    }
    const { p1Id, p2Id } = getFighters();
    const f1 = findFighterByQuery(p1Id || prefs.p1Fighter, romName);
    const f2 = p2Id ? findFighterByQuery(p2Id, romName) : null;
    const f1Tag = f1 ? (prefs.lang === "ru" ? f1.ru : f1.name).toUpperCase() : "";
    const f2Tag = f2 ? (prefs.lang === "ru" ? f2.ru : f2.name).toUpperCase() : "";
    els.hudP1Name.textContent = f1Tag
      ? `${prefs.playerName.toUpperCase()} (1P) • ${f1Tag}`
      : `${prefs.playerName.toUpperCase()} (1P)`;
    els.hudP2Name.textContent = f2Tag
      ? `${f2Tag} • ${prefs.partnerName.toUpperCase()} (2P)`
      : `${prefs.partnerName.toUpperCase()} (2P)`;
  }

  function renderKeyLegends() {
    const activeSystem = getActiveSystem();
    const romName = getRomName();
    const L = getActiveP1Labels(prefs.preset, prefs.customKeys);
    const extra = getActiveP1PsxExtraLabels(prefs.preset, prefs.customKeys, romName);
    const tr = getT();

    if (romName && !inFighterGuideMode()) {
      const guide = buildGameGuide({ romName, activeSystem, labels: L, extra, lang: prefs.lang, presetId: prefs.preset });
      const html = guide.kbdPills.map((p) => `<span class="kbd-pill">${p}</span>`).join("");
      if (els.quickLegendEl) els.quickLegendEl.innerHTML = html;
      if (els.kbdStripEl) {
        els.kbdStripEl.innerHTML = html + `<span class="kbd-pill">${tr.saveLabel}: <strong>F5 / F8</strong></span>`;
      }
      return;
    }

    const sub = getButtonSubLabels(activeSystem, romName);
    const tekken = activeSystem === "psx" && isTekkenRom(romName);
    const isRu = prefs.lang === "ru";
    const atkPills =
      prefs.preset === "metal_slug_rungun"
        ? isRu
          ? [
              `<span class="kbd-pill">Прыжок/Верблюд: <strong>${L.LP}</strong></span>`,
              `<span class="kbd-pill">Присед: <strong>${L.DOWN}</strong></span>`,
              `<span class="kbd-pill">Огонь: <strong>${L.HP}</strong></span>`,
              `<span class="kbd-pill">Вверх: <strong>${L.FIRE_UP || "↑"}</strong></span>`,
              `<span class="kbd-pill">Вниз: <strong>${L.FIRE_DOWN || "↓"}</strong></span>`,
              `<span class="kbd-pill">Граната: <strong>${L.LK}</strong></span>`
            ]
          : [
              `<span class="kbd-pill">Jump/Slug: <strong>${L.LP}</strong></span>`,
              `<span class="kbd-pill">Crouch: <strong>${L.DOWN}</strong></span>`,
              `<span class="kbd-pill">Fire: <strong>${L.HP}</strong></span>`,
              `<span class="kbd-pill">Up: <strong>${L.FIRE_UP || "↑"}</strong></span>`,
              `<span class="kbd-pill">Down: <strong>${L.FIRE_DOWN || "↓"}</strong></span>`,
              `<span class="kbd-pill">Grenade: <strong>${L.LK}</strong></span>`
            ]
        : tekken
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
    const moveChunk =
      prefs.preset === "metal_slug_rungun"
        ? `<span class="kbd-pill">${isRu ? "Бег" : "Run"}: <strong>${L.LEFT}/${L.RIGHT}</strong></span>`
        : `<span class="kbd-pill">${tr.moveLabel}: <strong>${L.UP}${L.LEFT}${L.DOWN}${L.RIGHT}</strong></span>`;
    const html = [
      moveChunk,
      ...atkPills,
      `<span class="kbd-pill">Start: <strong>${L.START}</strong></span>`
    ].join("");
    if (els.quickLegendEl) els.quickLegendEl.innerHTML = html;
    if (els.kbdStripEl) {
      els.kbdStripEl.innerHTML = html + `<span class="kbd-pill">${tr.saveLabel}: <strong>F5 / F8</strong></span>`;
    }
  }

  function updatePreGameStatusPills() {
    const biosEl = document.getElementById("rail-bios-status");
    const ring1El = document.getElementById("rail-ring1-status");
    const tr = getT();
    if (biosEl) {
      if (lastBiosSummary) {
        biosEl.textContent = lastBiosSummary.text;
        biosEl.classList.toggle("is-ok", Boolean(lastBiosSummary.ok));
      } else {
        biosEl.textContent = prefs.lang === "ru" ? "HLE (встроенный)" : "Built-in HLE";
        biosEl.classList.remove("is-ok");
      }
    }
    if (ring1El) {
      if (lastRing1Summary) {
        ring1El.textContent = lastRing1Summary.text;
        ring1El.classList.toggle("is-ok", Boolean(lastRing1Summary.ok));
      } else {
        ring1El.textContent = prefs.lang === "ru" ? "Ожидание..." : "Checking...";
        ring1El.classList.remove("is-ok");
      }
    }
    const biosLbl = document.getElementById("rail-bios-lbl");
    if (biosLbl) biosLbl.textContent = tr.pregameBiosLabel;
    const ring1Lbl = document.getElementById("rail-ring1-lbl");
    if (ring1Lbl) ring1Lbl.textContent = tr.pregameRing1Label;
  }

  function setPreGameServerStatus({ biosFiles = null, decisionRing1 = null } = {}) {
    if (biosFiles !== null) {
      if (biosFiles.length > 0) {
        lastBiosSummary = { ok: true, text: biosFiles.map((b) => b.name).join(", ") };
      } else {
        lastBiosSummary = { ok: false, text: prefs.lang === "ru" ? "HLE (встроенный)" : "Built-in HLE" };
      }
    }
    if (decisionRing1 !== null) {
      if (decisionRing1?.configured) {
        const p50 = decisionRing1.p50Ms != null ? ` · p50 ${decisionRing1.p50Ms}ms` : "";
        lastRing1Summary = { ok: true, text: `READY (${decisionRing1.keySource || "free"})${p50}` };
      } else {
        lastRing1Summary = { ok: false, text: prefs.lang === "ru" ? "Не настроен" : "Not configured" };
      }
    }
    updatePreGameStatusPills();
  }

  function syncPreGameInputs() {
    if (!isPreGameMode()) return;
    const p1 = document.getElementById("rail-inp-p1");
    const p2 = document.getElementById("rail-inp-p2");
    const preset = document.getElementById("rail-sel-preset");
    const ttsProv = document.getElementById("rail-sel-tts-provider");
    const ttsVoice = document.getElementById("rail-sel-tts-voice");
    const sttMode = document.getElementById("rail-sel-stt-mode");
    const chkAuto = document.getElementById("rail-chk-auto-join");
    const chkFrames = document.getElementById("rail-chk-stream-frames");
    const chkRing1 = document.getElementById("rail-chk-ring1");
    if (p1 && document.activeElement !== p1) p1.value = prefs.playerName;
    if (p2 && document.activeElement !== p2) p2.value = prefs.partnerName;
    if (preset) preset.value = prefs.preset;
    if (ttsProv) ttsProv.value = prefs.ttsProvider || "gemini";
    if (ttsVoice) ttsVoice.value = prefs.ttsVoice || "Fenrir";
    if (sttMode) sttMode.value = prefs.sttMode || "auto";
    if (chkAuto) chkAuto.checked = Boolean(prefs.autoJoinP2);
    if (chkFrames) chkFrames.checked = Boolean(prefs.streamFrames);
    if (chkRing1) chkRing1.checked = Boolean(prefs.ring1Tactics);
    updatePreGameStatusPills();
  }

  function renderPreGameBriefing() {
    const tr = getT();
    const isRu = prefs.lang === "ru";

    if (els.movelistTitleEl) els.movelistTitleEl.textContent = tr.pregameRailTitle;
    if (els.btnMovelist) els.btnMovelist.textContent = tr.btnBriefing;
    if (els.movesControlsEl) els.movesControlsEl.classList.add("hidden");

    const paragraphsHtml = (tr.pregameParagraphs || [])
      .map((p) => `<p class="pregame-para">${escapeHtml(p)}</p>`)
      .join("");

    const presetOptionsHtml = KEY_PRESET_IDS.map((pid) => {
      const def = KEY_PRESETS[pid];
      const lbl = isRu ? def.labelRu : def.labelEn;
      const sel = prefs.preset === pid ? " selected" : "";
      return `<option value="${pid}"${sel}>${escapeHtml(lbl)}</option>`;
    }).join("");

    const voiceOptionsHtml = VOICE_OPTIONS.map((v) => {
      const sel = (prefs.ttsVoice || "Fenrir") === v.value ? " selected" : "";
      return `<option value="${v.value}"${sel}>${escapeHtml(isRu ? v.ru : v.en)}</option>`;
    }).join("");

    lastRenderedMoveKey = `pregame:${prefs.lang}`;

    els.movelistBodyEl.innerHTML = `
      <section class="pregame-manifesto">
        <div class="pregame-kicker-row">
          <span class="pregame-kicker">${escapeHtml(tr.pregameKicker)}</span>
          <span class="pregame-badge">${escapeHtml(tr.pregameBadge)}</span>
        </div>
        <h3 class="pregame-headline">${escapeHtml(tr.pregameHeadline)}</h3>
        <div class="pregame-copy">${paragraphsHtml}</div>
        <div class="pregame-sign">${escapeHtml(tr.pregameSignature)}</div>
      </section>

      <section class="pregame-setup">
        <div class="pregame-setup-head">
          <h4>${escapeHtml(tr.pregameSetupTitle)}</h4>
          <button type="button" id="rail-btn-all-settings" class="btn btn-ghost btn-xs">${escapeHtml(tr.pregameBtnAllSettings)}</button>
        </div>

        <div class="pregame-grid-2">
          <div class="pregame-field">
            <label for="rail-inp-p1">${escapeHtml(tr.lblPlayerName)}</label>
            <input id="rail-inp-p1" class="input-full pregame-input" type="text" maxlength="24" value="${escapeHtml(prefs.playerName)}" />
          </div>
          <div class="pregame-field">
            <label for="rail-inp-p2">${escapeHtml(tr.lblPartnerName)}</label>
            <input id="rail-inp-p2" class="input-full pregame-input" type="text" maxlength="24" value="${escapeHtml(prefs.partnerName)}" />
          </div>
        </div>

        <div class="pregame-field">
          <div class="pregame-label-row">
            <label for="rail-sel-preset">${escapeHtml(tr.lblKeyPreset)}</label>
            <button type="button" id="rail-btn-remap" class="btn btn-ghost btn-xs">${escapeHtml(tr.pregameBtnRemap)}</button>
          </div>
          <select id="rail-sel-preset" class="input-full pregame-select">${presetOptionsHtml}</select>
          <p class="pregame-note">${escapeHtml(tr.pregamePerGameHint)}</p>
        </div>

        <div class="pregame-grid-2">
          <div class="pregame-field">
            <label for="rail-sel-tts-provider">${escapeHtml(tr.lblTtsProvider)}</label>
            <select id="rail-sel-tts-provider" class="input-full pregame-select">
              <option value="gemini"${(prefs.ttsProvider || "gemini") === "gemini" ? " selected" : ""}>Gemini 3.8 TTS</option>
              <option value="browser"${prefs.ttsProvider === "browser" ? " selected" : ""}>${isRu ? "Браузер (Fallback)" : "Browser Speech"}</option>
            </select>
          </div>
          <div class="pregame-field">
            <label for="rail-sel-tts-voice">${escapeHtml(tr.lblTtsVoice)}</label>
            <select id="rail-sel-tts-voice" class="input-full pregame-select">${voiceOptionsHtml}</select>
          </div>
        </div>

        <div class="pregame-field">
          <label for="rail-sel-stt-mode">${escapeHtml(tr.lblSttMode)}</label>
          <select id="rail-sel-stt-mode" class="input-full pregame-select">
            <option value="auto"${(prefs.sttMode || "auto") === "auto" ? " selected" : ""}>Auto (Whisper → Gemini → Browser)</option>
            <option value="gemini"${prefs.sttMode === "gemini" ? " selected" : ""}>Gemini Flash STT</option>
            <option value="whisper"${prefs.sttMode === "whisper" ? " selected" : ""}>Local Whisper GPU</option>
            <option value="browser"${prefs.sttMode === "browser" ? " selected" : ""}>Browser Web Speech</option>
          </select>
        </div>

        <div class="pregame-btn-row">
          <button type="button" id="rail-btn-test-voice" class="btn btn-partner btn-xs">${escapeHtml(tr.btnTestVoice)}</button>
          <button type="button" id="rail-btn-warmup-stt" class="btn btn-ghost btn-xs">${escapeHtml(tr.btnWarmupStt)}</button>
        </div>

        <div class="pregame-checks">
          <label class="checkbox-row pregame-chk">
            <input type="checkbox" id="rail-chk-auto-join"${prefs.autoJoinP2 ? " checked" : ""} />
            <span>${escapeHtml(tr.chkAutoJoin)}</span>
          </label>
          <label class="checkbox-row pregame-chk">
            <input type="checkbox" id="rail-chk-stream-frames"${prefs.streamFrames ? " checked" : ""} />
            <span>${escapeHtml(tr.chkStreamFrames)}</span>
          </label>
          <label class="checkbox-row pregame-chk">
            <input type="checkbox" id="rail-chk-ring1"${prefs.ring1Tactics ? " checked" : ""} />
            <span>${isRu ? "Ring 1 Таламус (~170ms, бесплатный ключ)" : "Ring 1 Decision Thalamus (~170ms, Free Key)"}</span>
          </label>
        </div>

        <div class="pregame-status-strip">
          <div class="pregame-status-item">
            <span id="rail-bios-lbl" class="pregame-status-k">${escapeHtml(tr.pregameBiosLabel)}</span>
            <span id="rail-bios-status" class="pregame-status-v">—</span>
          </div>
          <div class="pregame-status-item">
            <span id="rail-ring1-lbl" class="pregame-status-k">${escapeHtml(tr.pregameRing1Label)}</span>
            <span id="rail-ring1-status" class="pregame-status-v">—</span>
          </div>
        </div>
      </section>
    `;

    updatePreGameStatusPills();

    document.getElementById("rail-inp-p1")?.addEventListener("input", (e) => {
      prefs.playerName = e.target.value.trim() || "Player 1";
      localStorage.setItem("arena_player_name", prefs.playerName);
      onSyncPartnerConfig?.();
      onSyncSettingsModal?.();
    });
    document.getElementById("rail-inp-p2")?.addEventListener("input", (e) => {
      prefs.partnerName = e.target.value.trim() || "Partner AI";
      localStorage.setItem("arena_partner_name", prefs.partnerName);
      onSyncPartnerConfig?.();
      onSyncSettingsModal?.();
    });
    document.getElementById("rail-sel-preset")?.addEventListener("change", (e) => {
      onSaveControlProfile?.({ preset: e.target.value, customKeys: null, scope: "global" });
      onSyncSettingsModal?.();
      renderKeyLegends();
    });
    document.getElementById("rail-sel-tts-provider")?.addEventListener("change", (e) => {
      prefs.ttsProvider = e.target.value;
      onVoiceConfigChange?.({ provider: prefs.ttsProvider });
      onSyncSettingsModal?.();
    });
    document.getElementById("rail-sel-tts-voice")?.addEventListener("change", (e) => {
      prefs.ttsVoice = e.target.value;
      onVoiceConfigChange?.({ ttsVoice: prefs.ttsVoice });
      onSyncSettingsModal?.();
    });
    document.getElementById("rail-sel-stt-mode")?.addEventListener("change", (e) => {
      prefs.sttMode = e.target.value;
      localStorage.setItem("arena_stt_mode", prefs.sttMode);
      onSyncSettingsModal?.();
    });
    document.getElementById("rail-chk-auto-join")?.addEventListener("change", (e) => {
      prefs.autoJoinP2 = e.target.checked;
      localStorage.setItem("arena_auto_join_p2", String(prefs.autoJoinP2));
      onSyncPartnerConfig?.();
      onSyncSettingsModal?.();
    });
    document.getElementById("rail-chk-stream-frames")?.addEventListener("change", (e) => {
      prefs.streamFrames = e.target.checked;
      localStorage.setItem("arena_stream_frames", String(prefs.streamFrames));
      onSyncSettingsModal?.();
    });
    document.getElementById("rail-chk-ring1")?.addEventListener("change", (e) => {
      prefs.ring1Tactics = e.target.checked;
      localStorage.setItem("arena_ring1_tactics", String(prefs.ring1Tactics));
      onSyncPartnerConfig?.();
      onSyncSettingsModal?.();
    });
    document.getElementById("rail-btn-remap")?.addEventListener("click", () => onOpenSettings?.("remap"));
    document.getElementById("rail-btn-all-settings")?.addEventListener("click", () => onOpenSettings?.("top"));
    document.getElementById("rail-btn-test-voice")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try { await onTestVoice?.(); } finally { btn.disabled = false; }
    });
    document.getElementById("rail-btn-warmup-stt")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try { await onWarmupStt?.(); } finally { btn.disabled = false; }
    });
  }

  function renderGameControlsGuide() {
    const romName = getRomName();
    const activeSystem = getActiveSystem();
    const labels = getActiveP1Labels(prefs.preset, prefs.customKeys);
    const extra = getActiveP1PsxExtraLabels(prefs.preset, prefs.customKeys, romName);
    const tr = getT();
    const guide = buildGameGuide({ romName, activeSystem, labels, extra, lang: prefs.lang, presetId: prefs.preset });

    if (els.movelistTitleEl) els.movelistTitleEl.textContent = guide.railTitle;
    if (els.btnMovelist) els.btnMovelist.textContent = tr.btnGuide;
    if (els.movesControlsEl) els.movesControlsEl.classList.add("hidden");

    const renderGroup = (group) => {
      const key = `guide_${guide.id}_${group.id}`;
      const isOpen = sectionOpen[key] !== false;
      const rowsHtml = group.items
        .map(
          (item) => `
          <div class="move-row">
            <div class="move-row-head">
              <span class="move-name">${item.name}</span>
              ${item.tag ? `<span class="finisher-tag ${item.tagCls || "tag-btn"}">${item.tag}</span>` : ""}
            </div>
            <span class="move-input">${item.input}</span>
          </div>`
        )
        .join("");

      return `
      <section class="move-group" data-group="${key}">
        <button type="button" class="move-group-toggle" data-group="${key}" aria-expanded="${isOpen}">
          <span class="move-group-chevron">${isOpen ? "▾" : "▸"}</span>
          <span class="move-group-label">${group.title}</span>
          <span class="move-group-count">${group.items.length}</span>
        </button>
        <div class="move-group-body${isOpen ? "" : " collapsed"}">
          <div class="moves-grid">${rowsHtml}</div>
        </div>
      </section>`;
    };

    els.movelistBodyEl.innerHTML = `
      <div class="fighter-head-row">
        <h3>${guide.headerName}</h3>
        <span class="fighter-live-pill p2">${guide.badge}</span>
      </div>
      ${guide.tip ? `<div class="fighter-tip">${guide.tip}</div>` : ""}
      ${guide.groups.map(renderGroup).join("")}
    `;
  }

  function renderMoveList() {
    const tr = getT();
    if (isPreGameMode()) {
      const nextKey = `pregame:${prefs.lang}`;
      if (lastRenderedMoveKey === nextKey && document.getElementById("rail-inp-p1")) {
        if (els.movelistTitleEl) els.movelistTitleEl.textContent = tr.pregameRailTitle;
        if (els.btnMovelist) els.btnMovelist.textContent = tr.btnBriefing;
        syncPreGameInputs();
        return;
      }
      renderPreGameBriefing();
      return;
    }
    if (!inFighterGuideMode()) {
      lastRenderedMoveKey = `guide:${getRomName()}:${prefs.lang}`;
      renderGameControlsGuide();
      return;
    }

    if (els.movelistTitleEl) els.movelistTitleEl.textContent = tr.movelistTitle;
    if (els.btnMovelist) els.btnMovelist.textContent = tr.btnMoves;
    if (els.movesControlsEl) els.movesControlsEl.classList.remove("hidden");

    const romName = getRomName();
    const { p1Id, p2Id } = getFighters();
    const labels = getActiveP1Labels(prefs.preset, prefs.customKeys);
    const isRu = prefs.lang === "ru";
    const roster = getRosterForRom(romName);
    const gameMode = isTekkenRom(romName) ? "tekken" : "mk";

    const f1Obj = findFighterByQuery(p1Id, romName) || roster[0];
    const f2Obj = p2Id ? findFighterByQuery(p2Id, romName) : null;
    const effectiveP1Id = f1Obj ? f1Obj.id : p1Id;
    if (f1Obj && f1Obj.id !== p1Id) setP1FighterId(f1Obj.id);

    if (els.tabMovesP1 && els.tabMovesP2) {
      const f1Short = f1Obj ? (isRu ? f1Obj.ru : f1Obj.name) : "";
      const f2Short = f2Obj ? (isRu ? f2Obj.ru : f2Obj.name) : "—";
      els.tabMovesP1.textContent = `1P: ${f1Short}`;
      els.tabMovesP2.textContent = `2P: ${f2Short}`;
      els.tabMovesP1.classList.toggle("active", activeMovesSide === "p1");
      els.tabMovesP2.classList.toggle("active", activeMovesSide === "p2");
      els.tabMovesP2.classList.add("side-p2");
    }

    const currentId = activeMovesSide === "p1" ? effectiveP1Id : p2Id;
    const fighter = roster.find((f) => f.id === currentId) || (activeMovesSide === "p1" ? roster[0] : null);

    if (els.selRailFighter) {
      els.selRailFighter.innerHTML =
        (activeMovesSide === "p2" && !fighter ? `<option value="">— ${prefs.partnerName} (2P) —</option>` : "") +
        roster
          .map((f) => {
            const selected = fighter && f.id === fighter.id ? " selected" : "";
            const label = isRu ? `${f.ru} (${f.name})` : f.name;
            return `<option value="${f.id}"${selected}>${label}</option>`;
          })
          .join("");
    }

    if (!fighter) {
      els.movelistBodyEl.innerHTML = `<div class="feed-empty">${tr.movesWaitingP2}</div>`;
      return;
    }

    const isP1 = activeMovesSide === "p1";
    const tip = isRu ? fighter.tipRu : fighter.tipEn;
    const renderRows = (items, groupId) =>
      `<div class="moves-grid">${(items || [])
        .map((m) => {
          const tagMeta = groupId === "finishers" && m.kind ? FINISHER_TAGS[m.kind] : null;
          const tagHtml = tagMeta
            ? `<span class="finisher-tag ${tagMeta.cls}">${isRu ? tagMeta.ru : tagMeta.en}</span>`
            : "";
          return `
        <div class="move-row${groupId === "finishers" ? " move-row-finisher" : ""}">
          <div class="move-row-head">
            <span class="move-name">${isRu ? m.nameRu : m.nameEn}</span>
            ${tagHtml}
          </div>
          <span class="move-input">${formatMoveForPlayer(m.input, labels, { isP1, gameMode })}</span>
        </div>`;
        })
        .join("")}</div>`;

    const renderGroup = (groupId, title, items) => {
      if (!items || !items.length) return "";
      const isOpen = sectionOpen[groupId] !== false;
      return `
      <section class="move-group" data-group="${groupId}">
        <button type="button" class="move-group-toggle" data-group="${groupId}" aria-expanded="${isOpen}">
          <span class="move-group-chevron">${isOpen ? "▾" : "▸"}</span>
          <span class="move-group-label">${title}</span>
          <span class="move-group-count">${items.length}</span>
        </button>
        <div class="move-group-body${isOpen ? "" : " collapsed"}">
          ${renderRows(items, groupId)}
        </div>
      </section>`;
    };

    const liveBadge = getLiveSynced()
      ? `<span class="fighter-live-pill${isP1 ? "" : " p2"}">${tr.movesLiveSync} ${isP1 ? "1P" : "2P"}</span>`
      : `<span class="fighter-live-pill${isP1 ? "" : " p2"}">${isP1 ? "1P" : "2P"}</span>`;

    const nextRenderKey = `${activeMovesSide}:${fighter.id}`;
    const fighterChanged = nextRenderKey !== lastRenderedMoveKey;
    lastRenderedMoveKey = nextRenderKey;

    els.movelistBodyEl.innerHTML = `
      <div class="fighter-head-row">
        <h3>${isRu ? `${fighter.ru} (${fighter.name})` : fighter.name}</h3>
        ${liveBadge}
      </div>
      ${tip ? `<div class="fighter-tip">${tip}</div>` : ""}
      ${renderGroup("specials", tr.specials, fighter.specials)}
      ${renderGroup("combos", tr.combos, fighter.combos)}
      ${renderGroup("finishers", tr.finishers, fighter.finishers)}
    `;
    if (fighterChanged) {
      els.movelistBodyEl.scrollTop = 0;
    }
  }

  function toggleRail() {
    if (!els.leftMovesRail) return;
    const isNarrow = window.innerWidth <= 1280;
    if (isNarrow) {
      els.leftMovesRail.classList.remove("hidden");
      els.leftMovesRail.classList.toggle("force-open");
      els.btnMovelist?.classList.toggle("active", els.leftMovesRail.classList.contains("force-open"));
    } else {
      els.leftMovesRail.classList.remove("force-open");
      els.leftMovesRail.classList.toggle("hidden");
      els.btnMovelist?.classList.toggle("active", !els.leftMovesRail.classList.contains("hidden"));
    }
    onFocusCanvas?.();
  }

  function closeRail() {
    if (!els.leftMovesRail) return;
    els.leftMovesRail.classList.remove("force-open");
    els.leftMovesRail.classList.add("hidden");
    els.btnMovelist?.classList.remove("active");
    onFocusCanvas?.();
  }

  function bindEvents() {
    els.btnMovelist?.addEventListener("click", toggleRail);
    els.btnCloseMovelist?.addEventListener("click", closeRail);
    els.tabMovesP1?.addEventListener("click", () => {
      activeMovesSide = "p1";
      renderMoveList();
      els.tabMovesP1.blur();
      onFocusCanvas?.();
    });
    els.tabMovesP2?.addEventListener("click", () => {
      activeMovesSide = "p2";
      renderMoveList();
      els.tabMovesP2.blur();
      onFocusCanvas?.();
    });
    els.selRailFighter?.addEventListener("change", (e) => {
      const fid = e.target.value;
      if (fid) onManualFighterChange?.(activeMovesSide, fid);
      e.target.blur();
      onFocusCanvas?.();
    });
    els.movelistBodyEl?.addEventListener("click", (e) => {
      const btn = e.target.closest(".move-group-toggle");
      if (!btn) return;
      const group = btn.dataset.group;
      if (!group) return;
      sectionOpen[group] = !(sectionOpen[group] !== false);
      saveSectionState();
      const expanded = sectionOpen[group] !== false;
      btn.setAttribute("aria-expanded", String(expanded));
      const chev = btn.querySelector(".move-group-chevron");
      if (chev) chev.textContent = expanded ? "▾" : "▸";
      const body = btn.parentElement?.querySelector(".move-group-body");
      if (body) body.classList.toggle("collapsed", !expanded);
      btn.blur();
      onFocusCanvas?.();
    });
  }

  return {
    updateHudFighterLabels,
    renderKeyLegends,
    renderMoveList,
    syncPreGameInputs,
    setPreGameServerStatus,
    toggleRail,
    closeRail,
    bindEvents
  };
}
