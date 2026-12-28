// Universal Game-Agnostic Role-Scoped Body Schema & Live Finger Sheet Engine (v38.2)
// Splits what each subagent receives by cognitive role:
//   - role="fast" (Tier 1 Fast Sensory): ultra-lean finger map + instant reflex commands (drop, guard, pause,
//     resume, finisher, START, stance, pick) — ZERO heavy combo tables or engram essays!
//   - role="deep" (Tier 2 Prefrontal): full tactical finger map + live P2 & P1 character specials/combos/finishers
//     (auto-loaded from public/js/movelists.js in fighting games, or active RAM map fields in co-op/freehand!).
// Auto-syncs `live_state/ACTIVE_BODY_FAST.md`, `live_state/ACTIVE_BODY_DEEP.md`, `live_state/ACTIVE_BODY.md`,
// and the delimited `LIVE_BODY` block in `.agents/AGENTS.md` whenever ROM/mode/fighter/engram/RAM-map changes.

const fs = require("fs");
const path = require("path");

const LIVE_BODY_START = "<!-- LIVE_BODY_START -->";
const LIVE_BODY_END = "<!-- LIVE_BODY_END -->";

let _movelistsMod = null;
function loadMovelistsSafe() {
  if (_movelistsMod !== null) return _movelistsMod;
  try {
    _movelistsMod = require(path.join(__dirname, "..", "public", "js", "movelists.js"));
  } catch {
    _movelistsMod = {};
  }
  return _movelistsMod;
}

function extractFighterMoveSheet(fighterId, romName = "") {
  if (!fighterId) return null;
  const mod = loadMovelistsSafe();
  if (typeof mod?.findFighterByQuery !== "function") return null;
  try {
    const f = mod.findFighterByQuery(fighterId, romName || "");
    if (!f) return null;
    return {
      id: f.id,
      name: f.name,
      ru: f.ru || f.name,
      specials: (f.specials || []).map((m) => ({
        key: m.key || null,
        name: m.nameEn || m.nameRu || "",
        input: m.input || ""
      })),
      combos: (f.combos || []).map((m) => ({
        name: m.nameEn || m.nameRu || "",
        input: m.input || ""
      })),
      finishers: (f.finishers || []).map((m) => ({
        kind: m.kind || "fatality",
        name: m.nameEn || m.nameRu || "",
        range: m.range || "any",
        input: m.input || ""
      }))
    };
  } catch {
    return null;
  }
}

