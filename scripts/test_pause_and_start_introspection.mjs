#!/usr/bin/env node
// Regression tests for:
//   1. ArenaEventBus prefrontalBusy / fastBusy introspection
//   2. MotorStartGuard RAM-verified CPU-join debounce override
//   3. MenuCopilot manual P1 pause preservation & extended CONTINUE pulse window
//   4. Cyrax v3, Rain v21, and Reptile v7 live-session bugfixes

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { MenuCopilot } from "../public/js/menu_copilot.js";
import { MK_FIGHTERS, findFighterByQuery } from "../public/js/movelists.js";
import { pickFinisherForFighter } from "../public/js/brain/finisher_engine.js";
import { PartnerBrain } from "../public/js/partner_brain.js";

const require = createRequire(import.meta.url);
const { ArenaEventBus } = require("../server/event_bus.js");
const { MotorStartGuard } = require("../server/motor_guard.js");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL  ${name}\n        ${err.stack || err.message}`);
    failed++;
  }
}

function loadPolicyDecide(relPath) {
  const fullPath = path.join(ROOT, relPath);
  if (!fs.existsSync(fullPath)) return null;
  const code = fs.readFileSync(fullPath, "utf8");
  const factory = new Function(`${code}\nreturn decide;`);
  const decide = factory();
  assert.equal(typeof decide, "function", `${relPath} must define decide()`);
  return decide;
}

function makeHelpers(specials = []) {
  const cds = new Map();
  return {
    canAct: true,
    hasSpecial: (k) => specials.includes(k),
    takeCd: (key, ms) => {
      const now = Date.now();
      const until = cds.get(key) || 0;
      if (now < until) return false;
      cds.set(key, now + ms);
      return true;
    }
  };
}

console.log("\n=== Pause Ownership, START Reliability, Introspection & Engram Regression Suite ===\n");

await test("ArenaEventBus tracks prefrontalListening / prefrontalBusy & fastListening accurately", async () => {
  const bus = new ArenaEventBus({});
  assert.equal(bus.getAgentStatus().introspection.prefrontalListening, false);
  assert.equal(bus.getAgentStatus().introspection.prefrontalBusy, false);

  const pfWait = bus.wait({ since: 0, timeoutMs: 2000, role: "prefrontal" });
  const fastWait = bus.wait({ since: 0, timeoutMs: 2000, role: "fast" });

  let st = bus.getAgentStatus();
  assert.equal(st.introspection.prefrontalListening, true);
  assert.equal(st.introspection.prefrontalBusy, false);
  assert.equal(st.introspection.fastListening, true);

  // Wake both waiters -> prefrontal leaves wait to think => prefrontalBusy = true!
  bus.emit("round_end", { winner: "p1" });
  const [pfRes, fastRes] = await Promise.all([pfWait, fastWait]);
  assert.equal(pfRes.woke, true);
  assert.equal(fastRes.woke, true);

  st = bus.getAgentStatus();
  assert.equal(st.introspection.prefrontalListening, false);
  assert.equal(st.introspection.prefrontalBusy, true);
  assert.equal(st.introspection.fastBusy, true);

  // Prefrontal returns to wait -> prefrontalBusy flips back to false!
  const pfWait2 = bus.wait({ since: bus.seq, timeoutMs: 80, role: "prefrontal" });
  st = bus.getAgentStatus();
  assert.equal(st.introspection.prefrontalListening, true);
  assert.equal(st.introspection.prefrontalBusy, false);
  await pfWait2;
  if (bus.agentGraceTimer) clearTimeout(bus.agentGraceTimer);
});

await test("ArenaEventBus.selfFlags raises FREE_PAUSE_SUGGESTED & STOP_MECHANICAL_UNPAUSE / STOP_BLIND_START and resets on join", async () => {
  const bus = new ArenaEventBus({});
  bus.setThinkingFlag(true, { reason: "переписываю cyrax.js", by: "prefrontal" });
  let sf = bus.getSelfFlagsSnapshot(Date.now(), {
    paused: false,
    ramScreen: "CONTINUE",
    inMatch: false,
    p2Human: false,
    sessionMode: "fighting_2p"
  });
  assert.equal(sf.timerTickingNow, true);
  assert.equal(sf.thinking, true);
  assert.ok(sf.warnings.some((w) => w.startsWith("FREE_PAUSE_SUGGESTED")), "Must warn to hit free pause while thinking!");

  // Simulate 2 unpauses + 2 failed STARTs -> loop-break red flags MUST fire!
  bus.noteAgentUnpause({ screen: "CONTINUE", p2Human: false });
  bus.noteMotorFault("start_failed", { screen: "CONTINUE" });
  bus.noteAgentUnpause({ screen: "CONTINUE", p2Human: false });
  bus.noteMotorFault("start_failed", { screen: "CONTINUE" });
  sf = bus.getSelfFlagsSnapshot(Date.now(), {
    paused: false,
    ramScreen: "CONTINUE",
    inMatch: false,
    p2Human: false,
    sessionMode: "fighting_2p"
  });
  assert.equal(sf.startFailuresStreak, 2);
  assert.equal(sf.unpauseWithoutJoinStreak, 2);
  assert.ok(sf.warnings.some((w) => w.startsWith("STOP_MECHANICAL_UNPAUSE")));
  assert.ok(sf.warnings.some((w) => w.startsWith("STOP_BLIND_START")));

  // Success resets fault streaks cleanly
  bus.noteMotorSuccess("p2_joined");
  bus.setThinkingFlag(false);
  sf = bus.getSelfFlagsSnapshot(Date.now(), {
    paused: false,
    ramScreen: "CHAR_SELECT",
    inMatch: false,
    p2Human: true,
    sessionMode: "fighting_2p"
  });
  assert.equal(sf.startFailuresStreak, 0);
  assert.equal(sf.unpauseWithoutJoinStreak, 0);
  assert.equal(sf.warnings.length, 0);
  if (bus.agentGraceTimer) clearTimeout(bus.agentGraceTimer);
});

await test("MotorStartGuard allows 1800ms debounce override for RAM CPU-join while preserving 5500ms default", async () => {
  let fakeNow = 10_000;
  const guard = new MotorStartGuard({ debounceMs: 5500, nowFn: () => fakeNow });

  const first = guard.evaluateStartPress({ source: "fast_pilot", debounceMs: 1800 });
  assert.equal(first.allowed, true);

  fakeNow += 1200;
  const blockedFast = guard.evaluateStartPress({ source: "prefrontal", debounceMs: 1800 });
  assert.equal(blockedFast.allowed, false);

  fakeNow += 700; // 1900ms total
  const allowedRamJoin = guard.evaluateStartPress({ source: "prefrontal", debounceMs: 1800 });
  assert.equal(allowedRamJoin.allowed, true);

  fakeNow += 2500;
  const blockedDefault = guard.evaluateStartPress({ source: "fast_pilot" });
  assert.equal(blockedDefault.allowed, false, "Default blind Co-op debounce must remain 5500ms");
});

await test("MenuCopilot.pickFighterByRam has ZERO hidden unpause or START side-effects in Live Agent PvP", async () => {
  let paused = true;
  let unpauseCalls = 0;
  let startPresses = 0;
  const events = [];

  const copilot = new MenuCopilot({
    getEnabled: () => true,
    getAutoJoin: () => false,
    getAutoFollow: () => false,
    getPhase: () => "OUT_OF_MATCH",
    getRamScreen: () => "CONTINUE",
    getRamSnapshot: () => ({
      supported: true,
      profile: "psx_mkt",
      screen: "CONTINUE",
      inMatch: false,
      p1Human: true,
      p2Human: false
    }),
    getSessionMode: () => "fighting_2p",
    getCortexProvider: () => "agent",
    getPaused: () => paused,
    onEnsureUnpaused: () => {
      unpauseCalls++;
      return false;
    },
    pressStartP2: async () => { startPresses++; },
    runSequence: async () => {},
    randomPickFighterP2: async () => {},
    onEvent: (type, payload) => events.push({ type, payload })
  });

  // 1) While paused: pick MUST NOT touch pause or fire START
  const resPaused = await copilot.pickFighterByRam("ermac");
  assert.equal(paused, true);
  assert.equal(unpauseCalls, 0, "pickFighterByRam must NEVER call onEnsureUnpaused!");
  assert.equal(startPresses, 0, "pickFighterByRam must NEVER fire START while paused!");
  assert.equal(resPaused.mode, "queued_while_paused");
  assert.equal(copilot.pendingFighter, "ermac");

  // 2) Even when unpaused on CONTINUE in Live Agent PvP: pick queues cleanly WITHOUT secretly spamming START!
  paused = false;
  copilot.onUnpaused();
  const resContinue = await copilot.pickFighterByRam("ermac");
  await new Promise((r) => setTimeout(r, 350));
  copilot.clearTimers();
  assert.equal(resContinue.mode, "queued_for_char_select");
  assert.equal(startPresses, 0, "Live Agent PvP must own START explicitly — zero hidden CONTINUE spam!");
});

await test("Cyrax v3 NEVER holds DOWN+BLK while enemy is trapped in Green Energy Net at mid/far", async () => {
  const decide = loadPolicyDecide("live_state/policies/cyrax.js");
  if (!decide) return; // local gitignored engram — skipped on clean CI checkout
  const mem = { netAt: 10_000 };
  const helpers = makeHelpers(["cyrax_net"]);

  // Far range (dx = 150) right after Net connects, even if p1Action still flags isSpecial!
  const dFar = decide(
    {
      nowMs: 10_500,
      dx: 150,
      distance: "far",
      p1Airborne: false,
      p1SitDuck: true,
      p1ActionInfo: { isHitstun: true, isSpecial: true, isBlocking: false, isProjectile: false, isAttacking: false },
      p2Airborne: false,
      p2Hitstun: false,
      p1FacingMe: true
    },
    {},
    {},
    mem,
    helpers
  );
  assert.ok(dFar, "Cyrax must act on trapped far enemy");
  assert.notEqual(dFar.tag, "cyrax_special_guard", "Cyrax must NEVER block a netted enemy!");
  assert.deepEqual(dFar.hold, ["FWD", "RUN"], "Cyrax must sprint straight into a far netted enemy");

  // Close range (dx = 50) -> immediate punish
  const dClose = decide(
    {
      nowMs: 10_900,
      dx: 50,
      distance: "close",
      p1Airborne: false,
      p1SitDuck: true,
      p1ActionInfo: { isHitstun: true, isSpecial: false, isBlocking: false, isProjectile: false, isAttacking: false },
      p2Airborne: false,
      p2Hitstun: false,
      p1FacingMe: true
    },
    {},
    {},
    mem,
    helpers
  );
  assert.ok(dClose.action === "hit_confirm_combo" || dClose.action === "uppercut");
});

await test("Rain v21 cuts raw pressure_chain at dx=78 on clutch_kill_confirm and uses hit_confirm_combo at dx<=62", async () => {
  const decide = loadPolicyDecide("live_state/policies/rain.js");
  if (!decide) return; // local gitignored engram — skipped on clean CI checkout
  const helpers = makeHelpers(["rain_lightning", "rain_bubble"]);

  const dMidClose = decide(
    {
      nowMs: 20_000,
      dx: 78,
      distance: "mid",
      p1Hp: 10,
      p1Airborne: false,
      p1ActionInfo: { isAttacking: false, isSpecial: false, isProjectile: false, isBlocking: false },
      p2Airborne: false,
      p2Hitstun: false,
      p1FacingMe: true
    },
    {},
    { p1Id: "noob_saibot" },
    { stance: "zoning_trap" },
    helpers
  );
  assert.notEqual(dMidClose?.action, "pressure_chain", "Rain must NOT whiff raw pressure_chain at dx=78");

  const dTrueClose = decide(
    {
      nowMs: 20_500,
      dx: 54,
      distance: "close",
      p1Hp: 10,
      p1Airborne: false,
      p1ActionInfo: { isAttacking: false, isSpecial: false, isProjectile: false, isBlocking: false },
      p2Airborne: false,
      p2Hitstun: false,
      p1FacingMe: true
    },
    {},
    { p1Id: "noob_saibot" },
    { stance: "zoning_trap" },
    helpers
  );
  assert.equal(dTrueClose?.action, "hit_confirm_combo");
  assert.equal(dTrueClose?.tag, "clutch_kill_confirm");
});

await test("Reptile v7 NEVER fires forceball_run_in_uppercut on unconfirmed airborne opponent (dropped Forceball)", async () => {
  const decide = loadPolicyDecide("live_state/policies/reptile.js");
  if (!decide) return; // local gitignored engram — skipped on clean CI checkout
  const helpers = makeHelpers(["reptile_fast", "reptile_slide"]);

  // Dropped Forceball -> Liu Kang jumps with an active projectile (NOT in hitstun / sitDuck!)
  const dUnconfirmed = decide(
    {
      nowMs: 30_450,
      dx: 120,
      distance: "mid",
      p1Airborne: true,
      p1SitDuck: false,
      p1ActionInfo: { isHitstun: false, isSpecial: true, isProjectile: true, isAttacking: true },
      p2Airborne: false,
      p2Hitstun: false,
      p1FacingMe: true
    },
    {},
    {},
    { ballAt: 30_000, stance: "rush" },
    helpers
  );
  assert.notEqual(dUnconfirmed?.tag, "forceball_run_in_uppercut", "Must NOT run_in_uppercut into unconfirmed air fireball!");
  assert.equal(dUnconfirmed?.tag, "reptile_continuous_guard");

  // Confirmed Forceball launch (isHitstun === true, airborne, dx = 88) -> run_in_uppercut!
  const dConfirmed = decide(
    {
      nowMs: 30_450,
      dx: 88,
      distance: "mid",
      p1Airborne: true,
      p1SitDuck: true,
      p1ActionInfo: { isHitstun: true, isSpecial: false, isProjectile: false, isAttacking: false },
      p2Airborne: false,
      p2Hitstun: false,
      p1FacingMe: true
    },
    {},
    {},
    { ballAt: 30_000, stance: "rush" },
    helpers
  );
  assert.equal(dConfirmed?.tag, "forceball_run_in_uppercut");
  assert.equal(dConfirmed?.action, "run_in_uppercut");
});

await test("All 28 playable MKT fighters have runnable 11-step Brutalities and full Finisher Zoo rotates cleanly", async () => {
  const withBrutality = MK_FIGHTERS.filter((f) =>
    (f.finishers || []).some((m) => m.kind === "brutality" && Array.isArray(m.steps) && m.steps.length === 11)
  );
  assert.equal(withBrutality.length, 28, "All 28 playable human/ninja/cyborg fighters must have 11-step Brutalities");

  const ermac = findFighterByQuery("ermac", "Mortal Kombat Trilogy (USA) (Rev 1).cue");
  const brut = pickFinisherForFighter(ermac, "brutality");
  assert.equal(brut?.kind, "brutality");
  assert.equal(brut?.steps?.length, 11);

  // Sample 120 auto picks (normal block round) -> must produce ALL THREE: brutality, fatality, AND stage!
  const seenNormal = new Set();
  for (let i = 0; i < 120; i++) {
    const fin = pickFinisherForFighter(ermac, "auto", { allowNoBlockFinishers: false, recentKinds: [] });
    if (fin) seenNormal.add(fin.kind);
  }
  assert.equal(seenNormal.has("brutality"), true, "Auto rotation must pick Brutality");
  assert.equal(seenNormal.has("fatality"), true, "Auto rotation must pick Fatality");
  assert.equal(seenNormal.has("stage"), true, "Auto rotation must pick Stage Fatality (no longer dead code!)");

  // Sample 120 auto picks on a No-Block round -> must strongly pick Friendship & Babality!
  let funCount = 0;
  for (let i = 0; i < 120; i++) {
    const fin = pickFinisherForFighter(ermac, "auto", { allowNoBlockFinishers: true, recentKinds: [] });
    if (fin && (fin.kind === "friendship" || fin.kind === "babality")) funCount++;
  }
  assert.ok(funCount >= 60, `Expected >=60/120 Friendship/Babality on no-block round, got ${funCount}`);

  // Stage exclusion fallback must never return stage
  const noStage = pickFinisherForFighter(ermac, "auto", { excludeKinds: ["stage"] });
  assert.notEqual(noStage?.kind, "stage");
});

await test("PartnerBrain fighter-authentic dial-a-combos pull real movelist steps (7-hit Kung Lao / 6-hit Sub-Zero)", async () => {
  const brain = new PartnerBrain({
    onPressP2: () => {},
    onReleaseP2: () => {},
    onQuip: () => {},
    onTacticChange: () => {},
    onCortexMode: () => {},
    onMoodChange: () => {},
    onGambitUpdate: () => {},
    onArenaEvent: () => {},
    onFightersChange: () => {},
    onPolicyChange: () => {},
    onMirrorChange: () => {},
    onAgreementsChange: () => {},
    onSessionModeChange: () => {},
    onTowerAutoPause: () => {},
    onPickAutoPause: () => {},
    onEnsureUnpaused: () => {},
    getP1KeyLabels: () => null,
    getRamSnapshot: () => null
  });
  brain.romName = "Mortal Kombat Trilogy (USA) (Rev 1).cue";
  brain.p2FighterId = "kung_lao";
  const bestLao = brain._pickFighterCombo("best");
  assert.equal(bestLao?.steps?.length, 7, "Kung Lao best dial-a-combo must be his 7-hit Classic chain");

  brain.p2FighterId = "sub_zero";
  const bestSub = brain._pickFighterCombo("best");
  assert.equal(bestSub?.steps?.length, 6, "Sub-Zero best dial-a-combo must be his 6-hit Cryo chain");

  brain.p2FighterId = "reptile";
  const bestRep = brain._pickFighterCombo("best");
  assert.equal(bestRep?.steps?.length, 4, "Reptile best dial-a-combo must be his 4-hit Acid chain");

  // Verify MKT hit_confirm_combo uses 0ms confirmWindowMs and NEVER false-aborts at dx=27!
  const capturedCalls = [];
  brain.runSequence = async (steps, opts) => {
    capturedCalls.push({ steps, opts });
    return true;
  };
  brain.lastVision = { ramActive: true, dx: 64, p1Hp: 100, p1ActionInfo: { isBlocking: false, isHitstun: false } };
  await brain.performFighterCombo("best", true, { hitConfirm: true });
  assert.equal(capturedCalls.length, 1);
  assert.equal(capturedCalls[0].opts.confirmWindowMs, 0, "MKT dial-a-combo must NOT pause 85ms mid-cancel!");
  assert.deepEqual(capturedCalls[0].steps[0].hold, ["LEFT", "RUN"], "At dx=64 HP starter must prepend micro FWD+RUN step");
  assert.equal(capturedCalls[0].opts.confirmSteps.length, 2, "Remaining 2 hits of 4-hit dial must follow seamlessly");
});

await test("Clean role ownership (Fast owns round_end, Prefrontal skips menu_timer_ticking) + lightweight Anti-Echo (no 11s muzzle)", async () => {
  const cliSrc = fs.readFileSync(path.join(ROOT, "scripts", "arena_cli.mjs"), "utf8");
  const fastMatch = cliSrc.match(/fast:\s*\{[\s\S]*?types:\s*"([^"]+)"/);
  const prefMatch = cliSrc.match(/prefrontal:\s*\{[\s\S]*?types:\s*"([^"]+)"/);
  assert.ok(fastMatch && fastMatch[1].includes("round_end"), "Fast Pilot must receive round_end to own live screen reactions");
  assert.ok(prefMatch && !prefMatch[1].includes("menu_timer_ticking"), "Prefrontal must NOT wake on CONTINUE menu_timer_ticking");

  const bus = new ArenaEventBus({});
  bus.recordChat({ sender: "Gemini", source: "fast_pilot", text: "Охуенный камбэк на 3% ХП!", replyToSeq: 42 });

  // No hard 11s muzzle: Prefrontal can still answer a fresh strategic thought / question freely
  const freeReply = bus.evaluateSayGate({
    source: "prefrontal",
    text: "Переключаю тактику и беру Нуб Сайбота — сейчас проверю комбо!"
  });
  assert.equal(freeReply.allowed, true, "Zero hard speech-lock rails — distinct prefrontal speech is allowed");

  // Exact same replyToSeq across sibling tiers -> still blocked
  const dupReply = bus.evaluateSayGate({
    source: "prefrontal",
    text: "Ответ на то же сообщение",
    replyToSeq: 42
  });
  assert.equal(dupReply.allowed, false);
  assert.equal(dupReply.reason, "duplicate_reply_to_seq");

  // Near-identical copy-paste echo within 10s -> still blocked
  const literalEcho = bus.evaluateSayGate({
    source: "prefrontal",
    text: "Охуенный камбэк на 3% ХП, солнце!"
  });
  assert.equal(literalEcho.allowed, false);
  assert.equal(literalEcho.reason, "semantic_echo");

  if (bus.agentGraceTimer) clearTimeout(bus.agentGraceTimer);
});

console.log(`\n=== Result: ${passed} passed, ${failed} failed ===\n`);
if (failed > 0) process.exit(1);
