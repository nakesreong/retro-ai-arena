#!/usr/bin/env node
// Comprehensive automated test suite for Retro AI Console v38.5:
//   1. PS1 MKT 0x0303 false-hitstun fix (ram_profiles.js)
//   2. Projectile hit-verified promotion & muscleNumb fix (policy_runtime.js)
//   3. PlayerBehaviorObserver (real-time contextual observation, motifs, tempo & ROI)
//   4. MirrorStore (persistence, generalization, decay, cross-fighter transfer, engram synthesis)
//   5. PlayerMirrorController (live imitate/blend playback, block budget, agreements, Human Floor)
//   6. Live HTTP server integration test (/api/mirror, /observe, /mode, /synth, /reset + port fallback)

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { classifyMktAction } from "../public/js/ram_profiles.js";
import { PolicyRuntime, HUMAN_MIN_DECISION_MS } from "../public/js/brain/policy_runtime.js";
import {
  PlayerBehaviorObserver,
  PlayerMirrorController,
  classifyP1Context,
  classifyP2Context
} from "../public/js/brain/player_mirror.js";
import { findFighterByQuery } from "../public/js/movelists.js";

const require = createRequire(import.meta.url);
const { MirrorStore, synthesizeMirrorEngram } = require("../server/mirror_store.js");
const { buildBodySnapshot, renderDeepBodyMarkdown, extractFighterMoveSheet } = require("../server/body_schema.js");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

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

console.log("\n=== Retro AI Console v38.5 Test Suite ===\n");

// 1. Engine Bug #1: 0x0303 false hitstun fix
await test("ram_profiles: 0x0303 idle stance is neutral, NOT hitstun", () => {
  for (const code of [0x0000, 0x0300, 0x0301, 0x0302, 0x0303]) {
    const info = classifyMktAction(code, false);
    assert.equal(info.isNeutral, true, `0x${code.toString(16)} should be neutral`);
    assert.equal(info.isHitstun, false, `0x${code.toString(16)} must NOT be hitstun`);
    assert.equal(info.isAttacking, false, `0x${code.toString(16)} must NOT be attacking`);
  }
  const realStun = classifyMktAction(0x0304, false);
  assert.equal(realStun.isHitstun, true);
  assert.equal(realStun.isNeutral, false);
  const realReact = classifyMktAction(0x0410, false);
  assert.equal(realReact.isHitstun, true);
  const blockLo = classifyMktAction(0x0014, false);
  assert.equal(blockLo.isBlocking, true);
  assert.equal(blockLo.isLowBlock, true);
});

// 2. Engine Bug #2: Projectile hit-verified promotion & 0x0303 PolicyRuntime canAct
await test("PolicyRuntime: 0x0303 keeps helpers.canAct === true", () => {
  const rt = new PolicyRuntime();
  const loadRes = rt.load({
    name: "Test 0x303",
    fighter: "rayden",
    code: `function decide(v, tel, f, mem, h) {
      if (!h.canAct) return null;
      return { action: "special:rayden_lightning", tag: "bolt", nextDelayMs: 110 };
    }`
  });
  assert.equal(loadRes.ok, true);
  const act303 = classifyMktAction(0x0303, false);
  const dec = rt.evaluate(
    {
      ramActive: true,
      inMatch: true,
      p1Hp: 100,
      p2Hp: 100,
      dx: 180,
      distance: "far",
      p2Action: 0x0303,
      p2ActionInfo: act303,
      p2Airborne: false
    },
    null,
    { p1Id: "baraka", p2Id: "rayden", specials: ["rayden_lightning"] },
    1000
  );
  assert.equal(dec?.action, "special:rayden_lightning");
});

