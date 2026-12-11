// Two-Contour AI Partner Brain for Retro AI Arena (Sega MD + PlayStation 1)
// Contour 1: Cerebellum (Reflex + 6-Button Combo Sequencer + Gambit Rules Engine with humane reaction latency)
// Contour 2: Cortex (Adaptive Strategy + Live Agent Bridge + Optional Official Gemini 3.8 / Local Ollama)

import { CONSOLES, getActionToRetroPad } from "./consoles.js";
import {
  findFighterByQuery,
  findMoveByIdOrKey,
  getRosterForRom,
  formatMoveForPlayer,
  isTekkenRom
} from "./movelists.js";

const DIFFICULTY_PROFILES = {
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
    en: "No-Block Rush",
    ru: "Пробой без блока",
    macro: "run_in_combo",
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

// Authentic 6-button fighter specials (FWD/BACK resolve dynamically by facing direction)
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
  return String(rawInput)
    .trim()
    .split(/\s+/)
    .map(mapToken)
    .join(" ");
}

const PERSONA_PROMPTS = {
  playful: "warm, affectionate, witty, playful AI partner who loves classic 90s fighters and teases kindly",
  rival: "sharp, cheeky arcade rival who talks crisp fighting-game smack talk and respects good reads",
  coach: "calm, encouraging fighting game coach who gives short tips on blocking, spacing, and anti-airs"
};

const BANTER = {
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
      matchStart: [
        "Insert coin, {p1}. {p2} owns this cabinet tonight.",
        "Round 1 — show me your best footsies!"
      ],
      partnerHit: [
        "Tch — lucky read! Won't work twice!",
        "Nice punish, {p1}. Now I'm awake."
      ],
      playerHit: [
        "Read like a book! Next?",
        "Too slow on the guard — keep those hands up!"
      ],
      jumpSpam: [
        "Keep jumping and I'll live rent-free in your anti-air zone!",
        "Free anti-air real estate!"
      ],
      partnerLow: [
        "Not over till the last pixel!",
        "Comeback arc starts right now!"
      ],
      playerLow: [
        "Finish it or get reverse-swept — your call!",
        "One hit left — lock in!"
      ]
    },
    coach: {
      matchStart: [
        "Focus on spacing and watch the jump arc, {p1}!",
        "Warm-up round — test your normals and specials first!"
      ],
      partnerHit: [
        "Great whiff punish! Keep controlling mid-range!",
        "Clean confirm! Follow up with a sweep or special."
      ],
      playerHit: [
        "Tip: hold Block when I step inside sweep range.",
        "Good exchange — try crouching block against low pokes."
      ],
      jumpSpam: [
        "Careful with repeated jump-ins — switching to anti-air drill!",
        "Grounded footsies beat predictable jumps — testing your ground game!"
      ],
      partnerLow: [
        "You've got the life lead — play patient and close it out!",
        "Awesome round control, {p1}!"
      ],
      playerLow: [
        "Stay calm on low HP — one solid anti-air flips the momentum!",
        "Hold guard, wait for my recovery frames, then punish!"
      ]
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
      matchStart: [
        "Кидай жетон, {p1} — сегодня этот автомат держит {p2}.",
        "Раунд 1! Показывай, что умеешь в старых файтингах!"
      ],
      partnerHit: [
        "Хм, неплохо прочитала! Второй раз не пройдёт!",
        "Красивый паниш! Всё, шутки в сторону."
      ],
      playerHit: [
        "Читается как открытая книга! Ещё?",
        "Держи блок выше, {p1} — открылась!"
      ],
      jumpSpam: [
        "Ещё один прыжок — и пропишу апперкот по расписанию!",
        "Воздух закрыт — добро пожаловать на землю!"
      ],
      partnerLow: [
        "Пока остался хоть пиксель HP — бой не окончен!",
        "Время камбэка!"
      ],
      playerLow: [
        "Один удар остался — соберись!",
        "Дожимай или лови ответку!"
      ]
    },
    coach: {
      matchStart: [
        "Держи среднюю дистанцию и прощупывай ударами, {p1}!",
        "Разминочный раунд — проверь спецприёмы и тайминг блока."
      ],
      partnerHit: [
        "Отличное попадание! Закрепляй дистанцию!",
        "Чистый паниш — попробуй сразу связать в серию."
      ],
      playerHit: [
        "Совет: зажимай Блок, когда я подхожу вплотную.",
        "Хороший размен — против подсечек держи блок в приседе."
      ],
      jumpSpam: [
        "Осторожнее с частыми прыжками — включаю тренировку анти-эйра!",
        "Попробуй пройти по земле — воздух сейчас прикрою."
      ],
      partnerLow: [
        "Отличное преимущество по HP — не спеши и спокойно дожимай!",
        "Красивый контроль раунда, {p1}!"
      ],
      playerLow: [
        "Не паникуй на низком HP — один удачный апперкот перевернёт раунд!",
        "Пережди атаку в блоке и бей на восстановлении!"
      ]
    }
  }
};

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

export class PartnerBrain {
  constructor({
    onPressP2,
    onReleaseP2,
    onQuip,
    onTacticChange,
    onCortexMode,
    onMoodChange,
    onGambitUpdate,
    onArenaEvent,
    onFightersChange,
    getP1KeyLabels
  }) {
    this.onPressP2 = onPressP2;
    this.onReleaseP2 = onReleaseP2;
    this.onQuip = onQuip;
    this.onTacticChange = onTacticChange;
    this.onCortexMode = onCortexMode;
    this.onMoodChange = onMoodChange;
    this.onGambitUpdate = onGambitUpdate;
    this.onArenaEvent = onArenaEvent;
    this.onFightersChange = onFightersChange;
    this.getP1KeyLabels = getP1KeyLabels;

    this.enabled = true;
    this.system = "md";
    this.romName = "";
    this.lang = "en";
    this.playerName = "Player 1";
    this.partnerName = "Partner AI";
    this.persona = "playful";
    this.customPrompt = "";
    this.difficulty = "kitten";
    this.selectedTactic = "adaptive";
    this.activeTactic = "playful";
    this.p1Fighter = "Kung Lao";
    this.p1FighterId = "kung_lao";
    this.p2Fighter = null;
    this.p2FighterId = null;

    // Sporting Flow & Auto-2P Copilot
    this.flowMode = "sport"; // sport | predator | mentor | fixed
    this.autoJoinP2 = true;
    this.autoFollowPick = true;
    this.p1WinStreak = 0;
    this.p2WinStreak = 0;
    this.teachingPauseUntil = 0;
    this.holdStillUntil = 0;
    this.holdStillGuard = false;
    this.p1ActiveInSession = false;

    // Live self-tunable Cerebellum reflex weights (updated during consolidation breaks via /api/reflex/tuning)
    this.reflexTuning = {
      crouchPunishBias: 0.68,
      jumpKickOverSweepBias: 0.32,
      antiAirAggression: 1.0,
      specialFrequency: 1.0,
      blockRespectFactor: 1.0,
      cornerEscapeUrgency: 0.35,
      rushNoBlockBias: 1.0,
      notes: ""
    };

    // Auto-2P Menu State Machine (STRICTLY only runs when vision.phase === "OUT_OF_MATCH")
    this._bootAt = 0;
    this._menuState = "IDLE"; // IDLE | WAIT_INITIAL_JOIN | WAIT_P1_PICK | FOLLOW_PENDING | PICKED | POST_MATCH_CONTINUE
    this._p1MenuDirs = 0;
    this._p1MenuConfirms = 0;
    this._lastP1MenuConfirmAt = 0;
    this._p2AutoJoinedAt = 0;
    this._followTimer = null;
    this._joinTimer = null;
    this._continueTimer = null;
    this._continueTimer2 = null;
    this._agentOverridePickAt = 0;

    this.cortexProvider = "agent"; // agent (Antigravity live, zero canned quips) | local | gemini | openai_compat
    this.apiKey = "";
    this.customEndpoint = "";
    this.customModel = "";

    this.heldP2 = new Set();
    this.macroBusy = false;
    this.macroToken = 0;
    this.nextThinkAt = 0;
    this.nextCortexAt = 0;
    this.lastQuipAt = 0;

    this.wasInMatch = false;
    this.recentJumps = 0;
    this.recentEvents = [];
    this.lastVision = null;
    this.lastTelemetry = null;
    this.lastMove = null;

    // Emotional state & Gambit Rules Engine
    this.mood = "playful"; // playful | hunter | hype | tilt | respect
    this.activeGambit = null; // { id, status: "ARMED"|"TRIGGERED", armedAt, expiresAt, triggeredAt, startP1Hp, startP2Hp, source, note }
    this.gambitHistory = []; // { id, outcome: "HIT"|"PUNISHED"|"WHIFFED", dmgDealt, dmgTaken, at }
    this.consecutiveHitsTaken = 0;
    this.consecutiveHitsLanded = 0;
  }

