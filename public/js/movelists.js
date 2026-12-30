// Honest Unified Fighter Move Catalog for Retro AI Arena (v23 — Full Verified MK Trilogy & Tekken Catalog)
// Single source of truth for:
//   1) Player 1's dynamic collapsible Left Move Rail
//   2) Player 2's honest AI special repertoire
//   3) Player 2's Cerebellum Finishers Engine (Fatality / Animality / Friendship / Babality / Stage)
// Factual gameplay reference — zero copyrighted media assets.

// Parse standard arcade notation ("↓ → LP", "← + LP + BLK + LK", "HP, HP, ← + HK")
// into executable multi-frame steps for Player 2's Cerebellum.
export function parseMoveSteps(inputStr) {
  if (!inputStr || /Air:|Hold|Tap|release|3s|Close|Mid|Far|Sweep/i.test(inputStr)) return null;
  const rawTokens = String(inputStr)
    .replace(/,/g, " ")
    .replace(/\s*\+\s*/g, "+")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  const mapTok = (t) => {
    if (t === "↓") return "DOWN";
    if (t === "↑") return "UP";
    if (t === "←") return "BACK";
    if (t === "→") return "FWD";
    if (["HP", "LP", "HK", "LK", "BLK", "RUN"].includes(t)) return t;
    return null;
  };

  const parsed = [];
  for (const tok of rawTokens) {
    const parts = tok.split("+").map(mapTok).filter(Boolean);
    if (!parts.length) return null;
    parsed.push(parts);
  }
  if (!parsed.length) return null;

  const ATTACK_BTNS = new Set(["HP", "LP", "HK", "LK", "BLK", "RUN"]);
  const steps = [];
  for (let i = 0; i < parsed.length; i++) {
    const parts = parsed[i];
    const nextParts = i + 1 < parsed.length ? parsed[i + 1] : null;
    const isLast = i === parsed.length - 1;
    const hasAttack = parts.some((p) => ATTACK_BTNS.has(p));
    // 60Hz console cores (PS1/Sega) poll gamepad state once per 16.67ms frame.
    // Whenever consecutive tokens share ANY button (e.g. ← ←, → →, ↓ ↓, HP HP),
    // enforce >= 2 full 60Hz neutral frames (38ms+) so Chrome/165Hz jitter never
    // merges keyup+keydown into one frame and drops double-tap specials!
    const sharesButtonWithNext = Boolean(nextParts && parts.some((p) => nextParts.includes(p)));
    // Crisp 60Hz PS1/Sega timing (v38.8): >=42ms on repeated directional taps (← ← ← RUN, → → HP+LP)
    // and >=38ms neutral gaps so Chrome/165Hz jitter never merges frames or drops double/triple-taps!
    const ms = hasAttack ? (isLast ? 92 : 70) : (sharesButtonWithNext ? 42 : 38);
    const gap = isLast
      ? undefined
      : sharesButtonWithNext
        ? (hasAttack ? 40 : 38)
        : (hasAttack ? 32 : 20);
    steps.push({
      hold: parts,
      ms,
      ...(gap !== undefined ? { gap } : {})
    });
  }
  return steps.length > 0 ? steps : null;
}

// Parse MK Trilogy finisher notation into clean facing-aware steps.
// Automatically buffers BLK across UP (↑) directional taps (classic tournament trick so P2 never jumps away!).
export function parseFinisherSteps(inputStr) {
  if (!inputStr || /Hold|Tap|Air:/i.test(inputStr)) return null;
  const rawTokens = String(inputStr)
    .replace(/,/g, " ")
    .replace(/\s*\+\s*/g, "+")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  const mapTok = (t) => {
    if (t === "↓") return "DOWN";
    if (t === "↑") return "UP";
    if (t === "←") return "BACK";
    if (t === "→") return "FWD";
    if (["HP", "LP", "HK", "LK", "BLK", "RUN"].includes(t)) return t;
    return null;
  };

  const parsed = [];
  for (const tok of rawTokens) {
    const parts = tok.split("+").map(mapTok).filter(Boolean);
    if (!parts.length) return null;
    parsed.push(parts);
  }
  if (!parsed.length) return null;

  const isDirOnly = (parts) => parts.every((p) => ["UP", "DOWN", "FWD", "BACK"].includes(p));
  const hasUpDir = parsed.some((p) => p.includes("UP"));
  // Always buffer BLK across UP-containing directional chains (even when the final strike is BLK,
  // e.g. Ermac's ↓ ↑ ↓ ↓ ↓ BLK!) — release BLK cleanly before an explicit BLK strike token!
  const useBlk = parsed.map((parts) => hasUpDir && isDirOnly(parts));

  const steps = [];
  for (let i = 0; i < parsed.length; i++) {
    const parts = parsed[i];
    const isLast = i === parsed.length - 1;
    const prevBlk = i > 0 && useBlk[i - 1];
    const curBlk = useBlk[i];
    const nextBlk = i + 1 < parsed.length && useBlk[i + 1];
    const nextExplicitBlk = i + 1 < parsed.length && !nextBlk && parsed[i + 1].includes("BLK");

    // Pre-hold BLK for ~2-3 frames right before entering a BLK-buffered UP/directional block
    if (curBlk && !prevBlk) {
      steps.push({ hold: ["BLK"], keep: ["BLK"], ms: 42, gap: 0 });
    }

    const hold = curBlk ? ["BLK", ...parts] : parts;
    const keepBlk = curBlk && nextBlk;
    steps.push({
      hold,
      ...(keepBlk ? { keep: ["BLK"] } : {}),
      ms: isLast ? 130 : 72,
      ...(isLast ? {} : { gap: curBlk && nextExplicitBlk ? 65 : 44 })
    });
  }
  return steps;
}

// Parse PS1 MKT 11-button Brutality combo sequences (rapid close-range dial burst, ZERO BLK-buffering!).
// Enforces >=38ms neutral gap on consecutive identical buttons (HP,HP / LK,LK) so 60Hz PS1 never drops a tap,
// while staying ~820ms total so the entire 11-hit burst links cleanly inside the FINISH HIM Brutality window.
export function parseBrutalitySteps(inputStr) {
  if (!inputStr) return null;
  const rawTokens = String(inputStr)
    .replace(/,/g, " ")
    .replace(/\s*\+\s*/g, "+")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const mapTok = (t) => {
    const up = t.toUpperCase();
    if (up === "BL") return "BLK";
    if (["HP", "LP", "HK", "LK", "BLK", "RUN"].includes(up)) return up;
    return null;
  };
  const parsed = [];
  for (const tok of rawTokens) {
    const parts = tok.split("+").map(mapTok).filter(Boolean);
    if (!parts.length) return null;
    parsed.push(parts);
  }
  if (!parsed.length) return null;
  const steps = [];
  for (let i = 0; i < parsed.length; i++) {
    const parts = parsed[i];
    const nextParts = i + 1 < parsed.length ? parsed[i + 1] : null;
    const isLast = i === parsed.length - 1;
    const repeats = Boolean(nextParts && parts.some((p) => nextParts.includes(p)));
    steps.push({
      hold: parts,
      ms: isLast ? 95 : 48,
      ...(isLast ? {} : { gap: repeats ? 38 : 28 })
    });
  }
  return steps;
}

// Verified PlayStation 1 Mortal Kombat Trilogy 11-hit Brutalities (Close range on FINISH HIM!)
const PSX_MKT_BRUTALITIES = {
  kung_lao:         "HP, LP, LK, HK, BLK, HP, LP, LK, HK, BLK, HP",
  noob_saibot:      "HP, LK, LP, BLK, LK, HK, HP, LP, BLK, LK, HK",
  sub_zero:         "HP, LP, HP, BLK, LK, LK, HK, HK, LP, HP, LP",
  classic_sub_zero: "HP, HP, LK, BLK, HK, LK, HK, HP, LP, LP, LK",
  scorpion:         "HP, HP, BLK, HK, HK, LK, HK, HP, HP, LP, HP",
  rayden:           "HP, HP, LK, LK, LK, HK, LP, LP, LP, BLK, BLK",
  kitana:           "HP, HP, BLK, HK, BLK, LK, BLK, LP, BLK, HP, HK",
  mileena:          "HP, LP, HP, LK, HK, LK, HK, BLK, BLK, LP, HP",
  jade:             "HP, LK, HP, LP, HK, HK, LK, BLK, HP, LP, HK",
  sindel:           "HP, BLK, LK, HK, BLK, LK, HK, BLK, LP, HP, LK",
  sonya:            "HP, BLK, LK, HP, BLK, LK, HP, LP, BLK, LK, HK",
  kano:             "HP, LP, BLK, LP, HP, BLK, HK, LK, BLK, HK, LK",
  kabal:            "HP, BLK, LK, LK, LK, HK, LP, LP, LP, HP, LP",
  sheeva:           "HP, LP, BLK, HK, LK, BLK, HK, LK, HP, LP, LK",
  stryker:          "HP, LK, HP, HK, LK, HP, LP, HP, LK, HK, LK",
  shang_tsung:      "HP, BLK, BLK, BLK, LK, HP, LP, LK, LK, HK, HP",
  liu_kang:         "HP, LP, HP, BLK, LK, HK, LK, HK, LP, HP, LP",
  johnny_cage:      "HP, HK, LK, LP, HP, HK, HK, HP, HP, LP, HP",
  baraka:           "HP, HP, HP, LP, LP, BLK, HK, HK, LK, LK, BLK",
  jax:              "HP, HP, HP, BLK, LP, HP, HP, HP, BLK, LP, HP",
  reptile:          "HP, BLK, HK, HK, BLK, HP, LP, LK, LK, BLK, LP",
  ermac:            "HP, HP, LP, BLK, HK, LK, BLK, HP, LP, LK, HK",
  rain:             "HP, HP, BLK, LK, HK, BLK, LK, HK, BLK, HP, LP",
  smoke:            "HP, LK, HK, BLK, LK, HK, HP, LP, LK, HK, LP",
  human_smoke:      "HP, LP, LK, HK, BLK, LK, HK, HP, LP, LK, HP",
  cyrax:            "HP, HK, HP, HK, HK, HP, HK, HP, HK, LK, LP",
  sektor:           "HP, HP, LK, HK, BLK, BLK, LK, LK, HK, HK, LP",
  nightwolf:        "HP, HP, HK, LK, LK, BLK, BLK, LP, LP, HP, BLK"
};

function inferFinisherMeta(m) {
  const n = String(m.nameEn || "").toLowerCase();
  let kind = m.kind || "fatality";
  if (!m.kind) {
    if (n.includes("animality")) kind = "animality";
    else if (n.includes("friendship")) kind = "friendship";
    else if (n.includes("babality")) kind = "babality";
    else if (n.includes("stage")) kind = "stage";
    else if (n.includes("brutality")) kind = "brutality";
    else if (n.includes("throw") || n.includes("suplex") || n.includes("swing")) kind = "throw";
  }
  let range = m.range || "close";
  if (!m.range) {
    if (n.includes("far")) range = "far";
    else if (n.includes("mid")) range = "mid";
    else if (n.includes("sweep")) range = "sweep";
    else if (n.includes("any") || kind === "friendship" || kind === "babality") range = "any";
    else range = "close";
  }
  return { kind, range };
}

// Helper to enrich fighter moves with auto-parsed executable steps where applicable
function defineRoster(list, gameMode) {
  return list.map((f) => {
    const rawFinishers = [...(f.finishers || [])];
    if (
      gameMode === "mk" &&
      PSX_MKT_BRUTALITIES[f.id] &&
      !rawFinishers.some((m) => m.kind === "brutality")
    ) {
      rawFinishers.push({
        kind: "brutality",
        range: "close",
        nameEn: "Brutality (11-Hit Close)",
        nameRu: "Brutality (11 ударов вплотную)",
        input: PSX_MKT_BRUTALITIES[f.id]
      });
    }
    return {
      ...f,
      gameMode,
      aliases: f.aliases || [],
      specials: (f.specials || []).map((m, idx) => ({
        ...m,
        key: m.key || `${f.id}_s${idx + 1}`,
        steps: m.steps || parseMoveSteps(m.input)
      })),
      combos: (f.combos || []).map((m, idx) => ({
        ...m,
        key: m.key || `${f.id}_c${idx + 1}`,
        steps: m.steps || parseMoveSteps(m.input)
      })),
      finishers: rawFinishers.map((m, idx) => {
        const meta = inferFinisherMeta(m);
        return {
          ...m,
          key: m.key || `${f.id}_f${idx + 1}`,
          kind: meta.kind,
          range: meta.range,
          steps:
            m.steps ||
            (meta.kind === "brutality"
              ? parseBrutalitySteps(m.input)
              : gameMode === "mk"
                ? parseFinisherSteps(m.input)
                : parseMoveSteps(m.input))
        };
      })
    };
  });
}