function detectGameProfile(romName = "", system = "md", sessionMode = "fighting_2p", activeRamMap = null) {
  const rom = String(romName || "").trim();
  const low = rom.toLowerCase();
  const isPsx = String(system || "").toLowerCase() === "psx";
  const isFighting = sessionMode === "fighting_2p" || sessionMode === "tower_solo";

  if (activeRamMap && activeRamMap.controls && typeof activeRamMap.controls === "object") {
    return {
      id: `custom_${activeRamMap.name || "ram_map"}`.toLowerCase().replace(/[^a-z0-9_]+/g, "_"),
      label: activeRamMap.name || rom || "Custom Game",
      genre: isFighting ? "fighting" : sessionMode,
      fingerMap: { ...activeRamMap.controls },
      notes: activeRamMap.notes || null
    };
  }

  if (/mortal[\s._-]*kombat|trilogy|\bumkt\b|\bumk3\b|\bmk[1-4]\b/i.test(low)) {
    return {
      id: isPsx ? "psx_mk" : "md_mk",
      label: rom || "Mortal Kombat",
      genre: "fighting",
      fingerMap: isPsx
        ? {
            DPAD: "Move / Jump / Crouch (facing-aware FWD/BACK in policies)",
            HP: "Square — High Punch (DOWN+HP = Uppercut)",
            LP: "Cross — Low Punch (Close LP = Throw)",
            HK: "Triangle — High Kick",
            LK: "Circle — Low Kick (BACK+LK = Sweep)",
            BLK: "L1 — Block (DOWN+BLK = Crouch Block)",
            RUN: "L2 — Run / Sprint",
            START: "Join 2P / Confirm (220ms hold)"
          }
        : {
            DPAD: "Move / Jump / Crouch",
            HP: "X — High Punch",
            LP: "A — Low Punch",
            HK: "Z — High Kick",
            LK: "C — Low Kick",
            BLK: "B — Block",
            RUN: "Y — Run",
            START: "Join 2P / Confirm"
          },
      notes: "2D 6-button fighting game with specials, dial-a-combos, and FINISH HIM finishers."
    };
  }

  if (/tekken/i.test(low)) {
    return {
      id: "psx_tekken",
      label: rom || "Tekken",
      genre: "fighting",
      fingerMap: {
        DPAD: "Move / Sidestep / Crouch",
        HP: "Square (1) — Left Punch",
        LP: "Triangle (2) — Right Punch",
        LK: "Cross (3) — Left Kick",
        HK: "Circle (4) — Right Kick",
        BLK: "L1 — Guard/Tag",
        START: "Join / Pause"
      },
      notes: "3D 4-limb fighter (1/2/3/4); no MK Finishers."
    };
  }

  if (/metal[\s._-]*slug/i.test(low)) {
    return {
      id: "psx_metal_slug",
      label: rom || "Metal Slug",
      genre: "run_and_gun",
      fingerMap: {
        DPAD: "Run Left/Right, Aim Up (UP), Crouch (DOWN)",
        SQUARE: "Shoot / Primary Weapon (UP+SQUARE = Shoot Up)",
        CROSS: "Jump",
        CIRCLE: "Throw Grenade",
        START: "Join Co-op 2P / Pause"
      },
      notes: "2P side-scrolling run-and-gun co-op. Use `pad hold/press/seq` or a co-op wingman policy."
    };
  }

  if (/diablo/i.test(low)) {
    return {
      id: "psx_diablo",
      label: rom || "PS1 Diablo",
      genre: "action_rpg",
      fingerMap: {
        DPAD: "8-way Move / Navigate Menus",
        CROSS: "Attack / Interact / Confirm",
        CIRCLE: "Cast Active Spell",
        SQUARE: "Use Quick-Belt Potion",
        TRIANGLE: "Open Inventory / Cancel",
        L1: "Cycle Belt / Quick Action",
        R1: "Cycle Spell / Quick Action",
        START: "Pause / Options",
        SELECT: "Toggle Automap"
      },
      notes: "2P shared-screen Action RPG. Drive directly with `pad` + `snap` + RAM map."
    };
  }

  if (/streets[\s._-]*of[\s._-]*rage|bare[\s._-]*knuckle/i.test(low)) {
    return {
      id: "md_sor",
      label: rom || "Streets of Rage",
      genre: "beat_em_up",
      fingerMap: {
        DPAD: "8-way Walk (double-tap FWD = Blitz)",
        A: "Special Attack (uses HP)",
        B: "Attack / Grab / Pick Up",
        C: "Jump (Jump+B = Jump Kick)",
        START: "Join Co-op / Pause"
      },
      notes: "2P side-scrolling beat-'em-up co-op."
    };
  }

  if (/\btmnt\b|turtles/i.test(low)) {
    return {
      id: "md_tmnt",
      label: rom || "TMNT",
      genre: "beat_em_up",
      fingerMap: {
        DPAD: "8-way Move",
        B: "Attack",
        C: "Jump",
        A: "Special / Slide",
        START: "Join / Pause"
      },
      notes: "2P arcade co-op beat-'em-up."
    };
  }

  if (/contra/i.test(low)) {
    return {
      id: "md_contra",
      label: rom || "Contra",
      genre: "run_and_gun",
      fingerMap: {
        DPAD: "8-way Aim & Move",
        B: "Fire",
        C: "Jump / Slide (DOWN+C)",
        A: "Switch Weapon / Aim Lock",
        START: "Join / Pause"
      },
      notes: "2P run-and-gun co-op."
    };
  }

  if (isFighting) {
    return {
      id: isPsx ? "psx_fighting_generic" : "md_fighting_generic",
      label: rom || (isPsx ? "PS1 Fighting" : "Sega MD Fighting"),
      genre: "fighting",
      fingerMap: isPsx
        ? {
            DPAD: "Move / Jump / Crouch",
            SQUARE: "HP",
            CROSS: "LP / Confirm",
            TRIANGLE: "HK",
            CIRCLE: "LK",
            L1: "BLK / Guard",
            L2: "RUN / Dash",
            START: "Join / Pause"
          }
        : {
            DPAD: "Move / Jump / Crouch",
            A: "LP",
            B: "BLK",
            C: "LK",
            X: "HP",
            Y: "RUN",
            Z: "HK",
            START: "Join / Pause"
          },
      notes: "Generic fighting layout."
    };
  }

  return {
    id: isPsx ? "psx_freehand_generic" : "md_freehand_generic",
    label: rom || (isPsx ? "PlayStation 1" : "Sega Mega Drive"),
    genre: sessionMode || "freehand",
    fingerMap: isPsx
      ? {
          DPAD: "UP, DOWN, LEFT, RIGHT",
          FACE: "CROSS, CIRCLE, SQUARE, TRIANGLE",
          SHOULDERS: "L1, R1, L2, R2",
          SYSTEM: "START, SELECT"
        }
      : {
          DPAD: "UP, DOWN, LEFT, RIGHT",
          FACE: "A, B, C, X, Y, Z",
          SYSTEM: "START, MODE"
        },
    notes: "Universal 14-button P2 RetroPad."
  };
}

