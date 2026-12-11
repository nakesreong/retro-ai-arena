// Honest Unified Fighter Move Catalog for Retro AI Arena (Sega MD & PlayStation 1)
// Single source of truth for BOTH Player 1's dynamic Left Move Rail AND Player 2's AI repertoire.
// Factual gameplay reference — zero copyrighted media assets.

// Parse standard arcade notation ("↓ → LP", "← + LP + BLK + LK", "HP, HP, ← + HK")
// into executable multi-frame steps for Player 2's Cerebellum.
export function parseMoveSteps(inputStr) {
  if (!inputStr || /Air:|Hold|Tap|Close|Mid|Far|Sweep/i.test(inputStr)) return null;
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

  const steps = [];
  for (let i = 0; i < rawTokens.length; i++) {
    const parts = rawTokens[i].split("+").map(mapTok).filter(Boolean);
    if (!parts.length) return null;
    const isLast = i === rawTokens.length - 1;
    const hasAttack = parts.some((p) => ["HP", "LP", "HK", "LK", "BLK", "RUN"].includes(p));
    steps.push({
      hold: parts,
      ms: hasAttack ? (isLast ? 105 : 80) : 58,
      ...(isLast ? {} : { gap: hasAttack ? 36 : 18 })
    });
  }
  return steps.length > 0 ? steps : null;
}

