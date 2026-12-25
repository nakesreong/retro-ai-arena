const fs = require("fs");
const path = require("path");

const DEFAULT_REFLEX_TUNING = {
  crouchPunishBias: 0.68,
  jumpKickOverSweepBias: 0.32,
  antiAirAggression: 1.0,
  specialFrequency: 1.0,
  blockRespectFactor: 1.0,
  cornerEscapeUrgency: 0.35,
  rushNoBlockBias: 1.0,
  notes: "",
  updatedAt: null
};

function writeAtomicSynced(filePath, content, keepBackup = false) {
  const tmp = filePath + ".tmp";
  const fd = fs.openSync(tmp, "w");
  try {
    fs.writeSync(fd, content, 0, "utf8");
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  if (keepBackup && fs.existsSync(filePath)) {
    try {
      const existing = fs.readFileSync(filePath, "utf8");
      if (existing && !existing.includes("\u0000")) {
        JSON.parse(existing);
        const bakTmp = filePath + ".bak.tmp";
        const bfd = fs.openSync(bakTmp, "w");
        try {
          fs.writeSync(bfd, existing, 0, "utf8");
          fs.fsyncSync(bfd);
        } finally {
          fs.closeSync(bfd);
        }
        fs.renameSync(bakTmp, filePath + ".bak");
      }
    } catch {
      // Existing primary corrupted; do not overwrite good .bak
    }
  }
  fs.renameSync(tmp, filePath);
}

class DossierStore {
  constructor({ liveDir, historyDir, localPersonaDir, disableLocalPersona = false, defaultPartnerName = "Partner AI" }) {
    this.liveDir = liveDir;
    this.historyDir = historyDir;
    this.localPersonaDir = localPersonaDir;
    this.disableLocalPersona = Boolean(disableLocalPersona);
    this.defaultPartnerName = defaultPartnerName || "Partner AI";
    this.matchLogPath = path.join(liveDir, "match_log.jsonl");
    this.telemetryPath = path.join(liveDir, "telemetry.json");
    this.dossierPath = path.join(liveDir, "session_dossier.json");
    this.rivalryMemoryPath = path.join(liveDir, "RIVALRY_MEMORY.md");
    this.fighterSkillsPath = path.join(liveDir, "fighter_skills.json");
    this.towerDiaryPath = path.join(liveDir, "tower_diary.jsonl");
    this.reflexTuningPath = path.join(localPersonaDir, "reflex_tuning.json");

    fs.mkdirSync(liveDir, { recursive: true });
    fs.mkdirSync(historyDir, { recursive: true });
    fs.mkdirSync(localPersonaDir, { recursive: true });

    this.cachedPersona = { mtimeMs: 0, data: null };
    this.lastAgencyLines = [];
    this.lastMomentLines = [];
    this.stateVersion = 1;
    this.reflexTuning = this.loadReflexTuning();
    this.fighterSkills = this.loadFighterSkills();
    this.dossier = this.loadSessionDossier();
    // v38.8 Fresh Session Set Isolation: never carry over a half-finished `1:1` set from a crashed/previous
    // server process into a brand-new session (which wrongly closed match #80 after 1 round!).
    if (this.dossier.currentSet && (this.dossier.currentSet.p1 !== 0 || this.dossier.currentSet.p2 !== 0)) {
      this.dossier.currentSet = { p1: 0, p2: 0 };
      this.persistDossier();
    }
  }

  bumpVersion() {
    this.stateVersion++;
    return this.stateVersion;
  }

  appendMatchLog(entry) {
    try {
      const line = JSON.stringify({ ts: new Date().toISOString(), ...entry }) + "\n";
      fs.appendFileSync(this.matchLogPath, line, "utf8");
    } catch {
      // Non-fatal
    }
  }

  readRecentMatchLog(limit = 60) {
    try {
      if (!fs.existsSync(this.matchLogPath)) return [];
      const lines = fs.readFileSync(this.matchLogPath, "utf8").trim().split(/\r?\n/).filter(Boolean);
      return lines.slice(-limit).map((l) => {
        try { return JSON.parse(l); } catch { return { raw: l }; }
      });
    } catch {
      return [];
    }
  }

  loadLocalPersona() {
    if (this.disableLocalPersona && !process.env.ARENA_PERSONA_FILE) return null;
    const personaFile = (
      process.env.ARENA_PERSONA_FILE ||
      path.join(this.localPersonaDir, "gaming_persona.json")
    ).trim();
    try {
      if (!fs.existsSync(personaFile)) return null;
      const st = fs.statSync(personaFile);
      if (this.cachedPersona.data && this.cachedPersona.mtimeMs === st.mtimeMs) {
        return this.cachedPersona.data;
      }
      const parsed = JSON.parse(fs.readFileSync(personaFile, "utf8"));
      this.cachedPersona = { mtimeMs: st.mtimeMs, data: parsed };
      return parsed;
    } catch {
      return null;
    }
  }

  loadReflexTuning() {
    try {
      if (fs.existsSync(this.reflexTuningPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.reflexTuningPath, "utf8"));
        if (parsed && typeof parsed === "object") {
          return { ...DEFAULT_REFLEX_TUNING, ...parsed };
        }
      }
    } catch {
      // Fallback
    }
    return { ...DEFAULT_REFLEX_TUNING };
  }

  saveReflexTuning(patch = {}) {
    const clamp = (v, lo, hi, fallback) => {
      const n = Number(v);
      return Number.isFinite(n) ? Number(Math.min(hi, Math.max(lo, n)).toFixed(3)) : fallback;
    };
    const cur = this.reflexTuning;
    this.reflexTuning = {
      crouchPunishBias: clamp(patch.crouchPunishBias, 0.1, 0.95, cur.crouchPunishBias),
      jumpKickOverSweepBias: clamp(patch.jumpKickOverSweepBias, 0.05, 0.9, cur.jumpKickOverSweepBias),
      antiAirAggression: clamp(patch.antiAirAggression, 0.4, 1.8, cur.antiAirAggression),
      specialFrequency: clamp(patch.specialFrequency, 0.3, 1.9, cur.specialFrequency),
      blockRespectFactor: clamp(patch.blockRespectFactor, 0.4, 1.6, cur.blockRespectFactor),
      cornerEscapeUrgency: clamp(patch.cornerEscapeUrgency, 0.1, 0.85, cur.cornerEscapeUrgency),
      rushNoBlockBias: clamp(patch.rushNoBlockBias, 0.4, 1.8, cur.rushNoBlockBias),
      notes: typeof patch.notes === "string" ? patch.notes.slice(0, 320) : cur.notes,
      updatedAt: new Date().toISOString()
    };
    this.bumpVersion();
    try {
      writeAtomicSynced(this.reflexTuningPath, JSON.stringify(this.reflexTuning, null, 2), true);
    } catch {
      // Non-fatal
    }
    return this.reflexTuning;
  }

  loadFighterSkills() {
    for (const candidate of [this.fighterSkillsPath, this.fighterSkillsPath + ".bak"]) {
      try {
        if (!fs.existsSync(candidate)) continue;
        const raw = fs.readFileSync(candidate, "utf8");
        if (!raw || raw.includes("\u0000")) continue;
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && parsed.fighters && typeof parsed.fighters === "object") {
          return parsed;
        }
      } catch {
        // Try fallback
      }
    }
    return { updatedAt: null, fighters: {} };
  }

  getFighterSkills(fighterId = null) {
    if (!this.fighterSkills || !this.fighterSkills.fighters) {
      this.fighterSkills = { updatedAt: null, fighters: {} };
    }
    if (fighterId) {
      const key = String(fighterId).trim().toLowerCase().replace(/[\s-]+/g, "_");
      return this.fighterSkills.fighters[key] || null;
    }
    return this.fighterSkills;
  }

  upsertFighterSkill(patch = {}) {
    if (!patch || !patch.fighter) {
      throw new Error("Missing 'fighter' id for skill update");
    }
    const key = String(patch.fighter).trim().toLowerCase().replace(/[\s-]+/g, "_").slice(0, 40);
    if (!key) throw new Error("Invalid 'fighter' id");
    if (!this.fighterSkills || !this.fighterSkills.fighters) {
      this.fighterSkills = { updatedAt: null, fighters: {} };
    }

    const cur = this.fighterSkills.fighters[key] || {
      fighter: key,
      archetype: "",
      gameplan: "",
      counterPlan: "",
      strengths: "",
      weaknesses: "",
      signaturePatterns: [],
      strongVs: [],
      weakVs: [],
      learnedFromPlayer: [],
      learnedFromSelf: [],
      updatedAt: null
    };

    const mergeStrings = (existing, incoming, maxItems = 14, maxLen = 220) => {
      const out = Array.isArray(existing) ? [...existing] : [];
      const items = Array.isArray(incoming)
        ? incoming
        : typeof incoming === "string" && incoming.trim()
        ? [incoming]
        : [];
      for (const rawItem of items) {
        const clean = String(rawItem || "").trim().slice(0, maxLen);
        if (!clean) continue;
        const low = clean.toLowerCase();
        if (!out.some((x) => String(x).toLowerCase() === low)) {
          out.push(clean);
        }
      }
      return out.slice(-maxItems);
    };

    const next = {
      ...cur,
      fighter: key,
      archetype: typeof patch.archetype === "string" ? patch.archetype.trim().slice(0, 120) : cur.archetype,
      gameplan: typeof patch.gameplan === "string" ? patch.gameplan.trim().slice(0, 420) : cur.gameplan,
      counterPlan: typeof patch.counterPlan === "string" ? patch.counterPlan.trim().slice(0, 420) : (cur.counterPlan || ""),
      strengths: typeof patch.strengths === "string" ? patch.strengths.trim().slice(0, 260) : cur.strengths,
      weaknesses: typeof patch.weaknesses === "string" ? patch.weaknesses.trim().slice(0, 260) : cur.weaknesses,
      signaturePatterns: mergeStrings(cur.signaturePatterns, patch.signaturePatterns, 12, 180),
      strongVs: mergeStrings(cur.strongVs, patch.strongVs, 10, 60),
      weakVs: mergeStrings(cur.weakVs, patch.weakVs, 10, 60),
      learnedFromPlayer: mergeStrings(cur.learnedFromPlayer, patch.learnedFromPlayer, 16, 260),
      learnedFromSelf: mergeStrings(cur.learnedFromSelf, patch.learnedFromSelf, 16, 260),
      updatedAt: new Date().toISOString()
    };

    this.fighterSkills.fighters[key] = next;
    this.fighterSkills.updatedAt = next.updatedAt;
    this.bumpVersion();
    try {
      writeAtomicSynced(this.fighterSkillsPath, JSON.stringify(this.fighterSkills, null, 2), true);
    } catch {
      // Non-fatal
    }
    this.persistRivalryMemoryMd();
    return next;
  }

  createEmptyConsolidation() {
    return {
      lastConsolidatedAt: new Date().toISOString(),
      roundsSince: 0,
      gambitsSince: 0,
      swingsSince: 0,
      p1SpecialsSince: 0,
      gambitBreakdown: {},
      notifiedForCycle: false
    };
  }

  getConsolidationStatus() {
    const c = this.dossier.consolidation || (this.dossier.consolidation = this.createEmptyConsolidation());
    const loadPct = Math.min(
      100,
      Math.round((c.roundsSince || 0) * 9 + (c.gambitsSince || 0) * 4 + (c.swingsSince || 0) * 1.5)
    );
    return {
      ...c,
      telemetryLoadPct: loadPct,
      ready: loadPct >= 100
    };
  }

  createEmptyTowerStats() {
    return {
      runs: 0,
      currentStreak: 0,
      bestStreak: 0,
      totalMatchesWon: 0,
      totalMatchesLost: 0,
      totalRoundsWon: 0,
      totalRoundsLost: 0,
      currentSet: { cpu: 0, p2: 0 },
      currentFighter: null,
      lastCpuOpponent: null,
      bossesBeaten: [],
      byFighter: {},
      recentOpponents: []
    };
  }

  ensureTowerStats() {
    if (!this.dossier.towerStats || typeof this.dossier.towerStats !== "object") {
      this.dossier.towerStats = this.createEmptyTowerStats();
    }
    const ts = this.dossier.towerStats;
    if (!ts.currentSet) ts.currentSet = { cpu: 0, p2: 0 };
    if (!ts.byFighter) ts.byFighter = {};
    if (!Array.isArray(ts.bossesBeaten)) ts.bossesBeaten = [];
    if (!Array.isArray(ts.recentOpponents)) ts.recentOpponents = [];
    return ts;
  }

  appendTowerDiary(entry) {
    try {
      const line = JSON.stringify({ ts: new Date().toISOString(), ...entry });
      fs.appendFileSync(this.towerDiaryPath, line + "\n", "utf8");
    } catch {
      // Non-fatal
    }
  }

  readRecentTowerDiary(limit = 30) {
    try {
      if (!fs.existsSync(this.towerDiaryPath)) return [];
      const lines = fs.readFileSync(this.towerDiaryPath, "utf8").trim().split("\n").filter(Boolean);
      return lines.slice(-limit).map((l) => {
        try { return JSON.parse(l); } catch { return { raw: l }; }
      });
    } catch {
      return [];
    }
  }

  createEmptyDossier() {
    return {
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      romName: null,
      playerName: "Player 1",
      partnerName: this.defaultPartnerName || "Partner AI",
      matchScore: { p1: 0, p2: 0 },
      matchesPlayed: 0,
      currentSet: { p1: 0, p2: 0 },
      seriesScore: { p1: 0, p2: 0, draws: 0 },
      roundsPlayed: 0,
      towerStats: this.createEmptyTowerStats(),
      opponentModel: {
        totalPunches: 0,
        totalKicks: 0,
        totalBlocks: 0,
        totalJumps: 0,
        totalRuns: 0,
        avgBlockRatio: 0,
        specialCounts: {}
      },
      gambitStats: {
        armed: 0,
        hits: 0,
        punished: 0,
        whiffed: 0,
        recent: []
      },
      consolidation: this.createEmptyConsolidation(),
      fighterStats: { p1: {}, p2: {} },
      highlights: [],
      notes: []
    };
  }

  loadSessionDossier() {
    for (const candidate of [this.dossierPath, this.dossierPath + ".bak"]) {
      try {
        if (!fs.existsSync(candidate)) continue;
        const raw = fs.readFileSync(candidate, "utf8");
        if (!raw || raw.includes("\u0000")) continue;
        const parsed = JSON.parse(raw);
        if (parsed && parsed.seriesScore) {
          if (!parsed.matchScore) parsed.matchScore = { p1: 0, p2: 0 };
          if (!Number.isFinite(parsed.matchesPlayed)) parsed.matchesPlayed = (parsed.matchScore.p1 || 0) + (parsed.matchScore.p2 || 0);
          if (!parsed.currentSet) parsed.currentSet = { p1: 0, p2: 0 };
          if (!parsed.consolidation) parsed.consolidation = this.createEmptyConsolidation();
          if (!parsed.fighterStats) parsed.fighterStats = { p1: {}, p2: {} };
          if (!parsed.fighterStats.p1) parsed.fighterStats.p1 = {};
          if (!parsed.fighterStats.p2) parsed.fighterStats.p2 = {};
          if (parsed.opponentModel?.specialCounts && typeof parsed.opponentModel.specialCounts === "object") {
            const normCounts = {};
            const lowerToCanon = new Map();
            for (const [k, v] of Object.entries(parsed.opponentModel.specialCounts)) {
              const low = String(k).toLowerCase();
              const canon =
                low === "sweep" ? "Sweep" :
                low === "uppercut" ? "Uppercut" :
                lowerToCanon.get(low) || k;
              lowerToCanon.set(low, canon);
              normCounts[canon] = (normCounts[canon] || 0) + (Number(v) || 0);
            }
            parsed.opponentModel.specialCounts = normCounts;
          }
          return parsed;
        }
      } catch {
        // Try next candidate
      }
    }
    return this.createEmptyDossier();
  }

  persistDossier() {
    this.dossier.updatedAt = new Date().toISOString();
    this.bumpVersion();
    try {
      writeAtomicSynced(this.dossierPath, JSON.stringify(this.dossier, null, 2), true);
    } catch {
      // Non-fatal
    }
    this.persistRivalryMemoryMd();
  }

  persistRivalryMemoryMd(lastSummaryText = null, agencyLines = null, momentLines = null) {
    try {
      if (lastSummaryText) {
        this.dossier.lastChronicle = {
          ts: new Date().toISOString(),
          text: String(lastSummaryText).slice(0, 700)
        };
      }
      if (Array.isArray(agencyLines)) {
        this.lastAgencyLines = agencyLines.slice(-8);
      }
      if (Array.isArray(momentLines)) {
        this.lastMomentLines = momentLines.slice(-10);
      }
      const d = this.dossier;
      const p1 = d.playerName || "Player 1";
      const p2 = d.partnerName || "Partner AI";
      const ms = d.matchScore || { p1: 0, p2: 0 };
      const sc = d.seriesScore || { p1: 0, p2: 0, draws: 0 };
      const om = d.opponentModel || {};
      const gs = d.gambitStats || { hits: 0, punished: 0, whiffed: 0 };
      const blockPct = Math.round((om.avgBlockRatio || 0) * 100);
      const topSpecials = Object.entries(om.specialCounts || {})
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([k, v]) => `${k} (${v})`)
        .join(", ");

      const lines = [
        `# Retro AI Arena — Shared Rivalry Memory`,
        ``,
        `> Auto-updated after every match/round. Reference this file in \`AGENTS.md\`, \`CLAUDE.md\`, or \`.cursorrules\` so your coding partner remembers your lunch-break fighting sessions.`,
        ``,
        `- **Updated:** ${d.updatedAt || new Date().toISOString()}`,
        `- **Players:** ${p1} (1P) vs ${p2} (2P)`,
        `- **Last Game:** ${d.romName || "none yet"}`,
        `- **Match Score (Sets Won):** **${p1} ${ms.p1} : ${ms.p2} ${p2}** (matches: ${d.matchesPlayed || 0})`,
        `- **Round Score (All-Time Rounds):** ${p1} ${sc.p1} : ${sc.p2} ${p2} (draws: ${sc.draws || 0}, rounds: ${d.roundsPlayed || 0})`,
        `- **${p1}'s Observed Style:** Block ratio \`${blockPct}%\` | Punches ${om.totalPunches || 0}, Kicks ${om.totalKicks || 0}, Jumps ${om.totalJumps || 0}${topSpecials ? ` | Signature moves: ${topSpecials}` : ""}`,
        `- **${p2}'s Gambits:** ${gs.hits || 0} HIT / ${gs.punished || 0} PUNISHED / ${gs.whiffed || 0} WHIFFED`
      ];

      const p2Fighters = Object.entries(d.fighterStats?.p2 || {})
        .filter(([, s]) => (s.wins || 0) + (s.losses || 0) > 0)
        .sort((a, b) => (b[1].wins || 0) - (a[1].wins || 0))
        .slice(0, 6)
        .map(([id, s]) => `${id} (${s.wins || 0}W-${s.losses || 0}L)`)
        .join(", ");
      if (p2Fighters) {
        lines.push(`- **${p2}'s Fighter Resonance:** ${p2Fighters}`);
      }

      const learnedIds = Object.keys(this.fighterSkills?.fighters || {});
      if (learnedIds.length > 0) {
        lines.push(`- **Learned Fighter Skills (${learnedIds.length}):** ${learnedIds.slice(0, 10).join(", ")}`);
      }

      const notes = (d.notes || []).slice(-6);
      if (notes.length > 0) {
        lines.push(``, `## Partner Notes`);
        for (const n of notes) lines.push(`- ${n.text}`);
      }

      const highlights = (d.highlights || []).slice(-8);
      if (highlights.length > 0) {
        lines.push(``, `## Recent Highlights`);
        for (const h of highlights) lines.push(`- ${h.text}`);
      }

      if (this.lastMomentLines && this.lastMomentLines.length > 0) {
        lines.push(``, `## Lived Moment Stream (First-Person Experience)`);
        for (const mLine of this.lastMomentLines.slice(-8)) lines.push(mLine);
      }

      if (this.lastAgencyLines && this.lastAgencyLines.length > 0) {
        lines.push(``, `## Recent Agency Decisions (My Choices & Outcomes)`);
        for (const aLine of this.lastAgencyLines.slice(-6)) lines.push(aLine);
      }

      if (d.lastChronicle?.text) {
        lines.push(``, `## Last Match Chronicle (${d.lastChronicle.ts.slice(0, 10)})`, d.lastChronicle.text);
      }

      const tmp = this.rivalryMemoryPath + ".tmp";
      fs.writeFileSync(tmp, lines.join("\n") + "\n", "utf8");
      fs.renameSync(tmp, this.rivalryMemoryPath);
    } catch {
      // Non-fatal
    }
  }

  addHighlight(text) {
    if (!text) return;
    this.dossier.highlights.push({ ts: new Date().toISOString(), text: String(text).slice(0, 180) });
    if (this.dossier.highlights.length > 24) this.dossier.highlights.shift();
  }

  resetDossier({ romName, playerName, partnerName } = {}) {
    this.dossier = this.createEmptyDossier();
    if (romName) this.dossier.romName = romName;
    if (playerName) this.dossier.playerName = playerName;
    if (partnerName) this.dossier.partnerName = partnerName;
    this.persistDossier();
    return this.dossier;
  }

  addNote(text) {
    if (!text) return this.dossier.notes.length;
    this.dossier.notes.push({ ts: new Date().toISOString(), text: String(text).slice(0, 260) });
    if (this.dossier.notes.length > 20) this.dossier.notes.shift();
    this.persistDossier();
    return this.dossier.notes.length;
  }

  resetConsolidation() {
    this.dossier.consolidation = this.createEmptyConsolidation();
    this.persistDossier();
    return this.getConsolidationStatus();
  }

  resetCurrentSet() {
    if (!this.dossier.currentSet) {
      this.dossier.currentSet = { p1: 0, p2: 0 };
      return;
    }
    if (this.dossier.currentSet.p1 !== 0 || this.dossier.currentSet.p2 !== 0) {
      this.dossier.currentSet = { p1: 0, p2: 0 };
      this.persistDossier();
    }
  }

  recordRoundEnd({
    winner,
    p1Hp,
    p2Hp,
    p1Stats,
    cpuOpponent,
    matchMode,
    p1Fighter = null,
    p2Fighter = null,
    p1Wins = null,
    p2Wins = null
  }) {
    // Isolate BOTH Arcade Tower modes (P1 vs CPU and P2 vs CPU) from personal PvP series score!
    const isTowerCpu = Boolean(
      cpuOpponent ||
      matchMode === "TOWER_P1_VS_CPU" ||
      matchMode === "TOWER_P2_VS_CPU"
    );

    if (!this.dossier.matchScore) this.dossier.matchScore = { p1: 0, p2: 0 };
    if (!Number.isFinite(this.dossier.matchesPlayed)) this.dossier.matchesPlayed = 0;
    if (!this.dossier.currentSet) this.dossier.currentSet = { p1: 0, p2: 0 };

    let matchWinner = null;
    let towerMatchWinner = null;
    let towerStreakBefore = 0;

    if (matchMode === "TOWER_P2_VS_CPU") {
      // Autonomous Tower Dojo (AI vs CPU): track ladder streaks & boss kills completely separately from PvP!
      const ts = this.ensureTowerStats();
      towerStreakBefore = ts.currentStreak || 0;
      const fKey = String(p2Fighter || "unknown").toLowerCase().slice(0, 32);
      const cpuKey = String(p1Fighter || "cpu").toLowerCase().slice(0, 32);
      ts.currentFighter = fKey;
      ts.lastCpuOpponent = cpuKey;

      if (winner === "p2") ts.totalRoundsWon = (ts.totalRoundsWon || 0) + 1;
      else if (winner === "p1") ts.totalRoundsLost = (ts.totalRoundsLost || 0) + 1;

      const hasRamWins = Number.isFinite(p1Wins) && Number.isFinite(p2Wins) && p1Wins !== null && p2Wins !== null;
      const nextSet = {
        cpu: Number(ts.currentSet?.cpu || 0),
        p2: Number(ts.currentSet?.p2 || 0)
      };
      if (winner === "p2") {
        nextSet.p2 += 1;
        if (hasRamWins) {
          nextSet.p2 = Math.max(nextSet.p2, Math.max(0, p2Wins));
          nextSet.cpu = Math.max(0, p1Wins);
        }
        if (nextSet.p2 >= 2) towerMatchWinner = "p2";
      } else if (winner === "p1") {
        nextSet.cpu += 1;
        if (hasRamWins) {
          nextSet.cpu = Math.max(nextSet.cpu, Math.max(0, p1Wins));
          nextSet.p2 = Math.max(0, p2Wins);
        }
        if (nextSet.cpu >= 2) towerMatchWinner = "cpu";
      }
      ts.currentSet = nextSet;

      const nowMs = Date.now();
      if (towerMatchWinner && nowMs - (this._lastTowerMatchMs || 0) > 3500) {
        this._lastTowerMatchMs = nowMs;
        ts.currentSet = { cpu: 0, p2: 0 };
        const frec = ts.byFighter[fKey] || (ts.byFighter[fKey] = { wins: 0, losses: 0, bestStreak: 0, bossesBeaten: [] });
        if (towerMatchWinner === "p2") {
          ts.totalMatchesWon = (ts.totalMatchesWon || 0) + 1;
          ts.currentStreak = (ts.currentStreak || 0) + 1;
          if (ts.currentStreak > (ts.bestStreak || 0)) ts.bestStreak = ts.currentStreak;
          frec.wins++;
          if (ts.currentStreak > (frec.bestStreak || 0)) frec.bestStreak = ts.currentStreak;
          if (["motaro", "shao_kahn", "goro", "kintaro"].includes(cpuKey)) {
            if (!ts.bossesBeaten.includes(cpuKey)) ts.bossesBeaten.push(cpuKey);
            if (!frec.bossesBeaten.includes(cpuKey)) frec.bossesBeaten.push(cpuKey);
          }
        } else {
          ts.totalMatchesLost = (ts.totalMatchesLost || 0) + 1;
          ts.runs = (ts.runs || 0) + 1;
          ts.currentStreak = 0;
          frec.losses++;
        }
        ts.recentOpponents.push({
          ts: new Date(nowMs).toISOString(),
          fighter: fKey,
          cpu: cpuKey,
          won: towerMatchWinner === "p2",
          p2Hp: Number(p2Hp) || 0,
          cpuHp: Number(p1Hp) || 0,
          streakAfter: ts.currentStreak
        });
        if (ts.recentOpponents.length > 20) ts.recentOpponents.shift();
      } else if (towerMatchWinner) {
        towerMatchWinner = null;
      }
    } else if (!isTowerCpu) {
      this.dossier.roundsPlayed++;
      if (winner === "p1") this.dossier.seriesScore.p1++;
      else if (winner === "p2") this.dossier.seriesScore.p2++;
      else this.dossier.seriesScore.draws++;

      // Track full best-of-3 match (set) wins separately from individual round wins.
      // IMPORTANT: On PS1 MK Trilogy, HP hits 0 during FINISH HIM! ~1-3s BEFORE RAM increments p1Wins/p2Wins
      // from 1->2 on ROUND_VICTORY. Taking max(prevSet[winner] + 1, ramWins) guarantees the clinching 2nd round
      // NEVER gets overwritten back to 1 on fast CONTINUE transitions!
      const hasRamWins = Number.isFinite(p1Wins) && Number.isFinite(p2Wins) && p1Wins !== null && p2Wins !== null;
      const prevSet = {
        p1: Number(this.dossier.currentSet?.p1 || 0),
        p2: Number(this.dossier.currentSet?.p2 || 0)
      };
      if (winner === "p1" || winner === "p2") {
        const nextSet = { ...prevSet };
        nextSet[winner] = prevSet[winner] + 1;
        if (hasRamWins) {
          const ramP1 = Math.max(0, p1Wins);
          const ramP2 = Math.max(0, p2Wins);
          nextSet.p1 = winner === "p1" ? Math.max(nextSet.p1, ramP1) : ramP1;
          nextSet.p2 = winner === "p2" ? Math.max(nextSet.p2, ramP2) : ramP2;
        }
        this.dossier.currentSet = nextSet;
        if (nextSet[winner] >= 2) matchWinner = winner;
      } else if (hasRamWins) {
        this.dossier.currentSet = { p1: Math.max(0, p1Wins), p2: Math.max(0, p2Wins) };
      }

      const nowMs = Date.now();
      if (matchWinner && nowMs - (this._lastMatchWinMs || 0) > 3500) {
        this._lastMatchWinMs = nowMs;
        this.dossier.matchesPlayed++;
        this.dossier.matchScore[matchWinner]++;
        this.dossier.currentSet = { p1: 0, p2: 0 };
      } else if (matchWinner) {
        matchWinner = null;
      }

      // Per-fighter resonance stats (helps Prefrontal discover which fighters click best!)
      if (!this.dossier.fighterStats) this.dossier.fighterStats = { p1: {}, p2: {} };
      const bumpFighter = (side, fId, won, lost, hpLeft, wonMatch, lostMatch) => {
        if (!fId) return;
        const key = String(fId).toLowerCase().slice(0, 32);
        const map = this.dossier.fighterStats[side] || (this.dossier.fighterStats[side] = {});
        const rec = map[key] || (map[key] = { wins: 0, losses: 0, draws: 0, matchWins: 0, matchLosses: 0, avgWinHp: 0 });
        if (rec.matchWins === undefined) rec.matchWins = 0;
        if (rec.matchLosses === undefined) rec.matchLosses = 0;
        if (won) {
          const prevW = rec.wins;
          rec.wins++;
          rec.avgWinHp = Math.round(((rec.avgWinHp * prevW) + (Number(hpLeft) || 0)) / rec.wins);
        } else if (lost) {
          rec.losses++;
        } else {
          rec.draws++;
        }
        if (wonMatch) rec.matchWins++;
        else if (lostMatch) rec.matchLosses++;
      };
      bumpFighter("p1", p1Fighter, winner === "p1", winner === "p2", p1Hp, matchWinner === "p1", matchWinner === "p2");
      bumpFighter("p2", p2Fighter, winner === "p2", winner === "p1", p2Hp, matchWinner === "p2", matchWinner === "p1");

      if (p1Stats) {
        const om = this.dossier.opponentModel;
        om.totalPunches += p1Stats.punches || 0;
        om.totalKicks += p1Stats.kicks || 0;
        om.totalBlocks += p1Stats.blocks || 0;
        om.totalJumps += p1Stats.jumps || 0;
        om.totalRuns += p1Stats.runs || 0;
        const denom = om.totalPunches + om.totalKicks + om.totalBlocks + om.totalJumps;
        om.avgBlockRatio = denom > 0 ? Number((om.totalBlocks / denom).toFixed(2)) : 0;
      }
    }

    if (!this.dossier.consolidation) this.dossier.consolidation = this.createEmptyConsolidation();
    this.dossier.consolidation.roundsSince = (this.dossier.consolidation.roundsSince || 0) + 1;

    const p1Name = this.dossier.playerName || "Player 1";
    const p2Name = this.dossier.partnerName || "Partner AI";
    let winLabel;
    if (matchMode === "TOWER_P1_VS_CPU") {
      winLabel = winner === "p1"
        ? `${p1Name} beat Arcade CPU (${p1Hp}% vs ${p2Hp}%)`
        : `Arcade CPU beat ${p1Name} (${p2Hp}% vs ${p1Hp}%)`;
    } else if (isTowerCpu) {
      winLabel = winner === "p2"
        ? `${p2Name} beat Arcade CPU (${p2Hp}% vs ${p1Hp}%)`
        : `Arcade CPU beat ${p2Name} (${p1Hp}% vs ${p2Hp}%)`;
    } else if (matchWinner === "p1") {
      winLabel = `${p1Name} won MATCH #${this.dossier.matchesPlayed} (${p1Fighter || "1P"} vs ${p2Fighter || "2P"}, ${p1Hp}% HP)`;
    } else if (matchWinner === "p2") {
      winLabel = `${p2Name} won MATCH #${this.dossier.matchesPlayed} (${p2Fighter || "2P"} vs ${p1Fighter || "1P"}, ${p2Hp}% HP)`;
    } else if (winner === "p1") {
      winLabel = `${p1Name} won round #${this.dossier.roundsPlayed} (${p1Hp}% vs ${p2Hp}%)`;
    } else if (winner === "p2") {
      winLabel = `${p2Name} won round #${this.dossier.roundsPlayed} (${p2Hp}% vs ${p1Hp}%)`;
    } else {
      winLabel = `Draw on round #${this.dossier.roundsPlayed}`;
    }

    this.addHighlight(winLabel);
    this.persistDossier();
    return {
      isTowerCpu,
      matchWinner,
      towerMatchWinner,
      towerStreakBefore,
      towerStats: this.ensureTowerStats(),
      matchScore: this.dossier.matchScore,
      matchesPlayed: this.dossier.matchesPlayed,
      currentSet: this.dossier.currentSet,
      seriesScore: this.dossier.seriesScore,
      consolidation: this.getConsolidationStatus()
    };
  }

  recordGambitEvent(ev, { isTowerCpu = false } = {}) {
    if (ev.type === "armed") {
      if (!isTowerCpu) {
        this.dossier.gambitStats.armed++;
        this.persistDossier();
      }
      return null;
    }
    if (ev.type === "resolved" && ev.result) {
      const r = ev.result;
      if (!isTowerCpu) {
        if (r.outcome === "HIT") this.dossier.gambitStats.hits++;
        else if (r.outcome === "PUNISHED") this.dossier.gambitStats.punished++;
        else this.dossier.gambitStats.whiffed++;
        this.dossier.gambitStats.recent.push(r);
        if (this.dossier.gambitStats.recent.length > 10) this.dossier.gambitStats.recent.shift();
      }

      if (!this.dossier.consolidation) this.dossier.consolidation = this.createEmptyConsolidation();
      this.dossier.consolidation.gambitsSince = (this.dossier.consolidation.gambitsSince || 0) + 1;
      const gb = this.dossier.consolidation.gambitBreakdown;
      if (!gb[r.id]) gb[r.id] = { hit: 0, punished: 0, whiffed: 0 };
      if (r.outcome === "HIT") gb[r.id].hit++;
      else if (r.outcome === "PUNISHED") gb[r.id].punished++;
      else gb[r.id].whiffed++;

      this.addHighlight(`${isTowerCpu ? "[Tower] " : ""}Gambit ${r.id} -> ${r.outcome} (+${r.dmgDealt}/-${r.dmgTaken} HP)`);
      this.persistDossier();
      return r;
    }
    return null;
  }

  recordP1Special(spec, { isTowerCpu = false } = {}) {
    if (!spec?.name) return;
    if (!isTowerCpu) {
      const om = this.dossier.opponentModel;
      const counts = om.specialCounts || (om.specialCounts = {});
      const rawName = String(spec.name).trim();
      const low = rawName.toLowerCase();
      let targetKey = low === "sweep" ? "Sweep" : low === "uppercut" ? "Uppercut" : rawName;
      if (!(targetKey in counts)) {
        const existing = Object.keys(counts).find((k) => k.toLowerCase() === low);
        if (existing) targetKey = existing;
      }
      counts[targetKey] = (counts[targetKey] || 0) + 1;
    }
    if (this.dossier.consolidation) {
      this.dossier.consolidation.p1SpecialsSince = (this.dossier.consolidation.p1SpecialsSince || 0) + 1;
    }
    this.persistDossier();
  }

  saveMatchSummary({ latestState, summary = "", consolidate = false, agencyLines = [], momentLines = [], tower = false }) {
    const isTower = Boolean(tower || latestState.sessionMode === "tower_solo" || latestState.matchMode === "TOWER_P2_VS_CPU");
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const outPath = path.join(this.historyDir, `match_${stamp}.md`);
    const ms = this.dossier.matchScore || { p1: 0, p2: 0 };
    const ts = this.ensureTowerStats();
    const cleanAgency = Array.isArray(agencyLines) ? agencyLines.filter(Boolean) : [];
    const cleanMoments = Array.isArray(momentLines) ? momentLines.filter(Boolean) : [];
    const mdParts = isTower
      ? [
          `# Solo Arcade Tower Chronicle — ${new Date().toISOString()}`,
          `- **ROM:** ${latestState.romName || "unknown"} (${latestState.system || "psx"})`,
          `- **Session Mode:** tower_solo (${latestState.partnerName || "Partner AI"} vs Arcade CPU)`,
          `- **Tower Progress:** Streak ${ts.currentStreak} (Best: ${ts.bestStreak}) | Matches ${ts.totalMatchesWon}W-${ts.totalMatchesLost}L | Rounds ${ts.totalRoundsWon}W-${ts.totalRoundsLost}L | Runs: ${ts.runs}`,
          `- **Bosses Defeated:** ${ts.bossesBeaten.length ? ts.bossesBeaten.join(", ") : "none yet"}`,
          `- **Active Fighter:** ${ts.currentFighter || latestState.p2Fighter || "unknown"} (Last CPU: ${ts.lastCpuOpponent || latestState.p1Fighter || "unknown"})`,
          `- **PvP Rivalry Score (Isolated & Untouched):** ${ms.p1} : ${ms.p2}`,
          "",
          "## Tower Dojo Reflections & Engram Evolution",
          summary || "(no summary provided)",
          ""
        ]
      : [
          `# Match Chronicle — ${new Date().toISOString()}`,
          `- **ROM:** ${latestState.romName || "unknown"} (${latestState.system || "md"})`,
          `- **Session Mode:** ${latestState.sessionMode || "fighting_2p"}`,
          `- **Players:** ${latestState.playerName || "Player 1"} vs ${latestState.partnerName || "Partner AI"}`,
          `- **Match Score (Sets Won):** ${ms.p1} : ${ms.p2} (matches: ${this.dossier.matchesPlayed || 0})`,
          `- **Round Score (All-Time):** ${this.dossier.seriesScore.p1} : ${this.dossier.seriesScore.p2} (draws: ${this.dossier.seriesScore.draws}, rounds: ${this.dossier.roundsPlayed || 0})`,
          `- **Final HP Snapshot:** P1=${latestState.p1Hp}% | P2=${latestState.p2Hp}%`,
          `- **Gambit Record:** ${this.dossier.gambitStats.hits} HIT / ${this.dossier.gambitStats.punished} PUNISHED / ${this.dossier.gambitStats.whiffed} WHIFFED`,
          "",
          "## Session Reflections & Highlights",
          summary || "(no summary provided)",
          ""
        ];
    if (cleanMoments.length > 0) {
      mdParts.push("## Lived Moment Stream (First-Person Experience)", ...cleanMoments, "");
    }
    if (cleanAgency.length > 0) {
      mdParts.push("## Agency Ledger (My Decisions & Outcomes)", ...cleanAgency, "");
    }
    const md = mdParts.join("\n");
    writeAtomicSynced(outPath, md, false);
    if (consolidate) {
      this.dossier.consolidation = this.createEmptyConsolidation();
    }
    this.persistRivalryMemoryMd(summary || "", cleanAgency, cleanMoments);
    this.persistDossier();
    this.appendMatchLog({
      event: "match_summary_saved",
      file: path.basename(outPath),
      consolidated: Boolean(consolidate),
      summary: summary || ""
    });
    return {
      file: outPath,
      rivalryMemory: this.rivalryMemoryPath,
      consolidation: this.getConsolidationStatus()
    };
  }

  persistTelemetry(latestTelemetry, { force = false } = {}) {
    const now = Date.now();
    if (!force && this._lastTelPersistMs && now - this._lastTelPersistMs < 1500) return;
    this._lastTelPersistMs = now;
    try {
      const tmp = this.telemetryPath + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(latestTelemetry, null, 2), "utf8");
      fs.renameSync(tmp, this.telemetryPath);
    } catch {
      // Non-fatal
    }
  }

  persistLiveState(latestState, { force = false } = {}) {
    const now = Date.now();
    const stateSig = `${latestState?.inMatch}|${latestState?.ramScreen}|${latestState?.paused}|${latestState?.p2Fighter}|${latestState?.p1Fighter}|${latestState?.connected}`;
    if (!force && stateSig === this._lastStatePersistSig && this._lastStatePersistMs && now - this._lastStatePersistMs < 1800) {
      return;
    }
    this._lastStatePersistSig = stateSig;
    this._lastStatePersistMs = now;
    try {
      const out = path.join(this.liveDir, "match_state.json");
      const tmp = out + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(latestState, null, 2), "utf8");
      fs.renameSync(tmp, out);
    } catch {
      // Non-fatal
    }
  }

  persistLiveFrame(buf) {
    try {
      const out = path.join(this.liveDir, "frame.png");
      const tmp = out + ".tmp";
      fs.writeFileSync(tmp, buf);
      fs.renameSync(tmp, out);
    } catch {
      // Non-fatal
    }
  }
}

module.exports = { DossierStore, DEFAULT_REFLEX_TUNING };
