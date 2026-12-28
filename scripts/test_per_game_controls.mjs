#!/usr/bin/env node
// Unit tests for Per-Game Control Profiles & P1 Combo Keybinds (Metal Slug X Run & Gun + Fighting isolation)

import assert from "node:assert/strict";
import {
  normalizeRomProfileKey,
  resolveControlProfileForRom,
  buildRetroarchInputConfig,
  buildP1ComboRouterMap,
  getActiveP1Labels,
  getPresetActionsOrder,
  getPresetCombos,
  getKeyEventForRetroPad
} from "../public/js/consoles.js";
import { buildGameGuide } from "../public/js/game_guides.js";

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL  ${name}\n        ${err.stack || err.message}`);
    failed++;
  }
}

console.log("\n=== Per-Game Control Profiles & P1 Combo Router Test Suite ===\n");

test("normalizeRomProfileKey strips extensions and region tags consistently", () => {
  assert.equal(normalizeRomProfileKey("Metal Slug X (USA).cue"), "metal_slug_x");
  assert.equal(normalizeRomProfileKey("Metal Slug X (Europe) [Rev 1].chd"), "metal_slug_x");
  assert.equal(normalizeRomProfileKey("Mortal Kombat Trilogy (USA).cue"), "mortal_kombat_trilogy");
  assert.equal(normalizeRomProfileKey(""), "");
});

test("resolveControlProfileForRom auto-selects metal_slug_rungun for Metal Slug X without touching MK/Tekken", () => {
  const msx = resolveControlProfileForRom("Metal Slug X (USA).cue", {
    globalPreset: "wasd_arrows",
    globalCustomKeys: { HP: "space" },
    gameProfiles: {}
  });
  assert.equal(msx.preset, "metal_slug_rungun");
  assert.equal(msx.source, "game_auto");
  assert.equal(msx.customKeys, null);

  const mkt = resolveControlProfileForRom("Mortal Kombat Trilogy (USA).cue", {
    globalPreset: "wasd_arrows",
    globalCustomKeys: { HP: "space" },
    gameProfiles: {}
  });
  assert.equal(mkt.preset, "wasd_arrows");
  assert.equal(mkt.source, "global");
  assert.deepEqual(mkt.customKeys, { HP: "space" });
});

test("resolveControlProfileForRom honors per-game saved overrides independently per ROM", () => {
  const gameProfiles = {
    metal_slug_x: { preset: "metal_slug_rungun", customKeys: { FIRE_UP: "space" } },
    diablo: { preset: "wasd", customKeys: null }
  };

  const msx = resolveControlProfileForRom("Metal Slug X (USA).cue", { globalPreset: "wasd_arrows", gameProfiles });
  assert.equal(msx.source, "game_saved");
  assert.equal(msx.preset, "metal_slug_rungun");
  assert.deepEqual(msx.customKeys, { FIRE_UP: "space" });

  const diablo = resolveControlProfileForRom("Diablo (USA).chd", { globalPreset: "wasd_arrows", gameProfiles });
  assert.equal(diablo.source, "game_saved");
  assert.equal(diablo.preset, "wasd");

  const mkt = resolveControlProfileForRom("Mortal Kombat Trilogy (USA).cue", { globalPreset: "wasd_arrows", gameProfiles });
  assert.equal(mkt.source, "global");
  assert.equal(mkt.preset, "wasd_arrows");
});

test("buildRetroarchInputConfig maps Metal Slug X exact layout with zero P1/P2/combo key collisions", () => {
  const cfg = buildRetroarchInputConfig("psx", "metal_slug_rungun", null, "Metal Slug X (USA).cue");

  // Exact P1 requested layout
  assert.equal(cfg.input_player1_b, "w");       // Cross: Jump / Board Camel & Tank
  assert.equal(cfg.input_player1_down, "s");    // D-Pad Down: Crouch (S+W eject)
  assert.equal(cfg.input_player1_left, "a");    // D-Pad Left
  assert.equal(cfg.input_player1_right, "d");   // D-Pad Right
  assert.equal(cfg.input_player1_y, "right");   // Square: Fire Forward (ArrowRight)
  assert.equal(cfg.input_player1_a, "left");    // Circle: Grenade (ArrowLeft)
  assert.equal(cfg.input_player1_up, "q");      // D-Pad Up (Menu / virtual target for Fire Up)
  assert.equal(cfg.input_player1_x, "e");       // Triangle: Cancel
  assert.equal(cfg.input_player1_start, "enter");
  assert.equal(cfg.input_player1_select, "tab");

  // Every P1 key (including combo trigger keys: up, down, rshift) must NOT collide with any P2 key
  const p1AllKeys = new Set(["w", "s", "a", "d", "right", "left", "q", "e", "enter", "tab", "up", "down", "rshift"]);
  for (const [k, v] of Object.entries(cfg)) {
    if (k.startsWith("input_player1_") && v && v !== "nul") p1AllKeys.add(v);
  }
  const p2Keys = [];
  for (const [k, v] of Object.entries(cfg)) {
    if (k.startsWith("input_player2_") && v && v !== "nul") {
      p2Keys.push([k, v]);
      assert.ok(!p1AllKeys.has(v), `Collision detected: ${k} uses "${v}" which belongs to P1/combo`);
    }
  }
  assert.ok(p2Keys.length >= 12, "P2 must still have full RetroPad bindings");

  // Combo virtual targets must resolve to valid KeyboardEvent descriptors
  for (const rpBtn of ["up", "down", "y", "a"]) {
    const ev = getKeyEventForRetroPad("psx", "metal_slug_rungun", 1, rpBtn, null, "Metal Slug X (USA).cue");
    assert.ok(ev && ev.code, `Missing virtual KeyboardEvent for P1 ${rpBtn}`);
  }
});

test("buildP1ComboRouterMap builds ref-counted combo & shared keys for Metal Slug and stays empty for fighting presets", () => {
  const fightRouter = buildP1ComboRouterMap("psx", "wasd_arrows", null, "Mortal Kombat Trilogy (USA).cue");
  assert.equal(fightRouter.size, 0);

  const msxRouter = buildP1ComboRouterMap("psx", "metal_slug_rungun", null, "Metal Slug X (USA).cue");
  assert.deepEqual(msxRouter.get("ArrowUp"), { action: "FIRE_UP", rpButtons: ["up", "y"], isCombo: true });
  assert.deepEqual(msxRouter.get("ArrowDown"), { action: "FIRE_DOWN", rpButtons: ["down", "y"], isCombo: true });
  assert.deepEqual(msxRouter.get("ShiftRight"), { action: "KAMIKAZE", rpButtons: ["y", "a"], isCombo: true });
  assert.deepEqual(msxRouter.get("ArrowRight"), { action: "HP", rpButtons: ["y"], isCombo: false });
  assert.deepEqual(msxRouter.get("ArrowLeft"), { action: "LK", rpButtons: ["a"], isCombo: false });
  assert.deepEqual(msxRouter.get("KeyS"), { action: "DOWN", rpButtons: ["down"], isCombo: false });
  assert.deepEqual(msxRouter.get("KeyQ"), { action: "UP", rpButtons: ["up"], isCombo: false });

  // Jump (W) and Run Left/Right (A/D) bypass combo router completely for direct zero-overhead pass-through
  assert.equal(msxRouter.has("KeyW"), false);
  assert.equal(msxRouter.has("KeyA"), false);
  assert.equal(msxRouter.has("KeyD"), false);
});

test("Ref-counted combo simulation keeps Fire (y) held smoothly across ArrowRight -> ArrowUp -> release ArrowRight", () => {
  const router = buildP1ComboRouterMap("psx", "metal_slug_rungun", null, "Metal Slug X (USA).cue");
  const held = new Map();
  const counts = new Map();
  const events = [];

  const press = (code) => {
    const entry = router.get(code);
    if (!entry || held.has(code)) return;
    held.set(code, entry.rpButtons);
    for (const b of entry.rpButtons) {
      const prev = counts.get(b) || 0;
      counts.set(b, prev + 1);
      if (prev === 0) events.push(`down:${b}`);
    }
  };
  const release = (code) => {
    const btns = held.get(code);
    if (!btns) return;
    held.delete(code);
    for (const b of btns) {
      const next = Math.max(0, (counts.get(b) || 0) - 1);
      if (next === 0) {
        counts.delete(b);
        events.push(`up:${b}`);
      } else {
        counts.set(b, next);
      }
    }
  };

  press("ArrowRight");   // Fire forward starts
  press("ArrowUp");      // Smoothly transition to Fire Up while still holding ArrowRight
  release("ArrowRight"); // Release Forward — Fire MUST stay held!
  assert.equal(counts.get("y"), 1);
  assert.equal(counts.get("up"), 1);
  assert.deepEqual(events, ["down:y", "down:up"]);

  release("ArrowUp");    // Release Fire Up — both up & y cleanly release
  assert.equal(counts.size, 0);
  assert.deepEqual(events, ["down:y", "down:up", "up:up", "up:y"]);
});

test("Metal Slug guide & remap metadata reflect active Run & Gun bindings and custom remaps", () => {
  assert.equal(getPresetActionsOrder("metal_slug_rungun").length, 12);
  assert.ok(getPresetCombos("metal_slug_rungun").FIRE_UP);

  const labels = getActiveP1Labels("metal_slug_rungun", null);
  assert.equal(labels.LP, "W");
  assert.equal(labels.DOWN, "S");
  assert.equal(labels.HP, "→");
  assert.equal(labels.FIRE_UP, "↑");
  assert.equal(labels.FIRE_DOWN, "↓");
  assert.equal(labels.LK, "←");

  const guideRu = buildGameGuide({
    romName: "Metal Slug X (USA).cue",
    activeSystem: "psx",
    labels,
    lang: "ru",
    presetId: "metal_slug_rungun"
  });
  assert.equal(guideRu.id, "metal_slug");
  assert.ok(guideRu.kbdPills.some((p) => p.includes("Прыжок/Верблюд: <strong>W</strong>")));
  assert.ok(guideRu.kbdPills.some((p) => p.includes("Огонь: <strong>→</strong>")));
  assert.ok(guideRu.kbdPills.some((p) => p.includes("Вверх: <strong>↑</strong>")));
  assert.ok(guideRu.kbdPills.some((p) => p.includes("Граната: <strong>←</strong>")));

  // Custom remap of FIRE_UP to Space updates combo router dynamically
  const remappedRouter = buildP1ComboRouterMap("psx", "metal_slug_rungun", { FIRE_UP: "space" }, "Metal Slug X (USA).cue");
  assert.equal(remappedRouter.has("ArrowUp"), false);
  assert.deepEqual(remappedRouter.get("Space"), { action: "FIRE_UP", rpButtons: ["up", "y"], isCombo: true });
});

console.log(`\n=== Result: ${passed} passed, ${failed} failed ===\n`);
if (failed > 0) process.exit(1);
