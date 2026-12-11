// Static Profiles, Labels, Gambit Catalog, Built-in 6-Button Specials & Offline Banter

export const DIFFICULTY_PROFILES = {
  kitten: {
    minDelayMs: 250,
    maxDelayMs: 410,
    blockChance: 0.18,
    antiAirChance: 0.18,
    specialChance: 0.22,
    comboChance: 0.12,
    autoGambitChance: 0.08,
    idleChance: 0.18
  },
  balanced: {
    minDelayMs: 165,
    maxDelayMs: 275,
    blockChance: 0.38,
    antiAirChance: 0.38,
    specialChance: 0.34,
    comboChance: 0.34,
    autoGambitChance: 0.28,
    idleChance: 0.08
  },
  fierce: {
    minDelayMs: 95,
    maxDelayMs: 175,
    blockChance: 0.60,
    antiAirChance: 0.65,
    specialChance: 0.50,
    comboChance: 0.62,
    autoGambitChance: 0.55,
    idleChance: 0.02
  }
};

export const TACTIC_LABELS = {
  en: {
    adaptive: "ADAPTIVE",
    playful: "PLAYFUL",
    aggro: "PRESSURE",
    zoner: "ZONING",
    anti_air: "ANTI-AIR",
    defensive: "DEFENSIVE"
  },
  ru: {
    adaptive: "АВТО-АДАПТАЦИЯ",
    playful: "АЗАРТНЫЙ",
    aggro: "ПРЕССИНГ",
    zoner: "ЗОНИНГ",
    anti_air: "ОХОТА НА ПРЫЖКИ",
    defensive: "ОБОРОНА"
  }
};

export const MOOD_LABELS = {
  en: {
    playful: "🎯 Sharp",
    hunter: "⚡ Hunting",
    hype: "🔥 Locked In",
    tilt: "😤 Fired Up",
    respect: "👏 Respect"
  },
  ru: {
    playful: "🎯 Азарт",
    hunter: "⚡ Прессинг",
    hype: "🔥 Кураж",
    tilt: "😤 Заведён",
    respect: "👏 Уважение"
  }
};

export const GAMBIT_CATALOG = {
  anti_sweep_punish: {
    en: "Anti-Sweep Counter",
    ru: "Контр-подсечка",
    macro: "crouch_punish",
    defaultSec: 12
  },
  anti_sweep_jumpkick: {
    en: "Sweep-Hop Kick",
    ru: "Прыжок через подсечку",
    macro: "jumpkick_sweep",
    defaultSec: 12
  },
  punish_no_block: {
    en: "No-Block Sweep Rush",
    ru: "Пробой без блока",
    macro: "sweep_rush",
    defaultSec: 12
  },
  bait_uppercut: {
    en: "Uppercut Trap",
    ru: "Капкан апперкотом",
    macro: "uppercut",
    defaultSec: 12
  },
  fake_fireball_punish: {
    en: "Bait Projectile",
    ru: "Ложный фаербол",
    macro: "fake_fireball_block",
    defaultSec: 12
  },
  corner_escape_mix: {
    en: "Corner Escape",
    ru: "Побег из угла",
    macro: "corner_escape",
    defaultSec: 10
  }
};

