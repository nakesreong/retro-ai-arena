// Hidden Internal Agency Ledger (v27.1 — Efference Copy + Outcome Attribution)
// Privately records Tier 2 Prefrontal's intentional decisions ("I chose X because Y") across BOTH
// fighting games (MK Trilogy, Tekken) and 2P Co-op / Freehand games (Metal Slug X, PS1 Diablo),
// pairs each decision with its observed outcome (round win/loss, HP swings, branchStats ROI,
// stance duration/ticks, or explicit self-reflection), and feeds concise decision-outcome chronicles
// into match_history/*.md and RIVALRY_MEMORY.md for cross-session resonance memory.
//
// Strictly hidden from the browser UI and stripped from Tier 1 Fast Pilot snapshots.

const fs = require("fs");
const path = require("path");

const VALID_VERDICTS = new Set(["paid_off", "backfired", "mixed", "noted"]);
const VALID_KINDS = new Set([
  "policy_author",
  "stance_switch",
  "pick_fighter",
  "finisher",
  "gambit",
  "mode_switch",
  "ram_map",
  "reflection",
  "tactical"
]);

class AgencyLedger {
  constructor({ liveDir }) {
    this.liveDir = liveDir;
    this.journalPath = path.join(liveDir, "agency_journal.jsonl");
    fs.mkdirSync(liveDir, { recursive: true });
    this.entries = [];
    this.entriesById = new Map();
    this.openIds = new Set();
    this.sessionStartedAtMs = Date.now();
    this._loadExisting();
  }

  _loadExisting() {
    try {
      if (!fs.existsSync(this.journalPath)) return;
      const lines = fs.readFileSync(this.journalPath, "utf8").split(/\r?\n/).filter(Boolean);
      // Reconstruct the latest ~400 entries in memory (full history remains durable on disk)
      const tail = lines.slice(-800);
      for (const line of tail) {
        try {
          const rec = JSON.parse(line);
          if (rec.op === "decision" && rec.id) {
            const entry = {
              id: rec.id,
              ts: rec.ts,
              tsMs: Date.parse(rec.ts) || Date.now(),
              rom: rec.rom || null,
              sessionMode: rec.sessionMode || "fighting_2p",
              kind: rec.kind || "tactical",
              decision: rec.decision || "",
              rationale: rec.rationale || "",
              auto: Boolean(rec.auto),
              context: rec.context || {},
              outcome: rec.outcome || null
            };
            this.entries.push(entry);
            this.entriesById.set(entry.id, entry);
            if (!entry.outcome) this.openIds.add(entry.id);
          } else if (rec.op === "outcome" && rec.id && this.entriesById.has(rec.id)) {
            const target = this.entriesById.get(rec.id);
            target.outcome = {
              resolvedAt: rec.resolvedAt,
              verdict: rec.verdict || "noted",
              summary: rec.summary || "",
              metrics: rec.metrics || null
            };
            this.openIds.delete(rec.id);
          }
        } catch {
          // Ignore malformed line
        }
      }
      if (this.entries.length > 300) {
        this.entries = this.entries.slice(-300);
      }
    } catch {
      // Non-fatal
    }
  }

  _appendRecord(obj) {
    try {
      fs.appendFileSync(this.journalPath, JSON.stringify(obj) + "\n", "utf8");
    } catch {
      // Non-fatal
    }
  }

  _buildContext(latestState = null, extra = {}) {
    const st = latestState || {};
    return {
      p1Fighter: st.p1Fighter || null,
      p2Fighter: st.p2Fighter || null,
      p1Hp: Number.isFinite(Number(st.p1Hp)) ? Number(st.p1Hp) : null,
      p2Hp: Number.isFinite(Number(st.p2Hp)) ? Number(st.p2Hp) : null,
      stance: st.policy?.stance || null,
      policyName: st.policy?.name || null,
      policyTicks: st.policy?.ticks ?? null,
      ramScreen: st.ramScreen || null,
      ...extra
    };
  }