export const MK_FIGHTERS = defineRoster([
  {
    id: "kung_lao",
    name: "Kung Lao",
    ru: "Кунг Лао",
    aliases: ["kunglao", "lao", "кунг лао", "лао"],
    pinned: true,
    tipEn: "Hat Throw controls mid-range space; Teleport (↓ ↑) breaks enemy rhythm!",
    tipRu: "Шляпа режет дистанцию, а Телепорт (↓ ↑) ломает темп любому сопернику!",
    specials: [
      { key: "kung_lao_hat", nameEn: "Hat Throw", nameRu: "Бросок шляпы", input: "← → LP" },
      { key: "kung_lao_teleport", nameEn: "Teleport", nameRu: "Телепорт", input: "↓ ↑" },
      { key: "kung_lao_spin", nameEn: "Spinning Shield", nameRu: "Вихрь-щит", input: "→ ↓ → RUN" },
      { nameEn: "Diving Kick", nameRu: "Пикирующий удар", input: "Air: ↓ + HK" }
    ],
    combos: [
      { nameEn: "Quick 3-Hit", nameRu: "Быстрый (3 удара)", input: "LK, LK, ← + HK" },
      { nameEn: "Classic 7-Hit", nameRu: "Фирменный (7 ударов)", input: "HP, LP, HP, LP, LK, LK, ← + HK" }
    ],
    finishers: [
      { kind: "fatality", range: "close", nameEn: "Fatality 1 — Hat Slice (Close)", nameRu: "Fatality 1 — Шляпа (Вплотную)", input: "→ → ← ↓ HP" },
      { kind: "fatality", range: "any", nameEn: "Fatality 2 — Tornado Spin (Anywhere)", nameRu: "Fatality 2 — Вихрь (Везде)", input: "RUN, BLK, RUN, BLK, ↓" },
      { kind: "animality", range: "close", nameEn: "Animality — Cheetah (Close)", nameRu: "Animality — Гепард (Вплотную)", input: "RUN, RUN, RUN, RUN, BLK" },
      { kind: "friendship", range: "any", nameEn: "Friendship — Fetch", nameRu: "Friendship — Апорт", input: "RUN, LP, RUN, LK" },
      { kind: "babality", range: "any", nameEn: "Babality", nameRu: "Babality", input: "↓ → → HP" },
      { kind: "stage", range: "close", nameEn: "Stage Fatality", nameRu: "Stage Fatality", input: "↓ ↓ → → LK" }
    ]
  },
  {
    id: "noob_saibot",
    name: "Noob Saibot",
    ru: "Нуб Сайбот",
    aliases: ["noob", "saibot", "нуб", "нуб сайбот"],
    pinned: true,
    tipEn: "Disabler Cloud (↓ → LP) turns off enemy blocking — follow up with a combo or throw!",
    tipRu: "Облако тьмы (↓ → LP) отключает врагу блок — сразу беги в комбо!",
    specials: [
      { key: "noob_cloud", nameEn: "Disabler Cloud (No Block!)", nameRu: "Облако тьмы (блок офф!)", input: "↓ → LP" },
      { key: "noob_teleport", nameEn: "Teleport Slam", nameRu: "Телепорт-слэм", input: "↓ ↑" },
      { key: "noob_shadow", nameEn: "Shadow Toss", nameRu: "Бросок тени", input: "→ → HP" }
    ],
    combos: [
      { nameEn: "Punch Chain", nameRu: "Серия руками", input: "HP, HP, LP, HK" },
      { nameEn: "Kick Chain", nameRu: "Серия ногами", input: "LK, LK, LK, LK" }
    ],
    finishers: [
      { kind: "fatality", range: "sweep", nameEn: "Fatality 1 — Shadow Spin (Sweep)", nameRu: "Fatality 1 — Вихрь тени (Подсечка)", input: "← ← → → HK" },
      { kind: "fatality", range: "close_mid", nameEn: "Fatality 2 — Endless Slam (Close-Mid)", nameRu: "Fatality 2 — Броски (Ближняя)", input: "↓ ↓ ↑ RUN" },
      { kind: "animality", range: "close", nameEn: "Animality — Anteater (Close)", nameRu: "Animality — Муравьед (Вплотную)", input: "← → ← → HK" },
      { kind: "friendship", range: "any", nameEn: "Friendship — Bowling", nameRu: "Friendship — Боулинг", input: "→ → ← HP" },
      { kind: "babality", range: "any", nameEn: "Babality", nameRu: "Babality", input: "→ → → LP" },
      { kind: "stage", range: "close", nameEn: "Stage Fatality", nameRu: "Stage Fatality", input: "→ ↓ → BLK" }
    ]
  },
  {
    id: "sub_zero",
    name: "Sub-Zero (MK3)",
    ru: "Саб-Зиро (без маски)",
    aliases: ["subzero", "unmasked sub-zero", "unmasked_sub_zero", "сабзиро", "саб-зиро"],
    pinned: true,
    tipEn: "Ice Freeze + Ice Clone (↓ ← LP) shut down rushdown; Ice Shower traps jumpers!",
    tipRu: "Заморозка и Ледяной клон (↓ ← LP) останавливают любой натиск!",
    specials: [
      { key: "subzero_freeze", nameEn: "Ice Freeze", nameRu: "Заморозка", input: "↓ → LP" },
      { key: "subzero_clone", nameEn: "Ice Clone", nameRu: "Ледяной клон", input: "↓ ← LP" },
      { key: "subzero_shower", nameEn: "Ice Shower", nameRu: "Ледяной дождь", input: "↓ → HP" },
      { key: "subzero_slide", nameEn: "Ice Slide", nameRu: "Ледяной подкат", input: "← + LP + BLK + LK" }
    ],
    combos: [
      { nameEn: "Cryo 6-Hit", nameRu: "Крио-серия (6 ударов)", input: "HP, HP, LP, LK, HK, ← + HK" },
      { nameEn: "Kick Chain", nameRu: "Серия ногами", input: "HK, HK, ← + HK" }
    ],
    finishers: [
      { kind: "fatality", range: "close", nameEn: "Fatality 1 — Overhead Snap (Close)", nameRu: "Fatality 1 — Перелом (Вплотную)", input: "BLK, BLK, RUN, BLK, RUN" },
      { kind: "fatality", range: "sweep", nameEn: "Fatality 2 — Ice Breath (Sweep)", nameRu: "Fatality 2 — Ледяное дыхание (Подсечка)", input: "← ← ↓ ← RUN" },
      { kind: "animality", range: "close", nameEn: "Animality — Polar Bear (Close)", nameRu: "Animality — Белый медведь (Вплотную)", input: "→ ↑ ↑" },
      { kind: "friendship", range: "any", nameEn: "Friendship — Snowman", nameRu: "Friendship — Снеговик", input: "LK, RUN, RUN, ↑" },
      { kind: "babality", range: "any", nameEn: "Babality", nameRu: "Babality", input: "↓ ← ← HK" },
      { kind: "stage", range: "close", nameEn: "Stage Fatality", nameRu: "Stage Fatality", input: "← ↓ → → HK" }
    ]
  },
  {
    id: "classic_sub_zero",
    name: "Classic Sub-Zero",
    ru: "Классический Саб-Зиро",
    aliases: ["sub_zero_classic", "classic sub", "классический саб-зиро", "классик саб"],
    tipEn: "Ground Ice (↓ ← LK) slips rushing enemies; classic Slide catches standing foes!",
    tipRu: "Ледяной пол (↓ ← LK) сбивает с ног, а Заморозка открывает классический апперкот!",
    specials: [
      { key: "csub_freeze", nameEn: "Ice Freeze", nameRu: "Заморозка", input: "↓ → LP" },
      { key: "csub_ground", nameEn: "Ground Ice", nameRu: "Ледяной пол", input: "↓ ← LK" },
      { key: "csub_slide", nameEn: "Ice Slide", nameRu: "Ледяной подкат", input: "← + LP + BLK + LK" }
    ],
    combos: [
      { nameEn: "Classic 4-Hit", nameRu: "Классика (4 удара)", input: "HP, HP, ↓ + LP, ↓ + HP" },
      { nameEn: "Kick Chain", nameRu: "Серия ногами", input: "LK, ← + HK, → + LK" }
    ],
    finishers: [
      { kind: "fatality", range: "close", nameEn: "Fatality 1 — Spine Rip (Close)", nameRu: "Fatality 1 — Позвоночник (Вплотную)", input: "↓ ↓ ↓ → HP" },
      { kind: "fatality", range: "close", nameEn: "Fatality 2 — Ice Spike (Close)", nameRu: "Fatality 2 — Ледяной шип (Вплотную)", input: "↓ → → → HP" },
      { kind: "friendship", range: "any", nameEn: "Friendship — Jack-in-the-Box", nameRu: "Friendship — Сюрприз", input: "↓ ← ← → LK" },
      { kind: "babality", range: "any", nameEn: "Babality", nameRu: "Babality", input: "↓ ← ← HK" },
      { kind: "stage", range: "close", nameEn: "Stage Fatality", nameRu: "Stage Fatality", input: "→ ↓ → → HP" }
    ]
  },
  {
    id: "scorpion",
    name: "Scorpion",
    ru: "Скорпион",
    aliases: ["скорпион"],
    tipEn: "Get Over Here! Spear (← ← LP) punishes whiffs and grants a free uppercut or combo.",
    tipRu: "Гарпун (← ← LP) ловит на промахе и даёт бесплатный апперкот или комбо.",
    specials: [
      { key: "scorpion_spear", nameEn: "Spear", nameRu: "Гарпун", input: "← ← LP" },
      { key: "scorpion_teleport", nameEn: "Teleport Punch", nameRu: "Телепорт-удар", input: "↓ ← HP" },
      { nameEn: "Air Throw", nameRu: "Воздушный бросок", input: "Air: BLK" }
    ],
    combos: [
      { nameEn: "Core 4-Hit", nameRu: "Базовый (4 удара)", input: "HP, HP, HK, ← + HK" },
      { nameEn: "Launcher Chain", nameRu: "С подбросом", input: "HP, HP, ↑ + LP" },
      { nameEn: "Kick Chain", nameRu: "Ноги", input: "HK, HK, LK, LK" }
    ],
    finishers: [
      { kind: "fatality", range: "mid", nameEn: "Fatality 1 — Toasty! (Mid)", nameRu: "Fatality 1 — Toasty! (Средняя)", input: "↓ ↓ ↑ HK" },
      { kind: "fatality", range: "close", nameEn: "Fatality 2 — Hell Hand (Close)", nameRu: "Fatality 2 — Рука из ада (Вплотную)", input: "→ → ↓ ↑ RUN" },
      { kind: "animality", range: "close", nameEn: "Animality — Penguin (Close)", nameRu: "Animality — Пингвин (Вплотную)", input: "→ ↑ ↑ HK" },
      { kind: "friendship", range: "any", nameEn: "Friendship — Skull Box", nameRu: "Friendship — Череп-сюрприз", input: "← → → ← LK" },
      { kind: "babality", range: "any", nameEn: "Babality", nameRu: "Babality", input: "↓ ← ← → HP" },
      { kind: "stage", range: "close", nameEn: "Stage Fatality", nameRu: "Stage Fatality", input: "→ ↑ ↑ LP" }
    ]
  },
  {
    id: "rayden",
    name: "Rayden",
    ru: "Рейден",
    aliases: ["raiden", "рейден"],
    tipEn: "Lightning (↓ → LP) zones cleanly, Electric Fly (← ← →) punishes jumps and gaps!",
    tipRu: "Молния (↓ → LP) держит дистанцию, а Торпеда (← ← →) влетает через пол-экрана!",
    specials: [
      { key: "rayden_lightning", nameEn: "Lightning Bolt", nameRu: "Молния", input: "↓ → LP" },
      { key: "rayden_torpedo", nameEn: "Electric Fly (Torpedo)", nameRu: "Торпеда", input: "← ← →" },
      { key: "rayden_teleport", nameEn: "Teleport", nameRu: "Телепорт", input: "↓ ↑" },
      { key: "rayden_reverse", nameEn: "Reverse Lightning", nameRu: "Обратная молния", input: "↓ ← LP" }
    ],
    combos: [
      { nameEn: "Thunder Chain", nameRu: "Громовая серия", input: "HP, HP, LP, HP" },
      { nameEn: "Kick Finisher", nameRu: "Серия ногами", input: "HK, HK, LK, ← + HK" }
    ],
    finishers: [
      {
        kind: "fatality",
        range: "close",
        nameEn: "Fatality 1 — Explosive Uppercut (Close)",
        nameRu: "Fatality 1 — Взрывной апперкот (Вплотную)",
        input: "Hold HP 3s, release",
        preHold: ["HP"],
        steps: [{ hold: ["HP"], ms: 2560, gap: 70 }]
      },
      {
        kind: "fatality",
        range: "close",
        nameEn: "Fatality 2 — Electrocution (Close)",
        nameRu: "Fatality 2 — Электрошок (Вплотную)",
        input: "Hold LK 3s, release, tap BLK + LK",
        preHold: ["LK"],
        steps: [
          { hold: ["LK"], ms: 2520, gap: 55 },
          { hold: ["BLK", "LK"], ms: 58, gap: 38 },
          { hold: ["BLK", "LK"], ms: 58, gap: 38 },
          { hold: ["BLK", "LK"], ms: 58, gap: 38 },
          { hold: ["BLK", "LK"], ms: 58, gap: 38 },
          { hold: ["BLK", "LK"], ms: 70 }
        ]
      },
      { kind: "animality", range: "mid", nameEn: "Animality — Electric Eel (Mid)", nameRu: "Animality — Угорь (Средняя)", input: "↓ → ↓ HK" },
      { kind: "friendship", range: "any", nameEn: "Friendship — Kidd Thunder", nameRu: "Friendship — Мини-Рейден", input: "↓ ← → HK" },
      { kind: "babality", range: "any", nameEn: "Babality", nameRu: "Babality", input: "↓ ↓ ↑ HK" },
      { kind: "stage", range: "close", nameEn: "Stage Fatality", nameRu: "Stage Fatality", input: "↓ ↓ ↓ HP" }
    ]
  },
  {
    id: "kitana",
    name: "Kitana",
    ru: "Китана",
    aliases: ["китана"],
    tipEn: "Fan Lift traps jumpers in midair for a free jump-kick + Fan Throw follow-up!",
    tipRu: "Подъём веером ловит в воздухе и открывает бесплатное комбо!",
    specials: [
      { key: "kitana_fan", nameEn: "Fan Throw", nameRu: "Бросок веера", input: "→ → HP + LP" },
      { key: "kitana_lift", nameEn: "Fan Lift", nameRu: "Подъём веером", input: "← ← ← HP" },
      { key: "kitana_wave", nameEn: "Square Wave Punch", nameRu: "Удар в полёте", input: "↓ ← HP" }
    ],
    combos: [
      { nameEn: "Punch Chain", nameRu: "Серия руками", input: "HP, HP, ← + LP, → + HP" },
      { nameEn: "Kick Chain", nameRu: "Серия ногами", input: "HK, HK, LK, ← + HK" }
    ],
    finishers: [
      { kind: "fatality", range: "close", nameEn: "Fatality 1 — Kiss of Death (Close)", nameRu: "Fatality 1 — Поцелуй смерти (Вплотную)", input: "RUN, RUN, BLK, BLK, LK" },
      { kind: "fatality", range: "close", nameEn: "Fatality 2 — Fan Decap (Close)", nameRu: "Fatality 2 — Веер (Вплотную)", input: "← ↓ → → HK" },
      { kind: "animality", range: "close", nameEn: "Animality — Killer Bunny (Close)", nameRu: "Animality — Кролик (Вплотную)", input: "↓ ↓ ↓ ↓ RUN" },
      { kind: "friendship", range: "any", nameEn: "Friendship — Bubbles", nameRu: "Friendship — Пузыри", input: "↓ ← → → LP" },
      { kind: "babality", range: "any", nameEn: "Babality", nameRu: "Babality", input: "→ → ↓ → HK" },
      { kind: "stage", range: "close", nameEn: "Stage Fatality", nameRu: "Stage Fatality", input: "→ ↓ ↓ LK" }
    ]
  },
  {
    id: "mileena",
    name: "Mileena",
    ru: "Милина",
    aliases: ["милина"],
    tipEn: "Rolling Thunder (← ← ↓ HK) ducks under high projectiles and pops opponents up!",
    tipRu: "Каток (← ← ↓ HK) проскальзывает под файерболами и подбрасывает врага!",
    specials: [
      { key: "mileena_sai", nameEn: "Sai Throw", nameRu: "Бросок саев", input: "← → HP" },
      { key: "mileena_roll", nameEn: "Rolling Thunder", nameRu: "Каток", input: "← ← ↓ HK" },
      { key: "mileena_tele", nameEn: "Teleport Kick", nameRu: "Телепорт-удар", input: "→ → LK" }
    ],
    combos: [
      { nameEn: "Frenzy Chain", nameRu: "Серия руками", input: "HP, HP, ↑ + LP, ↓ + LP" },
      { nameEn: "Kick Chain", nameRu: "Серия ногами", input: "HK, HK, ↑ + LK, ↑ + HK" }
    ],
    finishers: [
      { kind: "fatality", range: "close", nameEn: "Fatality 1 — Man-Eater (Close)", nameRu: "Fatality 1 — Поглощение (Вплотную)", input: "↓ → ↓ → LP" },
      { kind: "fatality", range: "far", nameEn: "Fatality 2 — Nail Spit (Far)", nameRu: "Fatality 2 — Гвозди (Дальняя)", input: "← ← ← → LK" },
      { kind: "animality", range: "close", nameEn: "Animality — Skunk (Close)", nameRu: "Animality — Скунс (Вплотную)", input: "→ ↓ ↓ → HK" },
      { kind: "friendship", range: "any", nameEn: "Friendship — Mirror", nameRu: "Friendship — Зеркало", input: "↓ ↓ ← → HP" },
      { kind: "babality", range: "any", nameEn: "Babality", nameRu: "Babality", input: "↓ ↓ → → HP" },
      { kind: "stage", range: "close", nameEn: "Stage Fatality", nameRu: "Stage Fatality", input: "↓ ↓ ↓ LP" }
    ]
  },
  {
    id: "jade",
    name: "Jade",
    ru: "Джейд",
    aliases: ["джейд"],
    tipEn: "Projectile Invincibility (← → HK) walks straight through fireballs; Boomerang controls space!",
    tipRu: "Щит (← → HK) проходит сквозь снаряды, а Бумеранг режет среднюю дистанцию!",
    specials: [
      { key: "jade_boomerang", nameEn: "Boomerang", nameRu: "Бумеранг", input: "← → LP" },
      { key: "jade_shadow_kick", nameEn: "Shadow Kick", nameRu: "Теневой удар", input: "↓ → LK" },
      { key: "jade_flash", nameEn: "Shadow Flash (No Projectiles)", nameRu: "Неуязвимость к снарядам", input: "← → HK" },
      { key: "jade_hi_boom", nameEn: "High Boomerang", nameRu: "Верхний бумеранг", input: "← → HP" },
      { key: "jade_lo_boom", nameEn: "Low Boomerang", nameRu: "Нижний бумеранг", input: "← → LK" }
    ],
    combos: [
      { nameEn: "Staff Chain", nameRu: "Серия руками", input: "HP, HP, ↓ + LP, ↓ + HP" },
      { nameEn: "Kick Chain", nameRu: "Серия ногами", input: "HK, HK, LK, ← + HK" }
    ],
    finishers: [
      { kind: "fatality", range: "close", nameEn: "Fatality 1 — Staff Shake (Close)", nameRu: "Fatality 1 — Посох-дрожь (Вплотную)", input: "↑ ↑ ↓ → HP" },
      { kind: "fatality", range: "close", nameEn: "Fatality 2 — Staff Impale (Close)", nameRu: "Fatality 2 — На посох (Вплотную)", input: "RUN, RUN, RUN, BLK, RUN" },
      { kind: "animality", range: "close", nameEn: "Animality — Cat (Close)", nameRu: "Animality — Кошка (Вплотную)", input: "→ ↓ → → LK" },
      { kind: "friendship", range: "any", nameEn: "Friendship — Pogo Stick", nameRu: "Friendship — Пого-стик", input: "← ↓ ← ← HK" },
      { kind: "babality", range: "any", nameEn: "Babality", nameRu: "Babality", input: "↓ ↓ → ↓ HK" },
      { kind: "stage", range: "close", nameEn: "Stage Fatality", nameRu: "Stage Fatality", input: "← → ↓ RUN" }
    ]
  },
  {
    id: "sindel",
    name: "Sindel",
    ru: "Синдел",
    aliases: ["синдел"],
    tipEn: "Banshee Scream stuns completely — follow with a dial-a-combo or uppercut!",
    tipRu: "Крик (→ → → HP) оглушает на месте — сразу добивай серией или апперкотом!",
    specials: [
      { key: "sindel_scream", nameEn: "Banshee Scream", nameRu: "Крик баньши", input: "→ → → HP" },
      { key: "sindel_fireball", nameEn: "Fireball", nameRu: "Файербол", input: "→ → LP" },
      { key: "sindel_double", nameEn: "Double Fireball", nameRu: "Двойной файербол", input: "← ← → LP" },
      { key: "sindel_levitate", nameEn: "Levitate", nameRu: "Левитация", input: "← ← → HK" }
    ],
    combos: [
      { nameEn: "Launcher Chain", nameRu: "Серия с подбросом", input: "HK, HP, HP, ↓ + HP" },
      { nameEn: "Kick Chain", nameRu: "Ноги", input: "HK, HK, ← + HK" }
    ],
    finishers: [
      { kind: "fatality", range: "sweep", nameEn: "Fatality 1 — Scream Skin (Sweep)", nameRu: "Fatality 1 — Крик (Подсечка)", input: "RUN, RUN, BLK, RUN, BLK" },
      { kind: "fatality", range: "close", nameEn: "Fatality 2 — Hair Spin (Close)", nameRu: "Fatality 2 — Вихрь волос (Вплотную)", input: "RUN, BLK, BLK, RUN + BLK" },
      { kind: "animality", range: "any", nameEn: "Animality — Wasp (Anywhere)", nameRu: "Animality — Оса (Везде)", input: "→ → ↑ HP" },
      { kind: "friendship", range: "any", nameEn: "Friendship — Football", nameRu: "Friendship — Футбол", input: "RUN, RUN, RUN, RUN, RUN, ↑" },
      { kind: "babality", range: "any", nameEn: "Babality", nameRu: "Babality", input: "RUN, RUN, RUN, ↑" },
      { kind: "stage", range: "close", nameEn: "Stage Fatality", nameRu: "Stage Fatality", input: "↓ ↓ ↓ LP" }
    ]
  },
  {
    id: "sonya",
    name: "Sonya Blade",
    ru: "Соня",
    aliases: ["sonya", "sonya blade", "соня"],
    tipEn: "Leg Grab (↓ + LP + BLK) yanks blocking rivals out of rhythm; Energy Rings zone fast!",
    tipRu: "Захват ногами (↓ + LP + BLK) и Кольца энергии (↓ → LP) держат бешеную скорость!",
    specials: [
      { key: "sonya_rings", nameEn: "Energy Rings", nameRu: "Кольца энергии", input: "↓ → LP" },
      { key: "sonya_leggrab", nameEn: "Leg Grab", nameRu: "Захват ногами", input: "↓ + LP + BLK" },
      { key: "sonya_wave", nameEn: "Square Wave Punch", nameRu: "Удар в прыжке", input: "→ ← HP" },
      { key: "sonya_bike", nameEn: "Upward Bicycle Kick", nameRu: "Велосипед вверх", input: "← ← ↓ HK" }
    ],
    combos: [
      { nameEn: "Core 6-Hit", nameRu: "Базовая (6 ударов)", input: "HK, HK, HP, HP, LP, ← + HP" },
      { nameEn: "Quick Kicks", nameRu: "Быстрые ноги", input: "HK, HK, ← + HK" }
    ],
    finishers: [
      { kind: "fatality", range: "any", nameEn: "Fatality 1 — Kiss of Death (Anywhere)", nameRu: "Fatality 1 — Поцелуй (Везде)", input: "← → ↓ ↓ RUN" },
      { kind: "fatality", range: "far", nameEn: "Fatality 2 — Energy Bubble (Far)", nameRu: "Fatality 2 — Сфера (Дальняя)", input: "↑ ↑ ← ↓ RUN" },
      { kind: "animality", range: "close", nameEn: "Animality — Hawk (Close)", nameRu: "Animality — Ястреб (Вплотную)", input: "← → ↓ → HP" },
      { kind: "friendship", range: "any", nameEn: "Friendship — Flowers", nameRu: "Friendship — Цветы", input: "← → ← ↓ RUN" },
      { kind: "babality", range: "any", nameEn: "Babality", nameRu: "Babality", input: "↓ ↓ → LK" },
      { kind: "stage", range: "close", nameEn: "Stage Fatality", nameRu: "Stage Fatality", input: "→ → ↓ HP" }
    ]
  },
  {
    id: "kano",
    name: "Kano",
    ru: "Кано",
    aliases: ["кано"],
    tipEn: "Knife Throw (↓ ← HP) and Cannonball punish sloppy approaches; Chokehold melts up close!",
    tipRu: "Нож (↓ ← HP) и Захват за горло (↓ → LP) — идеально, чтобы дразнить Соню!",
    specials: [
      { key: "kano_knife", nameEn: "Knife Throw", nameRu: "Бросок ножа", input: "↓ ← HP" },
      { key: "kano_uppercut", nameEn: "Knife Uppercut", nameRu: "Апперкот ножом", input: "↓ → HP" },
      { key: "kano_choke", nameEn: "Chokehold", nameRu: "Удушение", input: "↓ → LP" },
      { key: "kano_upball", nameEn: "Upward Cannonball", nameRu: "Пушечный шар вверх", input: "→ ↓ → HK" },
      { nameEn: "Cannonball", nameRu: "Пушечный шар", input: "Hold LK 3s, release" }
    ],
    combos: [
      { nameEn: "Brutal Chain", nameRu: "Жёсткая серия", input: "HP, HP, ↓ + LP, ↓ + HP" },
      { nameEn: "Kick Chain", nameRu: "Ноги", input: "HK, HK, LK, ← + HK" }
    ],
    finishers: [
      { kind: "fatality", range: "close", nameEn: "Fatality 1 — Skeleton Rip (Close)", nameRu: "Fatality 1 — Скелет (Вплотную)", input: "LP, →, ↓, ↓, LP" },
      { kind: "fatality", range: "sweep", nameEn: "Fatality 2 — Eye Laser (Sweep)", nameRu: "Fatality 2 — Лазер (Подсечка)", input: "LP, BLK, BLK, HK" },
      { kind: "animality", range: "close", nameEn: "Animality — Tarantula (Close)", nameRu: "Animality — Тарантул (Вплотную)", input: "HP, HP, HP, BLK" },
      { kind: "friendship", range: "any", nameEn: "Friendship — Bubble Gum", nameRu: "Friendship — Жвачка", input: "LK, RUN, RUN, HK" },
      { kind: "babality", range: "any", nameEn: "Babality", nameRu: "Babality", input: "→ → ↓ ↓ LK" },
      { kind: "stage", range: "close", nameEn: "Stage Fatality", nameRu: "Stage Fatality", input: "↑ ↑ ← LK" }
    ]
  },
  {
    id: "kabal",
    name: "Kabal",
    ru: "Кабал",
    aliases: ["кабал"],
    tipEn: "Nomad Dash (← → LK) spins rivals helplessly — follow with a full combo every time!",
    tipRu: "Рывок-вихрь (← → LK) закручивает врага на месте — бесплатное комбо!",
    specials: [
      { key: "kabal_spin", nameEn: "Nomad Dash (Spin!)", nameRu: "Вихревой рывок", input: "← → LK" },
      { key: "kabal_plasma", nameEn: "Eye Spark", nameRu: "Выстрел из глаз", input: "← ← HP" },
      { key: "kabal_saw", nameEn: "Ground Saw", nameRu: "Пила по земле", input: "← ← ← RUN" }
    ],
    combos: [
      { nameEn: "Hook Chain", nameRu: "Серия крюками", input: "LK, LK, HP, HP, ↓ + HP" },
      { nameEn: "Kick Chain", nameRu: "Ноги", input: "LK, LK, HK, ← + HK" }
    ],
    finishers: [
      { kind: "fatality", range: "sweep", nameEn: "Fatality 1 — Head Inflate (Sweep)", nameRu: "Fatality 1 — Надувание (Подсечка)", input: "↓ ↓ ← → BLK" },
      { kind: "fatality", range: "close", nameEn: "Fatality 2 — Scream Mask (Close)", nameRu: "Fatality 2 — Маска ужаса (Вплотную)", input: "RUN, BLK, BLK, BLK, HK" },
      { kind: "animality", range: "close", nameEn: "Animality — Rhino (Close)", nameRu: "Animality — Носорог (Вплотную)", input: "HP, HP, → → HK" },
      { kind: "friendship", range: "any", nameEn: "Friendship — Marshmallow", nameRu: "Friendship — Зефир", input: "RUN, LK, RUN, RUN, ↑" },
      { kind: "babality", range: "any", nameEn: "Babality", nameRu: "Babality", input: "RUN, RUN, LK" },
      { kind: "stage", range: "close", nameEn: "Stage Fatality", nameRu: "Stage Fatality", input: "BLK, BLK, HK" }
    ]
  },
  {
    id: "sheeva",
    name: "Sheeva",
    ru: "Шива",
    aliases: ["шива"],
    tipEn: "Teleport Stomp (↓ ↑) crushes projectile spammers; Ground Stomp shakes the entire arena!",
    tipRu: "Телепорт-прыжок (↓ ↑) падает прямо на голову, а Топот трясёт всю арену!",
    specials: [
      { key: "sheeva_stomp", nameEn: "Teleport Stomp", nameRu: "Телепорт-удар сверху", input: "↓ ↑" },
      { key: "sheeva_fireball", nameEn: "Fireball", nameRu: "Огненный шар", input: "↓ → HP" },
      { key: "sheeva_quake", nameEn: "Ground Stomp", nameRu: "Землетрясение", input: "← ↓ ← HK" }
    ],
    combos: [
      { nameEn: "Four-Arm Crush", nameRu: "Серия руками", input: "HP, HP, LP, → + HP" },
      { nameEn: "Heavy Kicks", nameRu: "Мощные ноги", input: "HK, HK, LK, ← + HK" }
    ],
    finishers: [
      { kind: "fatality", range: "close", nameEn: "Fatality 1 — Hammer Pound (Close)", nameRu: "Fatality 1 — Забить в пол (Вплотную)", input: "→ ↓ ↓ → LP" },
      { kind: "fatality", range: "close", nameEn: "Fatality 2 — Skin Rip (Close)", nameRu: "Fatality 2 — Снять кожу (Вплотную)", input: "HK, ←, →, →, HK" },
      { kind: "animality", range: "close", nameEn: "Animality — Scorpion (Close)", nameRu: "Animality — Скорпион (Вплотную)", input: "RUN, BLK, BLK, BLK, BLK" },
      { kind: "friendship", range: "any", nameEn: "Friendship — Plate Spin", nameRu: "Friendship — Тарелки", input: "→ → ↓ → HP" },
      { kind: "babality", range: "any", nameEn: "Babality", nameRu: "Babality", input: "↓ ↓ ↓ ← HK" },
      { kind: "stage", range: "close", nameEn: "Stage Fatality", nameRu: "Stage Fatality", input: "↓ → ↓ → LP" }
    ]
  },
  {
    id: "stryker",
    name: "Stryker",
    ru: "Страйкер",
    aliases: ["страйкер"],
    tipEn: "Riot Gun (← → HP) is super fast and Baton Trip (→ ← LP) catches standing pressure!",
    tipRu: "Пистолет (← → HP) стреляет почти мгновенно, а подножка дубинкой сбивает ритм!",
    specials: [
      { key: "stryker_gun", nameEn: "Riot Gun", nameRu: "Пистолет", input: "← → HP" },
      { key: "stryker_grenade_hi", nameEn: "High Grenade", nameRu: "Верхняя граната", input: "↓ ← HP" },
      { key: "stryker_grenade_lo", nameEn: "Low Grenade", nameRu: "Нижняя граната", input: "↓ ← LP" },
      { key: "stryker_trip", nameEn: "Baton Trip", nameRu: "Подножка дубинкой", input: "→ ← LP" },
      { key: "stryker_toss", nameEn: "Baton Toss", nameRu: "Бросок через себя", input: "→ → HK" }
    ],
    combos: [
      { nameEn: "Riot Chain", nameRu: "Полицейская серия", input: "LK, HP, HP, LP" },
      { nameEn: "Kick Chain", nameRu: "Ноги", input: "HK, LK, ← + LP, ← + HK" }
    ],
    finishers: [
      { kind: "fatality", range: "close", nameEn: "Fatality 1 — C4 Bomb (Close)", nameRu: "Fatality 1 — Взрывчатка (Вплотную)", input: "↓ → ↓ → BLK" },
      { kind: "fatality", range: "far", nameEn: "Fatality 2 — Taser (Far)", nameRu: "Fatality 2 — Шокер (Дальняя)", input: "→ → → LK" },
      { kind: "animality", range: "sweep", nameEn: "Animality — T-Rex (Sweep)", nameRu: "Animality — Тираннозавр (Подсечка)", input: "RUN, RUN, RUN, BLK" },
      { kind: "friendship", range: "any", nameEn: "Friendship — Crossing Guard", nameRu: "Friendship — Регулировщик", input: "LP, RUN, RUN, LP" },
      { kind: "babality", range: "any", nameEn: "Babality", nameRu: "Babality", input: "↓ → → ← HP" },
      { kind: "stage", range: "close", nameEn: "Stage Fatality", nameRu: "Stage Fatality", input: "→ ↑ ↑ HK" }
    ]
  },
  {
    id: "shang_tsung",
    name: "Shang Tsung",
    ru: "Шанг Цунг",
    aliases: ["shang", "tsung", "шанг цунг", "шанг"],
    tipEn: "Triple Fireball & Ground Eruption flood the screen — classic zoning nightmare!",
    tipRu: "Тройной череп и Извержение из-под земли закрывают вообще всю арену!",
    specials: [
      { key: "shang_fire1", nameEn: "Fire Skull", nameRu: "Огненный череп", input: "← ← HP" },
      { key: "shang_fire2", nameEn: "Double Skull", nameRu: "Двойной череп", input: "← ← → HP" },
      { key: "shang_fire3", nameEn: "Triple Skull", nameRu: "Тройной череп", input: "← ← → → HP" },
      { key: "shang_eruption", nameEn: "Volcanic Eruption", nameRu: "Извержение снизу", input: "→ ← ← LK" }
    ],
    combos: [
      { nameEn: "Sorcerer 5-Hit", nameRu: "Серия колдуна (5 ударов)", input: "LK, HP, HP, LP, ← + HK" },
      { nameEn: "Kick Chain", nameRu: "Ноги", input: "HK, HK, ← + HK" }
    ],
    finishers: [
      { kind: "fatality", range: "close", nameEn: "Fatality 1 — Soul Steal (Close)", nameRu: "Fatality 1 — Кража души (Вплотную)", input: "RUN, BLK, RUN, BLK" },
      { kind: "fatality", range: "close", nameEn: "Fatality 2 — Bed of Spikes (Close)", nameRu: "Fatality 2 — Шипы (Вплотную)", input: "↓ → → ↓ LP" },
      { kind: "animality", range: "sweep", nameEn: "Animality — Cobra (Sweep)", nameRu: "Animality — Кобра (Подсечка)", input: "RUN, RUN, RUN" },
      { kind: "friendship", range: "any", nameEn: "Friendship — Joust Ostrich", nameRu: "Friendship — Страус", input: "LK, RUN, RUN, ↓" },
      { kind: "babality", range: "any", nameEn: "Babality", nameRu: "Babality", input: "RUN, RUN, RUN, LK" },
      { kind: "stage", range: "close", nameEn: "Stage Fatality", nameRu: "Stage Fatality", input: "↑ ↑ ← LP" }
    ]
  },
  {
    id: "liu_kang",
    name: "Liu Kang",
    ru: "Лю Канг",
    aliases: ["liukang", "liu", "лю канг", "лю"],
    tipEn: "High/Low Fireballs mix up guards; Bicycle Kick (Hold LK 3s, release) melts close up!",
    tipRu: "Файерболы + Удар дракона (→ → HK) + Велосипед (зажми LK на 3с и отпусти)!",
    specials: [
      { key: "liu_fire_hi", nameEn: "High Fireball", nameRu: "Верхний файербол", input: "→ → HP" },
      { key: "liu_fire_lo", nameEn: "Low Fireball", nameRu: "Нижний файербол", input: "→ → LP" },
      { key: "liu_flying", nameEn: "Flying Dragon Kick", nameRu: "Удар дракона в полёте", input: "→ → HK" },
      { key: "liu_bicycle", nameEn: "Bicycle Kick", nameRu: "Велосипед", input: "Hold LK 3s, release" },
      { nameEn: "Air Fireball", nameRu: "Файербол в прыжке", input: "Air: → → HP" }
    ],
    combos: [
      { nameEn: "Dragon 7-Hit", nameRu: "Серия дракона (7 ударов)", input: "HP, HP, BLK, LK, LK, HK, LK" },
      { nameEn: "Quick Kicks", nameRu: "Быстрые ноги", input: "LK, LK, HK, LK" }
    ],
    finishers: [
      { kind: "fatality", range: "any", nameEn: "Fatality 1 — Flame Transform (Anywhere)", nameRu: "Fatality 1 — Огонь (Везде)", input: "→ → ↓ ↓ LK" },
      { kind: "fatality", range: "any", nameEn: "Fatality 2 — Arcade Drop (Anywhere)", nameRu: "Fatality 2 — Автомат MK1 (Везде)", input: "↑ ↓ ↑ ↑ RUN + BLK" },
      { kind: "animality", range: "sweep", nameEn: "Animality — Dragon (Sweep)", nameRu: "Animality — Дракон (Подсечка)", input: "↓ ↓ ↑" },
      { kind: "friendship", range: "any", nameEn: "Friendship — Shadow Puppet", nameRu: "Friendship — Театр теней", input: "RUN, RUN, RUN, ↓ + RUN" },
      { kind: "babality", range: "any", nameEn: "Babality", nameRu: "Babality", input: "↓ ↓ ↓ HK" },
      { kind: "stage", range: "close", nameEn: "Stage Fatality", nameRu: "Stage Fatality", input: "RUN, BLK, BLK, LK" }
    ]
  },
  {
    id: "johnny_cage",
    name: "Johnny Cage",
    ru: "Джонни Кейдж",
    aliases: ["cage", "johnny", "кейдж", "джонни"],
    tipEn: "Shadow Kick (← → LK) punishes gaps; Shadow Uppercut (← ↓ ← HP) owns anti-air!",
    tipRu: "Теневой удар (← → LK), Апперкот (← ↓ ← HP) и Шпагат (← + LP + BLK) — стиль Голливуда!",
    specials: [
      { key: "cage_shadow", nameEn: "Shadow Kick", nameRu: "Теневой удар", input: "← → LK" },
      { key: "cage_upper", nameEn: "Shadow Uppercut", nameRu: "Теневой апперкот", input: "← ↓ ← HP" },
      { key: "cage_bolt_hi", nameEn: "High Green Bolt", nameRu: "Верхняя сфера", input: "→ ↓ ← HP" },
      { key: "cage_bolt_lo", nameEn: "Low Green Bolt", nameRu: "Нижняя сфера", input: "← ↓ → LP" },
      { key: "cage_split", nameEn: "Low Blow Split", nameRu: "Шпагат", input: "← + LP + BLK" }
    ],
    combos: [
      { nameEn: "Hollywood 4-Hit", nameRu: "Серия руками", input: "HP, HP, LP, ↓ + LP" },
      { nameEn: "Kick Chain", nameRu: "Ноги", input: "LK, LK, HK, LK, LK" }
    ],
    finishers: [
      { kind: "fatality", range: "close", nameEn: "Fatality 1 — Decap Uppercut (Close)", nameRu: "Fatality 1 — Апперкот (Вплотную)", input: "↓ ↓ → → LP" },
      { kind: "fatality", range: "close", nameEn: "Fatality 2 — Back Breaker (Close)", nameRu: "Fatality 2 — Хребет (Вплотную)", input: "↓ ↓ → → LK" },
      { kind: "animality", range: "close", nameEn: "Animality — Kangaroo (Close)", nameRu: "Animality — Кенгуру (Вплотную)", input: "↓ → → HK" },
      { kind: "friendship", range: "any", nameEn: "Friendship — Autograph", nameRu: "Friendship — Автограф", input: "↓ ↓ ↓ ↓ LK" },
      { kind: "babality", range: "any", nameEn: "Babality", nameRu: "Babality", input: "→ ← ← HK" },
      { kind: "stage", range: "close", nameEn: "Stage Fatality", nameRu: "Stage Fatality", input: "↓ ← → → HK" }
    ]
  },
  {
    id: "baraka",
    name: "Baraka",
    ru: "Барака",
    aliases: ["барака"],
    tipEn: "Blade Fury shreds anyone rushing in without block; Blade Spark keeps them honest!",
    tipRu: "Мясорубка лезвиями (← ← ← LP) перемалывает любого, кто лезет в ближний бой!",
    specials: [
      { key: "baraka_spark", nameEn: "Blade Spark", nameRu: "Искра лезвий", input: "↓ ← HP" },
      { key: "baraka_shred", nameEn: "Blade Fury", nameRu: "Мясорубка лезвий", input: "← ← ← LP" },
      { key: "baraka_swipe", nameEn: "Blade Swipe", nameRu: "Размашистый удар", input: "← + HP" },
      { key: "baraka_spin", nameEn: "Blade Spin", nameRu: "Вихрь лезвий", input: "→ ↓ → BLK" }
    ],
    combos: [
      { nameEn: "Tarkatan Chain", nameRu: "Серия лезвиями", input: "HP, HP, ← + HP" },
      { nameEn: "Kick Chain", nameRu: "Ноги", input: "HK, HK, ← + HK" }
    ],
    finishers: [
      { kind: "fatality", range: "close", nameEn: "Fatality 1 — Blade Decap (Close)", nameRu: "Fatality 1 — Снос головы (Вплотную)", input: "← ← ← ← HP" },
      { kind: "fatality", range: "close", nameEn: "Fatality 2 — Blade Lift (Close)", nameRu: "Fatality 2 — На лезвия (Вплотную)", input: "← → ↓ → LP" },
      { kind: "animality", range: "close", nameEn: "Animality — Vulture (Close)", nameRu: "Animality — Стервятник (Вплотную)", input: "HP, →, ←, ↓, →" },
      { kind: "friendship", range: "any", nameEn: "Friendship — Gift Box", nameRu: "Friendship — Подарок", input: "↓ → → HK" },
      { kind: "babality", range: "any", nameEn: "Babality", nameRu: "Babality", input: "→ → → HK" },
      { kind: "stage", range: "close", nameEn: "Stage Fatality", nameRu: "Stage Fatality", input: "LK, RUN, RUN, RUN, RUN" }
    ]
  },
  {
    id: "jax",
    name: "Jax",
    ru: "Джакс",
    aliases: ["джакс"],
    tipEn: "Gotcha Grab & Dash Punch hit like a freight train; Ground Pound can't be blocked standing!",
    tipRu: "Хватка (→ → LP) и Рывок-удар (→ → HK) сносят пол-полоски с грохотом!",
    specials: [
      { key: "jax_missile", nameEn: "Single Missile", nameRu: "Ракета", input: "← → HP" },
      { key: "jax_double", nameEn: "Double Missile", nameRu: "Двойная ракета", input: "→ → ← ← HP" },
      { key: "jax_gotcha", nameEn: "Gotcha Grab", nameRu: "Хватка Джакса", input: "→ → LP" },
      { key: "jax_dash", nameEn: "Dash Punch", nameRu: "Рывок-удар", input: "→ → HK" },
      { nameEn: "Ground Pound", nameRu: "Удар по земле", input: "Hold LK 3s, release" }
    ],
    combos: [
      { nameEn: "Heavy 7-Hit", nameRu: "Тяжёлая (7 ударов)", input: "HK, HK, ↓ + HP, HP, BLK, LP, ← + HP" },
      { nameEn: "Quick 3-Hit", nameRu: "Быстрая тройка", input: "HP, HP, BLK, LP" }
    ],
    finishers: [
      { kind: "fatality", range: "close", nameEn: "Fatality 1 — Arm Slice (Close)", nameRu: "Fatality 1 — Лезвия (Вплотную)", input: "↑ ↓ → ↑ BLK" },
      { kind: "fatality", range: "far", nameEn: "Fatality 2 — Giant Stomp (Far)", nameRu: "Fatality 2 — Гигант (Дальняя)", input: "RUN, BLK, RUN, RUN, LK" },
      { kind: "animality", range: "close", nameEn: "Animality — Lion (Close)", nameRu: "Animality — Лев (Вплотную)", input: "LP, → → ↓ LP" },
      { kind: "friendship", range: "any", nameEn: "Friendship — Jump Rope", nameRu: "Friendship — Скакалка", input: "LK, RUN, RUN, LK" },
      { kind: "babality", range: "any", nameEn: "Babality", nameRu: "Babality", input: "↓ ↓ ↓ LK" },
      { kind: "stage", range: "close", nameEn: "Stage Fatality", nameRu: "Stage Fatality", input: "↓ → ↓ LP" }
    ]
  },
  {
    id: "reptile",
    name: "Reptile",
    ru: "Рептилия",
    aliases: ["рептилия"],
    tipEn: "Slow Forceball + Slide traps opponents in a nasty juggle setup!",
    tipRu: "Медленный шар + Подкат (← + LP + BLK + LK) загоняют врага в угол!",
    specials: [
      { key: "reptile_spit", nameEn: "Acid Spit", nameRu: "Плевок кислотой", input: "→ → HP" },
      { key: "reptile_fast", nameEn: "Fast Forceball", nameRu: "Быстрый шар", input: "→ → HP + LP" },
      { key: "reptile_slow", nameEn: "Slow Forceball", nameRu: "Медленный шар", input: "← ← HP + LP" },
      { key: "reptile_slide", nameEn: "Slide", nameRu: "Подкат", input: "← + LP + BLK + LK" },
      { key: "reptile_elbow", nameEn: "Running Elbow", nameRu: "Рывок локтем", input: "← → LK" },
      { key: "reptile_invis", nameEn: "Invisibility", nameRu: "Невидимость", input: "↑ ↓ HK" }
    ],
    combos: [
      { nameEn: "Acid 4-Hit", nameRu: "Кислотная 4-ка", input: "HP, HP, HK, ← + HK" },
      { nameEn: "Acid Chain", nameRu: "Серия руками", input: "HP, HP, ↓ + LP" },
      { nameEn: "Kick Chain", nameRu: "Ноги", input: "HK, HK, ← + HK" }
    ],
    finishers: [
      { kind: "fatality", range: "mid", nameEn: "Fatality 1 — Tongue Eat (Mid)", nameRu: "Fatality 1 — Язык (Средняя)", input: "← → ↓ BLK" },
      { kind: "fatality", range: "mid", nameEn: "Fatality 2 — Acid Vomit (Mid)", nameRu: "Fatality 2 — Кислота (Средняя)", input: "→ → ↑ ↑ HK" },
      { kind: "animality", range: "close", nameEn: "Animality — Monkey (Close)", nameRu: "Animality — Обезьяна (Вплотную)", input: "↓ ↓ ↓ ↑ HK" },
      { kind: "friendship", range: "any", nameEn: "Friendship — Snake Box", nameRu: "Friendship — Змейка", input: "↓ → → ← HK" },
      { kind: "babality", range: "any", nameEn: "Babality", nameRu: "Babality", input: "→ → ← ↓ LK" },
      { kind: "stage", range: "close", nameEn: "Stage Fatality", nameRu: "Stage Fatality", input: "BLK, RUN, BLK, BLK" }
    ]
  },
  {
    id: "ermac",
    name: "Ermac",
    ru: "Ермак",
    aliases: ["ермак"],
    tipEn: "Telekinetic Slam (↓ ← HK) lifts foes for huge juggle combos — easiest high-damage special!",
    tipRu: "Телекинез (↓ ← HK) швыряет врага об пол и открывает дикий джаггл!",
    specials: [
      { key: "ermac_slam", nameEn: "Telekinetic Slam", nameRu: "Телекинез", input: "↓ ← HK" },
      { key: "ermac_fireball", nameEn: "Green Fireball", nameRu: "Зелёный шар", input: "↓ ← LP" },
      { key: "ermac_teleport", nameEn: "Teleport Punch", nameRu: "Телепорт-удар", input: "↓ ← HP" }
    ],
    combos: [
      { nameEn: "Soul Chain", nameRu: "Серия душ", input: "HP, HP, ← + LP, ↓ + ← + HK" },
      { nameEn: "Kick Chain", nameRu: "Ноги", input: "HK, HK, LK, ← + HK" }
    ],
    finishers: [
      { kind: "fatality", range: "close", nameEn: "Fatality 1 — Tele-Slam Rip (Close)", nameRu: "Fatality 1 — Телекинез (Вплотную)", input: "RUN, BLK, RUN, RUN, HK" },
      { kind: "fatality", range: "sweep", nameEn: "Fatality 2 — Uppercut Decap (Sweep)", nameRu: "Fatality 2 — Апперкот (Подсечка)", input: "↓ ↑ ↓ ↓ ↓ BLK" },
      { kind: "animality", range: "close", nameEn: "Animality — Frog (Close)", nameRu: "Animality — Лягушка (Вплотную)", input: "← ← → → LK" },
      { kind: "friendship", range: "any", nameEn: "Friendship — Magic Rabbit", nameRu: "Friendship — Фокус", input: "→ → → HP" },
      { kind: "babality", range: "any", nameEn: "Babality", nameRu: "Babality", input: "↓ ↓ ← → HP" },
      { kind: "stage", range: "close", nameEn: "Stage Fatality", nameRu: "Stage Fatality", input: "RUN, RUN, RUN, RUN, LK" }
    ]
  },
  {
    id: "rain",
    name: "Rain",
    ru: "Рейн",
    aliases: ["рейн"],
    tipEn: "Sky Lightning (← ← HP) strikes anywhere; Super Roundhouse kicks foes across the screen!",
    tipRu: "Молния с неба (← ← HP) достаёт где угодно, а Супер-вертушка выкидывает за край экрана!",
    specials: [
      { key: "rain_lightning", nameEn: "Sky Lightning", nameRu: "Молния с неба", input: "← ← HP" },
      { key: "rain_bubble", nameEn: "Water Bubble", nameRu: "Водяная сфера", input: "↓ → HP" },
      { key: "rain_roundhouse", nameEn: "Super Roundhouse", nameRu: "Супер-вертушка", input: "← + HK" }
    ],
    combos: [
      { nameEn: "Storm Chain", nameRu: "Штормовая серия", input: "HP, HP, LP, HP" },
      { nameEn: "Kick Chain", nameRu: "Ноги", input: "HK, HK, LK, HK, ← + HK" }
    ],
    finishers: [
      { kind: "fatality", range: "close", nameEn: "Fatality 1 — Upside Down (Close)", nameRu: "Fatality 1 — Разряд вверх (Вплотную)", input: "→ → ↓ HP" },
      { kind: "fatality", range: "far_mid", nameEn: "Fatality 2 — Lightning Strike (Half-Screen)", nameRu: "Fatality 2 — Удар молнии (Пол-экрана)", input: "↓ ↓ ← → HK" },
      { kind: "animality", range: "sweep_close", nameEn: "Animality — Elephant (Sweep)", nameRu: "Animality — Слон (Подсечка)", input: "BLK, BLK, RUN, RUN, BLK" },
      { kind: "friendship", range: "any", nameEn: "Friendship — Purple Rain", nameRu: "Friendship — Дождь", input: "→ → → LP" },
      { kind: "babality", range: "any", nameEn: "Babality", nameRu: "Babality", input: "→ ← ← HP" },
      { kind: "stage", range: "close", nameEn: "Stage Fatality", nameRu: "Stage Fatality", input: "→ ↓ → LP" }
    ]
  },
  {
    id: "smoke",
    name: "Cyber Smoke",
    ru: "Кибер-Смоук",
    aliases: ["cyber smoke", "cyber_smoke", "смоук", "кибер-смоук"],
    tipEn: "Harpoon (← ← LP) + Teleport Uppercut (→ → LK) give relentless speed and pressure!",
    tipRu: "Гарпун (← ← LP) и Телепорт-апперкот (→ → LK) делают Смоука машиной прессинга!",
    specials: [
      { key: "smoke_spear", nameEn: "Chest Harpoon", nameRu: "Гарпун", input: "← ← LP" },
      { key: "smoke_teleport", nameEn: "Teleport Uppercut", nameRu: "Телепорт-апперкот", input: "→ → LK" },
      { key: "smoke_invis", nameEn: "Invisibility", nameRu: "Невидимость", input: "↑ ↑ RUN" },
      { nameEn: "Air Throw", nameRu: "Воздушный бросок", input: "Air: BLK" }
    ],
    combos: [
      { nameEn: "Cyborg 5-Hit", nameRu: "Серия киборга (5 ударов)", input: "HP, HP, LK, HK, LP" },
      { nameEn: "Kick Chain", nameRu: "Ноги", input: "HK, HK, LP" }
    ],
    finishers: [
      { kind: "fatality", range: "far", nameEn: "Fatality 1 — Armageddon (Far)", nameRu: "Fatality 1 — Армагеддон (Дальняя)", input: "↑ ↑ → ↓" },
      { kind: "fatality", range: "sweep", nameEn: "Fatality 2 — Bomb Eat (Sweep)", nameRu: "Fatality 2 — Бомба (Подсечка)", input: "RUN, BLK, RUN, RUN, HK" },
      { kind: "animality", range: "far", nameEn: "Animality — Bull (Far)", nameRu: "Animality — Бык (Дальняя)", input: "↓ → → BLK" },
      { kind: "friendship", range: "any", nameEn: "Friendship — Big Horn", nameRu: "Friendship — Клаксон", input: "RUN, RUN, RUN, HK" },
      { kind: "babality", range: "any", nameEn: "Babality", nameRu: "Babality", input: "↓ ↓ ← ← HK" },
      { kind: "stage", range: "close", nameEn: "Stage Fatality", nameRu: "Stage Fatality", input: "→ → ↓ LK" }
    ]
  },
  {
    id: "human_smoke",
    name: "Human Smoke",
    ru: "Человек-Смоук",
    aliases: ["human smoke", "человек смоук", "хуман смоук"],
    tipEn: "Ninja speed! Spear (← ← LP) + Teleport Punch (↓ ← HP) chain into blistering juggles.",
    tipRu: "Скорость ниндзя: Гарпун (← ← LP) и Телепорт-удар (↓ ← HP) разрывают темп!",
    specials: [
      { key: "hsmoke_spear", nameEn: "Spear", nameRu: "Гарпун", input: "← ← LP" },
      { key: "hsmoke_tele", nameEn: "Teleport Punch", nameRu: "Телепорт-удар", input: "↓ ← HP" },
      { nameEn: "Air Throw", nameRu: "Воздушный бросок", input: "Air: BLK" }
    ],
    combos: [
      { nameEn: "Ninja 4-Hit", nameRu: "Серия ниндзя", input: "HP, HP, HK, ← + HK" },
      { nameEn: "Launcher", nameRu: "Подброс", input: "HP, HP, ↑ + LP" }
    ],
    finishers: [
      { kind: "fatality", range: "sweep", nameEn: "Fatality 1 — Teleport Decap (Sweep)", nameRu: "Fatality 1 — Телепорт-казнь (Подсечка)", input: "RUN, BLK, RUN, RUN, HK" },
      { kind: "fatality", range: "close", nameEn: "Fatality 2 — Uppercut Launch (Close)", nameRu: "Fatality 2 — Вверх (Вплотную)", input: "→ → ← RUN" },
      { kind: "animality", range: "mid", nameEn: "Animality — Porcupine (Mid)", nameRu: "Animality — Дикобраз (Средняя)", input: "→ → → ← HK" },
      { kind: "friendship", range: "any", nameEn: "Friendship — No Smoking", nameRu: "Friendship — Не курить!", input: "↓ → → → RUN" },
      { kind: "babality", range: "any", nameEn: "Babality", nameRu: "Babality", input: "↓ ← ← → HP" },
      { kind: "stage", range: "close", nameEn: "Stage Fatality", nameRu: "Stage Fatality", input: "→ ↑ ↑ LP" }
    ]
  },
  {
    id: "cyrax",
    name: "Cyrax",
    ru: "Сайракс",
    aliases: ["сайракс"],
    tipEn: "Green Net (← ← LK) freezes foes wide open; Teleport (→ ↓ BLK) dodges counter-fire!",
    tipRu: "Зелёная сеть (← ← LK) связывает намертво, а Телепорт (→ ↓ BLK) уходит из углов!",
    specials: [
      { key: "cyrax_net", nameEn: "Green Net", nameRu: "Зелёная сеть", input: "← ← LK" },
      { key: "cyrax_teleport", nameEn: "Teleport", nameRu: "Телепорт", input: "→ ↓ BLK" },
      { nameEn: "Close Bomb", nameRu: "Ближняя бомба", input: "Hold LK: ← ← HK" },
      { nameEn: "Far Bomb", nameRu: "Дальняя бомба", input: "Hold LK: → → HK" },
      { nameEn: "Air Throw", nameRu: "Воздушный захват", input: "↓ → BLK, LP" }
    ],
    combos: [
      { nameEn: "Cyborg 6-Hit", nameRu: "Серия киборга (6 ударов)", input: "HP, HP, HK, HP, HK, ← + HK" },
      { nameEn: "Kick Chain", nameRu: "Ноги", input: "HK, HK, ← + HK" }
    ],
    finishers: [
      { kind: "fatality", range: "any", nameEn: "Fatality 1 — Helicopter (Anywhere)", nameRu: "Fatality 1 — Вертолёт (Везде)", input: "↓ ↓ ↑ ↓ HP" },
      { kind: "fatality", range: "close", nameEn: "Fatality 2 — Self-Destruct (Close)", nameRu: "Fatality 2 — Самоподрыв (Вплотную)", input: "↓ ↓ → ↑ RUN" },
      { kind: "animality", range: "close", nameEn: "Animality — Shark (Close)", nameRu: "Animality — Акула (Вплотную)", input: "↑ ↑ ↓ ↓" },
      { kind: "friendship", range: "any", nameEn: "Friendship — Rave Dance", nameRu: "Friendship — Танец", input: "RUN, RUN, RUN, ↑" },
      { kind: "babality", range: "any", nameEn: "Babality", nameRu: "Babality", input: "→ → ← HP" },
      { kind: "stage", range: "close", nameEn: "Stage Fatality", nameRu: "Stage Fatality", input: "RUN, BLK, RUN" }
    ]
  },
  {
    id: "sektor",
    name: "Sektor",
    ru: "Сектор",
    aliases: ["сектор"],
    tipEn: "Straight Missile (→ → LP), Homing Missile (→ ↓ ← HP) & Teleport Uppercut own the screen!",
    tipRu: "Ракета (→ → LP), Самонаводящаяся (→ ↓ ← HP) и Телепорт-апперкот (→ → LK)!",
    specials: [
      { key: "sektor_missile", nameEn: "Straight Missile", nameRu: "Прямая ракета", input: "→ → LP" },
      { key: "sektor_homing", nameEn: "Homing Missile", nameRu: "Самонаводящаяся ракета", input: "→ ↓ ← HP" },
      { key: "sektor_double", nameEn: "Double Missile", nameRu: "Двойная ракета", input: "→ → ← LP" },
      { key: "sektor_teleport", nameEn: "Teleport Uppercut", nameRu: "Телепорт-апперкот", input: "→ → LK" }
    ],
    combos: [
      { nameEn: "Cyborg 5-Hit", nameRu: "Серия киборга (5 ударов)", input: "HP, HP, HK, HK, ← + HK" },
      { nameEn: "Quick Punch", nameRu: "Руки", input: "HP, HP, ↓ + LP" }
    ],
    finishers: [
      { kind: "fatality", range: "sweep", nameEn: "Fatality 1 — Compactor (Sweep)", nameRu: "Fatality 1 — Пресс (Подсечка)", input: "LP, RUN, RUN, BLK" },
      { kind: "fatality", range: "far", nameEn: "Fatality 2 — Flamethrower (Far)", nameRu: "Fatality 2 — Огнемёт (Дальняя)", input: "→ → → ← BLK" },
      { kind: "animality", range: "close", nameEn: "Animality — Bat (Close)", nameRu: "Animality — Летучая мышь (Вплотную)", input: "→ → ↓ ↑" },
      { kind: "friendship", range: "any", nameEn: "Friendship — Bell Ringer", nameRu: "Friendship — Силомер", input: "RUN, RUN, RUN, RUN, ↓" },
      { kind: "babality", range: "any", nameEn: "Babality", nameRu: "Babality", input: "← ↓ ↓ ↓ HK" },
      { kind: "stage", range: "close", nameEn: "Stage Fatality", nameRu: "Stage Fatality", input: "RUN, RUN, RUN, ↓" }
    ]
  },
  {
    id: "nightwolf",
    name: "Nightwolf",
    ru: "Найтвулф",
    aliases: ["найтвулф"],
    tipEn: "Reflector (← ← ← HK) bounces fireballs right back; Shoulder Ram closes distance fast!",
    tipRu: "Отражатель (← ← ← HK) возвращает снаряды обратно, а Таран плечом влетает в лицо!",
    specials: [
      { key: "nightwolf_arrow", nameEn: "Spirit Arrow", nameRu: "Стрела духа", input: "↓ ← LP" },
      { key: "nightwolf_axe", nameEn: "Tomahawk Uppercut", nameRu: "Томагавк вверх", input: "↓ → HP" },
      { key: "nightwolf_ram", nameEn: "Shadow Shoulder", nameRu: "Таран плечом", input: "→ → LK" },
      { key: "nightwolf_reflect", nameEn: "Reflector", nameRu: "Отражение снарядов", input: "← ← ← HK" }
    ],
    combos: [
      { nameEn: "Spirit 5-Hit", nameRu: "Серия духов (5 ударов)", input: "LK, HP, HP, LP, HK" },
      { nameEn: "Kick Chain", nameRu: "Ноги", input: "HK, HK, ← + HK" }
    ],
    finishers: [
      { kind: "fatality", range: "close", nameEn: "Fatality 1 — Spirit Beam (Close)", nameRu: "Fatality 1 — Луч света (Вплотную)", input: "↑ ↑ ← → BLK" },
      { kind: "fatality", range: "mid", nameEn: "Fatality 2 — Lightning Axe (Mid)", nameRu: "Fatality 2 — Молния в топор (Средняя)", input: "← ← ↓ HP" },
      { kind: "animality", range: "close", nameEn: "Animality — Wolf (Close)", nameRu: "Animality — Волк (Вплотную)", input: "→ → ↓ ↓" },
      { kind: "friendship", range: "any", nameEn: "Friendship — Rayden Cosplay", nameRu: "Friendship — Косплей Рейдена", input: "RUN, RUN, RUN, ↓" },
      { kind: "babality", range: "any", nameEn: "Babality", nameRu: "Babality", input: "→ ← → ← LP" },
      { kind: "stage", range: "close", nameEn: "Stage Fatality", nameRu: "Stage Fatality", input: "RUN, RUN, BLK" }
    ]
  },
  {
    id: "motaro",
    name: "Motaro",
    ru: "Мотаро",
    aliases: ["мотаро"],
    tipEn: "Centaur boss! Reflects projectiles automatically; Teleport (↓ ↑) + Tail Fireball dominate!",
    tipRu: "Босс-кентавр! Сам отражает снаряды, а Телепорт (↓ ↑) и Огненный шар ломают оборону!",
    specials: [
      { key: "motaro_fire", nameEn: "Tail Fireball", nameRu: "Огненный шар хвостом", input: "→ ↓ ← HP" },
      { key: "motaro_tele", nameEn: "Teleport", nameRu: "Телепорт", input: "↓ ↑" },
      { key: "motaro_grab", nameEn: "Grab & Smack", nameRu: "Захват и удар", input: "→ → LP" }
    ],
    combos: [
      { nameEn: "Centaur Sweep", nameRu: "Удар копытом", input: "← + LK" },
      { nameEn: "Boss Smash", nameRu: "Серия босса", input: "HP, HP, ← + HK" }
    ],
    finishers: [
      { kind: "fatality", range: "close", nameEn: "Fatality — Head Rip (Close)", nameRu: "Fatality — Отрыв головы (Вплотную)", input: "→ → → HK" }
    ]
  },
  {
    id: "goro",
    name: "Goro",
    ru: "Горо",
    aliases: ["горо"],
    tipEn: "Original 4-armed Shokan champion! Huge reach, Fireball, and Spinning Fists!",
    tipRu: "Четырёхрукий чемпион Шокан — Огненный шар, Вихрь кулаков и Прыжок сверху!",
    specials: [
      { key: "goro_fire", nameEn: "Green Fireball", nameRu: "Зелёный шар", input: "← ← ← LP" },
      { key: "goro_spin", nameEn: "Spinning Fists", nameRu: "Вихрь кулаков", input: "← ← → HK" },
      { key: "goro_lunge", nameEn: "Chest Lunge", nameRu: "Таран грудью", input: "→ → HK" },
      { key: "goro_stomp", nameEn: "Teleport Stomp", nameRu: "Прыжок сверху", input: "↓ ↑" }
    ],
    combos: [
      { nameEn: "Shokan Smash", nameRu: "Удар Шокана", input: "HP, HP, ← + HK" }
    ],
    finishers: []
  },
  {
    id: "kintaro",
    name: "Kintaro",
    ru: "Кинтаро",
    aliases: ["кинтаро"],
    tipEn: "Four-armed tiger boss! Fireball + Teleport Stomp (↓ ↑) hit for massive chunk damage.",
    tipRu: "Четырёхрукий тигр-босс! Огненный шар и Прыжок сверху (↓ ↑) сносят огромные куски ХП!",
    specials: [
      { key: "kintaro_fire", nameEn: "Fireball", nameRu: "Огненный шар", input: "← ← → HP" },
      { key: "kintaro_stomp", nameEn: "Teleport Stomp", nameRu: "Прыжок сверху", input: "↓ ↑" },
      { key: "kintaro_grab", nameEn: "Four-Arm Slam", nameRu: "Бросок четырьмя руками", input: "→ → HP" },
      { key: "kintaro_roar", nameEn: "Tiger Roar", nameRu: "Рык тигра", input: "↓ ↓ LK" }
    ],
    combos: [
      { nameEn: "Boss Smash", nameRu: "Удар босса", input: "HP, HP, ← + HK" }
    ],
    finishers: []
  },
  {
    id: "shao_kahn",
    name: "Shao Kahn",
    ru: "Шао Кан",
    aliases: ["kahn", "шао кан"],
    tipEn: "Shoulder Charge (→ → LP) and Wrath Hammer (← → HP) turn the whole stage into a hazard!",
    tipRu: "Таран плечом (→ → LP) и Молот гнева (← → HP) — классика императора!",
    specials: [
      { key: "kahn_hammer", nameEn: "Wrath Hammer", nameRu: "Молот гнева", input: "← → HP" },
      { key: "kahn_shoulder", nameEn: "Shoulder Charge", nameRu: "Таран плечом", input: "→ → LP" },
      { key: "kahn_up_shoulder", nameEn: "Upward Shoulder", nameRu: "Таран вверх", input: "↓ → LP" },
      { key: "kahn_star", nameEn: "Light Spear", nameRu: "Копьё света", input: "← ← → LP" },
      { key: "kahn_taunt", nameEn: "Laugh / Taunt", nameRu: "Насмешка", input: "↓ ↓ LK" }
    ],
    combos: [
      { nameEn: "Emperor Crush", nameRu: "Серия императора", input: "HP, HP, ← + HK" }
    ],
    finishers: [
      { kind: "fatality", range: "close", nameEn: "Fatality — Hammer Smash (Close)", nameRu: "Fatality — Молот (Вплотную)", input: "→ → ← HP" }
    ]
  },
  {
    id: "chameleon",
    name: "Chameleon",
    ru: "Хамелеон",
    aliases: ["хамелеон"],
    tipEn: "Cycles live between all 7 male ninjas (Scorpion, Sub-Zero, Reptile, Ermac, Rain, Noob, Smoke)!",
    tipRu: "Меняет стиль всех 7 ниндзя прямо по ходу боя — следи за цветом костюма!",
    specials: [
      { key: "cham_spear", nameEn: "Spear (Scorpion/Smoke)", nameRu: "Гарпун (Скорпион/Смоук)", input: "← ← LP" },
      { key: "cham_freeze", nameEn: "Freeze / Cloud (Sub/Noob)", nameRu: "Заморозка / Облако", input: "↓ → LP" },
      { key: "cham_slam", nameEn: "Tele-Slam (Ermac)", nameRu: "Телекинез (Ермак)", input: "↓ ← HK" },
      { key: "cham_lightning", nameEn: "Sky Lightning (Rain)", nameRu: "Молния (Рейн)", input: "← ← HP" }
    ],
    combos: [
      { nameEn: "Ninja Chain", nameRu: "Серия ниндзя", input: "HP, HP, HK, ← + HK" }
    ],
    finishers: []
  }
], "mk");

