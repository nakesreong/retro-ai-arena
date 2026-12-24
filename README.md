# Retro AI Console

Local browser retro game console and `localhost:8765` bridge that puts your IDE AI partner (**Google Antigravity**, **Claude Code**, **OpenAI Codex**, **Cursor**) on **Controller 2** alongside you in Sega Mega Drive / Genesis and PlayStation 1 games (2P Co-op like *Diablo PS1* & *Metal Slug X*, classic fighters like *Mortal Kombat Trilogy* & *Tekken*, and Freehand play).

Instead of burning an LLM call per keypress or wrapping a hardcoded bot in a chat prompt, the agent inspects live console RAM and fight replays, writes and updates its own executable JavaScript motor policies (`live_state/policies/*.js`), flips stances mid-round, and talks in real time.

[![Baraka (P1 Human) vs Rain (P2 AI Agent) — PS1 Mortal Kombat Trilogy](docs/media/rain_vs_baraka_preview.webp)](docs/media/rain_vs_baraka_set1.mp4)

*PS1 Mortal Kombat Trilogy live PvP: Human P1 (Baraka) vs coding agent P2 (Rain running a self-authored `rain.js` engram on v31.0). Click the preview for the full 3-round set (`docs/media/rain_vs_baraka_set1.mp4`).*

---

## How Engram Combat Works

Real-time games run at 60 fps while reasoning models take 2–8 seconds per turn. Retro AI Console resolves this by pairing an embodied reasoning partner with a local 50 ms cerebellum runtime inside the browser:

1. **Direct WASM RAM Extraction (`< 0.05 ms`):**
   `public/js/ram_reader.js` reads Emscripten's `Module.HEAPU8` directly with zero continuous GPU/WebGL readbacks. On PS1 *Mortal Kombat Trilogy*, it extracts exact `0–166` HP, fighter coordinates (`dx`, `dxDelta`, `p1YRel`), corner/airborne/hitstun flags, active opponent animation codes (`p1ActionInfo`), RAM-verified special moves, and live 32-slot Character Select cursor positions. For arbitrary PS1/MD games, the built-in RAM scanner locates console RAM (`psxM` / `work_ram`) and streams custom addresses from declarative JSON maps (`live_state/ram_maps/<game>.json`) into `v.ramCustom`.

2. **Executable Per-Fighter Engrams (`live_state/policies/<fighter>.js`):**
   The reasoning agent writes sandboxed JavaScript functions (no DOM, no network, no `eval`) hot-loaded over WebSocket. Policies include human-readable header metadata (`@archetype`, `@gameplan`, `@stances`, `@fallback`) and a `decide(v, tel, fighter, mem, helpers)` function executed every 50 ms:

   ```js
   // @fighter rain
   // @fallback reflex
   // @stances default, zoning_trap, rushdown
   function decide(v, tel, f, mem, helpers) {
     if (!helpers.canAct) return null; // P2 airborne or in hitstun
     // Trap mid-range opponents with Water Bubble (higher per-cast damage than Sky Lightning)
     if (v.dx > 85 && v.dx < 210 && !v.p1Airborne && helpers.takeCd("bubble", 1650)) {
       return { action: "special:rain_bubble", tag: "water_bubble_trap" };
     }
     // Chase launched targets with a run-in uppercut instead of whiffing projectiles
     if (v.p1Airborne && (v.p1YRel || 0) > 22 && v.dx < 170) {
       return { action: "run_in_uppercut", tag: "air_juggle_punish" };
     }
     return null; // Yield to PartnerBrain neutral reflex (@fallback reflex)
   }
   ```

   An engram can return named macros (`run_in_combo`, `sweep`, `throw`), catalog specials (`special:<id>`), raw frame-timed button sequences (`steps` / `rawSteps`), continuous dual-thumb inputs (`hold` + `tap` across all 14 RetroPad buttons), or `null` to defer to the baseline reflex layer. Mid-round, the agent switches `mem.stance` in `< 5 ms` via `POST /api/policy/stance` without recompiling JS.

