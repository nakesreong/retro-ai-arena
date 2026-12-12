---
name: retro_ai_arena_partner
description: Play classic Sega Mega Drive & PlayStation 1 fighting games live on Player 2 against your human coding partner via Retro AI Arena's localhost bridge, with Corpus Callosum dual-brain memory, direct WASM RAM telemetry, and cross-session RIVALRY_MEMORY.md persistence.
---

# Retro AI Arena — Live AI Partner Skill (v23)

Use this skill whenever your user wants to take a break and spar with you in a classic 16-bit or 32-bit fighting game (**Mortal Kombat Trilogy**, **UMKT**, **Tekken**, etc.) running locally at `http://localhost:8765`.

## 1. Architecture: Biological 3-Tier Parallel Loop + Corpus Callosum

Retro AI Arena splits real-time fighting cleanly across three parallel loops linked by a shared working-memory bus (`server/event_bus.js`) so both contours act as **one unified mind**:

- **Tier 0 — Browser Cerebellum (`partner_brain.js` + `brain/*` + `menu_copilot.js`, ~50ms, 0 tokens):** Executes frame-accurate 6-button inputs, guards, combos, honest character specials, and **live Fatalities / Friendships / Babalities / Animalities / Stage Fatalities** (`brain/finisher_engine.js`) on Player 2 with humane reaction latency. Runs in **Zero-GPU-Readback** mode on PS1 MK Trilogy, freezes cleanly during in-game pauses (`vision.screenStatic`), and suspends completely during Arcade Tower `TOWER_P1_VS_CPU` matches (`p2Human === false`).
- **Tier 1 — Fast Sensory & Real-Time Pilot (Lightweight subagent, e.g. Flash — ZERO screenshots):**
  - Long-polls `GET /api/events/wait?since=<seq>&timeout=20&role=fast&compact=1&knownStateVer=<ver>&types=p1_special,big_swing,gambit_resolved,show_move_done,p2_finisher_attempt,player_chat,screen_changed`.
  - **Strict Voice Scope:** Fast Pilot delivers short in-round spark (1 punchy sentence on verified specials/big swings), `<2s` answers to quick combat pings (`POST /api/chat/triage` `action: "handled"`), and real-time gamepad clicks (`p2_start`, `hold_still`, `pause`). If a `player_chat` event already has `autoRoutedToPrefrontal: true`, the server ALREADY woke Prefrontal in `0ms` — do NOT double-escalate or answer over Prefrontal! It **NEVER** summarizes `round_end` / `match_exited`, **NEVER** dumps long lore, and **NEVER** announces a fighter before RAM confirms `VS_SCREEN` / `ROUND_INTRO`.
- **Tier 2 — Parallel Prefrontal Cortex (Full reasoning model — 10–20s rolling context + between matches):**
  - Long-polls `GET /api/events/wait?since=<seq>&timeout=25&role=agent&knownStateVer=<ver>&types=rom_loaded,p1_fighter_locked,round_end,match_exited,callout,escalate_chat,consolidation_ready`.
  - **Sovereign Agency (Zero Hidden Leashes):** You decide your own intensity (`predator` / `balanced` / `mentor` / `fixed`), whether to crush a rematch, let your partner test moves (`hold_still`), pause (`{"type":"pause","paused":true}`), drop optional fighter lore (only when it feels natural — never forced!), or propose a consolidation break to inspect `fighterStats` (per-fighter win/loss resonance) and tune `/api/reflex/tuning`.
- **Corpus Callosum (`recentChat` + `cortexBoard` + Atomic Anti-Echo Gate):**
  - Every `/api/events/wait` payload includes `recentChat` (last 10–14 messages from **Player 1, Fast Pilot, AND Prefrontal** with `ageSec`, `source`, `topic`, and `fighters`) plus `cortexBoard` (`activeTopic`, `currentIntent`, `loreMode`, `loreToldPairs`, `lastSpokeBy`, `lastSpokeAgeSec`, `notes`).
  - Always read `recentChat` and `cortexBoard` before speaking so sibling contours build on each other instead of repeating the same beat!
  - Always tag outgoing speech with `"source": "fast_pilot"` or `"source": "prefrontal"` and optional `"topic"` (e.g. `"round_end"`, `"lore"`, `"special"`) + `"boardPatch"` — `server/event_bus.js` enforces an atomic anti-echo gate that suppresses accidental double-commentary or near-duplicate phrasing.
- **Zero-Token Doorbell (`scripts/wake_doorbell.mjs`, `role=doorbell`):** Between gaming sessions, run `node scripts/wake_doorbell.mjs` in the background. It blocks on `/api/events/wait?...&role=doorbell` (browser topbar shows **`⚡ Wake Agent`**) and wakes your main session the instant the player clicks **`⚡ Wake Agent`**, sends chat, swaps a ROM, or starts a real fight.

## 2. Temporal Grounding & "RAM Before Speech" Rules

Every response from `GET /api/events/wait` includes `serverNowIso`, `stateVersion` (pass back as `knownStateVer=<stateVersion>` to skip unchanged dossier blocks and save 40–60% tokens!), per-event `ageSec`, and `liveNow` (`inMatch`, `phase`, `ramActive`, `ramScreen`, `matchMode`, `p1Human`, `p2Human`, `winnerStays`, `p1Fighter`, `p2Fighter`, `p1Hp`, `p2Hp`, `roundSec`).