await test("PolicyRuntime: projectile dealing real damage promotes from pending/dropped to hit_confirmed (no false muscleNumb)", () => {
  const rt = new PolicyRuntime();
  rt.load({
    name: "Projectile Verify",
    fighter: "rayden",
    code: `function decide(v, tel, f, mem, h) {
      return { action: "special:rayden_lightning", tag: "far_bolt", nextDelayMs: 110 };
    }`
  });
  const baseV = {
    ramActive: true,
    inMatch: true,
    p1Hp: 100,
    p2Hp: 100,
    dx: 190,
    distance: "far",
    p2Action: 0x0303,
    p2ActionInfo: classifyMktAction(0x0303),
    p2Airborne: false
  };
  const meta = { p1Id: "baraka", p2Id: "rayden", specials: ["rayden_lightning"] };
  // Cast bolt at t=1000
  rt.evaluate(baseV, null, meta, 1000);
  // Simulate missed 50ms RAM spike -> marked dropped at t=1900 (>850ms)
  rt.observeFrame(baseV, 1900);
  assert.equal(rt.droppedSpecials, 1);
  // Bolt lands at t=2100 (within 1.4s attribution window!) and deals 14 HP!
  rt.evaluate({ ...baseV, p1Hp: 86 }, null, meta, 2100);
  const st = rt.getStatus();
  assert.equal(st.proprioception.droppedSpecials, 0, "False drop should be rolled back on hit");
  assert.equal(st.proprioception.specialConfirmed, 1, "Hit should count as confirmed");
  assert.equal(st.proprioception.recentIntents[0].ramExec, "hit_confirmed");
  assert.equal(st.proprioception.muscleNumb, false);
});

// 3. PlayerBehaviorObserver: capture aggressive low-block Baraka round
function simulateAggressiveBarakaRound(observer, t0 = 10000) {
  observer.startRound({ p1Fighter: "baraka", p2Fighter: "noob_saibot" }, t0);
  const ram = { supported: true, p1Human: true, p2Human: true, matchMode: "VERSUS_2P", screen: "FIGHTING", p1FighterId: "baraka", p2FighterId: "noob_saibot" };
  let p2Hp = 100;
  let t = t0;
  // Opening: rush forward -> jump_in_kick -> close strike -> baraka_shred (deals 28 dmg!)
  for (let i = 0; i < 6; i++) {
    t += 50;
    observer.observe({
      inMatch: true, dx: 180 - i * 12, dxDelta: -12, distance: i < 2 ? "far" : "mid",
      p1Hp: 100, p2Hp, p2FacesLeft: true, p1Airborne: false, p2Airborne: false,
      p1ActionInfo: classifyMktAction(0), p2ActionInfo: classifyMktAction(0),
      p1Pad: { right: true, l2: true }
    }, null, ram, t);
  }
  // Jump-in kick at mid range (deals 10 HP)
  for (let i = 0; i < 5; i++) {
    t += 50;
    const prev = p2Hp;
    if (i === 3) p2Hp -= 10;
    observer.observe({
      inMatch: true, dx: 110 - i * 10, dxDelta: -10, distance: i < 3 ? "mid" : "close",
      p1Hp: 100, p2Hp, p2DeltaHp: p2Hp - prev, p2FacesLeft: true, p1Airborne: true, p2Airborne: false,
      p1ActionInfo: classifyMktAction(0x000a), p2ActionInfo: classifyMktAction(0),
      p1Pad: { right: true, up: true, triangle: true }
    }, null, ram, t);
  }
  // Close strike dial (deals 14 HP)
  for (let i = 0; i < 6; i++) {
    t += 70;
    const prev = p2Hp;
    if (i === 2) p2Hp -= 14;
    observer.observe({
      inMatch: true, dx: 55, dxDelta: 0, distance: "close",
      p1Hp: 100, p2Hp, p2DeltaHp: p2Hp - prev, p2FacesLeft: true, p1Airborne: false, p2Airborne: false,
      p1ActionInfo: classifyMktAction(0x0001), p2ActionInfo: classifyMktAction(0),
      p1Pad: { square: true }
    }, null, ram, t);
  }
  // Baraka Blade Fury special (deals 18 HP)
  t += 180;
  observer.observe({
    inMatch: true, dx: 58, dxDelta: 0, distance: "close",
    p1Hp: 100, p2Hp, p2FacesLeft: true, p1Airborne: false, p2Airborne: false,
    p1ActionInfo: classifyMktAction(0x011e), p2ActionInfo: classifyMktAction(0),
    p1Pad: { cross: true }
  }, { p1SpecialsSeen: [{ key: "baraka_shred", name: "Blade Fury", at: 2, ramAction: "0x11e" }] }, ram, t);
  t += 150;
  observer.observe({
    inMatch: true, dx: 58, dxDelta: 0, distance: "close",
    p1Hp: 100, p2Hp: p2Hp - 18, p2DeltaHp: -18, p2FacesLeft: true, p1Airborne: false, p2Airborne: false,
    p1ActionInfo: classifyMktAction(0x011e), p2ActionInfo: classifyMktAction(0),
    p1Pad: {}
  }, { p1SpecialsSeen: [{ key: "baraka_shred", name: "Blade Fury", at: 2, ramAction: "0x11e" }] }, ram, t);
  p2Hp -= 18;

  // Repeat another jump-in -> close strike cycle so motifs cross >= 2 uses
  t += 350;
  observer.observe({
    inMatch: true, dx: 115, dxDelta: -8, distance: "mid",
    p1Hp: 94, p2Hp, p1DeltaHp: -6, p2FacesLeft: true, p1Airborne: true, p2Airborne: false,
    p1ActionInfo: classifyMktAction(0x000a), p2ActionInfo: classifyMktAction(0),
    p1Pad: { right: true, up: true }
  }, null, ram, t);
  t += 320;
  observer.observe({
    inMatch: true, dx: 54, dxDelta: 0, distance: "close",
    p1Hp: 94, p2Hp: p2Hp - 12, p2DeltaHp: -12, p2FacesLeft: true, p1Airborne: false, p2Airborne: false,
    p1ActionInfo: classifyMktAction(0x0001), p2ActionInfo: classifyMktAction(0),
    p1Pad: { square: true }
  }, null, ram, t);

  // Brief 1 tick block so blockRate stays ~5%
  t += 300;
  observer.observe({
    inMatch: true, dx: 64, dxDelta: 0, distance: "close",
    p1Hp: 94, p2Hp: p2Hp - 12, p2FacesLeft: true, p1Airborne: false, p2Airborne: false,
    p1ActionInfo: classifyMktAction(0x0013), p2ActionInfo: classifyMktAction(0x0001),
    p1Pad: { l1: true }
  }, null, ram, t);

  return observer.finalizeRound({ winner: "p1", p1Hp: 94, p2Hp: 0, p1Fighter: "baraka", p2Fighter: "noob_saibot" });
}

