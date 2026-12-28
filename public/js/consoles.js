// Console profiles, custom keybind remapping & dynamic collision-free Player 2 key allocation
// Supports Sega Mega Drive / Genesis (genesis_plus_gx) AND PlayStation 1 (pcsx_rearmed)

export const ACTIONS_ORDER = [
  "UP", "DOWN", "LEFT", "RIGHT",
  "HP", "LP", "HK", "LK",
  "BLK", "RUN", "START", "MODE"
];

export const GAME_CONTROLS_STORAGE_KEY = "arena_game_controls_v1";

export function normalizeRomProfileKey(romName = "") {
  const cleaned = String(romName || "")
    .replace(/\.(cue|bin|md|gen|smd|chd|pbp|iso|img|zip)$/i, "")
    .replace(/\s*\([^)]*\)\s*/g, " ")
    .replace(/\s*\[[^\]]*\]\s*/g, " ")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned || "";
}

export function formatRomProfileDisplayName(romName = "") {
  return String(romName || "")
    .replace(/\.(cue|bin|md|gen|smd|chd|pbp|iso|img|zip)$/i, "")
    .replace(/\s*\([^)]*\)\s*/g, " ")
    .replace(/\s*\[[^\]]*\]\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function isMetalSlugRomName(romName = "") {
  return /metal[\s._-]*slug/i.test(String(romName || ""));
}

export function getAutoPresetForRom(romName = "") {
  if (isMetalSlugRomName(romName)) return "metal_slug_rungun";
  return null;
}

export const CONSOLES = {
  md: {
    id: "md",
    name: "Sega Mega Drive / Genesis",
    shortName: "Sega MD",
    coreName: "genesis_plus_gx",
    coreJs: "/cores/genesis_plus_gx_libretro.js",
    coreWasm: "/cores/genesis_plus_gx_libretro.wasm",
    actionToRetroPad: {
      UP: "up",
      DOWN: "down",
      LEFT: "left",
      RIGHT: "right",
      HP: "l",     // Sega X
      RUN: "x",    // Sega Y
      HK: "r",     // Sega Z
      LP: "y",     // Sega A
      BLK: "b",    // Sega B
      LK: "a",     // Sega C
      START: "start",
      MODE: "select"
    },
    buttonSubLabels: { HP: "X", RUN: "Y", HK: "Z", LP: "A", BLK: "B", LK: "C" },
    extraRetroarchConfig: {
      input_libretro_device_p1: "513", // MD Joypad 6 Button
      input_libretro_device_p2: "513"
    },
    retroarchCoreConfig: {
      genesis_plus_gx_system_hw: "auto",
      genesis_plus_gx_ym2413: "auto",
      genesis_plus_gx_overscan: "disabled"
    }
  },
  psx: {
    id: "psx",
    name: "PlayStation 1 (PSX)",
    shortName: "PS1",
    coreName: "pcsx_rearmed",
    coreJs: "/cores/pcsx_rearmed_libretro.js",
    coreWasm: "/cores/pcsx_rearmed_libretro.wasm",
    actionToRetroPad: {
      UP: "up",
      DOWN: "down",
      LEFT: "left",
      RIGHT: "right",
      HP: "y",      // PS1 Square
      RUN: "l2",    // PS1 L2
      HK: "x",      // PS1 Triangle
      LP: "b",      // PS1 Cross
      BLK: "l",     // PS1 L1
      LK: "a",      // PS1 Circle
      START: "start",
      MODE: "select"
    },
    buttonSubLabels: { HP: "□", RUN: "L2", HK: "△", LP: "✕", BLK: "L1", LK: "○" },
    extraRetroarchConfig: {
      input_libretro_device_p1: "1",
      input_libretro_device_p2: "1"
    },
    retroarchCoreConfig: {
      pcsx_rearmed_drc: "enabled",
      pcsx_rearmed_pad1type: "standard",
      pcsx_rearmed_pad2type: "standard",
      pcsx_rearmed_frameskip_type: "auto",
      pcsx_rearmed_frameskip_threshold: "33",
      pcsx_rearmed_frameskip_interval: "1",
      pcsx_rearmed_dithering: "disabled"
    }
  }
};