export const SPECIAL_MOVES = {
  rayden_lightning: {
    en: "Rayden Lightning",
    ru: "Молния Рейдена",
    input: "↓ → LP",
    steps: [{ hold: ["DOWN"], ms: 58, gap: 18 }, { hold: ["FWD"], ms: 58, gap: 18 }, { hold: ["LP"], ms: 100 }]
  },
  rayden_torpedo: {
    en: "Rayden Electric Fly",
    ru: "Торпеда Рейдена",
    input: "← ← →",
    steps: [{ hold: ["BACK"], ms: 58, gap: 20 }, { hold: ["BACK"], ms: 58, gap: 20 }, { hold: ["FWD"], ms: 110 }]
  },
  rayden_teleport: {
    en: "Rayden Teleport",
    ru: "Телепорт Рейдена",
    input: "↓ ↑",
    steps: [{ hold: ["DOWN"], ms: 58, gap: 20 }, { hold: ["UP"], ms: 95 }]
  },
  kung_lao_hat: {
    en: "Kung Lao Hat Throw",
    ru: "Бросок шляпы Кунг Лао",
    input: "← → LP",
    steps: [{ hold: ["BACK"], ms: 58, gap: 18 }, { hold: ["FWD"], ms: 58, gap: 18 }, { hold: ["LP"], ms: 100 }]
  },
  kung_lao_teleport: {
    en: "Kung Lao Teleport",
    ru: "Телепорт Кунг Лао",
    input: "↓ ↑",
    steps: [{ hold: ["DOWN"], ms: 58, gap: 20 }, { hold: ["UP"], ms: 95 }]
  },
  kung_lao_spin: {
    en: "Kung Lao Spinning Shield",
    ru: "Вихрь-щит Кунг Лао",
    input: "→ ↓ → RUN",
    steps: [{ hold: ["FWD"], ms: 55, gap: 18 }, { hold: ["DOWN"], ms: 55, gap: 18 }, { hold: ["FWD"], ms: 55, gap: 18 }, { hold: ["RUN"], ms: 110 }]
  },
  noob_cloud: {
    en: "Noob Disabler Cloud",
    ru: "Облако тьмы Нуба",
    input: "↓ → LP",
    steps: [{ hold: ["DOWN"], ms: 58, gap: 18 }, { hold: ["FWD"], ms: 58, gap: 18 }, { hold: ["LP"], ms: 100 }]
  },
  noob_teleport: {
    en: "Noob Teleport Slam",
    ru: "Телепорт-слэм Нуба",
    input: "↓ ↑",
    steps: [{ hold: ["DOWN"], ms: 58, gap: 20 }, { hold: ["UP"], ms: 95 }]
  },
  noob_shadow: {
    en: "Noob Shadow Toss",
    ru: "Бросок тени Нуба",
    input: "→ → HP",
    steps: [{ hold: ["FWD"], ms: 58, gap: 20 }, { hold: ["FWD"], ms: 58, gap: 18 }, { hold: ["HP"], ms: 100 }]
  },
  scorpion_spear: {
    en: "Scorpion Spear",
    ru: "Гарпун Скорпиона",
    input: "← ← LP",
    steps: [{ hold: ["BACK"], ms: 58, gap: 20 }, { hold: ["BACK"], ms: 58, gap: 18 }, { hold: ["LP"], ms: 100 }]
  },
  scorpion_teleport: {
    en: "Scorpion Teleport Punch",
    ru: "Телепорт-удар Скорпиона",
    input: "↓ ← HP",
    steps: [{ hold: ["DOWN"], ms: 58, gap: 18 }, { hold: ["BACK"], ms: 58, gap: 18 }, { hold: ["HP"], ms: 100 }]
  },
  subzero_freeze: {
    en: "Sub-Zero Ice Freeze",
    ru: "Заморозка Саб-Зиро",
    input: "↓ → LP",
    steps: [{ hold: ["DOWN"], ms: 58, gap: 18 }, { hold: ["FWD"], ms: 58, gap: 18 }, { hold: ["LP"], ms: 100 }]
  },
  subzero_slide: {
    en: "Sub-Zero Slide",
    ru: "Подкат Саб-Зиро",
    input: "← + LP + BLK + LK",
    steps: [{ hold: ["BACK", "LP", "BLK", "LK"], ms: 135 }]
  },
  sindel_scream: {
    en: "Sindel Banshee Scream",
    ru: "Крик Синдел",
    input: "→ → → HP",
    steps: [{ hold: ["FWD"], ms: 55, gap: 18 }, { hold: ["FWD"], ms: 55, gap: 18 }, { hold: ["FWD"], ms: 55, gap: 18 }, { hold: ["HP"], ms: 105 }]
  },
  sindel_fireball: {
    en: "Sindel Fireball",
    ru: "Файербол Синдел",
    input: "→ → LP",
    steps: [{ hold: ["FWD"], ms: 58, gap: 20 }, { hold: ["FWD"], ms: 58, gap: 18 }, { hold: ["LP"], ms: 100 }]
  },
  kitana_fan: {
    en: "Kitana Fan Throw",
    ru: "Бросок веера Китаны",
    input: "→ → HP + LP",
    steps: [{ hold: ["FWD"], ms: 58, gap: 20 }, { hold: ["FWD"], ms: 58, gap: 18 }, { hold: ["HP", "LP"], ms: 105 }]
  },
  kitana_lift: {
    en: "Kitana Fan Lift",
    ru: "Подъём веером Китаны",
    input: "← ← ← HP",
    steps: [{ hold: ["BACK"], ms: 55, gap: 18 }, { hold: ["BACK"], ms: 55, gap: 18 }, { hold: ["BACK"], ms: 55, gap: 18 }, { hold: ["HP"], ms: 105 }]
  },
  mileena_sai: {
    en: "Mileena Sai Throw",
    ru: "Бросок саев Милины",
    input: "← → HP",
    steps: [{ hold: ["BACK"], ms: 58, gap: 18 }, { hold: ["FWD"], ms: 58, gap: 18 }, { hold: ["HP"], ms: 105 }]
  },
  mileena_roll: {
    en: "Mileena Roll",
    ru: "Каток Милины",
    input: "← ← ↓ HK",
    steps: [{ hold: ["BACK"], ms: 55, gap: 18 }, { hold: ["BACK"], ms: 55, gap: 18 }, { hold: ["DOWN"], ms: 55, gap: 18 }, { hold: ["HK"], ms: 105 }]
  },
  jade_boomerang: {
    en: "Jade Boomerang",
    ru: "Бумеранг Джейд",
    input: "← → LP",
    steps: [{ hold: ["BACK"], ms: 58, gap: 18 }, { hold: ["FWD"], ms: 58, gap: 18 }, { hold: ["LP"], ms: 100 }]
  },
  jade_shadow_kick: {
    en: "Jade Shadow Kick",
    ru: "Теневой удар Джейд",
    input: "↓ → LK",
    steps: [{ hold: ["DOWN"], ms: 58, gap: 18 }, { hold: ["FWD"], ms: 58, gap: 18 }, { hold: ["LK"], ms: 105 }]
  },
  sektor_missile: {
    en: "Sektor Missile",
    ru: "Ракета Сектора",
    input: "→ → LP",
    steps: [{ hold: ["FWD"], ms: 58, gap: 20 }, { hold: ["FWD"], ms: 58, gap: 18 }, { hold: ["LP"], ms: 100 }]
  },
  sektor_teleport: {
    en: "Sektor Teleport Uppercut",
    ru: "Телепорт-апперкот Сектора",
    input: "→ → LK",
    steps: [{ hold: ["FWD"], ms: 58, gap: 20 }, { hold: ["FWD"], ms: 58, gap: 18 }, { hold: ["LK"], ms: 105 }]
  },
  universal_uppercut: {
    en: "Uppercut",
    ru: "Апперкот",
    input: "↓ + HP",
    steps: [{ hold: ["DOWN"], ms: 48 }, { hold: ["DOWN", "HP"], ms: 130 }]
  },
  universal_sweep: {
    en: "Low Sweep",
    ru: "Подсечка",
    input: "← + LK",
    steps: [{ hold: ["BACK", "LK"], ms: 130 }]
  },
  universal_roundhouse: {
    en: "Roundhouse Kick",
    ru: "Вертушка ногой",
    input: "← + HK",
    steps: [{ hold: ["BACK", "HK"], ms: 130 }]
  }
};

