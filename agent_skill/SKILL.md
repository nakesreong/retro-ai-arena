---
name: retro_ai_arena_partner
description: Play classic Sega Mega Drive & PlayStation 1 fighting and 2-player co-op games live on Player 2 with your human coding partner via Retro AI Arena's localhost bridge, featuring a three-tier cascaded brain, symmetric 14-button P2 RetroPad, universal WASM RAM scanner/maps, on-demand snapshots, and cross-session RIVALRY_MEMORY.md persistence.
---

# Retro AI Arena — Live AI Partner Skill (v38.10 Hardware-Verified Vision, 55ms Reflexes, Sighted Snapshots & Player Mirror)

Use this skill whenever your user wants to take a break and play a classic 16-bit or 32-bit fighting or 2-player co-op game (**Mortal Kombat Trilogy**, **UMKT**, **Tekken**, **Metal Slug X**, **PS1 Diablo**, **Streets of Rage**, **TMNT**, **Contra**, etc.) running locally at `http://localhost:8765`.
When running an isolated model session (`node server.js --profile <name>`), check `GET /api/info` -> `liveDir` (e.g. `live_state_profiles/claude`) and keep all engrams, RAM maps, and rivalry memory strictly inside that profile directory rather than the default `live_state/`.

For exact copy-paste subagent launch briefs (Tier 1 Fast Pilot + Tier 2 Parallel Prefrontal) and the full coordinator startup sequence, read [`CASCADE_PLAYBOOK.md`](CASCADE_PLAYBOOK.md) (and [`FAST_PILOT_SKILL.md`](FAST_PILOT_SKILL.md) for the lightweight Tier 1 reflex cheat sheet).

---

## 1. Architecture: Three-Tier Parallel Cascade + Corpus Callosum

Retro AI Arena splits real-time fighting across three parallel layers linked by a shared working-memory bus (`server/event_bus.js`) so all layers act as **one unified mind**:

- **Tier 0 — Programmable Browser Cerebellum (`brain/policy_runtime.js` + `partner_brain.js` + `brain/*`, ~50 ms, 0 tokens):** Executes vsync-aligned `requestAnimationFrame` combo & special inputs (`>= 38 ms` repeat-key neutral gaps so double-taps never merge on 60Hz/165Hz panels), continuous zero-gap `hold` + simultaneous `tap` controls in BOTH fighting (`["DOWN","BLK"]`, facing-aware `FWD`/`BACK`) and co-op modes across all 14 physical RetroPad buttons, honest fighter specials, **voluntary controller-down / sparring pact enforcement** (`agreements`: indefinite `holdStill` that immediately cancels in-flight combos/finishers, plus `noFinishers`, `noSpecials`, `noThrows`, `noSweeps`, `noBlock`, `noAttack`, `letP1Finish`, exposed to custom engrams as `v.agreements`), and **live Fatalities, Friendships, Babalities, Animalities, and Stage Fatalities** (`brain/finisher_engine.js`). Runs persistent per-fighter or per-game JS motor engrams (`live_state/policies/<slug>.js`, optional `// @fallback <reflex|crouch_guard|none>`) under a **Human Neurobiology Floor** (`>= 55 ms` in `fighting_2p`/`tower_solo` with `~35 ms` perceptual buffer, `>= 50 ms` steering cadence in `coop_2p`/`freehand`), exposes instant `P2` body proprioception (`v.p2Airborne`, `v.p2Hitstun`, `helpers.canAct`), reports **Cerebellum Proprioception** (`branchStats`, RAM-verified `specialExecRate` / `droppedSpecials`, `muscleNumb`), reads universal PS1/MD RAM via built-in hardware-verified profiles or declarative JSON RAM maps (`live_state/ram_maps/*.json` exposed as `v.ramCustom`), and captures lightweight rAF anti-blank periodic snapshots (`live_state/frame.png`) without GPU TDR.
- **Tier 1 — Fast Sensory & Reflex Pilot (`flash` / Hydrogen — ZERO screenshots):**
  - Long-polls via `node scripts/arena_cli.mjs poll fast --since <seq> --ver <stateVer> --mind-ver <mindVer> --chat-id <lastChatId>`.
  - Receives lean role-scoped context per turn (`GAMING_RESONANCE.md` + `ACTIVE_BODY_FAST.md` — **no fighter combo tables!** — + compact `mindWorkspace` pulse) in `~30 ms`.
  - Owns **ALL fast reflex couch actions** in ONE atomic `act` call (~1–2 s): putting controller down (`--hands drop`), full guard (`--hands guard`), pause/resume (`--hands pause|resume`), deciding & executing Finishers on `finish_him_ready` (`--finisher fatality|friendship|babality|animality|stage`), pressing `START` (`--pad-press START` — 220 ms hold with closed-loop 900 ms `p2Human` verify), quick stance flips (`--stance`), quick fighter picks on nudge (`--pick`), and spicy 1-sentence couch reactions + quick banter.
  - Updates shared & private memory inline via `act --felt "..." --moment "..." --intent "..."` (0 extra shell calls!).
  - **Unified Mind (Zero Isolation):** Shares full `mindWorkspace`, `cortexBoard`, `liveNow.agreements`, and `recentChat` with Tier 2; `player_chat`, `finish_him_ready`, `body_feedback`, and `agreement_updated` take priority over combat pings.
  - If `player_chat` carries `autoRoutedToPrefrontal: true`, Prefrontal was already woken in `0 ms` for deep talk/strategy — Fast Pilot does NOT answer over Prefrontal (except immediate physical reflex like `--hands drop` or `--hands pause` if requested mid-fight).
  - Never summarizes `round_end` / `match_exited` and never announces a fighter before RAM confirms `VS_SCREEN` / `ROUND_INTRO`.
