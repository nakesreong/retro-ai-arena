#!/usr/bin/env node
// Automated verification suite for Retro AI Console v38.6:
//   1. Hardware-verified PS1 TRILOGY.EXE action classification (0x101..0x10e normals, 0x10a uppercut,
//      0x10d sweep, 0x116 throw, 0x200..0x201 combo/basic, 0x604 universal projectile, real specials)
//   2. Raised Tier 0 reflex speed floor (55ms decision / 35ms perceptual lag) & 0-damage freeze promotion
//   3. Player Mirror refinements (zero self-loops, generic fallback filtering, 2200ms starter window,
//      PLAYER_MIRROR_DOSSIER.md generation, mirror:imitate activeDriver in body_schema)
//   4. DossierStore case-insensitive specialCounts normalization (PowerShell ConvertFrom-Json safe)
//   5. Live HTTP server + single-process `arena_cli.mjs act --and-poll` + `--pause-on-round` integration

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { classifyMktAction } from "../public/js/ram_profiles.js";
import {
  PolicyRuntime,
  HUMAN_MIN_DECISION_MS,
  HUMAN_DEFAULT_DELAY_MIN_MS,
  HUMAN_DEFAULT_PERCEPTUAL_LAG_MS
} from "../public/js/brain/policy_runtime.js";
import { PlayerBehaviorObserver, PlayerMirrorController } from "../public/js/brain/player_mirror.js";

const require = createRequire(import.meta.url);
const { MirrorStore } = require("../server/mirror_store.js");
const { DossierStore } = require("../server/dossier_store.js");
const { buildBodySnapshot } = require("../server/body_schema.js");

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

console.log("\n=== Retro AI Console v38.6 Test Suite ===\n");

// 1. Hardware-verified PS1 MKT action classification
await test("ram_profiles: 0x0101..0x010e, 0x0116, 0x0200..0x0201 are normal attacks, NOT projectiles/specials", () => {
  for (const code of [0x0101, 0x0102, 0x0103, 0x0104, 0x0105, 0x0106, 0x0107, 0x0108, 0x0109, 0x010a, 0x010b, 0x010c, 0x010d, 0x010e, 0x0116, 0x0200, 0x0201]) {
    const info = classifyMktAction(code, false);
    assert.equal(info.isNormalAttack, true, `0x${code.toString(16)} must be normal attack`);
    assert.equal(info.isProjectile, false, `0x${code.toString(16)} must NOT be projectile`);
    assert.equal(info.isSpecial, false, `0x${code.toString(16)} must NOT be special`);
    assert.equal(info.isAttacking, true, `0x${code.toString(16)} must be attacking`);
  }

  // Exact uppercut (0x10a) & sweep (0x10d) & crouch attacks (0x106..0x108)
  assert.equal(classifyMktAction(0x010a).isUppercut, true);
  assert.equal(classifyMktAction(0x010d).isSweep, true);
  assert.equal(classifyMktAction(0x010d).isLowAttack, true);
  assert.equal(classifyMktAction(0x0106).isLowAttack, true);
  assert.equal(classifyMktAction(0x0108).isCrouching, true);
  assert.equal(classifyMktAction(0x0116).isThrow, true);
  assert.equal(classifyMktAction(0x0201).isCombo, true);

  // Real specials & universal projectile (0x604)
  const proj = classifyMktAction(0x0604);
  assert.equal(proj.isProjectile, true);
  assert.equal(proj.isSpecial, true);
  assert.equal(proj.isNormalAttack, false);

  for (const spCode of [0x011e, 0x0120, 0x0208, 0x0213, 0x0219, 0x021e, 0x0638]) {
    const info = classifyMktAction(spCode);
    assert.equal(info.isSpecial, true, `0x${spCode.toString(16)} must be special`);
    assert.equal(info.isNormalAttack, false, `0x${spCode.toString(16)} must NOT be normal`);
  }
});

// 2. Raised Tier 0 speed floor + 0-damage freeze stun promotion
await test("PolicyRuntime: raised Tier 0 speed floor (<=55ms decision / <=35ms perceptual lag) & 0ms opt-in", () => {
  assert.ok(HUMAN_MIN_DECISION_MS <= 55);
  assert.ok(HUMAN_DEFAULT_DELAY_MIN_MS <= 60);
  assert.ok(HUMAN_DEFAULT_PERCEPTUAL_LAG_MS <= 35);

  const rt = new PolicyRuntime();
  const res = rt.load({
    name: "Fast Test",
    fighter: "sub_zero",
    perceptualLagMs: 0,
    code: `function decide(v) { return { action: "poke_lp", nextDelayMs: 55, tag: "fast_jab" }; }`
  });
  assert.equal(res.ok, true);
  assert.equal(rt.perceptualLagMs, 0);
  const dec = rt.evaluate(
    { ramActive: true, inMatch: true, p1Hp: 100, p2Hp: 100, dx: 60, distance: "close", p2ActionInfo: classifyMktAction(0x0303) },
    null,
    { p2Id: "sub_zero", specials: ["subzero_freeze"] },
    1000
  );
  assert.equal(dec?.nextDelayMs, 55);
});

