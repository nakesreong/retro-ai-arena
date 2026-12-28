// Ring 1 Decision Thalamus — Fast Closed-Set Multimodal Router on Google Gemini Decisions API
// (models/gemini-decision-2: 0 output tokens, ~160-260ms from Kyiv, calibrated probabilities).
//
// RTOS Guardrails:
//   1. Hard Deadline (AbortController): never blocks Ring 0 reflexes; falls back cleanly on timeout.
//   2. Single-Flight (no queue buildup): drops stale ticks when a request is already in flight.
//   3. Sliding-Window RPM Guard + 429 Exponential Circuit Breaker (safe on Free Tier keys).
//   4. Free-Key Safety Isolation: reads GEMINI_DECISION_API_KEY / GEMINI_FREE_API_KEY / gemini_key_free.txt
//      by default and NEVER touches paid GEMINI_API_KEY unless explicitly opted in.

const fs = require("fs");
const path = require("path");
const os = require("os");

const DEFAULT_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/decisions";
const DEFAULT_MODEL = "models/gemini-decision-2";
const DEFAULT_FREE_KEY_CANDIDATES = [
  path.join(os.homedir(), "Documents", "Gemini_Conversations", "gemini_key_free.txt")
];

const VALID_TACTICS = ["aggro", "zoner", "anti_air", "defensive", "playful"];
const VALID_GAMBITS = [
  "none",
  "anti_sweep_punish",
  "anti_sweep_jumpkick",
  "punish_no_block",
  "bait_uppercut",
  "fake_fireball_punish",
  "corner_escape_mix"
];

const TACTICS_QUESTIONS = {
  tactic: {
    type: "choice",
    instructions:
      "Choose the best immediate fighting stance for Player 2 based on HP, distance, corner pressure, and Player 1's recent habits.",
    criteria: {
      aggro: "Close rushdown pressure when Player 1 barely blocks or Player 2 needs a comeback.",
      zoner: "Keep spacing and throw projectiles at mid/far range against close-range rushers.",
      anti_air: "Watch the skies and punish frequent jumps.",
      defensive: "Hold solid block and counter-poke against heavy close pressure or sweep spam.",
      playful: "Balanced mix of spacing, pokes, and rhythm when neutral and comfortable."
    }
  },
  gambit: {
    type: "choice",
    instructions:
      "Pick a specific short-horizon counter gambit if Player 1 shows a clear exploitable pattern, otherwise 'none'.",
    criteria: {
      none: "No specific gambit needed right now.",
      anti_sweep_punish: "Player 1 is spamming low sweeps; block low and punish.",
      anti_sweep_jumpkick: "Jump-kick over predictable sweep spam.",
      punish_no_block: "Player 1 almost never blocks; punish openings directly.",
      bait_uppercut: "Player 1 spams raw uppercuts; bait and punish recovery.",
      fake_fireball_punish: "Punish predictable projectile timing.",
      corner_escape_mix: "Player 2 is pinned in the corner and needs to break out."
    }
  },
  defend_now: {
    type: "noul",
    instructions: "Should Player 2 prioritize immediate defensive blocking over attacking right now?"
  },
  danger_level: {
    type: "score",
    instructions: "Rate immediate danger to Player 2 from 0 (safe/neutral) to 4 (critical/cornered/low HP under pressure).",
    criteria: [
      "0: Safe or round not active.",
      "1: Neutral spacing, low threat.",
      "2: Active exchange, moderate threat.",
      "3: High threat — pressured closely, jumping in, or low HP.",
      "4: Critical — cornered under heavy attack or near KO."
    ]
  }
};

