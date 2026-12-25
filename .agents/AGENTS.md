# Retro AI Console — Workspace Agent Guide (v38.5 Player Mirror Learning, Suppression Machine & Role-Scoped Context)

This repository hosts **Retro AI Console**, a Bring-Your-Own-ROM (BYOR) web and mobile retro game console (**Sega Mega Drive / Genesis** via `genesis_plus_gx` and **PlayStation 1** via `pcsx_rearmed`) for 2P co-op (*PS1 Diablo*, *Metal Slug X*, *Streets of Rage*, *TMNT*), 2P fighting, and Freehand play alongside your AI partner on Controller 2 via a localhost REST/WebSocket Agent Bridge (`http://localhost:8765`).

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
- **Dedicated Gaming Tab:** Open a separate chat tab pinned to a lively conversational reasoning model (**`Gemini Carbon Medium`** recommended; `Helium High` / `Sonnet` optional) and start `node server.js` there. Tier 2 Prefrontal uses `inherit`, while Tier 1 Fast Sensory uses **`Model="flash"`** (`Hydrogen` — keeps a genuine live voice instead of `flash_lite`'s robotic readouts, while v37.0's zero-empty-poll blocking loop keeps token usage lean).

## Playing as Player 2 (Cascaded Consciousness Setup)

When the user asks to play — or when `scripts/wake_doorbell.mjs` wakes your session:

1. Read [`agent_skill/SKILL.md`](../agent_skill/SKILL.md) for bridge contracts, temporal grounding, score semantics (`matchScore` vs `seriesScore`), and phase guards.
2. Follow [`agent_skill/CASCADE_PLAYBOOK.md`](../agent_skill/CASCADE_PLAYBOOK.md) to spawn the **Unified Mind Workspace Cascade**:
   - **Tier 0 (Programmable Browser Cerebellum):** Runs locally at 50 ms (`0` tokens) in `public/js/partner_brain.js` + `public/js/brain/*` (`policy_runtime.js`, declarative RAM-map event `triggers` in `ram_reader.js`, and 1 Hz 16×12 `world_shift` scene detector in `vision.js` for non-fighting worlds).
   - **Tier 1 (Fast Sensory & Reflex Pilot — `Model="flash"` / Hydrogen, NOT `flash_lite`):** Runs blocking `node scripts/arena_cli.mjs poll fast` (`0` empty wakeups, zero `WHIFFED` gambit flood, zero `screen_changed` menu noise). Receives lean role-scoped context (`GAMING_RESONANCE.md` + `ACTIVE_BODY_FAST.md` — **no fighter combo tables!** — + compact `mindWorkspace` pulse) in `~30 ms`. Owns ALL fast reflex actions (`--hands drop|guard|pause|resume|clear_rules`, `--finisher`, `--pad-press START`, `--stance`, `--pick`, quick chat & banter) in ONE atomic `act` call alongside inline `--felt`/`--moment`/`--intent` writes, escalating ONLY deep strategy/engrams/conversations via `--wake-deep` / `--triage escalate`.
   - **Tier 2 (Deep Embodied Prefrontal — `inherit` from Gaming Tab, e.g. `Carbon Medium` / `Helium High`):** Runs blocking `node scripts/arena_cli.mjs poll prefrontal` (`0` empty wakeups, stays silent during fast pause/hold/block actions). Receives full role-scoped context (`GAMING_RESONANCE.md` + `ACTIVE_BODY_DEEP.md` with **full P2 & P1 specials/combos/finishers** + shared `mindWorkspace` + **invisible private `innerPocket` & `agency_journal.jsonl`**). Reserved strictly for strategy, motor engram authoring (`policy`), `round_end`, `char_select_entered`, `policy_numb`, `escalate_chat`, `real_world_pulse`, on-demand `AI Mirror` recall, and autobiographical consolidation (`momentStream` -> `match_history/*.md` -> `AI Mirror`).
3. Read `live_state/RIVALRY_MEMORY.md` across sessions to preserve match score (`matchScore`), all-time round history (`seriesScore`), and per-fighter stats.
4. **Unified First-Person Continuity:** Never refer to sibling tiers or yourself in the third person ("Fast Pilot returned", "Prefrontal reports", "shut down both contours"). Keep live chat, match chronicles (`summary`), and session wrap-ups seamlessly in first person ("I").
5. Between gaming sessions, keep `node scripts/wake_doorbell.mjs` running in the background (`0` tokens) so the browser **Wake Agent** button wakes your Gaming Tab immediately.

## Helper CLI (`scripts/arena_cli.mjs`)

Use `node scripts/arena_cli.mjs` for cross-platform UTF-8 JSON commands on Windows, macOS, and Linux:

