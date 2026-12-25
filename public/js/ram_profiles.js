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
  0x15: "classic_sub_zero",
  0x16: "human_smoke",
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
  0x15: "classic_sub_zero",
  0x16: "human_smoke",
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
    case 0x01: return "MODE_SELECT";
    case 0x02: return "FIGHTING";
    case 0x03: return "CONTINUE";
    case 0x04: return "CHAR_SELECT";
    case 0x05: return "ROUND_VICTORY";
    case 0x06: return "ROUND_PREP";
    case 0x07: return "ROUND_INTRO";
    case 0x08: return "ROUND_OVER";
    case 0x09: return "VS_SCREEN";
    case 0x0a: return "STORY_DEMO";
    case 0x0b: return "CONTINUE";
    case 0x0e: return "GAME_OVER";
    case 0x11: return "VERSUS_OR_LADDER";
    case 0x14: return "POST_MATCH_MENU";
    default: return `STATE_0x${(gs & 0xffff).toString(16)}`;
  }
}

// Hardware-verified PS1 TRILOGY.EXE projectile action codes (0x0604 = universal ACT_PROJECTILE,
// 0x0610 = Plasma/Sai/Shower, 0x0638 = Rain Bubble, 0x0110/0x011a/0x011c/0x011f/0x0120 = Rings/Spear/Gun/Spark/Lightning)
const PSX_MKT_PROJECTILE_CODES = new Set([
  0x0110, 0x011a, 0x011c, 0x011f, 0x0120,
  0x0604, 0x0610, 0x0638
]);

