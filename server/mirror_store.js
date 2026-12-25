// Player Mirror Store — Persistent Observational Learning, Generalization & Engram Synthesizer (v38.5)
// Stores per-fighter and global behavioral models of Player 1 in `<LIVE_DIR>/player_mirror.json`
// (strictly profile-isolated for `--profile claude` / `guest` / default!), generalizes raw round traces
// into an executable situational playbook, transfers style across fighters when sample size is small,
// and synthesizes clean, editable JS combat engrams directly from the player's learned style.

const fs = require("fs");
const path = require("path");

const VALID_MIRROR_MODES = ["off", "blend", "imitate"];
const DECAY_THRESHOLD_ROUNDS = 18;
const DECAY_FACTOR = 0.94;
const GENERIC_FALLBACK_KEYS = new Set([
  "sweep",
  "uppercut",
  "projectile_down_fwd_lp",
  "hat_or_back_fwd_lp",
  "spear_back_back_lp",
  "net_or_dash_lk",
  "shadow_toss_fwd_fwd_hp",
  "teleport_down_up"
]);

function clamp(v, lo, hi) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo;
}

function roundNum(v, digits = 3) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  const p = Math.pow(10, digits);
  return Math.round(n * p) / p;
}

function normFighter(id) {
  return String(id || "").trim().toLowerCase().replace(/[\s-]+/g, "_").replace(/[^a-z0-9_]/g, "").slice(0, 40) || null;
}

function writeAtomicSynced(filePath, content, keepBackup = true) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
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
        fs.writeFileSync(filePath + ".bak", existing, "utf8");
      }
    } catch {
      // Skip corrupt primary
    }
  }
  fs.renameSync(tmp, filePath);
}

function createEmptyRawModel(fighter = null) {
  return {
    fighter,
    rounds: 0,
    wins: 0,
    losses: 0,
    ticks: { total: 0, block: 0, forward: 0, back: 0, air: 0, close: 0, mid: 0, far: 0 },
    counts: { strikes: 0, specials: 0, jumpIns: 0, sweeps: 0, uppercuts: 0 },
    tempo: { attackGapSumMs: 0, attackGapCount: 0, burstSum: 0, burstCount: 0, maxBurstLen: 0 },
    openings: {}, // action -> uses
    contexts: {}, // ctx -> { action -> { uses, hits, dmgDealt, dmgTaken } }
    motifs: {},   // "a->b" -> { from, to, uses, hits, dmgDealt, dmgTaken }
    specials: {}, // key -> { uses, hits, dmgDealt, dmgTaken }
    updatedAt: null
  };
}

function applyDecay(raw) {
  const scaleObj = (obj, keys) => {
    for (const k of keys) {
      if (typeof obj[k] === "number") obj[k] = roundNum(obj[k] * DECAY_FACTOR, 3);
    }
  };
  scaleObj(raw.ticks, ["total", "block", "forward", "back", "air", "close", "mid", "far"]);
  scaleObj(raw.counts, ["strikes", "specials", "jumpIns", "sweeps", "uppercuts"]);
  scaleObj(raw.tempo, ["attackGapSumMs", "attackGapCount", "burstSum", "burstCount"]);
  for (const k of Object.keys(raw.openings)) {
    raw.openings[k] = roundNum(raw.openings[k] * DECAY_FACTOR, 3);
    if (raw.openings[k] < 0.15) delete raw.openings[k];
  }
  for (const ctx of Object.keys(raw.contexts)) {
    for (const act of Object.keys(raw.contexts[ctx])) {
      scaleObj(raw.contexts[ctx][act], ["uses", "hits", "dmgDealt", "dmgTaken"]);
      if (raw.contexts[ctx][act].uses < 0.15) delete raw.contexts[ctx][act];
    }
  }
  for (const mk of Object.keys(raw.motifs)) {
    scaleObj(raw.motifs[mk], ["uses", "hits", "dmgDealt", "dmgTaken"]);
    if (raw.motifs[mk].uses < 0.15) delete raw.motifs[mk];
  }
  for (const sk of Object.keys(raw.specials)) {
    scaleObj(raw.specials[sk], ["uses", "hits", "dmgDealt", "dmgTaken"]);
    if (raw.specials[sk].uses < 0.15) delete raw.specials[sk];
  }
}

