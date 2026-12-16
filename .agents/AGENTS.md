# Retro AI Arena — Workspace Agent Guide (v31.0 Cascaded Consciousness & Intent Trace)

This repository hosts **Retro AI Arena**, a Bring-Your-Own-ROM (BYOR) web and mobile retro console emulator (**Sega Mega Drive / Genesis** via `genesis_plus_gx` and **PlayStation 1** via `pcsx_rearmed`) for 2P fighting, 2P co-op (*Metal Slug X*, *PS1 Diablo*, *Streets of Rage*, *TMNT*), and Freehand play — paired with a **Three-Tier Cascaded AI Partner** on Player 2 and a localhost REST/WebSocket Agent Bridge (`http://localhost:8765`).

## Quick Start

```bash
npm install
npm run setup   # Fetches open-source Sega MD & PS1 Libretro WASM cores into public/cores/
npm start       # Serves http://localhost:8765 and LAN URL for fullscreen mobile PWA
# Isolated profile for benchmarking another AI model without mixing score, engrams, or memory:
node server.js --profile claude   # stores everything in live_state_profiles/claude/ (0:0 clean slate)
```

## Recommended Workflow: Dedicated Coding Tab vs Gaming Tab

Keep **development** and **live sparring** in separate IDE conversation tabs:
- **Coding Tab:** Run on your strongest coding model (e.g., `Gemini Neon` / `Extra High` / `Opus`) to edit code, run tests, and push commits — do NOT hold port `8765` open here once finished.
- **Dedicated Gaming Tab:** Open a separate chat tab pinned to a faster conversational reasoning model (e.g., `Gemini Carbon Medium` / `Sonnet`) and start `node server.js` there. Because Tier 2 Prefrontal uses `inherit`, it automatically runs on the Gaming Tab's faster conversational model instead of a slow heavy coding model, while Tier 1 Fast Pilot runs on `flash_lite` for sub-second in-round reactions.

## Playing as Player 2 (Cascaded Consciousness Setup)

When the user asks to play — or when `scripts/wake_doorbell.mjs` wakes your session:

1. Read [`agent_skill/SKILL.md`](../agent_skill/SKILL.md) for bridge contracts, temporal grounding, score semantics (`matchScore` vs `seriesScore`), and phase guards.
2. Follow [`agent_skill/CASCADE_PLAYBOOK.md`](../agent_skill/CASCADE_PLAYBOOK.md) to spawn the full **Three-Tier Parallel Cascade**:
   - **Tier 0 (Programmable Browser Cerebellum):** Runs locally at 50 ms (`0` tokens) in `public/js/partner_brain.js` + `public/js/brain/*` (`policy_runtime.js` with human neurobiology floor `>=110ms` + `~95ms` perceptual lag, interruptible passive steps, real-ms cooldown helpers, per-branch ROI `branchStats`, live `policy_numb` alerts, `<5ms` `set_stance` hot-switches, clean `FINISH HIM!` takeover in `finisher_engine.js`, and Zero-GPU-Readback WASM RAM reading on PS1 MK Trilogy).
   - **Tier 1 (Fast Pilot Subagent — `flash_lite` / `haiku`):** Polls `node scripts/arena_cli.mjs poll fast` with zero screenshots for `< 1s` in-round reactions and quick gamepad actions; receives only `stance` + `voiceMask` when a secret policy is active (anti-"pink elephant" isolation).
   - **Tier 2 (Freehand Prefrontal Subagent — `inherit` from Gaming Tab):** Polls `node scripts/arena_cli.mjs poll prefrontal` with zero rigid rails — evolves human-readable per-fighter motor engrams (`live_state/policies/<fighter>.js`), updates dual-source skill memory (`live_state/fighter_skills.json`), flips stances mid-round, decides freely when to pick or counter-pick fighters, and consolidates `RIVALRY_MEMORY.md`.
3. Read `live_state/RIVALRY_MEMORY.md` across sessions to preserve match score (`matchScore`), all-time round history (`seriesScore`), and per-fighter stats.
4. **Unified First-Person Continuity:** Never refer to sibling tiers or yourself in the third person ("Fast Pilot returned", "Prefrontal reports", "shut down both contours"). Keep live chat, match chronicles (`summary`), and session wrap-ups seamlessly in first person ("I").
5. Between gaming sessions, keep `node scripts/wake_doorbell.mjs` running in the background (`0` tokens) so the browser **Wake Agent** button wakes your Gaming Tab immediately.

## Helper CLI (`scripts/arena_cli.mjs`)

Use `node scripts/arena_cli.mjs` for cross-platform UTF-8 JSON commands on Windows, macOS, and Linux:

- `node scripts/arena_cli.mjs status`
- `node scripts/arena_cli.mjs poll <fast|prefrontal|all> [--since <seq>] [--ver <stateVer>]`
- `node scripts/arena_cli.mjs say --source <fast_pilot|prefrontal> --text "..." [--topic <topic>]`
- `node scripts/arena_cli.mjs pick <fighter>`
- `node scripts/arena_cli.mjs policies` (list saved per-fighter motor engrams with readable gameplans)
- `node scripts/arena_cli.mjs policy --file live_state/policies/<fighter>.js --save` (or edit `live_state/policies/<fighter>.js` / `live_state/fight_policy.js` directly for instant WebSocket hot-reload)
- `node scripts/arena_cli.mjs stance <name> [--patch '<json>'] [--mask "<voiceMask>"]` (zero-latency mid-round stance switch)
- `node scripts/arena_cli.mjs skills [fighter]` / `skills --set '<json>'` (dual-source `learnedFromPlayer` + `learnedFromSelf` fighter knowledge)
- `node scripts/arena_cli.mjs finisher [fatality|friendship|babality|animality|stage|auto]`
- `node scripts/arena_cli.mjs mode <fighting_2p|coop_2p|freehand>` (bidirectional session mode switch — both P1 and P2 can toggle freely)
- `node scripts/arena_cli.mjs pad <press|hold|release|seq> [BTN1,BTN2,... | "LEFT:120:150,CROSS:160"] [--ms 120] [--merge]` (full symmetric 14-button P2 RetroPad control + atomic menu sequences)
- `node scripts/arena_cli.mjs snap` (zero-background-load on-demand single-frame capture to `live_state/frame.png`)
- `node scripts/arena_cli.mjs ram <status|locate|snapshot|filter|read|hexdump>` and `ram-map [--list|--file|--save|--clear]` (universal PS1/MD RAM scanner & declarative JSON maps)
- `node scripts/arena_cli.mjs decide "<decision>" [--why "..."] [--verdict paid_off|backfired|mixed] [--outcome "..."]` and `agency [--limit 20]` (hidden Internal Agency Ledger attached to `match_history/*.md` & `RIVALRY_MEMORY.md`)
- `node scripts/arena_cli.mjs cmd '<json>'`
- `node scripts/arena_cli.mjs summary "<chronicle>" --consolidate`

## Legal, Privacy & Repository Hygiene

- Never commit copyrighted ROMs, BIOS dumps, `.wasm` binaries, `live_state/`, or `local_persona/` files to Git.
- Private persona packs live strictly in gitignored `./local_persona/gaming_persona.json`.
- The Local Agent Bridge operates exclusively over standard local files and `localhost` HTTP/WebSocket endpoints — zero IDE token scraping or ToS bypasses.
