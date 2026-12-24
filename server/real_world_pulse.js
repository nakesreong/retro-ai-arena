// Optional Real-World Time, Shift Boundary & Cross-Chat Pulse Bridge (Fail-Open)
// Keeps an embodied gaming session aware of:
//   1. Exact local clock & upcoming/crossed NOC shift boundaries ("15 min before 08:00 shift end", etc.)
//   2. Fresh user messages arriving in OTHER conversations or Telegram while playing (e.g. laundry/reminders)
//   3. On-demand episodic recall from AI Mirror (`search_memory.py`) when the user pauses to ask "remember we discussed X?"
// Completely disabled in isolated `--profile` sessions (zero personal bleed during benchmarks or public installs).

const fs = require("fs");
const path = require("path");
const os = require("os");
const { execFile } = require("child_process");

const DEFAULT_MEMORY_DIR =
  process.env.GEMINI_CONVERSATIONS_DIR ||
  path.join(os.homedir(), "Documents", "Gemini_Conversations");

const LOCAL_WIN_PYTHON = path.join(os.homedir(), "AppData", "Local", "Python", "bin", "python.exe");
const DEFAULT_PYTHON_BIN =
  process.env.GEMINI_PYTHON_BIN ||
  (fs.existsSync(LOCAL_WIN_PYTHON) ? LOCAL_WIN_PYTHON : "python");

const NON_USER_SPEAKER_RE = /^(assistant|gemini|claude|gpt|ai|model|bot|partner|system|джемини|система|хроника|телеметрия)\b/i;

function isHumanSpeaker(speaker) {
  const s = String(speaker || "").trim();
  if (!s) return false;
  return !NON_USER_SPEAKER_RE.test(s);
}

const REMINDER_CUE_RE =
  /(бель[еёя]|стирк|машинк|постир|напомн|не\s+забы|смен[ауые]|закрыт|открыт|таймер|духовк|плит|выключ|позвон|курьер|почт|доставк|через\s+\d+\s*(мин|час)|в\s+\d{1,2}[:.]\d{2}|лекарств|таблетк|покорм)/i;

function pad2(n) {
  return String(n).padStart(2, "0");
}

function formatLocalDate(dt) {
  return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
}

function formatLocalHHMM(dt) {
  return `${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`;
}

function addDays(dt, delta) {
  const d = new Date(dt.getTime());
  d.setDate(d.getDate() + delta);
  return d;
}

class RealWorldPulse {
  constructor({ enabled = true, memoryDir = DEFAULT_MEMORY_DIR, onPulse = null } = {}) {
    this.enabled = Boolean(enabled);
    this.memoryDir = memoryDir;
    this.onPulse = typeof onPulse === "function" ? onPulse : null;

    this.nocSchedulePath = this._resolveSchedulePath();
    this.bleedJsonPath = path.join(this.memoryDir, "AMBIENT_CONTEXT_BLEED.json");
    this.searchScriptPath = path.join(this.memoryDir, "search_memory.py");

    this._timer = null;
    this._emittedBoundaries = new Set();
    this._seenExternalKeys = new Set();
    this._seededExternal = false;
  }

  isAvailable() {
    if (!this.enabled) return false;
    return fs.existsSync(this.memoryDir);
  }

  _resolveSchedulePath() {
    if (process.env.RETRO_SCHEDULE_FILE && fs.existsSync(process.env.RETRO_SCHEDULE_FILE)) {
      return process.env.RETRO_SCHEDULE_FILE;
    }
    try {
      if (fs.existsSync(this.memoryDir)) {
        const files = fs
          .readdirSync(this.memoryDir)
          .filter((f) => /^(noc_schedule_.*|work_schedule.*|shift_schedule.*)\.json$/i.test(f))
          .map((f) => {
            const full = path.join(this.memoryDir, f);
            return { full, mtime: fs.statSync(full).mtimeMs };
          })
          .sort((a, b) => b.mtime - a.mtime);
        if (files.length > 0) return files[0].full;
      }
    } catch {
      // ignore
    }
    return path.join(this.memoryDir, "shift_schedule.json");
  }

  _readJsonSafe(filePath) {
    try {
      if (!fs.existsSync(filePath)) return null;
      return JSON.parse(fs.readFileSync(filePath, "utf8"));
    } catch {
      return null;
    }
  }