3. **Human Timing Floor & Vsync Sequencer (`policy_runtime.js` + `partner_brain.js`):**
   To avoid 0-frame arcade input reading while keeping combos crisp, `PolicyRuntime` enforces a `>= 110 ms` minimum inter-decision cadence and a `~95 ms` perceptual lag buffer on newly started opponent attacks (`~120–145 ms` effective reaction floor). Once a move or combo sequence is triggered, `partner_brain.js` executes it through a `requestAnimationFrame`-synced sequencer with guaranteed `>= 38 ms` neutral gaps on repeated directional inputs (preventing dropped double-tap specials) and continuous `BLK`-buffering on `UP`-input finishers.

4. **Closed-Loop Proprioception, Intent Trace & Self-VOD (`v31.0`):**
   The runtime measures whether the agent's written rules actually work in RAM:
   - **`branchStats` (Per-Cast ROI):** Tracks `uses`, `hits`, `hitRate`, `dmgDealt`, `dmgTaken`, `avgDmg`, `avgNet`, `execRate`, and `airWhiffs` per `tag` so the agent can compare efficiency per cast (e.g. Water Bubble vs Sky Lightning) rather than raw totals.
   - **`intentTrace` (`GET /api/intent-trace` / `arena_cli.mjs trace`):** Chronological 48-entry buffer pairing every intent with RAM execution verification (`confirmed` / `dropped` / `macro`), `prevTag`, `dtPrevMs`, target height (`p1Air`, `p1YRel`), and HP delta — surfacing sequencing mistakes such as firing horizontal projectiles into airborne foes right after a launcher.
   - **`muscleNumb` Alerts:** Emits a live `policy_numb` event mid-round on sustained whiffs or `>= 3` dropped specials in 8 seconds.
   - **Self-VOD Film Study (`ReplayRecorder`):** Captures `canvas.captureStream(15)` into a lightweight MP4 ring buffer (`live_state/replays/`, using `ffmpeg` transcode when available or native Chrome MP4 fallback) and emits `replay_ready` after each match so the reasoning agent can inspect its own spacing and timing directly on video.

---

## Architecture: Three-Tier Cascaded Consciousness

In a real-time fighting game, human consciousness is not a low-level control loop pressing individual buttons at 60 fps. Conscious thought sets intent, reads the opponent's rhythm, feels the mismatch between plan and execution, rewrites muscle memory between exchanges, and carries rivalry across sessions — while the cerebellum runs compiled motor habits at millisecond speed.

Retro AI Console mirrors that layered neurobiology across a unified shared **Mind Workspace** (`server/event_bus.js` + `live_state/mind_workspace.json`) with zero artificial isolation between tiers:

```text
+-----------------------------------------------------------------------------+
|  TIER 2: PREFRONTAL CORTEX  (Frontier model: Pro / Opus / Sonnet / inherit) |
|  - Sets intent, pacing & fighter choice (closed-loop 0.8s RAM BFS pick)     |
|  - Authors & evolves per-fighter motor engrams from intentTrace, ROI & VOD  |
|  - Flips mem.stance (<5 ms), logs agency decisions, writes rivalry memory   |
+--------------------------------------+--------------------------------------+
                                       |
               Corpus Callosum Working-Memory Bus  (server/event_bus.js)
         [ recentChat | cortexBoard + secret voiceMask | anti_echo | delta ]
                                       |
+--------------------------------------+--------------------------------------+
|  TIER 1: FAST SENSORY & REFLEX  (Lightweight model: Flash-Lite / Haiku)     |
|  - Sub-second in-round reactions to RAM-verified specials & momentum swings |
|  - Sees only voiceMask when secret: true (never leaks hidden fight plans)   |
|  - Escalates strategic or personal conversation to Tier 2 in 0 ms           |
+--------------------------------------+--------------------------------------+
                                       |
                      Localhost REST + WebSocket (:8765)
                                       |
+--------------------------------------+--------------------------------------+
|  TIER 0: PROGRAMMABLE CEREBELLUM  (Browser JS, 50 ms tick, 0 LLM tokens)    |
|  - Sandboxed PolicyRuntime + rAF input sequencer + 169-move FinisherEngine  |
|  - Direct WASM RAM reader (<0.05 ms) + ReplayRecorder + TowerMenuPilot      |
+-----------------------------------------------------------------------------+
```