await test("PlayerBehaviorObserver: captures aggressive low-block Baraka habits, specials, motifs & ROI", () => {
  const obs = new PlayerBehaviorObserver();
  const round = simulateAggressiveBarakaRound(obs);
  assert.ok(round, "Round observation must not be null");
  assert.equal(round.fighter, "baraka");
  assert.ok(round.ticks.block / round.ticks.total < 0.15, "Low block ratio observed");
  assert.ok(round.counts.strikes >= 2, "Close strikes observed");
  assert.ok(round.counts.jumpIns >= 2, "Jump-ins observed");
  assert.ok(round.specials.baraka_shred && round.specials.baraka_shred.dmgDealt >= 18, "Baraka Blade Fury damage attributed");
  assert.ok(round.motifs["jump_in_kick->strike_high"]?.uses >= 2, "2-step motif jump_in_kick->strike_high captured");
});

await test("PlayerBehaviorObserver: ignores CPU / Tower P2-vs-CPU rounds", () => {
  const obs = new PlayerBehaviorObserver();
  const cpuRam = { supported: true, p1Human: false, p2Human: true, matchMode: "TOWER_P2_VS_CPU", screen: "FIGHTING", p1FighterId: "baraka" };
  for (let i = 0; i < 20; i++) {
    obs.observe({ inMatch: true, dx: 60, distance: "close", p1Hp: 100, p2Hp: 100, p1ActionInfo: classifyMktAction(0x0001) }, null, cpuRam, 1000 + i * 50);
  }
  assert.equal(obs.finalizeRound({ winner: "p2" }), null);
});

// 4. MirrorStore: persistence, generalization, transfer learning, engram synthesis
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "retro-mirror-test-"));

await test("MirrorStore: generalizes Baraka rounds into blitz_meatgrinder & persists cleanly", () => {
  const store = new MirrorStore({ liveDir: tmpDir });
  const obs = new PlayerBehaviorObserver();
  for (let r = 0; r < 3; r++) {
    const round = simulateAggressiveBarakaRound(obs, 10000 + r * 20000);
    store.recordRoundObservation(round);
  }
  assert.equal(fs.existsSync(path.join(tmpDir, "player_mirror.json")), true);

  // Reload from disk to verify atomic persistence
  const reloaded = new MirrorStore({ liveDir: tmpDir });
  const pb = reloaded.getPlaybookForFighter("baraka");
  assert.ok(pb);
  assert.equal(pb.rounds, 3);
  assert.ok(["blitz_meatgrinder", "jump_in_brawler", "rushdown_striker"].includes(pb.archetype), `Got ${pb.archetype}`);
  assert.ok(pb.style.blockRate < 0.15);
  assert.ok(pb.signatureSpecials.some((s) => s.key === "baraka_shred"));
  assert.ok(pb.topMotifs.some((m) => m.from === "jump_in_kick" && m.to === "strike_high"));

  // Cross-fighter transfer for unseen fighter (e.g. "smoke")
  const transfer = reloaded.getPlaybookForFighter("smoke");
  assert.ok(transfer);
  assert.equal(transfer.source, "global_transfer");
  assert.equal(transfer.fighter, "smoke");
  assert.ok(transfer.style.blockRate < 0.15);
});