function buildBodySnapshot({
  latestState = {},
  latestTelemetry = {},
  agreements = null,
  activeRamMap = null,
  activePolicy = null,
  mirrorSnapshot = null,
  selfFlags = null,
  wsClients = 0,
  lastCommandStatus = null,
  role = "deep"
} = {}) {
  const isFast = role === "fast" || role === "fast_pilot";
  const system = latestState.system || "md";
  const romName = latestState.romName || null;
  const sessionMode = latestState.sessionMode || "fighting_2p";
  const isFighting = sessionMode === "fighting_2p" || sessionMode === "tower_solo";
  const profile = detectGameProfile(romName, system, sessionMode, activeRamMap);
  const rawBody = latestState.bodyState && typeof latestState.bodyState === "object" ? latestState.bodyState : {};
  const pol = latestState.policy || (activePolicy ? { active: true, name: activePolicy.name, stance: activePolicy.stance, stances: activePolicy.stances } : null);
  const holdActive = Boolean(agreements?.holdStill?.active || latestState.holdStillActive);
  const holdGuard = Boolean(agreements?.holdStill?.guard);

  let handsState = "idle";
  if (wsClients === 0 || !latestState.connected) {
    handsState = "disconnected";
  } else if (latestState.paused) {
    handsState = "paused";
  } else if (latestState.partnerEnabled === false) {
    handsState = "disabled";
  } else if (holdActive) {
    handsState = holdGuard ? "hands_off_guard" : "hands_off";
  } else if (isFighting && latestState.ramActive && latestState.p2Human === false) {
    handsState = "spectating_cpu";
  } else if (isFighting && !latestState.inMatch) {
    handsState = "menu";
  } else if (pol?.active && !pol?.disabledByErrors) {
    handsState = isFighting ? "fighting_engram" : "coop_engram";
  } else {
    handsState = isFighting ? "fighting_reflex" : "manual_pad";
  }

  let activeDriver = "none";
  const mirrorState = latestState.mirror && typeof latestState.mirror === "object" ? latestState.mirror : null;
  const mirrorImitating =
    isFighting &&
    mirrorState?.mode === "imitate" &&
    Number(mirrorState?.rounds || mirrorSnapshot?.totalRoundsObserved || 0) > 0;
  if (handsState === "paused") activeDriver = "emulator_paused";
  else if (handsState === "hands_off" || handsState === "hands_off_guard") activeDriver = "controller_on_couch";
  else if (handsState === "disconnected") activeDriver = "no_browser_ws";
  else if (handsState === "disabled") activeDriver = "p2_port_off";
  else if (handsState === "spectating_cpu") activeDriver = "cpu_took_p2_press_START";
  else if (mirrorImitating) {
    activeDriver = `mirror:imitate(${mirrorState.fighter || latestState.p2Fighter || "global"})`;
  } else if (pol?.active && !pol?.disabledByErrors) {
    activeDriver = `engram:${pol.name || "policy"}${pol.stance ? ` (${pol.stance})` : ""}`;
  } else if (isFighting && mirrorState?.mode === "blend" && Number(mirrorState?.rounds || 0) > 0) {
    activeDriver = `mirror:blend(${mirrorState.fighter || latestState.p2Fighter || "global"})`;
  } else if (isFighting) {
    activeDriver = `reflex:${latestState.tactic || "adaptive"}`;
  } else {
    activeDriver = "direct_retropad";
  }

  // Fast reflex actions — lean, direct, zero engram/combo bloat!
  const fastActions = isFighting
    ? [
        "act --hands drop (put P2 controller down indefinitely; note: in-game round timer still ticks)",
        "act --hands guard (stand still in full block)",
        "act --hands pause (freeze emulator + round timer immediately)",
        "act --hands resume (pick controller up & unpause)",
        "act --hands keep (talk / banter without changing hands)",
        "act --hands keep --pad-press START (join 2P if CPU took over — 220ms hold)",
        "act --hands keep --finisher [fatality|brutality|friendship|babality|animality|stage|auto]",
        "act --hands keep --no-finishers|--no-specials|--no-throws|--no-sweeps|--no-block|--no-attack",
        "act --hands keep --pick <fighter> [--pause-on-round] --and-poll fast (RAM BFS pick on CHAR_SELECT; --pause-on-round pauses on load for engram authoring)"
      ]
    : [
        "act --hands drop (release all P2 buttons & pause co-op driver)",
        "act --hands pause (pause emulator immediately)",
        "act --hands resume (resume / unpause)",
        "act --hands keep --pad-press|--pad-hold|--pad-release <BTNS> (direct console buttons)",
        "act --hands keep --no-attack (hold fire in co-op)"
      ];

  if (isFighting && pol?.active && Array.isArray(pol.stances) && pol.stances.length > 0) {
    fastActions.push(`act --hands keep --stance <${pol.stances.join("|")}> (<5ms stance flip)`);
  }
  if (isFighting) {
    fastActions.push(`mirror mode <off|blend|imitate> (live player-style imitation; now: ${mirrorSnapshot?.mode || "blend"})`);
  }

  const base = {
    role: isFast ? "fast" : "deep",
    game: romName || "No ROM loaded",
    console: system,
    sessionMode,
    gameProfile: profile.id,
    handsState,
    activeDriver,
    buttonsHeldNow: Array.isArray(rawBody.heldButtons) ? rawBody.heldButtons : [],
    lastMove: rawBody.lastMove || latestTelemetry.p2LastMove || null,
    macroBusy: Boolean(rawBody.macroBusy),
    finisherInFlight: Boolean(rawBody.finisherInFlight),
    p2Hitstun: Boolean(rawBody.p2Hitstun),
    p2Airborne: Boolean(rawBody.p2Airborne),
    dmgDealtLast2s: isFighting ? Number(rawBody.dmgDealtLast2s ?? latestTelemetry.p1DmgTaken3s ?? 0) : null,
    dmgTakenLast2s: isFighting ? Number(rawBody.dmgTakenLast2s ?? latestTelemetry.p2DmgTaken3s ?? 0) : null,
    fingerMap: profile.fingerMap,
    instantActions: fastActions,
    selfFlags: selfFlags || null,
    lastPolicyError: pol?.lastError || (pol?.disabledByErrors ? "Policy disabled after 5 consecutive runtime errors" : null),
    lastCommand: lastCommandStatus || null
  };

  if (isFast) {
    base.cannotDoInstantly = isFighting
      ? "Custom move-only rules / rewriting JS engrams -> say honestly or escalate to deep reasoning (--triage escalate)."
      : "Autonomous co-op loops / RAM discovery -> escalate to deep reasoning (--triage escalate).";
    return base;
  }

  // Deep Strategic (Prefrontal): full character moves/combos/finishers + RAM map fields + authoring boundaries!
  base.requiresEngramRewrite = isFighting
    ? [
        "Arbitrary move-only constraints not in agree flags (e.g. 'only uppercuts' / 'only jump kicks' — pause or rewrite between rounds)",
        "Custom multi-hit combo chains not already in the active fighter engram"
      ]
    : [
        "Continuous autonomous co-op wingman routines (follow P1, cover fire, dodge loop — author via `policy`)"
      ];
  base.cannotDoPhysically = isFighting
    ? [
        "Fatality outside FINISH HIM (Round 1 or non-clinching round)",
        "Interrupting mid-hitstun or airborne recovery frames"
      ]
    : [
        "Fighting-only commands (pick, finisher, stance) do not apply in co-op/freehand",
        "Continuous pixel vision without calling `snap` or loading a `ram-map`"
      ];

  if (isFighting) {
    if (Array.isArray(latestState.p2AvailableSpecials) && latestState.p2AvailableSpecials.length > 0) {
      base.p2SpecialsNow = latestState.p2AvailableSpecials;
    }
    const p2Sheet = extractFighterMoveSheet(latestState.p2Fighter, romName);
    const p1Sheet = extractFighterMoveSheet(latestState.p1Fighter || latestState.p1FighterHint, romName);
    if (p2Sheet) base.p2MoveSheet = p2Sheet;
    if (p1Sheet) base.p1MoveSheet = p1Sheet;
    if (mirrorSnapshot) {
      base.playerMirror = {
        mode: mirrorSnapshot.mode || "blend",
        totalRoundsObserved: Number(mirrorSnapshot.totalRoundsObserved || 0),
        p2Summary: mirrorSnapshot.p2Playbook?.summary || null,
        p2Source: mirrorSnapshot.p2Playbook?.source || null,
        p1Summary: mirrorSnapshot.p1Playbook?.summary || null,
        globalSummary: mirrorSnapshot.global?.summary || null
      };
    }
  }
  if (activeRamMap) {
    base.ramMapActive = activeRamMap.name || "Custom RAM Map";
    base.ramMapFields = Object.keys(activeRamMap.fields || {});
  }
  return base;
}

