#!/usr/bin/env node
// Automated verification suite for Retro AI Console v38.8:
//   1. Faster Tier 0 speed floor (50ms decision / 16ms perceptual lag)
//   2. VBlank-safe repeated-direction special timing (kabal_saw `← ← ← RUN`, reptile_fast `→ → HP+LP`)
//   3. Hardware-verified Stryker & Kano special codes (0x11c, 0x211, 0x212, 0x60c, 0x111, 0x603)
//   4. Player Mirror melee range-gate (never fire baraka_shred / kano_choke from far_neutral!)
//   5. True 2-phase RAM Hit-Confirm in PartnerBrain.runSequence (hit -> confirmSteps, block -> onBlockSteps, whiff -> abort)
//   6. PartnerBrain in-round 3s habit counter (`p1Habits3s`)
//   7. DossierStore resets stale half-finished `currentSet` on fresh server start without losing `matchScore`/`seriesScore`

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

import { classifyMktAction } from "../public/js/ram_profiles.js";
import { parseMoveSteps } from "../public/js/movelists.js";
import {
  PolicyRuntime,
  HUMAN_MIN_DECISION_MS,
  HUMAN_DEFAULT_DELAY_MIN_MS,
  HUMAN_DEFAULT_PERCEPTUAL_LAG_MS
} from "../public/js/brain/policy_runtime.js";
import { PlayerMirrorController } from "../public/js/brain/player_mirror.js";
import { PartnerBrain } from "../public/js/partner_brain.js";

const require = createRequire(import.meta.url);
const { DossierStore } = require("../server/dossier_store.js");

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

console.log("\n=== Retro AI Console v38.8 Test Suite ===\n");

await test("PolicyRuntime: v38.8 speed floor (50ms min / 50ms default / 16ms perceptual lag) & confirmSteps passthrough", () => {
  assert.equal(HUMAN_MIN_DECISION_MS, 50);
  assert.equal(HUMAN_DEFAULT_DELAY_MIN_MS, 50);
  assert.equal(HUMAN_DEFAULT_PERCEPTUAL_LAG_MS, 16);

  const rt = new PolicyRuntime();
  const load = rt.load({
    name: "HC Test",
    fighter: "sub_zero",
    code: `function decide() {
      return {
        steps: [{ hold: ["HP"], ms: 50 }],
        confirmSteps: [{ hold: ["HK"], ms: 56 }],
        onBlockSteps: [{ hold: ["FWD", "LP"], ms: 90 }],
        confirmWindowMs: 80,
        nextDelayMs: 50,
        tag: "hc_test"
      };
    }`
  });
  assert.equal(load.ok, true);
  const dec = rt.evaluate(
    { ramActive: true, inMatch: true, p1Hp: 100, p2Hp: 100, dx: 55, distance: "close", p2ActionInfo: classifyMktAction(0x0303) },
    null,
    { p2Id: "sub_zero", specials: [], p1Habits3s: { jumps: 2 } },
    1000
  );
  assert.equal(dec.nextDelayMs, 50);
  assert.equal(dec.confirmSteps.length, 1);
  assert.equal(dec.onBlockSteps.length, 1);
  assert.equal(dec.confirmWindowMs, 80);
});

await test("movelists: repeated-direction specials keep >=42ms tap & >=38ms neutral gap", () => {
  const saw = parseMoveSteps("← ← ← RUN");
  assert.ok(saw && saw.length === 4);
  assert.ok(saw[0].ms >= 42 && saw[0].gap >= 38, "kabal_saw first BACK tap must be >=42/38ms");
  assert.ok(saw[1].ms >= 42 && saw[1].gap >= 38, "kabal_saw second BACK tap must be >=42/38ms");
  assert.ok(saw[3].ms >= 92, "kabal_saw RUN press must be >=92ms");

  const fastBall = parseMoveSteps("→ → HP + LP");
  assert.ok(fastBall && fastBall.length === 3);
  assert.ok(fastBall[0].ms >= 42 && fastBall[0].gap >= 38, "reptile_fast repeat FWD must be >=42/38ms");
  assert.ok(fastBall[2].ms >= 92, "reptile_fast HP+LP chord must be >=92ms");
});

await test("ram_profiles: classifies Stryker (0x11c/0x211/0x212) and Kano (0x60c/0x111/0x603) specials", () => {
  for (const [code, key] of [
    [0x011c, "stryker_gun"],
    [0x0211, "stryker_baton"],
    [0x0212, "stryker_grenade_lo"],
    [0x060c, "kano_choke"],
    [0x0111, "kano_choke"]
  ]) {
    const info = classifyMktAction(code);
    assert.equal(info.isSpecial, true, `0x${code.toString(16)} must be special`);
    assert.equal(info.specialMeta?.key, key);
  }
  assert.equal(classifyMktAction(0x0603).isSpecial, true);
});

await test("PlayerMirrorController: range-gates melee specials (no far_neutral baraka_shred / kano_choke!)", () => {
  const ctrl = new PlayerMirrorController();
  ctrl.setProfiles({
    mode: "imitate",
    p2Fighter: "baraka",
    profile: {
      fighter: "baraka",
      rounds: 3,
      archetype: "special_zoner",
      style: { blockRate: 0.05, aggressionRate: 0.7 },
      signatureSpecials: [{ key: "baraka_shred" }],
      situations: {
        far_neutral: [{ action: "special:baraka_shred", weight: 1.0 }],
        close_neutral: [{ action: "special:baraka_shred", weight: 1.0 }]
      }
    }
  });
  const farOk = ctrl._canUseAction(
    "special:baraka_shred",
    { dx: 210, distance: "far" },
    { specials: ["baraka_shred"] },
    {},
    5000,
    2
  );
  assert.equal(farOk, false, "baraka_shred MUST be blocked at dx=210!");
  const closeOk = ctrl._canUseAction(
    "special:baraka_shred",
    { dx: 58, distance: "close" },
    { specials: ["baraka_shred"] },
    {},
    5000,
    2
  );
  assert.equal(closeOk, true, "baraka_shred MUST be allowed at dx=58!");
});