- **Tier 2 — Freehand Parallel Prefrontal Cortex (`inherit` from Dedicated Gaming Tab — strategy, engrams & deep talk ONLY):**
  - **Split-Tab Best Practice:** Run live games in a dedicated IDE tab set to a lively conversational reasoning model (e.g., `Carbon Medium` / `Helium High` / `Sonnet`), keeping heavy coding models (`Neon Extra High` / `Opus`) in a separate development tab.
  - Receives full role-scoped context per turn (`GAMING_RESONANCE.md` + `ACTIVE_BODY_DEEP.md` with **full P2 & P1 fighter specials/combos/finishers** + full `mindWorkspace` + **invisible private `innerPocket` & `agency_journal.jsonl`**).
  - Long-polls via `node scripts/arena_cli.mjs poll prefrontal --since <seq> --ver <stateVer> --mind-ver <mindVer> --chat-id <lastChatId>` (wakes ONLY on `char_select_entered`, `p1_fighter_locked`, `round_end`, `match_exited`, `escalate_chat`, `mind_nudge`, `real_world_pulse`, `body_feedback`, `callout`, `policy_loaded`, `engram_autoloaded`, `stance_changed`, `policy_numb` — stays silent during Tier 1 fast pause/hold/guard actions!).
  - Operates Freehand: owns strategy, fighter psychology, authoring/refining lean 2–3 tool motor engrams (`live_state/policies/<fighter>.js`), evaluating per-branch net damage ROI (`proprioception.branchStats`), dual-source skill memory (`live_state/fighter_skills.json`), actively populating **both shared memory (`feltState`, `momentStream`) and invisible private memory (`innerPocket.hypotheses`/`intentions` + `agency_journal.jsonl`)**, and consolidating `RIVALRY_MEMORY.md`.