// Tekken 3 / Tekken 1 PS1 Roster
// Tekken PS1 face-button mapping in consoles.js (hands & feet never cross!):
// HP = □ (1 Left Punch), LP = △ (2 Right Punch), LK = ✕ (3 Left Kick), HK = ○ (4 Right Kick)
export const TEKKEN_FIGHTERS = defineRoster([
  {
    id: "jin",
    name: "Jin Kazama",
    ru: "Джин Казама",
    aliases: ["jin", "kazama", "джин"],
    pinned: true,
    tipEn: "Tekken buttons: □(1)=Left Punch, △(2)=Right Punch, ✕(3)=Left Kick, ○(4)=Right Kick. Hold ← to block!",
    tipRu: "В Tekken блок — «Назад» (←). Обе руки на ↑/← (□/△), обе ноги на ↓/→ (✕/○).",
    specials: [
      { key: "jin_demon_paw", nameEn: "Demon Paw", nameRu: "Лапа демона", input: "→ → LP" },
      { key: "jin_hellsweep", nameEn: "Spinning Demon", nameRu: "Нижний вихрь", input: "→ ↓ → HK" },
      { key: "jin_laser_scraper", nameEn: "Laser Scraper", nameRu: "Серия с подбросом", input: "← → LP, HP, LP" },
      { key: "jin_upper", nameEn: "Wind God Fist", nameRu: "Кулак бога ветра", input: "→ ↓ → LP" }
    ],
    combos: [
      { nameEn: "1-2-3 Starter", nameRu: "Базовая тройка", input: "HP, LP, LK" },
      { nameEn: "Double Kick", nameRu: "Двойная нога", input: "HK, HK" }
    ],
    finishers: [
      { kind: "throw", range: "close", nameEn: "Throw (Close)", nameRu: "Бросок (Вплотную)", input: "HP + LK" }
    ]
  },
  {
    id: "eddy",
    name: "Eddy Gordo",
    ru: "Эдди Гордо",
    aliases: ["eddy", "gordo", "эдди", "еди"],
    pinned: true,
    tipEn: "Capoeira chaos! Mixing ✕(3) and ○(4) keeps Eddy spinning low and high nonstop!",
    tipRu: "Король капоэйры — чередуй обе ноги (✕ и ○) с направлениями.",
    specials: [
      { key: "eddy_handstand", nameEn: "Handstand Stance", nameRu: "Стойка на руках", input: "HP + LP" },
      { key: "eddy_relax", nameEn: "Negativa (Low Stance)", nameRu: "Нижняя стойка", input: "↓ + LK + HK" },
      { key: "eddy_sweep", nameEn: "Capoeira Sweep", nameRu: "Подсечка капоэйры", input: "↓ + HK, HK" },
      { key: "eddy_flip", nameEn: "Slippery Kick", nameRu: "Вихревой удар ногами", input: "→ → LK" }
    ],
    combos: [
      { nameEn: "Classic Capoeira", nameRu: "Классика Эдди", input: "LK, HK, HK" },
      { nameEn: "Rodeo Spin", nameRu: "Вертушка", input: "HK, LK, HK" }
    ],
    finishers: [
      { kind: "throw", range: "close", nameEn: "Capoeira Throw", nameRu: "Бросок", input: "HP + LK" }
    ]
  },
  {
    id: "hwoarang",
    name: "Hwoarang",
    ru: "Хворанг",
    aliases: ["хворанг", "хвоаранг"],
    pinned: true,
    tipEn: "Taekwondo kick machine — chain ✕(3) and ○(4) strings with → to overwhelm guards!",
    tipRu: "Тхэквондо — длинные серии ногами (✕ и ○) продавливают любую защиту.",
    specials: [
      { key: "hwo_flamingo", nameEn: "Sky Rocket Launcher", nameRu: "Подброс вверх", input: "→ ↓ → HK" },
      { key: "hwo_hunting", nameEn: "Hunting Hawk", nameRu: "Ястребиная серия", input: "↑ + LK, HK, LK" },
      { key: "hwo_backlash", nameEn: "Spinning Back Kick", nameRu: "Удар с разворота", input: "→ → HK" }
    ],
    combos: [
      { nameEn: "4-Kick Storm", nameRu: "Шторм ногами", input: "LK, LK, LK, LK" },
      { nameEn: "Right Kick Chain", nameRu: "Правая нога", input: "HK, HK, HK" }
    ],
    finishers: [
      { kind: "throw", range: "close", nameEn: "Throw", nameRu: "Бросок", input: "LP + HK" }
    ]
  },
  {
    id: "nina",
    name: "Nina Williams",
    ru: "Нина Уильямс",
    aliases: ["nina", "нина"],
    tipEn: "Fastest pokes and multi-throws in Tekken — rush in with □, △ chains!",
    tipRu: "Молниеносные удары руками (□, △) и захваты вплотную.",
    specials: [
      { key: "nina_wipe", nameEn: "Wipe the Floor", nameRu: "Подсечка", input: "↓ + HK" },
      { key: "nina_palm", nameEn: "Bad Habit", nameRu: "Удар ногой с разбега", input: "→ → LK" },
      { key: "nina_slap", nameEn: "Blonde Bomb", nameRu: "Таран плечом", input: "→ + HP + LP" }
    ],
    combos: [
      { nameEn: "Assassin Chain", nameRu: "Серия ассасина", input: "HP, LP, HP, LP" },
      { nameEn: "High-Low Mix", nameRu: "Верх-низ", input: "HP, LP, HK" }
    ],
    finishers: [
      { kind: "throw", range: "close", nameEn: "Throw", nameRu: "Бросок", input: "HP + LK" }
    ]
  },
  {
    id: "paul",
    name: "Paul Phoenix",
    ru: "Пол Феникс",
    aliases: ["paul", "пол"],
    tipEn: "Phoenix Smasher (↓ → △) deletes half a health bar in one punch!",
    tipRu: "Кулак Феникса (↓ → △) сносит пол-полоски HP с одного удара.",
    specials: [
      { key: "paul_deathfist", nameEn: "Phoenix Smasher (Deathfist!)", nameRu: "Кулак Феникса", input: "↓ → LP" },
      { key: "paul_demoman", nameEn: "Demolition Man", nameRu: "Подсечка + локоть", input: "↓ + HK, LP, HP" },
      { key: "paul_shredder", nameEn: "Shredder Kicks", nameRu: "Двойной удар в прыжке", input: "↑ + LK, HK" }
    ],
    combos: [
      { nameEn: "Heavy 1-2", nameRu: "Двойка", input: "HP, LP" },
      { nameEn: "Hammer Rush", nameRu: "Молот", input: "→ → LP, HP" }
    ],
    finishers: [
      { kind: "throw", range: "close", nameEn: "Shoulder Throw", nameRu: "Бросок через плечо", input: "HP + LK" }
    ]
  },
  {
    id: "law",
    name: "Forest Law",
    ru: "Лоу",
    aliases: ["forest law", "marshall law", "лоу"],
    tipEn: "Somersault Flip Kick (↑ + ○) destroys jump-ins and looks straight out of a Bruce Lee movie!",
    tipRu: "Сальто-удар (↑ + ○) и тройка кулаков в стиле Брюса Ли.",
    specials: [
      { key: "law_flip", nameEn: "Somersault Flip Kick", nameRu: "Сальто-удар", input: "↑ + HK" },
      { key: "law_dragon", nameEn: "Dragon Tail Sweep", nameRu: "Хвост дракона", input: "↓ + HK" },
      { key: "law_junkyard", nameEn: "Dragon Cannon", nameRu: "Пушка дракона", input: "→ → LK" }
    ],
    combos: [
      { nameEn: "Fury Punches", nameRu: "Серия кулаков", input: "HP, HP, HP, HP" },
      { nameEn: "Dragon Chain", nameRu: "Серия дракона", input: "HP, LP, LK" }
    ],
    finishers: [
      { kind: "throw", range: "close", nameEn: "Throw", nameRu: "Бросок", input: "HP + LK" }
    ]
  },
  {
    id: "king",
    name: "King",
    ru: "Кинг",
    aliases: ["кинг"],
    tipEn: "Lucha libre legend! Mix big drops with □+✕ and △+○ throws up close!",
    tipRu: "Рестлер в маске ягуара — броски (□+✕ и △+○) решают вплотную.",
    specials: [
      { key: "king_dropkick", nameEn: "Exploder Dropkick", nameRu: "Дропкик", input: "→ → LK + HK" },
      { key: "king_lariat", nameEn: "Jaguar Lariat", nameRu: "Лариат ягуара", input: "→ + HP + LP" },
      { key: "king_ali", nameEn: "Ali Kicks", nameRu: "Серия нижних ударов", input: "↓ + HK, HK, HK" }
    ],
    combos: [
      { nameEn: "Heavy Brawl", nameRu: "Серия ударов", input: "HP, LP, HP" }
    ],
    finishers: [
      { kind: "throw", range: "close", nameEn: "Suplex Throw", nameRu: "Суплекс", input: "HP + LK" },
      { kind: "throw", range: "close", nameEn: "Giant Swing", nameRu: "Раскрутка", input: "LP + HK" }
    ]
  },
  {
    id: "yoshimitsu",
    name: "Yoshimitsu",
    ru: "Йошимицу",
    aliases: ["yoshi", "йошимицу", "ёшимицу"],
    tipEn: "Pure trickster chaos: sword slashes, helicopter pogo, and spinning escapes!",
    tipRu: "Самурай-трикстер: катана, прыжки на мече и обманные развороты.",
    specials: [
      { key: "yoshi_sword", nameEn: "Sword Slash", nameRu: "Удар катаной", input: "← → HP" },
      { key: "yoshi_spin", nameEn: "Spinning Fist", nameRu: "Вертушка кулаком", input: "← + HP, HP" },
      { key: "yoshi_flea", nameEn: "Flea Stance", nameRu: "Прыжок на катане", input: "HP + LP" }
    ],
    combos: [
      { nameEn: "Samurai Chain", nameRu: "Серия самурая", input: "HK, HK, HK" }
    ],
    finishers: [
      { kind: "throw", range: "close", nameEn: "Throw", nameRu: "Бросок", input: "HP + LK" }
    ]
  },
  {
    id: "xiaoyu",
    name: "Ling Xiaoyu",
    ru: "Сяоюй",
    aliases: ["ling", "xiaoyu", "сяоюй", "линг"],
    tipEn: "Art of Phoenix (↓ + □ + △) ducks right underneath high punches and launches!",
    tipRu: "Стойка Феникса (↓ + □ + △) ныряет под верхние удары и вскрывает снизу.",
    specials: [
      { key: "xiao_phoenix", nameEn: "Art of Phoenix", nameRu: "Стойка Феникса", input: "↓ + HP + LP" },
      { key: "xiao_storm", nameEn: "Storming Flower", nameRu: "Цветок бури", input: "↓ ← HP" },
      { key: "xiao_cart", nameEn: "Cartwheel Kick", nameRu: "Колесо ногой", input: "→ → LK" }
    ],
    combos: [
      { nameEn: "Quick Palms", nameRu: "Быстрые ладони", input: "HP, LP, HP" }
    ],
    finishers: [
      { kind: "throw", range: "close", nameEn: "Throw", nameRu: "Бросок", input: "HP + LK" }
    ]
  },
  {
    id: "kazuya",
    name: "Kazuya / Heihachi",
    ru: "Казуя / Хейхачи",
    aliases: ["kazuya", "heihachi", "mishima", "казуя", "хейхачи"],
    tipEn: "Mishima karate power: Wind God Fist (→ ↓ → △) and Spinning Demon sweep!",
    tipRu: "Каратэ Мисима: удар-апперкот (→ ↓ → △) и жёсткая подсечка.",
    specials: [
      { key: "mishima_wgf", nameEn: "Wind God Fist", nameRu: "Кулак бога ветра", input: "→ ↓ → LP" },
      { key: "mishima_sweep", nameEn: "Spinning Demon", nameRu: "Нижний вихрь", input: "→ ↓ → HK" },
      { key: "mishima_axe", nameEn: "Twin Pistons / Axe Kick", nameRu: "Удар пяткой сверху", input: "→ → LK" }
    ],
    combos: [
      { nameEn: "Flash Punch", nameRu: "Тройка Мисима", input: "HP, HP, LP" }
    ],
    finishers: [
      { kind: "throw", range: "close", nameEn: "Headbutt Throw", nameRu: "Бросок", input: "HP + LK" }
    ]
  }
], "tekken");