function formatSelfFlagsLines(sf) {
  if (!sf || typeof sf !== "object") return [];
  const out = [];
  const parts = [
    `timerTickingNow=${sf.timerTickingNow ? `YES(${sf.timerScreen || "?"})` : "no"}`,
    `paused=${sf.paused ? `YES(by:${sf.pauseSource || "?"})` : "no"}`,
    `thinking=${sf.thinking ? `YES(${sf.thinkingReason || "busy"}, ${sf.thinkingAgeSec || 0}s)` : "no"}`,
    `prefrontalBusy=${sf.prefrontalBusy ? `YES(${sf.prefrontalBusySec || 0}s)` : "no"}`
  ];
  if (sf.startFailuresStreak || sf.pickFailuresStreak || sf.unpauseWithoutJoinStreak) {
    parts.push(
      `faultStreaks(start:${sf.startFailuresStreak || 0}, pick:${sf.pickFailuresStreak || 0}, unpauseTimeout:${sf.unpauseWithoutJoinStreak || 0})`
    );
  }
  out.push(`- **Self-Governance Flags:** ${parts.join(" | ")}`);
  if (Array.isArray(sf.warnings) && sf.warnings.length > 0) {
    for (const w of sf.warnings) out.push(`  - ⚠️ ${w}`);
  }
  return out;
}