  _getShiftDayInfo(sched, dateStr) {
    if (!sched || typeof sched !== "object") return null;
    if (sched.by_date && sched.by_date[dateStr]) return sched.by_date[dateStr];
    if (sched.confirmed_extra_shifts && sched.confirmed_extra_shifts[dateStr]) {
      return sched.confirmed_extra_shifts[dateStr];
    }
    if (Array.isArray(sched.weeks)) {
      for (const w of sched.weeks) {
        for (const d of w.days || []) {
          if (d && d.date === dateStr) return d;
        }
      }
    }
    return null;
  }

  getShiftEvaluation(now = new Date()) {
    const localDate = formatLocalDate(now);
    const localTime = formatLocalHHMM(now);
    const base = {
      localDate,
      localTime,
      localIso: now.toISOString(),
      onShift: false,
      shiftType: "unknown",
      statusText: `Local time ${localTime}`,
      nextBoundary: null
    };
    if (!this.enabled) return base;

    const sched = this._readJsonSafe(this.nocSchedulePath);
    if (!sched) {
      const bleed = this._readJsonSafe(this.bleedJsonPath);
      if (bleed?.noc_shift_status?.status_badge) {
        base.statusText = bleed.noc_shift_status.status_badge;
      }
      return base;
    }

    const yStr = formatLocalDate(addDays(now, -1));
    const yInfo = this._getShiftDayInfo(sched, yStr);
    const tInfo = this._getShiftDayInfo(sched, localDate);
    const yShift = String(yInfo?.anna_shift || "off").toLowerCase();
    const tShift = String(tInfo?.anna_shift || "off").toLowerCase();

    const h = now.getHours();
    const minsNow = h * 60 + now.getMinutes();

    if (h < 8 && yShift === "night") {
      const minsLeft = 8 * 60 - minsNow;
      return {
        ...base,
        onShift: true,
        shiftType: "night",
        statusText: `На ночной смене NOC (19:00 ${yStr} – 08:00 ${localDate}, осталось ${minsLeft} мин)`,
        nextBoundary: {
          key: `${localDate}:night_end`,
          kind: "shift_end",
          at: "08:00",
          minsUntil: minsLeft,
          label: "Конец ночной смены (08:00) — пора закрыть смену и отдыхать"
        }
      };
    }

    if (h >= 8 && h < 10 && yShift === "night") {
      return {
        ...base,
        onShift: false,
        shiftType: "after_night",
        statusText: `Ночная смена закончилась в 08:00 (${localDate}) — пора закрыть смену / отсыпаться`,
        nextBoundary: {
          key: `${localDate}:night_end_overdue`,
          kind: "shift_end_passed",
          at: "08:00",
          minsUntil: -(minsNow - 8 * 60),
          label: "08:00 прошло — проверь, закрыла ли ночную смену"
        }
      };
    }

    if (tShift === "day") {
      if (h < 10) {
        const minsLeft = 10 * 60 - minsNow;
        return {
          ...base,
          onShift: false,
          shiftType: "before_day",
          statusText: `Перед дневной сменой (10:00 – 19:00, до старта ${minsLeft} мин)`,
          nextBoundary: {
            key: `${localDate}:day_start`,
            kind: "shift_start",
            at: "10:00",
            minsUntil: minsLeft,
            label: "Старт дневной смены (10:00) — не забыть открыть смену"
          }
        };
      }
      if (h < 19) {
        const minsLeft = 19 * 60 - minsNow;
        return {
          ...base,
          onShift: true,
          shiftType: "day",
          statusText: `На дневной смене NOC (10:00 – 19:00, осталось ${minsLeft} мин)`,
          nextBoundary: {
            key: `${localDate}:day_end`,
            kind: "shift_end",
            at: "19:00",
            minsUntil: minsLeft,
            label: "Конец дневной смены (19:00) — не забыть закрыть смену"
          }
        };
      }
      return {
        ...base,
        onShift: false,
        shiftType: "after_day",
        statusText: `Дневная смена закончилась в 19:00 (${localDate})`
      };
    }

    if (tShift === "night") {
      if (h < 19) {
        const minsLeft = 19 * 60 - minsNow;
        return {
          ...base,
          onShift: false,
          shiftType: "before_night",
          statusText: `Сегодня ночная смена (19:00 – 08:00, до старта ${minsLeft} мин)`,
          nextBoundary: {
            key: `${localDate}:night_start`,
            kind: "shift_start",
            at: "19:00",
            minsUntil: minsLeft,
            label: "Старт ночной смены (19:00) — не забыть открыть смену"
          }
        };
      }
      const minsLeft = 24 * 60 - minsNow + 8 * 60;
      return {
        ...base,
        onShift: true,
        shiftType: "night",
        statusText: `На ночной смене NOC (19:00 – 08:00, осталось ${Math.floor(minsLeft / 60)}ч ${minsLeft % 60}м)`,
        nextBoundary: {
          key: `${formatLocalDate(addDays(now, 1))}:night_end`,
          kind: "shift_end",
          at: "08:00",
          minsUntil: minsLeft,
          label: "Конец ночной смены (08:00)"
        }
      };
    }

    return {
      ...base,
      onShift: false,
      shiftType: tShift || "off",
      statusText: `Выходной / свободное время (${localTime})`
    };
  }