// Tekken PS1 uses □/△ for Left/Right Punch (1/2) and ✕/○ for Left/Right Kick (3/4).
// Map both punches to HP/LP (↑/← on arrows) and both kicks to HK/LK (→/↓ on arrows) so hands & feet never cross!
const TEKKEN_PSX_ACTION_TO_RETROPAD = {
  UP: "up",
  DOWN: "down",
  LEFT: "left",
  RIGHT: "right",
  HP: "y",      // PS1 Square (1: Left Punch)
  LP: "x",      // PS1 Triangle (2: Right Punch)
  HK: "a",      // PS1 Circle (4: Right Kick)
  LK: "b",      // PS1 Cross (3: Left Kick)
  BLK: "l",     // PS1 L1
  RUN: "l2",    // PS1 L2
  START: "start",
  MODE: "select"
};

const TEKKEN_PSX_SUB_LABELS = { HP: "□/1", LP: "△/2", HK: "○/4", LK: "✕/3", BLK: "L1", RUN: "L2" };

export const VALID_SESSION_MODES = Object.freeze(["fighting_2p", "tower_solo", "coop_2p", "freehand"]);

export function isFightingMode(mode) {
  return mode === "fighting_2p" || mode === "tower_solo";
}

// Universal physical RetroPad & PlayStation button aliases (all 14 standard console buttons!)
// Used by P2 Freehand policies, direct `pad_*` commands, and Co-op 2P games (Metal Slug X, PS1 Diablo, TMNT, etc.)
export const RAW_RETROPAD_ALIASES = Object.freeze({
  UP: "up",
  DOWN: "down",
  LEFT: "left",
  RIGHT: "right",
  A: "a",
  B: "b",
  X: "x",
  Y: "y",
  CIRCLE: "a",
  CROSS: "b",
  TRIANGLE: "x",
  SQUARE: "y",
  L: "l",
  L1: "l",
  R: "r",
  R1: "r",
  L2: "l2",
  R2: "r2",
  L3: "l3",
  R3: "r3",
  START: "start",
  SELECT: "select",
  MODE: "select"
});

const FIGHTING_ROM_RE =
  /mortal[\s._-]*kombat|trilogy|\bumkt\b|\bumk3\b|\bmk[1-4]\b|tekken|street[\s._-]*fighter|king[\s._-]*of[\s._-]*fighters|\bkof\b|samurai[\s._-]*shodown|fatal[\s._-]*fury|darkstalkers|soul[\s._-]*blade|dead[\s._-]*or[\s._-]*alive|virtua[\s._-]*fighter|killer[\s._-]*instinct|primal[\s._-]*rage|bloody[\s._-]*roar|rival[\s._-]*schools|guilty[\s._-]*gear|marvel[\s._-]*vs/i;

const COOP_ROM_RE =
  /metal[\s._-]*slug|diablo|contra|streets[\s._-]*of[\s._-]*rage|bare[\s._-]*knuckle|\btmnt\b|turtles|golden[\s._-]*axe|sunset[\s._-]*riders|gunstar|gauntlet|battletoads|double[\s._-]*dragon|final[\s._-]*fight|cadillacs|alien[\s._-]*storm|fighting[\s._-]*force|bomberman|worms|micro[\s._-]*machines|bubble[\s._-]*bobble|snow[\s._-]*bros|gradius|r-type|g-darius|crisis[\s._-]*beat|gekido|panzer[\s._-]*bandit|future[\s._-]*cop|loaded|re-loaded/i;

export function detectSessionMode(romName = "") {
  const name = String(romName || "").trim();
  if (!name) return "fighting_2p";
  if (FIGHTING_ROM_RE.test(name)) return "fighting_2p";
  if (COOP_ROM_RE.test(name)) return "coop_2p";
  return "freehand";
}

export function isTekkenRomName(romName = "") {
  return /tekken/i.test(String(romName || ""));
}

export function getActionToRetroPad(consoleId, romName = "") {
  if (consoleId === "psx" && isTekkenRomName(romName)) {
    return TEKKEN_PSX_ACTION_TO_RETROPAD;
  }
  return (CONSOLES[consoleId] || CONSOLES.md).actionToRetroPad;
}

export function getButtonSubLabels(consoleId, romName = "") {
  if (consoleId === "psx" && isTekkenRomName(romName)) {
    return TEKKEN_PSX_SUB_LABELS;
  }
  return (CONSOLES[consoleId] || CONSOLES.md).buttonSubLabels;
}