export function formatMoveInputForP1(rawInput, p1Labels) {
  if (!rawInput || !p1Labels) return rawInput || "";
  const mapToken = (tok) => {
    if (tok === "↓") return p1Labels.DOWN || "S";
    if (tok === "↑") return p1Labels.UP || "W";
    if (tok === "←") return p1Labels.LEFT || "A";
    if (tok === "→") return p1Labels.RIGHT || "D";
    if (tok === "HP") return `${p1Labels.HP || "↑"}(HP)`;
    if (tok === "LP") return `${p1Labels.LP || "←"}(LP)`;
    if (tok === "HK") return `${p1Labels.HK || "→"}(HK)`;
    if (tok === "LK") return `${p1Labels.LK || "↓"}(LK)`;
    if (tok === "BLK") return `${p1Labels.BLK || "Shift"}(BLK)`;
    if (tok === "RUN") return `${p1Labels.RUN || "Alt"}(RUN)`;
    return tok;
  };
  return String(rawInput).trim().split(/\s+/).map(mapToken).join(" ");
}

export const PERSONA_PROMPTS = {
  playful: "warm, affectionate, witty, playful AI partner who loves classic 90s fighters and teases kindly",
  rival: "sharp, cheeky arcade rival who talks crisp fighting-game smack talk and respects good reads",
  coach: "calm, encouraging fighting game coach who gives short tips on blocking, spacing, and anti-airs"
};