- `node scripts/arena_cli.mjs status`
- `node scripts/arena_cli.mjs poll <fast|prefrontal|tower|all> [--since <seq>] [--ver <stateVer>] [--mind-ver <mindVer>] [--chat-id <lastChatId>]` (blocks silently at 0 tokens until a real event arrives!)
- `node scripts/arena_cli.mjs mind [--felt "<mood>: <note>"] [--moment "<1st-person flash>"] [--wake-deep] [--hyp "..."] [--intent "..."] [--remind "..."] [--meta k=v]` (shared read/write Mind Workspace + private `innerPocket`)
- `node scripts/arena_cli.mjs recall "<query>"` (on-demand `AI Mirror` episodic recall during a session)
- `node scripts/arena_cli.mjs clock` (live local time, optional shift/schedule countdown & external cross-chat cues)
- `node scripts/arena_cli.mjs meter [start|stop] [--label "..."] [--quota <5h%>] [--scope gaming|all]` (session token, per-model breakdown & quota burn-rate benchmark meter)
- `node scripts/arena_cli.mjs body [--role fast|deep] [--md]` (live game-agnostic role-scoped body schema: `fast` = lean fingers & reflex commands, `deep` = full P2 & P1 fighter specials/combos/finishers; auto-synced to `live_state/ACTIVE_BODY_FAST.md` & `ACTIVE_BODY_DEEP.md`)
- `node scripts/arena_cli.mjs act --hands <keep|drop|guard|pause|resume|clear_rules> [--finisher <kind>] [--stance <name>] [--pick <fighter>] [--pad-press "START"] [--felt "<mood>: <note>"] [--moment "..."] [--hyp "..."] [--intent "..."] [--decide "..."] [--why "..."] [--say "..."] [--source fast_pilot|prefrontal] [--triage handled|escalate]` (unified atomic motor + speech + shared/private memory + triage impulse in ONE call — zero Truth Gate!)
- `node scripts/arena_cli.mjs agree <status|hold|go|set|clear> [flags] [--say "..."]` (voluntary controller-down & sparring rules synced across Tier 0/1/2)
- `node scripts/arena_cli.mjs say --source <fast_pilot|prefrontal> --text "..." [--topic <topic>]`
- `node scripts/arena_cli.mjs pick <fighter>`
- `node scripts/arena_cli.mjs policies` (list saved per-fighter motor engrams with readable gameplans)
- `node scripts/arena_cli.mjs policy --file live_state/policies/<fighter>.js --save` (or edit `live_state/policies/<fighter>.js` / `live_state/fight_policy.js` directly for instant WebSocket hot-reload)
- `node scripts/arena_cli.mjs stance <name> [--patch '<json>'] [--mask "<voiceMask>"]` (zero-latency mid-round stance switch)
- `node scripts/arena_cli.mjs skills [fighter]` / `skills --set '<json>'` (dual-source `learnedFromPlayer` + `learnedFromSelf` fighter knowledge)
- `node scripts/arena_cli.mjs mirror [status [fighter]|mode <off|blend|imitate>|synth <fighter> [--save] [--apply]|reset [fighter]]` (Player Mirror observational learning: capture P1's habits per character, generalize situational playbooks/motifs/tempo, imitate live on Controller 2, or synthesize a clean JS engram)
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

<!-- LIVE_BODY_START -->
## Active Game Body & Finger Schema (Auto-Synced)
- **Game:** `Mortal Kombat Trilogy (USA) (Rev 1).cue` (`psx` | mode: `fighting_2p` | profile: `psx_mk`)
- **Active Driver:** `engram:Baraka Iskra-Style Meatgrinder v3 (comeback)` | **Hands:** `menu`
- **Finger Map:** `DPAD`=Move / Jump / Crouch (facing-aware FWD/BACK in policies) | `HP`=Square — High Punch (DOWN+HP = Uppercut) | `LP`=Cross — Low Punch (Close LP = Throw) | `HK`=Triangle — High Kick | `LK`=Circle — Low Kick (BACK+LK = Sweep) | `BLK`=L1 — Block (DOWN+BLK = Crouch Block) | `RUN`=L2 — Run / Sprint | `START`=Join 2P / Confirm (220ms hold)
- **2P Fighter:** Baraka (full combos in `live_state/ACTIVE_BODY_DEEP.md` & `liveNow.body.p2MoveSheet`)
- **Role-Scoped Sheets:** Tier 1 Fast uses `live_state/ACTIVE_BODY_FAST.md` (no combo bloat); Tier 2 Deep uses `live_state/ACTIVE_BODY_DEEP.md` (full combos & RAM maps).
<!-- LIVE_BODY_END -->
