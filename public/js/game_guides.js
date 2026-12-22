// Dynamic Game-Aware Control Guides for Non-Fighting ROMs (Diablo PS1, Metal Slug X, Resident Evil 2, Generic PS1/MD)
// Translates every physical console button & combo into Player 1's actual live keyboard bindings.

const FIGHTER_GUIDE_ROM_RE =
  /mortal[\s._-]*kombat|trilogy|\bumkt\b|\bumk3\b|\bmk[1-4]\b|tekken/i;

export function isFighterGuideRom(romName = "", sessionMode = "fighting_2p") {
  const name = String(romName || "").trim();
  if (!name) return sessionMode === "fighting_2p" || sessionMode === "tower_solo";
  return FIGHTER_GUIDE_ROM_RE.test(name);
}

function cleanRomDisplayName(romName = "") {
  return String(romName || "")
    .replace(/\.(cue|bin|md|gen|smd|chd|pbp|iso|img|zip)$/i, "")
    .replace(/\s*\([^)]*\)\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function buildGameGuide({ romName = "", activeSystem = "md", labels, extra = { R1: "PgUp", R2: "PgDn" }, lang = "en" }) {
  const isRu = lang === "ru";
  const L = labels;
  const R1 = extra?.R1 || "PgUp";
  const R2 = extra?.R2 || "PgDn";
  const moveKeys = `${L.UP}${L.LEFT}${L.DOWN}${L.RIGHT}`;
  const low = String(romName || "").toLowerCase();

  // 1. DIABLO (PS1)
  if (/diablo/i.test(low)) {
    return {
      id: "diablo",
      railTitle: isRu ? "⚔️ Управление: Diablo" : "⚔️ Controls: Diablo",
      headerName: "Diablo (PS1)",
      badge: isRu ? "КООП RPG" : "CO-OP RPG",
      tip: isRu
        ? `Быстрый сейв в любой точке — F5 (загрузить — F8). Обычный сейв PS1 на карту памяти: вернись в Тристрам → ${L.START} (Start) → Save Game. Для быстрых экранов зажимай R2 (${R2})!`
        : `Instant emulator save-state anywhere: F5 (load: F8). Native PS1 Memory Card save: return to Tristram → ${L.START} (Start) → Save Game. Hold R2 (${R2}) for RPG shortcut menus!`,
      groups: [
        {
          id: "combat",
          title: isRu ? "Бой и взаимодействие" : "Combat & Actions",
          items: [
            { name: isRu ? "Движение / Меню" : "Move / Navigate Menus", input: moveKeys, tag: "D-PAD", tagCls: "tag-btn" },
            { name: isRu ? "Атака / Говорить с NPC / Бочки" : "Attack / Talk to NPC / Barrels", input: L.LP, tag: "✕", tagCls: "tag-fatality" },
            { name: isRu ? "Подобрать лут / Двери и сундуки" : "Pick Up Loot / Doors & Chests", input: L.HP, tag: "□", tagCls: "tag-animality" },
            { name: isRu ? "Каст активного заклинания" : "Cast Active Spell", input: L.HK, tag: "△", tagCls: "tag-stage" },
            { name: isRu ? "Сменить спелл / Предмет пояса" : "Toggle Spell / Use Belt Slot", input: L.LK, tag: "○", tagCls: "tag-babality" }
          ]
        },
        {
          id: "shortcuts",
          title: isRu ? "Зелья, карта и R2-комбо" : "Potions, Automap & R2 Combos",
          items: [
            { name: isRu ? "Выпить зелье здоровья" : "Drink Health Potion", input: L.BLK, tag: "L1 · HP", tagCls: "tag-friendship" },
            { name: isRu ? "Выпить зелье маны" : "Drink Mana Potion", input: R1, tag: "R1 · MP", tagCls: "tag-babality" },
            { name: isRu ? "Быстрый спелл / Книга" : "Speed Spell / Quick Book", input: L.RUN, tag: "L2", tagCls: "tag-stage" },
            { name: isRu ? "Автокарта (держать / комбо)" : "Automap (Hold / Combo Mod)", input: R2, tag: "R2 · MAP", tagCls: "tag-animality" },
            { name: isRu ? "Инвентарь" : "Open Inventory", input: `${R2} + ${L.HP}`, tag: "R2 + □", tagCls: "tag-btn" },
            { name: isRu ? "Лист персонажа" : "Character Sheet", input: `${R2} + ${L.LP}`, tag: "R2 + ✕", tagCls: "tag-btn" },
            { name: isRu ? "Меню пояса" : "Belt Item Menu", input: `${R2} + ${L.LK}`, tag: "R2 + ○", tagCls: "tag-btn" },
            { name: isRu ? "Книга заклинаний" : "Full Spell Book", input: `${R2} + ${L.BLK}`, tag: "R2 + L1", tagCls: "tag-btn" },
            { name: isRu ? "Журнал квестов" : "Quest Log", input: `${R2} + ${R1}`, tag: "R2 + R1", tagCls: "tag-btn" }
          ]
        },
        {
          id: "system",
          title: isRu ? "Сохранение и Арена" : "Saving & Arena Hotkeys",
          items: [
            { name: isRu ? "Мгновенный сейв-стейт (везде!)" : "Instant Save State (Anywhere!)", input: "F5", tag: "SAVE", tagCls: "tag-friendship" },
            { name: isRu ? "Загрузить быстрый сейв" : "Restore Quick Save", input: "F8", tag: "LOAD", tagCls: "tag-babality" },
            { name: isRu ? "Меню паузы / Save в Тристраме" : "Pause Menu / Save in Tristram", input: L.START, tag: "START", tagCls: "tag-animality" },
            { name: isRu ? "Опции игры" : "In-Game Options", input: L.MODE, tag: "SELECT", tagCls: "tag-btn" },
            { name: isRu ? "Пауза / Чат / Микрофон (зажать)" : "Pause / Chat / Voice PTT", input: "P  ·  T  ·  Hold V", tag: "ARENA", tagCls: "tag-stage" }
          ]
        }
      ],
      kbdPills: isRu
        ? [
            `Ход: <strong>${moveKeys}</strong>`,
            `Атака(✕): <strong>${L.LP}</strong>`,
            `Лут(□): <strong>${L.HP}</strong>`,
            `Каст(△): <strong>${L.HK}</strong>`,
            `Пояс(○): <strong>${L.LK}</strong>`,
            `ХП(L1): <strong>${L.BLK}</strong>`,
            `Мана(R1): <strong>${R1}</strong>`,
            `Карта(R2): <strong>${R2}</strong>`,
            `Меню: <strong>${L.START}</strong>`
          ]
        : [
            `Move: <strong>${moveKeys}</strong>`,
            `Atk(✕): <strong>${L.LP}</strong>`,
            `Loot(□): <strong>${L.HP}</strong>`,
            `Spell(△): <strong>${L.HK}</strong>`,
            `Belt(○): <strong>${L.LK}</strong>`,
            `HP(L1): <strong>${L.BLK}</strong>`,
            `MP(R1): <strong>${R1}</strong>`,
            `Map(R2): <strong>${R2}</strong>`,
            `Menu: <strong>${L.START}</strong>`
          ]
    };
  }

  // 2. METAL SLUG X (PS1)
  if (/metal[\s._-]*slug/i.test(low)) {
    return {
      id: "metal_slug",
      railTitle: isRu ? "💥 Управление: Metal Slug X" : "💥 Controls: Metal Slug X",
      headerName: "Metal Slug X (PS1)",
      badge: isRu ? "КООП ЭКШН" : "CO-OP ACTION",
      tip: isRu
        ? `Стрельба вверх: держи ${L.UP} + ${L.HP}. Присесть: ${L.DOWN}. Выпрыгнуть из танка с окном неуязвимости: ${L.DOWN} + ${L.LP}.`
        : `Aim straight up: hold ${L.UP} + ${L.HP}. Crouch: ${L.DOWN}. Eject from a Slug with invincibility frames: ${L.DOWN} + ${L.LP}.`,
      groups: [
        {
          id: "combat",
          title: isRu ? "Бой (Run & Gun)" : "Run & Gun Combat",
          items: [
            { name: isRu ? "Бег / Прицел вверх / Присед" : "Run / Aim Up / Crouch", input: moveKeys, tag: "D-PAD", tagCls: "tag-btn" },
            { name: isRu ? "Стрелять (основное оружие)" : "Fire Primary Weapon", input: L.HP, tag: "□", tagCls: "tag-animality" },
            { name: isRu ? "Прыжок / Подтвердить" : "Jump / Confirm", input: L.LP, tag: "✕", tagCls: "tag-friendship" },
            { name: isRu ? "Бросить гранату / Пушка танка" : "Throw Grenade / Tank Cannon", input: L.LK, tag: "○", tagCls: "tag-fatality" },
            { name: isRu ? "Отмена в меню" : "Cancel Menu", input: L.HK, tag: "△", tagCls: "tag-btn" }
          ]
        },
        {
          id: "vehicles",
          title: isRu ? "Техника и кооп" : "Vehicles & Co-op",
          items: [
            { name: isRu ? "Запрыгнуть в Slug" : "Board Vehicle", input: L.LP, tag: "✕", tagCls: "tag-babality" },
            { name: isRu ? "Катапультироваться из Slug" : "Eject From Vehicle", input: `${L.DOWN} + ${L.LP}`, tag: "↓ + ✕", tagCls: "tag-babality" },
            { name: isRu ? "Таран-самоуничтожение Slug" : "Slug Kamikaze Attack", input: `${L.HP} + ${L.LK}`, tag: "□ + ○", tagCls: "tag-brutality" },
            { name: isRu ? "Пауза / Продолжить (Continue)" : "Pause / Continue", input: L.START, tag: "START", tagCls: "tag-animality" }
          ]
        },
        {
          id: "system",
          title: isRu ? "Сохранение и Арена" : "Saving & Arena Hotkeys",
          items: [
            { name: isRu ? "Быстрый сейв-стейт" : "Quick Save State", input: "F5", tag: "SAVE", tagCls: "tag-friendship" },
            { name: isRu ? "Загрузить быстрый сейв" : "Quick Load State", input: "F8", tag: "LOAD", tagCls: "tag-babality" },
            { name: isRu ? "Пауза / Чат / Микрофон (зажать)" : "Pause / Chat / Voice PTT", input: "P  ·  T  ·  Hold V", tag: "ARENA", tagCls: "tag-stage" }
          ]
        }
      ],
      kbdPills: isRu
        ? [
            `Ход: <strong>${moveKeys}</strong>`,
            `Огонь(□): <strong>${L.HP}</strong>`,
            `Прыжок(✕): <strong>${L.LP}</strong>`,
            `Граната(○): <strong>${L.LK}</strong>`,
            `Start: <strong>${L.START}</strong>`
          ]
        : [
            `Move: <strong>${moveKeys}</strong>`,
            `Fire(□): <strong>${L.HP}</strong>`,
            `Jump(✕): <strong>${L.LP}</strong>`,
            `Grenade(○): <strong>${L.LK}</strong>`,
            `Start: <strong>${L.START}</strong>`
          ]
    };
  }

  // 3. RESIDENT EVIL 2 (PS1)
  if (/resident[\s._-]*evil/i.test(low)) {
    return {
      id: "resident_evil_2",
      railTitle: isRu ? "☣️ Управление: Resident Evil 2" : "☣️ Controls: Resident Evil 2",
      headerName: "Resident Evil 2 (PS1)",
      badge: "SURVIVAL HORROR",
      tip: isRu
        ? `Классическое танковое управление: ${L.LEFT}/${L.RIGHT} крутят героя, ${L.UP} — вперёд. Для стрельбы зажми R1 (${R1}) и жми огонь (${L.LP}). Сейв без чернильной ленты: F5!`
        : `Classic tank controls: ${L.LEFT}/${L.RIGHT} rotate, ${L.UP} walks forward. Hold R1 (${R1}) to aim, then press ${L.LP} to shoot. Save without Ink Ribbon: F5!`,
      groups: [
        {
          id: "combat",
          title: isRu ? "Движение и стрельба" : "Tank Controls & Combat",
          items: [
            { name: isRu ? "Шаг вперёд / Назад / Поворот" : "Forward / Back / Rotate", input: moveKeys, tag: "D-PAD", tagCls: "tag-btn" },
            { name: isRu ? "Бег (зажать вместе с ↑)" : "Run (Hold + Forward)", input: `${L.HP} + ${L.UP}`, tag: "□ + ↑", tagCls: "tag-animality" },
            { name: isRu ? "Прицелиться (держать)" : "Ready / Aim Weapon (Hold)", input: R1, tag: "R1 · AIM", tagCls: "tag-fatality" },
            { name: isRu ? "Выстрел (с R1) / Действие / Двери" : "Fire (w/ R1) / Examine / Doors", input: L.LP, tag: "✕", tagCls: "tag-friendship" },
            { name: isRu ? "Сменить цель в прицеле" : "Cycle Auto-Aim Target", input: L.BLK, tag: "L1", tagCls: "tag-babality" }
          ]
        },
        {
          id: "system",
          title: isRu ? "Инвентарь и сохранение" : "Inventory & Saving",
          items: [
            { name: isRu ? "Экран статуса и инвентаря" : "Status & Inventory Screen", input: L.LK, tag: "○", tagCls: "tag-stage" },
            { name: isRu ? "Отмена / Закрыть экран" : "Cancel / Close Menu", input: L.HK, tag: "△", tagCls: "tag-btn" },
            { name: isRu ? "Опции игры" : "Options Menu", input: L.MODE, tag: "SELECT", tagCls: "tag-btn" },
            { name: isRu ? "Пауза" : "Pause", input: L.START, tag: "START", tagCls: "tag-animality" },
            { name: isRu ? "Быстрый сейв / Загрузка" : "Quick Save / Load State", input: "F5  /  F8", tag: "SAVE", tagCls: "tag-friendship" }
          ]
        }
      ],
      kbdPills: isRu
        ? [
            `Танк: <strong>${moveKeys}</strong>`,
            `Бег(□): <strong>${L.HP}</strong>`,
            `Прицел(R1): <strong>${R1}</strong>`,
            `Огонь/Действ.(✕): <strong>${L.LP}</strong>`,
            `Инвентарь(○): <strong>${L.LK}</strong>`,
            `Start: <strong>${L.START}</strong>`
          ]
        : [
            `Tank: <strong>${moveKeys}</strong>`,
            `Run(□): <strong>${L.HP}</strong>`,
            `Aim(R1): <strong>${R1}</strong>`,
            `Fire/Act(✕): <strong>${L.LP}</strong>`,
            `Status(○): <strong>${L.LK}</strong>`,
            `Start: <strong>${L.START}</strong>`
          ]
    };
  }

  // 4. GENERIC CONSOLE GUIDE (ANY OTHER PS1 OR SEGA MD GAME)
  const isPsx = activeSystem === "psx";
  const prettyTitle = cleanRomDisplayName(romName) || (isPsx ? "PlayStation 1" : "Sega Mega Drive");
  return {
    id: isPsx ? "generic_psx" : "generic_md",
    railTitle: isRu ? "🎮 Управление игрой" : "🎮 Game Controls",
    headerName: prettyTitle,
    badge: isPsx ? "PS1 PAD" : "SEGA 6-BTN",
    tip: isRu
      ? "Подсказки автоматически подставляют твои реальные клавиши из Настроек (⚙️). Быстрый сейв в любой точке — F5, загрузка — F8."
      : "Controls reflect your exact remapped keys from Settings (⚙️). Instant save-state anywhere: F5, quick load: F8.",
    groups: [
      {
        id: "pad",
        title: isPsx ? (isRu ? "Геймпад PlayStation 1" : "PlayStation 1 Controller") : (isRu ? "Геймпад Sega 6-кнопок" : "Sega 6-Button Pad"),
        items: isPsx
          ? [
              { name: isRu ? "Крестовина (D-Pad)" : "D-Pad", input: moveKeys, tag: "D-PAD", tagCls: "tag-btn" },
              { name: isRu ? "Крест (Подтвердить / Действие)" : "Cross (Confirm / Action)", input: L.LP, tag: "✕", tagCls: "tag-friendship" },
              { name: isRu ? "Квадрат" : "Square", input: L.HP, tag: "□", tagCls: "tag-animality" },
              { name: isRu ? "Треугольник" : "Triangle", input: L.HK, tag: "△", tagCls: "tag-stage" },
              { name: isRu ? "Круг (Отмена / Инвентарь)" : "Circle (Cancel / Menu)", input: L.LK, tag: "○", tagCls: "tag-fatality" },
              { name: "L1 / L2", input: `${L.BLK}  /  ${L.RUN}`, tag: "L1 · L2", tagCls: "tag-babality" },
              { name: "R1 / R2", input: `${R1}  /  ${R2}`, tag: "R1 · R2", tagCls: "tag-babality" },
              { name: "Start / Select", input: `${L.START}  /  ${L.MODE}`, tag: "SYS", tagCls: "tag-btn" }
            ]
          : [
              { name: isRu ? "Крестовина (D-Pad)" : "D-Pad", input: moveKeys, tag: "D-PAD", tagCls: "tag-btn" },
              { name: isRu ? "Кнопка A" : "Button A", input: L.LP, tag: "A", tagCls: "tag-animality" },
              { name: isRu ? "Кнопка B" : "Button B", input: L.BLK, tag: "B", tagCls: "tag-babality" },
              { name: isRu ? "Кнопка C" : "Button C", input: L.LK, tag: "C", tagCls: "tag-friendship" },
              { name: isRu ? "Кнопки X / Y / Z" : "Buttons X / Y / Z", input: `${L.HP}  /  ${L.RUN}  /  ${L.HK}`, tag: "X·Y·Z", tagCls: "tag-stage" },
              { name: "Start / Mode", input: `${L.START}  /  ${L.MODE}`, tag: "SYS", tagCls: "tag-btn" }
            ]
      },
      {
        id: "system",
        title: isRu ? "Сохранение и Арена" : "Saving & Arena Hotkeys",
        items: [
          { name: isRu ? "Быстрый сейв-стейт" : "Quick Save State", input: "F5", tag: "SAVE", tagCls: "tag-friendship" },
          { name: isRu ? "Загрузить быстрый сейв" : "Quick Load State", input: "F8", tag: "LOAD", tagCls: "tag-babality" },
          { name: isRu ? "Пауза / Чат / Микрофон (зажать)" : "Pause / Chat / Voice PTT", input: "P  ·  T  ·  Hold V", tag: "ARENA", tagCls: "tag-stage" }
        ]
      }
    ],
    kbdPills: isPsx
      ? [
          `${isRu ? "Ход" : "Move"}: <strong>${moveKeys}</strong>`,
          `✕: <strong>${L.LP}</strong>`,
          `□: <strong>${L.HP}</strong>`,
          `△: <strong>${L.HK}</strong>`,
          `○: <strong>${L.LK}</strong>`,
          `L1/L2: <strong>${L.BLK}/${L.RUN}</strong>`,
          `R1/R2: <strong>${R1}/${R2}</strong>`,
          `Start: <strong>${L.START}</strong>`
        ]
      : [
          `${isRu ? "Ход" : "Move"}: <strong>${moveKeys}</strong>`,
          `A: <strong>${L.LP}</strong>`,
          `B: <strong>${L.BLK}</strong>`,
          `C: <strong>${L.LK}</strong>`,
          `X/Y/Z: <strong>${L.HP}/${L.RUN}/${L.HK}</strong>`,
          `Start: <strong>${L.START}</strong>`
        ]
  };
}