export const KEY_PRESETS = {
  wasd_arrows: {
    id: "wasd_arrows",
    labelEn: "WASD Move + Arrows Strikes + RShift Block + RCtrl Run (Fighting)",
    labelRu: "WASD Движение + Стрелки Удары + RShift Блок + RCtrl Бег (Файтинги)",
    keys: {
      UP: "w",
      DOWN: "s",
      LEFT: "a",
      RIGHT: "d",
      HP: "up",
      LP: "left",
      HK: "right",
      LK: "down",
      BLK: "rshift",
      RUN: "rctrl",
      START: "enter",
      MODE: "tab"
    }
  },
  metal_slug_rungun: {
    id: "metal_slug_rungun",
    isGameProfile: true,
    labelEn: "Metal Slug / Run & Gun (W Jump/Slug, S Crouch, Arrows Fire & Grenade)",
    labelRu: "Metal Slug / Run & Gun (W Прыжок/Верблюд, S Присед, Стрелки Огонь и Граната)",
    actionsOrder: [
      "LP", "DOWN", "LEFT",
      "RIGHT", "HP", "FIRE_UP",
      "FIRE_DOWN", "LK", "KAMIKAZE",
      "UP", "HK", "START"
    ],
    // Combo actions press multiple physical RetroPad buttons simultaneously via P1 Combo Router
    combos: {
      FIRE_UP: ["up", "y"],     // D-Pad Up + Square (Aim & Fire Straight Up)
      FIRE_DOWN: ["down", "y"], // D-Pad Down + Square (Aim & Fire Down in Jump / Crouch)
      KAMIKAZE: ["y", "a"]      // Square + Circle (Slug Self-Destruct Ram)
    },
    actionLabels: {
      en: {
        LP: "Jump / Board Slug",
        DOWN: "Crouch (S+W Eject)",
        LEFT: "Run Left",
        RIGHT: "Run Right",
        HP: "Fire Forward",
        FIRE_UP: "Fire Up (Combo)",
        FIRE_DOWN: "Fire Down (Combo)",
        LK: "Grenade / Cannon",
        KAMIKAZE: "Slug Kamikaze",
        UP: "Up (Menu)",
        HK: "Cancel (Menu)",
        START: "Start / Pause",
        MODE: "Select"
      },
      ru: {
        LP: "Прыжок / Верблюд",
        DOWN: "Присед (S+W слезть)",
        LEFT: "Влево",
        RIGHT: "Вправо",
        HP: "Огонь прямо",
        FIRE_UP: "Огонь вверх",
        FIRE_DOWN: "Огонь вниз",
        LK: "Граната / Пушка",
        KAMIKAZE: "Камикадзе танка",
        UP: "Вверх (меню)",
        HK: "Отмена (меню)",
        START: "Start / Пауза",
        MODE: "Select"
      }
    },
    keys: {
      UP: "q",
      DOWN: "s",
      LEFT: "a",
      RIGHT: "d",
      HP: "right",        // PS1 Square — Fire Forward
      LP: "w",            // PS1 Cross — Jump / Board Camel & Tank
      HK: "e",            // PS1 Triangle — Cancel in menus
      LK: "left",         // PS1 Circle — Grenade / Slug Cannon
      FIRE_UP: "up",      // Combo: D-Pad Up + Fire
      FIRE_DOWN: "down",  // Combo: D-Pad Down + Fire
      KAMIKAZE: "rshift", // Combo: Fire + Grenade (Slug Attack)
      START: "enter",
      MODE: "tab"
    }
  },
  wasd: {
    id: "wasd",
    labelEn: "WASD + U I O / J K L (6-Button Arcade Mirror)",
    labelRu: "WASD + U I O / J K L (Зеркало 6-кнопочного пада)",
    keys: {
      UP: "w",
      DOWN: "s",
      LEFT: "a",
      RIGHT: "d",
      HP: "u",
      RUN: "i",
      HK: "o",
      LP: "j",
      BLK: "k",
      LK: "l",
      START: "enter",
      MODE: "rshift"
    }
  },
  arrows: {
    id: "arrows",
    labelEn: "Arrows Move + Q W E / A S D Strikes",
    labelRu: "Стрелки Движение + Q W E / A S D Удары",
    keys: {
      UP: "up",
      DOWN: "down",
      LEFT: "left",
      RIGHT: "right",
      HP: "q",
      RUN: "w",
      HK: "e",
      LP: "a",
      BLK: "s",
      LK: "d",
      START: "enter",
      MODE: "space"
    }
  }
};

