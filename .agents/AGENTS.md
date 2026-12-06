# Retro AI Arena — Local Agent Workspace Guide

This workspace hosts **Retro AI Arena**, a Bring-Your-Own-ROM (BYOR) web & mobile retro fighting emulator (**Sega Mega Drive / Genesis** via `genesis_plus_gx` and **PlayStation 1** via `pcsx_rearmed`) with a two-contour AI Partner on Player 2 and a standard **Local Agent Bridge** (REST + WebSocket).

## Quick Start
```bash
npm install
npm run setup   # downloads offline Libretro WASM cores into public/cores/
npm start       # serves http://localhost:8765 (and LAN URL for mobile PWA)
```

## Legal & ToS Note
- This project ships **zero copyrighted ROMs or BIOS files**. Users supply their own legally obtained backups in `./roms/` (and optional PS1 BIOS in `./bios/`) or via browser drag-and-drop.
- The Local Agent Bridge uses standard local files (`live_state/`) and `http://localhost:8765` REST/WebSocket endpoints. It never extracts IDE tokens or bypasses provider rate limits.

## Watching & Playing Live as Player 2
While the browser tab is open, `server.js` continuously updates:
- `live_state/telemetry.json` & `GET /api/telemetry` — **primary ultra-fast combat telemetry (~250ms, ~150 bytes)**: `inMatch`, `round`, `roundSec`, `p1Hp`, `p2Hp`, `hpLeadP2`, `p1DmgTaken3s`, `p2DmgTaken3s`, `distance`, `cornered`, `p1BlockingNow`, `p1RunningNow`, `p1JumpedRecently`, `p1RecentInputs`, `p1SpecialsSeen` (live detection of uppercuts, sweeps, teleports, projectiles), and `p1Stats` (`punches`, `kicks`, `blocks`, `jumps`, `blockRatio`). **Prefer reading `telemetry.json` on most ticks and peek `frame.png` occasionally** (round start to see fighters/stage, and round end to see the finish!).
- `live_state/frame.png` & `GET /api/frame.png` — periodic rendered arena screenshot (~2.2s, inspectable via `read_file`).
- `live_state/match_state.json` & `GET /api/state` — high-level session state.
- `live_state/match_log.jsonl` & `GET /api/log` — persistent chronological event log of matches, HP swings, detected specials, and AI remarks.
- `POST /api/match/summary` — save a formatted Markdown chronicle into `live_state/match_history/`.

### Local HTTP Control Endpoints (`http://localhost:8765`)
- `GET /api/state` — current match telemetry & connected browser status.
- `GET /api/frame.png` — latest arena frame PNG.
- `POST /api/partner/command` — send a real-time command to Player 2 inside the browser:
  - Post an in-arena banter/commentary line:
    `{"type":"say","text":"Nice anti-air! Let's see how you handle pressure."}`
  - Switch tactic or difficulty live:
    `{"type":"tactic","mode":"adaptive|playful|aggro|zoner|anti_air|defensive","difficulty":"kitten|balanced|fierce"}`
  - Toggle Player 2 AI autopilot:
    `{"type":"ai_toggle","enabled":true}`
  - Trigger a framed fighting macro on Player 2:
    `{"type":"macro","move":"uppercut|sweep|roundhouse|jump_kick|projectile_bf|projectile_df|teleport|throw|combo|block|crouch_block|advance|run_in|retreat|taunt"}`
  - Join 2-Player mode or auto-pick a fighter on Character Select:
    `{"type":"p2_start"}` or `{"type":"p2_pick"}`
  - Press raw RetroPad buttons on Player 2:
    `{"type":"press","buttons":["left","y"],"durationMs":120}`