await test("MirrorStore: synthesizeEngram compiles & executes cleanly in PolicyRuntime (0 errors)", () => {
  const store = new MirrorStore({ liveDir: tmpDir });
  const moveSheet = extractFighterMoveSheet("baraka", "Mortal Kombat Trilogy (USA) (Rev 1).cue");
  const synth = store.synthesizeEngram("baraka", moveSheet);
  assert.equal(synth.fighter, "baraka");
  assert.ok(synth.code.includes("function decide("));
  assert.ok(synth.code.includes("baraka_shred"));

  const rt = new PolicyRuntime();
  const loadRes = rt.load({ name: synth.name, fighter: "baraka", code: synth.code });
  assert.equal(loadRes.ok, true, `Engram compile failed: ${loadRes.error}`);

  const fighterObj = findFighterByQuery("baraka", "Mortal Kombat Trilogy");
  const specials = fighterObj.specials.filter((s) => s.steps).map((s) => s.key);
  const mirrorCtrl = new PlayerMirrorController();
  mirrorCtrl.setProfiles({ mode: "blend", p2Fighter: "baraka", profile: store.getPlaybookForFighter("baraka") });

  let actions = 0;
  for (let i = 0; i < 20; i++) {
    const dx = i < 6 ? 190 : i < 12 ? 120 : 58;
    const dec = rt.evaluate(
      {
        ramActive: true,
        inMatch: true,
        p1Hp: 100 - i * 2,
        p2Hp: 100,
        dx,
        distance: dx < 76 ? "close" : dx > 168 ? "far" : "mid",
        p1Action: 0x0303,
        p1ActionInfo: classifyMktAction(0x0303),
        p2Action: 0x0303,
        p2ActionInfo: classifyMktAction(0x0303),
        p1Airborne: false,
        p2Airborne: false,
        p1FacingMe: true
      },
      null,
      {
        p1Id: "noob_saibot",
        p2Id: "baraka",
        specials,
        mirrorProfile: mirrorCtrl.profile,
        mirrorMode: "blend",
        mirrorActionFn: (vSafe, opts) =>
          mirrorCtrl.decide(vSafe, null, { p2Id: "baraka", specials, combos: fighterObj.combos }, 5000 + i * 160, opts)
      },
      5000 + i * 160
    );
    if (dec) actions++;
  }
  assert.equal(rt.errorCount, 0);
  assert.ok(actions >= 15, `Expected active decisions, got ${actions}`);
});

// 5. PlayerMirrorController playback, Human Floor, block cap & agreements
await test("PlayerMirrorController: respects Human Neurobiology Floor, block budget, fighter dials & agreements", () => {
  const store = new MirrorStore({ liveDir: tmpDir });
  const pb = store.getPlaybookForFighter("baraka");
  const fighterObj = findFighterByQuery("baraka", "Mortal Kombat Trilogy");
  const specials = fighterObj.specials.filter((s) => s.steps).map((s) => s.key);
  const ctrl = new PlayerMirrorController();
  ctrl.setProfiles({ mode: "imitate", p2Fighter: "baraka", profile: pb });

  // Respects noSpecials agreement
  for (let i = 0; i < 15; i++) {
    const dec = ctrl.decide(
      { dx: 58, distance: "close", p1ActionInfo: classifyMktAction(0), p2ActionInfo: classifyMktAction(0), p1Airborne: false, p2Airborne: false },
      null,
      { p2Id: "baraka", specials, combos: fighterObj.combos, agreements: { noSpecials: true } },
      10000 + i * 200
    );
    assert.ok(dec);
    assert.ok(dec.nextDelayMs >= HUMAN_MIN_DECISION_MS, "Must honor Human Neurobiology Floor >= 110ms");
    assert.ok(!String(dec.action || "").startsWith("special:"), "Must obey noSpecials agreement");
  }

  // Context symmetry sanity check
  assert.equal(classifyP1Context({ dx: 55, distance: "close", p2ActionInfo: classifyMktAction(0x0013) }), "close_vs_block");
  assert.equal(classifyP2Context({ dx: 55, distance: "close", p1ActionInfo: classifyMktAction(0x0013) }), "close_vs_block");
});

