// Two-Contour AI Partner Brain for Retro AI Arena (Sega MD + PlayStation 1)
// Contour 1: Cerebellum (Reflex + 6-Button Combo Sequencer + Gambit Rules Engine with humane reaction latency)
// Contour 2: Cortex (Adaptive Strategy + Live Agent Bridge + Optional Official Gemini 3.8 / Local Ollama)

import { CONSOLES } from "./consoles.js";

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
    playful: "ИГРИВЫЙ",
    aggro: "ПРЕССИНГ",
    zoner: "ЗОНИНГ",
    anti_air: "ОХОТА НА ПРЫЖКИ",
    defensive: "ОБОРОНА"
  }
};

export const MOOD_LABELS = {
  en: {
    playful: "😼 Playful",
    hunter: "🐯 Hunting",
    hype: "🔥 Hyped",
    tilt: "😤 Fired Up",
    respect: "👏 Respect"
  },
  ru: {
    playful: "😼 Игривый",
    hunter: "🐯 На охоте",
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
  constructor({ onPressP2, onReleaseP2, onQuip, onTacticChange, onCortexMode, onMoodChange, onGambitUpdate }) {
    this.onPressP2 = onPressP2;
    this.onReleaseP2 = onReleaseP2;
    this.onQuip = onQuip;
    this.onTacticChange = onTacticChange;
    this.onCortexMode = onCortexMode;
    this.onMoodChange = onMoodChange;
    this.onGambitUpdate = onGambitUpdate;

    this.enabled = true;
    this.system = "md";
    this.lang = "en";
    this.playerName = "Player 1";
    this.partnerName = "Partner AI";
    this.persona = "playful";
    this.customPrompt = "";
    this.difficulty = "kitten";
    this.selectedTactic = "adaptive";
    this.activeTactic = "playful";
    this.p1Fighter = "Kung Lao";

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
      this.armGambit("corner_escape_mix", { durationSec: 8, source: "auto" });
    } else if (sweeps10s >= 2) {
      const pickId = Math.random() < 0.6 ? "anti_sweep_punish" : "anti_sweep_jumpkick";
      this.armGambit(pickId, { durationSec: 10, source: "auto" });
    } else if (jumps10s >= 2) {
      this.armGambit("bait_uppercut", { durationSec: 10, source: "auto" });
    } else if (totalAttacks >= 10 && blockRatio < 0.14) {
      this.armGambit("punish_no_block", { durationSec: 10, source: "auto" });
    } else if (v.distance === "far") {
      this.armGambit("fake_fireball_punish", { durationSec: 9, source: "auto" });
    }
  }

  _actionToRp(action) {
    const sys = CONSOLES[this.system] || CONSOLES.md;
    return sys.actionToRetroPad[action] || null;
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

  async randomPickFighterP2() {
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
    const msg =
      this.lang === "ru"
        ? `${this.partnerName} выбрал бойца — погнали на арену, ${this.playerName}!`
        : `${this.partnerName} locked in a fighter — let's brawl, ${this.playerName}!`;
    this._say(msg, true);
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

  tick(vision, prevTelemetry = null) {
    this.lastVision = vision;
    if (prevTelemetry) this.lastTelemetry = prevTelemetry;
    const now = performance.now();

    if (!vision.inMatch) {
      if (this.wasInMatch && vision.phase === "OUT_OF_MATCH") {
        this.wasInMatch = false;
        this.activeGambit = null;
        this.releaseAll();
      }
      return;
    }

    if (!this.wasInMatch || vision.roundReset) {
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
    if (vision.p1Hp <= 0 || vision.p2Hp <= 0) return;

    const prof = DIFFICULTY_PROFILES[this.difficulty] || DIFFICULTY_PROFILES.kitten;
    // Slight adrenaline boost when tilted/hyped on fierce (still strictly humane!)
    const moodSpeedup = this.mood === "tilt" || this.mood === "hype" ? 0.88 : 1.0;
    const delay = (prof.minDelayMs + Math.random() * (prof.maxDelayMs - prof.minDelayMs)) * moodSpeedup;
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
    if (move) this.performMacro(move, vision.p2FacesLeft);
  }

  _chooseReflexMove(v, prof, tel) {
    const tactic = this.selectedTactic === "adaptive" ? this.activeTactic : this.selectedTactic;
    const sweeps10s = tel?.p1Habits10s?.sweeps || 0;
    const blockRatio = tel?.p1Stats?.blockRatio ?? 0.25;
    const p1LowBlockHabit = ((tel?.p1Stats?.punches || 0) + (tel?.p1Stats?.kicks || 0)) >= 8 && blockRatio < 0.14;

    // Anti-air reaction
    if (v.p1Airborne && v.distance !== "far") {
      if (Math.random() < (tactic === "anti_air" ? Math.min(0.85, prof.antiAirChance + 0.25) : prof.antiAirChance)) {
        return Math.random() < 0.72 ? "uppercut" : "roundhouse";
      }
      if (Math.random() < prof.blockChance) return "block";
    }

    // Corner escape priority if P2 is backed into the edge
    const p2Cornered = v.p2X > 0.82 || v.p2X < 0.18;
    if (p2Cornered && v.distance === "close" && Math.random() < 0.35) {
      return Math.random() < 0.65 ? "corner_escape" : "uppercut";
    }

    if (v.distance === "close") {
      if (tactic === "defensive" && Math.random() < 0.55) {
        return sweeps10s >= 2 ? "crouch_punish" : "crouch_block";
      }
      // Honest adaptation: if opponent has been sweeping in the last 10s, crouch-block & uppercut!
      if (sweeps10s >= 2 && Math.random() < prof.blockChance) {
        return Math.random() < 0.68 ? "crouch_punish" : "jumpkick_sweep";
      }
      if (v.p1Motion > 0.35 && Math.random() < prof.blockChance) {
        return Math.random() < 0.55 ? "crouch_block" : "block";
      }
      const r = Math.random();
      if (tactic === "playful" && r < 0.16) return "retreat";
      if ((p1LowBlockHabit || tactic === "aggro") && r < prof.comboChance) {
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
      if (r < prof.specialChance * 0.75) return pick(["projectile_bf", "projectile_df", "teleport"]);
      if (r < 0.48) return "sweep_rush";
      if (r < 0.72) return "jumpkick_sweep";
      if (r < 0.90) return "run_in_combo";
      return this.difficulty === "kitten" ? "taunt" : "advance";
    }

    // Far range: close the gap or zone purposefully
    const r = Math.random();
    if (tactic === "zoner") {
      return pick(["projectile_bf", "projectile_df", "fake_fireball_block"]);
    }
    if (r < prof.specialChance * 0.65) {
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
        break;
      case "p2_pick":
        await this.randomPickFighterP2();
        break;
      case "p2_steps":
        if (Array.isArray(cmd.steps) && cmd.steps.length > 0) {
          await this.runSequence(cmd.steps);
        }
        break;
    }
  }
}