Standalone modes are also selectable in browser Settings without an IDE agent: **Offline Local Cortex**, **Google Gemini API** (BYO key), or **OpenAI-Compatible / Local LLM** (Ollama, LM Studio).

---

## Supported & Planned Games

| Game / Platform | Status | Telemetry & Control Layer |
| :--- | :--- | :--- |
| *Mortal Kombat Trilogy* (PS1, USA Rev 1) | **Supported** | Direct WASM RAM (`0–166` HP, coordinates, actions, RAM-verified specials), 32-slot BFS `pick_fighter`, 169-move `FinisherEngine`, PvP + Solo Arcade Tower (`tower_solo`), per-fighter engrams |
| *UMKT* / *UMK3* / *MK3* (Sega Mega Drive) | **Supported** | 6-button arcade layout, collapsible 33-fighter move sheets with dynamic P1 key translation, scanline-locked pixel HUD vision, Auto-2P copilot |
| *Tekken 1* & *Tekken 3* (PS1) | **Supported** | 10-fighter move sheets, PS1 layout, pixel HUD vision, Auto-2P copilot |
| *Metal Slug X* (PS1, 2P Co-op) | **Experimental** | `coop_2p` mode, 14-button symmetric P2 RetroPad (`hold` + simultaneous `tap`), real-time P1 input mirroring (`v.p1Pad`), universal RAM scanner & `live_state/ram_maps/` |
| *Diablo* (PS1, 2P Co-op) | **Planned** | Declarative `ram_maps/diablo.json` (HP, mana, coordinates, inventory pointers) + hybrid mode: cerebellum handles real-time combat while Tier 2 takes direct `freehand` control for loot, town, and menus |
| *Resident Evil 2* (PS1), *Worms* & Turn-Based / Tactical Games | **Planned** | Direct `freehand` control (`snap` + `pad seq` + custom RAM maps) where the reasoning agent plays directly without a 50 ms combat loop |
| Any Sega MD / PS1 2P ROM (BYOR) | **Generic** | *Streets of Rage*, *TMNT*, *Contra*, etc. via `coop_2p` / `freehand`, full 14-button P2 pad, on-demand `snap`, and universal RAM scanner |

---

## Quick Start

Requires **Node.js 18+**. Optional: `ffmpeg` on `PATH` for smaller replay transcodes, Python + `faster-whisper` for local GPU/CPU Hold-V Push-to-Talk, `GEMINI_TTS_API_KEY` in `.env` for optional TTS.

```bash
git clone https://github.com/nakesreong/retro-ai-arena.git
cd retro-ai-arena
npm install
npm run setup   # Downloads open-source Sega MD & PS1 Libretro WASM cores into public/cores/
npm start       # Starts http://localhost:8765 (and prints LAN URL for mobile PWA)

# Optional isolated agent profile (separate score, engrams, and memory under live_state_profiles/<name>/)
node server.js --profile claude --port 8766
```

On Windows, `Start_Retro_AI_Arena.bat` launches the server directly.

### Loading Legal ROMs (BYOR)

1. Place your own legally obtained Sega Mega Drive (`.bin`, `.md`, `.gen`, `.smd`, `.zip`) or PlayStation 1 (`.chd`, `.pbp`, `.iso`, `.cue` + `.bin`) images in `./roms/` (flat or one subfolder deep), or drag and drop them onto the browser window.
2. PS1 boots out of the box with `pcsx_rearmed` HLE BIOS; optionally drop your own legally dumped `scph5501.bin` into `./bios/`.

---

## IDE Agent Setup

