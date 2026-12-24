// Session Token, Model & Quota Benchmark Meter (v37.0)
// Measures live token usage per model (turns, emptyPolls, input, cache_read, output, peak context)
// by scanning standard local Antigravity conversation transcripts (`transcript.jsonl`) modified
// after the stopwatch start timestamp, paired with optional manual 5h / weekly quota % checkpoints
// so you can directly compare models (Helium High vs Helium Medium vs Carbon Medium vs Flash).
// Persists benchmark history to `live_state/session_benchmarks.json`.

const fs = require("fs");
const path = require("path");
const os = require("os");

const DEFAULT_BRAIN_DIR = path.join(os.homedir(), ".gemini", "antigravity", "brain");

const GAMING_TRANSCRIPT_RE =
  /arena_cli\.mjs|retro-ai-arena|Retro AI Console|Retro AI Arena|Tier 1 Fast|Tier 2 Prefrontal|Запуск Сервера Для МК|Tower Dojo|poll\s+(?:fast|prefrontal|tower|all)/i;
const FAST_ROLE_RE = /arena_cli\.mjs\s+poll\s+fast|Tier 1 Fast|Arena Fast/i;
const DEEP_ROLE_RE = /arena_cli\.mjs\s+poll\s+(?:prefrontal|tower)|Tier 2 Prefrontal|Arena Prefrontal/i;

function parseNumOrNull(val) {
  if (val === undefined || val === null || val === "") return null;
  const n = Number(String(val).replace("%", "").replace(",", ".").trim());
  return Number.isFinite(n) ? Number(n.toFixed(2)) : null;
}