function renderFastBodyMarkdown(body) {
  const lines = [
    `## ⚡ Active Fast-Reflex Body (${body.game} | ${body.console} | ${body.sessionMode})`,
    `- **Hands Now:** \`${body.handsState}\` | **Driver:** \`${body.activeDriver}\``,
    ...formatSelfFlagsLines(body.selfFlags),
    `- **Buttons (\`fingerMap\`):** ${Object.entries(body.fingerMap || {}).map(([k, v]) => `\`${k}\`=${v.split(" — ")[0]}`).join(" · ")}`,
    `- **Fast Reflex Actions (ONE atomic \`arena_cli.mjs act\` call — add \`--felt\`/\`--moment\` to keep shared memory alive!):**`
  ];
  for (const act of body.instantActions || []) {
    lines.push(`  - \`${act}\``);
  }
  if (body.cannotDoInstantly) {
    lines.push(`- **Escalate / Say "не могу с ходу":** ${body.cannotDoInstantly}`);
  }
  return lines.join("\n");
}

function formatMoveSheetLines(label, sheet) {
  if (!sheet) return [];
  const out = [`### ${label}: ${sheet.name} (${sheet.ru})`];
  if (sheet.specials?.length) {
    out.push(`- **Specials:** ${sheet.specials.map((m) => `${m.name} [\`${m.input}\`${m.key ? ` / key:${m.key}` : ""}]`).join("; ")}`);
  }
  if (sheet.combos?.length) {
    out.push(`- **Combos:** ${sheet.combos.map((m) => `${m.name} [\`${m.input}\`]`).join("; ")}`);
  }
  if (sheet.finishers?.length) {
    out.push(`- **Finishers:** ${sheet.finishers.map((m) => `${m.kind}:${m.name} (${m.range}) [\`${m.input}\`]`).join("; ")}`);
  }
  return out;
}

function renderDeepBodyMarkdown(body) {
  const lines = [
    `## 🧠 Active Strategic Body & Move/Combo Sheet (${body.game} | ${body.console} | ${body.sessionMode})`,
    `- **Hands Now:** \`${body.handsState}\` | **Driver:** \`${body.activeDriver}\` | **Profile:** \`${body.gameProfile}\``,
    ...formatSelfFlagsLines(body.selfFlags),
    `- **Finger Map:**`
  ];
  for (const [k, v] of Object.entries(body.fingerMap || {})) {
    lines.push(`  - \`${k}\`: ${v}`);
  }
  if (body.p2MoveSheet) {
    lines.push(...formatMoveSheetLines("My Current Fighter (2P)", body.p2MoveSheet));
  }
  if (body.p1MoveSheet) {
    lines.push(...formatMoveSheetLines("Opponent Fighter (1P)", body.p1MoveSheet));
  }
  if (body.playerMirror) {
    lines.push(`### Player Mirror (Observational Learning — mode: \`${body.playerMirror.mode}\`, observed: ${body.playerMirror.totalRoundsObserved}r)`);
    if (body.playerMirror.p2Summary) {
      lines.push(`- **How P1 plays MY fighter (2P, ${body.playerMirror.p2Source || "learned"}):** ${body.playerMirror.p2Summary}`);
    }
    if (body.playerMirror.p1Summary) {
      lines.push(`- **How P1 plays THEIR fighter (1P):** ${body.playerMirror.p1Summary}`);
    }
    if (!body.playerMirror.p2Summary && body.playerMirror.globalSummary) {
      lines.push(`- **P1 Global Fighting Style:** ${body.playerMirror.globalSummary}`);
    }
    lines.push(`- **Full Behavioral Dossier:** \`live_state/PLAYER_MIRROR_DOSSIER.md\` (copy style into engrams or run \`mirror mode imitate\` / \`mirror synth <fighter> --save --apply\`)`);
  }
  if (body.ramMapActive) {
    lines.push(`- **Active RAM Map:** \`${body.ramMapActive}\` (fields: ${(body.ramMapFields || []).join(", ") || "none"})`);
  }
  lines.push(`- **Instant Actions:**`);
  for (const act of body.instantActions || []) {
    lines.push(`  - \`${act}\``);
  }
  lines.push(`- **Requires Engram Rewrite / Cannot Do Physically:**`);
  for (const item of [...(body.requiresEngramRewrite || []), ...(body.cannotDoPhysically || [])]) {
    lines.push(`  - ${item}`);
  }
  return lines.join("\n");
}