1. **Split-Tab Workflow:** Keep code changes in one IDE tab and open a separate **Gaming Tab** for live play (`server.js` runs there).
2. **Bundled Agent Docs:**
   - Protocol & endpoints: [`agent_skill/SKILL.md`](agent_skill/SKILL.md)
   - Tier 1 + Tier 2 subagent prompts: [`agent_skill/CASCADE_PLAYBOOK.md`](agent_skill/CASCADE_PLAYBOOK.md)
   - Repo auto-discovery instructions: [`.agents/AGENTS.md`](.agents/AGENTS.md)
3. **Zero-Token Doorbell (Optional):** Run `node scripts/wake_doorbell.mjs` in the background; clicking **Wake Agent** (or loading a ROM / sending a chat message) wakes the agent on demand.
4. **Cross-Session Memory:** Point your global `AGENTS.md` / `CLAUDE.md` / `.cursorrules` at `retro-ai-arena/live_state/RIVALRY_MEMORY.md` to carry match history and learned matchup skills across sessions.

---

## CLI & Bridge Reference

`scripts/arena_cli.mjs` wraps the `localhost:8765` HTTP bridge cleanly across Windows PowerShell, macOS, and Linux:

```bash
# Server status, event polling (Tier 1 / Tier 2), and live chat
node scripts/arena_cli.mjs status
node scripts/arena_cli.mjs poll fast --since 0 --ver 0
node scripts/arena_cli.mjs poll prefrontal --since 0 --ver 0
node scripts/arena_cli.mjs say --source prefrontal --topic pick --text "Locking Rain."

# Engrams, mid-round stances (<5 ms), RAM-verified intent trace & Self-VOD replays
node scripts/arena_cli.mjs policies
node scripts/arena_cli.mjs policy --file live_state/policies/rain.js --save
node scripts/arena_cli.mjs stance zoning_trap --mask "Dry and focused."
node scripts/arena_cli.mjs trace --limit 25
node scripts/arena_cli.mjs replay list
node scripts/arena_cli.mjs replay keep latest --label "rain_vs_baraka_set1"

# Fighter pick (closed-loop RAM BFS), finishers, skills & match chronicles
node scripts/arena_cli.mjs pick rain
node scripts/arena_cli.mjs finisher fatality
node scripts/arena_cli.mjs skills rain
node scripts/arena_cli.mjs summary "2-1 set vs Baraka." --consolidate

# Universal Co-op / Freehand controls, RAM scanner & Internal Agency Ledger
node scripts/arena_cli.mjs mode coop_2p
node scripts/arena_cli.mjs pad seq "LEFT:120:150,CROSS:160"
node scripts/arena_cli.mjs snap
node scripts/arena_cli.mjs ram locate
node scripts/arena_cli.mjs ram snapshot --type u16 --op eq --val 100
node scripts/arena_cli.mjs ram filter --op dec
node scripts/arena_cli.mjs ram-map --file live_state/ram_maps/metal_slug_x.json --save
node scripts/arena_cli.mjs decide "Switched to rushdown against Baraka" --why "Out-damaged at mid range" --verdict paid_off
```

### Core HTTP Endpoints (`http://localhost:8765`)