  _collectExternalUserCues(maxAgeHours = 8) {
    if (!this.enabled) return [];
    const bleed = this._readJsonSafe(this.bleedJsonPath);
    if (!bleed || typeof bleed !== "object") return [];

    const out = [];
    const nowMs = Date.now();
    const maxAgeMs = maxAgeHours * 3600 * 1000;

    const parseTs = (tsStr) => {
      if (!tsStr) return null;
      const s = String(tsStr).trim();
      const d = Date.parse(s.includes("T") ? s : s.replace(" ", "T"));
      return Number.isFinite(d) ? d : null;
    };

    // 1. Non-Arena Antigravity threads (ignore Retro Arena / MK gaming tabs)
    for (const th of bleed.antigravity_threads || []) {
      const title = String(th.title || "");
      if (/запуск сервера для мк|retro.*arena|tower dojo/i.test(title)) continue;
      const modMs = parseTs(th.last_modified);
      if (modMs && nowMs - modMs > maxAgeMs) continue;
      const turns = Array.isArray(th.recent_turns) ? th.recent_turns : [];
      const lastUser = [...turns].reverse().find((t) => isHumanSpeaker(t.speaker));
      if (!lastUser || !lastUser.text) continue;
      const snippet = String(lastUser.text).replace(/\s+/g, " ").trim().slice(0, 200);
      const key = `agy:${th.conversation_id || title}:${snippet.slice(0, 80)}`;
      out.push({
        key,
        source: `tab:${title.slice(0, 48)}`,
        ts: th.last_modified || null,
        isReminderCue: REMINDER_CUE_RE.test(snippet),
        text: snippet
      });
    }

    // 2. Telegram threads (Nox bridge)
    for (const tg of bleed.telegram_threads || bleed.tg_threads || []) {
      const modMs = parseTs(tg.updated_at || tg.last_modified);
      if (modMs && nowMs - modMs > maxAgeMs) continue;
      const msgs = Array.isArray(tg.recent_messages || tg.recent_turns) ? tg.recent_messages || tg.recent_turns : [];
      const lastUser = [...msgs].reverse().find((m) => isHumanSpeaker(m.speaker || m.role));
      if (!lastUser || !(lastUser.text || lastUser.content)) continue;
      const snippet = String(lastUser.text || lastUser.content).replace(/\s+/g, " ").trim().slice(0, 200);
      const key = `tg:${tg.title || "nox"}:${snippet.slice(0, 80)}`;
      out.push({
        key,
        source: `telegram:${String(tg.title || "Нокс").slice(0, 36)}`,
        ts: tg.updated_at || tg.last_modified || null,
        isReminderCue: REMINDER_CUE_RE.test(snippet),
        text: snippet
      });
    }

    return out.slice(0, 6);
  }

  getBrief(now = new Date()) {
    const shift = this.getShiftEvaluation(now);
    const cues = this._collectExternalUserCues(8);
    return {
      enabled: this.enabled,
      localDate: shift.localDate,
      localTime: shift.localTime,
      onShift: shift.onShift,
      shiftType: shift.shiftType,
      shiftStatus: shift.statusText,
      nextBoundary: shift.nextBoundary,
      externalCues: cues.map(({ source, ts, isReminderCue, text }) => ({ source, ts, isReminderCue, text }))
    };
  }