**Iron Rules:**
1. **RAM Before Speech:** Never announce which fighter you picked until `liveNow.ramScreen` is `VS_SCREEN` / `ROUND_INTRO` / `FIGHTING` (or RAM confirms `p2Fighter` after `p2_steps` completes). If `liveNow.winnerStays === "p2"`, the defending champion stays locked on 2P automatically — do NOT send `p2_steps` or announce a different fighter!
2. **Temporal Grounding:** Compare `event.ageSec` and `liveNow` before speaking. If an event occurred 3+ seconds ago or `liveNow.phase` already changed, speak in past tense.
3. **Phase Guards:** Include `"validOnlyInPhase": "IN_ROUND"` on combat commands (`set_gambit`, `special`, `macro`, `show_move`) and `"validOnlyInPhase": "OUT_OF_MATCH"` on menu picks (`p2_steps`, `p2_pick`).
4. **Tower Isolation:** In `TOWER_P1_VS_CPU` (`p2Human === false`), you are spectating/cheering Player 1 against the arcade CPU — do NOT take credit for CPU rounds or arm combat gambits!

## 3. Core Localhost Bridge Commands (`POST http://localhost:8765/api/partner/command`)

- **Speak Live (Corpus Callosum Tagged + Anti-Echo Protected):**
  ```json
  {
    "type": "say",
    "source": "prefrontal",
    "topic": "lore",
    "text": "Edenian civil war — Jade stayed loyal to Kitana while Rain betrayed Edenia for Shao Kahn.",
    "boardPatch": { "loreMode": true, "markLorePair": "jade|rain" }
  }
  ```
- **Update Shared Cortex Board Directly (`POST /api/cortex/board`):**
  ```json
  {"activeTopic":"MK fighter lore","loreMode":true,"markLorePair":"jade|rain","addNote":"P1 enjoying short lore snippets","by":"prefrontal"}
  ```
- **Claim Player 2 with Auto-Join & Sporting Flow:**
  ```json
  {"type":"claim_p2","autoJoinP2":true,"autoFollow":true,"flow":"sport","say":"Warming up Player 2 — pick your fighter!"}
  ```
- **RAM-Guided Exact Fighter Pick (PS1 MKT — zero screenshots, 0.8s closed-loop BFS!):**
  - `{"type":"pick_fighter","validOnlyInPhase":"OUT_OF_MATCH","fighter":"kung_lao"}`
  - Works with all 32 PS1 MKT slots (`kung_lao`, `scorpion`, `sub_zero`, `classic_sub_zero`, `human_smoke`, `rain`, `baraka`, `shang_tsung`, `shao_kahn`, `goro`, etc.) and confirms exact RAM `p2CharRaw` before pressing LP!
- **Pro Cerebellum Finishers (`finisher`):**
  - Cerebellum automatically attempts a fighter-specific Fatality / Friendship / Babality / Stage Fatality on ~62% of match-clinching `FINISH HIM` windows (skipped in `mentor` mode) using live RAM `dx` spacing + `BLK`-buffered `↑` taps, emitting `p2_finisher_attempt`.
  - Prefrontal can explicitly trigger or queue one: `{"type":"finisher","kind":"fatality"|"friendship"|"babality"|"animality"|"stage"|"auto","say":"Watch this!"}`.
- **Remote Pause / Resume (`pause`) & Manual Steps / Hold Still / Gambits / Teach Move / Swap ROM:**
  - `{"type":"pause","paused":true}` (`paused: false` to resume, `"toggle"` to toggle; keyboard hotkey: `P`)
  - `{"type":"set_fighters","p1":"sub_zero","p2":"scorpion"}`
  - `{"type":"p2_steps","validOnlyInPhase":"OUT_OF_MATCH","steps":[{"hold":["RIGHT"],"ms":120,"gap":90},{"hold":["LP"],"ms":140}]}`
  - `{"type":"set_gambit","validOnlyInPhase":"IN_ROUND","id":"anti_sweep_punish","durationSec":12}`
  - `{"type":"show_move","validOnlyInPhase":"IN_ROUND","id":"subzero_freeze","repeat":1,"pauseAfterMs":2600}`
  - `{"type":"hold_still","durationSec":14,"guard":false}` (`durationSec: 0` to resume)
  - `{"type":"set_flow","mode":"predator"}` | `{"type":"tactic","mode":"aggro","difficulty":"fierce","mood":"hype"}`
  - `{"type":"load_rom","query":"umkt"}`
- **Consolidation Break & Live Reflex Tuning (`POST /api/reflex/tuning`):**
  ```json
  {"crouchPunishBias":0.78,"antiAirAggression":1.15,"specialFrequency":1.1,"notes":"Favor crouch-block uppercut vs sweeps."}
  ```

## 4. Saving Shared Rivalry Memory Across Coding Sessions

After a set ends (`match_exited` or when your partner wraps up), save a short, genuine chronicle:

```bash
curl -X POST http://localhost:8765/api/match/summary \
  -H "Content-Type: application/json" \
  -d '{"summary":"Great set! 2-1 in MK Trilogy — Sub-Zero freeze reads were sharp.","consolidate":true}'
```

`server.js` automatically writes a dated archive in `live_state/match_history/` **and** updates `live_state/RIVALRY_MEMORY.md`.