function renderActiveBodyMarkdown(body) {
  return body?.role === "fast" ? renderFastBodyMarkdown(body) : renderDeepBodyMarkdown(body);
}

function getBodyDocSignature(body) {
  return JSON.stringify({
    game: body.game,
    console: body.console,
    sessionMode: body.sessionMode,
    gameProfile: body.gameProfile,
    activeDriver: body.activeDriver,
    fingerMap: body.fingerMap,
    p2Id: body.p2MoveSheet?.id || null,
    p1Id: body.p1MoveSheet?.id || null,
    mirrorMode: body.playerMirror?.mode || null,
    mirrorRounds: body.playerMirror?.totalRoundsObserved || 0,
    ramMapActive: body.ramMapActive || null
  });
}

function writeAtomic(filePath, content) {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = filePath + ".tmp";
    fs.writeFileSync(tmp, content, "utf8");
    fs.renameSync(tmp, filePath);
  } catch {
    // Non-fatal
  }
}

function syncActiveBodyDocs({ liveDir, agentsMdPath = null, fastSnap, deepSnap, isIsolatedProfile = false } = {}) {
  const fastMd = renderFastBodyMarkdown(fastSnap || deepSnap);
  const deepMd = renderDeepBodyMarkdown(deepSnap || fastSnap);

  if (liveDir) {
    writeAtomic(path.join(liveDir, "ACTIVE_BODY_FAST.md"), `${fastMd}\n`);
    writeAtomic(path.join(liveDir, "ACTIVE_BODY_DEEP.md"), `${deepMd}\n`);
    writeAtomic(path.join(liveDir, "ACTIVE_BODY.md"), `# Active Game Body Schema\n\n${deepMd}\n`);
  }

  // Keep `.agents/AGENTS.md` cleanly synced with compact active game card (detailed role packets go via hook + liveNow.body)
  if (!isIsolatedProfile && agentsMdPath && deepSnap?.game && deepSnap.game !== "No ROM loaded") {
    try {
      if (fs.existsSync(agentsMdPath)) {
        const current = fs.readFileSync(agentsMdPath, "utf8");
        const compactAgentCard = [
          `## Active Game Body & Finger Schema (Auto-Synced)`,
          `- **Game:** \`${deepSnap.game}\` (\`${deepSnap.console}\` | mode: \`${deepSnap.sessionMode}\` | profile: \`${deepSnap.gameProfile}\`)`,
          `- **Active Driver:** \`${deepSnap.activeDriver}\` | **Hands:** \`${deepSnap.handsState}\``,
          `- **Finger Map:** ${Object.entries(deepSnap.fingerMap || {}).map(([k, v]) => `\`${k}\`=${v}`).join(" | ")}`,
          deepSnap.p2MoveSheet ? `- **2P Fighter:** ${deepSnap.p2MoveSheet.name} (full combos in \`live_state/ACTIVE_BODY_DEEP.md\` & \`liveNow.body.p2MoveSheet\`)` : null,
          `- **Role-Scoped Sheets:** Tier 1 Fast uses \`live_state/ACTIVE_BODY_FAST.md\` (no combo bloat); Tier 2 Deep uses \`live_state/ACTIVE_BODY_DEEP.md\` (full combos & RAM maps).`
        ].filter(Boolean).join("\n");
        const block = `${LIVE_BODY_START}\n${compactAgentCard}\n${LIVE_BODY_END}`;
        let updated;
        const startIdx = current.indexOf(LIVE_BODY_START);
        const endIdx = current.indexOf(LIVE_BODY_END);
        if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
          updated = current.slice(0, startIdx) + block + current.slice(endIdx + LIVE_BODY_END.length);
        } else {
          updated = current.trimEnd() + "\n\n" + block + "\n";
        }
        if (updated !== current) {
          writeAtomic(agentsMdPath, updated);
        }
      }
    } catch {
      // Non-fatal
    }
  }
  return { fastMd, deepMd };
}

module.exports = {
  LIVE_BODY_START,
  LIVE_BODY_END,
  extractFighterMoveSheet,
  detectGameProfile,
  buildBodySnapshot,
  renderFastBodyMarkdown,
  renderDeepBodyMarkdown,
  renderActiveBodyMarkdown,
  getBodyDocSignature,
  syncActiveBodyDocs
};