const VISION_PRESETS = {
  mkt_fight: {
    description: "Mortal Kombat Trilogy / 2D fighting combat state from raw screen pixels (0 RAM required).",
    defaultResolution: "low",
    questions: {
      screen_phase: {
        type: "choice",
        instructions: "Identify the current fighting game screen or round phase.",
        criteria: {
          char_select: "Character selection portrait grid.",
          round_intro: "Round start with FIGHT! banner or intro stance.",
          active_fight: "Active combat between both fighters with health bars and no WINS banner.",
          finish_him: "FINISH HIM / FINISH HER dizzy state.",
          round_over: "Winner banner (e.g. X WINS) or victory pose."
        }
      },
      p1_fighter: {
        type: "choice",
        instructions: "Who is Player 1 (top-left health bar)?",
        criteria: {
          baraka: "Baraka (bald mutant with arm blades).",
          stryker: "Stryker (riot cop, backwards cap).",
          jax: "Jax (cybernetic metal arms).",
          liu_kang: "Liu Kang.",
          sub_zero: "Sub-Zero (blue ninja).",
          smoke: "Smoke (grey/silver ninja or cyborg).",
          kano: "Kano (cybernetic eye).",
          sonya: "Sonya Blade.",
          jade: "Jade (green ninja).",
          shao_kahn: "Shao Kahn (skull helmet).",
          other: "Another fighter or not visible."
        }
      },
      p2_fighter: {
        type: "choice",
        instructions: "Who is Player 2 (top-right health bar)?",
        criteria: {
          rayden: "Rayden (straw hat, white/blue outfit, lightning).",
          rain: "Rain (purple ninja).",
          noob_saibot: "Noob Saibot (all-black shadow ninja).",
          kabal: "Kabal (respirator mask, hookswords).",
          cyrax: "Cyrax (yellow cyborg).",
          sub_zero: "Sub-Zero (blue ninja).",
          ermac: "Ermac (red ninja).",
          other: "Another fighter or not visible."
        }
      },
      p1_is_jumping: {
        type: "noul",
        instructions: "Is Player 1 currently airborne (jumping or launched in mid-air)?"
      },
      p1_attacking: {
        type: "noul",
        instructions: "Is Player 1 actively punching, kicking, slashing with blades, or firing a special right now?"
      },
      p2_blocking_or_crouching: {
        type: "noul",
        instructions: "Is Player 2 currently crouching or holding a defensive block?"
      },
      p2_cornered: {
        type: "choice",
        instructions: "Is Player 2 pinned against a screen edge?",
        criteria: {
          none: "Not cornered, has room behind.",
          left_corner: "Pinned or down at the far left edge.",
          right_corner: "Pinned or down at the far right edge."
        }
      },
      distance: {
        type: "choice",
        instructions: "Approximate horizontal spacing between the two fighters.",
        criteria: {
          point_blank: "Touching or within immediate melee punch range.",
          mid_range: "About 1 to 2 character widths apart.",
          far_range: "Half a screen or more apart."
        }
      },
      p1_hp_bucket: {
        type: "choice",
        instructions: "Look at the top-left health bar (Player 1). How much health remains?",
        criteria: {
          full_high: "More than 70% remaining.",
          medium: "Between 30% and 70% remaining.",
          low_danger: "Under 30% but still alive (or DANGER flashing).",
          zero_ko: "Empty / 0%."
        }
      },
      p2_hp_bucket: {
        type: "choice",
        instructions: "Look at the top-right health bar (Player 2). How much health remains?",
        criteria: {
          full_high: "More than 70% remaining.",
          medium: "Between 30% and 70% remaining.",
          low_danger: "Under 30% but still alive (or DANGER flashing).",
          zero_ko: "Empty / 0%."
        }
      },
      danger_level: {
        type: "score",
        instructions: "Rate immediate danger to Player 2 on this frame.",
        criteria: [
          "0: Round over or completely safe.",
          "1: Neutral spacing, low immediate threat.",
          "2: Opponent closing in or mid-range pressure.",
          "3: High threat — opponent attacking/jumping in range or corner pressure.",
          "4: Critical — getting hit, trapped in corner, or KO'd."
        ]
      }
    }
  },
  mkt_char_select: {
    description: "Character Select verification for Mortal Kombat Trilogy (prevents cursor mispicks on P2).",
    defaultResolution: "medium",
    questions: {
      is_char_select: {
        type: "noul",
        instructions: "Is this the Mortal Kombat character selection grid screen (CHOOSE YOUR FIGHTER)?"
      },
      p2_cursor_visible: {
        type: "noul",
        instructions: "Is a Player 2 cursor box (usually red / '2' border) visible on the character grid?"
      },
      p1_locked: {
        type: "noul",
        instructions: "Has Player 1 (left side) ALREADY confirmed and locked in a fighter (standing victory pose or locked frame, NOT merely a moving cursor hovering on the portrait grid)?"
      },
      p2_locked: {
        type: "noul",
        instructions: "Has Player 2 (right side) ALREADY confirmed and locked in a fighter (standing victory pose or locked frame, NOT merely a moving cursor hovering on the portrait grid)?"
      },
      p2_cursor_row: {
        type: "choice",
        instructions: "If Player 2's cursor is visible on the portrait grid, which vertical band is it in?",
        criteria: {
          top_band: "Top 1-2 rows of the portrait grid.",
          middle_band: "Middle rows of the portrait grid.",
          bottom_band: "Bottom 1-2 rows of the portrait grid.",
          not_visible: "Cursor not visible or not on character select."
        }
      },
      ready_to_confirm: {
        type: "noul",
        instructions: "Is the screen actively waiting for Player 2 to pick or confirm a character right now?"
      }
    }
  },
  universal_game: {
    description: "RAM-free universal scene sensor for Diablo, Metal Slug X, Resident Evil 2, Tekken 3, or any ROM.",
    defaultResolution: "low",
    questions: {
      screen_mode: {
        type: "choice",
        instructions: "Classify what kind of game screen is currently shown.",
        criteria: {
          title_or_menu: "Title screen, main menu, character select, or pause menu.",
          active_gameplay: "Live playable gameplay world/arena/level.",
          dialogue_or_inventory: "Dialogue box, shop, inventory, or map overlay.",
          loading_or_cutscene: "Loading screen, black fade, or cinematic cutscene.",
          game_over: "Game over, continue countdown, or death screen."
        }
      },
      in_combat: {
        type: "noul",
        instructions: "Is active combat, shooting, or enemy engagement happening on screen right now?"
      },
      enemy_nearby: {
        type: "noul",
        instructions: "Is at least one visible enemy, monster, or hazard threatening the player?"
      },
      menu_cursor_visible: {
        type: "noul",
        instructions: "Is a selectable menu item, prompt, or cursor visible that expects confirm/navigation input?"
      },
      player_danger: {
        type: "score",
        instructions: "Rate immediate threat to the player on screen from 0 (safe) to 4 (critical danger / near death).",
        criteria: [
          "0: Completely safe, menu, or out of combat.",
          "1: Exploring with no active attack.",
          "2: Enemies visible or light skirmish.",
          "3: Heavy combat, projectiles, or surrounded.",
          "4: Critical danger, low health, or dying."
        ]
      },
      suggested_pace: {
        type: "choice",
        instructions: "Pick the broad immediate behavioral mode for an AI player on this frame.",
        criteria: {
          advance_explore: "Move forward / explore the level.",
          engage_attack: "Attack or fire at nearby enemies.",
          defend_evade: "Block, dodge, heal, or back away from heavy threat.",
          interact_loot: "Pick up loot, open door, or talk/read dialogue.",
          confirm_menu: "Navigate or press Start/Confirm on menu.",
          wait: "Cutscene/loading — wait without spamming inputs."
        }
      },
      p2_press_start_visible: {
        type: "noul",
        instructions: "Is a 'PRESS START', 'PUSH START', or 'INSERT COIN' prompt visible specifically in the Player 2 (top-right / right side) HUD?"
      },
      p2_continue_visible: {
        type: "noul",
        instructions: "Is a Player 2 'CONTINUE?' countdown timer (numbers 9..0) visible on the right side or top-right of the screen?"
      },
      is_paused_overlay: {
        type: "noul",
        instructions: "Is the game currently paused with a darkened pause screen or a 'PAUSE' text overlay halting gameplay?"
      },
      boss_active: {
        type: "noul",
        instructions: "Is a giant boss vehicle, mechanical boss, or major stage boss currently filling a large portion of the screen?"
      }
    }
  }
};

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * p)));
  return sorted[idx];
}