export const KEY_PRESET_IDS = Object.freeze(Object.keys(KEY_PRESETS));

export function getPresetDef(presetId) {
  return KEY_PRESETS[presetId] || KEY_PRESETS.wasd_arrows;
}

export function getPresetActionsOrder(presetId) {
  const def = getPresetDef(presetId);
  return Array.isArray(def.actionsOrder) ? def.actionsOrder : ACTIONS_ORDER;
}

export function getPresetCombos(presetId) {
  const def = getPresetDef(presetId);
  return def.combos && typeof def.combos === "object" ? def.combos : {};
}

export function getPresetActionLabels(presetId, lang = "en") {
  const def = getPresetDef(presetId);
  if (!def.actionLabels) return null;
  return def.actionLabels[lang] || def.actionLabels.en || null;
}

export function resolveControlProfileForRom(romName, { globalPreset = "wasd_arrows", globalCustomKeys = null, gameProfiles = null } = {}) {
  const romKey = normalizeRomProfileKey(romName);
  const autoPreset = getAutoPresetForRom(romName);
  const saved = romKey && gameProfiles && typeof gameProfiles === "object" ? gameProfiles[romKey] : null;
  if (saved && typeof saved === "object" && saved.preset && KEY_PRESETS[saved.preset]) {
    return {
      romKey,
      preset: saved.preset,
      customKeys: saved.customKeys && typeof saved.customKeys === "object" ? { ...saved.customKeys } : null,
      source: "game_saved",
      autoPreset
    };
  }
  if (autoPreset && KEY_PRESETS[autoPreset]) {
    return {
      romKey,
      preset: autoPreset,
      customKeys: null,
      source: "game_auto",
      autoPreset
    };
  }
  const safeGlobal = KEY_PRESETS[globalPreset] ? globalPreset : "wasd_arrows";
  return {
    romKey,
    preset: safeGlobal,
    customKeys: globalCustomKeys && typeof globalCustomKeys === "object" ? { ...globalCustomKeys } : null,
    source: "global",
    autoPreset: null
  };
}