function mergeObservationIntoRaw(raw, obs, { includeFighterSpecificSpecials = true } = {}) {
  if (raw.rounds >= DECAY_THRESHOLD_ROUNDS) {
    applyDecay(raw);
  }
  raw.rounds++;
  if (obs.winner === "p1") raw.wins++;
  else if (obs.winner === "p2") raw.losses++;

  const t = obs.ticks || {};
  for (const k of ["total", "block", "forward", "back", "air", "close", "mid", "far"]) {
    raw.ticks[k] = roundNum((raw.ticks[k] || 0) + Math.max(0, Number(t[k]) || 0), 3);
  }
  const c = obs.counts || {};
  for (const k of ["strikes", "specials", "jumpIns", "sweeps", "uppercuts"]) {
    raw.counts[k] = roundNum((raw.counts[k] || 0) + Math.max(0, Number(c[k]) || 0), 3);
  }
  const tp = obs.tempo || {};
  raw.tempo.attackGapSumMs = roundNum((raw.tempo.attackGapSumMs || 0) + Math.max(0, Number(tp.attackGapSumMs) || 0), 2);
  raw.tempo.attackGapCount = roundNum((raw.tempo.attackGapCount || 0) + Math.max(0, Number(tp.attackGapCount) || 0), 3);
  raw.tempo.burstSum = roundNum((raw.tempo.burstSum || 0) + Math.max(0, Number(tp.burstSum) || 0), 3);
  raw.tempo.burstCount = roundNum((raw.tempo.burstCount || 0) + Math.max(0, Number(tp.burstCount) || 0), 3);
  raw.tempo.maxBurstLen = Math.max(raw.tempo.maxBurstLen || 0, Number(tp.maxBurstLen) || 0);

  const normalizeAction = (a) => {
    const s = String(a || "").trim().slice(0, 48);
    if (!s) return null;
    if (!includeFighterSpecificSpecials && s.startsWith("special:")) return "special_move";
    return s;
  };

  for (const rawOpen of Array.isArray(obs.openingActions) ? obs.openingActions.slice(0, 3) : []) {
    const a = normalizeAction(rawOpen);
    if (!a) continue;
    raw.openings[a] = roundNum((raw.openings[a] || 0) + 1, 3);
  }

  for (const [ctx, acts] of Object.entries(obs.contexts || {})) {
    if (!acts || typeof acts !== "object") continue;
    const cleanCtx = String(ctx).slice(0, 32);
    if (!raw.contexts[cleanCtx]) raw.contexts[cleanCtx] = {};
    for (const [rawAct, st] of Object.entries(acts)) {
      const a = normalizeAction(rawAct);
      if (!a || !st || typeof st !== "object") continue;
      const cur = raw.contexts[cleanCtx][a] || { uses: 0, hits: 0, dmgDealt: 0, dmgTaken: 0 };
      cur.uses = roundNum(cur.uses + Math.max(0, Number(st.uses) || 0), 3);
      cur.hits = roundNum(cur.hits + Math.max(0, Number(st.hits) || 0), 3);
      cur.dmgDealt = roundNum(cur.dmgDealt + Math.max(0, Number(st.dmgDealt) || 0), 2);
      cur.dmgTaken = roundNum(cur.dmgTaken + Math.max(0, Number(st.dmgTaken) || 0), 2);
      raw.contexts[cleanCtx][a] = cur;
    }
  }

  for (const [, m] of Object.entries(obs.motifs || {})) {
    if (!m || typeof m !== "object") continue;
    const from = normalizeAction(m.from);
    const to = normalizeAction(m.to);
    if (!from || !to || from === to) continue;
    const key = `${from}->${to}`;
    const cur = raw.motifs[key] || { from, to, uses: 0, hits: 0, dmgDealt: 0, dmgTaken: 0 };
    cur.uses = roundNum(cur.uses + Math.max(0, Number(m.uses) || 0), 3);
    cur.hits = roundNum(cur.hits + Math.max(0, Number(m.hits) || 0), 3);
    cur.dmgDealt = roundNum(cur.dmgDealt + Math.max(0, Number(m.dmgDealt) || 0), 2);
    cur.dmgTaken = roundNum(cur.dmgTaken + Math.max(0, Number(m.dmgTaken) || 0), 2);
    raw.motifs[key] = cur;
  }

  if (includeFighterSpecificSpecials) {
    for (const [sk, st] of Object.entries(obs.specials || {})) {
      const cleanSk = String(sk || "").trim().slice(0, 48);
      if (!cleanSk || GENERIC_FALLBACK_KEYS.has(cleanSk) || cleanSk.startsWith("ram_act_") || !st || typeof st !== "object") continue;
      const cur = raw.specials[cleanSk] || { uses: 0, hits: 0, dmgDealt: 0, dmgTaken: 0 };
      cur.uses = roundNum(cur.uses + Math.max(0, Number(st.uses) || 0), 3);
      cur.hits = roundNum(cur.hits + Math.max(0, Number(st.hits) || 0), 3);
      cur.dmgDealt = roundNum(cur.dmgDealt + Math.max(0, Number(st.dmgDealt) || 0), 2);
      cur.dmgTaken = roundNum(cur.dmgTaken + Math.max(0, Number(st.dmgTaken) || 0), 2);
      raw.specials[cleanSk] = cur;
    }
  }

  raw.updatedAt = new Date().toISOString();
}

function classifyArchetype(style) {
  if (style.blockRate >= 0.34) return "counter_turtle";
  if (style.specialShare >= 0.42 && style.preferredRange !== "close") return "special_zoner";
  if (style.blockRate <= 0.12 && style.aggressionRate >= 0.58 && style.jumpInRate >= 0.22) {
    return "blitz_meatgrinder";
  }
  if (style.jumpInRate >= 0.26) return "jump_in_brawler";
  if (style.strikeShare >= 0.55 && style.aggressionRate >= 0.5) return "rushdown_striker";
  return "balanced_scrapper";
}

