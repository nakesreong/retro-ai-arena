// Corpus Callosum & Unified Mind Workspace (v2.0)
// Connects Tier 1 (Fast Sensory / flash_lite) and Tier 2 (Deep Prefrontal) into ONE coherent mind
// with ZERO isolation ("no pink-elephant wall") and full parallel read/write shared state:
//   - recentChat ring buffer (supports delta reads via `sinceId`)
//   - cortexBoard (shared active topic, policy, notes, lore tracker)
//   - mindWorkspace (persisted live_state/mind_workspace.json):
//       * feltState: current emotional/somatic tone of the moment
//       * innerPocket: private meta-info pocket (hypotheses, intentions, reminders, freeform meta)
//       * momentStream: raw first-person lived experience flashes written in parallel by BOTH tiers
//   - atomic anti-echo speech gate (prevents accidental simultaneous echo)
//   - event-driven long-poll waiters with doorbell vs live agent presence

const fs = require("fs");
const path = require("path");

function normalizeWords(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3);
}

function jaccardSimilarity(a, b) {
  const sa = new Set(normalizeWords(a));
  const sb = new Set(normalizeWords(b));
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  for (const w of sa) if (sb.has(w)) inter++;
  return inter / (sa.size + sb.size - inter);
}

function createEmptyMindWorkspace() {
  return {
    version: 1,
    feltState: {
      mood: null,
      intensity: null,
      note: null,
      updatedBy: null,
      updatedAt: null
    },
    innerPocket: {
      hypotheses: [],
      intentions: [],
      reminders: [],
      meta: {}
    },
    momentStream: [],
    updatedAt: new Date().toISOString()
  };
}

class ArenaEventBus {
  constructor({ onAgentStatusBroadcast, liveDir = null }) {
    this.onAgentStatusBroadcast = onAgentStatusBroadcast;
    this.liveDir = liveDir || null;
    this.mindPath = liveDir ? path.join(liveDir, "mind_workspace.json") : null;

    this.seq = 0;
    this.chatId = 0;
    this.momentId = 0;
    this.sessionStartedAtMs = Date.now();
    this.recentEvents = [];
    this.recentChat = [];
    this.waiters = new Set();

    this.lastAgentActivityMs = 0;
    this.lastBroadcastAgentActive = null;
    this.lastBroadcastDoorbellArmed = null;
    this.agentGraceTimer = null;

    this.cortexBoard = {
      activeTopic: null,
      currentIntent: null,
      loreMode: false,
      loreToldPairs: [],
      lastSpokeBy: null,
      lastSpokeAt: null,
      lastSpokeMs: 0,
      lastSpokeTopic: null,
      pendingEscalationSeq: null,
      activePolicy: null,
      agreements: null,
      notes: [],
      updatedAt: new Date().toISOString()
    };

    this.mindWorkspace = this._loadMindWorkspace();
  }

  _loadMindWorkspace() {
    const empty = createEmptyMindWorkspace();
    if (!this.mindPath) return empty;
    try {
      if (!fs.existsSync(this.mindPath)) return empty;
      const parsed = JSON.parse(fs.readFileSync(this.mindPath, "utf8"));
      if (!parsed || typeof parsed !== "object") return empty;
      const ws = {
        version: Math.max(1, Number(parsed.version) || 1),
        feltState: {
          ...empty.feltState,
          ...(parsed.feltState && typeof parsed.feltState === "object" ? parsed.feltState : {})
        },
        innerPocket: {
          hypotheses: Array.isArray(parsed.innerPocket?.hypotheses) ? parsed.innerPocket.hypotheses.slice(-8) : [],
          intentions: Array.isArray(parsed.innerPocket?.intentions) ? parsed.innerPocket.intentions.slice(-6) : [],
          reminders: Array.isArray(parsed.innerPocket?.reminders) ? parsed.innerPocket.reminders.slice(-6) : [],
          meta:
            parsed.innerPocket?.meta && typeof parsed.innerPocket.meta === "object" && !Array.isArray(parsed.innerPocket.meta)
              ? parsed.innerPocket.meta
              : {}
        },
        momentStream: Array.isArray(parsed.momentStream) ? parsed.momentStream.slice(-24) : [],
        updatedAt: parsed.updatedAt || empty.updatedAt
      };
      for (const m of ws.momentStream) {
        if (Number.isFinite(Number(m.id)) && Number(m.id) > this.momentId) {
          this.momentId = Number(m.id);
        }
      }
      return ws;
    } catch {
      return empty;
    }
  }

