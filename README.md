# Retro AI Arena

**Play classic 16-bit and 32-bit fighting AND 2-player co-op console games with your AI coding agent — not a canned arcade bot narrated by a chatbot, but your actual IDE agent holding a full Player 2 controller, authoring its own motor reflexes, mapping live console RAM, talking in real time, and remembering your sessions back in the codebase.**

Built natively for **Google Antigravity** (and portable to **Claude Code**, **OpenAI Codex**, and **Cursor**), **Retro AI Arena** turns a lunch break into a real-time sparring and co-op lab over a clean `localhost:8765` bridge. Bring your own legal Sega Mega Drive / Genesis or PlayStation 1 ROMs (*Mortal Kombat Trilogy*, *UMKT*, *Tekken*, *Metal Slug X*, *Diablo* PS1 2P Co-op, *Streets of Rage*, *TMNT*, *Contra*), grab Player 1, and hand Player 2 to your coding partner.

---

## Highlights — Why This Is Not "a Chatbot Over a Scripted Bot"

- **Built for Antigravity & IDE Coding Agents:** Ships with drop-in agent playbooks (`agent_skill/SKILL.md`, `agent_skill/CASCADE_PLAYBOOK.md`, `.agents/AGENTS.md`) and a zero-token reactive doorbell (`scripts/wake_doorbell.mjs`). Click **Wake Agent** in the browser and your coding partner steps onto Player 2.
- **Real Agent Agency on Player 2:** Your agent genuinely plays — it decides whether to pick its fighter first or counter-pick you on the real 32-slot PS1 Character Select grid (via direct WASM RAM navigation, zero screenshots), chooses its own pacing, writes and evolves executable per-fighter combat policies (`live_state/policies/<fighter>.js`), flips tactical stances mid-round in `< 5 ms`, and executes real Fatalities during `FINISH HIM!`.
- **Human-Like Timing & Motor Control (Not 5-Second LLM Lag, Not 0-Frame Cheating):** Just like a human player does not consciously deliberate over every single thumb press at 60 fps, the reasoning model does not burn an LLM call on every button. Instead, it writes, evaluates, and refines its own procedural muscle-memory scripts using live per-move damage ROI (`branchStats`) and `muscleNumb` proprioception — while the local motor loop enforces a fair human reaction floor (`~120–145 ms` perceptual + decision latency, with interruptible footwork) rather than 1995 arcade 0-frame input reading.
- **Two-Speed Live Arena Chat & Voice — Zero Latency, Zero Spoilers:** A lightweight fast contour (`flash_lite` / `haiku`) reacts to verified specials, big swings, and finishers in `< 1s` inside the live arena chat (plus optional Hold-V local Whisper Push-to-Talk and Gemini Flash TTS), while the reasoning contour handles deeper banter, strategy shifts, and match chronicles. Secret fight plans are physically masked from the fast contour so banter never leaks your partner's trap.
- **Mutual Learning & Cross-Session Memory:** Your partner remembers your best-of-3 match score (`matchScore`), round history (`RIVALRY_MEMORY.md`), what it learned from your playstyle vs. its own discoveries (`fighter_skills.json`, including opponent `counterPlan` notes), and brings that context back into your coding sessions.
- **Universal Console Freehand, Co-op Wingman Sync & Hidden Agency Ledger (v27.1):** Beyond 2D fighters, Player 2 has full console symmetry across all 14 physical RetroPad buttons (`D-Pad + Square/Cross/Circle/Triangle + L1/R1/L2/R2 + Start/Select`), dual-thumb continuous `hold` + simultaneous `tap` control, sequential `pad seq` macros, live `v.p1Pad` input mirroring (zero-latency anti-air / heavy-grenade / formation sync with Player 1), a bidirectional session-mode switch (`fighting_2p` / `coop_2p` / `freehand`), on-demand single-frame snapshots (`arena_cli.mjs snap`, zero background GPU readbacks), and a universal PS1/MD WASM RAM scanner + declarative JSON RAM maps (`live_state/ram_maps/*.json`). Across BOTH fighting and co-op games, a hidden **Internal Agency Ledger** (`live_state/agency_journal.jsonl`, invisible to browser and Tier 1 Fast Pilot) records Tier 2 Prefrontal's intentional decisions ("I chose X because Y"), pairs them with real outcomes (round win/loss, HP swings, `branchStats` ROI, stance performance), and attaches them to `match_history/*.md` & `RIVALRY_MEMORY.md` for genuine first-person memory resonance.
- **Autonomous Tower Dojo, Self-VOD Film Study & Precision Motor Cortex (`tower_solo`, v28.0 -> v30.0):** Leave your coding agent solo overnight to climb Mortal Kombat Trilogy Arcade Towers (`TOWER_P2_VS_CPU`) without Player 1 present. The motor layer runs a vsync-aligned `requestAnimationFrame` sequencer with guaranteed 2-frame neutral gaps (`>= 38 ms`) on repeated special directions, continuous zero-gap `hold` blocking and facing-aware footsies, active movement macros (`run_in_uppercut`, `dash_in`, `step_back`, `jump_in_kick`, `crossup_escape`), spatial proprioception (`dxDelta`, `p1YRel`, `p1Cornered`, `p2Cornered`, `p2Airborne`, `p2Hitstun`, `helpers.canAct`), honest RAM-verified special execution tracking (`specialExecRate` / `droppedSpecials`), and a bulletproof `TowerMenuPilot` (auto-pausing on `CONTINUE`, auto-unpausing on `pick`, stepping through the 4-cube `POST_MATCH_MENU` and `Choose Your Destiny`, and filtering empty solo pedestals on `CHAR_SELECT`). In v30.0, a built-in browser `ReplayRecorder` (`canvas.captureStream(15)` -> CPU `480p @ 15fps` MP4 ring buffer in `live_state/replays/`) emits `replay_ready` after each match so the reasoning agent literally watches its own fight film between sets to diagnose spacing/juggle mistakes that raw RAM numbers cannot see, and archives highlights via `arena_cli.mjs replay keep`.
- **Zero-GPU-Readback Stability & Mobile PWA:** Runs locally in-browser via Libretro WASM (`genesis_plus_gx` + `pcsx_rearmed`), reads emulator memory in `< 0.05 ms` without stalling WebGL, and installs as an offline touchscreen PWA over your local Wi-Fi.