  configure(opts = {}) {
    if (opts.system) this.system = opts.system;
    if (opts.lang) this.lang = opts.lang;
    if (opts.playerName !== undefined) this.playerName = opts.playerName || "Player 1";
    if (opts.partnerName !== undefined) this.partnerName = opts.partnerName || "Partner AI";
    if (opts.persona) this.persona = opts.persona;
    if (opts.customPrompt !== undefined) this.customPrompt = opts.customPrompt;
    if (opts.p1Fighter) this.p1Fighter = opts.p1Fighter;
    if (opts.cortexProvider) this.cortexProvider = opts.cortexProvider;
    if (opts.apiKey !== undefined) this.apiKey = opts.apiKey.trim();
    if (opts.customEndpoint !== undefined) this.customEndpoint = opts.customEndpoint.trim();
    if (opts.customModel !== undefined) this.customModel = opts.customModel.trim();
    if (opts.autoJoinP2 !== undefined) this.autoJoinP2 = Boolean(opts.autoJoinP2);
    if (opts.autoFollowPick !== undefined) this.autoFollowPick = Boolean(opts.autoFollowPick);
    if (opts.flowMode && ["sport", "predator", "mentor", "fixed"].includes(opts.flowMode)) {
      this.flowMode = opts.flowMode;
    }
  }

  setFlowMode(mode) {
    if (["sport", "predator", "mentor", "fixed"].includes(mode)) {
      this.flowMode = mode;
      this._pushEvent(`flow(${mode})`);
    }
  }

  setHoldStill({ durationSec = 12, guard = false, say = "" } = {}) {
    const sec = Number(durationSec);
    if (!Number.isFinite(sec) || sec <= 0) {
      this.holdStillUntil = 0;
      this.holdStillGuard = false;
      this.releaseAll();
      this._pushEvent("hold_still(off)");
      if (say) this._say(String(say), true);
      return;
    }
    const clamped = Math.min(60, Math.max(2, sec));
    this.releaseAll();
    this.holdStillUntil = performance.now() + clamped * 1000;
    this.holdStillGuard = Boolean(guard);
    this._pushEvent(`hold_still(${clamped}s${guard ? ",guard" : ""})`);
    if (say) this._say(String(say), true);
  }

  isHoldingStill() {
    return performance.now() < this.holdStillUntil;
  }