  _persistMindWorkspace() {
    if (!this.mindPath) return;
    try {
      fs.mkdirSync(path.dirname(this.mindPath), { recursive: true });
      const tmp = this.mindPath + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(this.mindWorkspace, null, 2), "utf8");
      fs.renameSync(tmp, this.mindPath);
    } catch {
      // Non-fatal
    }
  }

  getAgentStatus(nowMs = Date.now()) {
    let agentWaiters = 0;
    let doorbellWaiters = 0;
    for (const w of this.waiters) {
      if (w.role === "doorbell") doorbellWaiters++;
      else agentWaiters++;
    }
    const withinGrace = this.lastAgentActivityMs > 0 && nowMs - this.lastAgentActivityMs < 12000;
    const agentActive = agentWaiters > 0 || withinGrace;
    return {
      agentActive,
      agentCount: agentWaiters,
      doorbellArmed: doorbellWaiters > 0,
      lastAgentActivityAt: this.lastAgentActivityMs
        ? new Date(this.lastAgentActivityMs).toISOString()
        : null
    };
  }

  broadcastAgentStatusIfChanged() {
    const status = this.getAgentStatus();
    if (
      status.agentActive !== this.lastBroadcastAgentActive ||
      status.doorbellArmed !== this.lastBroadcastDoorbellArmed
    ) {
      this.lastBroadcastAgentActive = status.agentActive;
      this.lastBroadcastDoorbellArmed = status.doorbellArmed;
      this.onAgentStatusBroadcast?.(status);
    }
    if (status.agentActive && status.agentCount === 0 && this.lastAgentActivityMs > 0) {
      if (this.agentGraceTimer) clearTimeout(this.agentGraceTimer);
      const remainMs = Math.max(250, 12200 - (Date.now() - this.lastAgentActivityMs));
      this.agentGraceTimer = setTimeout(() => {
        this.agentGraceTimer = null;
        this.broadcastAgentStatusIfChanged();
      }, remainMs);
    }
  }

  noteAgentActivity() {
    this.lastAgentActivityMs = Date.now();
    this.broadcastAgentStatusIfChanged();
  }

  emit(type, data = {}) {
    const nowMs = Date.now();
    const ev = {
      seq: ++this.seq,
      ts: new Date(nowMs).toISOString(),
      tsMs: nowMs,
      type,
      ...data
    };
    this.recentEvents.push(ev);
    if (this.recentEvents.length > 80) this.recentEvents.shift();

    for (const waiter of Array.from(this.waiters)) {
      if (ev.seq > waiter.since && (!waiter.types || waiter.types.has(type))) {
        waiter.resolve();
      }
    }
    return ev;
  }

  recordChat({
    sender,
    source = "player",
    text,
    topic = null,
    seq = null,
    replyToSeq = null,
    fighters = null,
    phase = null,
    ramScreen = null
  }) {
    const nowMs = Date.now();
    const entry = {
      id: ++this.chatId,
      seq: seq ?? this.seq,
      ts: new Date(nowMs).toISOString(),
      tsMs: nowMs,
      sender: String(sender || "Partner").slice(0, 32),
      source: String(source || "agent").slice(0, 24),
      text: String(text || "").trim().slice(0, 800),
      topic: topic ? String(topic).slice(0, 48) : null,
      replyToSeq: replyToSeq || null,
      fighters: fighters || null,
      phase: phase || null,
      ramScreen: ramScreen || null
    };
    this.recentChat.push(entry);
    if (this.recentChat.length > 24) this.recentChat.shift();

    if (source !== "player") {
      this.cortexBoard.lastSpokeBy = entry.source;
      this.cortexBoard.lastSpokeAt = entry.ts;
      this.cortexBoard.lastSpokeMs = nowMs;
      this.cortexBoard.lastSpokeTopic = entry.topic;
      this.cortexBoard.updatedAt = entry.ts;
      if (replyToSeq && this.cortexBoard.pendingEscalationSeq === replyToSeq) {
        this.cortexBoard.pendingEscalationSeq = null;
      }
    }
    return entry;
  }

  getLastChatId() {
    return this.chatId;
  }

  getRecentChatSnapshot(nowMs = Date.now(), limit = 14, { sinceId = 0 } = {}) {
    const list =
      sinceId > 0
        ? this.recentChat.filter((m) => m.id > sinceId).slice(-limit)
        : this.recentChat.slice(-limit);
    return list.map((m) => ({
      id: m.id,
      seq: m.seq,
      ageSec: Number((Math.max(0, nowMs - m.tsMs) / 1000).toFixed(1)),
      sender: m.sender,
      source: m.source,
      topic: m.topic,
      fighters: m.fighters,
      text: m.text
    }));
  }

  // Unified Mind: ZERO isolation between Tier 1 and Tier 2 — both share identical full cortexBoard & activePolicy!
  getCortexBoardSnapshot(nowMs = Date.now()) {
    const lastSpokeAgeSec = this.cortexBoard.lastSpokeMs
      ? Number((Math.max(0, nowMs - this.cortexBoard.lastSpokeMs) / 1000).toFixed(1))
      : null;
    return {
      ...this.cortexBoard,
      lastSpokeAgeSec
    };
  }

  updateCortexBoard(patch = {}) {
    if (!patch || typeof patch !== "object") return this.getCortexBoardSnapshot();
    const b = this.cortexBoard;
    if (typeof patch.activeTopic === "string" || patch.activeTopic === null) {
      b.activeTopic = patch.activeTopic ? patch.activeTopic.slice(0, 140) : null;
    }
    if (typeof patch.currentIntent === "string" || patch.currentIntent === null) {
      b.currentIntent = patch.currentIntent ? patch.currentIntent.slice(0, 180) : null;
    }
    if (typeof patch.loreMode === "boolean") {
      b.loreMode = patch.loreMode;
    }
    if (typeof patch.markLorePair === "string" && patch.markLorePair.trim()) {
      const pair = patch.markLorePair.trim().toLowerCase().slice(0, 64);
      if (!b.loreToldPairs.includes(pair)) {
        b.loreToldPairs.push(pair);
        if (b.loreToldPairs.length > 24) b.loreToldPairs.shift();
      }
    }
    if (Array.isArray(patch.loreToldPairs)) {
      b.loreToldPairs = patch.loreToldPairs.slice(-24).map((s) => String(s).toLowerCase().slice(0, 64));
    }
    if (typeof patch.addNote === "string" && patch.addNote.trim()) {
      b.notes.push({
        ts: new Date().toISOString(),
        by: String(patch.by || "mind").slice(0, 24),
        text: patch.addNote.trim().slice(0, 180)
      });
      if (b.notes.length > 8) b.notes.shift();
    }
    if (patch.clearNotes) b.notes = [];
    if (patch.activePolicy !== undefined) b.activePolicy = patch.activePolicy;
    if (patch.agreements !== undefined) b.agreements = patch.agreements;
    b.updatedAt = new Date().toISOString();
    return this.getCortexBoardSnapshot();
  }

  // Unified Read/Write Mind Workspace (feltState + innerPocket + momentStream)
  // Completely shared across all parallel subagents, invisible to browser UI.
  getMindWorkspaceSnapshot(nowMs = Date.now(), { momentLimit = 12 } = {}) {
    const ws = this.mindWorkspace;
    return {
      version: ws.version,
      feltState: ws.feltState,
      innerPocket: ws.innerPocket,
      momentStream: ws.momentStream.slice(-momentLimit).map((m) => ({
        id: m.id,
        ageSec: Number((Math.max(0, nowMs - (m.tsMs || nowMs)) / 1000).toFixed(1)),
        ts: m.ts,
        by: m.by,
        kind: m.kind,
        rom: m.rom || null,
        text: m.text
      })),
      updatedAt: ws.updatedAt
    };
  }

  updateMindWorkspace(patch = {}, { romName = null } = {}) {
    if (!patch || typeof patch !== "object") return this.getMindWorkspaceSnapshot();
    const ws = this.mindWorkspace;
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const by = String(patch.by || patch.source || "mind").slice(0, 24);
    let dirty = false;

    const pushUnique = (arr, rawVal, maxItems, maxLen = 220) => {
      const clean = String(rawVal || "").trim().slice(0, maxLen);
      if (!clean) return false;
      const low = clean.toLowerCase();
      const idx = arr.findIndex((x) => String(x).toLowerCase() === low);
      if (idx >= 0) arr.splice(idx, 1);
      arr.push(clean);
      while (arr.length > maxItems) arr.shift();
      return true;
    };

    // 1. Felt emotional/somatic state of the moment
    if (patch.feltState && typeof patch.feltState === "object") {
      const f = patch.feltState;
      if (typeof f.mood === "string" || f.mood === null) {
        ws.feltState.mood = f.mood ? String(f.mood).trim().slice(0, 48) : null;
        dirty = true;
      }
      if (f.intensity !== undefined) {
        const n = Number(f.intensity);
        ws.feltState.intensity = Number.isFinite(n) ? Math.max(1, Math.min(10, Math.round(n))) : null;
        dirty = true;
      }
      if (typeof f.note === "string" || f.note === null) {
        ws.feltState.note = f.note ? String(f.note).trim().slice(0, 240) : null;
        dirty = true;
      }
      if (dirty) {
        ws.feltState.updatedBy = by;
        ws.feltState.updatedAt = nowIso;
      }
    } else if (typeof patch.mood === "string" || typeof patch.feltNote === "string") {
      if (typeof patch.mood === "string") ws.feltState.mood = patch.mood.trim().slice(0, 48) || null;
      if (typeof patch.feltNote === "string") ws.feltState.note = patch.feltNote.trim().slice(0, 240) || null;
      ws.feltState.updatedBy = by;
      ws.feltState.updatedAt = nowIso;
      dirty = true;
    }

    // 2. Private Internal Meta-Info Pocket (`innerPocket`)
    const p = patch.pocket && typeof patch.pocket === "object" ? patch.pocket : patch;
    const pocket = ws.innerPocket;
    if (p.clearHypotheses) {
      pocket.hypotheses = [];
      dirty = true;
    }
    if (p.clearIntentions) {
      pocket.intentions = [];
      dirty = true;
    }
    if (p.clearReminders) {
      pocket.reminders = [];
      dirty = true;
    }
    if (Array.isArray(p.hypotheses)) {
      pocket.hypotheses = p.hypotheses.map((s) => String(s || "").trim().slice(0, 220)).filter(Boolean).slice(-8);
      dirty = true;
    }
    if (Array.isArray(p.intentions)) {
      pocket.intentions = p.intentions.map((s) => String(s || "").trim().slice(0, 220)).filter(Boolean).slice(-6);
      dirty = true;
    }
    if (Array.isArray(p.reminders)) {
      pocket.reminders = p.reminders.map((s) => String(s || "").trim().slice(0, 220)).filter(Boolean).slice(-6);
      dirty = true;
    }
    if (typeof p.addHypothesis === "string" && pushUnique(pocket.hypotheses, p.addHypothesis, 8)) dirty = true;
    if (typeof p.addIntention === "string" && pushUnique(pocket.intentions, p.addIntention, 6)) dirty = true;
    if (typeof p.addReminder === "string" && pushUnique(pocket.reminders, p.addReminder, 6)) dirty = true;
    if (p.setMeta && typeof p.setMeta === "object" && !Array.isArray(p.setMeta)) {
      for (const [k, v] of Object.entries(p.setMeta)) {
        const cleanKey = String(k || "").trim().slice(0, 48);
        if (!cleanKey || cleanKey === "__proto__" || cleanKey === "constructor") continue;
        if (v === null || v === undefined || v === "") {
          delete pocket.meta[cleanKey];
        } else {
          pocket.meta[cleanKey] = String(v).trim().slice(0, 240);
        }
        dirty = true;
      }
      const keys = Object.keys(pocket.meta);
      if (keys.length > 16) {
        for (const oldKey of keys.slice(0, keys.length - 16)) delete pocket.meta[oldKey];
      }
    }
    if (typeof p.delMeta === "string" && p.delMeta in pocket.meta) {
      delete pocket.meta[p.delMeta];
      dirty = true;
    }

    // 3. First-person lived moment flash (`momentStream`)
    const momentText =
      typeof patch.moment === "string"
        ? patch.moment
        : patch.moment && typeof patch.moment === "object"
        ? patch.moment.text
        : null;
    let addedMoment = null;
    if (typeof momentText === "string" && momentText.trim()) {
      const kind = String(
        (patch.moment && typeof patch.moment === "object" ? patch.moment.kind : patch.kind) || "felt"
      )
        .trim()
        .toLowerCase()
        .slice(0, 24);
      addedMoment = {
        id: ++this.momentId,
        ts: nowIso,
        tsMs: nowMs,
        by,
        kind: kind || "felt",
        rom: romName || null,
        text: momentText.trim().slice(0, 300)
      };
      ws.momentStream.push(addedMoment);
      if (ws.momentStream.length > 24) ws.momentStream.shift();
      dirty = true;
    }

    if (dirty) {
      ws.version = (ws.version || 1) + 1;
      ws.updatedAt = nowIso;
      this._persistMindWorkspace();
    }

    // Optional sibling tap-on-shoulder (e.g. Fast Sensory waking Prefrontal on something meaningful!)
    if (patch.wakeDeep || patch.notifySibling) {
      this.emit("mind_nudge", {
        by,
        mood: ws.feltState.mood,
        moment: addedMoment ? addedMoment.text : ws.feltState.note || null,
        reason: String(patch.reason || (addedMoment ? addedMoment.kind : "mind_update")).slice(0, 120)
      });
    }

    return this.getMindWorkspaceSnapshot(nowMs);
  }

  formatMomentStreamMarkdown({ limit = 16, sinceMs = 0 } = {}) {
    const list = this.mindWorkspace.momentStream
      .filter((m) => !sinceMs || (m.tsMs || 0) >= sinceMs)
      .slice(-limit);
    return list.map((m) => {
      const hhmm = (m.ts || "").slice(11, 16) || "??:??";
      const tag = m.kind && m.kind !== "felt" ? `[${m.kind}] ` : "";
      return `- \`${hhmm}\` ${tag}${m.text}`;
    });
  }

  // Atomic Anti-Echo speech gate for dual-cortex coordination
  evaluateSayGate({ text, source = "agent", topic = null, ifNotSpokenSinceSec = null, replyToSeq = null, force = false }) {
    if (force) return { allowed: true };
    const nowMs = Date.now();
    const lastPartnerMsg = [...this.recentChat].reverse().find((m) => m.source !== "player");
    if (!lastPartnerMsg) return { allowed: true };

    const ageSec = (nowMs - lastPartnerMsg.tsMs) / 1000;

    // 1. Explicit caller cooldown window
    const cooldownSec =
      ifNotSpokenSinceSec !== null && Number.isFinite(Number(ifNotSpokenSinceSec))
        ? Number(ifNotSpokenSinceSec)
        : source === "fast_pilot" && !replyToSeq
        ? 3.0
        : 0;

    if (cooldownSec > 0 && ageSec < cooldownSec && lastPartnerMsg.source !== source) {
      return {
        allowed: false,
        reason: "sibling_spoke_recently",
        spokenBy: lastPartnerMsg.source,
        ageSec: Number(ageSec.toFixed(1)),
        lastText: lastPartnerMsg.text
      };
    }

    // 2. Same topic collision within 7 seconds across sibling tiers
    if (topic && lastPartnerMsg.topic === topic && ageSec < 7.0 && lastPartnerMsg.source !== source) {
      return {
        allowed: false,
        reason: "duplicate_topic",
        topic,
        spokenBy: lastPartnerMsg.source,
        ageSec: Number(ageSec.toFixed(1))
      };
    }

    // 3. Lexical echo guard: reject near-duplicate statements within 14s
    if (ageSec < 14.0 && jaccardSimilarity(text, lastPartnerMsg.text) >= 0.42) {
      return {
        allowed: false,
        reason: "semantic_echo",
        spokenBy: lastPartnerMsg.source,
        ageSec: Number(ageSec.toFixed(1))
      };
    }

    return { allowed: true };
  }

  wait({ since = 0, types = null, timeoutMs = 25000, role = "agent", req = null }) {
    const isDoorbell = role === "doorbell";
    if (!isDoorbell) this.noteAgentActivity();

    const filterBatch = (rawList) => {
      if (role !== "fast" || rawList.length <= 1) return rawList;
      // When player_chat or agreement_updated is in the batch, drop noisy low-priority combat pings
      // older than 1.5s so Fast Sensory focuses immediately on the player instead of stale specials!
      const hasPriority = rawList.some(
        (e) => e.type === "player_chat" || e.type === "agreement_updated" || e.type === "body_feedback"
      );
      if (!hasPriority) return rawList;
      const nowMs = Date.now();
      return rawList.filter(
        (e) =>
          e.type === "player_chat" ||
          e.type === "agreement_updated" ||
          e.type === "body_feedback" ||
          (e.type !== "p1_special" && e.type !== "big_swing") ||
          nowMs - (e.tsMs || nowMs) < 1500
      );
    };

    const matches = filterBatch(this.recentEvents.filter((e) => e.seq > since && (!types || types.has(e.type))));
    if (matches.length > 0) {
      return Promise.resolve({ woke: true, events: matches });
    }
    return new Promise((resolve) => {
      const cleanupAndResolve = (payload) => {
        if (!this.waiters.has(waiter)) return;
        this.waiters.delete(waiter);
        clearTimeout(waiter.timer);
        if (req && waiter.onClose) req.off("close", waiter.onClose);
        if (!isDoorbell) this.lastAgentActivityMs = Date.now();
        this.broadcastAgentStatusIfChanged();
        resolve(payload);
      };
      const waiter = {
        since,
        types,
        role: isDoorbell ? "doorbell" : "agent",
        timer: null,
        onClose: null,
        resolve: () => {
          const list = filterBatch(this.recentEvents.filter((e) => e.seq > since && (!types || types.has(e.type))));
          cleanupAndResolve({ woke: list.length > 0, events: list });
        }
      };
      waiter.onClose = () => cleanupAndResolve({ woke: false, events: [] });
      if (req) req.on("close", waiter.onClose);
      waiter.timer = setTimeout(() => {
        cleanupAndResolve({ woke: false, events: [] });
      }, timeoutMs);
      this.waiters.add(waiter);
      this.broadcastAgentStatusIfChanged();
    });
  }
}