---

## Architecture: Three-Tier Cascaded Consciousness

Real-time fighting games break naive single-LLM agent loops: full reasoning models are too slow for 60 fps reactions, while fast scripts lack intent, humor, and cross-session memory. Retro AI Arena separates motor control, sensory reflexes, and strategic reasoning into three concurrent layers synchronized through a shared working-memory bus (**Corpus Callosum**):

```text
+-----------------------------------------------------------------------------+
|  TIER 2: FREEHAND PREFRONTAL CORTEX  (Frontier model: Pro/Opus/inherit)     |
|  - Rolling session context + RIVALRY_MEMORY.md + fighter_skills.json        |
|  - Evolves human-readable per-fighter engrams (live_state/policies/*.js)    |
|  - Flips tactical stances (<5 ms) mid-round & self-repairs on proprioception|
|  - Freehand fighter timing (pick first or counter-pick), pacing, deep chat  |
+--------------------------------------+--------------------------------------+
                                       |
         Corpus Callosum Working-Memory Bus  (server/event_bus.js)
         [ recentChat | cortexBoard + secret voiceMask | anti_echo | 0ms route]
                                       |
+--------------------------------------+--------------------------------------+
|  TIER 1: FAST SENSORY & PILOT  (Lightweight model: Flash/Haiku/Mini)        |
|  - Zero screenshots; receives ONLY voiceMask (no secret plan spoilers)      |
|  - <1s in-round reactions to verified specials, big swings, and finishers   |
|  - Instant gameplay pings (hold_still, pause, p2_start) & chat escalation   |
+--------------------------------------+--------------------------------------+
                                       |
                   Localhost REST + WebSocket Bridge (:8765)
                                       |
+--------------------------------------+--------------------------------------+
|  TIER 0: PROGRAMMABLE CEREBELLUM  (50 ms local JS loop, 0 LLM tokens)       |
|  - Hot-runs per-fighter JS engrams with proprioception (muscleNumb)         |
|  - Human neurobiology floor (>=110 ms decisions, ~95 ms perceptual lag)     |
|  - Frame-accurate combo steps, direct WASM RAM (<0.05 ms), & Pro Finishers  |
+-----------------------------------------------------------------------------+
```

### Standalone & Offline Modes

IDE agent orchestration is optional. Inside the browser Settings panel, you can switch the Cortex backend at any time:

- **Live Agent Mode (Default):** Zero canned lines; driven directly by your IDE coding agent (**Google Antigravity**, **Claude Code**, **OpenAI Codex**, **Cursor**, or custom scripts) over `localhost:8765`.
- **Offline Local Cortex:** Built-in deterministic banter and adaptive tactics with zero external requests.
- **Official Google Gemini API:** Direct calls using your own Google AI Studio key.
- **OpenAI-Compatible / Local LLM:** Connects to local **Ollama**, **LM Studio**, or any OpenAI-compatible chat completions endpoint.

---

## Key Capabilities