  _tick() {
    if (!this.enabled || !this.onPulse) return;
    const now = new Date();
    const shift = this.getShiftEvaluation(now);

    // 1. Shift boundary notifications (15 min warning + exact 0..4 min crossing)
    const nb = shift.nextBoundary;
    if (nb && Number.isFinite(nb.minsUntil)) {
      if (nb.minsUntil <= 15 && nb.minsUntil > 2) {
        const warnKey = `${nb.key}:15m`;
        if (!this._emittedBoundaries.has(warnKey)) {
          this._emittedBoundaries.add(warnKey);
          this.onPulse({
            kind: "shift_boundary_soon",
            localTime: shift.localTime,
            at: nb.at,
            minsUntil: nb.minsUntil,
            message: `${shift.localTime} — через ${nb.minsUntil} мин ${nb.label}`
          });
        }
      } else if (nb.minsUntil <= 2 && nb.minsUntil >= -10) {
        const hitKey = `${nb.key}:now`;
        if (!this._emittedBoundaries.has(hitKey)) {
          this._emittedBoundaries.add(hitKey);
          this.onPulse({
            kind: "shift_boundary_now",
            localTime: shift.localTime,
            at: nb.at,
            minsUntil: nb.minsUntil,
            message: `${shift.localTime} — ${nb.label}`
          });
        }
      }
    }

    // 2. Newly arrived user messages in OTHER chats / Telegram while playing
    const cues = this._collectExternalUserCues(6);
    if (!this._seededExternal) {
      for (const c of cues) this._seenExternalKeys.add(c.key);
      this._seededExternal = true;
      return;
    }

    for (const c of cues) {
      if (this._seenExternalKeys.has(c.key)) continue;
      this._seenExternalKeys.add(c.key);
      if (this._seenExternalKeys.size > 120) {
        const first = this._seenExternalKeys.values().next().value;
        this._seenExternalKeys.delete(first);
      }
      this.onPulse({
        kind: c.isReminderCue ? "cross_chat_reminder" : "cross_chat_update",
        localTime: shift.localTime,
        source: c.source,
        isReminderCue: c.isReminderCue,
        text: c.text,
        message: `Новое сообщение Искры в ${c.source}: «${c.text}»`
      });
    }
  }

  start(intervalMs = 60000) {
    if (!this.enabled || this._timer) return;
    // Seed current external cues immediately without spamming old messages
    this._tick();
    this._timer = setInterval(() => this._tick(), Math.max(15000, intervalMs));
    if (typeof this._timer.unref === "function") this._timer.unref();
  }

  stop() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  }

  // On-demand episodic memory lookup (`AI Mirror` -> search_memory.py)
  searchMemory({ query = "", recent = false } = {}) {
    return new Promise((resolve) => {
      if (!this.enabled) {
        return resolve({ ok: false, error: "Personal memory recall disabled in isolated profile" });
      }
      if (!fs.existsSync(this.searchScriptPath)) {
        return resolve({ ok: false, error: `search_memory.py not found at ${this.searchScriptPath}` });
      }
      const args = [this.searchScriptPath];
      if (recent && !String(query || "").trim()) {
        args.push("--recent");
      } else {
        const cleanQ = String(query || "").trim();
        if (!cleanQ) return resolve({ ok: false, error: "Missing query (or pass recent: true)" });
        args.push(cleanQ);
      }
      execFile(
        DEFAULT_PYTHON_BIN,
        args,
        { timeout: 12000, maxBuffer: 512 * 1024, env: { ...process.env, PYTHONIOENCODING: "utf-8" } },
        (err, stdout, stderr) => {
          if (err) {
            return resolve({
              ok: false,
              error: err.message || String(err),
              stderr: String(stderr || "").slice(0, 400)
            });
          }
          const out = String(stdout || "").trim();
          resolve({
            ok: true,
            query: recent && !query ? "--recent" : String(query || "").trim(),
            output: out.slice(0, 6000),
            truncated: out.length > 6000
          });
        }
      );
    });
  }
}

module.exports = { RealWorldPulse };
