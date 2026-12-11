// Left Move Guide Rail, Key Legend Strip & HUD Fighter Labels UI Module

import { getButtonSubLabels, getActiveP1Labels } from "../consoles.js";
import { getRosterForRom, findFighterByQuery, isTekkenRom, formatMoveForPlayer } from "../movelists.js";

export function createMoveRail({
  prefs,
  els,
  getT,
  getActiveSystem,
  getRomName,
  getFighters,
  setP1FighterId,
  getLiveSynced,
  onFocusCanvas,
  onManualFighterChange
}) {
  let activeMovesSide = "p1";

  function updateHudFighterLabels() {
    const romName = getRomName();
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
    const sub = getButtonSubLabels(activeSystem, romName);
    const tekken = activeSystem === "psx" && isTekkenRom(romName);
    const isRu = prefs.lang === "ru";
    const tr = getT();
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

  function renderMoveList() {
    const romName = getRomName();
    const { p1Id, p2Id } = getFighters();
    const labels = getActiveP1Labels(prefs.preset, prefs.customKeys);
    const isRu = prefs.lang === "ru";
    const tr = getT();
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

    const liveBadge = getLiveSynced()
      ? `<span class="fighter-live-pill${isP1 ? "" : " p2"}">${tr.movesLiveSync} ${isP1 ? "1P" : "2P"}</span>`
      : `<span class="fighter-live-pill${isP1 ? "" : " p2"}">${isP1 ? "1P" : "2P"}</span>`;

    els.movelistBodyEl.innerHTML = `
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
