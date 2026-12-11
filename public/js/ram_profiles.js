// Official Roster ID & Action Tables for Direct WASM RAM Readers (v21)
// Extracted directly from game binaries (PS1 TRILOGY.EXE @ 0x8001394C & Sega UMKT @ 0x519510).

export const PSX_MKT_CHAR_IDS = {
  0x00: "kano",
  0x01: "sonya",
  0x02: "jax",
  0x03: "nightwolf",
  0x04: "sub_zero",
  0x05: "stryker",
  0x06: "sindel",
  0x07: "sektor",
  0x08: "cyrax",
  0x09: "kung_lao",
  0x0a: "kabal",
  0x0b: "sheeva",
  0x0c: "shang_tsung",
  0x0d: "liu_kang",
  0x0e: "smoke",
  0x0f: "kitana",
  0x10: "jade",
  0x11: "mileena",
  0x12: "scorpion",
  0x13: "reptile",
  0x14: "ermac",
  0x15: "sub_zero",     // Classic Sub-Zero
  0x16: "smoke",        // Human Smoke
  0x17: "noob_saibot",
  0x18: "motaro",
  0x19: "shao_kahn",
  0x1a: "rain",
  0x1b: "chameleon",
  0x1c: "rayden",
  0x1d: "baraka",
  0x1e: "kintaro",
  0x1f: "johnny_cage",
  0x20: "goro",
  0x21: "kung_lao",     // MK2 Kung Lao
  0x22: "jax",          // MK2 Jax
  0x23: "rayden",       // MK1 Rayden
  0x24: "kano"          // MK1 Kano
};

// Official Sega Mega Drive UMKT (Hack 23 / UMK3 base) fighter table (ROM @ 0x519510)
export const MD_UMKT_CHAR_IDS = {
  0x00: "kano",
  0x01: "sonya",
  0x02: "jax",
  0x03: "nightwolf",
  0x04: "sub_zero",
  0x05: "stryker",
  0x06: "sindel",
  0x07: "sektor",
  0x08: "cyrax",
  0x09: "kung_lao",
  0x0a: "kabal",
  0x0b: "chameleon",
  0x0c: "shang_tsung",
  0x0d: "liu_kang",
  0x0e: "smoke",
  0x0f: "kitana",
  0x10: "jade",
  0x11: "mileena",
  0x12: "scorpion",
  0x13: "reptile",
  0x14: "ermac",
  0x15: "sub_zero",     // Classic Sub-Zero
  0x16: "smoke",        // Human Smoke
  0x17: "noob_saibot",
  0x18: "rain",
  0x19: "chameleon",
  0x1a: "motaro",
  0x1b: "shao_kahn",
  0x1c: "baraka",
  0x1d: "liu_kang",
  0x1e: "noob_saibot",
  0x1f: "johnny_cage",
  0x20: "kintaro",
  0x21: "goro",
  0x22: "shao_kahn",
  0x23: "jax",
  0x24: "rayden",
  0x25: "shang_tsung",
  0x26: "scorpion",
  0x27: "reptile",
  0x28: "sub_zero",
  0x29: "smoke",
  0x2a: "noob_saibot",
  0x2b: "kitana",
  0x2c: "jade",
  0x2d: "mileena",
  0x2e: "kung_lao",
  0x2f: "johnny_cage",
  0x30: "kano",
  0x31: "sonya",
  0x32: "liu_kang",
  0x33: "johnny_cage",
  0x34: "rayden",
  0x35: "scorpion",
  0x36: "reptile",
  0x37: "sub_zero",
  0x38: "shang_tsung",
  0x39: "sheeva"
};

export function mapPsxMktGstate(gs) {
  switch (gs) {
    case 0x00: return "TITLE_OR_MENU";
    case 0x02: return "FIGHTING";
    case 0x03: return "CONTINUE";
    case 0x04: return "CHAR_SELECT";
    case 0x05: return "ROUND_VICTORY";
    case 0x06: return "ROUND_PREP";
    case 0x07: return "ROUND_INTRO";
    case 0x08: return "ROUND_OVER";
    case 0x09: return "VS_SCREEN";
    case 0x0b: return "CONTINUE";
    case 0x0e: return "GAME_OVER";
    case 0x11: return "VERSUS_OR_LADDER";
    case 0x14: return "POST_MATCH_MENU";
    default: return `STATE_0x${(gs & 0xffff).toString(16)}`;
  }
}

export function classifyMktAction(act, allowFinisher = false) {
  const code = act & 0xffff;
  const isProjectile = code >= 0x100 && code < 0x200;
  const isSpecialMove = (code >= 0x200 && code < 0x300) || (code >= 0x600 && code < 0x700);
  // 0x700..0x7FF only means Fatality/Brutality during FINISH HIM / round-over; mid-round it's regular combo/weapon animations!
  const isFinisher = Boolean(allowFinisher) && code >= 0x700 && code < 0x800;
  const isHitstun = code >= 0x300 && code < 0x500;
  const isSweep = code === 0x000f;
  const isUppercut = code === 0x0015 || code === 0x0016;
  return {
    code,
    isSpecial: isProjectile || isSpecialMove,
    isProjectile,
    isFinisher,
    isHitstun,
    isSweep,
    isUppercut
  };
}