function classifyTranscript(filePath) {
  try {
    const fd = fs.openSync(filePath, "r");
    try {
      const stat = fs.fstatSync(fd);
      const headLen = Math.min(24000, stat.size);
      const headBuf = Buffer.alloc(headLen);
      fs.readSync(fd, headBuf, 0, headLen, 0);
      const head = headBuf.toString("utf8");

      let tail = "";
      if (stat.size > headLen) {
        const tailLen = Math.min(24000, stat.size - headLen);
        const tailBuf = Buffer.alloc(tailLen);
        fs.readSync(fd, tailBuf, 0, tailLen, stat.size - tailLen);
        tail = tailBuf.toString("utf8");
      }
      const sample = head + "\n" + tail;
      const isGaming = GAMING_TRANSCRIPT_RE.test(sample);
      let role = "chat";
      if (FAST_ROLE_RE.test(head)) role = "fast_sensory";
      else if (DEEP_ROLE_RE.test(head)) role = "prefrontal";
      else if (isGaming) role = "gaming_tab";
      return { isGaming, role };
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return { isGaming: false, role: "unknown" };
  }
}

class SessionMeter {
  constructor({ liveDir, brainDir = DEFAULT_BRAIN_DIR }) {
    this.liveDir = liveDir;
    this.brainDir = brainDir;
    this.storePath = path.join(liveDir, "session_benchmarks.json");
    fs.mkdirSync(liveDir, { recursive: true });
    this.data = this._load();
  }

  _load() {
    try {
      if (fs.existsSync(this.storePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.storePath, "utf8"));
        if (parsed && typeof parsed === "object") {
          return {
            active: parsed.active && typeof parsed.active === "object" ? parsed.active : null,
            history: Array.isArray(parsed.history) ? parsed.history.slice(-40) : []
          };
        }
      }
    } catch {
      // Fallback to clean state
    }
    return { active: null, history: [] };
  }

  _persist() {
    try {
      const tmp = this.storePath + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), "utf8");
      fs.renameSync(tmp, this.storePath);
    } catch {
      // Non-fatal
    }
  }

  _scanSince(startedAtMs, { endedAtMs = null, scope = "gaming" } = {}) {
    const endMs = endedAtMs || Date.now();
    const byModelMap = new Map();
    const streams = [];
    let totalTurns = 0;
    let totalEmptyPolls = 0;
    let totalInput = 0;
    let totalCache = 0;
    let totalOutput = 0;
    let peakContext = 0;

    if (!this.brainDir || !fs.existsSync(this.brainDir)) {
      return {
        available: false,
        turns: 0,
        emptyPolls: 0,
        inputTokens: 0,
        cacheReadTokens: 0,
        outputTokens: 0,
        peakContextTokens: 0,
        byModel: [],
        streams: []
      };
    }

    let dirs = [];
    try {
      dirs = fs.readdirSync(this.brainDir);
    } catch {
      dirs = [];
    }

    for (const cid of dirs) {
      const tp = path.join(this.brainDir, cid, ".system_generated", "logs", "transcript.jsonl");
      let st;
      try {
        st = fs.statSync(tp);
      } catch {
        continue;
      }
      if (st.mtimeMs < startedAtMs - 5000) continue;

      const info = classifyTranscript(tp);
      if (scope === "gaming" && !info.isGaming) continue;

      let lines;
      try {
        // Read up to last 4 MB for speed on very long threads
        if (st.size <= 4 * 1024 * 1024) {
          lines = fs.readFileSync(tp, "utf8").split(/\r?\n/);
        } else {
          const fd = fs.openSync(tp, "r");
          try {
            const len = 4 * 1024 * 1024;
            const buf = Buffer.alloc(len);
            fs.readSync(fd, buf, 0, len, st.size - len);
            lines = buf.toString("utf8").split(/\r?\n/).slice(1);
          } finally {
            fs.closeSync(fd);
          }
        }
      } catch {
        continue;
      }

      let sTurns = 0;
      let sEmpty = 0;
      const sModels = new Set();

      for (const raw of lines) {
        if (!raw || raw[0] !== "{") continue;
        const isPlanner = raw.includes('"PLANNER_RESPONSE"');
        const isEmptyPoll = !isPlanner && (raw.includes('\\"woke\\":false') || raw.includes('"woke":false'));
        if (!isPlanner && !isEmptyPoll) continue;

        let obj;
        try {
          obj = JSON.parse(raw);
        } catch {
          continue;
        }
        const tsMs = obj.created_at ? Date.parse(obj.created_at) : NaN;
        if (!Number.isFinite(tsMs) || tsMs < startedAtMs || tsMs > endMs + 2000) continue;

        if (isEmptyPoll) {
          totalEmptyPolls++;
          sEmpty++;
          continue;
        }

        if (obj.type === "PLANNER_RESPONSE") {
          const model = String(obj.model || "unknown");
          const inp = Number(obj.input_tokens || 0);
          const cache = Number(obj.cache_read_tokens || 0);
          const out = Number(obj.output_tokens || 0);
          const ctx = inp + cache;

          totalTurns++;
          sTurns++;
          sModels.add(model);
          totalInput += inp;
          totalCache += cache;
          totalOutput += out;
          if (ctx > peakContext) peakContext = ctx;

          const rec = byModelMap.get(model) || {
            model,
            turns: 0,
            inputTokens: 0,
            cacheReadTokens: 0,
            outputTokens: 0,
            peakContextTokens: 0
          };
          rec.turns++;
          rec.inputTokens += inp;
          rec.cacheReadTokens += cache;
          rec.outputTokens += out;
          if (ctx > rec.peakContextTokens) rec.peakContextTokens = ctx;
          byModelMap.set(model, rec);
        }
      }

      if (sTurns > 0 || sEmpty > 0) {
        streams.push({
          id: cid.slice(0, 8),
          role: info.role,
          models: [...sModels],
          turns: sTurns,
          emptyPolls: sEmpty
        });
      }
    }

    const elapsedMin = Math.max(0.1, (endMs - startedAtMs) / 60000);
    const byModel = [...byModelMap.values()]
      .map((m) => ({
        ...m,
        cachePerMin: Math.round(m.cacheReadTokens / elapsedMin),
        newTokensPerMin: Math.round((m.inputTokens + m.outputTokens) / elapsedMin)
      }))
      .sort((a, b) => b.cacheReadTokens + b.inputTokens - (a.cacheReadTokens + a.inputTokens));

    return {
      available: true,
      turns: totalTurns,
      emptyPolls: totalEmptyPolls,
      inputTokens: totalInput,
      cacheReadTokens: totalCache,
      outputTokens: totalOutput,
      peakContextTokens: peakContext,
      byModel,
      streams
    };
  }

  _computeQuotaMetrics(elapsedSec, qStart5h, qEnd5h, qStartWeekly, qEndWeekly) {
    const mins = Math.max(0.25, elapsedSec / 60);
    const out = {
      quotaStart5h: qStart5h,
      quotaEnd5h: qEnd5h,
      quotaDelta5h: null,
      burnPer10Min5h: null,
      burnPerHour5h: null,
      quotaStartWeekly: qStartWeekly,
      quotaEndWeekly: qEndWeekly,
      quotaDeltaWeekly: null
    };
    if (qStart5h !== null && qEnd5h !== null) {
      const d = Number((qEnd5h - qStart5h).toFixed(2));
      out.quotaDelta5h = d;
      out.burnPer10Min5h = Number(((d / mins) * 10).toFixed(2));
      out.burnPerHour5h = Number(((d / mins) * 60).toFixed(1));
    }
    if (qStartWeekly !== null && qEndWeekly !== null) {
      out.quotaDeltaWeekly = Number((qEndWeekly - qStartWeekly).toFixed(2));
    }
    return out;
  }

  start({ label = "", romName = null, quotaStart5h = null, quotaStartWeekly = null, scope = "gaming" } = {}) {
    const nowMs = Date.now();
    const cleanScope = scope === "all" ? "all" : "gaming";
    this.data.active = {
      id: `run_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
      label: String(label || romName || "Session").trim().slice(0, 80),
      romName: romName ? String(romName).slice(0, 120) : null,
      scope: cleanScope,
      startedAt: new Date(nowMs).toISOString(),
      startedAtMs: nowMs,
      quotaStart5h: parseNumOrNull(quotaStart5h),
      quotaStartWeekly: parseNumOrNull(quotaStartWeekly)
    };
    this._persist();
    return this.getStatus();
  }

  updateActive({ label, quotaStart5h, quotaStartWeekly, scope } = {}) {
    if (!this.data.active) return null;
    if (typeof label === "string" && label.trim()) {
      this.data.active.label = label.trim().slice(0, 80);
    }
    if (quotaStart5h !== undefined) this.data.active.quotaStart5h = parseNumOrNull(quotaStart5h);
    if (quotaStartWeekly !== undefined) this.data.active.quotaStartWeekly = parseNumOrNull(quotaStartWeekly);
    if (scope === "all" || scope === "gaming") this.data.active.scope = scope;
    this._persist();
    return this.getStatus();
  }

  stop({ quotaEnd5h = null, quotaEndWeekly = null, notes = "" } = {}) {
    const act = this.data.active;
    if (!act) return { ok: false, error: "No active session meter running" };
    const endedAtMs = Date.now();
    const elapsedSec = Math.max(1, Math.round((endedAtMs - act.startedAtMs) / 1000));
    const stats = this._scanSince(act.startedAtMs, { endedAtMs, scope: act.scope });
    const qEnd5h = parseNumOrNull(quotaEnd5h);
    const qEndWk = parseNumOrNull(quotaEndWeekly);
    const quota = this._computeQuotaMetrics(elapsedSec, act.quotaStart5h, qEnd5h, act.quotaStartWeekly, qEndWk);

    const record = {
      id: act.id,
      label: act.label,
      romName: act.romName,
      scope: act.scope,
      startedAt: act.startedAt,
      endedAt: new Date(endedAtMs).toISOString(),
      elapsedSec,
      notes: String(notes || "").trim().slice(0, 240),
      ...stats,
      ...quota
    };

    this.data.history.push(record);
    if (this.data.history.length > 40) this.data.history.shift();
    this.data.active = null;
    this._persist();
    return { ok: true, saved: record, ...this.getStatus() };
  }

  deleteRun(id) {
    const before = this.data.history.length;
    this.data.history = this.data.history.filter((r) => r.id !== id);
    if (this.data.history.length !== before) this._persist();
    return { ok: true, removed: before - this.data.history.length, ...this.getStatus() };
  }

  getStatus() {
    const act = this.data.active;
    let live = null;
    if (act) {
      const nowMs = Date.now();
      const elapsedSec = Math.max(0, Math.round((nowMs - act.startedAtMs) / 1000));
      const stats = this._scanSince(act.startedAtMs, { endedAtMs: nowMs, scope: act.scope });
      live = {
        ...act,
        elapsedSec,
        ...stats
      };
    }
    return {
      ok: true,
      recording: Boolean(act),
      live,
      history: [...this.data.history].reverse()
    };
  }
}

module.exports = { SessionMeter };
