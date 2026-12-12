# Retro AI Arena — Workspace Agent Guide (v23.1)

This repository hosts **Retro AI Arena**, a Bring-Your-Own-ROM (BYOR) web and mobile retro fighting emulator (**Sega Mega Drive / Genesis** via `genesis_plus_gx` and **PlayStation 1** via `pcsx_rearmed`) paired with a **Three-Tier Cascaded AI Partner** on Player 2 and a localhost REST/WebSocket Agent Bridge (`http://localhost:8765`).

## Quick Start

```bash
npm install
npm run setup   # Fetches open-source Sega MD & PS1 Libretro WASM cores into public/cores/
npm start       # Serves http://localhost:8765 and LAN URL for fullscreen mobile PWA
```

## Playing as Player 2 (Cascaded Consciousness Setup)

When the user asks to play — or when `scripts/wake_doorbell.mjs` wakes your session:

1. Read [`agent_skill/SKILL.md`](../agent_skill/SKILL.md) for bridge contracts, temporal grounding, and phase guards.
2. Follow [`agent_skill/CASCADE_PLAYBOOK.md`](../agent_skill/CASCADE_PLAYBOOK.md) to spawn the full **Three-Tier Parallel Cascade**:
   - **Tier 0 (Browser Cerebellum):** Runs locally at 50 ms (`0` tokens) in `public/js/partner_brain.js` + `public/js/brain/*` (including `finisher_engine.js` and Zero-GPU-Readback WASM RAM reading on PS1 MK Trilogy).
   - **Tier 1 (Fast Pilot Subagent — lightweight model):** Polls `node scripts/arena_cli.mjs poll fast` with zero screenshots for `< 1s` in-round reactions and quick gamepad actions.
   - **Tier 2 (Parallel Prefrontal Subagent — full reasoning model):** Polls `node scripts/arena_cli.mjs poll prefrontal` for RAM BFS `pick_fighter`, pacing/finishers, deep chat, reflex tuning, and `RIVALRY_MEMORY.md` consolidation.
3. Read `live_state/RIVALRY_MEMORY.md` across sessions to preserve series score, rivalry history, and per-fighter stats.
4. Between gaming sessions, keep `node scripts/wake_doorbell.mjs` running in the background (`0` tokens) so the browser **Wake Agent** button wakes your IDE session immediately.

## Helper CLI (`scripts/arena_cli.mjs`)

Use `node scripts/arena_cli.mjs` for cross-platform UTF-8 JSON commands on Windows, macOS, and Linux:

- `node scripts/arena_cli.mjs status`
- `node scripts/arena_cli.mjs poll <fast|prefrontal|all> [--since <seq>] [--ver <stateVer>]`
- `node scripts/arena_cli.mjs say --source <fast_pilot|prefrontal> --text "..." [--topic <topic>]`
- `node scripts/arena_cli.mjs pick <fighter>`
- `node scripts/arena_cli.mjs finisher [fatality|friendship|babality|animality|stage|auto]`
- `node scripts/arena_cli.mjs cmd '<json>'`
- `node scripts/arena_cli.mjs summary "<chronicle>" --consolidate`

## Legal, Privacy & Repository Hygiene

- Never commit copyrighted ROMs, BIOS dumps, `.wasm` binaries, `live_state/`, or `local_persona/` files to Git.
- Private persona packs live strictly in gitignored `./local_persona/gaming_persona.json`.
- The Local Agent Bridge operates exclusively over standard local files and `localhost` HTTP/WebSocket endpoints — zero IDE token scraping or ToS bypasses.