// Helper to enrich fighter moves with auto-parsed executable steps where applicable
function defineRoster(list, gameMode) {
  return list.map((f) => ({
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
    finishers: f.finishers || []
  }));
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
      { nameEn: "Fatality 1 (Close)", nameRu: "Fatality 1 (Вплотную)", input: "→ → ← ↓ HP" },
      { nameEn: "Fatality 2 (Mid)", nameRu: "Fatality 2 (Средняя)", input: "RUN, BLK, RUN, BLK, ↓" },
      { nameEn: "Friendship", nameRu: "Friendship", input: "RUN, LP, RUN, LK" },
      { nameEn: "Stage Fatality", nameRu: "Stage Fatality", input: "↓ ↓ → → LK" }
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
      { nameEn: "Fatality 1 (Sweep)", nameRu: "Fatality 1 (Подсечка)", input: "← ← → → HK" },
      { nameEn: "Fatality 2 (Close)", nameRu: "Fatality 2 (Вплотную)", input: "↓ ↓ ↑ RUN" },
      { nameEn: "Stage Fatality", nameRu: "Stage Fatality", input: "→ ↓ → BLK" }
    ]
  },
  {
    id: "sub_zero",
    name: "Sub-Zero",
    ru: "Саб-Зиро",
    aliases: ["subzero", "classic sub-zero", "classic sub", "сабзиро", "саб-зиро"],
    pinned: true,
    tipEn: "Ice Freeze (↓ → LP) stops rushdown cold; Slide catches standing foes across mid-screen!",
    tipRu: "Заморозка (↓ → LP) останавливает прессинг, а Подкат ловит на средней дистанции!",
    specials: [
      { key: "subzero_freeze", nameEn: "Ice Freeze", nameRu: "Заморозка", input: "↓ → LP" },
      { key: "subzero_slide", nameEn: "Ice Slide", nameRu: "Ледяной подкат", input: "← + LP + BLK + LK" },
      { nameEn: "Ground Ice", nameRu: "Ледяной пол", input: "↓ ← LK" },
      { nameEn: "Ice Clone", nameRu: "Ледяной клон", input: "↓ ← LP" }
    ],
    combos: [
      { nameEn: "Classic Chain", nameRu: "Классика", input: "HP, HP, ↓ + LP, ↓ + HP" },
      { nameEn: "Kick Chain", nameRu: "Серия ногами", input: "HK, HK, ← + HK" }
    ],
    finishers: [
      { nameEn: "Fatality 1 (Close)", nameRu: "Fatality 1 (Вплотную)", input: "↓ ↓ ↓ → HP" },
      { nameEn: "Stage Fatality", nameRu: "Stage Fatality", input: "→ ↓ → → HP" }
    ]
  },
  {
    id: "scorpion",
    name: "Scorpion",
    ru: "Скорпион",
    aliases: ["скорпион"],
    tipEn: "Get Over Here! Spear (← ← LP) punishes whiffs and grants a free uppercut or combo.",
    tipRu: "Гарпун (← ← LP) наказывает промахи и даёт бесплатный апперкот или комбо.",
    specials: [
      { key: "scorpion_spear", nameEn: "Spear", nameRu: "Гарпун", input: "← ← LP" },
      { key: "scorpion_teleport", nameEn: "Teleport Punch", nameRu: "Телепорт-удар", input: "↓ ← HP" },
      { nameEn: "Air Throw", nameRu: "Воздушный бросок", input: "Air: BLK" }
    ],
    combos: [
      { nameEn: "Core Chain", nameRu: "Базовый", input: "HP, HP, HK, ← + HK" },
      { nameEn: "Kick Chain", nameRu: "Ноги", input: "HK, HK, LK, LK" }
    ],
    finishers: [
      { nameEn: "Fatality 1 (Far)", nameRu: "Fatality 1 (Дальняя)", input: "↓ ↓ ↑ HK" },
      { nameEn: "Fatality 2 (Close)", nameRu: "Fatality 2 (Вплотную)", input: "→ → ↓ ↑ RUN" }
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
      { key: "rayden_teleport", nameEn: "Teleport", nameRu: "Телепорт", input: "↓ ↑" }
    ],
    combos: [
      { nameEn: "Thunder Chain", nameRu: "Громовая серия", input: "HP, HP, LP, HP" },
      { nameEn: "Kick Finisher", nameRu: "Серия ногами", input: "HK, HK, LK, ← + HK" }
    ],
    finishers: [
      { nameEn: "Electrocution (Close)", nameRu: "Разряд (Вплотную)", input: "↓ ↑ ↑ ↑ HP" }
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
      { nameEn: "Square Wave Punch", nameRu: "Удар в полёте", input: "↓ ← HP" }
    ],
    combos: [
      { nameEn: "Punch Chain", nameRu: "Серия руками", input: "HP, HP, ← + LP, → + HP" },
      { nameEn: "Kick Chain", nameRu: "Серия ногами", input: "HK, HK, LK, ← + HK" }
    ],
    finishers: [
      { nameEn: "Fatality 1 (Close)", nameRu: "Fatality 1 (Вплотную)", input: "RUN, RUN, BLK, BLK, LK" },
      { nameEn: "Fatality 2 (Close)", nameRu: "Fatality 2 (Вплотную)", input: "← ↓ → → HK" }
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
      { nameEn: "Teleport Kick", nameRu: "Телепорт-удар", input: "→ → LK" }
    ],
    combos: [
      { nameEn: "Frenzy Chain", nameRu: "Серия руками", input: "HP, HP, ↑ + LP, ↓ + LP" },
      { nameEn: "Kick Chain", nameRu: "Серия ногами", input: "HK, HK, ↑ + LK, ↑ + HK" }
    ],
    finishers: [
      { nameEn: "Nail Spit (Far)", nameRu: "Гвозди (Дальняя)", input: "← ← ← → LK" }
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
      { nameEn: "Shadow Flash (No Projectiles)", nameRu: "Неуязвимость к снарядам", input: "← → HK" },
      { nameEn: "High Boomerang", nameRu: "Верхний бумеранг", input: "← → HP" }
    ],
    combos: [
      { nameEn: "Staff Chain", nameRu: "Серия руками", input: "HP, HP, ↓ + LP, ↓ + HP" },
      { nameEn: "Kick Chain", nameRu: "Серия ногами", input: "HK, HK, LK, ← + HK" }
    ],
    finishers: [
      { nameEn: "Staff Shake (Close)", nameRu: "Посох (Вплотную)", input: "↑ ↑ ↓ → HP" }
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
      { nameEn: "Double Fireball", nameRu: "Двойной файербол", input: "← ← → LP" },
      { nameEn: "Levitate", nameRu: "Левитация", input: "← ← → HK" }
    ],
    combos: [
      { nameEn: "Launcher Chain", nameRu: "Серия с подбросом", input: "HK, HP, HP, ↓ + HP" },
      { nameEn: "Kick Chain", nameRu: "Ноги", input: "HK, HK, ← + HK" }
    ],
    finishers: [
      { nameEn: "Fatality 1 (Sweep)", nameRu: "Fatality 1 (Подсечка)", input: "RUN, RUN, BLK, RUN, BLK" }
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
      { nameEn: "Square Wave Punch", nameRu: "Удар в прыжке", input: "→ ← HP" },
      { nameEn: "Bicycle Kick", nameRu: "Велосипед вверх", input: "← ← ↓ HK" }
    ],
    combos: [
      { nameEn: "Core 4-Hit", nameRu: "Базовая серия", input: "HK, HK, HP, HP, LP, ← + HP" },
      { nameEn: "Quick Kicks", nameRu: "Быстрые ноги", input: "HK, HK, ← + HK" }
    ],
    finishers: [
      { nameEn: "Kiss of Death (Anywhere)", nameRu: "Поцелуй (Везде)", input: "← → ↓ ↓ RUN" }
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
      { nameEn: "Upward Cannonball", nameRu: "Пушечный шар вверх", input: "→ ↓ → HK" }
    ],
    combos: [
      { nameEn: "Brutal Chain", nameRu: "Жёсткая серия", input: "HP, HP, ↓ + LP, ↓ + HP" },
      { nameEn: "Kick Chain", nameRu: "Ноги", input: "HK, HK, LK, ← + HK" }
    ],
    finishers: [
      { nameEn: "Skeleton Rip (Close)", nameRu: "Скелет (Вплотную)", input: "LP, →, ↓, ↓, LP" }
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
      { nameEn: "Scream Mask (Close)", nameRu: "Маска ужаса (Вплотную)", input: "RUN, BLK, BLK, BLK, HK" }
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
      { nameEn: "Hammer Pound (Close)", nameRu: "Забить в пол (Вплотную)", input: "→ ↓ ↓ → LP" }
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
      { key: "stryker_trip", nameEn: "Baton Trip", nameRu: "Подножка дубинкой", input: "→ ← LP" }
    ],
    combos: [
      { nameEn: "Riot Chain", nameRu: "Полицейская серия", input: "LK, HP, HP, LP" },
      { nameEn: "Kick Chain", nameRu: "Ноги", input: "HK, LK, ← + LP, ← + HK" }
    ],
    finishers: [
      { nameEn: "C4 Bomb (Close)", nameRu: "Взрывчатка (Вплотную)", input: "↓ → ↓ → BLK" }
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
      { nameEn: "Sorcerer Chain", nameRu: "Серия колдуна", input: "LK, HP, HP, LP, ← + HK" }
    ],
    finishers: [
      { nameEn: "Soul Steal (Close)", nameRu: "Кража души (Вплотную)", input: "RUN, BLK, RUN, BLK" }
    ]
  },
  {
    id: "liu_kang",
    name: "Liu Kang",
    ru: "Лю Канг",
    aliases: ["liukang", "liu", "лю канг", "лю"],
    tipEn: "High & Low Fireballs mix up guards; Flying Kick closes distance in a blink!",
    tipRu: "Верхний и нижний файербол + Удар в полёте (→ → HK) — классика на все времена!",
    specials: [
      { key: "liu_fire_hi", nameEn: "High Fireball", nameRu: "Верхний файербол", input: "→ → HP" },
      { key: "liu_fire_lo", nameEn: "Low Fireball", nameRu: "Нижний файербол", input: "→ → LP" },
      { key: "liu_flying", nameEn: "Flying Dragon Kick", nameRu: "Удар дракона в полёте", input: "→ → HK" }
    ],
    combos: [
      { nameEn: "Dragon 7-Hit", nameRu: "Серия дракона", input: "HP, HP, BLK, LK, LK, HK, LK" }
    ],
    finishers: [
      { nameEn: "Flame Transform (Anywhere)", nameRu: "Огонь (Везде)", input: "→ → ↓ ↓ LK" }
    ]
  },
  {
    id: "johnny_cage",
    name: "Johnny Cage",
    ru: "Джонни Кейдж",
    aliases: ["cage", "johnny", "кейдж", "джонни"],
    tipEn: "Shadow Kick (← → LK) punishes jumps and mid-range pokes; Green Bolts control space.",
    tipRu: "Теневой удар (← → LK) и Шпагат (← + LP + BLK) — стиль Голливуда!",
    specials: [
      { key: "cage_shadow", nameEn: "Shadow Kick", nameRu: "Теневой удар", input: "← → LK" },
      { key: "cage_bolt_hi", nameEn: "High Green Bolt", nameRu: "Верхняя сфера", input: "→ ↓ ← HP" },
      { key: "cage_bolt_lo", nameEn: "Low Green Bolt", nameRu: "Нижняя сфера", input: "← ↓ → LP" },
      { key: "cage_split", nameEn: "Low Blow Split", nameRu: "Шпагат", input: "← + LP + BLK" }
    ],
    combos: [
      { nameEn: "Hollywood Chain", nameRu: "Серия", input: "HP, HP, LP, ↓ + LP" }
    ],
    finishers: [
      { nameEn: "Decap Uppercut (Close)", nameRu: "Апперкот (Вплотную)", input: "↓ ↓ → → LP" }
    ]
  },
  {
    id: "baraka",
    name: "Baraka",
    ru: "Барака",
    aliases: ["барака"],
    tipEn: "Blade Fury shreds anyone rushing in without block; Blade Spark keeps them honest!",
    tipRu: "Мясорубка лезвиями (← ← ← LP) наказывает любого, кто лезет в ближний бой!",
    specials: [
      { key: "baraka_spark", nameEn: "Blade Spark", nameRu: "Искра лезвий", input: "↓ ← HP" },
      { key: "baraka_shred", nameEn: "Blade Fury", nameRu: "Мясорубка лезвий", input: "← ← ← LP" },
      { key: "baraka_swipe", nameEn: "Blade Swipe", nameRu: "Размашистый удар", input: "← + HP" }
    ],
    combos: [
      { nameEn: "Tarkatan Chain", nameRu: "Серия лезвиями", input: "HP, HP, ← + HP" }
    ],
    finishers: [
      { nameEn: "Blade Lift (Close)", nameRu: "На лезвия (Вплотную)", input: "← → ↓ → LP" }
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
      { key: "jax_gotcha", nameEn: "Gotcha Grab", nameRu: "Хватка Джакса", input: "→ → LP" },
      { key: "jax_dash", nameEn: "Dash Punch", nameRu: "Рывок-удар", input: "→ → HK" }
    ],
    combos: [
      { nameEn: "Heavy Chain", nameRu: "Тяжёлая серия", input: "HK, HK, ↓ + HP, HP, BLK, LP, ← + HP" }
    ],
    finishers: [
      { nameEn: "Giant Stomp (Far)", nameRu: "Гигантский топот (Дальняя)", input: "RUN, BLK, RUN, RUN, LK" }
    ]
  },
  {
    id: "reptile",
    name: "Reptile",
    ru: "Рептилия",
    aliases: ["рептилия"],
    tipEn: "Slow Forceball + Dash traps opponents in a nasty juggle setup!",
    tipRu: "Медленный шар + Подкат (← + LP + BLK + LK) загоняют врага в угол!",
    specials: [
      { key: "reptile_spit", nameEn: "Acid Spit", nameRu: "Плевок кислотой", input: "→ → HP" },
      { key: "reptile_fast", nameEn: "Fast Forceball", nameRu: "Быстрый шар", input: "→ → HP + LP" },
      { key: "reptile_slow", nameEn: "Slow Forceball", nameRu: "Медленный шар", input: "← ← HP + LP" },
      { key: "reptile_slide", nameEn: "Slide", nameRu: "Подкат", input: "← + LP + BLK + LK" }
    ],
    combos: [
      { nameEn: "Acid Chain", nameRu: "Серия руками", input: "HP, HP, ↓ + LP" }
    ],
    finishers: [
      { nameEn: "Acid Vomit (Mid)", nameRu: "Кислота (Средняя)", input: "→ → ↑ ↑ HK" }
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
      { nameEn: "Soul Chain", nameRu: "Серия душ", input: "HP, HP, ← + LP, ↓ + ← + HK" }
    ],
    finishers: [
      { nameEn: "Tele-Slam Rip (Mid)", nameRu: "Телекинез-казнь", input: "RUN, BLK, RUN, RUN, HK" }
    ]
  },
  {
    id: "rain",
    name: "Rain",
    ru: "Рейн",
    aliases: ["рейн"],
    tipEn: "Lightning (← ← HP) drops from the sky anywhere; Super Roundhouse wraps opponents around screen!",
    tipRu: "Молния с неба (← ← HP) достаёт где угодно, а Супер-вертушка выкидывает за край экрана!",
    specials: [
      { key: "rain_lightning", nameEn: "Sky Lightning", nameRu: "Молния с неба", input: "← ← HP" },
      { key: "rain_bubble", nameEn: "Water Bubble", nameRu: "Водяная сфера", input: "↓ → HP" },
      { key: "rain_roundhouse", nameEn: "Super Roundhouse", nameRu: "Супер-вертушка", input: "← + HK" }
    ],
    combos: [
      { nameEn: "Storm Chain", nameRu: "Штормовая серия", input: "HP, HP, LP, HP" }
    ],
    finishers: [
      { nameEn: "Upside Down (Close)", nameRu: "Апперкот-разряд", input: "→ → ↓ HP" }
    ]
  },
  {
    id: "smoke",
    name: "Smoke",
    ru: "Смоук",
    aliases: ["human smoke", "human_smoke", "cyber smoke", "cyber_smoke", "смоук"],
    tipEn: "Spear (← ← LP) + Teleport Uppercut (→ → LK) give terrifying speed and mixups!",
    tipRu: "Гарпун (← ← LP) и Телепорт-апперкот (→ → LK) делают Смоука машиной прессинга!",
    specials: [
      { key: "smoke_spear", nameEn: "Spear", nameRu: "Гарпун", input: "← ← LP" },
      { key: "smoke_teleport", nameEn: "Teleport Uppercut", nameRu: "Телепорт-апперкот", input: "→ → LK" },
      { key: "smoke_invis", nameEn: "Invisibility", nameRu: "Невидимость", input: "↑ ↑ RUN" }
    ],
    combos: [
      { nameEn: "Main Chain", nameRu: "Основная серия", input: "HP, HP, LK, HK, LP" }
    ],
    finishers: [
      { nameEn: "Armageddon (Far)", nameRu: "Армагеддон", input: "↑ ↑ → ↓" }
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
      { nameEn: "Far Bomb", nameRu: "Дальняя бомба", input: "Hold LK: → → HK" }
    ],
    combos: [
      { nameEn: "Main Chain", nameRu: "Основная серия", input: "HP, HP, HK, HP, HK, ← + HK" }
    ],
    finishers: [
      { nameEn: "Self-Destruct (Close)", nameRu: "Самоуничтожение", input: "↓ ↓ → ↑ RUN" }
    ]
  },
  {
    id: "sektor",
    name: "Sektor",
    ru: "Сектор",
    aliases: ["сектор"],
    tipEn: "Straight Missile (→ → LP) and Teleport Uppercut (→ → LK) punish every careless jump!",
    tipRu: "Ракета (→ → LP) и Телепорт-апперкот (→ → LK) наказывают любую ошибку!",
    specials: [
      { key: "sektor_missile", nameEn: "Straight Missile", nameRu: "Прямая ракета", input: "→ → LP" },
      { key: "sektor_teleport", nameEn: "Teleport Uppercut", nameRu: "Телепорт-апперкот", input: "→ → LK" },
      { key: "sektor_homing", nameEn: "Homing Missile", nameRu: "Самонаводящаяся ракета", input: "↓ ← HP" }
    ],
    combos: [
      { nameEn: "Cyborg Chain", nameRu: "Серия киборга", input: "HP, HP, HK, HK, ← + HK" }
    ],
    finishers: [
      { nameEn: "Compactor (Sweep)", nameRu: "Пресс (Подсечка)", input: "LP, RUN, RUN, BLK" }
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
      { nameEn: "Spirit Chain", nameRu: "Серия", input: "LK, HP, HP, LP, HK" }
    ],
    finishers: [
      { nameEn: "Spirit Beam (Close)", nameRu: "Луч света (Вплотную)", input: "↑ ↑ ← → BLK" }
    ]
  },
  {
    id: "kintaro",
    name: "Kintaro",
    ru: "Кинтаро",
    aliases: ["goro", "горо", "кинтаро"],
    tipEn: "Boss power! Fireball + Teleport Stomp (↓ ↑) hit for massive chunk damage.",
    tipRu: "Босс-сила! Огненный шар и Прыжок сверху (↓ ↑) сносят огромные куски ХП!",
    specials: [
      { key: "kintaro_fire", nameEn: "Fireball", nameRu: "Огненный шар", input: "← ← → HP" },
      { key: "kintaro_stomp", nameEn: "Teleport Stomp", nameRu: "Прыжок сверху", input: "↓ ↑" },
      { key: "kintaro_grab", nameEn: "Four-Arm Slam", nameRu: "Бросок четырьмя руками", input: "→ → HP" }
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
    aliases: ["kahn", "motaro", "шао кан", "мотаро"],
    tipEn: "Shoulder Charge (→ → LP) and Wrath Hammer (← → HP) turn the whole stage into a hazard!",
    tipRu: "Таран плечом (→ → LP) и Молот гнева (← → HP) — классика императора!",
    specials: [
      { key: "kahn_shoulder", nameEn: "Shoulder Charge", nameRu: "Таран плечом", input: "→ → LP" },
      { key: "kahn_hammer", nameEn: "Wrath Hammer", nameRu: "Молот гнева", input: "← → HP" },
      { key: "kahn_star", nameEn: "Light Spear", nameRu: "Копьё света", input: "← ← → LP" },
      { key: "kahn_taunt", nameEn: "Laugh / Taunt", nameRu: "Насмешка", input: "↓ ↓ LK" }
    ],
    combos: [
      { nameEn: "Emperor Crush", nameRu: "Серия императора", input: "HP, HP, ← + HK" }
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
      { nameEn: "Throw (Close)", nameRu: "Бросок (Вплотную)", input: "HP + LK" }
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
      { nameEn: "Capoeira Throw", nameRu: "Бросок", input: "HP + LK" }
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
      { nameEn: "Throw", nameRu: "Бросок", input: "LP + HK" }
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
      { nameEn: "Throw", nameRu: "Бросок", input: "HP + LK" }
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
      { nameEn: "Shoulder Throw", nameRu: "Бросок через плечо", input: "HP + LK" }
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
      { nameEn: "Throw", nameRu: "Бросок", input: "HP + LK" }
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
      { nameEn: "Suplex Throw", nameRu: "Суплекс", input: "HP + LK" },
      { nameEn: "Giant Swing", nameRu: "Раскрутка", input: "LP + HK" }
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
      { nameEn: "Throw", nameRu: "Бросок", input: "HP + LK" }
    ]
  },
  {
    id: "xiaoyu",
    name: "Ling Xiaoyu",
    ru: "Сяоюй",
    aliases: ["ling", "xiaoyu", "сяоюй", "линг"],
    tipEn: "Art of Phoenix (↓ + □ + △) ducks right underneath high punches and launches!",
    tipRu: "Стойка Феникса (↓ + □ + △) ныряет под верхние удары и наказывает снизу.",
    specials: [
      { key: "xiao_phoenix", nameEn: "Art of Phoenix", nameRu: "Стойка Феникса", input: "↓ + HP + LP" },
      { key: "xiao_storm", nameEn: "Storming Flower", nameRu: "Цветок бури", input: "↓ ← HP" },
      { key: "xiao_cart", nameEn: "Cartwheel Kick", nameRu: "Колесо ногой", input: "→ → LK" }
    ],
    combos: [
      { nameEn: "Quick Palms", nameRu: "Быстрые ладони", input: "HP, LP, HP" }
    ],
    finishers: [
      { nameEn: "Throw", nameRu: "Бросок", input: "HP + LK" }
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
      { nameEn: "Headbutt Throw", nameRu: "Бросок", input: "HP + LK" }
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
    // 1. Exact id / name / ru / alias match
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
    // 2. Partial substring match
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
      const m = [...f.specials, ...f.combos].find((x) => x.key === q || x.nameEn.toLowerCase() === q);
      if (m) return { fighter: f, move: m };
    }
  }
  for (const f of pools) {
    const m = [...f.specials, ...f.combos].find((x) => x.key === q);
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

  // Translate BOTH directions (so WASD never clashes visually with Arrow strike keys!) AND attack buttons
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
