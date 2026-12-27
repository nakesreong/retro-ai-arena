#!/usr/bin/env node
// Automated verification suite for Ring 1 Decision Thalamus (feat/gemini-decision-ring1):
//   1. Free-key isolation (never touches paid GEMINI_API_KEY unless opted in)
//   2. Calibrated tactics parsing (tactic, gambit threshold, defend_now, danger_level, 0 output tokens)
//   3. RTOS Hard Deadline abort (AbortController -> immediate local fallback)
//   4. RTOS Single-Flight drop (no queue buildup; serves fresh cache when available)
//   5. RTOS Sliding-Window RPM Guard + HTTP 429 exponential cooldown circuit breaker
//   6. Vision presets (mkt_fight, mkt_char_select, universal_game) + dataUrl mime extraction
//   7. queryCortex("gemini_decision") routing & PartnerBrain set_ring1 / ring1Signal passthrough

import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { PartnerBrain } from "../public/js/partner_brain.js";

const require = createRequire(import.meta.url);
const { DecisionThalamus, VISION_PRESETS } = require("../server/decision_thalamus.js");
const { queryCortex } = require("../server/cortex_proxy.js");

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL  ${name}\n        ${err?.stack || err}`);
  }
}

function makeMockResp(status, bodyObj) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => bodyObj,
    text: async () => JSON.stringify(bodyObj)
  };
}

console.log("\n=== Ring 1 Decision Thalamus Test Suite ===\n");

await test("Key isolation: refuses paid GEMINI_API_KEY by default when no free key exists", () => {
  const prevPaid = process.env.GEMINI_API_KEY;
  const prevFree = process.env.GEMINI_FREE_API_KEY;
  const prevDec = process.env.GEMINI_DECISION_API_KEY;
  try {
    process.env.GEMINI_API_KEY = "PAID_KEY_SHOULD_NOT_BE_USED_1234567890";
    delete process.env.GEMINI_FREE_API_KEY;
    delete process.env.GEMINI_DECISION_API_KEY;
    const dt = new DecisionThalamus({ keyFileCandidates: ["__nonexistent_free_key_file__.txt"] });
    const st = dt.getStatus();
    assert.equal(st.configured, false);
    assert.equal(st.keySource, "none");
    assert.equal(st.keyTail, null);
  } finally {
    if (prevPaid === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevPaid;
    if (prevFree === undefined) delete process.env.GEMINI_FREE_API_KEY;
    else process.env.GEMINI_FREE_API_KEY = prevFree;
    if (prevDec === undefined) delete process.env.GEMINI_DECISION_API_KEY;
    else process.env.GEMINI_DECISION_API_KEY = prevDec;
  }
});

await test("evaluateTactics: parses choice/noul/score accurately and enforces gambit confidence gate", async () => {
  let seenHeaders = null;
  let seenBody = null;
  const dt = new DecisionThalamus({
    apiKey: "TEST_FREE_KEY_1234567890ABCD",
    fetchImpl: async (_url, init) => {
      seenHeaders = init.headers;
      seenBody = JSON.parse(init.body);
      return makeMockResp(200, {
        answers: {
          tactic: { type: "choice", choice: "defensive", confidence: 0.84 },
          gambit: { type: "choice", choice: "corner_escape_mix", confidence: 0.71 },
          defend_now: { type: "noul", noul: 0.88, confidence: 0.88 },
          danger_level: { type: "score", score: 3.4, confidence: 0.67 }
        },
        usage: { total_input_tokens: 145, total_output_tokens: 0 }
      });
    }
  });

  const res = await dt.evaluateTactics({
    fighter: "Baraka",
    p2Fighter: "Rayden",
    p1Hp: 70,
    p2Hp: 35,
    distance: "close",
    cornered: "left"
  });
  assert.equal(res.ok, true);
  assert.equal(res.mode, "cloud");
  assert.equal(res.tactic, "defensive");
  assert.equal(res.tacticConfidence, 0.84);
  assert.equal(res.gambit, "corner_escape_mix");
  assert.equal(res.defendNow, true);
  assert.equal(res.dangerLevel, 3.4);
  assert.equal(res.taunt, null);
  assert.equal(seenHeaders["x-goog-api-key"], "TEST_FREE_KEY_1234567890ABCD");
  assert.equal(seenBody.model, "models/gemini-decision-2");
  assert.equal(dt.getStatus().stats.totalInputTokens, 145);
});

await test("RTOS Hard Deadline: aborts hung API call at deadlineMs and falls back cleanly", async () => {
  const dt = new DecisionThalamus({
    apiKey: "TEST_FREE_KEY_1234567890ABCD",
    tacticsDeadlineMs: 220,
    fetchImpl: (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => {
          const e = new Error("Aborted");
          e.name = "AbortError";
          reject(e);
        });
      })
  });
  const res = await dt.evaluateTactics({ fighter: "Baraka" }, { deadlineMs: 220 });
  assert.equal(res.ok, false);
  assert.equal(res.mode, "local");
  assert.equal(res.reason, "deadline_exceeded");
  assert.equal(dt.getStatus().stats.deadlinesExceeded, 1);
  assert.equal(dt.getStatus().inFlight.tactics, false);
});

await test("RTOS Single-Flight: drops overlapping auto tick instead of queuing stale frames", async () => {
  let releaseFirst;
  const firstDone = new Promise((r) => {
    releaseFirst = r;
  });
  const dt = new DecisionThalamus({
    apiKey: "TEST_FREE_KEY_1234567890ABCD",
    minAutoIntervalMs: 250,
    fetchImpl: async () => {
      await firstDone;
      return makeMockResp(200, {
        answers: {
          tactic: { type: "choice", choice: "aggro", confidence: 0.9 },
          gambit: { type: "choice", choice: "none", confidence: 0.8 },
          defend_now: { type: "noul", noul: 0.1 },
          danger_level: { type: "score", score: 1.0, confidence: 0.8 }
        },
        usage: { total_input_tokens: 100, total_output_tokens: 0 }
      });
    }
  });

  const p1 = dt.evaluateTactics({ fighter: "Jax" }, { auto: true, dropIfBusy: true });
  const p2 = await dt.evaluateTactics({ fighter: "Jax" }, { auto: true, dropIfBusy: true });
  assert.equal(p2.ok, false);
  assert.equal(p2.reason, "in_flight_dropped");
  assert.equal(dt.getStatus().stats.inFlightDropped, 1);

  releaseFirst();
  const r1 = await p1;
  assert.equal(r1.ok, true);
  assert.equal(r1.tactic, "aggro");
});

await test("RTOS Circuit Breaker: HTTP 429 triggers exponential cooldown & RPM budget guard blocks burst", async () => {
  let fakeNow = 100000;
  const dt = new DecisionThalamus({
    apiKey: "TEST_FREE_KEY_1234567890ABCD",
    nowFn: () => fakeNow,
    maxRpm: 2,
    fetchImpl: async () => makeMockResp(429, { error: "Resource exhausted" })
  });

  const r1 = await dt.evaluateTactics({ fighter: "Stryker" });
  assert.equal(r1.ok, false);
  assert.equal(r1.reason, "http_429_rate_limited");
  assert.equal(r1.cooldownSec, 15);

  // Immediately blocked by cooldown without calling fetch
  const r2 = await dt.evaluateTactics({ fighter: "Stryker" });
  assert.equal(r2.reason, "rate_limit_cooldown");

  // Advance past cooldown -> 2nd 429 doubles to 30s
  fakeNow += 16000;
  const r3 = await dt.evaluateTactics({ fighter: "Stryker" });
  assert.equal(r3.reason, "http_429_rate_limited");
  assert.equal(r3.cooldownSec, 30);

  // Advance past 30s cooldown -> now hits maxRpm=2 within 60s window!
  fakeNow += 31000;
  const r4 = await dt.evaluateTactics({ fighter: "Stryker" });
  assert.equal(r4.reason, "rpm_budget_guard");
});

await test("evaluateVision: extracts dataUrl mimeType and loads mkt_fight / mkt_char_select / universal_game presets", async () => {
  assert.ok(VISION_PRESETS.mkt_fight && VISION_PRESETS.mkt_char_select && VISION_PRESETS.universal_game);
  let capturedInput = null;
  let capturedQKeys = null;
  const dt = new DecisionThalamus({
    apiKey: "TEST_FREE_KEY_1234567890ABCD",
    fetchImpl: async (_url, init) => {
      const b = JSON.parse(init.body);
      capturedInput = b.input;
      capturedQKeys = Object.keys(b.questions);
      return makeMockResp(200, {
        answers: {
          screen_mode: { type: "choice", choice: "active_gameplay", confidence: 0.94 },
          in_combat: { type: "noul", noul: 0.89 }
        },
        usage: { total_input_tokens: 420, total_output_tokens: 0 }
      });
    }
  });

  const res = await dt.evaluateVision({
    imageBase64: "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
    preset: "universal_game",
    contextText: "Diablo PS1 dungeon floor 2"
  });
  assert.equal(res.ok, true);
  assert.equal(res.preset, "universal_game");
  assert.equal(res.mimeType, "image/jpeg");
  assert.equal(capturedInput.length, 2);
  assert.equal(capturedInput[1].mime_type, "image/jpeg");
  assert.equal(capturedInput[1].data, "/9j/4AAQSkZJRg==");
  assert.ok(capturedQKeys.includes("screen_mode") && capturedQKeys.includes("suggested_pace"));
});

await test("queryCortex & PartnerBrain: routes provider='gemini_decision' and toggles set_ring1 cleanly", async () => {
  const dt = new DecisionThalamus({
    apiKey: "TEST_FREE_KEY_1234567890ABCD",
    fetchImpl: async () =>
      makeMockResp(200, {
        answers: {
          tactic: { type: "choice", choice: "zoner", confidence: 0.91 },
          gambit: { type: "choice", choice: "none", confidence: 0.82 },
          defend_now: { type: "noul", noul: 0.25 },
          danger_level: { type: "score", score: 1.5, confidence: 0.7 }
        },
        usage: { total_input_tokens: 130, total_output_tokens: 0 }
      })
  });
  const fakeDossierStore = {
    loadLocalPersona: () => null,
    dossier: { seriesScore: { p1: 10, p2: 12 } },
    readRecentMatchLog: () => []
  };
  const res = await queryCortex(
    { provider: "gemini_decision", fighter: "Baraka", p1Hp: 80, p2Hp: 90, distance: "far", auto: false },
    { dossierStore: fakeDossierStore, decisionThalamus: dt }
  );
  assert.equal(res.mode, "cloud");
  assert.equal(res.tactic, "zoner");

  const brain = new PartnerBrain({});
  assert.equal(brain.ring1TacticsEnabled, false);
  await brain.handleRemoteCommand({ type: "set_ring1", enabled: true });
  assert.equal(brain.ring1TacticsEnabled, true);
  await brain.handleRemoteCommand({ type: "set_ring1", enabled: false });
  assert.equal(brain.ring1TacticsEnabled, false);
});

console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
