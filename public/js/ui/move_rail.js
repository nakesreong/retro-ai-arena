// Dynamic Game-Aware Left Guide Rail, Key Legend Strip & HUD Fighter Labels UI Module
// Automatically switches between:
//   - Fighting Games (MK / Tekken): 1P/2P Fighter Moves, Combos & Finishers
//   - Non-Fighting Games (Diablo PS1, Metal Slug X, Resident Evil 2, Generic PS1/MD): Live Keybind Control Guide

import { getButtonSubLabels, getActiveP1Labels, getActiveP1PsxExtraLabels } from "../consoles.js";
import { getRosterForRom, findFighterByQuery, isTekkenRom, formatMoveForPlayer } from "../movelists.js";
import { isFighterGuideRom, buildGameGuide } from "../game_guides.js";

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
  onManualFighterChange
}) {
  let activeMovesSide = "p1";
  let lastRenderedMoveKey = null;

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

  function inFighterGuideMode() {
    return isFighterGuideRom(getRomName(), getSessionMode?.() || "fighting_2p");
  }

  function updateHudFighterLabels() {
    const romName = getRomName();
    if (!inFighterGuideMode()) {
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

    if (!inFighterGuideMode()) {
      const guide = buildGameGuide({ romName, activeSystem, labels: L, extra, lang: prefs.lang });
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
    if (els.quickLegendEl) els.quickLegendEl.innerHTML = html;
    if (els.kbdStripEl) {
      els.kbdStripEl.innerHTML = html + `<span class="kbd-pill">${tr.saveLabel}: <strong>F5 / F8</strong></span>`;
    }
  }

  function renderGameControlsGuide() {
    const romName = getRomName();
    const activeSystem = getActiveSystem();
    const labels = getActiveP1Labels(prefs.preset, prefs.customKeys);
    const extra = getActiveP1PsxExtraLabels(prefs.preset, prefs.customKeys, romName);
    const tr = getT();
    const guide = buildGameGuide({ romName, activeSystem, labels, extra, lang: prefs.lang });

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
    if (!inFighterGuideMode()) {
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
    toggleRail,
    closeRail,
    bindEvents
  };
}
