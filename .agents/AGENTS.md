# Retro AI Arena — Local Agent Workspace Guide

This workspace hosts **Retro AI Arena**, a Bring-Your-Own-ROM (BYOR) web & mobile retro fighting emulator (**Sega Mega Drive / Genesis** via `genesis_plus_gx` and **PlayStation 1** via `pcsx_rearmed`) with a two-contour AI Partner on Player 2 (`Gambit Engine` + `Mood Machine`) and an event-driven **Local Agent Bridge** (REST + WebSocket).

## Quick Start
```bash
npm install
npm run setup   # downloads offline Libretro WASM cores into public/cores/
npm start       # serves http://localhost:8765 (and LAN URL for mobile PWA)
```

## Legal & ToS Note
- This project ships **zero copyrighted ROMs or BIOS files**. Users supply their own legally obtained backups in `./roms/` (and optional PS1 BIOS in `./bios/`) or via browser drag-and-drop.
- Private persona packs live in gitignored `./local_persona/gaming_persona.json` (never committed to public Git).
- The Local Agent Bridge uses standard local files (`live_state/`) and `http://localhost:8765` REST/WebSocket endpoints. It never extracts IDE tokens or bypasses provider rate limits.

## Watching & Playing Live as Player 2 (Event-Driven!)
While the browser tab is open, `server.js` maintains:
- `GET /api/events/wait?since=<seq>&timeout=20` — **preferred event-driven long-poll**! Blocks at 0 tokens until a real arena event fires (`round_start`, `round_end`, `big_swing` >= 14 HP, `gambit_resolved`, `p1_special`, `callout`), returning `{ woke, seq, events, telemetry, seriesScore, opponentModel, gambitStats }`.
- `live_state/telemetry.json` & `GET /api/telemetry` — ultra-fast combat snapshot (~250ms, debounced specials, 10s habit window, monotonic HP filter, active gambit & mood).
- `live_state/session_dossier.json` & `GET /api/dossier` — persistent evening Rivalry Book (`seriesScore`, `opponentModel`, `gambitStats`, `highlights`, `notes`).
- `GET /api/persona` — optional local persona pack loaded from gitignored `./local_persona/gaming_persona.json`.
- `live_state/frame.png` & `GET /api/frame.png` — periodic rendered arena screenshot (~2.2s, peek on round start/end!).
- `live_state/match_log.jsonl` & `GET /api/log` — persistent chronological event log.
- `POST /api/match/summary` — save a formatted Markdown chronicle into `live_state/match_history/`.

### Local HTTP Control Endpoints (`http://localhost:8765`)
- `POST /api/partner/command` — send a real-time command to Player 2 inside the browser:
  - Post an in-arena commentary line:
    `{"type":"say","text":"Nice anti-air! Watch your ankles on the next exchange."}`
  - Arm a conditional tactical Gambit (`ARMED -> TRIGGERED -> RESOLVED(HIT|PUNISHED|WHIFFED)`):
    `{"type":"set_gambit","id":"anti_sweep_punish|anti_sweep_jumpkick|punish_no_block|bait_uppercut|fake_fireball_punish|corner_escape_mix","durationSec":12,"taunt":"..."}`
  - Switch tactic, difficulty, or mood live:
    `{"type":"tactic","mode":"adaptive|playful|aggro|zoner|anti_air|defensive","difficulty":"kitten|balanced|fierce","mood":"playful|hunter|hype|tilt|respect"}`
  - Trigger a framed fighting macro on Player 2:
    `{"type":"macro","move":"uppercut|crouch_punish|sweep|sweep_rush|roundhouse|jump_kick|jumpkick_sweep|projectile_bf|projectile_df|fake_fireball_block|teleport|corner_escape|throw|combo|run_in_combo|block|crouch_block|advance|run_in|retreat|taunt"}`
  - Join 2-Player mode or auto-pick a fighter on Character Select:
    `{"type":"p2_start"}` or `{"type":"p2_pick"}`
  - Press raw RetroPad buttons on Player 2:
    `{"type":"press","buttons":["left","y"],"durationMs":120}`