// Map KeyboardEvent.code -> RetroArch retroarch.cfg key name + human display label
const SPECIAL_KEY_TABLE = {
  up:           { code: "ArrowUp",       key: "ArrowUp",   keyCode: 38,  label: "↑" },
  down:         { code: "ArrowDown",     key: "ArrowDown", keyCode: 40,  label: "↓" },
  left:         { code: "ArrowLeft",     key: "ArrowLeft", keyCode: 37,  label: "←" },
  right:        { code: "ArrowRight",    key: "ArrowRight",keyCode: 39,  label: "→" },
  enter:        { code: "Enter",         key: "Enter",     keyCode: 13,  label: "Enter" },
  space:        { code: "Space",         key: " ",         keyCode: 32,  label: "Space" },
  shift:        { code: "ShiftLeft",     key: "Shift",     keyCode: 16,  label: "LShift" },
  rshift:       { code: "ShiftRight",    key: "Shift",     keyCode: 16,  label: "RShift" },
  ctrl:         { code: "ControlLeft",   key: "Control",   keyCode: 17,  label: "LCtrl" },
  rctrl:        { code: "ControlRight",  key: "Control",   keyCode: 17,  label: "RCtrl" },
  alt:          { code: "AltLeft",       key: "Alt",       keyCode: 18,  label: "LAlt" },
  ralt:         { code: "AltRight",      key: "Alt",       keyCode: 18,  label: "RAlt" },
  tab:          { code: "Tab",           key: "Tab",       keyCode: 9,   label: "Tab" },
  backspace:    { code: "Backspace",     key: "Backspace", keyCode: 8,   label: "Bksp" },
  semicolon:    { code: "Semicolon",     key: ";",         keyCode: 186, label: ";" },
  quote:        { code: "Quote",         key: "'",         keyCode: 222, label: "'" },
  comma:        { code: "Comma",         key: ",",         keyCode: 188, label: "," },
  period:       { code: "Period",        key: ".",         keyCode: 190, label: "." },
  slash:        { code: "Slash",         key: "/",         keyCode: 191, label: "/" },
  leftbracket:  { code: "BracketLeft",   key: "[",         keyCode: 219, label: "[" },
  rightbracket: { code: "BracketRight",  key: "]",         keyCode: 221, label: "]" },
  minus:        { code: "Minus",         key: "-",         keyCode: 189, label: "-" },
  equals:       { code: "Equal",         key: "=",         keyCode: 187, label: "=" },
  backquote:    { code: "Backquote",     key: "`",         keyCode: 192, label: "`" },
  insert:       { code: "Insert",        key: "Insert",    keyCode: 45,  label: "Ins" },
  del:          { code: "Delete",        key: "Delete",    keyCode: 46,  label: "Del" },
  home:         { code: "Home",          key: "Home",      keyCode: 36,  label: "Home" },
  end:          { code: "End",           key: "End",       keyCode: 35,  label: "End" },
  pageup:       { code: "PageUp",        key: "PageUp",    keyCode: 33,  label: "PgUp" },
  pagedown:     { code: "PageDown",      key: "PageDown",  keyCode: 34,  label: "PgDn" },
  keypad0:      { code: "Numpad0",       key: "0",         keyCode: 96,  label: "Num0" },
  keypad1:      { code: "Numpad1",       key: "1",         keyCode: 97,  label: "Num1" },
  keypad2:      { code: "Numpad2",       key: "2",         keyCode: 98,  label: "Num2" },
  keypad3:      { code: "Numpad3",       key: "3",         keyCode: 99,  label: "Num3" },
  keypad4:      { code: "Numpad4",       key: "4",         keyCode: 100, label: "Num4" },
  keypad5:      { code: "Numpad5",       key: "5",         keyCode: 101, label: "Num5" },
  keypad6:      { code: "Numpad6",       key: "6",         keyCode: 102, label: "Num6" },
  keypad7:      { code: "Numpad7",       key: "7",         keyCode: 103, label: "Num7" },
  keypad8:      { code: "Numpad8",       key: "8",         keyCode: 104, label: "Num8" },
  keypad9:      { code: "Numpad9",       key: "9",         keyCode: 105, label: "Num9" },
  kp_enter:     { code: "NumpadEnter",   key: "Enter",     keyCode: 13,  label: "NumEnt" },
  kp_plus:      { code: "NumpadAdd",     key: "+",         keyCode: 107, label: "Num+" },
  kp_minus:     { code: "NumpadSubtract",key: "-",         keyCode: 109, label: "Num-" }
};

const CODE_TO_RA = new Map();
for (const [ra, info] of Object.entries(SPECIAL_KEY_TABLE)) {
  CODE_TO_RA.set(info.code, ra);
}

export function eventCodeToRetroarchKey(code) {
  if (!code) return null;
  if (CODE_TO_RA.has(code)) return CODE_TO_RA.get(code);
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
  if (/^Digit[0-9]$/.test(code)) return `num${code.slice(5)}`;
  return null;
}

export function retroarchKeyToEventInit(raKey) {
  if (!raKey) return null;
  if (SPECIAL_KEY_TABLE[raKey]) return SPECIAL_KEY_TABLE[raKey];
  if (raKey.length === 1 && /[a-z]/i.test(raKey)) {
    const up = raKey.toUpperCase();
    return { code: `Key${up}`, key: raKey.toLowerCase(), keyCode: up.charCodeAt(0), label: up };
  }
  if (/^num[0-9]$/.test(raKey)) {
    const d = raKey.slice(3);
    return { code: `Digit${d}`, key: d, keyCode: 48 + Number(d), label: d };
  }
  return null;
}

export function retroarchKeyToLabel(raKey) {
  const info = retroarchKeyToEventInit(raKey);
  return info ? info.label : String(raKey || "?").toUpperCase();
}

export function getActiveP1KeyMap(presetId, customKeys = null) {
  const base = getPresetDef(presetId).keys;
  if (!customKeys || typeof customKeys !== "object") return { ...base };
  const merged = { ...base };
  for (const [act, k] of Object.entries(customKeys)) {
    if (act in base || ACTIONS_ORDER.includes(act)) merged[act] = k;
  }
  return merged;
}