export const BANTER = {
  en: {
    playful: {
      matchStart: [
        "CRT warmed up, {p1} — let's see who takes Round 1! )",
        "Classic 90s sprites on screen, {p2} on Player 2 — bring it on!",
        "No cheap arcade input-reading here, {p1} — pure fair duel!"
      ],
      partnerHit: [
        "Ouch! Clean hit right on the nose, {p1}! )",
        "Whoa, okay — I see you! Switching gears now!",
        "Respect, {p1}! That timing was crisp!"
      ],
      playerHit: [
        "Boop! Don't forget Block, {p1}! )",
        "Haha, {p2} still remembers the old arcade spacing!",
        "Watch those ankles — sweeping is my cardio! )"
      ],
      jumpSpam: [
        "Airborne again? Switching to anti-air mode — watch your landing! )",
        "That's a lot of jumping, {p1} — uppercut radar is ON!"
      ],
      partnerLow: [
        "Red bar panic! {p2} entering survival mode!!",
        "Alright {p1}, finish it with style! )"
      ],
      playerLow: [
        "Pixel comeback time, {p1} — I believe in you! )",
        "Giving you a breather — block and counter!"
      ]
    },
    rival: {
      matchStart: ["Insert coin, {p1}. {p2} owns this cabinet tonight.", "Round 1 — show me your best footsies!"],
      partnerHit: ["Tch — lucky read! Won't work twice!", "Nice punish, {p1}. Now I'm awake."],
      playerHit: ["Read like a book! Next?", "Too slow on the guard — keep those hands up!"],
      jumpSpam: ["Keep jumping and I'll live rent-free in your anti-air zone!", "Free anti-air real estate!"],
      partnerLow: ["Not over till the last pixel!", "Comeback arc starts right now!"],
      playerLow: ["Finish it or get reverse-swept — your call!", "One hit left — lock in!"]
    },
    coach: {
      matchStart: ["Focus on spacing and watch the jump arc, {p1}!", "Warm-up round — test your normals and specials first!"],
      partnerHit: ["Great whiff punish! Keep controlling mid-range!", "Clean confirm! Follow up with a sweep or special."],
      playerHit: ["Tip: hold Block when I step inside sweep range.", "Good exchange — try crouching block against low pokes."],
      jumpSpam: ["Careful with repeated jump-ins — switching to anti-air drill!", "Grounded footsies beat predictable jumps — testing your ground game!"],
      partnerLow: ["You've got the life lead — play patient and close it out!", "Awesome round control, {p1}!"],
      playerLow: ["Stay calm on low HP — one solid anti-air flips the momentum!", "Hold guard, wait for my recovery frames, then punish!"]
    }
  },
  ru: {
    playful: {
      matchStart: [
        "Ну что, {p1}, выходи — посмотрим, чей сегодня раунд! ))",
        "Старые спрайты на месте, {p2} на 2P — погнали!",
        "Никакого читерского ИИ — честная дуэль с человеческой реакцией! ))"
      ],
      partnerHit: [
        "Ай!! По носу-то за что, {p1}?! ))",
        "Ого, красиво зашло — а говорила, будет лёгкая разминка!",
        "Засчитано, {p1}! Отличный тайминг!"
      ],
      playerHit: [
        "Попалась! Не забывай про Блок, {p1}! ))",
        "Хех, {p2} ещё помнит старые клубные привычки!",
        "Осторожнее с дистанцией — подсечка не дремлет! ))"
      ],
      jumpSpam: [
        "Опять летаешь? Включаю режим ПВО — береги пятки! ))",
        "Сколько прыжков! Сейчас поймаю апперкотом в воздухе!"
      ],
      partnerLow: [
        "Красная полоска!! {p2} включает режим выживания!",
        "Ты меня сейчас реально на добивание разберёшь, {p1}! ))"
      ],
      playerLow: [
        "Камбэк на последнем пикселе — самый вкусный! Соберись, {p1}!",
        "Чуть ослаблю хватку — жми блок и контратакуй! ))"
      ]
    },
    rival: {
      matchStart: ["Кидай жетон, {p1} — сегодня этот автомат держит {p2}.", "Раунд 1! Показывай, что умеешь в старых файтингах!"],
      partnerHit: ["Хм, неплохо прочитала! Второй раз не пройдёт!", "Красивый паниш! Всё, шутки в сторону."],
      playerHit: ["Читается как открытая книга! Ещё?", "Держи блок выше, {p1} — открылась!"],
      jumpSpam: ["Ещё один прыжок — и пропишу апперкот по расписанию!", "Воздух закрыт — добро пожаловать на землю!"],
      partnerLow: ["Пока остался хоть пиксель HP — бой не окончен!", "Время камбэка!"],
      playerLow: ["Один удар остался — соберись!", "Дожимай или лови ответку!"]
    },
    coach: {
      matchStart: ["Держи среднюю дистанцию и прощупывай ударами, {p1}!", "Разминочный раунд — проверь спецприёмы и тайминг блока."],
      partnerHit: ["Отличное попадание! Закрепляй дистанцию!", "Чистый паниш — попробуй сразу связать в серию."],
      playerHit: ["Совет: зажимай Блок, когда я подхожу вплотную.", "Хороший размен — против подсечек держи блок в приседе."],
      jumpSpam: ["Осторожнее с частыми прыжками — включаю тренировку анти-эйра!", "Попробуй пройти по земле — воздух сейчас прикрою."],
      partnerLow: ["Отличное преимущество по HP — не спеши и спокойно дожимай!", "Красивый контроль раунда, {p1}!"],
      playerLow: ["Не паникуй на низком HP — один удачный апперкот перевернёт раунд!", "Пережди атаку в блоке и бей на восстановлении!"]
    }
  }
};

export function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}