await test("PolicyRuntime: 0-damage freeze/net special promotes pending/dropped to stun_confirmed on p1 hitstun", () => {
  const rt = new PolicyRuntime();
  rt.load({
    name: "Freeze Test",
    fighter: "sub_zero",
    code: `function decide() { return { action: "special:subzero_freeze", tag: "freeze", nextDelayMs: 60 }; }`
  });
  const baseV = {
    ramActive: true,
    inMatch: true,
    p1Hp: 100,
    p2Hp: 100,
    dx: 160,
    distance: "mid",
    p1ActionInfo: classifyMktAction(0x0303),
    p2ActionInfo: classifyMktAction(0x0303),
    p2Airborne: false
  };
  const meta = { p1Id: "baraka", p2Id: "sub_zero", specials: ["subzero_freeze"] };
  rt.evaluate(baseV, null, meta, 1000);
  // 50ms poll misses fast projectile cast -> times out as dropped at t=1900
  rt.observeFrame(baseV, 1900);
  assert.equal(rt.droppedSpecials, 1);
  // Ice ball freezes opponent at t=2100 for 0 damage (p1 enters hitstun 0x0310!)
  rt.observeFrame({ ...baseV, p1Action: 0x0310, p1ActionInfo: classifyMktAction(0x0310) }, 2100);
  const st = rt.getStatus();
  assert.equal(st.proprioception.droppedSpecials, 0);
  assert.equal(st.proprioception.specialConfirmed, 1);
  assert.equal(st.proprioception.recentIntents[0].ramExec, "stun_confirmed");
});

// 3. Player Mirror refinements (no self-loops, generic filter, 2200ms starter window, dossier MD)
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "retro-v386-test-"));

await test("PlayerMirror: filters self-loops & generic fallbacks, extends stun-starter window to 2200ms, writes DOSSIER.md", () => {
  const obs = new PlayerBehaviorObserver();
  const ram = { supported: true, p1Human: true, p2Human: true, matchMode: "VERSUS_2P", screen: "FIGHTING", p1FighterId: "human_smoke", p2FighterId: "rain" };
  obs.startRound({ p1Fighter: "human_smoke", p2Fighter: "rain" }, 1000);

  // Generic fallback key must be ignored
  obs.observe(
    { inMatch: true, dx: 60, distance: "close", p1Hp: 100, p2Hp: 100, p1ActionInfo: classifyMktAction(0x0102), p2ActionInfo: classifyMktAction(0) },
    { p1SpecialsSeen: [{ key: "hat_or_back_fwd_lp", name: "hat_or_back_fwd_lp", generic: true, at: 1 }] },
    ram,
    1200
  );
  // Repeat same strike -> must NOT produce strike_high->strike_high self-loop!
  for (let i = 0; i < 4; i++) {
    obs.observe(
      { inMatch: true, dx: 58, distance: "close", p1Hp: 100, p2Hp: 100, p1ActionInfo: classifyMktAction(0x0101), p2ActionInfo: classifyMktAction(0) },
      null,
      ram,
      1600 + i * 350
    );
  }
  // Sweep (0x010d) and Uppercut (0x010a) must now be counted accurately!
  obs.observe(
    { inMatch: true, dx: 64, distance: "close", p1Hp: 100, p2Hp: 100, p1ActionInfo: classifyMktAction(0x010d), p2ActionInfo: classifyMktAction(0) },
    null,
    ram,
    3100
  );
  obs.observe(
    { inMatch: true, dx: 54, distance: "close", p1Hp: 100, p2Hp: 90, p2DeltaHp: -10, p1ActionInfo: classifyMktAction(0x010a), p2ActionInfo: classifyMktAction(0) },
    null,
    ram,
    3400
  );
  // Human Smoke Spear starter -> 1800ms later follow-up damage hits (>1250ms, <=2200ms!)
  obs.observe(
    { inMatch: true, dx: 150, distance: "mid", p1Hp: 100, p2Hp: 90, p1ActionInfo: classifyMktAction(0x0604), p2ActionInfo: classifyMktAction(0) },
    { p1SpecialsSeen: [{ key: "hsmoke_spear", name: "Spear (Human Smoke)", at: 4, ramAction: "0x604" }] },
    ram,
    4000
  );
  // Damage arrives 1700ms after spear cast (t=5700)
  obs.observe(
    { inMatch: true, dx: 55, distance: "close", p1Hp: 100, p2Hp: 68, p2DeltaHp: -22, p1ActionInfo: classifyMktAction(0), p2ActionInfo: classifyMktAction(0x0310) },
    null,
    ram,
    5700
  );

  const round = obs.finalizeRound({ winner: "p1", p1Hp: 100, p2Hp: 0 });
  assert.ok(round);
  assert.equal(round.counts.sweeps, 1, "0x010d sweep must be counted");
  assert.equal(round.counts.uppercuts, 1, "0x010a uppercut must be counted");
  assert.equal(round.specials.hat_or_back_fwd_lp, undefined, "Generic fallback must not pollute specials");
  assert.ok(round.specials.hsmoke_spear?.dmgDealt >= 22, "Extended 2200ms window must credit spear damage");
  for (const m of Object.values(round.motifs)) {
    assert.notEqual(m.from, m.to, `Self-loop motif ${m.from}->${m.to} must not exist`);
  }

  const store = new MirrorStore({ liveDir: tmpDir });
  store.recordRoundObservation(round);
  store.recordRoundObservation(round);
  const dossierPath = path.join(tmpDir, "PLAYER_MIRROR_DOSSIER.md");
  assert.equal(fs.existsSync(dossierPath), true, "PLAYER_MIRROR_DOSSIER.md must be written");
  const md = fs.readFileSync(dossierPath, "utf8");
  assert.ok(md.includes("## human_smoke"), "Dossier must include fighter section");
  assert.ok(md.includes("hsmoke_spear"), "Dossier must list signature special");
});