  recordDecision({
    kind = "tactical",
    decision = "",
    rationale = "",
    latestState = null,
    contextExtra = {},
    auto = false,
    verdict = null,
    outcomeSummary = null
  } = {}) {
    const cleanDecision = String(decision || "").trim().slice(0, 320);
    if (!cleanDecision) return null;
    const cleanKind = VALID_KINDS.has(String(kind || "").toLowerCase())
      ? String(kind).toLowerCase()
      : "tactical";
    const nowIso = new Date().toISOString();
    const id = `dec_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const ctx = this._buildContext(latestState, contextExtra);

    const outcome =
      verdict || outcomeSummary
        ? {
            resolvedAt: nowIso,
            verdict: VALID_VERDICTS.has(String(verdict || "").toLowerCase())
              ? String(verdict).toLowerCase()
              : "noted",
            summary: String(outcomeSummary || "").trim().slice(0, 280),
            metrics: null
          }
        : null;

    const entry = {
      id,
      ts: nowIso,
      tsMs: Date.now(),
      rom: latestState?.romName || null,
      sessionMode: latestState?.sessionMode || "fighting_2p",
      kind: cleanKind,
      decision: cleanDecision,
      rationale: String(rationale || "").trim().slice(0, 280),
      auto: Boolean(auto),
      context: ctx,
      outcome
    };

    this.entries.push(entry);
    this.entriesById.set(id, entry);
    if (this.entries.length > 300) {
      const removed = this.entries.shift();
      if (removed) {
        this.entriesById.delete(removed.id);
        this.openIds.delete(removed.id);
      }
    }
    if (!outcome) this.openIds.add(id);

    this._appendRecord({ op: "decision", ...entry });
    return entry;
  }

  resolveDecision(id, { verdict = "noted", summary = "", metrics = null } = {}) {
    let target = id ? this.entriesById.get(id) : null;
    if (!target) {
      // Fallback: resolve most recent open decision
      const openList = Array.from(this.openIds);
      if (openList.length > 0) {
        target = this.entriesById.get(openList[openList.length - 1]) || null;
      }
    }
    if (!target) return null;
    const cleanVerdict = VALID_VERDICTS.has(String(verdict || "").toLowerCase())
      ? String(verdict).toLowerCase()
      : "noted";
    const resolvedAt = new Date().toISOString();
    target.outcome = {
      resolvedAt,
      verdict: cleanVerdict,
      summary: String(summary || "").trim().slice(0, 280),
      metrics: metrics || null
    };
    this.openIds.delete(target.id);
    this._appendRecord({
      op: "outcome",
      id: target.id,
      resolvedAt,
      verdict: cleanVerdict,
      summary: target.outcome.summary,
      metrics: target.outcome.metrics
    });
    return target;
  }

  resolveStanceTransition({ prevStance, nextStance, latestState = null } = {}) {
    const resolved = [];
    const curTicks = latestState?.policy?.ticks ?? null;
    const prop = latestState?.policy?.proprioception || null;
    const topBranches = (prop?.branchStats || []).slice(0, 3);
    const branchText = topBranches.length
      ? topBranches.map((b) => `${b.tag}(${b.net >= 0 ? "+" : ""}${b.net})`).join(", ")
      : (prop?.topBranches || []).slice(0, 3).map((b) => `${b.tag}x${b.count}`).join(", ");

    for (const id of Array.from(this.openIds)) {
      const entry = this.entriesById.get(id);
      if (!entry || entry.kind !== "stance_switch") continue;
      if (prevStance && entry.context?.stance && entry.context.stance !== prevStance) continue;

      const durSec = Math.max(1, Math.round((Date.now() - entry.tsMs) / 1000));
      const tickDelta =
        curTicks !== null && Number.isFinite(entry.context?.policyTicks)
          ? Math.max(0, curTicks - entry.context.policyTicks)
          : null;
      const p1HpNow = Number.isFinite(Number(latestState?.p1Hp)) ? Number(latestState.p1Hp) : null;
      const p2HpNow = Number.isFinite(Number(latestState?.p2Hp)) ? Number(latestState.p2Hp) : null;
      const dmgToP1 = p1HpNow !== null && entry.context?.p1Hp !== null ? entry.context.p1Hp - p1HpNow : null;
      const dmgToP2 = p2HpNow !== null && entry.context?.p2Hp !== null ? entry.context.p2Hp - p2HpNow : null;

      let verdict = "noted";
      if (entry.sessionMode === "fighting_2p" && dmgToP1 !== null && dmgToP2 !== null) {
        if (dmgToP1 >= 18 && dmgToP1 > dmgToP2) verdict = "paid_off";
        else if (dmgToP2 >= 24 && dmgToP2 > dmgToP1 + 10) verdict = "backfired";
        else if (dmgToP1 > 0 || dmgToP2 > 0) verdict = "mixed";
      }

      const parts = [`Held "${entry.context?.stance || prevStance || "stance"}" for ${durSec}s before switching to "${nextStance}"`];
      if (tickDelta !== null) parts.push(`${tickDelta} ticks`);
      if (entry.sessionMode === "fighting_2p" && dmgToP1 !== null && dmgToP2 !== null) {
        parts.push(`trade: dealt ${dmgToP1} / took ${dmgToP2} HP`);
      }
      if (branchText) parts.push(`branches: ${branchText}`);

      const closed = this.resolveDecision(id, {
        verdict,
        summary: parts.join(" | "),
        metrics: { durSec, tickDelta, dmgToP1, dmgToP2 }
      });
      if (closed) resolved.push(closed);
    }
    return resolved;
  }

  resolveRoundOutcome({
    winner,
    matchWinner = null,
    p1Hp = 0,
    p2Hp = 0,
    p1Fighter = null,
    p2Fighter = null,
    policy = null
  } = {}) {
    const resolved = [];
    const prop = policy?.proprioception || null;
    const branchStats = Array.isArray(prop?.branchStats) ? prop.branchStats : [];
    const topBranches = [...branchStats]
      .sort((a, b) => Math.abs(b.net || 0) - Math.abs(a.net || 0))
      .slice(0, 3);
    const totalNet = branchStats.reduce((acc, b) => acc + (Number(b.net) || 0), 0);
    const branchLine = topBranches.length
      ? topBranches.map((b) => `${b.tag}(${b.net >= 0 ? "+" : ""}${b.net})`).join(", ")
      : null;

    for (const id of Array.from(this.openIds)) {
      const entry = this.entriesById.get(id);
      if (!entry || entry.sessionMode !== "fighting_2p") continue;
      if (!["policy_author", "stance_switch", "pick_fighter", "gambit", "finisher", "tactical"].includes(entry.kind)) {
        continue;
      }

      let verdict = "mixed";
      if (winner === "p2") verdict = "paid_off";
      else if (winner === "p1") {
        verdict = p1Hp <= 18 && totalNet >= 0 ? "mixed" : "backfired";
      }

      const label =
        matchWinner === "p2"
          ? `Won SET (${p2Fighter || "2P"} ${p2Hp}% vs ${p1Fighter || "1P"} ${p1Hp}%)`
          : matchWinner === "p1"
          ? `Lost SET (${p2Fighter || "2P"} ${p2Hp}% vs ${p1Fighter || "1P"} ${p1Hp}%)`
          : winner === "p2"
          ? `Won round (${p2Hp}% vs ${p1Hp}%)`
          : winner === "p1"
          ? `Lost round (${p2Hp}% vs ${p1Hp}%)`
          : `Draw round (${p2Hp}% vs ${p1Hp}%)`;

      const summary = branchLine ? `${label} | ROI: ${branchLine}` : label;
      const closed = this.resolveDecision(id, {
        verdict,
        summary,
        metrics: { winner, matchWinner, p1Hp, p2Hp, totalNet, topBranches }
      });
      if (closed) resolved.push(closed);
    }
    return resolved;
  }

  resolveFinisherOutcome({ success = true, kind = "fatality", fighter = null, moveName = null } = {}) {
    for (const id of Array.from(this.openIds)) {
      const entry = this.entriesById.get(id);
      if (!entry || entry.kind !== "finisher") continue;
      return this.resolveDecision(id, {
        verdict: success ? "paid_off" : "backfired",
        summary: `${success ? "Executed" : "Missed"} ${moveName || kind}${fighter ? ` on ${fighter}` : ""}`
      });
    }
    return null;
  }

  getSummary({ limit = 20, sinceMs = null } = {}) {
    const filtered = sinceMs ? this.entries.filter((e) => e.tsMs >= sinceMs) : this.entries;
    const stats = { total: filtered.length, paid_off: 0, backfired: 0, mixed: 0, noted: 0, open: 0 };
    for (const e of filtered) {
      if (!e.outcome) stats.open++;
      else if (stats[e.outcome.verdict] !== undefined) stats[e.outcome.verdict]++;
    }
    return {
      stats,
      recent: filtered.slice(-Math.max(1, Math.min(80, Number(limit) || 20)))
    };
  }

  formatMarkdownLines({ limit = 10, sinceMs = null } = {}) {
    const { recent } = this.getSummary({ limit, sinceMs });
    if (!recent.length) return [];
    return recent.map((e) => {
      const stamp = (e.ts || "").slice(11, 19);
      const outcomeTag = e.outcome
        ? ` -> [${e.outcome.verdict.toUpperCase()}] ${e.outcome.summary}`
        : " -> [OPEN]";
      const why = e.rationale ? ` (why: ${e.rationale})` : "";
      return `- [${stamp} | ${e.kind}] ${e.decision}${why}${outcomeTag}`;
    });
  }
}

module.exports = { AgencyLedger, VALID_VERDICTS, VALID_KINDS };