export function classifyMktAction(act, allowFinisher = false) {
  const code = act & 0xffff;
  // v38.6 Hardware-Verified PS1 TRILOGY.EXE Action Table (verified directly from Track 01 MIPS + 379 live rounds):
  //   - 0x0101..0x010E = NORMAL ATTACKS (0x101 HP, 0x102 LP, 0x103 HK, 0x104 LK, 0x105 Roundhouse,
  //     0x106..0x108 Crouch kicks/punch, 0x109 Knee, 0x10A UPPERCUT [anim 0x0f], 0x10B..0x10C Air/Elbow,
  //     0x10D SWEEP [anim 0x14], 0x10E Jump Kick). Previously misclassified as isProjectile (0x100..0x1FF)!
  //   - 0x0116 = Throw / Bodyslam (normal throw across 16+ fighters)
  //   - 0x0200 = Basic flip/motion & 0x0201 = Dial-a-combo chain (ACT_COMBO, 85 sites in TRILOGY.EXE!) — NOT specials!
  //   - 0x0110..0x01FF (excl. 0x0116), 0x0202..0x02FF, 0x0600..0x06FF = Real fighter specials & projectiles!
  const isFinisherCode = (code >= 0x0500 && code < 0x0520) || (code >= 0x0700 && code < 0x0800);
  const isFinisher = Boolean(allowFinisher) && isFinisherCode;
  // v38.5 PS1 MKT Fix: 0x0300..0x0303 (specifically 0x0303 idle stance wait!) are neutral non-attacking states,
  // NOT hitstun! Treating 0x0303 as hitstun froze P2 (`canAct = false`) for full rounds during neutral standoffs.
  const isIdleStanceCode = code === 0x0000 || (code >= 0x0300 && code <= 0x0303);
  const isHitstun = code >= 0x0304 && code < 0x0500;
  const isSweep = code === 0x010d || code === 0x000f;
  const isUppercut = code === 0x010a || code === 0x0015 || code === 0x0016;
  const isThrow = code === 0x0116;
  const isCombo = code === 0x0201;
  const isLowBlock = code === 0x0014;
  const isBlocking = code === 0x0013 || isLowBlock;
  // Verified MK3/MKT low/ducking action codes (0x04 duck, 0x106..0x108 crouch attacks, 0x10d/0x0f sweep, 0x14 low block)
  const isLowAttack =
    isSweep ||
    code === 0x0106 ||
    code === 0x0107 ||
    code === 0x0108 ||
    code === 0x000b ||
    code === 0x000c ||
    code === 0x000d ||
    code === 0x000e;
  const isCrouching = isLowAttack || isLowBlock || code === 0x0004;
  const isNeutral = isIdleStanceCode;
  const isNormalRange =
    (code >= 0x0101 && code <= 0x010e) ||
    code === 0x0116 ||
    code === 0x0200 ||
    code === 0x0201 ||
    (code >= 0x0001 && code < 0x0100 && !isBlocking && code !== 0x0004);
  const isNormalAttack = isNormalRange;
  const isProjectile = PSX_MKT_PROJECTILE_CODES.has(code);
  const isSpecialMove =
    (code >= 0x0110 && code < 0x0200 && code !== 0x0116) ||
    (code >= 0x0202 && code < 0x0300) ||
    (code >= 0x0600 && code < 0x0700);
  // Verified PS1 MKT special codes logged from live fights (v38.8):
  //   - Stryker: 0x011c Riot Gun, 0x0211 Baton/Throw, 0x0212 Low Grenade
  //   - Kano:    0x060c / 0x0111 Chokehold
  //   - Shared:  0x0603 Special cast
  const PSX_MKT_SPECIAL_META = {
    0x011c: { fighter: "stryker", key: "stryker_gun", label: "Riot Gun" },
    0x0211: { fighter: "stryker", key: "stryker_baton", label: "Baton Toss" },
    0x0212: { fighter: "stryker", key: "stryker_grenade_lo", label: "Low Grenade" },
    0x060c: { fighter: "kano", key: "kano_choke", label: "Chokehold" },
    0x0111: { fighter: "kano", key: "kano_choke", label: "Chokehold" },
    0x0603: { fighter: null, key: null, label: "Special" }
  };
  const specialMeta = PSX_MKT_SPECIAL_META[code] || null;
  const isSpecial = isProjectile || isSpecialMove || Boolean(specialMeta);
  const isAttacking =
    code > 0 &&
    !isNeutral &&
    !isHitstun &&
    !isBlocking &&
    code !== 0x0004 &&
    !(code >= 0x0500 && code < 0x0520);
  return {
    code,
    isNeutral,
    isBlocking,
    isLowBlock,
    isCrouching,
    isLowAttack,
    isNormalAttack,
    isAttacking,
    isSpecial,
    ...(specialMeta ? { specialMeta } : {}),
    isProjectile,
    isFinisher,
    isHitstun,
    isSweep,
    isUppercut,
    isThrow,
    isCombo
  };
}

// Official PS1 Mortal Kombat Trilogy 32-slot Character Select Grid (verified pixel-by-pixel!)
// Values are exact TRILOGY.EXE charRaw IDs; null = empty slot outside pyramid
export const PSX_MKT_SELECT_GRID = [
  [0x1f, 0x17, 0x1d, 0x08, 0x01, 0x1c, 0x1a, 0x0c], // Row 0: Johnny Cage, Noob, Baraka, Cyrax, Sonya, Rayden, Rain, Shang Tsung
  [0x0f, 0x00, 0x12, 0x04, 0x16, 0x13, 0x02, 0x11], // Row 1: Kitana, Kano, Scorpion, Sub-Zero, Human Smoke, Reptile, Jax, Mileena
  [null, 0x07, 0x0d, 0x10, 0x0b, 0x09, 0x0e, null], // Row 2: Sektor, Liu Kang, Jade, Sheeva, Kung Lao, Cyber Smoke
  [null, 0x03, 0x06, 0x14, 0x15, 0x05, 0x0a, null], // Row 3: Nightwolf, Sindel, Ermac, Classic Sub-Zero, Stryker, Kabal
  [null, null, 0x20, 0x19, 0x18, 0x1e, null, null]  // Row 4: Goro, Shao Kahn, Motaro, Kintaro
];