function generalizeRawModel(raw, { source = "fighter", globalRounds = 0 } = {}) {
  const ticksTotal = Math.max(1, Number(raw.ticks?.total) || 0);
  const blockRate = roundNum(clamp((raw.ticks?.block || 0) / ticksTotal, 0, 1), 3);
  const fwdMove = (raw.ticks?.forward || 0) + (raw.ticks?.back || 0);
  const aggressionRate = roundNum(
    fwdMove > 0 ? clamp((raw.ticks.forward || 0) / fwdMove, 0, 1) : 0.5,
    3
  );

  const c = raw.counts || {};
  const totalOffense = Math.max(
    1,
    (c.strikes || 0) + (c.specials || 0) + (c.jumpIns || 0) + (c.sweeps || 0) + (c.uppercuts || 0)
  );
  const strikeShare = roundNum(clamp((c.strikes || 0) / totalOffense, 0, 1), 3);
  const specialShare = roundNum(clamp((c.specials || 0) / totalOffense, 0, 1), 3);
  const jumpInRate = roundNum(clamp((c.jumpIns || 0) / totalOffense, 0, 1), 3);
  const sweepShare = roundNum(clamp((c.sweeps || 0) / totalOffense, 0, 1), 3);
  const uppercutShare = roundNum(clamp((c.uppercuts || 0) / totalOffense, 0, 1), 3);

  const closeT = raw.ticks?.close || 0;
  const midT = raw.ticks?.mid || 0;
  const farT = raw.ticks?.far || 0;
  const preferredRange =
    closeT >= midT && closeT >= farT ? "close" : farT > midT && farT > closeT ? "far" : "mid";

  const avgTempoMs =
    (raw.tempo?.attackGapCount || 0) > 0
      ? Math.round(clamp(raw.tempo.attackGapSumMs / raw.tempo.attackGapCount, 120, 650))
      : 210;
  const avgBurstLen =
    (raw.tempo?.burstCount || 0) > 0
      ? roundNum(raw.tempo.burstSum / raw.tempo.burstCount, 1)
      : 1.5;

  const style = {
    blockRate,
    aggressionRate,
    strikeShare,
    specialShare,
    jumpInRate,
    sweepShare,
    uppercutShare,
    preferredRange,
    avgTempoMs,
    avgBurstLen
  };

  // Generalized situational table: normalize weights and attach ROI per context
  const situations = {};
  for (const [ctx, acts] of Object.entries(raw.contexts || {})) {
    const entries = Object.entries(acts || {})
      .filter(([, st]) => (st?.uses || 0) >= 0.4)
      .map(([action, st]) => {
        const uses = Math.max(0.01, Number(st.uses) || 0);
        const net = (st.dmgDealt || 0) - (st.dmgTaken || 0);
        return {
          action,
          uses: roundNum(uses, 1),
          hits: roundNum(st.hits || 0, 1),
          hitRate: Math.round(clamp(((st.hits || 0) / uses) * 100, 0, 100)),
          avgDmg: roundNum((st.dmgDealt || 0) / uses, 1),
          avgNet: roundNum(net / uses, 1)
        };
      });
    if (!entries.length) continue;
    const sumUses = entries.reduce((acc, e) => acc + e.uses, 0) || 1;
    entries.forEach((e) => {
      e.weight = roundNum(e.uses / sumUses, 3);
    });
    entries.sort((a, b) => b.weight * (1 + clamp(b.avgNet / 25, -0.4, 0.7)) - a.weight * (1 + clamp(a.avgNet / 25, -0.4, 0.7)));
    situations[ctx] = entries.slice(0, 4);
  }

  // Top generalized 2-step motifs (strictly distinct from !== to — zero self-loops!)
  const topMotifs = Object.values(raw.motifs || {})
    .filter((m) => m && (m.uses || 0) >= 1.2 && m.from && m.to && m.from !== m.to)
    .map((m) => {
      const uses = Math.max(0.01, Number(m.uses) || 0);
      const net = (m.dmgDealt || 0) - (m.dmgTaken || 0);
      return {
        from: m.from,
        to: m.to,
        uses: roundNum(uses, 1),
        avgDmg: roundNum((m.dmgDealt || 0) / uses, 1),
        avgNet: roundNum(net / uses, 1)
      };
    })
    .sort((a, b) => b.uses * (1 + clamp(b.avgNet / 20, -0.35, 0.8)) - a.uses * (1 + clamp(a.avgNet / 20, -0.35, 0.8)))
    .slice(0, 6);

  // Signature specials for this fighter (ignore generic input fallbacks)
  const signatureSpecials = Object.entries(raw.specials || {})
    .filter(([k, st]) => (st?.uses || 0) >= 0.5 && !GENERIC_FALLBACK_KEYS.has(k) && !String(k).startsWith("ram_act_"))
    .map(([key, st]) => {
      const uses = Math.max(0.01, Number(st.uses) || 0);
      const net = (st.dmgDealt || 0) - (st.dmgTaken || 0);
      return {
        key,
        uses: roundNum(uses, 1),
        avgDmg: roundNum((st.dmgDealt || 0) / uses, 1),
        avgNet: roundNum(net / uses, 1)
      };
    })
    .sort((a, b) => b.uses - a.uses)
    .slice(0, 5);

  const openingPreference = Object.entries(raw.openings || {})
    .map(([action, uses]) => ({ action, uses: roundNum(uses, 1) }))
    .sort((a, b) => b.uses - a.uses)
    .slice(0, 3);

  const rounds = Number(raw.rounds || 0);
  const confidence = roundNum(clamp(rounds / (rounds + 3), 0, 0.96), 2);
  const archetype = classifyArchetype(style);

  const topMotifStr = topMotifs
    .slice(0, 2)
    .map((m) => `${m.from} -> ${m.to} (${m.avgNet >= 0 ? "+" : ""}${m.avgNet})`)
    .join("; ");
  const topSpecStr = signatureSpecials
    .slice(0, 2)
    .map((s) => `${s.key} (${s.uses}x)`)
    .join(", ");
  const summary =
    `${archetype} (${rounds}r, block ${Math.round(blockRate * 100)}%, aggro ${Math.round(aggressionRate * 100)}%, ` +
    `strikes ${Math.round(strikeShare * 100)}% vs specials ${Math.round(specialShare * 100)}%, ` +
    `jump-in ${Math.round(jumpInRate * 100)}%, range=${preferredRange}, tempo ~${avgTempoMs}ms` +
    `${topSpecStr ? `, specials: ${topSpecStr}` : ""}${topMotifStr ? `, motifs: ${topMotifStr}` : ""})`;

  return {
    fighter: raw.fighter || null,
    source,
    rounds,
    globalRounds: Number(globalRounds || rounds),
    wins: Number(raw.wins || 0),
    losses: Number(raw.losses || 0),
    confidence,
    archetype,
    style,
    situations,
    topMotifs,
    signatureSpecials,
    openingPreference,
    summary,
    updatedAt: raw.updatedAt || null
  };
}

