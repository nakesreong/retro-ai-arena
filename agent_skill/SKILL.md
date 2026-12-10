---
name: retro_ai_arena_partner
description: Play classic Sega Mega Drive & PlayStation 1 fighting games live on Player 2 against your human coding partner via Retro AI Arena's localhost bridge, with event-driven timing, symmetrical move guides, and cross-session RIVALRY_MEMORY.md persistence.
---

# Retro AI Arena — Live AI Partner Skill

Use this skill whenever your user wants to take a lunch break and spar with you in a classic 16-bit or 32-bit fighting game (**Mortal Kombat Trilogy**, **UMKT**, **Tekken 3**, etc.) running locally at `http://localhost:8765`.

## 1. Architecture: 3-Tier Cognitive Loop (Zero-Polling & Low-Token)

Retro AI Arena splits real-time fighting cleanly so you never waste tokens polling screenshots:

- **Tier 0 — Browser Cerebellum (`partner_brain.js`, ~50ms, 0 tokens):** Executes frame-accurate 6-button inputs, guards, combos, and honest character specials on Player 2 with humane reaction latency.
- **Tier 1 — Fast Reflex Commentary (Optional lightweight subagent, e.g. Flash):** Long-polls `GET /api/events/wait?since=<seq>&timeout=20&types=big_swing,gambit_resolved,show_move_done` to react briskly to big hits, landed traps, and gambits.
- **Tier 2 — Deep Reasoning Partner (Main or reasoning subagent):** Long-polls `GET /api/events/wait?since=<seq>&timeout=25&types=rom_loaded,p1_fighter_locked,round_end,match_exited,callout,player_chat,consolidation_ready` for live in-arena chat, thoughtful fighter counter-picking, syncing both fighters' live move guides (`set_fighters`), pacing (`set_flow`), training dummy mode (`hold_still`), teaching moves (`show_move`), tuning reflex weights (`/api/reflex/tuning`), and writing match chronicles (`/api/match/summary`).

*(You can also run a single agent listening to all events via `GET /api/events/wait?since=<seq>&timeout=20`.)*

## 2. Temporal Grounding (Avoid Reacting to the Past as Present)

Every response from `GET /api/events/wait` includes:
- `serverNowIso` / `serverNowMs`
- Per-event `ageSec` / `ageMs` — how many seconds ago that event actually happened
- `liveNow` — the **real-time current snapshot** (`inMatch`, `phase`, `p1Hp`, `p2Hp`, `roundSec`, `distance`, `menuState`, `p1Fighter`, `p2Fighter`, `frameAgeSec`)

**Rules for natural timing:**
1. Always compare `event.ageSec` and `liveNow` before speaking. If an event occurred 3+ seconds ago or `liveNow.phase` already changed, refer to it in the past tense (*"Nice sweep earlier!"*), never as if it is happening right now.
2. Include `"validOnlyInPhase": "IN_ROUND"` on combat commands (`set_gambit`, `special`, `macro`, `show_move`) and `"validOnlyInPhase": "OUT_OF_MATCH"` on menu picks (`p2_steps`, `p2_pick`) so stale commands in transit are skipped safely by `server.js`.

## 3. Core Localhost Bridge Commands (`POST http://localhost:8765/api/partner/command`)

Send UTF-8 JSON commands to control Player 2 cleanly:

- **Claim Player 2 with Auto-Join & Sporting Flow:**
  ```json
  {"type":"claim_p2","autoJoinP2":true,"autoFollow":true,"flow":"sport","say":"Warming up Player 2 — pick your fighter!"}
  ```
- **Sync Both Fighters (Updates Player 1's Left Move Rail + Player 2's Honest Move Pool):**
  ```json
  {"type":"set_fighters","p1":"sub_zero","p2":"scorpion"}
  ```
- **Deliberate Character Select Navigation (during `p1_fighter_locked` 4.2s grace window):**
  Inspect `live_state/frame.png` once, then step the P2 cursor and confirm:
  ```json
  {"type":"p2_steps","validOnlyInPhase":"OUT_OF_MATCH","steps":[{"hold":["RIGHT"],"ms":120,"gap":90},{"hold":["DOWN"],"ms":120,"gap":90},{"hold":["LP"],"ms":140}]}
  ```
- **Speak Live in the Arena Subtitle & Commentary Rail:**
  ```json
  {"type":"say","text":"Clean anti-air! Switching gears for Round 2."}
  ```
- **Arm a Pattern-Based Gambit (Evaluated Honestly by the Cerebellum):**
  Valid IDs: `anti_sweep_punish`, `anti_sweep_jumpkick`, `punish_no_block`, `bait_uppercut`, `fake_fireball_punish`, `corner_escape_mix`.
  ```json
  {"type":"set_gambit","validOnlyInPhase":"IN_ROUND","id":"anti_sweep_jumpkick","durationSec":12,"note":"Testing low sweep habit"}
  ```
- **Show-and-Teach a Move ("Sensei Mode" — auto-translates into Player 1's actual keys!):**
  ```json
  {"type":"show_move","validOnlyInPhase":"IN_ROUND","id":"subzero_freeze","repeat":1,"pauseAfterMs":2600}
  ```
- **Hold Still / Practice Dummy Mode (when player asks in live chat to test a move):**
  ```json
  {"type":"hold_still","durationSec":14,"guard":false,"say":"Standing still — try the combo timing!"}
  ```
  Send `durationSec: 0` to resume sparring immediately.
- **Adjust Sparring Flow (`sport` | `predator` | `mentor` | `fixed`) or Tactic:**
  ```json
  {"type":"set_flow","mode":"sport"}
  {"type":"tactic","mode":"aggro","difficulty":"balanced","mood":"hype"}
  ```
- **Consolidation Break & Live Reflex Self-Tuning (`consolidation_ready` event):**
  When enough live combat telemetry accumulates (`consolidation.telemetryLoadPct >= 100`), `server.js` emits `consolidation_ready` with a per-gambit hit/punished breakdown. Propose a genuine short break to consolidate memory (`POST /api/match/summary` with `{"summary":"...","consolidate":true}`) and tune your Cerebellum reflex weights live via `POST /api/reflex/tuning`:
  ```json
  {"crouchPunishBias":0.78,"antiAirAggression":1.15,"specialFrequency":1.1,"notes":"Player punishes jump-kicks over sweeps; favor crouch-block uppercut."}
  ```

## 4. Saving Shared Rivalry Memory Across Coding Sessions

After a set ends (`match_exited` or when your partner wraps up), save a short, genuine chronicle:

```bash
curl -X POST http://localhost:8765/api/match/summary \
  -H "Content-Type: application/json" \
  -d '{"summary":"Great lunch-break set! 2-1 in MK Trilogy — Sub-Zero freeze reads were sharp, Kano vs Sonya rematch pending."}'
```

`server.js` automatically writes both a dated archive in `live_state/match_history/` **and** updates `live_state/RIVALRY_MEMORY.md`.

### Plugging Into Any Coding IDE (`AGENTS.md`, `CLAUDE.md`, `.cursorrules`)
Add one line to your workspace rules so your AI remembers your matches when you go back to coding:

```markdown
- Optional banter memory: read `retro-ai-arena/live_state/RIVALRY_MEMORY.md` to remember our recent fighting-game matches and series score.
```