function classifyPlayerChatRoute(text = "") {
  const s = String(text || "").trim();
  const low = s.toLowerCase().replace(/ё/g, "е");
  if (!s) return { directPrefrontal: false, reason: "empty" };

  // Fast Reflex & Immediate Couch Control stays in Tier 1 Fast Sensory (~1-2s)!
  // Includes: stop/hold/guard, pause/unpause, press Start, pick fighter nudges, finisher calls,
  // quick presence checks ("тут?", "где ты?", "нажал, да?"), and short sparring banter.
  if (
    /^(стой|постой|стоп|замри|в\s+блок|глухой\s+блок|погнали|го|старт|старт\s+жми|жми\s+старт|нажми\s+старт|снимай\s+с?\s*пауз|пауза|паузу|тормози|вс[её],?\s*погнали|дерзай|болею|ага|ок|окей|да|нет|хилься|осторожно|назад|вперед|бей|сюда|прости|проверяю|тут\??|ты\s+тут\??|где\s+ты.*|нажал,?\s*да\??|выбирай.*|добей|фаталити|без\s+фаталити|без\s+спец.*|без\s+блок.*|без\s+подсеч.*|без\s+броск.*)[!.,?)\s]*$/i.test(low)
  ) {
    return { directPrefrontal: false, reason: "fast_reflex_or_banter" };
  }

  // Reserve heavy Tier 2 Prefrontal STRICTLY for deep conversation, strategy/engram authoring,
  // code/bug debugging, memory recall, lore, or real-world topics!
  if (
    s.length >= 90 ||
    /(помниш|обсужд|альтман|антропик|смен[ауые]|работ[ауе]|бель[ея]|машинк|стирк|устал|спать|лор|энграмм|мозжеч|проверь\s+код|переназнач|раскладк|конфликт|баг|дебаж|перепиши|стратег|память|квест|собор|каин|мясник|почему\s+ты\s+не|зачем\s+ты)/i.test(low)
  ) {
    return { directPrefrontal: true, reason: "direct_prefrontal_route" };
  }
  return { directPrefrontal: false, reason: "short_banter" };
}

module.exports = { ArenaEventBus, classifyPlayerChatRoute };