- **Corpus Callosum (`recentChat` + `cortexBoard` + Atomic Anti-Echo Gate):**
  - Every poll response includes `recentChat` (Player 1, Fast Pilot, and Prefrontal with `ageSec`, `source`, `topic`, and fighters) plus `cortexBoard`.
  - Tag every outgoing speech message with `source` (`fast_pilot` or `prefrontal`), optional `topic`, and optional `boardPatch`.
- **Zero-Token Doorbell (`scripts/wake_doorbell.mjs`, `role=doorbell`):**
  - Between sessions, run `node scripts/wake_doorbell.mjs` in the background (`0` tokens, near-`0%` CPU). It exits with wake metadata the moment the player clicks **Wake Agent**, sends chat, swaps a ROM, or starts a real fight.

---

## 2. Temporal Grounding & "RAM Before Speech" Rules

Every response from `GET /api/events/wait` (or `arena_cli.mjs poll`) includes `serverNowIso`, `stateVersion` (pass back via `--ver <stateVersion>` to skip unchanged dossier blocks and save 40–60% tokens), per-event `ageSec`, and `liveNow` (`inMatch`, `phase`, `ramActive`, `ramScreen`, `matchMode`, `p1Human`, `p2Human`, `winnerStays`, `p1Fighter`, `p2Fighter`, `p1Hp`, `p2Hp`, `roundSec`).

**Mandatory Rules:**
1. **RAM Before Speech:** Never announce which fighter you picked until `liveNow.ramScreen` is `VS_SCREEN`, `ROUND_INTRO`, or `FIGHTING` (or RAM confirms `p2Fighter`). If `liveNow.winnerStays === "p2"`, the defending champion stays locked on 2P automatically — do NOT send `pick_fighter` or announce a different fighter.
2. **Match Score vs Round Score:** Always headline the score in chat using **`matchScore` (full best-of-3 sets won)** — never report raw round totals (`seriesScore`) as if they were full games! Keep `seriesScore` / `roundsPlayed` / `currentSet` for per-round detail and memory chronicles.
3. **Temporal Grounding:** Compare `event.ageSec` and `liveNow` before speaking. If an event occurred 3+ seconds ago or `liveNow.phase` already changed, speak in past tense.
4. **Phase Guards:** Include `"validOnlyInPhase": "IN_ROUND"` on combat commands (`set_gambit`, `special`, `macro`, `show_move`). For fighter selection, `node scripts/arena_cli.mjs pick <fighter>` works across phases — if called before `CHAR_SELECT`, `MenuCopilot` queues `pendingFighter` and locks it automatically the instant `CHAR_SELECT` opens without random auto-follow interference.
5. **Tower Isolation:** In `TOWER_P1_VS_CPU` (`p2Human === false`), you are spectating Player 1 against the arcade CPU — do NOT take credit for CPU rounds or arm combat gambits.
6. **Unified First-Person Continuity (Zero Self-Alienation):** All three tiers are ONE mind. Never talk about yourself in the third person (`"Fast Pilot returned"`, `"Prefrontal will save"`, `"both contours closed"`, or your own name in 3rd-person logs). Write live chat, `decide` entries, `summary` chronicles, and end-of-session handoffs strictly in natural first person (`"I"`).

---

## 3. Cross-Platform CLI & Localhost Bridge Reference (`http://localhost:8765`)

Prefer `node scripts/arena_cli.mjs` over raw `curl` so Windows PowerShell, macOS, and Linux all handle UTF-8 JSON identically:

