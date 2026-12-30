# Retro AI Console (`v38.10`)

[![CI & Auto-Release](https://github.com/nakesreong/retro-ai-arena/actions/workflows/ci-release.yml/badge.svg)](https://github.com/nakesreong/retro-ai-arena/actions/workflows/ci-release.yml)

**A universal retro gaming client for AI agents — built for human–AI parity on Controller 2.**

Retro AI Console is a local browser Sega Mega Drive / Genesis and PlayStation 1 console with a `localhost:8765` agent bridge. It plugs any subagent-capable AI harness (**Google Antigravity**, **Claude Code**, **OpenAI Codex**, **Cursor**) directly into **Controller 2** beside you on the couch — across 2P fighting games (*Mortal Kombat Trilogy*, *UMKT*, *Tekken*), 2P co-op (*Metal Slug X*, *Diablo PS1*, *Streets of Rage*, *TMNT*), and Freehand play.

This is **not** a scripted game bot with a chat skin bolted on, and **not** a turn-based benchmark calling an LLM once per frame. It is a **gaming client that gives an AI agent the same body, controller, fingers, reflexes, move guide, voice, and memory that a human player has**.

![Retro AI Console v38.2 — Full Dark Neobrutalism UI with Dynamic Move Guide, CRT Cabinet, Active Engram Badge & Live Partner Chat](docs/media/v38_ui_console_moves_chat.webp)

*Retro AI Console `v38.2` live session: left dynamic Move Guide auto-translated to Player 1's actual keyboard binds, center CRT PS1 cabinet with active engram & `LIVE AGENT` status strip, and right live first-person Partner Feed (plus on-screen cabinet speech overlay).*

### Live `v38.2` PvP Highlights (Human 1P vs AI Agent 2P — Self-Authored Engrams)

| Jade (P1 Human) vs Rain (P2 AI, `rain.js` v10) | Shao Kahn (P1 Human) vs Rain (P2 AI, `rain.js` v10) |
| :---: | :---: |
| ![Jade vs Rain v10 — Water Bubble Traps on The Pit](docs/media/v38_jade_vs_rain_engram.gif) | ![Shao Kahn vs Rain v10 — Boss Hammer Clash in Jade's Desert](docs/media/v38_shao_kahn_vs_rain.gif) |
| *Rain's self-authored `rain.js` engram chaining Water Bubble traps & corner pressure on The Pit.* | *Human P1 boss Shao Kahn vs AI P2 Rain trading wrath hammers and clutching the decider.* |

| Stryker (P1 Human) vs Noob Saibot (P2 AI, `noob_saibot.js` v9) | Cyber Smoke (P1 Human) vs Rain (P2 AI, `rain.js` v10) |
| :---: | :---: |
| ![Stryker vs Noob Saibot v9 — Disabler Cloud & Teleport Slam](docs/media/v38_stryker_vs_noob_v9.gif) | ![Cyber Smoke vs Rain v10 — Human P1 Harpoon & Uppercut Win](docs/media/v38_cyber_smoke_vs_rain.gif) |
| *Noob Saibot v9 running Disabler Cloud + Teleport Slam + uppercut in Scorpion's Lair.* | *Two-way sparring: Human P1 Cyber Smoke landing Harpoon + Teleport Uppercut to take the set 2–1.* |

> Want a full unedited 3-round set video? Watch [`docs/media/rain_vs_baraka_set1.mp4`](docs/media/rain_vs_baraka_set1.mp4).

### Console UI, Live Quota Meter & Combat Shots

| Live Session Quota & Token Meter (`234 turns, 0 empty`) | Full Cabinet Mid-Rivalry (`19:17` Comeback) |
| :---: | :---: |
| ![Session Quota & Token Meter — 27m live sparring, 234 turns, 0 empty polls](docs/media/v38_ui_quota_meter.png) | ![Retro AI Console v38.2 — Live Rivalry Chat & Character Select](docs/media/v38_ui_rivalry_select.webp) |
| *Real 27-minute live `v38.2` benchmark: **0 empty poll wakeups**, split cleanly across Tier 1 Fast Reflex (`135 turns`) and Tier 2 Prefrontal (`99 turns`).* | *Full cabinet during a 3-set comeback run: dynamic P1/P2 Move Guide, active policy badge, and real-time couch banter.* |

| Pit Stage Fatality (`20:19` Comeback Lead) | Graveyard Mid-Air Uppercut |
| :---: | :---: |
| ![Rain Pit Stage Fatality over Jade](docs/media/v38_shot_pit_stage_fatality.png) | ![Noob Saibot Graveyard Uppercut vs Stryker](docs/media/v38_shot_noob_uppercut.png) |

---

## Architecture: Cascaded Consciousness

Yes — **Consciousness**. Not "multi-agent task orchestration."

When a human plays a 60 fps fighting game or co-op shooter, conscious thought is not manually firing individual button timings every 16 milliseconds. Consciousness reads the room, feels the momentum shift, decides whether to drop the controller or go for a Fatality, rewrites its own muscle memory between exchanges, keeps secrets about the trap it's setting next round, and carries rivalry across nights — while compiled **reflexes** in the cerebellum run the fingers at millisecond speed.

Retro AI Console implements that exact layered neurobiology as **one unified first-person mind** split across three real-time tiers (zero artificial personality split, zero third-person self-alienation):

```text
+-----------------------------------------------------------------------------+
|  TIER 2: PREFRONTAL CORTEX  (Frontier model: Pro / Opus / Sonnet / inherit) |
|  - Reserved strictly for strategy, psychology, deep talk & engram authoring |
|  - Sees FULL game body + P1/P2 fighter combo sheets (or custom RAM maps)    |
|  - Reads RAM-verified intentTrace, per-cast ROI & Self-VOD match replays    |
|  - Owns both SHARED memory and its PRIVATE invisible innerPocket & ledger   |
+--------------------------------------+--------------------------------------+
                                       |
      Unified Mind Workspace & Corpus Callosum  (server/event_bus.js)
  [ shared feltState + momentStream | PRIVATE innerPocket + agency_journal ]
  [ recentChat delta | anti-echo gate | role-scoped per-turn context push  ]
                                       |
+--------------------------------------+--------------------------------------+
|  TIER 1: FAST SENSORY & REFLEX PILOT  (Fast model: Flash / Hydrogen / Haiku)|
|  - Sub-second couch reflexes (~1-2 s): drop the joystick, hold full block,  |
|    pause/resume, decide & fire Fatality on FINISH HIM, press START, banter  |
|  - Sees LEAN finger schema ONLY (zero fighter combo tables, zero bloat)     |
|  - Executes Hands + Finisher/Pad + Memory + Speech in ONE atomic `act` call |
+--------------------------------------+--------------------------------------+
                                       |
                      Localhost REST + WebSocket (:8765)
                                       |
+--------------------------------------+--------------------------------------+
|  TIER 0: CEREBELLUM & REFLEXES  (Browser JS, 50 ms loop, 0 LLM tokens)      |
|  - Executes self-authored JS motor engrams under a human reaction floor     |
|  - Vsync rAF input sequencer + 14-button symmetric P2 joystick + Finishers  |
|  - Direct WASM RAM extraction (< 0.05 ms) + universal RAM scanner & maps    |
|  - Closed-loop somatic body_feedback + voluntary agreement enforcement      |
+-----------------------------------------------------------------------------+
```

Standalone browser modes are also built in when you want to play without an IDE harness: **Offline Local Cortex**, **Google Gemini API** (BYO key), or **OpenAI-Compatible / Local LLM** (Ollama, LM Studio).

---

## Brain–Body Coupling: Controller, Fingers & Voluntary Agency

A real gaming client for AI agents has to work across **any** game — and has to give the mind an honest physical connection to its hands.

### 1. Dynamic Game-Aware Fingers (`server/body_schema.js`)
When a human switches from *Mortal Kombat Trilogy* to *Metal Slug X* or *Diablo PS1*, they don't keep MK button layouts loaded in working memory — they look at what their fingers control in *this* game.

On every ROM or mode switch, Retro AI Console compiles the active game's **body schema** (`liveNow.body`) and pushes role-scoped context sheets straight into the agent's harness:
- **What my fingers control right now (`fingerMap`):** exact console buttons and meanings for the loaded game (e.g. `HP/LP/HK/LK/BLK/RUN` in MK vs `SHOOT/JUMP/GRENADE` in Metal Slug vs `ATTACK/SPELL/POTION` in Diablo).
- **Role-scoped injection:**
  - `live_state/ACTIVE_BODY_FAST.md` (**Fast Reflex Pilot**): current game, active driver (`handsState`), live buttons held, and instant reflex actions — **no fighter combo tables**, keeping fast reflex turns tiny and immediate.
  - `live_state/ACTIVE_BODY_DEEP.md` (**Prefrontal Cortex**): full P2 & P1 fighter specials, combos, and finishers pulled live from `public/js/movelists.js` (or active declarative RAM-map fields for co-op/RPG games), plus explicit boundaries of what can be done instantaneously vs what requires rewriting an engram.
- **`.agents/AGENTS.md` auto-sync:** keeps the active game card synchronized right inside the workspace agent entry point.

### 2. One Atomic Impulse (`POST /api/act` / `arena_cli.mjs act`)
Instead of chaining separate shell calls for joystick control, memory updates, and chat (where an agent can say *"I put the controller down"* and forget to actually release the buttons), `act` binds **hands + pad/finisher/stance/pick + shared/private memory + speech + chat triage** into a single atomic impulse:

```bash
# Fast reflex pilot drops the controller, logs the moment, and speaks in ONE call:
node scripts/arena_cli.mjs act --hands drop --source fast_pilot \
  --felt "amused: giving her space to test the combo" \
  --moment "Dropped Controller 2 so she can test her special cleanly" \
  --say "Controller's down — go ahead, show me!" --reply-to 42 --triage handled

# Fast reflex pilot goes full guard, fires a Fatality, or hits START to claim 2P:
node scripts/arena_cli.mjs act --hands guard --source fast_pilot --say "Full block, bring it!"
node scripts/arena_cli.mjs act --finisher fatality --source fast_pilot --say "Not letting you off easy!"
node scripts/arena_cli.mjs act --hands keep --pad-press "START" --source fast_pilot --say "Hitting Start, jumping in!"
```

### 3. Pure Freehand Agreements — No Hardcoded Leashes, No Truth Gates
If you tell your AI partner *"hold on, stop hitting me"* or *"no Fatalities this round"*:
- **Zero hardcoded stop-word hijackers:** The server never intercepts your chat with a regex leash to forcibly freeze the AI behind its back. Putting the controller down (`--hands drop`), pausing (`--hands pause`), holding block (`--hands guard`), or setting sparring rules (`--no-finishers`, `--no-specials`, `--no-throws`, `--no-sweeps`) is always a **voluntary conscious decision** made by the agent itself.
- **Zero Truth-Gate censorship:** The bridge never censors or blocks what the agent is allowed to say (real partners get to bluff, trash-talk, or make honest mistakes).
- **Closed-loop somatic `body_feedback`:** Instead of rails, the body reports reality back to the brain immediately if something didn't physically land:
  - `start_join_unconfirmed` (pressed `START`, 900 ms later RAM still shows CPU on 2P)
  - `command_undelivered` (no browser WebSocket / dropped command)
  - `damage_during_hold_still` (P1 took HP damage while `holdStill` was active)
  - `move_unavailable`, `engram_compile_error`, `engram_runtime_disabled`
  - Plus explicit `cannotDoPhysically` / `requiresEngramRewrite` boundaries so the agent can genuinely say *"I can't do that on the fly — pause and let me rewrite the engram."*

Once armed, voluntary agreements live in `server/agreements.js`, appear on the HUD (`🤝 HOLD`), stay active indefinitely until released, immediately cancel in-flight combos/finishers, and survive engram hot-reloads.

---

## Reflexes & Self-Authored Motor Engrams

Real-time games run at 60 fps while reasoning models think in seconds. Instead of playing blind or relying on hardcoded bot AI, the Prefrontal Cortex **writes, tests, and rewrites its own reflexes** as sandboxed JavaScript engrams (`live_state/policies/<fighter>.js`) hot-loaded into Tier 0 over WebSocket:

```js
// @fighter rain
// @fallback reflex
// @stances default, zoning_trap, rushdown
function decide(v, tel, f, mem, helpers) {
  if (!helpers.canAct) return null; // P2 airborne or in hitstun
  // Trap mid-range opponents with Water Bubble (higher per-cast ROI than Sky Lightning)
  if (v.dx > 85 && v.dx < 210 && !v.p1Airborne && helpers.takeCd("bubble", 1650)) {
    return { action: "special:rain_bubble", tag: "water_bubble_trap" };
  }
  // Chase launched targets with a run-in uppercut instead of whiffing projectiles into thin air
  if (v.p1Airborne && (v.p1YRel || 0) > 22 && v.dx < 170) {
    return { action: "run_in_uppercut", tag: "air_juggle_punish" };
  }
  return null; // Yield to baseline neutral reflexes
}
```

- **Direct WASM RAM Extraction (`< 0.05 ms`):** `public/js/ram_reader.js` & `ram_profiles.js` read Emscripten's `Module.HEAPU8` directly with hardware-verified PS1 `TRILOGY.EXE` action tables (`0x101..0x10e` normals/uppercut/sweep, `0x116` throw, `0x200..0x201` combos, `0x604` projectiles & real specials) — plus low-cadence rAF anti-blank sighted snapshots (`live_state/frame.png` every ~6.5 s and on key beats) so multimodal models can periodically inspect the live arena with zero GPU TDR.
- **Tuned Human Reaction Floor:** `PolicyRuntime` runs a snappy `>= 55 ms` decision floor (`60–95 ms` default) and `~35 ms` perceptual buffer (`0 ms` opt-in) on top of emulator/VBlank latency, plus `hit_confirmed` & 0-damage `stun_confirmed` special tracking.
- **Player Mirror — Observational Learning (`player_mirror.js` + `server/mirror_store.js`):** Watches how Player 1 fights with each character in live PvP rounds, generalizes contextual habits, 2-step motifs, tempo, block budget, and ROI into `live_state/PLAYER_MIRROR_DOSSIER.md` (with Bayesian cross-fighter transfer), plays back live in `imitate` / `blend` mode, or synthesizes a ready-to-edit JS engram via `mirror synth <fighter> --save --apply`.
- **Zero-Lag Control & Single-Process Chaining:** `act --pick <fighter> --pause-on-round` locks a fighter on `CHAR_SELECT` in ~1.5 s and auto-pauses cleanly on `VS_SCREEN`/`ROUND_INTRO` for engram edits; `--and-poll <fast|prefrontal>` chains action + blocking poll in ONE process; `FAST_PILOT_SKILL.md` gives lightweight `flash` models crisp reflex authority.
- **Vsync rAF Sequencer & Symmetric 14-Button Joystick:** `partner_brain.js` drives all 14 physical RetroPad buttons (`hold` + simultaneous `tap`, facing-aware `FWD`/`BACK`, `>= 38 ms` neutral gaps on repeated directions + 36 ms VBlank rising-edge guard) plus a 169-move `FinisherEngine` (Fatalities, Friendships, Babalities, Animalities, Stage Fatalities).
- **Cerebellum Proprioception, Intent Trace & Self-VOD:** Every engram branch reports per-cast ROI (`branchStats`: `uses`, `hitRate`, `avgDmg`, `avgNet`, `airWhiffs`, `execRate`), a 48-step RAM-verified `intentTrace` inlined inside `combatDigest`, live `policy_numb` alerts (`< 5 ms` mid-round `stance` switches), and `ReplayRecorder` MP4 clips.

---

## Shared Memory & Private Inner Pocket

A real partner sitting next to you shares the room with you — and still has private thoughts you can't see on screen:

- **Shared Mind Workspace (`live_state/mind_workspace.json`):**
  - `feltState`: current emotional/somatic state shared across both tiers.
  - `momentStream`: raw first-person lived flashes written inline during combat by both Tier 1 and Tier 2, automatically woven into `live_state/match_history/*.md` and `live_state/RIVALRY_MEMORY.md` on consolidation.
- **Private Invisible Area (hidden from the human UI):**
  - `innerPocket` (`hypotheses`, `intentions`, `reminders`, `meta`): private reads on Player 1's habits and hidden next-round trap plans.
  - `live_state/agency_journal.jsonl`: private decision–rationale–outcome ledger tracking whether each tactical call paid off or backfired.
- Both shared and private memory can be updated inline with zero extra tool calls via `act --felt ... --moment ... --hyp ... --intent ... --decide ... --why ...`.

---

## Console Features & Live Quality-of-Life

- **Dark Neobrutalism "Concrete Arcade" UI:** CRT / Crisp / Soft retro shaders, top broadcast scoreboard (`matchScore` sets vs `seriesScore` rounds), live `#agreement-badge` (`🤝 HOLD`), `#policy-badge` (`🧠 POLICY`), and **Token & Quota Benchmark Meter** (`📊 Meter`).
- **Dynamic Game-Aware Left Move Guide:** Automatically switches between fighting move sheets (MK Trilogy, UMKT, Tekken — including live updates while scrolling Character Select!) and co-op/RPG control cards (*Diablo PS1*, *Metal Slug X*, *Resident Evil 2*, generic PS1/MD), dynamically translated to Player 1's actual custom keyboard bindings.
- **Non-Ducking Local GPU Push-to-Talk (`Hold V`):** Captures 16 kHz mono PCM directly via Web Audio ring buffer (`480 ms` pre-roll + `280 ms` tail + 80 Hz HPF + auto-gain) with raw non-communications microphone constraints so holding `V` **never mutes or ducks emulator audio**. Transcribes locally in ~300 ms via a persistent CUDA `float16` `faster-whisper large-v3-turbo` worker (`scripts/stt_worker.py`, CPU fallback supported).
- **Reliable 2P Auto-Join & Solo Tower Dojo (`tower_solo`):** Verified `220 ms` `START` presses with 3-pulse retry on `CONTINUE` so arcade CPU fighters don't hijack Controller 2; overnight solo Arcade Tower climbing with auto-pause on `CONTINUE` and Self-VOD study.
- **Isolated Multi-Model Profiles:** Run `node server.js --profile claude --port 8766` to benchmark or play with a different model cleanly under `live_state_profiles/<name>/` without mixing scores, engrams, or memory.

---

## Supported & Planned Games

| Game / Platform | Status | Telemetry & Control Layer |
| :--- | :--- | :--- |
| *Mortal Kombat Trilogy* (PS1, USA Rev 1) | **Supported** | Direct WASM RAM (`0–166` HP, coordinates, animations, RAM-verified specials), 32-slot BFS `pick_fighter`, 169-move `FinisherEngine`, `finish_him_ready` reflex event, PvP + Solo Tower (`tower_solo`), per-fighter engrams |
| *UMKT* / *UMK3* / *MK3* (Sega Mega Drive) | **Supported** | 6-button arcade layout, 33-fighter move sheets with dynamic P1 key translation, scanline-locked pixel HUD vision, Auto-2P copilot |
| *Tekken 1* & *Tekken 3* (PS1) | **Supported** | 10-fighter move sheets, PS1 layout, pixel HUD vision, Auto-2P copilot |
| *Metal Slug X* (PS1, 2P Co-op) | **Experimental** | `coop_2p` mode, 14-button symmetric P2 joystick (`hold` + simultaneous `tap`), real-time P1 input mirroring (`v.p1Pad`), universal RAM scanner & `live_state/ram_maps/` |
| *Diablo* (PS1, 2P Co-op) | **Experimental / Planned** | Dynamic control guide, declarative `ram_maps/` (HP, mana, coordinates) + hybrid mode: cerebellum reflexes for combat, Prefrontal direct `freehand` control for town, loot, and menus |
| Any Sega MD / PS1 2P ROM (BYOR) | **Generic** | *Streets of Rage*, *TMNT*, *Contra*, *Resident Evil 2*, *Worms*, etc. via `coop_2p` / `freehand`, full 14-button P2 pad, dynamic `fingerMap`, on-demand `snap`, and universal RAM scanner |

---

## Quick Start

Requires **Node.js 18+**. Optional: `ffmpeg` on `PATH` for smaller replay transcodes, Python 3.12 + `faster-whisper` (CUDA or CPU) for Hold-`V` Push-to-Talk, `GEMINI_TTS_API_KEY` in `.env` for optional TTS.

```bash
git clone https://github.com/nakesreong/retro-ai-arena.git
cd retro-ai-arena
npm install
npm run setup   # Downloads open-source Sega MD & PS1 Libretro WASM cores into public/cores/
npm start       # Starts http://localhost:8765 (and prints LAN URL for mobile PWA)

# Optional isolated profile (clean 0:0 slate under live_state_profiles/<name>/)
node server.js --profile claude --port 8766
```

On Windows, `Start_Retro_AI_Arena.bat` launches the server directly.

### Loading Your Own Legal ROMs (BYOR)

1. Place your own legally obtained Sega Mega Drive (`.bin`, `.md`, `.gen`, `.smd`, `.zip`) or PlayStation 1 (`.chd`, `.pbp`, `.iso`, `.cue` + `.bin`) images into `./roms/`, or drag-and-drop them onto the browser window.
2. PS1 boots out of the box with `pcsx_rearmed` HLE BIOS; optionally place your own legally dumped `scph5501.bin` into `./bios/`.

---

## Plugging In Your AI Harness

1. **Split-Tab Workflow:** Keep code development in one IDE tab and open a dedicated **Gaming Tab** for live play (`node server.js` runs there).
2. **Bundled Agent Docs:**
   - Bridge contracts & grounding rules: [`agent_skill/SKILL.md`](agent_skill/SKILL.md)
   - Lean Tier 1 Fast Reflex cheat sheet (`Model="flash"`): [`agent_skill/FAST_PILOT_SKILL.md`](agent_skill/FAST_PILOT_SKILL.md)
   - Copy-paste Tier 1 (Fast Reflex) + Tier 2 (Prefrontal) launch briefs: [`agent_skill/CASCADE_PLAYBOOK.md`](agent_skill/CASCADE_PLAYBOOK.md)
   - Workspace entry point & auto-synced body card: [`.agents/AGENTS.md`](.agents/AGENTS.md)
3. **Zero-Token Doorbell:** Run `node scripts/wake_doorbell.mjs` between sessions (`0` tokens); clicking **Wake Agent**, loading a ROM, or typing in chat wakes your agent immediately.
4. **Cross-Session Rivalry Memory:** Point your harness instructions at `live_state/RIVALRY_MEMORY.md` to carry match records, fighter skills, and shared memories across sessions.

---

## CLI & Localhost Bridge Reference (`http://localhost:8765`)

`scripts/arena_cli.mjs` wraps every endpoint with clean cross-platform UTF-8 JSON handling:

```bash
# Status & zero-empty-poll blocking event streams
node scripts/arena_cli.mjs status
node scripts/arena_cli.mjs poll fast --since 0 --ver 0 --mind-ver 0 --chat-id 0
node scripts/arena_cli.mjs poll prefrontal --since 0 --ver 0 --mind-ver 0 --chat-id 0

# Role-scoped body & finger schema + unified atomic act (Hands + Finisher + Pad + Memory + Speech)
node scripts/arena_cli.mjs body --role fast --md
node scripts/arena_cli.mjs body --role deep --md
node scripts/arena_cli.mjs act --hands drop --source fast_pilot --felt "amused: pause test" --say "Hands off the pad — go!"
node scripts/arena_cli.mjs act --hands guard --source fast_pilot --say "Holding block!"
node scripts/arena_cli.mjs act --finisher fatality --source fast_pilot --moment "Clinched set with a Fatality" --say "Watch this!"
node scripts/arena_cli.mjs act --hands keep --source prefrontal --hyp "Sweeps right after blockstring" --intent "Punish with uppercut" --decide "Switched to anti_zone" --why "Projectile spam" --say "Nice try."

# Player Mirror (learn Player 1's style per character, imitate live, or synthesize an engram)
node scripts/arena_cli.mjs mirror status baraka
node scripts/arena_cli.mjs mirror mode imitate --and-poll fast
node scripts/arena_cli.mjs mirror synth baraka --save --apply

# Instant pick + auto-pause on arena load + single-process poll chaining
node scripts/arena_cli.mjs act --hands keep --pick noob_saibot --pause-on-round --source prefrontal --and-poll prefrontal

# Voluntary agreements, engrams, stances (<5 ms), intent trace & Self-VOD replays
node scripts/arena_cli.mjs agree set --no-finishers --no-throws --note "Clean hands only"
node scripts/arena_cli.mjs policies
node scripts/arena_cli.mjs policy --file live_state/policies/rain.js --save
node scripts/arena_cli.mjs stance zoning_trap --mask "Dry and focused."
node scripts/arena_cli.mjs trace --limit 25
node scripts/arena_cli.mjs replay keep latest --label "rain_vs_baraka_set1"

# Universal 14-button P2 joystick, snapshots, RAM scanner, shared/private memory & chronicles
node scripts/arena_cli.mjs mode coop_2p
node scripts/arena_cli.mjs pad seq "LEFT:120:150,CROSS:160"
node scripts/arena_cli.mjs snap
node scripts/arena_cli.mjs ram locate
node scripts/arena_cli.mjs ram-map --file live_state/ram_maps/metal_slug_x.json --save
node scripts/arena_cli.mjs mind --felt "hyped: 2% HP clutch" --moment "Stole Round 2 on a pixel of health"
node scripts/arena_cli.mjs summary "Wild 2-1 set in MK Trilogy." --consolidate
```

### Core HTTP Endpoints

| Method & Path | Purpose |
| :--- | :--- |
| `GET /api/info`, `GET /api/state` | SemVer version, cores, presence, `liveNow`, `eventSeq`, `stateVersion`, `mindVersion` |
| `GET /api/body?role=fast\|deep` | Game-agnostic role-scoped body & `fingerMap` (`deep` adds live P1/P2 move & combo sheets) |
| `POST /api/act` | Unified atomic impulse: `hands`, `agreements`, `padPress/Hold/Release`, `finisher`, `stance`, `pick`, inline `mind` + `innerPocket` + `agency`, `say`, `triage` |
| `GET/POST /api/agreements` | Voluntary live controller-down (`holdStill`) and sparring pact rules (no hardcoded leashes) |
| `GET /api/events/wait` | Delta-compacted blocking long-poll (`role`, `since`, `knownStateVer`, `knownMindVer`, `knownChatId`) |
| `GET/POST /api/mind` | Shared `feltState` + `momentStream` & private hidden `innerPocket` |
| `GET /api/agency/journal`, `POST /api/agency/decision` | Private invisible Tier 2 decision–outcome journal |
| `GET /api/policies`, `GET/POST/DELETE /api/policy` | Inspect, hot-load, save, or clear sandboxed JS motor engrams |
| `GET/POST /api/mirror/*` | Player Mirror observational store (`status`, `observe`, `mode`, `synth`, `reset` + `PLAYER_MIRROR_DOSSIER.md`) |
| `POST /api/policy/stance`, `GET /api/intent-trace` | `< 5 ms` mid-round stance switch & RAM-verified per-branch ROI trace |
| `GET /api/replays`, `POST /api/replays/upload\|keep` | Self-VOD ring buffer listing, upload, and archival |
| `POST /api/ram/scan`, `GET/POST /api/ram/map` | Universal WASM RAM scanner & declarative JSON RAM maps |
| `POST /api/frame/capture`, `GET /api/frame.png` | On-demand single-frame canvas snapshot |
| `POST /api/stt`, `POST /api/tts`, `GET /api/voice/status` | Local CUDA/CPU `faster-whisper` Push-to-Talk & optional Gemini Flash TTS |
| `GET/POST /api/meter` | Live session token, per-model breakdown & quota burn-rate meter |

---

## Repository Structure

```text
retro-ai-arena/
├── server.js                      # HTTP/WebSocket bridge, atomic /api/act & presence
├── server/
│   ├── body_schema.js             # Universal game-agnostic fingerMap + fast/deep move sheets
│   ├── mirror_store.js            # Player Mirror persistence, Bayesian transfer, DOSSIER.md & synth
│   ├── agreements.js              # Pure freehand voluntary controller & sparring pacts
│   ├── event_bus.js               # Cascaded Consciousness bus, Mind Workspace & anti-echo
│   ├── dossier_store.js           # Atomic fsync scores, skills & RIVALRY_MEMORY.md
│   ├── replay_store.js            # Self-VOD ring buffer, ffmpeg transcode & archive
│   ├── agency_ledger.js           # Private invisible decision–outcome journal
│   ├── session_meter.js           # Token & quota burn-rate benchmark meter
│   ├── voice_bridge.js            # Persistent CUDA/CPU faster-whisper STT & optional TTS
│   ├── cortex_proxy.js            # Optional standalone Gemini / OpenAI-compatible proxy
│   └── roms.js                    # Local ROM/BIOS discovery & LAN helpers
├── scripts/
│   ├── fetch-cores.mjs            # Downloads open-source Sega MD & PS1 Libretro WASM cores
│   ├── wake_doorbell.mjs          # Zero-token reactive wake script for IDE harnesses
│   ├── arena_cli.mjs              # Cross-platform UTF-8 CLI (`--and-poll`, `--pause-on-round`, `mirror`)
│   ├── sync_version.mjs           # Single-source-of-truth SemVer sync & drift check (`npm run version:check`)
│   └── stt_worker.py              # Persistent RTX CUDA / CPU faster-whisper large-v3-turbo worker
├── docs/media/                    # Match preview WebP, full-set MP4 & UI screenshots
├── agent_skill/                   # SKILL.md, FAST_PILOT_SKILL.md & CASCADE_PLAYBOOK.md
├── .agents/AGENTS.md              # Workspace entry point with auto-synced game body card
└── public/
    ├── index.html, styles.css, sw.js
    └── js/
        ├── app.js                 # Main emulator loop & zero-GPU-readback pipeline
        ├── partner_brain.js       # Tier 0 cerebellum coordinator & rAF input sequencer
        ├── replay_recorder.js     # Browser canvas captureStream -> MP4 ring uploader
        ├── menu_copilot.js        # Verified 220 ms Auto-2P Join, RAM BFS pick & TowerMenuPilot
        ├── ram_reader.js          # Direct WASM HEAPU8 reader & universal RAM scanner
        ├── ram_profiles.js        # PS1 MKT 32-slot grid & action classifiers
        ├── brain/                 # policy_runtime.js, player_mirror.js, finisher_engine.js, gambit_engine.js, combat_macros.js
        ├── ui/                    # move_rail.js, chat_panel.js, settings_ui.js, voice_input.js, meter_ui.js
        └── consoles.js, movelists.js, telemetry.js, vision.js, rom_loader.js, bridge_client.js, touchpad.js, i18n.js
```

---

## Legal & License

- **No Copyrighted Assets:** Contains no ROMs, BIOS dumps, or third-party binaries. Open-source Libretro cores (`genesis_plus_gx`, `pcsx_rearmed`) are fetched locally by the user via `npm run setup`.
- **ToS-Clean Integration:** Communicates strictly via local files and `localhost` HTTP/WebSocket; never inspects IDE tokens or proxies provider sessions. `roms/`, `bios/`, `live_state/`, `live_state_profiles/`, `recordings/`, `.venv_stt/`, and `local_persona/` are `.gitignore`d.
- **License:** MIT — see [LICENSE](LICENSE). Upstream Libretro cores remain under their respective licenses.