const PSX_MKT_ALIAS_TO_RAW = {
  johnny_cage: 0x1f, cage: 0x1f,
  noob_saibot: 0x17, noob: 0x17,
  baraka: 0x1d,
  cyrax: 0x08,
  sonya: 0x01,
  rayden: 0x1c, raiden: 0x1c,
  rain: 0x1a,
  shang_tsung: 0x0c, shang: 0x0c,
  kitana: 0x0f,
  kano: 0x00,
  scorpion: 0x12,
  sub_zero: 0x04, subzero: 0x04, unmasked_sub_zero: 0x04,
  human_smoke: 0x16,
  reptile: 0x13,
  jax: 0x02,
  mileena: 0x11,
  sektor: 0x07,
  liu_kang: 0x0d, liu: 0x0d,
  jade: 0x10,
  sheeva: 0x0b,
  kung_lao: 0x09, kunglao: 0x09,
  smoke: 0x0e, cyber_smoke: 0x0e,
  nightwolf: 0x03,
  sindel: 0x06,
  ermac: 0x14,
  classic_sub_zero: 0x15, sub_zero_classic: 0x15,
  stryker: 0x05,
  kabal: 0x0a,
  goro: 0x20,
  shao_kahn: 0x19, kahn: 0x19,
  motaro: 0x18,
  kintaro: 0x1e
};

export function resolvePsxMktTargetRaw(query) {
  if (typeof query === "number" && query >= 0 && query <= 0x24) return query;
  const key = String(query || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (key in PSX_MKT_ALIAS_TO_RAW) return PSX_MKT_ALIAS_TO_RAW[key];
  for (const [k, raw] of Object.entries(PSX_MKT_ALIAS_TO_RAW)) {
    if (k.includes(key) || key.includes(k)) return raw;
  }
  return -1;
}

// Shortest-path BFS on the 32-slot PS1 MKT pyramid so cursor navigation never hits dead margins
export function findPsxMktNextStep(fromCharRaw, targetQuery) {
  const targetRaw = resolvePsxMktTargetRaw(targetQuery);
  if (targetRaw < 0) return { supported: false, reason: "unknown_target" };
  if (fromCharRaw === targetRaw) return { supported: true, arrived: true, targetRaw };

  let startPos = null;
  let goalPos = null;
  for (let r = 0; r < PSX_MKT_SELECT_GRID.length; r++) {
    for (let c = 0; c < PSX_MKT_SELECT_GRID[r].length; c++) {
      const v = PSX_MKT_SELECT_GRID[r][c];
      if (v === fromCharRaw) startPos = [r, c];
      if (v === targetRaw) goalPos = [r, c];
    }
  }
  if (!startPos || !goalPos) return { supported: false, reason: "cursor_off_grid" };

  const dirs = [
    ["UP", -1, 0],
    ["DOWN", 1, 0],
    ["LEFT", 0, -1],
    ["RIGHT", 0, 1]
  ];
  const visited = new Set([`${startPos[0]},${startPos[1]}`]);
  const queue = [{ r: startPos[0], c: startPos[1], firstDir: null, dist: 0 }];

  while (queue.length > 0) {
    const cur = queue.shift();
    for (const [dir, dr, dc] of dirs) {
      const nr = cur.r + dr;
      const nc = cur.c + dc;
      if (nr < 0 || nr >= PSX_MKT_SELECT_GRID.length) continue;
      if (nc < 0 || nc >= PSX_MKT_SELECT_GRID[nr].length) continue;
      if (PSX_MKT_SELECT_GRID[nr][nc] === null) continue;
      const key = `${nr},${nc}`;
      if (visited.has(key)) continue;
      visited.add(key);
      const firstDir = cur.firstDir || dir;
      if (nr === goalPos[0] && nc === goalPos[1]) {
        return { supported: true, arrived: false, dir: firstDir, distance: cur.dist + 1, targetRaw };
      }
      queue.push({ r: nr, c: nc, firstDir, dist: cur.dist + 1 });
    }
  }
  return { supported: false, reason: "unreachable" };
}