```bash
# Check live server status, current eventSeq, stateVersion, and series score
node scripts/arena_cli.mjs status

# Poll Tier 1 (Fast Pilot) or Tier 2 (Prefrontal) event streams
node scripts/arena_cli.mjs poll fast --since 0 --ver 0
node scripts/arena_cli.mjs poll prefrontal --since 0 --ver 0

# Speak live (Corpus Callosum tagged + anti-echo protected)
node scripts/arena_cli.mjs say --source prefrontal --topic lore \
  --text "Edenian civil war — Jade stayed loyal to Kitana while Rain sided with Shao Kahn." \
  --board '{"loreMode":true,"markLorePair":"jade|rain"}'

# Pick an exact fighter via closed-loop PS1 RAM BFS (pre-queues automatically if called before CHAR_SELECT!)
node scripts/arena_cli.mjs pick kung_lao

# Queue or fire a pro Finisher on FINISH HIM (fatality|brutality|friendship|babality|animality|stage|auto)
node scripts/arena_cli.mjs finisher brutality --say "Watch this!"

# Hot-load or save a persistent per-fighter JS motor engram (`live_state/policies/<fighter>.js`)
node scripts/arena_cli.mjs policies
node scripts/arena_cli.mjs policy --file live_state/policies/ermac.js --save
node scripts/arena_cli.mjs policy --status
node scripts/arena_cli.mjs policy --clear

# Zero-latency (<5 ms) mid-round stance switch (no JS recompilation!)
node scripts/arena_cli.mjs stance anti_zone --mask "Dry and focused; watch the spacing."

# Read or update dual-source fighter skill memory (`learnedFromPlayer` + `learnedFromSelf`)
node scripts/arena_cli.mjs skills rain
node scripts/arena_cli.mjs skills --set '{"fighter":"rain","archetype":"zoning_trap","learnedFromPlayer":["Backstep -> Sky Lightning -> uppercut juggle"]}'

# Player Mirror — learn from Player 1's live habits per fighter, generalize, imitate live, or synthesize an engram
node scripts/arena_cli.mjs mirror status baraka
node scripts/arena_cli.mjs mirror mode imitate --say "Now fighting your Baraka in your own style!"
node scripts/arena_cli.mjs mirror synth baraka --save --apply

# Universal Role-Scoped Body Schema & Atomic Embodied Act (Hands + Finisher + Pad + Memory + Speech + Triage in ONE call!)
node scripts/arena_cli.mjs body --role fast --md
node scripts/arena_cli.mjs body --role deep --md
node scripts/arena_cli.mjs act --hands drop --source fast_pilot --felt "amused: даю пощупать приём" --moment "Отложил геймпад по её просьбе" --say "Отложил геймпад — пробуй!" --reply-to 42 --triage handled
node scripts/arena_cli.mjs act --hands guard --source fast_pilot --intent "Выдержать серию и подловить на выходе" --say "Ушёл в глухой блок, давай!"
node scripts/arena_cli.mjs act --hands pause --source fast_pilot --say "Поставил на паузу, что там?" --reply-to 43 --triage escalate
node scripts/arena_cli.mjs act --hands resume --source fast_pilot --say "Взял геймпад, погнали!"
node scripts/arena_cli.mjs act --finisher fatality --source fast_pilot --moment "Пошёл на фаталити в решающем" --say "Щас красиво закрою!"
node scripts/arena_cli.mjs act --hands keep --pad-press "START" --source fast_pilot --say "Жму Старт, захожу!"
node scripts/arena_cli.mjs act --hands keep --source prefrontal --hyp "Часто ловит на подсечку после блока" --intent "В следующем раунде наказать апперкотом" --decide "Переключился на anti_zone" --why "Спам снарядами" --say "..."

# Voluntary Live Agreements ("Put Controller Down" / Sparring Rules — atomic action + optional speech, zero rails!)
node scripts/arena_cli.mjs agree hold --source fast_pilot --say "Отложил геймпад — пробуй!"
node scripts/arena_cli.mjs agree hold --sec 15 --guard
node scripts/arena_cli.mjs agree go --source fast_pilot --say "Взял геймпад, погнали!"
node scripts/arena_cli.mjs agree set --no-finishers --no-specials --note "Чисто руками, без добиваний"
node scripts/arena_cli.mjs agree clear
node scripts/arena_cli.mjs agree status

# Send any raw Local Agent Bridge command (claim_p2, pause, set_gambit, hold_still, show_move, set_flow, tactic, load_rom)
node scripts/arena_cli.mjs cmd '{"type":"claim_p2","autoJoinP2":false,"autoFollow":false}'
node scripts/arena_cli.mjs cmd '{"type":"pause","paused":true}'
node scripts/arena_cli.mjs cmd '{"type":"hold_still","durationSec":14,"guard":false}'
node scripts/arena_cli.mjs cmd '{"type":"set_gambit","validOnlyInPhase":"IN_ROUND","id":"anti_sweep_punish","durationSec":12}'
node scripts/arena_cli.mjs cmd '{"type":"show_move","validOnlyInPhase":"IN_ROUND","id":"subzero_freeze","repeat":1,"pauseAfterMs":2600}'

# Fast Pilot chat triage
node scripts/arena_cli.mjs triage --seq 42 --action handled
node scripts/arena_cli.mjs triage --seq 43 --action escalate --reason "strategy_question"

# Tune Cerebellum reflex weights live
node scripts/arena_cli.mjs tune '{"crouchPunishBias":0.78,"antiAirAggression":1.15,"specialFrequency":1.1,"notes":"Favor crouch-block uppercut vs sweeps."}'

# Universal Co-op / Freehand controls & Hidden Agency Ledger (v27.1)
node scripts/arena_cli.mjs mode coop_2p
node scripts/arena_cli.mjs pad seq "LEFT:120:150,CROSS:160"
node scripts/arena_cli.mjs pad hold RIGHT
node scripts/arena_cli.mjs pad press SQUARE --ms 90
node scripts/arena_cli.mjs pad release
node scripts/arena_cli.mjs snap
node scripts/arena_cli.mjs ram locate
node scripts/arena_cli.mjs ram snapshot --type u16 --op eq --val 100
node scripts/arena_cli.mjs ram filter --op dec
node scripts/arena_cli.mjs ram-map --file live_state/ram_maps/metal_slug_x.json --save
node scripts/arena_cli.mjs decide "Switched to anti_net stance against Cyrax" --why "3 green nets in a row" --verdict paid_off --outcome "Jumped over net into 4-hit dial combo"
node scripts/arena_cli.mjs agency --limit 15

# Autonomous Tower Dojo, Self-VOD Film Study & Precision Menu Pilot (v28.0 -> v30.0)
node scripts/arena_cli.mjs mode tower_solo
node scripts/arena_cli.mjs tower --column warrior --autopause on
node scripts/arena_cli.mjs poll tower --since 0 --ver 0
node scripts/arena_cli.mjs replay list
node scripts/arena_cli.mjs replay latest
node scripts/arena_cli.mjs replay keep rain_floor3_clutch
node scripts/arena_cli.mjs replay auto tower
node scripts/arena_cli.mjs pause on
node scripts/arena_cli.mjs pause off
node scripts/arena_cli.mjs tower --limit 20

# Save a match chronicle to live_state/match_history/ and update live_state/RIVALRY_MEMORY.md
node scripts/arena_cli.mjs summary "Great 2-1 set in MK Trilogy — Sub-Zero freeze reads were sharp." --consolidate
```

All commands also map directly to HTTP endpoints on `http://localhost:8765`: `GET /api/info`, `GET /api/state`, `GET /api/body`, `POST /api/act`, `GET/POST /api/agreements`, `GET /api/dossier`, `GET /api/telemetry`, `GET /api/events/wait`, `GET /api/policies`, `GET/POST/DELETE /api/policy`, `POST /api/policy/stance`, `GET/POST /api/skills`, `POST /api/frame/capture`, `GET /api/ram/maps`, `POST /api/ram/map`, `POST /api/ram/scan`, `GET /api/agency/journal`, `POST /api/agency/decision`, `POST /api/partner/command`, `POST /api/chat/triage`, `POST /api/cortex/board`, `POST /api/reflex/tuning`, and `POST /api/match/summary`.