// Backwards-compatible default export alias
export const FIGHTERS = MK_FIGHTERS;

export function isTekkenRom(romName = "") {
  return /tekken/i.test(String(romName || ""));
}

export function getRosterForRom(romName = "") {
  return isTekkenRom(romName) ? TEKKEN_FIGHTERS : MK_FIGHTERS;
}

export function findFighterByQuery(query, romName = "") {
  if (!query) return null;
  const q = String(query).trim().toLowerCase();
  if (!q) return null;
  const primary = getRosterForRom(romName);
  const secondary = primary === TEKKEN_FIGHTERS ? MK_FIGHTERS : TEKKEN_FIGHTERS;

  const search = (list) => {
    for (const f of list) {
      if (
        f.id === q ||
        f.name.toLowerCase() === q ||
        f.ru.toLowerCase() === q ||
        f.aliases.some((a) => a.toLowerCase() === q)
      ) {
        return f;
      }
    }
    for (const f of list) {
      if (
        f.id.includes(q) ||
        f.name.toLowerCase().includes(q) ||
        f.ru.toLowerCase().includes(q) ||
        f.aliases.some((a) => a.toLowerCase().includes(q) || q.includes(a.toLowerCase()))
      ) {
        return f;
      }
    }
    return null;
  };

  return search(primary) || search(secondary);
}