await test("PartnerBrain: true 2-phase RAM Hit-Confirm branches on hit / block / whiff", async () => {
  const pressed = [];
  const makeBrain = () =>
    new PartnerBrain({
      onPressP2: (rp) => pressed.push(rp),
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

  // Case 1: Hit confirmed -> executes confirmSteps (HK)
  pressed.length = 0;
  const bHit = makeBrain();
  bHit.lastVision = { p1Hp: 100, p1ActionInfo: classifyMktAction(0x0303), p2FacesLeft: true, dx: 52 };
  const pHit = bHit.runSequence([{ hold: ["HP"], ms: 30 }], {
    confirmSteps: [{ hold: ["HK"], ms: 30 }],
    onBlockSteps: [{ hold: ["LK"], ms: 30 }],
    confirmWindowMs: 35
  });
  setTimeout(() => { bHit.lastVision = { p1Hp: 90, p1ActionInfo: classifyMktAction(0x0310), p2FacesLeft: true, dx: 52 }; }, 15);
  await pHit;
  assert.ok(pressed.includes("b") || pressed.includes("z") || pressed.includes("r1") || pressed.length >= 2, "confirmSteps must execute on hit");

  // Case 2: Whiff -> aborts BEFORE confirmSteps or onBlockSteps!
  pressed.length = 0;
  const bWhiff = makeBrain();
  bWhiff.lastVision = { p1Hp: 100, p1ActionInfo: classifyMktAction(0x0303), p2FacesLeft: true, dx: 120 };
  await bWhiff.runSequence([{ hold: ["HP"], ms: 30 }], {
    confirmSteps: [{ hold: ["HK"], ms: 30 }],
    onBlockSteps: [{ hold: ["LK"], ms: 30 }],
    confirmWindowMs: 35
  });
  assert.equal(pressed.length, 1, "whiff must abort after starter step without firing follow-ups");

  // Case 3: Blocked -> executes onBlockSteps (LK/throw)
  pressed.length = 0;
  const bBlk = makeBrain();
  bBlk.lastVision = { p1Hp: 100, p1ActionInfo: classifyMktAction(0x0013), p2FacesLeft: true, dx: 52 };
  await bBlk.runSequence([{ hold: ["HP"], ms: 30 }], {
    confirmSteps: [{ hold: ["HK"], ms: 30 }],
    onBlockSteps: [{ hold: ["LK"], ms: 30 }],
    confirmWindowMs: 35
  });
  assert.equal(pressed.length, 2, "blocked starter must switch cleanly to onBlockSteps");
});

await test("PartnerBrain: in-round 3s habit counter tracks jumps & specials honestly", () => {
  const b = new PartnerBrain({
    onPressP2: () => {}, onReleaseP2: () => {}, onQuip: () => {}, onTacticChange: () => {},
    onCortexMode: () => {}, onMoodChange: () => {}, onGambitUpdate: () => {}, onArenaEvent: () => {},
    onFightersChange: () => {}, onPolicyChange: () => {}, onMirrorChange: () => {},
    onAgreementsChange: () => {}, onSessionModeChange: () => {}, onTowerAutoPause: () => {},
    onPickAutoPause: () => {}, onEnsureUnpaused: () => {}, getP1KeyLabels: () => null, getRamSnapshot: () => null
  });
  b.enabled = false;
  b.tick({ inMatch: true, ramActive: true, p1Hp: 100, p2Hp: 100, p1Airborne: true, p1Action: 0x011c, p1ActionInfo: classifyMktAction(0x011c) }, null, true);
  b.tick({ inMatch: true, ramActive: true, p1Hp: 100, p2Hp: 100, p1Airborne: false, p1Action: 0x0303, p1ActionInfo: classifyMktAction(0x0303) }, null, true);
  b.tick({ inMatch: true, ramActive: true, p1Hp: 100, p2Hp: 100, p1Airborne: true, p1Action: 0x0303, p1ActionInfo: classifyMktAction(0x0303) }, null, true);
  const h = b.getInRoundHabits3s();
  assert.equal(h.jumps, 2);
  assert.equal(h.specials, 1);
});

await test("DossierStore: resets stale half-finished currentSet on fresh startup without losing score", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "retro-v388-ds-"));
  try {
    fs.writeFileSync(
      path.join(tmpDir, "session_dossier.json"),
      JSON.stringify({
        matchScore: { p1: 56, p2: 35 },
        matchesPlayed: 91,
        currentSet: { p1: 1, p2: 1 },
        seriesScore: { p1: 220, p2: 180, draws: 6 }
      }),
      "utf8"
    );
    const ds = new DossierStore({
      liveDir: tmpDir,
      historyDir: path.join(tmpDir, "hist"),
      localPersonaDir: path.join(tmpDir, "persona")
    });
    assert.deepEqual(ds.dossier.currentSet, { p1: 0, p2: 0 });
    assert.deepEqual(ds.dossier.matchScore, { p1: 56, p2: 35 });
    assert.deepEqual(ds.dossier.seriesScore, { p1: 220, p2: 180, draws: 6 });
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

console.log(`\n=== Result: ${passed} passed, ${failed} failed ===\n`);
process.exit(failed > 0 ? 1 : 0);