// 4. DossierStore case-insensitive specialCounts normalization
await test("DossierStore: merges case-colliding specialCounts keys ('sweep'/'Sweep', 'uppercut'/'Uppercut')", () => {
  const dDir = path.join(tmpDir, "dossier_case");
  fs.mkdirSync(dDir, { recursive: true });
  fs.writeFileSync(
    path.join(dDir, "session_dossier.json"),
    JSON.stringify({
      seriesScore: { p1: 1, p2: 1, draws: 0 },
      opponentModel: { specialCounts: { sweep: 5, Sweep: 2, uppercut: 3, Uppercut: 4 } }
    }),
    "utf8"
  );
  const ds = new DossierStore({
    liveDir: dDir,
    historyDir: path.join(dDir, "hist"),
    localPersonaDir: path.join(dDir, "persona")
  });
  ds.recordP1Special({ name: "sweep" });
  const counts = ds.dossier.opponentModel.specialCounts;
  assert.equal(counts.Sweep, 8);
  assert.equal(counts.sweep, undefined);
  assert.equal(counts.Uppercut, 7);
  assert.equal(counts.uppercut, undefined);
});

// 5. body_schema reflects mirror:imitate accurately
await test("body_schema: reports mirror:imitate(<fighter>) as activeDriver during live imitation", () => {
  const snap = buildBodySnapshot({
    latestState: {
      connected: true,
      romName: "Mortal Kombat Trilogy (USA) (Rev 1).cue",
      system: "psx",
      sessionMode: "fighting_2p",
      p2Fighter: "baraka",
      policy: { active: true, name: "Baraka v3", stance: "rush" },
      mirror: { mode: "imitate", fighter: "baraka", rounds: 4 }
    },
    wsClients: 1,
    role: "deep"
  });
  assert.equal(snap.activeDriver, "mirror:imitate(baraka)");
});

// 6. Live Server HTTP + single-process `arena_cli.mjs act --and-poll` + `--pause-on-round`
await test("Server + CLI: live package.json version, /api/act cursors, --pause-on-round, and act --and-poll single-process chaining", async () => {
  const pkgVer = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, "package.json"), "utf8")).version;
  const testPort = 18866;
  const profileName = `test_v386_${Date.now()}`;
  const proc = spawn(process.execPath, ["server.js", "--profile", profileName, "--port", String(testPort)], {
    cwd: ROOT_DIR,
    stdio: ["ignore", "pipe", "pipe"]
  });
  const profileDir = path.join(ROOT_DIR, "live_state_profiles", profileName);
  try {
    const baseUrl = `http://127.0.0.1:${testPort}`;
    let ready = false;
    for (let i = 0; i < 40; i++) {
      try {
        const r = await fetch(`${baseUrl}/api/info`);
        if (r.ok) {
          const info = await r.json();
          assert.equal(info.version, pkgVer);
          ready = true;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.equal(ready, true, "Test server failed to start");

    // Verify single-process `act --pick noob_saibot --pause-on-round --and-poll prefrontal --once --timeout 1`
    const cliOut = execFileSync(
      process.execPath,
      [
        "scripts/arena_cli.mjs",
        "act",
        "--hands", "keep",
        "--pick", "noob_saibot",
        "--pause-on-round",
        "--source", "prefrontal",
        "--and-poll", "prefrontal",
        "--once",
        "--timeout", "1"
      ],
      {
        cwd: ROOT_DIR,
        env: { ...process.env, ARENA_URL: baseUrl },
        encoding: "utf8"
      }
    );
    const parsed = JSON.parse(cliOut);
    assert.equal(parsed.act.ok, true);
    assert.ok(parsed.act.handsApplied.includes("pick:noob_saibot:pause_on_round"));
    assert.equal(typeof parsed.act.seq, "number");
    assert.equal(typeof parsed.act.stateVersion, "number");
    assert.equal(typeof parsed.poll.seq, "number");
  } finally {
    proc.kill("SIGTERM");
    await new Promise((r) => setTimeout(r, 250));
    if (proc.exitCode === null) {
      try { proc.kill("SIGKILL"); } catch {}
    }
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
  }
});

try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}

console.log(`\n=== Result: ${passed} passed, ${failed} failed ===\n`);
process.exit(failed > 0 ? 1 : 0);