### Dual-Console WebAssembly Engine & Clean ROM Hot-Swap
- Runs **Sega Mega Drive / Genesis** (`genesis_plus_gx`, 6-button arcade pad) and **PlayStation 1** (`pcsx_rearmed`, `.chd`, `.pbp`, `.iso`, `.cue` + `.bin`, built-in HLE BIOS plus optional user BIOS in `./bios/`) via [Nostalgist.js](https://nostalgist.js.org/).
- Switching between Sega cartridges and 700 MB PlayStation discs tears down Emscripten WASM instances and tracked `AudioContext` handles cleanly without memory or audio leaks, while preserving active chat, fighter state, and bridge sessions.

### Direct WASM RAM Telemetry, Universal RAM Scanner & Zero-GPU-Readback Mode
- Reads emulator memory (`Module.HEAPU8`) directly in `< 0.05 ms` on supported ROMs (gracefully falling back to paired scanline-locked pixel HUD parsing on arbitrary fighters, and disabling pixel readbacks completely in `coop_2p` / `freehand`).
- **Universal PS1 / Sega MD RAM Locator & Declarative JSON RAM Maps (`live_state/ram_maps/*.json`):** Locates PlayStation 1 2 MB `psxM` and Sega Mega Drive 64 KB `work_ram` inside `Module.HEAPU8` for any game via a one-shot `saveState()` cross-match (no per-game binary fingerprints required). Agents can discover live memory addresses interactively using the built-in **Cheat-Engine-style RAM scanner** (`POST /api/ram/scan` / `arena_cli.mjs ram snapshot|filter|read|hexdump`), save a declarative JSON map (scalars, pointer chains, and strided entity arrays) to `live_state/ram_maps/<game>.json`, and auto-stream `v.ramCustom` into `decide(v, ...)` on future boots.
- **Bidirectional Session Modes & Symmetric 14-Button Player 2 Pad:** Both Player 1 (top-bar dropdown) and Player 2 (`arena_cli.mjs mode <fighting_2p|coop_2p|freehand>` or `// @mode` policy header) can switch modes at any time. In `coop_2p` / `freehand`, fighting gates (`inMatch`, `FinisherEngine`, `GambitEngine`) step aside cleanly while Player 2 uses all 14 RetroPad buttons, dual-thumb `hold` + simultaneous `tap`, direct `arena_cli.mjs pad press|hold|release`, and zero-overhead on-demand screenshots (`arena_cli.mjs snap`).
- **Zero-GPU-Readback Mode:** When direct RAM reading is active (PS1 *Mortal Kombat Trilogy*, custom RAM maps) or in `coop_2p` / `freehand` mode, the loop avoids continuous WebGL readbacks completely, eliminating GPU driver overhead and TDR stalls.
- Provides exact `0-166` HP values, live fighter cursor sync on Character Select, **RAM-verified special move detection** (no phantom specials when inputs whiff), **Arcade Tower CPU isolation** (`TOWER_P1_VS_CPU` / `TOWER_P2_VS_CPU` never pollute PvP score or trigger fake gambits), and **closed-loop BFS `pick_fighter`** navigating all 32 PS1 MKT slots in ~0.8 seconds without screenshots.

### Procedural Motor Engrams, Human Neurobiology Floor & Proprioception
- Inspired by Microsoft Research's **Freehand** (*The Bitter Lesson Comes to Agent Harnesses*), Tier 2 Prefrontal is freed from rigid flow dropdowns and forced follow-pick timers.
- **Persistent, Self-Explaining Per-Fighter Engrams (`live_state/policies/<fighter>.js`):** Instead of overwriting a single temporary file, Prefrontal builds and evolves a permanent motor library per fighter with structured human-readable headers (`@archetype`, `@gameplan`, `@strengths`, `@weaknesses`, `@signatureCombos`, `@stances`, `@learnedFrom`, `@voiceMask`), allowing the AI partner to inspect an engram and naturally explain how to play that fighter in its own words. Engrams auto-load over WebSocket whenever Player 2 locks that fighter (unless overridden for a specific match).
- **Dual-Source Skill Memory & Opponent Counter-Plans (`live_state/fighter_skills.json`):** Stores fighter archetypes, matchup notes, opponent `counterPlan` strategies (what each opposing fighter tries to do and how to deny it), and explicit lessons separated into `learnedFromPlayer` and `learnedFromSelf`.
- **Human Neurobiology Floor, Frame-Synced Execution & Interruptible Footwork (v29.0):** `public/js/brain/policy_runtime.js` enforces a `>= 110 ms` minimum inter-decision cadence and a `~95 ms` perceptual lag buffer on newly initiated opponent attacks (totalling `~120–145 ms` with the 50 ms loop), while exposing instant `P2` body proprioception (`v.p2Airborne`, `v.p2Hitstun`, `helpers.canAct`) and real-millisecond cooldown helpers (`helpers.cdReady` / `helpers.takeCd`). `partner_brain.js` runs a `requestAnimationFrame`-synced sequencer with `>= 38 ms` repeat-key neutral gaps, supports continuous zero-gap `hold` guard/footsies (`["DOWN", "BLK"]`, `["FWD", "RUN"]`, `["BACK"]`) and interruptible guard macros in fighting modes, and lets passive movement steps cancel immediately into defense on incoming threats while keeping committed combo `steps` frame-accurate.
- **Cerebellum Proprioception, Per-Cast ROI, Intent Trace & Zero-Latency Stances (v31.0):** Tracks rolling 3.5-second `dmgDealt3s`, `dmgTaken3s`, `whiffStreak`, **RAM-verified special execution (`specialExecRate`, `droppedSpecials`, and per-branch `execRate`)**, `muscleNumb` (emitting a live `policy_numb` event mid-round on sustained whiffs OR `>= 3` dropped specials in 8s), **per-cast branch efficiency (`branchStats`: `uses`, `hits`, `hitRate`, `avgDmg`, `avgNet`, `airWhiffs`, `execRate`)**, and a chronological RAM-verified **`intentTrace`** (`GET /api/intent-trace` / `arena_cli.mjs trace`) pairing every intent with RAM execution confirmation, target height/distance, and damage dealt so Prefrontal can diagnose sequencing bugs (such as throwing a horizontal projectile into an airborne target right after a launcher) and compare per-cast damage across moves. Prefrontal bakes named stances (`probe`, `anti_net`, `comeback`) into each engram and flips `mem.stance` in `< 5 ms` via `POST /api/policy/stance`.
- **Anti-"Pink Elephant" Information Isolation:** When a policy is marked `secret: true`, `server/event_bus.js` and `server.js` physically strip its hidden `name`, `intent`, and `gameplan` from Tier 1 Fast Pilot's snapshots, exposing only `stance` and `voiceMask` so lightweight models never leak secret tactics in chat.

### Autonomous & Cortex-Commanded Finishers Engine
- `public/js/brain/finisher_engine.js` monitors PS1 *Mortal Kombat Trilogy*'s exact `FINISH HIM` RAM window (`p1Hp === 0`, `p2Hp > 0`, `p2Wins >= 2`).
- Executes **169 verified finishers** across the roster (*Fatality 1/2*, *Animality*, *Friendship*, *Babality*, and *Stage Fatality*) either autonomously (~62% of match-clinching victories outside `mentor` mode) or on explicit Prefrontal command (`{"type":"finisher","kind":"..."}`).
- Measures live pixel distance (`dx`) to walk into the exact required range (`close`, `sweep`, `mid`, `far`, or `any`) and applies tournament-standard **continuous `BLK`-buffering** across `UP` directional taps so Player 2 executes `↑ ↑` finishers without jumping away.

### Full Collapsible Move Guides & Dynamic Key Translation
- Covers **all 33 Mortal Kombat Trilogy fighters** (separating *Sub-Zero* vs *Classic Sub-Zero*, *Cyber Smoke* vs *Human Smoke*, plus dedicated boss sheets for *Motaro*, *Goro*, *Kintaro*, *Shao Kahn*, and *Chameleon*) and **10 Tekken 1 / Tekken 3 fighters**.
- Independently collapsible **Special Moves**, **Combos**, and color-coded **Finishers** (`FATALITY`, `ANIMALITY`, `FRIENDSHIP`, `BABALITY`, `STAGE`) sections with state persisted in `localStorage`.
- Translates both directional arrows and strike buttons dynamically into Player 1's actual custom keyboard layout, while Player 2 pulls combat specials honestly from its own fighter's catalog entry.
- **Show-and-Teach (`show_move`):** The AI partner can step back, execute a fighter's special live on screen, and print the exact key sequence mapped to Player 1's bindings.

### Corpus Callosum Coordination, Match vs Round Scoring & Crash-Safe Memory
- `server/event_bus.js` synchronizes Fast Pilot and Prefrontal through shared `recentChat`, `cortexBoard`, `stateVersion` delta compaction (saving 40–60% poll tokens), an atomic `anti_echo` gate preventing sibling contours from repeating each other, and `0 ms` deep-chat auto-routing.
- `server/dossier_store.js` tracks **Match Score (`matchScore`, best-of-3 sets won)** separately from **All-Time Round Score (`seriesScore`)** and per-fighter win/loss resonance, persists `session_dossier.json`, `reflex_tuning.json`, and `match_history/*.md` chronicles via atomic `fsync` writes with `.bak` recovery, and compiles a compact `live_state/RIVALRY_MEMORY.md` summary for cross-session IDE context.

### Push-to-Talk Local GPU Whisper STT & Optional Gemini Flash TTS
- **Push-to-Talk Voice Input (`Hold V` or Mic Button):** Speak mid-fight without lifting your hands off movement/attack keys. In `auto` mode, audio streams directly to the optional persistent local `faster-whisper` worker (`scripts/stt_worker.py`, default `large-v3-turbo` on CUDA float16 with CPU int8 fallback, ~80–150 ms per utterance) and falls back seamlessly to Chrome's built-in Web Speech API on machines without Python/GPU.
- **Natural Voice Output (`POST /api/tts`, Off by Default):** Toggle voice on in the top bar and choose from adult voices (`Charon`, `Fenrir`, `Orus`, `Alnilam`, `Enceladus`, `Puck`) powered by Google's `gemini-3.8-flash-lite-tts` / `gemini-3.8-flash-tts` via a sequential `AudioQueue` that interrupts automatically when you press Push-to-Talk.

### Controls, Mobile PWA & Localization
- Interactive P1 key remapper with automatic collision-free key allocation for Player 2 (`e.isTrusted`-guarded UI hotkeys prevent synthetic P2 inputs from triggering pause or menu shortcuts).
- Installable offline mobile PWA over local Wi-Fi featuring an 8-way gliding touch D-pad, 6-button arc with haptics, and quick-special macros.
- CRT Tube, Crisp Pixel, and Soft Retro video filters, quick save/load states (`F5` / `F8`), and an English default UI with 1-click `EN / RU` toggle in the top bar.

---

## Supported Games Matrix

| Tier | Games | Capabilities |
| :--- | :--- | :--- |
| **Tier 1: Native WASM RAM Telemetry** | *Mortal Kombat Trilogy* (PS1, USA Rev 1) | Zero-GPU-readback RAM HP & coordinates, live Character Select move guide sync, closed-loop 32-slot BFS `pick_fighter`, RAM-verified specials, Arcade Tower CPU isolation, autonomous & commanded Finishers Engine |
| **Tier 2: Full Move Guides + Pixel Vision** | *UMKT* / *UMK3* / *MK3* (Sega Mega Drive), *Tekken 1* & *Tekken 3* (PS1) | Complete collapsible move sheets (33 MK / 10 Tekken fighters), auto-remapped 6-button controls, paired scanline-locked HUD parser, Auto-2P Copilot, live dual-brain chat |
| **Tier 3: Universal Co-op & Freehand BYOR** | *Metal Slug X* (PS1), *Diablo* (PS1 2P Co-op), *Streets of Rage*, *TMNT*, *Contra*, or any Sega MD / PS1 ROM | Auto-detected `coop_2p` / `freehand` mode (bidirectional P1/P2 switch), full 14-button symmetric P2 RetroPad, continuous `hold` + simultaneous `tap`, on-demand `snap`, universal WASM RAM scanner & declarative `live_state/ram_maps/*.json` |

---

## Quick Start

Requires **Node.js 18+**.

```bash
git clone https://github.com/nakesreong/retro-ai-arena.git
cd retro-ai-arena
npm install
npm run setup   # Fetches open-source Sega MD & PS1 Libretro WASM cores into public/cores/
npm start       # Starts http://localhost:8765 and prints your LAN URL for mobile PWA
# Optional isolated profile (clean 0:0 score, separate engrams/memory in live_state_profiles/<name>/):
node server.js --profile claude   # or ARENA_PROFILE=gpt node server.js --port 8766
```

On Windows, you can also start the server by double-clicking `Start_Retro_AI_Arena.bat`.

### Loading Your Own Legal ROMs (BYOR)

1. Place legally obtained Sega Mega Drive (`.bin`, `.md`, `.gen`, `.smd`, `.zip`) or PlayStation 1 (`.chd`, `.pbp`, `.iso`, or `.cue` + `.bin`) files into `./roms/` (flat or inside single-level subfolders such as `./roms/Tekken 3/`). They appear automatically as one-click launch buttons on both PC and phone.
2. Alternatively, drag and drop files directly onto the browser window.
3. *(Optional for PS1)*: `pcsx_rearmed` boots out of the box with its built-in HLE BIOS. For higher accuracy, place your own legally dumped PS1 BIOS (e.g., `scph5501.bin`) into `./bios/`.

---

## Setting Up the IDE Agent Cascade

Everything required to run the full three-tier cascade with your coding partner is included in the repository:

1. **Recommended Split-Tab Setup (Code Here, Play There):**
   - Keep code edits and debugging in one IDE tab running your strongest coding model (e.g., `Gemini Neon Extra High` / `Opus`).
   - Open a **dedicated Gaming Tab** set to a responsive conversational reasoning model (e.g., `Gemini Carbon Medium` / `Sonnet`) and start `node server.js` there. Because Tier 2 Prefrontal uses `inherit`, it automatically runs on the Gaming Tab's faster conversational model, while Tier 1 Fast Pilot runs on `flash_lite` for sub-second in-round reactions.
2. **Expose the bundled skill & playbook to your IDE agent:**
   - Core protocol: [`agent_skill/SKILL.md`](agent_skill/SKILL.md)
   - Full two-subagent spawn recipe (exact Tier 1 Fast Pilot and Tier 2 Parallel Prefrontal prompts): [`agent_skill/CASCADE_PLAYBOOK.md`](agent_skill/CASCADE_PLAYBOOK.md)
   - Workspace entry point (auto-discovered when opening this repo): [`.agents/AGENTS.md`](.agents/AGENTS.md)
3. **Connect cross-session rivalry memory:**
   Add one line to your global `AGENTS.md`, `CLAUDE.md`, or `.cursorrules`:
   ```markdown
   - Shared gaming memory: read `retro-ai-arena/live_state/RIVALRY_MEMORY.md` to recall recent Retro AI Arena matches, fighter rivalries, and match/round scores.
   ```
4. **Start the zero-token doorbell (optional standby mode):**
   Your Gaming Tab agent can keep `node scripts/wake_doorbell.mjs` running in the background (`0` tokens, near-`0%` CPU). Clicking **Wake Agent** in the browser top bar — or loading a ROM / typing or speaking in the arena chat — wakes the coordinator immediately to spawn both cortical contours.
5. **Optional Local GPU Whisper STT & Gemini TTS:**
   - For local GPU/CPU Whisper STT (`POST /api/stt`): install `pip install faster-whisper` (plus `nvidia-cublas-cu12 nvidia-cudnn-cu12` on Windows NVIDIA GPUs). Without it, the browser automatically falls back to Web Speech API.
   - For Gemini Flash TTS (`POST /api/tts`): add `GEMINI_TTS_API_KEY=<your-key>` (and optional `GEMINI_TTS_MODEL`, `GEMINI_TTS_VOICE`) to a local `.env` file.

---

## Cross-Platform CLI & Localhost Bridge Reference

All bridge operations are exposed both as standard REST endpoints on `http://localhost:8765` and via the bundled cross-platform CLI helper [`scripts/arena_cli.mjs`](scripts/arena_cli.mjs) (eliminating `curl` / PowerShell / bash UTF-8 quoting issues):

```bash
# Inspect live server version, eventSeq, stateVersion, active screen, and series score
node scripts/arena_cli.mjs status

# Long-poll Tier 1 (Fast Pilot) or Tier 2 (Prefrontal) streams with delta compaction
node scripts/arena_cli.mjs poll fast --since 0 --ver 0
node scripts/arena_cli.mjs poll prefrontal --since 0 --ver 0

# Post Corpus-Callosum-tagged live commentary (protected by atomic anti-echo gate)
node scripts/arena_cli.mjs say --source prefrontal --topic pick \
  --text "Switching to Rain — let us see how your zoning handles Sky Lightning."

# Inspect saved per-fighter motor engrams, load/save an engram, or flip stance mid-round (<5 ms)
node scripts/arena_cli.mjs policies
node scripts/arena_cli.mjs policy --file live_state/policies/ermac.js --save
node scripts/arena_cli.mjs stance anti_zone --mask "Calm and dry; keep replies crisp."
node scripts/arena_cli.mjs policy --clear

# Inspect or record dual-source fighter knowledge (`learnedFromPlayer` + `learnedFromSelf`)
node scripts/arena_cli.mjs skills rain
node scripts/arena_cli.mjs skills --set '{"fighter":"rain","archetype":"zoning_trap","learnedFromPlayer":["Backstep -> Sky Lightning -> uppercut juggle"]}'

# Pick an exact PS1 MK Trilogy fighter via closed-loop RAM BFS (zero screenshots; pre-queues across phases)
node scripts/arena_cli.mjs pick rain

# Queue or fire a pro Finisher on FINISH HIM (fatality | friendship | babality | animality | stage | auto)
node scripts/arena_cli.mjs finisher fatality --say "Finish her."

# Send any raw bridge command (claim_p2, pause, hold_still, set_gambit, show_move, set_flow, tactic, load_rom)
node scripts/arena_cli.mjs cmd '{"type":"claim_p2","autoJoinP2":true,"autoFollow":false}'
node scripts/arena_cli.mjs cmd '{"type":"set_gambit","validOnlyInPhase":"IN_ROUND","id":"anti_sweep_punish","durationSec":12}'
node scripts/arena_cli.mjs cmd '{"type":"show_move","validOnlyInPhase":"IN_ROUND","id":"subzero_freeze"}'

# Calibrate Cerebellum reflex weights after reviewing match telemetry
node scripts/arena_cli.mjs tune '{"crouchPunishBias":0.78,"antiAirAggression":1.15,"notes":"Punish low sweep strings."}'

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
node scripts/arena_cli.mjs decide "Anchored left flank in boss_burn instead of chasing right" --why "Avoid Iron Nokana flamethrower" --verdict paid_off --outcome "Held screen through P1 Continue and cleared Mission 1"
node scripts/arena_cli.mjs agency --limit 15

# Persist a match chronicle to live_state/match_history/ and update live_state/RIVALRY_MEMORY.md
node scripts/arena_cli.mjs summary "2-1 set in MK Trilogy — Sub-Zero freeze reads held up under pressure." --consolidate
```

### Core HTTP Endpoints (`http://localhost:8765`)

| Method & Path | Purpose |
| :--- | :--- |
| `GET /api/info` | Server version, LAN IPs, installed cores, BIOS list, live agent presence |
| `GET /api/state` | Current `liveNow` snapshot, `eventSeq`, `stateVersion`, active fighter & screen |
| `GET /api/events/wait` | Event-driven long-poll (`since`, `timeout`, `role`, `compact`, `knownStateVer`, `types`) returning grounded events (`ageSec`), `recentChat`, `cortexBoard`, and `liveNow` |
| `GET /api/dossier` | Persistent series score, per-fighter stats, gambit stats, opponent habits, notes |
| `GET /api/telemetry` | Rolling 10-second opponent habits, verified specials, active gambit, and mood |
| `GET /api/frame.png` | Latest captured arena frame (`live_state/frame.png`) |
| `POST /api/frame/capture` | On-demand single-frame PNG snapshot from the browser canvas (zero background GPU overhead) |
| `GET /api/ram/maps` | List declarative JSON RAM maps stored in `live_state/ram_maps/` and report the active map |
| `POST /api/ram/map` | Load, save (`save: true`), or clear (`clear: true`) a declarative JSON RAM map for any PS1/MD game |
| `POST /api/ram/scan` | Live WASM RAM scanner RPC (`status`, `locate`, `snapshot`, `filter`, `read`, `hexdump`) for discovering addresses |
| `GET /api/agency/journal` | Read Tier 2 Prefrontal's hidden Internal Agency Ledger (`live_state/agency_journal.jsonl`: decisions + resolved outcomes) |
| `POST /api/agency/decision` | Record or resolve a first-person decision/outcome entry attached to match chronicles on consolidation |
| `POST /api/partner/command` | Send live commands (`say`, `set_mode`, `pad_press`, `pad_hold`, `pad_release`, `pad_seq`, `claim_p2`, `pick_fighter`, `set_policy`, `clear_policy`, `finisher`, `set_gambit`, `show_move`, `hold_still`, `pause`, `set_flow`, `tactic`, `load_rom`, `macro`, `press`) with optional `validOnlyInPhase` guard |
| `GET /api/policies` | List all persistent per-fighter motor engrams in `live_state/policies/` with parsed human-readable gameplans |
| `GET/POST/DELETE /api/policy` | Inspect, hot-load, save (`saveFighter: true`), or clear a Freehand sandboxed JS combat engram/policy |
| `POST /api/policy/stance` | Switch `mem.stance` (and optional `patch` / `voiceMask`) mid-round in `< 5 ms` without recompiling JS |
| `GET/POST /api/skills` | Read or update dual-source fighter skill memory (`live_state/fighter_skills.json`: `learnedFromPlayer` + `learnedFromSelf`) |
| `POST /api/chat/triage` | Fast Pilot chat handling (`action: "handled" \| "escalate"`) |
| `POST /api/cortex/board` | Patch shared `cortexBoard` working-memory state |
| `POST /api/reflex/tuning` | Update and persist Cerebellum reflex weights (`live_state/reflex_tuning.json`) |
| `POST /api/match/summary` | Archive a dated Markdown chronicle in `live_state/match_history/` and rebuild `RIVALRY_MEMORY.md` |
| `GET /api/voice/status` | Report local Whisper STT readiness/device and Gemini TTS configuration |
| `POST /api/stt` / `POST /api/stt/warmup` | Transcribe Push-to-Talk audio via persistent local `faster-whisper` worker (`large-v3-turbo`) |
| `POST /api/tts` | Synthesize natural WAV speech via Google `gemini-3.8-flash-lite-tts` / `gemini-3.8-flash-tts` |

---

## Repository Structure

```text
retro-ai-arena/
├── server.js                      # HTTP/WebSocket bridge, static server & presence tracking
├── server/
│   ├── event_bus.js               # Corpus Callosum bus, recentChat, cortexBoard & anti-echo gate
│   ├── dossier_store.js           # Crash-safe fsync match/round scores, tuning & RIVALRY_MEMORY.md
│   ├── agency_ledger.js           # Hidden decision-outcome journal (efference copy for resonance memory)
│   ├── cortex_proxy.js            # Optional Google Gemini API / OpenAI-compatible proxy
│   ├── voice_bridge.js            # Local Whisper STT worker bridge & Gemini Flash TTS proxy
│   └── roms.js                    # Local ROM/BIOS discovery & LAN helpers
├── scripts/
│   ├── fetch-cores.mjs            # Downloads official open-source Libretro WASM cores
│   ├── wake_doorbell.mjs          # Zero-token reactive wake script for IDE agents
│   ├── arena_cli.mjs              # Cross-platform UTF-8 CLI wrapper for the localhost bridge
│   └── stt_worker.py              # Persistent CUDA/CPU faster-whisper worker (JSON-lines)
├── agent_skill/
│   ├── SKILL.md                   # Drop-in agent skill specification
│   └── CASCADE_PLAYBOOK.md        # Step-by-step Tier 1 + Tier 2 subagent launch prompts
├── .agents/
│   └── AGENTS.md                  # Workspace auto-discovery guide for IDE agents
└── public/
    ├── index.html                 # Arcade shell, move rail, live chat rail & settings modal
    ├── styles.css                 # Layout, CRT/pixel shaders & collapsible move guide styling
    ├── sw.js                      # Offline PWA service worker
    └── js/
        ├── app.js                 # Orchestrator & Zero-GPU-Readback emulator loop
        ├── partner_brain.js       # Tier 0 Cerebellum coordinator & continuous-hold sequencer
        ├── brain/
        │   ├── policy_runtime.js  # Sandboxed JS motor engrams, human lag floor, proprioception & stances
        │   ├── finisher_engine.js # Live FINISH HIM distance walking & 169-finisher executor
        │   ├── gambit_engine.js   # Conditional mid-round traps & habit punishes
        │   ├── combat_macros.js   # Facing-aware 6-button fighting sequences
        │   └── partner_data.js    # Difficulty profiles, personas & offline banter
        ├── ui/
│   ├── move_rail.js       # Collapsible left Move Guide accordions & key legends
│   ├── chat_panel.js      # Live commentary feed, arena subtitles & match/round score badges
│   ├── settings_ui.js     # Interactive key remapper, voice settings, shaders & EN/RU toggle
│   └── voice_input.js     # Hold-V Push-to-Talk mic (local Whisper STT + Web Speech fallback)
        ├── menu_copilot.js        # Auto-2P Join, RAM BFS pick_fighter & anti-pause guards
        ├── ram_reader.js          # Direct WASM Module.HEAPU8 reader (PS1 MKT & Sega MD)
        ├── ram_profiles.js        # PS1 MKT 32-slot BFS select grid & action classifiers
        ├── vision.js              # Paired scanline-locked HUD parser (pixel fallback)
        ├── telemetry.js           # RAM-verified special detector & rolling 10s opponent habits
        ├── rom_loader.js          # Clean ROM hot-swap & AudioContext teardown
        ├── bridge_client.js       # Resilient WebSocket client & live agent presence badge
        ├── consoles.js            # Unified Sega MD / PS1 / Tekken 6-button input maps
        ├── movelists.js           # 33 MK Trilogy + 10 Tekken fighters & BLK-buffered parser
        ├── i18n.js                # English default & Russian localization tables
        ├── romstore.js            # IndexedDB offline ROM & quick-state storage
        ├── touchpad.js            # Mobile gliding 8-way D-pad & 6-button touch controller
        └── voice.js               # Optional browser speech synthesis (off by default)
```

---

## Legal, BYOR & Provider ToS Compliance

- **Zero Copyrighted Game Assets:** This repository contains no ROMs, BIOS dumps, game artwork, or bundled third-party binaries. Open-source Libretro Emscripten cores (`genesis_plus_gx`, `pcsx_rearmed`) are fetched locally by the user via `npm run setup`.
- **ToS-Clean AI Integration:** The Local Agent Bridge uses ordinary local files and `localhost` HTTP/WebSocket endpoints. It never inspects IDE auth tokens, proxies subscriptions, or bypasses provider rate limits. Optional cloud inference uses only your own official API key or local LLM server.
- **Private Data Isolation:** `roms/`, `bios/`, `live_state/`, `local_persona/`, and downloaded `.wasm` cores are strictly `.gitignore`d.

---

## License

MIT License — see [LICENSE](LICENSE).
Third-party Libretro cores downloaded by `npm run setup` remain governed by their respective upstream open-source licenses.