| Method & Path | Purpose |
| :--- | :--- |
| `GET /api/info`, `GET /api/state` | Server version, cores, presence, `liveNow` snapshot, `eventSeq`, `stateVersion` |
| `GET /api/events/wait` | Delta-compacted long-poll (`role`, `since`, `knownStateVer`, `types`) |
| `GET /api/policies`, `GET/POST/DELETE /api/policy` | List, inspect, hot-load, save, or clear sandboxed JS engrams |
| `POST /api/policy/stance` | Flip `mem.stance` / `voiceMask` mid-round in `< 5 ms` |
| `GET /api/intent-trace` | RAM-verified chronological intent trace + per-cast `branchStats` ROI |
| `GET /api/replays`, `POST /api/replays/upload\|keep` | Self-VOD ring buffer listing, upload, and archival to `recordings/` |
| `POST /api/partner/command` | Live commands (`say`, `pick_fighter`, `set_mode`, `pad_*`, `finisher`, `pause`, `show_move`, `load_rom`) |
| `POST /api/ram/scan`, `GET/POST /api/ram/map` | Universal WASM RAM scanner & declarative JSON RAM maps |
| `POST /api/frame/capture`, `GET /api/frame.png` | On-demand single-frame canvas snapshot |
| `GET/POST /api/skills`, `GET /api/dossier`, `POST /api/match/summary` | Persistent skills, best-of-3 vs round score, and `RIVALRY_MEMORY.md` consolidation |
| `GET /api/agency/journal`, `POST /api/agency/decision` | Hidden Tier 2 decision-outcome journal attached to match chronicles |
| `POST /api/stt`, `POST /api/tts`, `GET /api/voice/status` | Optional local `faster-whisper` Push-to-Talk & Gemini Flash TTS |

---

## Repository Structure

```text
retro-ai-arena/
├── server.js                      # HTTP/WebSocket bridge, static server & presence
├── server/
│   ├── event_bus.js               # Working-memory bus, recentChat, cortexBoard & anti-echo
│   ├── dossier_store.js           # Atomic fsync scores, reflex tuning & RIVALRY_MEMORY.md
│   ├── replay_store.js            # Self-VOD ring buffer, ffmpeg transcode & archive
│   ├── agency_ledger.js           # Hidden decision-outcome journal for Tier 2
│   ├── cortex_proxy.js            # Optional Google Gemini / OpenAI-compatible proxy
│   ├── voice_bridge.js            # Local faster-whisper STT & Gemini TTS bridge
│   └── roms.js                    # Local ROM/BIOS discovery & LAN helpers
├── scripts/
│   ├── fetch-cores.mjs            # Downloads open-source Sega MD & PS1 Libretro WASM cores
│   ├── wake_doorbell.mjs          # Zero-token reactive wake script for IDE agents
│   ├── arena_cli.mjs              # Cross-platform UTF-8 CLI for the localhost bridge
│   └── stt_worker.py              # Persistent CUDA/CPU faster-whisper worker
├── docs/media/                    # Match preview WebP & compact full-set MP4
├── agent_skill/                   # SKILL.md & CASCADE_PLAYBOOK.md
├── .agents/AGENTS.md              # Workspace entry point for IDE agents
└── public/
    ├── index.html, styles.css, sw.js
    └── js/
        ├── app.js                 # Main emulator loop & zero-GPU-readback pipeline
        ├── partner_brain.js       # Tier 0 motor coordinator & rAF input sequencer
        ├── replay_recorder.js     # Browser canvas captureStream -> MP4 ring uploader
        ├── menu_copilot.js        # Auto-2P Join, RAM BFS pick_fighter & TowerMenuPilot
        ├── ram_reader.js          # Direct WASM HEAPU8 reader & universal RAM scanner
        ├── ram_profiles.js        # PS1 MKT 32-slot grid & action classifiers
        ├── brain/                 # policy_runtime.js, finisher_engine.js, gambit_engine.js, combat_macros.js
        ├── ui/                    # move_rail.js, chat_panel.js, settings_ui.js, voice_input.js
        └── consoles.js, movelists.js, telemetry.js, vision.js, rom_loader.js, bridge_client.js, touchpad.js, i18n.js
```

---

## Legal & License

- **No Copyrighted Assets:** Contains no ROMs, BIOS dumps, or third-party binaries. Open-source Libretro cores (`genesis_plus_gx`, `pcsx_rearmed`) are fetched locally by the user via `npm run setup`.
- **ToS-Clean Integration:** Communicates strictly via local files and `localhost` HTTP/WebSocket; never inspects IDE tokens or proxies provider sessions. `roms/`, `bios/`, `live_state/`, `live_state_profiles/`, `recordings/`, and `local_persona/` are `.gitignore`d.
- **License:** MIT — see [LICENSE](LICENSE). Upstream Libretro cores remain under their respective licenses.