export function findMoveByIdOrKey(moveKey, fighterId = null, romName = "") {
  if (!moveKey) return null;
  const q = String(moveKey).trim().toLowerCase();
  const pools = [...MK_FIGHTERS, ...TEKKEN_FIGHTERS];
  if (fighterId) {
    const f = findFighterByQuery(fighterId, romName);
    if (f) {
      const m = [...f.specials, ...f.combos, ...f.finishers].find(
        (x) => x.key === q || x.nameEn.toLowerCase() === q
      );
      if (m) return { fighter: f, move: m };
    }
  }
  for (const f of pools) {
    const m = [...f.specials, ...f.combos, ...f.finishers].find((x) => x.key === q);
    if (m) return { fighter: f, move: m };
  }
  return null;
}

const TEKKEN_BTN_TAG = {
  HP: "□/1",
  LP: "△/2",
  LK: "✕/3",
  HK: "○/4",
  BLK: "L1",
  RUN: "L2"
};

// Format arcade notation dynamically into Player 1's actual keyboard binds (or crisp arcade notation for 2P)
export function formatMoveForPlayer(inputStr, p1Labels, { isP1 = true, gameMode = "mk" } = {}) {
  if (!inputStr) return "";
  const isTekken = gameMode === "tekken";
  if (!isP1 || !p1Labels) {
    if (!isTekken) return inputStr;
    return String(inputStr)
      .replace(/\bHP\b/g, "□(1)")
      .replace(/\bLP\b/g, "△(2)")
      .replace(/\bLK\b/g, "✕(3)")
      .replace(/\bHK\b/g, "○(4)");
  }

  const dirMap = {
    "↑": p1Labels.UP || "W",
    "↓": p1Labels.DOWN || "S",
    "←": p1Labels.LEFT || "A",
    "→": p1Labels.RIGHT || "D"
  };

  const atkLabel = (tok) => {
    const k = p1Labels[tok] || tok;
    const tag = isTekken ? (TEKKEN_BTN_TAG[tok] || tok) : tok;
    return `${k}(${tag})`;
  };

  return String(inputStr)
    .replace(/[↑↓←→]/g, (ch) => dirMap[ch] || ch)
    .replace(/\b(HP|LP|HK|LK|BLK|RUN)\b/g, (tok) => atkLabel(tok));
}

export function formatMoveWithKeys(inputStr, labels, gameMode = "mk") {
  return formatMoveForPlayer(inputStr, labels, { isP1: true, gameMode });
}