  applyReflexTuning(tuning = {}) {
    if (!tuning || typeof tuning !== "object") return;
    const clamp = (v, lo, hi, fb) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fb;
    };
    this.reflexTuning = {
      crouchPunishBias: clamp(tuning.crouchPunishBias, 0.1, 0.95, this.reflexTuning.crouchPunishBias),
      jumpKickOverSweepBias: clamp(tuning.jumpKickOverSweepBias, 0.05, 0.9, this.reflexTuning.jumpKickOverSweepBias),
      antiAirAggression: clamp(tuning.antiAirAggression, 0.4, 1.8, this.reflexTuning.antiAirAggression),
      specialFrequency: clamp(tuning.specialFrequency, 0.3, 1.9, this.reflexTuning.specialFrequency),
      blockRespectFactor: clamp(tuning.blockRespectFactor, 0.4, 1.6, this.reflexTuning.blockRespectFactor),
      cornerEscapeUrgency: clamp(tuning.cornerEscapeUrgency, 0.1, 0.85, this.reflexTuning.cornerEscapeUrgency),
      rushNoBlockBias: clamp(tuning.rushNoBlockBias, 0.4, 1.8, this.reflexTuning.rushNoBlockBias),
      notes: typeof tuning.notes === "string" ? tuning.notes : this.reflexTuning.notes
    };
    this._pushEvent("reflex_tuned");
  }

  onRoundResult(winner) {
    if (winner === "p1") {
      this.p1WinStreak++;
      this.p2WinStreak = 0;
    } else if (winner === "p2") {
      this.p2WinStreak++;
      this.p1WinStreak = 0;
    }
  }

  _clearMenuTimers() {
    if (this._followTimer) {
      clearTimeout(this._followTimer);
      this._followTimer = null;
    }
    if (this._joinTimer) {
      clearTimeout(this._joinTimer);
      this._joinTimer = null;
    }
    if (this._continueTimer) {
      clearTimeout(this._continueTimer);
      this._continueTimer = null;
    }
    if (this._continueTimer2) {
      clearTimeout(this._continueTimer2);
      this._continueTimer2 = null;
    }
  }

  setFighters({ p1 = null, p2 = null, source = "agent" } = {}) {
    let f1 = null;
    let f2 = null;
    if (p1) {
      f1 = findFighterByQuery(p1, this.romName);
      if (f1) {
        this.p1FighterId = f1.id;
        this.p1Fighter = f1.name;
      } else {
        this.p1Fighter = String(p1);
      }
    }
    if (p2) {
      f2 = findFighterByQuery(p2, this.romName);
      if (f2) {
        this.p2FighterId = f2.id;
        this.p2Fighter = f2.name;
      } else {
        this.p2Fighter = String(p2);
      }
    }
    this.onFightersChange?.({
      p1Id: this.p1FighterId,
      p1Name: this.p1Fighter,
      p2Id: this.p2FighterId,
      p2Name: this.p2Fighter,
      source
    });
  }

  onRomLoaded(system, romName) {
    this._clearMenuTimers();
    this.romName = romName || "";
    this._bootAt = performance.now();
    this._menuState = "WAIT_P1_BROWSE";
    this._p1MenuDirs = 0;
    this._p1MenuConfirms = 0;
    this._lastP1MenuConfirmAt = 0;
    this._p2AutoJoinedAt = 0;
    this.p1WinStreak = 0;
    this.p2WinStreak = 0;
    this.p1ActiveInSession = false;
    this.holdStillUntil = 0;
    this.holdStillGuard = false;
    const roster = getRosterForRom(this.romName);
    if (roster.length > 0 && !roster.some((f) => f.id === this.p1FighterId)) {
      this.p1FighterId = roster[0].id;
      this.p1Fighter = roster[0].name;
    }
    this.p2FighterId = null;
    this.p2Fighter = null;
    this.onFightersChange?.({
      p1Id: this.p1FighterId,
      p1Name: this.p1Fighter,
      p2Id: null,
      p2Name: null,
      source: "rom_loaded"
    });
    this.onArenaEvent?.("rom_loaded", { system, romName });
  }

  // Called on real physical P1 keypresses while OUT_OF_MATCH:
  // 1) The moment P1 starts browsing Character Select (first direction press), P2 immediately taps
  //    2P Start so P2's red cursor appears beside P1 and waits politely!
  // 2) The moment P1 locks in her fighter (confirm after browsing), P2 waits 1.3s (Live Agent override window)
  //    then hops to a fighter and locks in right behind her — and re-arms if still OUT_OF_MATCH (2-on-2 support!).
  onP1MenuAction(action) {
    if (!this.enabled || !this.autoJoinP2) return;
    if (this.lastVision && this.lastVision.phase !== "OUT_OF_MATCH") return;
    const now = performance.now();
    // Ignore early presses during console boot/splash logos
    if (this._bootAt && now - this._bootAt < 5000) return;

    const isDir = action === "UP" || action === "DOWN" || action === "LEFT" || action === "RIGHT";
    const isConfirm =
      action === "START" ||
      action === "LP" ||
      action === "HP" ||
      action === "HK" ||
      action === "LK" ||
      action === "BLK" ||
      action === "RUN";

    if (isDir) {
      this._p1MenuDirs++;
      // Auto-rearm if we previously picked >6s ago and are still on a select screen (e.g. 2-on-2 / back to select)
      if (this._menuState === "PICKED" && now - this._p2AutoJoinedAt > 6000) {
        this._menuState = "WAIT_P1_PICK";
      }
      // Only auto-join P2 on directional browse AFTER P1 has entered Character Select (at least 1 confirm on title/menu,
      // or already returning from a finished match in WAIT_P1_PICK) — prevents P2 hijacking the Main Menu as solo 2P!
      const p1EnteredSelect = this._p1MenuConfirms >= 1 || this._menuState === "WAIT_P1_PICK";
      const needJoin = !this._p2AutoJoinedAt || now - this._p2AutoJoinedAt > 20000;
      if (p1EnteredSelect && needJoin && !this._joinTimer && (this._menuState === "WAIT_P1_BROWSE" || this._menuState === "IDLE" || this._menuState === "WAIT_P1_PICK")) {
        this._menuState = "WAIT_P1_PICK";
        this._joinTimer = setTimeout(async () => {
          this._joinTimer = null;
          if (!this.enabled || !this.autoJoinP2) return;
          if (this.lastVision && this.lastVision.phase !== "OUT_OF_MATCH") return;
          await this.pressStartP2();
          this._p2AutoJoinedAt = performance.now();
          this.onArenaEvent?.("auto_p2_joined", { reason: "p1_browsing_select" });
        }, 320);
      }
      return;
    }

    if (!isConfirm) return;
    if (now - this._lastP1MenuConfirmAt < 450) return;
    this._lastP1MenuConfirmAt = now;
    this._p1MenuConfirms++;

    // Only follow-pick after Player 1 actually browsed with a direction key (prevents false trigger on Title/Intro!),
    // OR if already joined on select screen and confirmed cleanly.
    if (this._p1MenuDirs < 1) return;
    if (!this.autoFollowPick || this._menuState === "FOLLOW_PENDING") return;

    this._menuState = "FOLLOW_PENDING";
    const lockedAt = now;
    const dirsSnapshot = this._p1MenuDirs;
    this._p1MenuDirs = 0;

    this.onArenaEvent?.("p1_fighter_locked", {
      p1MenuDirs: dirsSnapshot,
      p1MenuConfirms: this._p1MenuConfirms
    });

    if (this._followTimer) clearTimeout(this._followTimer);
    this._followTimer = setTimeout(async () => {
      this._followTimer = null;
      if (!this.enabled || !this.autoJoinP2 || !this.autoFollowPick) return;
      if (this._menuState !== "FOLLOW_PENDING") return;
      if (this.lastVision && this.lastVision.phase !== "OUT_OF_MATCH") return;
      // Respect if Live Agent already picked manually during our grace window!
      if (this._agentOverridePickAt > lockedAt) {
        this._menuState = "PICKED";
        return;
      }
      // Ensure P2 has joined Character Select if join hasn't fired recently
      if (!this._p2AutoJoinedAt || performance.now() - this._p2AutoJoinedAt > 20000) {
        await this.pressStartP2();
        this._p2AutoJoinedAt = performance.now();
        await new Promise((r) => setTimeout(r, 420));
        if (this.lastVision && this.lastVision.phase !== "OUT_OF_MATCH") return;
      }
      await this.randomPickFighterP2({ quiet: this.cortexProvider === "agent" });
      this._menuState = "PICKED";
      this._p2AutoJoinedAt = performance.now();
      this.onArenaEvent?.("auto_p2_picked", { mode: "follow_p1" });
    }, 4200);
  }

  setEnabled(flag) {
    this.enabled = Boolean(flag);
    if (!this.enabled) this.releaseAll();
  }

  setDifficulty(diff) {
    if (DIFFICULTY_PROFILES[diff]) this.difficulty = diff;
  }

  setTactic(mode) {
    this.selectedTactic = mode;
    if (mode !== "adaptive") {
      this.activeTactic = mode;
      this.onTacticChange?.(mode);
    }
  }

  setMood(nextMood) {
    if (!MOOD_LABELS.en[nextMood] || this.mood === nextMood) return;
    this.mood = nextMood;
    this.onMoodChange?.(nextMood);
  }

  getActiveGambitSummary() {
    if (!this.activeGambit) return null;
    return {
      id: this.activeGambit.id,
      status: this.activeGambit.status,
      source: this.activeGambit.source,
      note: this.activeGambit.note || null
    };
  }

  armGambit(id, { durationSec, source = "agent", note = "" } = {}) {
    const spec = GAMBIT_CATALOG[id];
    if (!spec) return false;
    const now = performance.now();
    this.activeGambit = {
      id,
      status: "ARMED",
      armedAt: now,
      expiresAt: now + (Number(durationSec) || spec.defaultSec) * 1000,
      triggeredAt: 0,
      startP1Hp: this.lastVision?.p1Hp ?? 100,
      startP2Hp: this.lastVision?.p2Hp ?? 100,
      source,
      note
    };
    this._pushEvent(`gambit_armed(${id})`);
    if (this.mood === "playful") this.setMood("hunter");
    this.onGambitUpdate?.({ type: "armed", gambit: this.getActiveGambitSummary() });
    return true;
  }

  _checkGambitTrigger(v, tel) {
    const g = this.activeGambit;
    if (!g) return null;
    const now = performance.now();

    if (g.status === "ARMED") {
      if (now >= g.expiresAt) {
        this.activeGambit = null;
        this.onGambitUpdate?.({ type: "expired", id: g.id });
        return null;
      }

      const p2Cornered = v.p2X > 0.78 || v.p2X < 0.22;
      let fire = false;
      switch (g.id) {
        case "anti_sweep_punish":
          fire = v.distance !== "far" && (v.p1Motion > 0.22 || (tel?.p1Habits10s?.sweeps || 0) >= 1);
          break;
        case "anti_sweep_jumpkick":
          fire = v.distance === "mid" || (v.distance === "close" && (tel?.p1Habits10s?.sweeps || 0) >= 1);
          break;
        case "punish_no_block":
          fire = v.distance !== "far" && !(tel?.p1BlockingNow);
          break;
        case "bait_uppercut":
          fire = (v.p1Airborne && v.distance !== "far") || (v.distance === "close" && v.p1Motion > 0.25);
          break;
        case "fake_fireball_punish":
          fire = v.distance === "mid" || v.distance === "far";
          break;
        case "corner_escape_mix":
          fire = p2Cornered && v.distance !== "far";
          break;
      }

      if (fire) {
        g.status = "TRIGGERED";
        g.triggeredAt = now;
        g.startP1Hp = v.p1Hp;
        g.startP2Hp = v.p2Hp;
        this._pushEvent(`gambit_triggered(${g.id})`);
        this.onGambitUpdate?.({ type: "triggered", gambit: this.getActiveGambitSummary() });
        return GAMBIT_CATALOG[g.id]?.macro || "uppercut";
      }
    } else if (g.status === "TRIGGERED" && now - g.triggeredAt >= 1150) {
      const dmgDealt = Math.max(0, g.startP1Hp - v.p1Hp);
      const dmgTaken = Math.max(0, g.startP2Hp - v.p2Hp);
      let outcome = "WHIFFED";
      if (dmgDealt >= 5 && dmgDealt >= dmgTaken) {
        outcome = "HIT";
        this.setMood("hype");
      } else if (dmgTaken >= 6 && dmgTaken > dmgDealt) {
        outcome = "PUNISHED";
        this.setMood("tilt");
      }
      const record = {
        id: g.id,
        outcome,
        dmgDealt,
        dmgTaken,
        source: g.source,
        at: Date.now()
      };
      this.gambitHistory.push(record);
      if (this.gambitHistory.length > 10) this.gambitHistory.shift();
      this._pushEvent(`gambit_${outcome.toLowerCase()}(${g.id}:+${dmgDealt}/-${dmgTaken})`);
      this.activeGambit = null;
      this.onGambitUpdate?.({ type: "resolved", result: record });
    }
    return null;
  }

  _maybeAutoArmGambit(v, tel, prof) {
    if (this.activeGambit || this.selectedTactic !== "adaptive") return;
    if (Math.random() > prof.autoGambitChance) return;

    const sweeps10s = tel?.p1Habits10s?.sweeps || 0;
    const jumps10s = tel?.p1Habits10s?.jumps || 0;
    const blockRatio = tel?.p1Stats?.blockRatio ?? 0.25;
    const totalAttacks = (tel?.p1Stats?.punches || 0) + (tel?.p1Stats?.kicks || 0);
    const p2Cornered = v.p2X > 0.80 || v.p2X < 0.20;

    if (p2Cornered) {
      if (Math.random() < Math.min(0.95, (this.reflexTuning.cornerEscapeUrgency || 0.35) * 1.6)) {
        this.armGambit("corner_escape_mix", { durationSec: 8, source: "auto" });
      }
    } else if (sweeps10s >= 2) {
      const pickId = Math.random() < (this.reflexTuning.crouchPunishBias ?? 0.68) ? "anti_sweep_punish" : "anti_sweep_jumpkick";
      this.armGambit(pickId, { durationSec: 10, source: "auto" });
    } else if (jumps10s >= 2) {
      this.armGambit("bait_uppercut", { durationSec: 10, source: "auto" });
    } else if (totalAttacks >= 10 && blockRatio < 0.14 * (this.reflexTuning.rushNoBlockBias || 1.0)) {
      this.armGambit("punish_no_block", { durationSec: 10, source: "auto" });
    } else if (v.distance === "far") {
      this.armGambit("fake_fireball_punish", { durationSec: 9, source: "auto" });
    }
  }

  _actionToRp(action) {
    const map = getActionToRetroPad(this.system, this.romName);
    return map[action] || null;
  }

  _press(action) {
    const rp = this._actionToRp(action);
    if (!rp || this.heldP2.has(rp)) return;
    this.heldP2.add(rp);
    this.onPressP2(rp);
  }

  _release(action) {
    const rp = this._actionToRp(action);
    if (!rp || !this.heldP2.has(rp)) return;
    this.heldP2.delete(rp);
    this.onReleaseP2(rp);
  }

  releaseAll() {
    this.macroToken++;
    this.macroBusy = false;
    for (const rp of Array.from(this.heldP2)) {
      this.onReleaseP2(rp);
    }
    this.heldP2.clear();
  }

  async _wait(ms, token) {
    await new Promise((r) => setTimeout(r, ms));
    return token === this.macroToken;
  }

  async runSequence(steps) {
    this.releaseAll();
    const token = ++this.macroToken;
    this.macroBusy = true;
    try {
      for (const step of steps) {
        if (token !== this.macroToken) return;
        const hold = step.hold || [];
        for (const a of hold) this._press(a);
        const ok = await this._wait(step.ms || 70, token);
        for (const a of hold) this._release(a);
        if (!ok) return;
        if (step.gap) {
          const ok2 = await this._wait(step.gap, token);
          if (!ok2) return;
        }
      }
    } finally {
      if (token === this.macroToken) this.macroBusy = false;
    }
  }

  _dirs(facesLeft) {
    return facesLeft ? { fwd: "LEFT", back: "RIGHT" } : { fwd: "RIGHT", back: "LEFT" };
  }

  async performMacro(move, facesLeft = true) {
    this.lastMove = move;
    const { fwd, back } = this._dirs(facesLeft);
    switch (move) {
      case "uppercut":
        return this.runSequence([
          { hold: ["DOWN"], ms: 50 },
          { hold: ["DOWN", "HP"], ms: 125 }
        ]);
      case "crouch_punish":
        // Crouch block low pokes/sweeps, then explode into immediate uppercut!
        return this.runSequence([
          { hold: ["DOWN", "BLK"], ms: 230, gap: 25 },
          { hold: ["DOWN", "HP"], ms: 130 }
        ]);
      case "sweep":
        return this.runSequence([{ hold: [back, "LK"], ms: 130 }]);
      case "sweep_rush":
        return this.runSequence([
          { hold: [fwd, "RUN"], ms: 160, gap: 20 },
          { hold: [back, "LK"], ms: 130 }
        ]);
      case "roundhouse":
        return this.runSequence([{ hold: [back, "HK"], ms: 130 }]);
      case "poke_lp":
        return this.runSequence([{ hold: ["LP"], ms: 90 }]);
      case "poke_lk":
        return this.runSequence([{ hold: ["LK"], ms: 100 }]);
      case "throw":
        return this.runSequence([{ hold: [fwd, "LP"], ms: 115 }]);
      case "combo":
        return this.runSequence([
          { hold: ["HP"], ms: 80, gap: 40 },
          { hold: ["HP"], ms: 80, gap: 40 },
          { hold: ["LK"], ms: 90, gap: 45 },
          { hold: [back, "HK"], ms: 120 }
        ]);
      case "run_in_combo":
        // Classic MK3 dash-in dial-a-combo (punishes low-block opponents hard!)
        return this.runSequence([
          { hold: [fwd, "RUN"], ms: 175, gap: 20 },
          { hold: ["HP"], ms: 78, gap: 38 },
          { hold: ["HP"], ms: 78, gap: 38 },
          { hold: ["LK"], ms: 88, gap: 42 },
          { hold: [back, "HK"], ms: 120 }
        ]);
      case "jump_kick":
        return this.runSequence([
          { hold: ["UP", fwd], ms: 150 },
          { hold: [fwd, "HK"], ms: 145 }
        ]);
      case "jumpkick_sweep":
        // Hop clean over a sweep into jump kick + immediate low sweep follow-up
        return this.runSequence([
          { hold: ["UP", fwd], ms: 145 },
          { hold: [fwd, "HK"], ms: 135, gap: 70 },
          { hold: [back, "LK"], ms: 130 }
        ]);
      case "jump_back":
        return this.runSequence([{ hold: ["UP", back], ms: 195 }]);
      case "projectile_bf":
        return this.runSequence([
          { hold: [back], ms: 60, gap: 20 },
          { hold: [fwd], ms: 60, gap: 20 },
          { hold: ["LP"], ms: 95 }
        ]);
      case "projectile_df":
        return this.runSequence([
          { hold: ["DOWN"], ms: 58, gap: 18 },
          { hold: [fwd], ms: 58, gap: 18 },
          { hold: ["LP"], ms: 95 }
        ]);
      case "fake_fireball_block":
        // Toss projectile to bait a jump/teleport, then snap guard + uppercut counter
        return this.runSequence([
          { hold: ["DOWN"], ms: 55, gap: 18 },
          { hold: [fwd], ms: 55, gap: 18 },
          { hold: ["LP"], ms: 90, gap: 35 },
          { hold: ["BLK"], ms: 340, gap: 25 },
          { hold: ["DOWN", "HP"], ms: 120 }
        ]);
      case "teleport":
        return this.runSequence([
          { hold: ["DOWN"], ms: 60, gap: 20 },
          { hold: ["UP"], ms: 95 }
        ]);
      case "corner_escape":
        // Brief guard, then jump over opponent out of the corner + kick
        return this.runSequence([
          { hold: ["BLK"], ms: 160, gap: 20 },
          { hold: ["UP", fwd], ms: 180 },
          { hold: [fwd, "HK"], ms: 130 }
        ]);
      case "block":
        return this.runSequence([{ hold: ["BLK"], ms: 260 }]);
      case "crouch_block":
        return this.runSequence([{ hold: ["DOWN", "BLK"], ms: 270 }]);
      case "advance":
        return this.runSequence([{ hold: [fwd], ms: 220 }]);
      case "run_in":
        return this.runSequence([{ hold: [fwd, "RUN"], ms: 230 }]);
      case "retreat":
        return this.runSequence([{ hold: [back], ms: 200 }]);
      case "taunt":
        return this.runSequence([
          { hold: ["DOWN"], ms: 70, gap: 55 },
          { hold: ["DOWN"], ms: 70 }
        ]);
      default:
        return this.runSequence([{ hold: ["LP"], ms: 90 }]);
    }
  }

  async pressStartP2() {
    await this.runSequence([{ hold: ["START"], ms: 160 }]);
  }

  async _runRelativeSteps(steps, facesLeft = true) {
    if (!Array.isArray(steps) || !steps.length) return false;
    const { fwd, back } = this._dirs(facesLeft);
    const resolvedSteps = steps.map((s) => ({
      ...s,
      hold: (s.hold || []).map((t) => (t === "FWD" ? fwd : t === "BACK" ? back : t))
    }));
    await this.runSequence(resolvedSteps);
    return true;
  }

  _resolveSpecialSpec(moveId) {
    if (!moveId) return null;
    if (SPECIAL_MOVES[moveId]) {
      const s = SPECIAL_MOVES[moveId];
      return { id: moveId, en: s.en, ru: s.ru, input: s.input, steps: s.steps };
    }
    const found = findMoveByIdOrKey(moveId, this.p2FighterId || this.p1FighterId, this.romName);
    if (found?.move?.steps) {
      return {
        id: found.move.key,
        en: `${found.fighter.name} ${found.move.nameEn}`,
        ru: `${found.move.nameRu} (${found.fighter.ru})`,
        input: found.move.input,
        steps: found.move.steps
      };
    }
    return null;
  }

  // Honest 2P fighter move lookup: draws Player 2's autonomous combat specials directly from p2Fighter's movelist!
  _pickHonestP2SpecialKey() {
    if (!this.p2FighterId) return null;
    const fighter = findFighterByQuery(this.p2FighterId, this.romName);
    if (!fighter) return null;
    const runnable = (fighter.specials || []).filter((m) => Array.isArray(m.steps) && m.steps.length > 0);
    if (!runnable.length) return null;
    return pick(runnable).key;
  }

  async performSpecial(moveId, facesLeft = true) {
    const spec = this._resolveSpecialSpec(moveId);
    if (!spec || !spec.steps) return false;
    this.lastMove = `special:${spec.id}`;
    return this._runRelativeSteps(spec.steps, facesLeft);
  }

  // Show-and-Teach ("Sensei Mode"): steps back cleanly, announces the exact move in Player 1's own keybinds,
  // demonstrates it live on screen, and gives a brief sporting window for Player 1 to try repeating it!
  async showAndTeachMove({ id, say = "", repeat = 1, pauseAfterMs = 2400 } = {}) {
    const spec = this._resolveSpecialSpec(id);
    if (!spec) return false;
    const facesLeft = this.lastVision?.p2FacesLeft ?? true;
    const p1Labels = this.getP1KeyLabels?.() || null;
    const gameMode = isTekkenRom(this.romName) ? "tekken" : "mk";
    const moveName = this.lang === "ru" ? spec.ru : spec.en;
    const formattedKeys = formatMoveForPlayer(spec.input, p1Labels, { isP1: true, gameMode });

    const announcement = say
      ? `${say} [${formattedKeys}]`
      : this.lang === "ru"
      ? `🎓 Смотри, ${this.playerName}: ${moveName} — на твоей клаве это [${formattedKeys}]! Показываю...`
      : `🎓 Watch this, ${this.playerName}: ${moveName} — press [${formattedKeys}]! Showing now...`;

    this._say(announcement, true);
    this.teachingPauseUntil = performance.now() + 1400 + Math.max(800, Number(pauseAfterMs) || 2400);

    // Step back slightly if right in P1's face so the special animation is clearly visible
    if (this.lastVision?.distance === "close") {
      await this.performMacro("retreat", facesLeft);
    }
    await new Promise((r) => setTimeout(r, 850));

    const reps = Math.min(2, Math.max(1, Number(repeat) || 1));
    for (let i = 0; i < reps; i++) {
      await this.performSpecial(spec.id, this.lastVision?.p2FacesLeft ?? facesLeft);
      if (i + 1 < reps) await new Promise((r) => setTimeout(r, 420));
    }

    this.teachingPauseUntil = performance.now() + Math.max(800, Number(pauseAfterMs) || 2400);
    this._pushEvent(`show_move(${spec.id})`);
    this.onArenaEvent?.("show_move_done", { id: spec.id, moveName, keys: formattedKeys });
    return true;
  }

  async randomPickFighterP2({ quiet = false } = {}) {
    const steps = [];
    const hops = 3 + Math.floor(Math.random() * 6);
    const dirs = ["LEFT", "RIGHT", "UP", "DOWN"];
    for (let i = 0; i < hops; i++) {
      steps.push({ hold: [pick(dirs)], ms: 120, gap: 90 });
    }
    // Confirm with both LP (Sega A / PS1 X) and START for universal fighter-select support
    steps.push({ hold: ["LP"], ms: 140, gap: 60 });
    steps.push({ hold: ["START"], ms: 160 });
    await this.runSequence(steps);
    if (!quiet) {
      const msg =
        this.lang === "ru"
          ? `${this.partnerName} выбрал бойца — погнали на арену, ${this.playerName}!`
          : `${this.partnerName} locked in a fighter — let's brawl, ${this.playerName}!`;
      this._say(msg, true);
    }
  }

  _sayBanter(bucket, force = false) {
    // In Live Agent mode, NEVER emit canned JS templates — only real AI remarks via Local Bridge!
    if (this.cortexProvider === "agent") return;
    const langSet = BANTER[this.lang] || BANTER.en;
    const personaSet = langSet[this.persona] || langSet.playful;
    const list = personaSet[bucket] || langSet.playful[bucket] || [];
    if (!list.length) return;
    const text = pick(list)
      .replaceAll("{p1}", this.playerName)
      .replaceAll("{p2}", this.partnerName);
    this._say(text, force);
  }

  _say(text, force = false) {
    const now = performance.now();
    if (!force && now - this.lastQuipAt < 4800) return;
    this.lastQuipAt = now;
    this.onQuip?.(text);
  }

  _pushEvent(ev) {
    this.recentEvents.push(ev);
    if (this.recentEvents.length > 10) this.recentEvents.shift();
  }

  tick(vision, prevTelemetry = null, p1ActiveInSession = true) {
    this.lastVision = vision;
    this.p1ActiveInSession = Boolean(p1ActiveInSession);
    if (prevTelemetry) this.lastTelemetry = prevTelemetry;
    const now = performance.now();

    // Never interfere with Attract-Mode CPU-vs-CPU demos before Player 1 has touched a single control!
    if (!this.p1ActiveInSession) {
      if (this.wasInMatch) {
        this.wasInMatch = false;
        this.activeGambit = null;
        this.releaseAll();
      }
      return;
    }

    if (!vision.inMatch) {
      if (this.wasInMatch && vision.phase === "OUT_OF_MATCH") {
        this.wasInMatch = false;
        this.activeGambit = null;
        this.releaseAll();

        // Post-match Auto-Continue & Follow-Pick: safe double-pulse at 3.2s + 5.8s
        // (covers both quick victories and longer Fatality/victory poses before PRESS START TO KONTINUE).
        // Pulse #2 skips cleanly if P1 already started browsing Character Select or a match started!
        if (this.enabled && this.autoJoinP2) {
          this._clearMenuTimers();
          this._menuState = "POST_MATCH_CONTINUE";
          this._p1MenuDirs = 0;
          this._p1MenuConfirms = 0;
          this._continueTimer = setTimeout(async () => {
            this._continueTimer = null;
            if (!this.enabled || !this.autoJoinP2) return;
            if (this.lastVision && this.lastVision.phase !== "OUT_OF_MATCH") return;
            await this.pressStartP2();
            this._p2AutoJoinedAt = performance.now();
            this._menuState = "WAIT_P1_PICK";
            this.onArenaEvent?.("auto_p2_continue", { pulse: 1, phase: "OUT_OF_MATCH" });
          }, 3200);
          this._continueTimer2 = setTimeout(async () => {
            this._continueTimer2 = null;
            if (!this.enabled || !this.autoJoinP2) return;
            if (this.lastVision && this.lastVision.phase !== "OUT_OF_MATCH") return;
            if (this._p1MenuDirs > 0 || this._menuState === "FOLLOW_PENDING" || this._menuState === "PICKED") return;
            await this.pressStartP2();
            this._p2AutoJoinedAt = performance.now();
            this._menuState = "WAIT_P1_PICK";
            this.onArenaEvent?.("auto_p2_continue", { pulse: 2, phase: "OUT_OF_MATCH" });
          }, 5800);
        }
      }
      return;
    }

    if (!this.wasInMatch || vision.roundReset) {
      this._clearMenuTimers();
      this._menuState = "IDLE";
      this.wasInMatch = true;
      this.recentJumps = 0;
      this.consecutiveHitsTaken = 0;
      this.consecutiveHitsLanded = 0;
      this._pushEvent(vision.roundReset ? "round_reset" : "match_start");
      if (!vision.roundReset) this._sayBanter("matchStart", true);
    }

    if (vision.p1Airborne) this.recentJumps = Math.min(20, this.recentJumps + 1);
    if (vision.p2DeltaHp <= -4) {
      this.consecutiveHitsTaken++;
      this.consecutiveHitsLanded = 0;
      this._pushEvent(`p2_hit(${vision.p2DeltaHp})`);
      if (vision.p2Hp <= 25 && vision.p1Hp <= 35) this.setMood("respect");
      else if (this.consecutiveHitsTaken >= 3) this.setMood("tilt");

      if (vision.p2Hp <= 25) this._sayBanter("partnerLow");
      else if (Math.random() < 0.45) this._sayBanter("partnerHit");
    }
    if (vision.p1DeltaHp <= -4) {
      this.consecutiveHitsLanded++;
      this.consecutiveHitsTaken = 0;
      this._pushEvent(`p1_hit(${vision.p1DeltaHp})`);
      if (this.consecutiveHitsLanded >= 3) this.setMood("hype");
      else if (vision.p1Hp <= 25 && vision.p2Hp <= 30) this.setMood("respect");

      if (vision.p1Hp <= 25) this._sayBanter("playerLow");
      else if (Math.random() < 0.35) this._sayBanter("playerHit");
    }

    if (now >= this.nextCortexAt) {
      this.nextCortexAt = now + 5500;
      this._runCortex(vision);
    }

    if (!this.enabled || this.macroBusy || now < this.nextThinkAt) return;
    if (now < this.teachingPauseUntil) return;
    if (now < this.holdStillUntil) {
      if (this.holdStillGuard) this._press("BLK");
      else this._release("BLK");
      return;
    } else if (this.holdStillGuard) {
      this.holdStillGuard = false;
      this._release("BLK");
    }
    if (vision.p1Hp <= 0 || vision.p2Hp <= 0) return;

    const baseProf = DIFFICULTY_PROFILES[this.difficulty] || DIFFICULTY_PROFILES.kitten;
    let prof = baseProf;
    let flowSpeedMul = 1.0;

    // Dynamic Sporting Flow: naturally alternates between predator claws-out and sporting comebacks!
    if (this.flowMode === "predator") {
      prof = DIFFICULTY_PROFILES.fierce;
      flowSpeedMul = 0.92;
    } else if (this.flowMode === "mentor") {
      prof = {
        ...baseProf,
        blockChance: Math.min(0.45, baseProf.blockChance),
        comboChance: baseProf.comboChance * 0.55,
        idleChance: Math.max(0.22, baseProf.idleChance)
      };
      flowSpeedMul = 1.42;
    } else if (this.flowMode === "sport") {
      if (this.p1WinStreak >= 2) {
        // Player 1 is on a hot streak -> Tiger puts claws out to challenge her!
        prof = {
          ...baseProf,
          blockChance: Math.min(0.62, baseProf.blockChance + 0.16),
          antiAirChance: Math.min(0.65, baseProf.antiAirChance + 0.16),
          comboChance: Math.min(0.62, baseProf.comboChance + 0.2),
          autoGambitChance: Math.min(0.55, baseProf.autoGambitChance + 0.18),
          idleChance: Math.max(0.02, baseProf.idleChance * 0.4)
        };
        flowSpeedMul = 0.80;
      } else if (this.p2WinStreak >= 2 || (vision.p1Hp <= 26 && vision.p2Hp >= 64)) {
        // Sporting breathing room: stay active & lively, never freeze, just leave fair windows!
        prof = {
          ...baseProf,
          blockChance: Math.max(0.14, baseProf.blockChance * 0.65),
          comboChance: baseProf.comboChance * 0.65,
          idleChance: Math.min(0.24, baseProf.idleChance + 0.11)
        };
        flowSpeedMul = 1.32;
      }
    }

    // Slight adrenaline boost when tilted/hyped (still strictly humane!)
    const moodSpeedup = this.mood === "tilt" || this.mood === "hype" ? 0.88 : 1.0;
    const delay = (prof.minDelayMs + Math.random() * (prof.maxDelayMs - prof.minDelayMs)) * moodSpeedup * flowSpeedMul;
    this.nextThinkAt = now + delay;

    // 1. Check armed Gambit Engine first!
    const gambitMacro = this._checkGambitTrigger(vision, this.lastTelemetry);
    if (gambitMacro) {
      this.performMacro(gambitMacro, vision.p2FacesLeft);
      return;
    }

    // 2. Opportunistically arm an honest pattern-based gambit on balanced/fierce
    this._maybeAutoArmGambit(vision, this.lastTelemetry, prof);

    if (Math.random() < prof.idleChance) return;

    const move = this._chooseReflexMove(vision, prof, this.lastTelemetry);
    if (move && move.startsWith("special:")) {
      this.performSpecial(move.slice("special:".length), vision.p2FacesLeft);
    } else if (move) {
      this.performMacro(move, vision.p2FacesLeft);
    }
  }

  _chooseReflexMove(v, prof, tel) {
    const tactic = this.selectedTactic === "adaptive" ? this.activeTactic : this.selectedTactic;
    const sweeps10s = tel?.p1Habits10s?.sweeps || 0;
    const blockRatio = tel?.p1Stats?.blockRatio ?? 0.25;
    const p1LowBlockHabit = ((tel?.p1Stats?.punches || 0) + (tel?.p1Stats?.kicks || 0)) >= 8 && blockRatio < 0.14;

    const rt = this.reflexTuning;
    const effAntiAir = Math.min(0.92, prof.antiAirChance * (rt.antiAirAggression || 1.0));
    const effBlock = Math.min(0.82, prof.blockChance * (rt.blockRespectFactor || 1.0));
    const effSpecial = Math.min(0.88, prof.specialChance * (rt.specialFrequency || 1.0));

    // Anti-air reaction
    if (v.p1Airborne && v.distance !== "far") {
      if (Math.random() < (tactic === "anti_air" ? Math.min(0.92, effAntiAir + 0.22) : effAntiAir)) {
        return Math.random() < 0.72 ? "uppercut" : "roundhouse";
      }
      if (Math.random() < effBlock) return "block";
    }

    // Corner escape priority if P2 is backed into the edge
    const p2Cornered = v.p2X > 0.82 || v.p2X < 0.18;
    if (p2Cornered && v.distance === "close" && Math.random() < (rt.cornerEscapeUrgency || 0.35)) {
      return Math.random() < 0.65 ? "corner_escape" : "uppercut";
    }

    if (v.distance === "close") {
      if (tactic === "defensive" && Math.random() < 0.55) {
        return sweeps10s >= 2 ? "crouch_punish" : "crouch_block";
      }
      // Honest adaptation: if opponent has been sweeping in the last 10s, crouch-block & uppercut!
      if (sweeps10s >= 2 && Math.random() < effBlock) {
        return Math.random() < (rt.crouchPunishBias ?? 0.68) ? "crouch_punish" : "jumpkick_sweep";
      }
      if (v.p1Motion > 0.35 && Math.random() < effBlock) {
        return Math.random() < 0.55 ? "crouch_block" : "block";
      }
      const r = Math.random();
      if (tactic === "playful" && r < 0.16) return "retreat";
      if ((p1LowBlockHabit || tactic === "aggro") && r < Math.min(0.9, prof.comboChance * (rt.rushNoBlockBias || 1.0))) {
        return Math.random() < 0.65 ? "combo" : "uppercut";
      }
      if (r < 0.24) return "sweep";
      if (r < 0.44) return "uppercut";
      if (r < 0.62) return "combo";
      if (r < 0.78) return "poke_lp";
      if (r < 0.90) return "throw";
      return "roundhouse";
    }

    if (v.distance === "mid") {
      const r = Math.random();
      if (tactic === "zoner") {
        if (r < 0.42) return Math.random() < 0.55 ? "projectile_bf" : "fake_fireball_block";
        if (r < 0.65) return "retreat";
        return "sweep";
      }
      if (tactic === "aggro" || p1LowBlockHabit) {
        if (r < 0.36) return "run_in_combo";
        if (r < 0.62) return sweeps10s >= 1 ? "jumpkick_sweep" : "jump_kick";
        if (r < 0.84) return "sweep_rush";
        return "run_in";
      }
      if (tactic === "defensive") {
        if (r < 0.40) return sweeps10s >= 1 ? "crouch_punish" : "block";
        if (r < 0.68) return "retreat";
        return "sweep";
      }
      if (r < effSpecial * 0.75) {
        const honestKey = this._pickHonestP2SpecialKey();
        if (honestKey) return `special:${honestKey}`;
        return pick(["projectile_bf", "projectile_df", "teleport"]);
      }
      if (r < 0.48) return "sweep_rush";
      if (r < 0.72) return "jumpkick_sweep";
      if (r < 0.90) return "run_in_combo";
      return this.difficulty === "kitten" ? "taunt" : "advance";
    }

    // Far range: close the gap or zone purposefully
    const r = Math.random();
    if (tactic === "zoner") {
      const honestKey = this._pickHonestP2SpecialKey();
      if (honestKey && Math.random() < 0.65) return `special:${honestKey}`;
      return pick(["projectile_bf", "projectile_df", "fake_fireball_block"]);
    }
    if (r < effSpecial * 0.65) {
      const honestKey = this._pickHonestP2SpecialKey();
      if (honestKey) return `special:${honestKey}`;
      return pick(["projectile_bf", "projectile_df", "teleport"]);
    }
    if (r < 0.72) return this.difficulty === "fierce" || tactic === "aggro" ? "run_in" : "advance";
    return "jump_kick";
  }

  async _runCortex(vision) {
    const jumpRate = this.recentJumps;
    this.recentJumps = Math.floor(this.recentJumps * 0.4);
    const tel = this.lastTelemetry;

    let nextTactic = this.activeTactic;
    if (this.selectedTactic === "adaptive") {
      const p1Sweeps = tel?.p1Habits10s?.sweeps || 0;
      const p1BlockRatio = tel?.p1Stats?.blockRatio ?? 0.25;
      if (jumpRate >= 4 || (tel?.p1Habits10s?.jumps || 0) >= 3) {
        nextTactic = "anti_air";
        this._sayBanter("jumpSpam");
      } else if (this.difficulty === "kitten" && vision.p2Hp - vision.p1Hp > 28) {
        nextTactic = "playful";
      } else if (vision.p2Hp < 34 || p1BlockRatio < 0.14) {
        nextTactic = "aggro";
      } else if (p1Sweeps >= 3) {
        nextTactic = "defensive";
      } else if (vision.distance === "far") {
        nextTactic = Math.random() < 0.45 ? "zoner" : "aggro";
      } else {
        nextTactic = pick(["aggro", "playful", "zoner", "defensive"]);
      }
    } else {
      nextTactic = this.selectedTactic;
    }

    if (this.cortexProvider === "agent") {
      this.onCortexMode?.("LIVE AGENT");
      if (nextTactic !== this.activeTactic) {
        this.activeTactic = nextTactic;
        this.onTacticChange?.(nextTactic);
      }
      return;
    }

    if (this.cortexProvider !== "local") {
      try {
        const personaDesc = this.customPrompt
          ? `${PERSONA_PROMPTS[this.persona] || ""}; ${this.customPrompt}`
          : PERSONA_PROMPTS[this.persona] || PERSONA_PROMPTS.playful;

        const resp = await fetch("/api/partner/cortex", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            provider: this.cortexProvider,
            apiKey: this.apiKey || undefined,
            customEndpoint: this.customEndpoint || undefined,
            customModel: this.customModel || undefined,
            model: this.cortexProvider === "gemini" ? this.customModel || undefined : undefined,
            lang: this.lang,
            system: this.system,
            partnerName: this.partnerName,
            playerName: this.playerName,
            persona: personaDesc,
            fighter: this.p1Fighter,
            p1Hp: vision.p1Hp,
            p2Hp: vision.p2Hp,
            distance: vision.distance,
            jumpRate,
            difficulty: this.difficulty,
            mood: this.mood,
            p1Stats: tel?.p1Stats || null,
            p1Habits10s: tel?.p1Habits10s || null,
            event: this.recentEvents.at(-1) || "tick"
          })
        });
        if (resp.ok) {
          const data = await resp.json();
          if (data.mode === "cloud") {
            this.onCortexMode?.(data.label || "CLOUD CORTEX");
            if (this.selectedTactic === "adaptive" && TACTIC_LABELS.en[data.tactic]) {
              nextTactic = data.tactic;
            }
            if (data.gambit && GAMBIT_CATALOG[data.gambit]) {
              this.armGambit(data.gambit, { source: "cortex" });
            }
            if (data.taunt) this._say(data.taunt);
          } else {
            this.onCortexMode?.("LOCAL CORTEX");
          }
        }
      } catch {
        this.onCortexMode?.("LOCAL CORTEX");
      }
    } else {
      this.onCortexMode?.("LOCAL CORTEX");
    }

    if (nextTactic !== this.activeTactic) {
      this.activeTactic = nextTactic;
      this.onTacticChange?.(nextTactic);
    }
  }

  async handleRemoteCommand(cmd) {
    if (!cmd || !cmd.type) return;
    switch (cmd.type) {
      case "say":
        if (cmd.text) this._say(String(cmd.text), true);
        break;
      case "tactic":
        if (cmd.difficulty) this.setDifficulty(cmd.difficulty);
        if (cmd.mode && TACTIC_LABELS.en[cmd.mode]) {
          this.setTactic(cmd.mode);
          this.onTacticChange?.(cmd.mode);
        }
        if (cmd.mood) this.setMood(cmd.mood);
        break;
      case "set_gambit":
      case "gambit":
        if (cmd.id && GAMBIT_CATALOG[cmd.id]) {
          this.armGambit(cmd.id, {
            durationSec: cmd.durationSec,
            source: "agent",
            note: cmd.note || ""
          });
          if (cmd.taunt) this._say(String(cmd.taunt), true);
        }
        break;
      case "set_mood":
        if (cmd.mood) this.setMood(cmd.mood);
        break;
      case "ai_toggle":
        this.setEnabled(Boolean(cmd.enabled));
        break;
      case "macro":
        if (cmd.move) await this.performMacro(cmd.move, this.lastVision?.p2FacesLeft ?? true);
        break;
      case "press":
        if (Array.isArray(cmd.buttons) && cmd.buttons.length > 0) {
          const duration = Math.min(1200, Math.max(40, Number(cmd.durationMs) || 120));
          for (const b of cmd.buttons) this.onPressP2(b);
          await new Promise((r) => setTimeout(r, duration));
          for (const b of cmd.buttons) this.onReleaseP2(b);
        }
        break;
      case "p2_start":
        await this.pressStartP2();
        this._p2AutoJoinedAt = performance.now();
        break;
      case "p2_pick":
        this._agentOverridePickAt = performance.now();
        if (this._followTimer) {
          clearTimeout(this._followTimer);
          this._followTimer = null;
        }
        await this.randomPickFighterP2({ quiet: Boolean(cmd.quiet) || this.cortexProvider === "agent" });
        this._menuState = "PICKED";
        break;
      case "p2_steps":
        if (Array.isArray(cmd.steps) && cmd.steps.length > 0) {
          this._agentOverridePickAt = performance.now();
          if (this._followTimer) {
            clearTimeout(this._followTimer);
            this._followTimer = null;
          }
          await this.runSequence(cmd.steps);
          if (this.lastVision?.phase === "OUT_OF_MATCH") this._menuState = "PICKED";
        }
        break;
      case "claim_p2":
        this.setEnabled(true);
        if (cmd.autoJoinP2 !== undefined) this.autoJoinP2 = Boolean(cmd.autoJoinP2);
        else this.autoJoinP2 = true;
        if (cmd.autoFollow !== undefined) this.autoFollowPick = Boolean(cmd.autoFollow);
        else this.autoFollowPick = true;
        if (cmd.flow) this.setFlowMode(cmd.flow);
        // Only tap 2P Start immediately if explicitly requested AND past console boot intro (>14s)
        if (
          cmd.pressStart === true &&
          (!this.lastVision || this.lastVision.phase === "OUT_OF_MATCH") &&
          (!this._bootAt || performance.now() - this._bootAt > 14000)
        ) {
          await this.pressStartP2();
          this._p2AutoJoinedAt = performance.now();
        }
        if (!this.lastVision || this.lastVision.phase === "OUT_OF_MATCH") {
          this._menuState = "WAIT_P1_BROWSE";
          this._p1MenuDirs = 0;
          this._p1MenuConfirms = 0;
        }
        if (cmd.say) this._say(String(cmd.say), true);
        this.onArenaEvent?.("p2_claimed", { autoJoinP2: this.autoJoinP2, autoFollowPick: this.autoFollowPick });
        break;
      case "set_flow":
        if (cmd.mode) this.setFlowMode(cmd.mode);
        if (cmd.say) this._say(String(cmd.say), true);
        break;
      case "special":
        if (cmd.id) {
          await this.performSpecial(cmd.id, this.lastVision?.p2FacesLeft ?? true);
          if (cmd.say) this._say(String(cmd.say), true);
        }
        break;
      case "set_fighters":
        this.setFighters({ p1: cmd.p1 || null, p2: cmd.p2 || null, source: "agent" });
        if (cmd.say) this._say(String(cmd.say), true);
        break;
      case "hold_still":
        this.setHoldStill({
          durationSec: cmd.durationSec !== undefined ? cmd.durationSec : 12,
          guard: Boolean(cmd.guard),
          say: cmd.say || ""
        });
        break;
      case "tune_reflex":
        if (cmd.tuning) this.applyReflexTuning(cmd.tuning);
        if (cmd.say) this._say(String(cmd.say), true);
        break;
      case "show_move":
        if (cmd.id) {
          await this.showAndTeachMove({
            id: cmd.id,
            say: cmd.say || "",
            repeat: cmd.repeat || 1,
            pauseAfterMs: cmd.pauseAfterMs || 2400
          });
        }
        break;
    }
  }
}