function blendPlaybooks(fighterGen, globalGen) {
  if (!fighterGen || fighterGen.rounds <= 0) {
    return globalGen && globalGen.rounds > 0
      ? { ...globalGen, fighter: fighterGen?.fighter || null, source: "global_transfer" }
      : null;
  }
  if (!globalGen || globalGen.rounds <= 0 || fighterGen.rounds >= 4) {
    return { ...fighterGen, globalRounds: globalGen?.rounds || fighterGen.rounds, source: "fighter" };
  }

  // Smooth Bayesian transfer from the player's global style when < 4 rounds observed on this specific fighter
  const alpha = fighterGen.rounds / (fighterGen.rounds + 2);
  const mix = (a, b) => roundNum(a * alpha + b * (1 - alpha), 3);
  const fs = fighterGen.style;
  const gs = globalGen.style;
  const style = {
    blockRate: mix(fs.blockRate, gs.blockRate),
    aggressionRate: mix(fs.aggressionRate, gs.aggressionRate),
    strikeShare: mix(fs.strikeShare, gs.strikeShare),
    specialShare: mix(fs.specialShare, gs.specialShare),
    jumpInRate: mix(fs.jumpInRate, gs.jumpInRate),
    sweepShare: mix(fs.sweepShare, gs.sweepShare),
    uppercutShare: mix(fs.uppercutShare, gs.uppercutShare),
    preferredRange: fs.preferredRange || gs.preferredRange,
    avgTempoMs: Math.round(fs.avgTempoMs * alpha + gs.avgTempoMs * (1 - alpha)),
    avgBurstLen: roundNum(fs.avgBurstLen * alpha + gs.avgBurstLen * (1 - alpha), 1)
  };

  const situations = { ...(globalGen.situations || {}) };
  for (const [ctx, list] of Object.entries(fighterGen.situations || {})) {
    situations[ctx] = list;
  }

  const topMotifs = fighterGen.topMotifs.length >= 2 ? fighterGen.topMotifs : [...fighterGen.topMotifs, ...globalGen.topMotifs].slice(0, 6);
  const openingPreference = fighterGen.openingPreference.length ? fighterGen.openingPreference : globalGen.openingPreference;

  return {
    ...fighterGen,
    source: "blended",
    globalRounds: globalGen.rounds,
    archetype: classifyArchetype(style),
    style,
    situations,
    topMotifs,
    openingPreference
  };
}

/**
 * Synthesize a clean, editable JS combat engram (`live_state/policies/<fighter>.js`) directly
 * from the player's generalized playbook + the fighter's verified movelist from `movelists.js`.
 */