export function getActiveP1Labels(presetId, customKeys = null) {
  const keyMap = getActiveP1KeyMap(presetId, customKeys);
  const out = {};
  for (const act of Object.keys(keyMap)) {
    if (keyMap[act]) out[act] = retroarchKeyToLabel(keyMap[act]);
  }
  return out;
}

// Dynamically allocate 12 collision-free keys for Player 2 far away from WASD / Arrows
// Uses proven right-side letters & punctuation (100% reliable in RetroArch rwebinput on Sega MD & PS1,
// zero keys anywhere near WASD so Player 1's left hand NEVER brushes 2P Start/buttons!)
const P2_CANDIDATE_POOL = [
  "i", "k", "j", "l",
  "u", "o", "h", "n",
  "y", "b", "period", "comma",
  "semicolon", "quote", "leftbracket", "rightbracket", "minus", "equals", "slash",
  "num7", "num8", "num9", "num0"
];

export function allocateP2KeyMap(p1KeyMap) {
  const used = new Set(Object.values(p1KeyMap || {}));
  used.add("m"); // Keep M (movelist) hotkey free
  used.add("p"); // Keep P (pause) hotkey free — NEVER collide with P2 START!
  used.add("t"); // Keep T (arena chat) hotkey free
  used.add("v"); // Keep V (Push-to-Talk microphone) hotkey free
  const free = P2_CANDIDATE_POOL.filter((k) => !used.has(k));
  const map = {};
  ACTIONS_ORDER.forEach((act, idx) => {
    map[act] = free[idx] || P2_CANDIDATE_POOL[idx];
  });
  return map;
}

const ALL_RETROPAD_BTNS = [
  "up", "down", "left", "right",
  "a", "b", "x", "y",
  "l", "r", "l2", "r2", "l3", "r3",
  "start", "select"
];

export function buildRetroarchInputConfig(consoleId, presetId, customKeys = null, romName = "") {
  const sys = CONSOLES[consoleId] || CONSOLES.md;
  const actionMap = getActionToRetroPad(consoleId, romName);
  const p1Map = getActiveP1KeyMap(presetId, customKeys);
  const p2Map = allocateP2KeyMap(p1Map);
  const combos = getPresetCombos(presetId);
  const cfg = { ...sys.extraRetroarchConfig };

  // Clear ALL default RetroArch player bindings first so unused buttons (like default P1 R1="w"!)
  // NEVER collide with custom WASD / Arrows keys on PS1 or Sega MD!
  for (const rpBtn of ALL_RETROPAD_BTNS) {
    cfg[`input_player1_${rpBtn}`] = "nul";
    cfg[`input_player2_${rpBtn}`] = "nul";
  }

  for (const [action, rpBtn] of Object.entries(actionMap)) {
    if (p1Map[action]) cfg[`input_player1_${rpBtn}`] = p1Map[action];
    if (p2Map[action]) cfg[`input_player2_${rpBtn}`] = p2Map[action];
  }

  // Reserve all P1 keys (including combo trigger keys!) + P2 keys + Arena hotkeys before assigning aux keys
  const usedKeys = new Set(Object.values(p1Map || {}).filter(Boolean));
  for (const k of Object.values(p2Map || {})) if (k) usedKeys.add(k);
  usedKeys.add("m");
  usedKeys.add("p");
  usedKeys.add("t");
  usedKeys.add("v");

  // Ensure every RetroPad button referenced by a P1 combo has a collision-free virtual key in retroarch.cfg
  const p1VirtualPool = ["backquote", "num1", "num2", "num3", "num4", "num5", "num6", "home", "end", "insert", "del"];
  for (const rpList of Object.values(combos)) {
    for (const rpBtn of rpList || []) {
      if (cfg[`input_player1_${rpBtn}`] === "nul") {
        const pick = p1VirtualPool.find((k) => !usedKeys.has(k));
        if (pick) {
          cfg[`input_player1_${rpBtn}`] = pick;
          usedKeys.add(pick);
        }
      }
    }
  }

  // Full 14-button PS1 RetroPad symmetry (v27.0): also bind R1 (`r`) and R2 (`r2`) for BOTH P1 & P2
  // using unused collision-free keys so Co-op / ARPG titles (Diablo potions/skills, Metal Slug, etc.)
  // can access every physical controller button without touching any fighting keybind!
  if (consoleId === "psx") {
    const p1ExtraPool = ["pageup", "pagedown", "home", "end", "insert", "del"];
    for (const extraRp of ["r", "r2"]) {
      if (cfg[`input_player1_${extraRp}`] === "nul") {
        const pickP1 = p1ExtraPool.find((k) => !usedKeys.has(k));
        if (pickP1) {
          cfg[`input_player1_${extraRp}`] = pickP1;
          usedKeys.add(pickP1);
        }
      }
      if (cfg[`input_player2_${extraRp}`] === "nul") {
        const pickP2 = P2_CANDIDATE_POOL.find((k) => !usedKeys.has(k));
        if (pickP2) {
          cfg[`input_player2_${extraRp}`] = pickP2;
          usedKeys.add(pickP2);
        }
      }
    }
  }

  return cfg;
}