function summarizeAnswer(ans) {
  if (!ans || typeof ans !== "object") return null;
  if (typeof ans.noul === "number") {
    return {
      type: "noul",
      value: ans.noul >= 0.5,
      prob: Number(ans.noul.toFixed(4)),
      confidence: Number((ans.confidence ?? Math.max(ans.noul, 1 - ans.noul)).toFixed(4))
    };
  }
  if (typeof ans.choice === "string") {
    return {
      type: "choice",
      choice: ans.choice,
      confidence: Number((ans.confidence ?? 0).toFixed(4)),
      probabilities: ans.probabilities || undefined
    };
  }
  if (typeof ans.score === "number") {
    return {
      type: "score",
      score: Number(ans.score.toFixed(3)),
      confidence: Number((ans.confidence ?? 0).toFixed(4))
    };
  }
  return ans;
}

class DecisionThalamus {
  constructor(opts = {}) {
    this.endpoint = opts.endpoint || process.env.GEMINI_DECISION_ENDPOINT || DEFAULT_ENDPOINT;
    this.model = opts.model || process.env.GEMINI_DECISION_MODEL || DEFAULT_MODEL;
    this.fetchImpl = opts.fetchImpl || globalThis.fetch;
    this.nowFn = opts.nowFn || (() => Date.now());

    this.maxRpm = Math.max(1, Number(opts.maxRpm || process.env.GEMINI_DECISION_MAX_RPM || 24));
    this.minAutoIntervalMs = Math.max(250, Number(opts.minAutoIntervalMs || 1400));
    this.tacticsDeadlineMs = Math.max(200, Number(opts.tacticsDeadlineMs || 950));
    this.visionDeadlineMs = Math.max(400, Number(opts.visionDeadlineMs || 1900));
    this.cacheTtlMs = Math.max(200, Number(opts.cacheTtlMs || 1600));
    this.allowPaidKeyFallback = Boolean(opts.allowPaidKeyFallback || process.env.ALLOW_PAID_DECISION_KEY === "1");

    this.keyFileCandidates = opts.keyFileCandidates
      ? [...opts.keyFileCandidates]
      : [
          ...(process.env.GEMINI_DECISION_KEY_FILE ? [process.env.GEMINI_DECISION_KEY_FILE] : []),
          ...DEFAULT_FREE_KEY_CANDIDATES
        ];
    this.explicitApiKey = opts.apiKey || "";

    // RTOS runtime state
    this.inFlight = { tactics: false, vision: false };
    this.requestTimestamps = [];
    this.lastAutoAt = { tactics: 0, vision: 0 };
    this.cooldownUntilMs = 0;
    this.consecutive429 = 0;

    this.latenciesMs = [];
    this.stats = {
      ok: 0,
      fallbacks: 0,
      deadlinesExceeded: 0,
      rateLimited: 0,
      inFlightDropped: 0,
      rpmGuardDropped: 0,
      totalInputTokens: 0
    };
    this.lastTactics = null;
    this.lastTacticsAt = 0;
    this.lastVision = null;
    this.lastVisionAt = 0;
    this.lastError = null;
  }