function synthesizeMirrorEngram(fighterId, playbook, moveSheet = null) {
  const slug = normFighter(fighterId) || "fighter";
  const displayName = moveSheet?.name || slug.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  const style = playbook?.style || {
    blockRate: 0.1,
    aggressionRate: 0.7,
    strikeShare: 0.65,
    specialShare: 0.25,
    jumpInRate: 0.25,
    sweepShare: 0.1,
    preferredRange: "close",
    avgTempoMs: 170
  };
  const rounds = Number(playbook?.rounds || 0);
  const archetype = playbook?.archetype || "blitz_meatgrinder";
  const maxBlockTicks = style.blockRate < 0.14 ? 2 : style.blockRate < 0.30 ? 4 : 6;
  const sigSpecials = (playbook?.signatureSpecials || []).map((s) => s.key);
  const sheetSpecials = (moveSheet?.specials || []).map((s) => s.key).filter(Boolean);
  const primarySpecial = sigSpecials.find((k) => sheetSpecials.includes(k)) || sheetSpecials[0] || null;
  const secondarySpecial =
    sigSpecials.find((k) => k !== primarySpecial && sheetSpecials.includes(k)) ||
    sheetSpecials.find((k) => k !== primarySpecial) ||
    primarySpecial;

  const comboSteps = (moveSheet?.combos || [])
    .filter((c) => c?.input)
    .slice(0, 2)
    .map((c) => {
      const tokens = String(c.input).replace(/,/g, " ").replace(/\s*\+\s*/g, "+").trim().split(/\s+/).filter(Boolean);
      const mapT = (t) => (t === "↓" ? "DOWN" : t === "↑" ? "UP" : t === "←" ? "BACK" : t === "→" ? "FWD" : t);
      return tokens.map((tok, i) => ({
        hold: tok.split("+").map(mapT).filter(Boolean),
        ms: i === tokens.length - 1 ? 82 : 52,
        ...(i === tokens.length - 1 ? {} : { gap: 20 })
      }));
    })
    .filter((arr) => arr.length >= 2);

  const dial1Json = JSON.stringify(
    comboSteps[0] || [
      { hold: ["HP"], ms: 52, gap: 20 },
      { hold: ["HP"], ms: 52, gap: 20 },
      { hold: ["LP"], ms: 52, gap: 20 },
      { hold: ["HK"], ms: 82 }
    ]
  );
  const dial2Json = JSON.stringify(
    comboSteps[1] || [
      { hold: ["LK"], ms: 54, gap: 20 },
      { hold: ["LK"], ms: 54, gap: 20 },
      { hold: ["BACK", "HK"], ms: 84 }
    ]
  );

  const closeTop = playbook?.situations?.close_neutral?.[0]?.action || "strike_high";
  const midTop = playbook?.situations?.mid_neutral?.[0]?.action || "jump_in_kick";
  const farTop = playbook?.situations?.far_neutral?.[0]?.action || "rush_forward";
  const motifsText = (playbook?.topMotifs || [])
    .slice(0, 3)
    .map((m) => `${m.from} -> ${m.to}`)
    .join("; ") || "jump_in_kick -> strike_high";

  const code = `// @name ${displayName} Player-Mirror (${archetype})
// @fighter ${slug}
// @archetype Player-mirrored ${archetype} (${rounds} rounds observed: block ${Math.round(style.blockRate * 100)}%, aggro ${Math.round(style.aggressionRate * 100)}%, strikes ${Math.round(style.strikeShare * 100)}%)
// @gameplan Synthesized from Player 1's observed ${displayName} habits: ${playbook?.summary || archetype}. Respects player block budget (max ${maxBlockTicks} guard ticks), reproduces favorite motifs (${motifsText}), and calls live helpers.mirrorAction() to keep adapting as new rounds are played!
// @strengths Matches player's exact tempo (~${style.avgTempoMs}ms), strike-vs-special balance, and high-ROI situational habits
// @weaknesses Inherits the player's own risk tolerance (block cap ${maxBlockTicks} ticks)
// @signatureCombos ${motifsText}
// @stances mirror, pressure, comeback
// @stance mirror
// @fallback reflex
// @learnedFrom Player Mirror observational learning (${rounds} rounds on ${slug}, global ${playbook?.globalRounds || rounds}r)
// @voiceMask Fighting in your exact ${displayName} rhythm — reading your habits and firing them right back at you!
// @intent Mirror Player 1's observed ${displayName} playstyle (${closeTop} close / ${midTop} mid / ${farTop} far)
// @secret true

const MIRROR_DIAL_1 = ${dial1Json};
const MIRROR_DIAL_2 = ${dial2Json};
const PRIMARY_SPECIAL = ${JSON.stringify(primarySpecial)};
const SECONDARY_SPECIAL = ${JSON.stringify(secondarySpecial)};
const BLOCK_RATE = ${roundNum(style.blockRate, 3)};
const MAX_BLOCK_TICKS = ${maxBlockTicks};
const STRIKE_SHARE = ${roundNum(style.strikeShare, 3)};
const JUMP_IN_RATE = ${roundNum(style.jumpInRate, 3)};
const PREFERRED_RANGE = ${JSON.stringify(style.preferredRange || "close")};

function decide(v, tel, fighter, mem, helpers) {
  if (!v || !mem || !helpers) return null;
  if (v.p2Airborne || v.p2Hitstun) return null;

  const now = Number(v.nowMs || Date.now());
  const act = v.p1ActionInfo || {};
  const dx = typeof v.dx === "number" ? Math.abs(v.dx) : 80;
  const p1FacingMe = v.p1FacingMe !== false;
  const grounded = !v.p1Airborne && Number(v.p1YRel || 0) <= 14;
  const specReady = (now - Number(mem.lastSpecAt || 0)) >= 900;

  // 1. Live Player-Mirror engine takes first pick when active and confident
  if (mem.stance === "mirror" && typeof helpers.mirrorAction === "function" && v.mirror) {
    const mirrored = helpers.mirrorAction();
    if (mirrored) return mirrored;
  }

  // 2. Punish exposed back or stun immediately with fighter dials / uppercut
  if ((v.p1BackTurned || act.isHitstun || v.p1SitDuck) && grounded && dx <= 76) {
    mem.blkTicks = 0;
    if (dx <= 66 && helpers.takeCd("m_pun_dial", 420)) {
      return { steps: MIRROR_DIAL_1, nextDelayMs: 60, tag: "mirror_punish_dial", mood: "hype", finisher: "fatality" };
    }
    if (helpers.takeCd("m_pun_up", 440)) {
      return { action: "uppercut", nextDelayMs: 60, tag: "mirror_punish_uppercut", mood: "hype", finisher: "fatality" };
    }
  }

  // 3. Respect the player's real block budget (never turtle beyond MAX_BLOCK_TICKS!)
  const threat = p1FacingMe && (act.isProjectile || act.isSpecial || (act.isAttacking && !act.isHitstun && dx <= 115));
  if (threat && (mem.blkTicks || 0) < MAX_BLOCK_TICKS && (BLOCK_RATE >= 0.14 || helpers.takeCd("m_tok_blk", 2600))) {
    mem.blkTicks = (mem.blkTicks || 0) + 1;
    return { hold: v.p1Airborne ? ["BLK"] : ["DOWN", "BLK"], nextDelayMs: 60, tag: "mirror_budget_guard", mood: "hunter" };
  }
  mem.blkTicks = 0;

  // 4. Anti-air when opponent jumps into striking height
  if (v.p1Airborne && p1FacingMe && Number(v.p1YRel || 0) <= 84 && dx <= 68 && helpers.takeCd("m_aa", 640)) {
    return { action: "uppercut", nextDelayMs: 60, tag: "mirror_anti_air", mood: "hype" };
  }

  // 5. Close range — player's exact strike-vs-special rhythm
  if (v.distance === "close" || dx <= 76) {
    if (act.isBlocking && dx <= 60 && helpers.takeCd("m_thr", 1050)) {
      return { action: "throw", nextDelayMs: 60, tag: "mirror_throw_break", mood: "hype" };
    }
    if (PRIMARY_SPECIAL && specReady && helpers.hasSpecial(PRIMARY_SPECIAL) && helpers.chance(Math.max(0.15, 1 - STRIKE_SHARE)) && helpers.takeCd("m_sp1", 1000)) {
      mem.lastSpecAt = now;
      return { action: "special:" + PRIMARY_SPECIAL, nextDelayMs: 60, tag: "mirror_close_special", mood: "hype", finisher: "fatality" };
    }
    const dialIdx = (mem.dialIdx = (mem.dialIdx || 0) + 1) % 2;
    if (helpers.takeCd("m_dial", 380)) {
      return { steps: dialIdx === 0 ? MIRROR_DIAL_1 : MIRROR_DIAL_2, nextDelayMs: 60, tag: "mirror_close_dial", mood: "hype", finisher: "fatality" };
    }
    return { action: "poke_lp", nextDelayMs: 60, tag: "mirror_close_jab", mood: "hype" };
  }

  // 6. Mid range — player's jump-in vs rush vs special profile
  if (v.distance === "mid" || dx <= 168) {
    if (helpers.chance(Math.max(0.2, JUMP_IN_RATE)) && dx >= 84 && dx <= 162 && helpers.takeCd("m_jmp", 1100)) {
      return { action: "jump_in_kick", nextDelayMs: 60, tag: "mirror_mid_jump_in", mood: "hype" };
    }
    if (SECONDARY_SPECIAL && specReady && helpers.hasSpecial(SECONDARY_SPECIAL) && PREFERRED_RANGE !== "close" && helpers.takeCd("m_sp2", 1200)) {
      mem.lastSpecAt = now;
      return { action: "special:" + SECONDARY_SPECIAL, nextDelayMs: 60, tag: "mirror_mid_special", mood: "hunter" };
    }
    return { hold: ["FWD", "RUN"], nextDelayMs: 60, tag: "mirror_mid_rush", mood: "hype" };
  }

  // 7. Far range — close distance or fire player's signature special
  if (SECONDARY_SPECIAL && specReady && helpers.hasSpecial(SECONDARY_SPECIAL) && helpers.chance(0.35) && helpers.takeCd("m_far_sp", 1400)) {
    mem.lastSpecAt = now;
    return { action: "special:" + SECONDARY_SPECIAL, nextDelayMs: 60, tag: "mirror_far_special", mood: "hunter" };
  }
  return { hold: ["FWD", "RUN"], nextDelayMs: 60, tag: "mirror_far_rush", mood: "hype" };
}
`;

  return {
    fighter: slug,
    name: `${displayName} Player-Mirror (${archetype})`,
    code
  };
}