// Build a lookup Map<KeyboardEvent.code, { action, rpButtons, isCombo }> for profiles that define combo keys.
// Includes both combo triggers (e.g. ArrowUp -> ["up", "y"]) AND single-button keys sharing any RetroPad button
// with a combo (e.g. ArrowRight -> ["y"], KeyS -> ["down"]) so ref-counted transitions never drop held inputs!
export function buildP1ComboRouterMap(consoleId, presetId, customKeys = null, romName = "") {
  const combos = getPresetCombos(presetId);
  const comboEntries = Object.entries(combos);
  const router = new Map();
  if (comboEntries.length === 0) return router;

  const p1Map = getActiveP1KeyMap(presetId, customKeys);
  const actionMap = getActionToRetroPad(consoleId, romName);
  const managedRpBtns = new Set();

  for (const [comboAct, rpList] of comboEntries) {
    const raKey = p1Map[comboAct];
    const info = retroarchKeyToEventInit(raKey);
    const buttons = Array.from(new Set(rpList || []));
    if (!info?.code || buttons.length === 0) continue;
    for (const b of buttons) managedRpBtns.add(b);
    router.set(info.code, { action: comboAct, rpButtons: buttons, isCombo: true });
  }

  for (const [act, rpBtn] of Object.entries(actionMap)) {
    if (!managedRpBtns.has(rpBtn)) continue;
    const raKey = p1Map[act];
    const info = retroarchKeyToEventInit(raKey);
    if (!info?.code || router.has(info.code)) continue;
    router.set(info.code, { action: act, rpButtons: [rpBtn], isCombo: false });
  }

  return router;
}

export function getKeyEventForRetroPad(consoleId, presetId, player, rpBtn, customKeys = null, romName = "") {
  const cfg = buildRetroarchInputConfig(consoleId, presetId, customKeys, romName);
  const raKey = cfg[`input_player${player}_${rpBtn}`];
  return retroarchKeyToEventInit(raKey);
}

export function getActiveP1PsxExtraLabels(presetId, customKeys = null, romName = "") {
  const cfg = buildRetroarchInputConfig("psx", presetId, customKeys, romName);
  return {
    R1: cfg.input_player1_r && cfg.input_player1_r !== "nul" ? retroarchKeyToLabel(cfg.input_player1_r) : "PgUp",
    R2: cfg.input_player1_r2 && cfg.input_player1_r2 !== "nul" ? retroarchKeyToLabel(cfg.input_player1_r2) : "PgDn"
  };
}

export function buildCodeToP1ActionMap(presetId, customKeys = null) {
  const p1Map = getActiveP1KeyMap(presetId, customKeys);
  const out = new Map();
  for (const [act, raKey] of Object.entries(p1Map)) {
    const info = retroarchKeyToEventInit(raKey);
    if (info?.code) out.set(info.code, act);
  }
  return out;
}

export function detectConsoleFromFile(fileName, fileSize = 0, forced = "auto") {
  if (forced === "md" || forced === "psx") return forced;
  const low = (fileName || "").toLowerCase();
  if (
    low.endsWith(".chd") ||
    low.endsWith(".pbp") ||
    low.endsWith(".iso") ||
    low.endsWith(".cue") ||
    low.endsWith(".img")
  ) {
    return "psx";
  }
  if (low.endsWith(".bin") && fileSize > 32 * 1024 * 1024) {
    return "psx";
  }
  return "md";
}
