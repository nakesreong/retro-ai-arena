// Classic 6-Button Fighting Reference Move List (compatible with Sega MD & PS1)
// Factual gameplay reference — zero copyrighted media assets.

export const FIGHTERS = [
  {
    id: "kung_lao",
    name: "Kung Lao",
    ru: "Кунг Лао",
    pinned: true,
    tipEn: "Hat Throw controls mid-range space; Teleport (↓ ↑) breaks enemy rhythm!",
    tipRu: "Шляпа режет дистанцию, а Телепорт ↓↑ ломает темп любому сопернику!",
    specials: [
      { nameEn: "Hat Throw", nameRu: "Бросок шляпы", input: "← → LP" },
      { nameEn: "Teleport", nameRu: "Телепорт", input: "↓ ↑" },
      { nameEn: "Spinning Shield", nameRu: "Вихрь-щит", input: "→ ↓ → RUN (tap RUN)" },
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
      { nameEn: "Babality", nameRu: "Babality", input: "↓ ↓ → → HP" },
      { nameEn: "Stage Fatality", nameRu: "Stage Fatality", input: "↓ ↓ → → LK" }
    ]
  },
  {
    id: "noob_saibot",
    name: "Noob Saibot",
    ru: "Нуб Сайбот",
    pinned: true,
    tipEn: "Disabler Cloud (↓ → LP) disables enemy blocking — awesome for learning footsies!",
    tipRu: "Облако тьмы (↓ → LP) отключает врагу блок — идеальный приём для разминки!",
    specials: [
      { nameEn: "Disabler Cloud (No Block!)", nameRu: "Облако тьмы (блок офф!)", input: "↓ → LP" },
      { nameEn: "Teleport Slam", nameRu: "Телепорт-слэм", input: "↓ ↑" },
      { nameEn: "Shadow Toss", nameRu: "Бросок тени", input: "→ → HP" }
    ],
    combos: [
      { nameEn: "Punch Chain", nameRu: "Серия руками", input: "HP, HP, LP, HK" },
      { nameEn: "Kick Chain", nameRu: "Серия ногами", input: "LK, LK, LK, LK" }
    ],
    finishers: [
      { nameEn: "Fatality 1 (Sweep)", nameRu: "Fatality 1 (Подсечка)", input: "← ← → → HK" },
      { nameEn: "Fatality 2 (Close)", nameRu: "Fatality 2 (Вплотную)", input: "Hold BLK: ↓ ↓ ↑ RUN" },
      { nameEn: "Friendship", nameRu: "Friendship", input: "→ → ← HP" },
      { nameEn: "Babality", nameRu: "Babality", input: "→ → → LP" },
      { nameEn: "Stage Fatality", nameRu: "Stage Fatality", input: "→ ↓ → BLK" }
    ]
  },
  {
    id: "scorpion",
    name: "Scorpion",
    ru: "Скорпион",
    specials: [
      { nameEn: "Spear", nameRu: "Гарпун", input: "← ← LP" },
      { nameEn: "Teleport Punch", nameRu: "Телепорт-удар", input: "↓ ← HP" },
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
    id: "sub_zero",
    name: "Sub-Zero",
    ru: "Саб-Зиро",
    specials: [
      { nameEn: "Ice Freeze", nameRu: "Заморозка", input: "↓ → LP" },
      { nameEn: "Slide", nameRu: "Подкат", input: "← + LP + BLK + LK" },
      { nameEn: "Ground Ice", nameRu: "Ледяной пол", input: "↓ ← LK" }
    ],
    combos: [
      { nameEn: "Classic Chain", nameRu: "Классика", input: "HP, HP, ↓ + LP, ↓ + HP" },
      { nameEn: "Kick Chain", nameRu: "Ноги", input: "HK, HK, ← + HK" }
    ],
    finishers: [
      { nameEn: "Fatality 1 (Close)", nameRu: "Fatality 1 (Вплотную)", input: "↓ ↓ ↓ → HP" },
      { nameEn: "Stage Fatality", nameRu: "Stage Fatality", input: "→ ↓ → → HP" }
    ]
  },
  {
    id: "kitana",
    name: "Kitana",
    ru: "Китана",
    specials: [
      { nameEn: "Fan Lift", nameRu: "Подъём веером", input: "← ← ← HP" },
      { nameEn: "Fan Throw", nameRu: "Бросок веера", input: "→ → HP + LP" },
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
    id: "sindel",
    name: "Sindel",
    ru: "Синдел",
    specials: [
      { nameEn: "Scream", nameRu: "Крик", input: "→ → → HP" },
      { nameEn: "Fireball", nameRu: "Файербол", input: "→ → LP" },
      { nameEn: "Levitate", nameRu: "Левитация", input: "← ← → HK" }
    ],
    combos: [
      { nameEn: "Launcher Chain", nameRu: "Серия", input: "HK, HP, HP, ↓ + HP" }
    ],
    finishers: [
      { nameEn: "Fatality 1 (Sweep)", nameRu: "Fatality 1 (Подсечка)", input: "RUN, RUN, BLK, RUN, BLK" }
    ]
  },
  {
    id: "cyrax",
    name: "Cyrax",
    ru: "Сайракс",
    specials: [
      { nameEn: "Green Net", nameRu: "Зелёная сеть", input: "← ← LK" },
      { nameEn: "Close Bomb", nameRu: "Ближняя бомба", input: "Hold LK: ← ← HK" },
      { nameEn: "Far Bomb", nameRu: "Дальняя бомба", input: "Hold LK: → → HK" },
      { nameEn: "Teleport", nameRu: "Телепорт", input: "→ ↓ BLK" }
    ],
    combos: [
      { nameEn: "Main Chain", nameRu: "Основная серия", input: "HP, HP, HK, HP, HK, ← + HK" }
    ],
    finishers: [
      { nameEn: "Self-Destruct (Close)", nameRu: "Самоуничтожение", input: "↓ ↓ → ↑ RUN" }
    ]
  },
  {
    id: "smoke",
    name: "Smoke",
    ru: "Смоук",
    specials: [
      { nameEn: "Spear", nameRu: "Гарпун", input: "← ← LP" },
      { nameEn: "Teleport Uppercut", nameRu: "Телепорт-апперкот", input: "→ → LK / ↓ ← HP" },
      { nameEn: "Invisibility", nameRu: "Невидимость", input: "↑ ↑ RUN" }
    ],
    combos: [
      { nameEn: "Main Chain", nameRu: "Основная серия", input: "HP, HP, LK, HK, LP" }
    ],
    finishers: [
      { nameEn: "Armageddon (Far)", nameRu: "Армагеддон", input: "↑ ↑ → ↓" }
    ]
  }
];

export function formatMoveWithKeys(inputStr, labels) {
  if (!labels) return inputStr;
  return inputStr
    .replace(/\bHP\b/g, `HP(${labels.HP})`)
    .replace(/\bLP\b/g, `LP(${labels.LP})`)
    .replace(/\bHK\b/g, `HK(${labels.HK})`)
    .replace(/\bLK\b/g, `LK(${labels.LK})`)
    .replace(/\bBLK\b/g, `BLK(${labels.BLK})`)
    .replace(/\bRUN\b/g, `RUN(${labels.RUN})`);
}