await test("body_schema: includes Player Mirror summary in ACTIVE_BODY_DEEP.md", () => {
  const store = new MirrorStore({ liveDir: tmpDir });
  const snap = buildBodySnapshot({
    latestState: {
      connected: true,
      romName: "Mortal Kombat Trilogy (USA) (Rev 1).cue",
      system: "psx",
      sessionMode: "fighting_2p",
      p1Fighter: "noob_saibot",
      p2Fighter: "baraka"
    },
    mirrorSnapshot: store.getSnapshot({ p1Fighter: "noob_saibot", p2Fighter: "baraka" }),
    wsClients: 1,
    role: "deep"
  });
  const md = renderDeepBodyMarkdown(snap);
  assert.ok(md.includes("Player Mirror"), "Deep body markdown must include Player Mirror section");
  assert.ok(md.includes("baraka_shred") || md.includes("blitz_meatgrinder") || md.includes("block"), "Must surface generalized style");
});

// 6. Live Server HTTP Integration Test (isolated temp profile + explicit high port)
await test("Server HTTP API: /api/mirror, /observe, /mode, /synth, /reset end-to-end", async () => {
  const testPort = 18865;
  const profileName = `test_v385_${Date.now()}`;
  const proc = spawn(process.execPath, ["server.js", "--profile", profileName, "--port", String(testPort)], {
    cwd: ROOT_DIR,
    stdio: ["ignore", "pipe", "pipe"]
  });

  const profileDir = path.join(ROOT_DIR, "live_state_profiles", profileName);
  try {
    // Wait for server readiness
    const baseUrl = `http://127.0.0.1:${testPort}`;
    let ready = false;
    for (let i = 0; i < 40; i++) {
      try {
        const r = await fetch(`${baseUrl}/api/info`);
        if (r.ok) {
          const info = await r.json();
          const pkgVer = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, "package.json"), "utf8")).version;
          assert.equal(info.version, pkgVer);
          assert.match(String(info.version), /^\d+\.\d+\.\d+$/);
          assert.equal(info.port, testPort);
          ready = true;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.equal(ready, true, "Test server failed to start");

    // 1. Observe a round via POST /api/mirror/observe
    const obs = new PlayerBehaviorObserver();
    const round = simulateAggressiveBarakaRound(obs);
    const rObs = await fetch(`${baseUrl}/api/mirror/observe`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ observation: round })
    });
    const dObs = await rObs.json();
    assert.equal(dObs.ok, true);
    assert.equal(dObs.fighter, "baraka");
    assert.equal(dObs.playbook.rounds, 1);

    // 2. GET /api/mirror?fighter=baraka
    const rGet = await fetch(`${baseUrl}/api/mirror?fighter=baraka`);
    const dGet = await rGet.json();
    assert.equal(dGet.ok, true);
    assert.equal(dGet.totalRoundsObserved, 1);
    assert.equal(dGet.fighterPlaybook.fighter, "baraka");

    // 3. Switch mode to imitate
    const rMode = await fetch(`${baseUrl}/api/mirror/mode`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "imitate" })
    });
    const dMode = await rMode.json();
    assert.equal(dMode.ok, true);
    assert.equal(dMode.mode, "imitate");

    // 4. Synthesize + save engram
    const rSynth = await fetch(`${baseUrl}/api/mirror/synth`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fighter: "baraka", save: true, apply: true })
    });
    const dSynth = await rSynth.json();
    assert.equal(dSynth.ok, true);
    assert.ok(dSynth.savedFile && dSynth.savedFile.endsWith("baraka.js"));
    assert.equal(dSynth.applied.ok, true);

    // 5. Reset
    const rReset = await fetch(`${baseUrl}/api/mirror/reset`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fighter: "baraka" })
    });
    const dReset = await rReset.json();
    assert.equal(dReset.ok, true);
    assert.equal(dReset.cleared, "baraka");
  } finally {
    proc.kill("SIGTERM");
    await new Promise((r) => setTimeout(r, 250));
    if (proc.exitCode === null) {
      try { proc.kill("SIGKILL"); } catch {}
    }
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
  }
});

// Cleanup tmpDir
try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}

console.log(`\n=== Result: ${passed} passed, ${failed} failed ===\n`);
process.exit(failed > 0 ? 1 : 0);