  resolveKey(overrideApiKey = "") {
    const cleanOverride = String(overrideApiKey || "").trim();
    if (cleanOverride) {
      return { key: cleanOverride, source: "request_override", tier: "custom" };
    }
    if (this.explicitApiKey && String(this.explicitApiKey).trim()) {
      return { key: String(this.explicitApiKey).trim(), source: "constructor", tier: "free" };
    }
    const envFree = String(process.env.GEMINI_DECISION_API_KEY || process.env.GEMINI_FREE_API_KEY || "").trim();
    if (envFree) {
      return { key: envFree, source: "env_free", tier: "free" };
    }
    for (const candidate of this.keyFileCandidates) {
      try {
        if (candidate && fs.existsSync(candidate)) {
          const val = fs.readFileSync(candidate, "utf8").trim();
          if (val.length >= 20) {
            return { key: val, source: `file:${path.basename(candidate)}`, tier: "free" };
          }
        }
      } catch {
        // Ignore unreadable candidate and continue
      }
    }
    if (this.allowPaidKeyFallback) {
      const envPaid = String(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
      if (envPaid) {
        return { key: envPaid, source: "env_paid_opt_in", tier: "paid" };
      }
    }
    return { key: "", source: "none", tier: "none" };
  }

  _pruneRpmWindow(nowMs) {
    const cutoff = nowMs - 60000;
    while (this.requestTimestamps.length && this.requestTimestamps[0] < cutoff) {
      this.requestTimestamps.shift();
    }
  }

  _recordLatency(ms) {
    this.latenciesMs.push(ms);
    if (this.latenciesMs.length > 30) this.latenciesMs.shift();
  }

  getStatus() {
    const nowMs = this.nowFn();
    this._pruneRpmWindow(nowMs);
    const keyInfo = this.resolveKey();
    const cooldownRemainingMs = Math.max(0, this.cooldownUntilMs - nowMs);
    return {
      configured: Boolean(keyInfo.key),
      model: this.model,
      keySource: keyInfo.source,
      keyTier: keyInfo.tier,
      keyTail: keyInfo.key ? `...${keyInfo.key.slice(-4)}` : null,
      inFlight: { ...this.inFlight },
      rpmUsed60s: this.requestTimestamps.length,
      maxRpm: this.maxRpm,
      cooldownRemainingMs,
      p50Ms: percentile(this.latenciesMs, 0.5),
      p95Ms: percentile(this.latenciesMs, 0.95),
      lastLatencyMs: this.latenciesMs.length ? this.latenciesMs[this.latenciesMs.length - 1] : null,
      stats: { ...this.stats },
      presets: Object.keys(VISION_PRESETS),
      lastError: this.lastError,
      lastTactics: this.lastTactics
        ? {
            at: this.lastTacticsAt,
            tactic: this.lastTactics.tactic,
            tacticConfidence: this.lastTactics.tacticConfidence,
            gambit: this.lastTactics.gambit,
            defendNow: this.lastTactics.defendNow,
            dangerLevel: this.lastTactics.dangerLevel,
            latencyMs: this.lastTactics.latencyMs
          }
        : null,
      lastVision: this.lastVision
        ? {
            at: this.lastVisionAt,
            preset: this.lastVision.preset,
            latencyMs: this.lastVision.latencyMs,
            summary: this.lastVision.summary
          }
        : null
    };
  }

  async _callDecisionsApi({ lane, input, questions, deadlineMs, apiKeyOverride = "", auto = false, dropIfBusy = true }) {
    const nowMs = this.nowFn();
    this._pruneRpmWindow(nowMs);

    const keyInfo = this.resolveKey(apiKeyOverride);
    if (!keyInfo.key) {
      this.stats.fallbacks++;
      return { ok: false, mode: "local", reason: "no_free_decision_key" };
    }

    if (nowMs < this.cooldownUntilMs) {
      this.stats.fallbacks++;
      return {
        ok: false,
        mode: "local",
        reason: "rate_limit_cooldown",
        cooldownRemainingMs: this.cooldownUntilMs - nowMs
      };
    }

    if (this.inFlight[lane] && dropIfBusy) {
      this.stats.inFlightDropped++;
      return { ok: false, mode: "local", reason: "in_flight_dropped", skipped: true };
    }

    if (auto && nowMs - this.lastAutoAt[lane] < this.minAutoIntervalMs) {
      return { ok: false, mode: "local", reason: "min_interval_throttled", skipped: true };
    }

    if (this.requestTimestamps.length >= this.maxRpm) {
      this.stats.rpmGuardDropped++;
      this.stats.fallbacks++;
      return {
        ok: false,
        mode: "local",
        reason: "rpm_budget_guard",
        rpmUsed60s: this.requestTimestamps.length,
        maxRpm: this.maxRpm
      };
    }

    this.inFlight[lane] = true;
    if (auto) this.lastAutoAt[lane] = nowMs;
    this.requestTimestamps.push(nowMs);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), deadlineMs);
    const t0 = this.nowFn();