class MirrorStore {
  constructor({ liveDir }) {
    this.liveDir = liveDir;
    this.filePath = path.join(liveDir, "player_mirror.json");
    this.dossierMdPath = path.join(liveDir, "PLAYER_MIRROR_DOSSIER.md");
    fs.mkdirSync(liveDir, { recursive: true });
    this.data = this._load();
    this.version = 1;
  }

  _createEmptyStore() {
    return {
      version: 1,
      mode: "blend", // "off" | "blend" | "imitate"
      updatedAt: null,
      global: createEmptyRawModel(null),
      fighters: {}
    };
  }

  _load() {
    for (const cand of [this.filePath, this.filePath + ".bak"]) {
      try {
        if (!fs.existsSync(cand)) continue;
        const raw = fs.readFileSync(cand, "utf8");
        if (!raw || raw.includes("\u0000")) continue;
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && parsed.fighters && typeof parsed.fighters === "object") {
          const base = this._createEmptyStore();
          return {
            ...base,
            ...parsed,
            mode: VALID_MIRROR_MODES.includes(parsed.mode) ? parsed.mode : "blend",
            global: { ...createEmptyRawModel(null), ...(parsed.global || {}) },
            fighters: parsed.fighters || {}
          };
        }
      } catch {
        // Fallback to .bak or empty store
      }
    }
    return this._createEmptyStore();
  }

  renderDossierMarkdown() {
    const mode = this.getMode();
    const totalRounds = Number(this.data.global?.rounds || 0);
    const globalPb = this.getGlobalPlaybook();
    const lines = [
      `# Player Mirror — Behavioral Style Dossier`,
      ``,
      `> Auto-generated from live PvP rounds. Use this dossier to copy Player 1's exact fighter style into custom engrams (\`live_state/policies/<fighter>.js\`), synthesize via \`arena_cli.mjs mirror synth <fighter> --save --apply\`, or mirror live with \`mirror mode imitate\`.`,
      ``,
      `- **Updated:** ${this.data.updatedAt || new Date().toISOString()}`,
      `- **Active Mode:** \`${mode}\` | **Observed PvP Rounds:** ${totalRounds}`
    ];
    if (globalPb) {
      lines.push(`- **Global Style:** ${globalPb.summary}`);
    } else {
      lines.push(`- **Global Style:** _No clean PvP rounds observed yet — play 1+ rounds to record._`);
    }
    const entries = Object.entries(this.data.fighters || {})
      .filter(([, raw]) => (raw?.rounds || 0) > 0)
      .sort((a, b) => (b[1].rounds || 0) - (a[1].rounds || 0));
    for (const [fid, raw] of entries) {
      const pb = generalizeRawModel(raw, { source: "fighter", globalRounds: totalRounds });
      const st = pb.style;
      lines.push(
        ``,
        `## ${fid} (${pb.rounds}r · ${pb.wins}W-${pb.losses}L · \`${pb.archetype}\`)`,
        `- **Mix:** Strikes \`${Math.round(st.strikeShare * 100)}%\` · Specials \`${Math.round(st.specialShare * 100)}%\` · Jump-ins \`${Math.round(st.jumpInRate * 100)}%\` · Sweeps \`${Math.round(st.sweepShare * 100)}%\` · Uppercuts \`${Math.round(st.uppercutShare * 100)}%\``,
        `- **Defense & Tempo:** Block \`${Math.round(st.blockRate * 100)}%\` · Aggression \`${Math.round(st.aggressionRate * 100)}%\` · Preferred range \`${st.preferredRange}\` · Tempo \`~${st.avgTempoMs}ms\` (burst \`${st.avgBurstLen}\`)`
      );
      if (pb.signatureSpecials.length > 0) {
        lines.push(`- **Signature Specials:** ${pb.signatureSpecials.map((s) => `\`${s.key}\` (${s.uses}x, avg ${s.avgDmg} dmg, net ${s.avgNet >= 0 ? "+" : ""}${s.avgNet})`).join(" · ")}`);
      }
      if (pb.topMotifs.length > 0) {
        lines.push(`- **Favorite Combos / Motifs:** ${pb.topMotifs.slice(0, 4).map((m) => `\`${m.from} -> ${m.to}\` (${m.uses}x, net ${m.avgNet >= 0 ? "+" : ""}${m.avgNet})`).join(" · ")}`);
      }
      const sitEntries = Object.entries(pb.situations || {})
        .slice(0, 6)
        .map(([ctx, list]) => `${ctx}: \`${list[0]?.action}\` (${Math.round((list[0]?.weight || 0) * 100)}%)`);
      if (sitEntries.length > 0) {
        lines.push(`- **Situational Habits:** ${sitEntries.join(" | ")}`);
      }
    }
    return lines.join("\n") + "\n";
  }

  _persist() {
    this.data.updatedAt = new Date().toISOString();
    this.version++;
    try {
      writeAtomicSynced(this.filePath, JSON.stringify(this.data, null, 2), true);
      writeAtomicSynced(this.dossierMdPath, this.renderDossierMarkdown(), false);
    } catch {
      // Non-fatal
    }
  }

  getMode() {
    return VALID_MIRROR_MODES.includes(this.data.mode) ? this.data.mode : "blend";
  }

  setMode(mode) {
    const clean = String(mode || "").trim().toLowerCase();
    if (!VALID_MIRROR_MODES.includes(clean)) {
      throw new Error(`Invalid mirror mode "${mode}". Use: ${VALID_MIRROR_MODES.join(", ")}`);
    }
    const changed = this.data.mode !== clean;
    this.data.mode = clean;
    this._persist();
    return { ok: true, mode: clean, changed };
  }

  recordRoundObservation(obs) {
    if (!obs || typeof obs !== "object") return null;
    const fighter = normFighter(obs.fighter);
    if (!fighter) return null;

    if (!this.data.fighters[fighter]) {
      this.data.fighters[fighter] = createEmptyRawModel(fighter);
    }
    mergeObservationIntoRaw(this.data.fighters[fighter], obs, { includeFighterSpecificSpecials: true });
    mergeObservationIntoRaw(this.data.global, obs, { includeFighterSpecificSpecials: false });
    this._persist();

    return {
      fighter,
      playbook: this.getPlaybookForFighter(fighter),
      globalPlaybook: this.getGlobalPlaybook()
    };
  }

  getGlobalPlaybook() {
    if (!this.data.global || (this.data.global.rounds || 0) <= 0) return null;
    return generalizeRawModel(this.data.global, { source: "global", globalRounds: this.data.global.rounds });
  }

  getPlaybookForFighter(fighterId) {
    const slug = normFighter(fighterId);
    const globalGen = this.getGlobalPlaybook();
    if (!slug) return globalGen;
    const raw = this.data.fighters[slug];
    const fighterGen = raw && raw.rounds > 0
      ? generalizeRawModel(raw, { source: "fighter", globalRounds: this.data.global?.rounds || raw.rounds })
      : { fighter: slug, rounds: 0 };
    return blendPlaybooks(fighterGen, globalGen);
  }

  listLearnedFighters() {
    return Object.entries(this.data.fighters || {})
      .filter(([, raw]) => (raw?.rounds || 0) > 0)
      .map(([fid, raw]) => {
        const gen = generalizeRawModel(raw, { source: "fighter", globalRounds: this.data.global?.rounds || raw.rounds });
        return {
          fighter: fid,
          rounds: gen.rounds,
          wins: gen.wins,
          losses: gen.losses,
          confidence: gen.confidence,
          archetype: gen.archetype,
          blockRate: gen.style.blockRate,
          aggressionRate: gen.style.aggressionRate,
          strikeShare: gen.style.strikeShare,
          specialShare: gen.style.specialShare,
          jumpInRate: gen.style.jumpInRate,
          preferredRange: gen.style.preferredRange,
          summary: gen.summary,
          updatedAt: gen.updatedAt
        };
      })
      .sort((a, b) => b.rounds - a.rounds);
  }

  reset(fighterId = null) {
    if (fighterId) {
      const slug = normFighter(fighterId);
      if (slug && this.data.fighters[slug]) {
        delete this.data.fighters[slug];
        this._persist();
        return { ok: true, cleared: slug };
      }
      return { ok: true, cleared: null };
    }
    const mode = this.getMode();
    this.data = this._createEmptyStore();
    this.data.mode = mode;
    this._persist();
    return { ok: true, cleared: "all" };
  }

  getSnapshot({ fighter = null, p1Fighter = null, p2Fighter = null } = {}) {
    const globalPlaybook = this.getGlobalPlaybook();
    const out = {
      mode: this.getMode(),
      version: this.version,
      updatedAt: this.data.updatedAt,
      totalRoundsObserved: Number(this.data.global?.rounds || 0),
      learnedFighters: this.listLearnedFighters(),
      global: globalPlaybook
    };
    if (fighter) out.fighterPlaybook = this.getPlaybookForFighter(fighter);
    if (p2Fighter) out.p2Playbook = this.getPlaybookForFighter(p2Fighter);
    if (p1Fighter) out.p1Playbook = this.getPlaybookForFighter(p1Fighter);
    return out;
  }

  synthesizeEngram(fighterId, moveSheet = null) {
    const slug = normFighter(fighterId);
    if (!slug) throw new Error("Missing fighter id for mirror engram synthesis");
    const playbook = this.getPlaybookForFighter(slug);
    if (!playbook) {
      throw new Error(`No observed player rounds yet to synthesize "${slug}". Play at least 1 round first!`);
    }
    return synthesizeMirrorEngram(slug, playbook, moveSheet);
  }
}

module.exports = {
  VALID_MIRROR_MODES,
  MirrorStore,
  generalizeRawModel,
  blendPlaybooks,
  synthesizeMirrorEngram
};
