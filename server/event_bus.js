// Corpus Callosum — Unified Event Bus, Shared Working Memory & Anti-Echo Gate
// Connects Tier 1 (Fast Pilot) and Tier 2 (Parallel Prefrontal) into ONE coherent mind:
//   - recentChat ring buffer (both player chat AND tagged agent replies)
//   - cortexBoard (shared topic, lore-told tracker, current intent, last speaker)
//   - atomic anti-echo speech gate (prevents sibling contours from talking over each other)
//   - event-driven long-poll waiters with doorbell vs live agent presence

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

class ArenaEventBus {
  constructor({ onAgentStatusBroadcast }) {
    this.onAgentStatusBroadcast = onAgentStatusBroadcast;
    this.seq = 0;
    this.chatId = 0;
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
      notes: [],
      updatedAt: new Date().toISOString()
    };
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
    if (this.recentEvents.length > 60) this.recentEvents.shift();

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
    if (this.recentChat.length > 18) this.recentChat.shift();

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

  getRecentChatSnapshot(nowMs = Date.now(), limit = 14) {
    return this.recentChat.slice(-limit).map((m) => ({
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

  getCortexBoardSnapshot(nowMs = Date.now(), { role = "agent" } = {}) {
    const lastSpokeAgeSec = this.cortexBoard.lastSpokeMs
      ? Number((Math.max(0, nowMs - this.cortexBoard.lastSpokeMs) / 1000).toFixed(1))
      : null;
    const isFast = role === "fast" || role === "fast_pilot";
    const rawPolicy = this.cortexBoard.activePolicy;
    let activePolicy = rawPolicy;
    if (isFast && rawPolicy && rawPolicy.secret) {
      // Anti-"Pink Elephant" isolation: lightweight fast models leak negative-constraint secrets.
      // Strip strategic intent/name/gameplan and expose ONLY the live voiceMask + stance!
      activePolicy = {
        active: true,
        secret: true,
        stance: rawPolicy.stance || "default",
        voiceMask: rawPolicy.voiceMask || null
      };
    }
    return {
      ...this.cortexBoard,
      activePolicy,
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
        by: String(patch.by || "cortex").slice(0, 24),
        text: patch.addNote.trim().slice(0, 180)
      });
      if (b.notes.length > 6) b.notes.shift();
    }
    if (patch.clearNotes) b.notes = [];
    if (patch.activePolicy !== undefined) b.activePolicy = patch.activePolicy;
    b.updatedAt = new Date().toISOString();
    return this.getCortexBoardSnapshot();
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
        ? 3.5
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

    // 2. Same topic collision within 7 seconds across sibling tiers (e.g., both commenting round_end or same lore!)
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

  wait({ since = 0, types = null, timeoutMs = 20000, role = "agent", req = null }) {
    const isDoorbell = role === "doorbell";
    if (!isDoorbell) this.noteAgentActivity();

    const matches = this.recentEvents.filter((e) => e.seq > since && (!types || types.has(e.type)));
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
          const list = this.recentEvents.filter((e) => e.seq > since && (!types || types.has(e.type)));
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
  const low = s.toLowerCase();
  if (!s) return { directPrefrontal: false, reason: "empty" };
  // Instant quick-combat / menu pings stay in Fast Pilot (<2s)
  if (/^(стой|постой|погнали|го|старт|жми старт|всё,?\s*погнали|дерзай|болею|вц|ага|ок|окей|да|нет)[!.)\s]*$/i.test(low)) {
    return { directPrefrontal: false, reason: "quick_combat_ping" };
  }
  // Questions, deep topics, pause/break/rom/lore/strategy/code checks wake Prefrontal directly in 0ms!
  if (
    s.length >= 26 ||
    s.includes("?") ||
    /(пауз|перерыв|лор|мозжеч|проверь|ром|диск|пс1|ps1|сег|sega|баг|почему|зачем|как |счёт|счет|память|подда|раската|макивар|бойц|уснул|переведеш)/i.test(low)
  ) {
    return { directPrefrontal: true, reason: "direct_prefrontal_route" };
  }
  return { directPrefrontal: false, reason: "short_banter" };
}

module.exports = { ArenaEventBus, classifyPlayerChatRoute };