    try {
      const resp = await this.fetchImpl(this.endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": keyInfo.key
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: this.model,
          input,
          questions
        })
      });
      const latencyMs = Math.max(0, Math.round(this.nowFn() - t0));

      if (resp.status === 429) {
        this.consecutive429++;
        const backoffSec = Math.min(60, 15 * Math.pow(2, this.consecutive429 - 1));
        this.cooldownUntilMs = this.nowFn() + backoffSec * 1000;
        this.stats.rateLimited++;
        this.stats.fallbacks++;
        this.lastError = `HTTP 429 (cooldown ${backoffSec}s)`;
        return {
          ok: false,
          mode: "local",
          reason: "http_429_rate_limited",
          status: 429,
          latencyMs,
          cooldownSec: backoffSec
        };
      }

      if (!resp.ok) {
        const errText = (await resp.text().catch(() => "")).slice(0, 260);
        this.stats.fallbacks++;
        this.lastError = `HTTP ${resp.status}: ${errText}`;
        return {
          ok: false,
          mode: "local",
          reason: `decision_http_${resp.status}`,
          status: resp.status,
          latencyMs,
          error: errText
        };
      }

      const data = await resp.json();
      this.consecutive429 = 0;
      this.cooldownUntilMs = 0;
      this.lastError = null;
      this.stats.ok++;
      this._recordLatency(latencyMs);
      const inTok = Number(data?.usage?.total_input_tokens || 0);
      this.stats.totalInputTokens += inTok;

      return {
        ok: true,
        mode: "cloud",
        latencyMs,
        keyTier: keyInfo.tier,
        answers: data.answers || {},
        usage: data.usage || { total_input_tokens: inTok, total_output_tokens: 0 }
      };
    } catch (err) {
      const latencyMs = Math.max(0, Math.round(this.nowFn() - t0));
      const isTimeout = err && err.name === "AbortError";
      if (isTimeout) this.stats.deadlinesExceeded++;
      this.stats.fallbacks++;
      this.lastError = isTimeout ? `Deadline exceeded (${deadlineMs}ms)` : String(err?.message || err);
      return {
        ok: false,
        mode: "local",
        reason: isTimeout ? "deadline_exceeded" : "network_error",
        latencyMs,
        error: this.lastError
      };
    } finally {
      clearTimeout(timer);
      this.inFlight[lane] = false;
    }
  }

  buildTelemetryDigest(body = {}, { recentLog = "", seriesScore = null } = {}) {
    const lines = [
      `System=${body.system || "psx"} P1=${body.fighter || body.p1Fighter || "Fighter"} P2=${body.p2Fighter || "Fighter"}`,
      `HP: P1=${body.p1Hp ?? "?"}% P2=${body.p2Hp ?? "?"}% Distance=${body.distance || "mid"}${body.dx != null ? ` (dx=${body.dx})` : ""} Corner=${body.cornered || "center"}`,
      `Flags: p1Air=${Boolean(body.p1Airborne)} p1Block=${Boolean(body.p1BlockingNow)} p1Run=${Boolean(body.p1RunningNow)} jumpRate=${body.jumpRate ?? 0}`
    ];
    if (body.p1Stats) {
      const s = body.p1Stats;
      lines.push(
        `P1Stats: blockRatio=${s.blockRatio ?? "?"} punches=${s.punches ?? 0} kicks=${s.kicks ?? 0} specials=${s.specialAttempts ?? 0}`
      );
    }
    if (body.p1Habits10s) {
      const h = body.p1Habits10s;
      lines.push(`Last10s: sweeps=${h.sweeps ?? 0} uppercuts=${h.uppercuts ?? 0} jumps=${h.jumps ?? 0}`);
    }
    if (body.p1Habits3s) {
      const h3 = body.p1Habits3s;
      lines.push(`Last3s: sweeps=${h3.sweeps ?? 0} uppercuts=${h3.uppercuts ?? 0} jumps=${h3.jumps ?? 0} specials=${h3.specials ?? 0} blocks=${h3.blocks ?? 0}`);
    }
    if (body.p1Pattern) {
      lines.push(`P1LocalPattern=${body.p1Pattern}`);
    }
    if (body.activeStance || body.policyNumb) {
      lines.push(`P2Engram: stance=${body.activeStance || "default"} muscleNumb=${Boolean(body.policyNumb)}`);
    }
    if (seriesScore) {
      lines.push(`SeriesScore: P1=${seriesScore.p1 ?? 0} vs P2=${seriesScore.p2 ?? 0}`);
    }
    if (recentLog) {
      lines.push(`RecentLog: ${recentLog}`);
    }
    if (body.event) {
      lines.push(`Event=${body.event}`);
    }
    return lines.join("\n");
  }

  async evaluateTactics(body = {}, opts = {}) {
    const nowMs = this.nowFn();
    const auto = Boolean(opts.auto || body.auto);
    const dropIfBusy = opts.dropIfBusy !== undefined ? Boolean(opts.dropIfBusy) : auto;

    // If an auto tick hits an active in-flight call or throttle window, serve fresh cache when valid
    const digest = this.buildTelemetryDigest(body, {
      recentLog: opts.recentLog || "",
      seriesScore: opts.seriesScore || null
    });

    const raw = await this._callDecisionsApi({
      lane: "tactics",
      input: digest,
      questions: opts.questions || TACTICS_QUESTIONS,
      deadlineMs: Number(body.deadlineMs || opts.deadlineMs || this.tacticsDeadlineMs),
      apiKeyOverride: body.apiKey || "",
      auto,
      dropIfBusy
    });

    if (!raw.ok) {
      if (raw.skipped && this.lastTactics && nowMs - this.lastTacticsAt <= this.cacheTtlMs) {
        return { ...this.lastTactics, cached: true, skipReason: raw.reason };
      }
      return raw;
    }

    const ans = raw.answers || {};
    const tacticChoice = ans.tactic?.choice;
    const tactic = VALID_TACTICS.includes(tacticChoice) ? tacticChoice : "adaptive";
    const tacticConfidence = Number((ans.tactic?.confidence ?? 0).toFixed(4));

    const gambitChoice = ans.gambit?.choice;
    const gambitConfidence = Number((ans.gambit?.confidence ?? 0).toFixed(4));
    const gambit =
      VALID_GAMBITS.includes(gambitChoice) && gambitChoice !== "none" && gambitConfidence >= 0.45
        ? gambitChoice
        : null;

    const defendProb = Number((ans.defend_now?.noul ?? 0).toFixed(4));
    const defendNow = defendProb >= 0.6;
    const dangerLevel = typeof ans.danger_level?.score === "number" ? Number(ans.danger_level.score.toFixed(2)) : 0;

    const summary = {};
    for (const [k, v] of Object.entries(ans)) summary[k] = summarizeAnswer(v);

    const result = {
      ok: true,
      mode: "cloud",
      label: `RING1 ${this.model.replace(/^models\//, "")} (${raw.latencyMs}ms)`,
      model: this.model,
      latencyMs: raw.latencyMs,
      tactic,
      tacticConfidence,
      gambit,
      gambitConfidence,
      defendNow,
      defendProb,
      dangerLevel,
      taunt: null, // Ring 1 produces 0 output tokens by design; banter stays in Ring 2/3.
      summary,
      usage: raw.usage
    };

    this.lastTactics = result;
    this.lastTacticsAt = this.nowFn();
    return result;
  }

  async evaluateVision(params = {}, opts = {}) {
    const presetName = String(params.preset || "mkt_fight").trim().toLowerCase();
    const presetObj = VISION_PRESETS[presetName] || null;
    const questions =
      params.questions && typeof params.questions === "object" && Object.keys(params.questions).length > 0
        ? params.questions
        : presetObj?.questions || VISION_PRESETS.universal_game.questions;

    let imageBase64 = String(params.imageBase64 || "").trim();
    let mimeType = String(params.mimeType || "image/jpeg").trim();

    if (imageBase64.startsWith("data:")) {
      const m = imageBase64.match(/^data:([^;]+);base64,(.+)$/);
      if (m) {
        mimeType = m[1];
        imageBase64 = m[2];
      }
    }

    if (!imageBase64 && params.imageBuffer && Buffer.isBuffer(params.imageBuffer)) {
      imageBase64 = params.imageBuffer.toString("base64");
    }

    if (!imageBase64) {
      return { ok: false, mode: "local", reason: "missing_image_input" };
    }

    const resolution = ["low", "medium", "high"].includes(params.resolution)
      ? params.resolution
      : presetObj?.defaultResolution || "low";

    const input = [];
    if (params.contextText) {
      input.push({ type: "text", text: String(params.contextText).slice(0, 600) });
    }
    input.push({
      type: "image",
      data: imageBase64,
      mime_type: mimeType,
      resolution
    });

    const raw = await this._callDecisionsApi({
      lane: "vision",
      input,
      questions,
      deadlineMs: Number(params.deadlineMs || opts.deadlineMs || this.visionDeadlineMs),
      apiKeyOverride: params.apiKey || "",
      auto: Boolean(opts.auto || params.auto),
      dropIfBusy: opts.dropIfBusy !== undefined ? Boolean(opts.dropIfBusy) : Boolean(params.auto)
    });

    if (!raw.ok) return raw;

    const summary = {};
    for (const [k, v] of Object.entries(raw.answers || {})) {
      summary[k] = summarizeAnswer(v);
    }

    const result = {
      ok: true,
      mode: "cloud",
      preset: params.questions ? "custom" : presetObj ? presetName : "universal_game",
      resolution,
      mimeType,
      model: this.model,
      latencyMs: raw.latencyMs,
      summary,
      answers: raw.answers,
      usage: raw.usage
    };

    this.lastVision = result;
    this.lastVisionAt = this.nowFn();
    return result;
  }
}

module.exports = {
  DecisionThalamus,
  TACTICS_QUESTIONS,
  VISION_PRESETS,
  DEFAULT_MODEL,
  DEFAULT_ENDPOINT
};
