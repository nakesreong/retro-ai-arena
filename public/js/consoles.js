// Console profiles & unified 6-button fighting control mappings
// Supports Sega Mega Drive / Genesis (genesis_plus_gx) AND PlayStation 1 (pcsx_rearmed)

export const CONSOLES = {
  md: {
    id: "md",
    name: "Sega Mega Drive / Genesis",
    shortName: "Sega MD",
    coreName: "genesis_plus_gx",
    coreJs: "/cores/genesis_plus_gx_libretro.js",
    coreWasm: "/cores/genesis_plus_gx_libretro.wasm",
    // Action -> RetroPad button name for Sega 6-button fighting layout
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
    // Action -> RetroPad button name for classic PS1 6-button fighting layout
    // Square(y)=HP, Triangle(x)=HK, Cross(b)=LP, Circle(a)=LK, L1(l)=BLK, L2(l2)=RUN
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
      pcsx_rearmed_frameskip_type: "disabled"
    }
  }
};

export const KEY_PRESETS = {
  wasd_arrows: {
    id: "wasd_arrows",
    labelEn: "WASD Move + Arrows Strikes + RShift Block + RCtrl Run",
    labelRu: "WASD Движение + Стрелки Удары + RShift Блок + RCtrl Бег",
    keys: {
      UP: "w",
      DOWN: "s",
      LEFT: "a",
      RIGHT: "d",
      HP: "up",       // Arrow Up -> High Punch
      LP: "left",     // Arrow Left -> Low Punch
      HK: "right",    // Arrow Right -> High Kick
      LK: "down",     // Arrow Down -> Low Kick
      BLK: "rshift",  // Right Shift -> Block
      RUN: "rctrl",   // Right Ctrl -> Run
      START: "enter",
      MODE: "tab"
    },
    labels: {
      UP: "W", DOWN: "S", LEFT: "A", RIGHT: "D",
      HP: "↑", RUN: "RCtrl", HK: "→",
      LP: "←", BLK: "RShift", LK: "↓",
      START: "Enter", MODE: "Tab"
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
    },
    labels: {
      UP: "W", DOWN: "S", LEFT: "A", RIGHT: "D",
      HP: "U", RUN: "I", HK: "O",
      LP: "J", BLK: "K", LK: "L",
      START: "Enter", MODE: "RShift"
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
    },
    labels: {
      UP: "↑", DOWN: "↓", LEFT: "←", RIGHT: "→",
      HP: "Q", RUN: "W", HK: "E",
      LP: "A", BLK: "S", LK: "D",
      START: "Enter", MODE: "Space"
    }
  }
};

// Player 2 virtual RetroPad keys (collision-free single letters — avoids RetroArch num/keypad mismatch!)
export const P2_KEYS_BY_ACTION = {
  UP: "t",
  DOWN: "g",
  LEFT: "f",
  RIGHT: "h",
  HP: "r",
  RUN: "y",
  HK: "p",
  LP: "v",
  BLK: "b",
  LK: "n",
  START: "c",
  MODE: "x"
};

const SPECIAL_KEY_CODES = {
  up: { code: "ArrowUp", key: "ArrowUp", keyCode: 38 },
  down: { code: "ArrowDown", key: "ArrowDown", keyCode: 40 },
  left: { code: "ArrowLeft", key: "ArrowLeft", keyCode: 37 },
  right: { code: "ArrowRight", key: "ArrowRight", keyCode: 39 },
  enter: { code: "Enter", key: "Enter", keyCode: 13 },
  space: { code: "Space", key: " ", keyCode: 32 },
  rshift: { code: "ShiftRight", key: "Shift", keyCode: 16 },
  rctrl: { code: "ControlRight", key: "Control", keyCode: 17 },
  tab: { code: "Tab", key: "Tab", keyCode: 9 },
  leftbracket: { code: "BracketLeft", key: "[", keyCode: 219 },
  rightbracket: { code: "BracketRight", key: "]", keyCode: 221 },
  comma: { code: "Comma", key: ",", keyCode: 188 },
  period: { code: "Period", key: ".", keyCode: 190 }
};

export function retroarchKeyToEventInit(raKey) {
  if (!raKey) return null;
  if (SPECIAL_KEY_CODES[raKey]) return SPECIAL_KEY_CODES[raKey];
  if (raKey.length === 1 && /[a-z]/i.test(raKey)) {
    const up = raKey.toUpperCase();
    return { code: `Key${up}`, key: raKey.toLowerCase(), keyCode: up.charCodeAt(0) };
  }
  return null;
}

// Build RetroArch keybindings dynamically for the active console so P1 & P2 keep the EXACT
// same fighting-game key positions on BOTH Sega Mega Drive and PlayStation 1!
export function buildRetroarchInputConfig(consoleId, presetId) {
  const sys = CONSOLES[consoleId] || CONSOLES.md;
  const preset = KEY_PRESETS[presetId] || KEY_PRESETS.wasd_arrows;
  const cfg = { ...sys.extraRetroarchConfig };

  for (const [action, rpBtn] of Object.entries(sys.actionToRetroPad)) {
    const p1Key = preset.keys[action];
    const p2Key = P2_KEYS_BY_ACTION[action];
    if (p1Key) cfg[`input_player1_${rpBtn}`] = p1Key;
    if (p2Key) cfg[`input_player2_${rpBtn}`] = p2Key;
  }

  // Extra convenience for PS1: mirror R1 & R2 without colliding with P2 letter keys
  if (consoleId === "psx") {
    cfg.input_player1_r = "leftbracket";
    cfg.input_player1_r2 = "rightbracket";
    cfg.input_player2_r = "comma";
    cfg.input_player2_r2 = "period";
  }

  return cfg;
}

export function getKeyEventForRetroPad(consoleId, presetId, player, rpBtn) {
  const cfg = buildRetroarchInputConfig(consoleId, presetId);
  const raKey = cfg[`input_player${player}_${rpBtn}`];
  return retroarchKeyToEventInit(raKey);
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
