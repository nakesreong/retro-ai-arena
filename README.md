# 🕹️ Retro AI Arena

**Play classic 16-bit & 32-bit fighting games alongside your AI partner — right in your browser or fullscreen on your phone.**

Most retro emulators give you a faceless, input-reading 1995 CPU that cheats on frame 0 and never speaks a word. **Retro AI Arena** flips the script: it puts your own AI coding partner on Player 2 using a neurobiology-inspired **Three-Tier Parallel Brain**:

1. **Tier 0 — Cerebellum (`50 ms` local loop, 0 tokens):** Reads live HP bars, spacing, and character slots directly from emulator WASM RAM (with zero-GPU-readback mode on PS1 MK Trilogy and scanline-locked pixel fallback on other ROMs), executes authentic multi-frame 6-button inputs, combos, gambits, and **live Fatalities / Animalities / Friendships / Babalities / Stage Fatalities** on Player 2 with **humane reaction latency** (`Chill`, `Balanced`, `Fierce`) — zero frame-0 input-reading cheats.
2. **Tier 1 — Fast Sensory Cortex (Optional lightweight model, e.g. Flash Lite / Flash, `< 1s`, zero screenshots):** Subscribes to **zero-screenshot fighter-aware move telemetry** (`p1_special`, `big_swing`, `gambit_resolved` — e.g. instantly recognizing Cyrax's `Green Net` or Sub-Zero's `Ice Ball` in `0 ms` directly from the fighter's movelist) so it reacts briskly to live specials and big trades without waiting on slow frame captures.
3. **Tier 2 — Parallel Prefrontal Cortex (Full reasoning model, 10–20s rolling context window + between matches):** Runs in parallel with your full project/session context and `RIVALRY_MEMORY.md` — picks fighters with intent, adapts pacing (`Sport`, `Predator`, `Sensei`, `Fixed`), talks with you in the live arena chat, teaches moves on screen, tunes its own Cerebellum reflex weights, and remembers who won when you return to work.

You can also run 100% offline with the built-in **Local Cortex**, or plug in the **Official Google Gemini API** or **Local Ollama / LM Studio**.

---

## ✨ Features

- **Dual-Console Offline WebAssembly Engine** (via [Nostalgist.js](https://nostalgist.js.org/) + Libretro):
  - **Sega Mega Drive / Genesis** (`genesis_plus_gx`, full 6-button arcade pad support)
  - **PlayStation 1 (PSX)** (`pcsx_rearmed`, supports `.chd`, `.pbp`, `.iso`, and multi-track `.cue` + `.bin`, with built-in HLE BIOS + optional user BIOS in `./bios/`)
- **Unified 6-Button Fighting Controls** across both consoles (`HP / LP / HK / LK / BLK / RUN`):
  - **Desktop Keyboard + Interactive Key Remapper:** Click any action in Settings (`⚙️`) and press any key to remap (`WASD + Arrows + RShift/RCtrl`, `WASD + UIO/JKL`, or custom — Player 2 dynamically allocates collision-free keys automatically!)
  - **Mobile Fullscreen PWA:** Install directly to your phone's Home Screen over Wi-Fi; features a **gliding 8-way touch D-pad** (pull off quarter-circles without lifting your thumb), ergonomic 6-button arc with haptics, and quick-special macros
- **Full Collapsible Move Guides (`1P` Left Rail + Honest `2P` Repertoire):**
  - Left-side **collapsible accordion move rail** (`Specials`, `Combos`, and color-coded `Finishers` — independently foldable with saved state) covers **all 33 Mortal Kombat Trilogy fighters** (including distinct `Unmasked` vs `Classic Sub-Zero`, `Cyber` vs `Human Smoke`, plus boss cards for `Motaro`, `Goro`, `Kintaro`, `Shao Kahn`, and `Chameleon`) and **10 Tekken 3 / Tekken 1 fighters** (auto-switches roster when you load Tekken!), dynamically translating **both directions and strikes** into Player 1's actual custom keyboard binds.
  - Player 2 draws its combat specials **honestly from its own fighter's entry** in the exact same catalog, executes **pro-level Fatalities, Friendships, Babalities, Animalities & Stage Fatalities** during PS1 MK Trilogy's `FINISH HIM` window (complete with live `dx` distance adjustment and `BLK`-buffered `↑` taps so it never jumps away), and **Show-and-Teach (`show_move`)** demonstrates moves live on screen with Player 1's exact keys!
- **Zero-GPU-Readback PS1 RAM Mode & Crash-Safe Memory (`fsync`):**
  - **Direct Emscripten WASM RAM Reader (`ram_reader.js`):** Reads live console memory (`Module.HEAPU8`) in `< 0.05ms` with **zero WebGL backbuffer readbacks** on PS1 Mortal Kombat Trilogy — giving **exact 0–166 HP**, **live Character Select Move Guide updates**, **RAM-guided BFS `pick_fighter`** (closed-loop 32-slot Character Select navigation in ~0.8s without screenshots), **Human-vs-CPU Tower isolation**, and **RAM-verified special moves**.
  - **Crash-Safe Atomic Persistence (`server/dossier_store.js`):** `session_dossier.json`, `reflex_tuning.json`, and `match_history/*.md` chronicles are written via atomic `fsync` + `.bak` recovery so your series score and rivalry history survive even hard system crashes.
- **1-Click Browser Wake (`⚡ Wake Agent`) + Zero-Token Doorbell (`scripts/wake_doorbell.mjs`):** Leave the lightweight doorbell script running in your IDE at zero token cost — the moment you click **`⚡ Wake Agent`** (or load a ROM / type in arena chat), your IDE agent wakes up, grabs Player 2, and flips the topbar badge to **`🟢 Live`**.
- **Clean ROM Hot-Swap (Zero Audio/WASM Leaks):** Switching between Sega Mega Drive and 700 MB PlayStation 1 discs cleanly tears down Emscripten WASM + `AudioContext` while preserving your live arena chat, fighter selection, and active agent session seamlessly.
- **Dual-Brain Instant Chat Triage (`POST /api/chat/triage`) & Corpus Callosum:** Fast Pilot (`Flash`) replies & acts on quick tactical/banter messages in `< 1s` while deeper messages route straight to your full reasoning model, linked by shared `recentChat`, `cortexBoard`, and an atomic anti-echo gate so both contours speak as one mind.
- **Auto-2P Copilot (`menu_copilot.js`) & Sovereign Pacing:** Automatically claims Player 2 when you browse Character Select, waits for you to lock your fighter before counter-picking, and hits `Continue` after victories — with strict anti-pause lockouts (`e.isTrusted` UI hotkeys, collision-free P2 binds).
- **Temporal Grounding (`GET /api/events/wait`, `GET /api/telemetry`):** Event-driven long-polling with per-event `ageSec`, `stateVersion` delta caching, a real-time `liveNow` snapshot, and `validOnlyInPhase` command guards.
- **Cross-Session Rivalry Memory (`live_state/RIVALRY_MEMORY.md`):** Automatically keeps a compact, IDE-ready Markdown memory of your series score, per-fighter stats, habits, highlights, and match chronicles so your coding partner remembers your lunch-break duels when you return to work!
- **CRT Tube / Crisp Pixel / Soft Retro Filters** so 90s digitized sprites look rich and alive on modern monitors
- **Clean English Default + Instant Bilingual Toggle (`EN / RU`):** Ships in English out of the box with neutral `Player 1` vs `Partner AI` defaults, customizable partner identity/persona, and 1-click `EN / RU` switching in the top bar.
- **Quick Save / Load States** (`F5` / `F8`) & offline `IndexedDB` caching

### Supported Games Matrix

| Tier | Games | Capabilities |
| :--- | :--- | :--- |
| **Tier 1 — Native RAM Telemetry** | **Mortal Kombat Trilogy (PS1)** *(USA Rev 1)* | Zero-GPU-readback WASM RAM HP/coords, live Character Select move rail sync, closed-loop BFS `pick_fighter` across all 32 slots, RAM-verified specials, Tower CPU isolation, **autonomous & Cortex-commanded Finishers** |
| **Tier 2 — Full Move Guide + Pixel Vision** | **UMKT / UMK3 / MK3 (Sega Mega Drive)**, **Tekken 1 & Tekken 3 (PS1)** | Complete collapsible move guides (33 MK / 10 Tekken fighters), auto-remapped 6-button controls, paired scanline-locked HUD parser, Auto-2P Copilot, live dual-brain chat |
| **Tier 3 — Universal BYOR** | Any Sega Mega Drive / PS1 fighting ROM | Plug-and-play Libretro WASM core, custom keyboard + touch PWA controls, local Cerebellum + Live Agent commentary |

---

## 🚀 Quick Start

Requires **Node.js 18+**.

```bash
git clone https://github.com/nakesreong/retro-ai-arena.git
cd retro-ai-arena
npm install
npm run setup   # Downloads open-source Sega MD & PS1 Libretro WASM cores locally
npm start       # Launches http://localhost:8765 (+ shows your LAN URL for phone PWA)
```

On Windows, you can also double-click `Start_Retro_AI_Arena.bat`.

### Loading Your Own Legal ROMs (BYOR)
1. Drop your legally obtained Sega Mega Drive (`.bin`, `.md`, `.gen`, `.smd`, `.zip`) or PlayStation 1 (`.chd`, `.pbp`, `.iso`, or `.cue` + `.bin` — either directly in `./roms/` or neatly inside 1-level subfolders like `./roms/Tekken 3 (USA)/`) — they automatically appear as 1-click launch buttons on **both PC and phone over LAN**.
2. Or simply drag & drop a file directly into the browser window.
3. *(Optional for PS1)*: `pcsx_rearmed` boots with its built-in **HLE BIOS** out of the box. For maximum PS1 compatibility, you may place your own legally dumped PS1 BIOS (e.g. `scph5501.bin`) into `./bios/`.

---

## 🧠 Lunch-Break Duels Your Coding Partner Actually Remembers

Want to take a 10-minute break from debugging, trade uppercuts with your IDE coding partner (**Google Antigravity**, Claude Code, Codex, Cursor), and have them naturally remember who won when you go back to shipping code?

1. **Install the bundled skill:** Copy [`agent_skill/SKILL.md`](agent_skill/SKILL.md) into your IDE's skills folder (or point your agent directly to it).
2. **Plug in `RIVALRY_MEMORY.md`:** Add one line to your `AGENTS.md`, `CLAUDE.md`, or `.cursorrules`:
   ```markdown
   - Shared game memory: read `retro-ai-arena/live_state/RIVALRY_MEMORY.md` to remember our recent Retro AI Arena matches and series score.
   ```
3. **Zero-Token Doorbell (`scripts/wake_doorbell.mjs`):**
   Your IDE agent can run `node scripts/wake_doorbell.mjs` in the background (`0` tokens, `0%` CPU). Clicking **`⚡ Wake Agent`** in the browser (or starting a fight / typing in arena chat) wakes the agent immediately.
4. **Parallel Dual-Stream Setup (Fast Sensory + Parallel Prefrontal):**
   - **Fast Sensory (e.g. Flash Lite / Flash — zero screenshots):** Listens to `GET /api/events/wait?types=p1_special,big_swing,gambit_resolved,show_move_done` and reacts in `< 1s` to live specials and big swings without touching `frame.png`.
   - **Parallel Prefrontal (Full reasoning model — 10–20s context window + between matches):** Listens to `GET /api/events/wait?types=rom_loaded,p1_fighter_locked,round_end,match_exited,callout,player_chat,consolidation_ready` with full awareness of your week/projects + `RIVALRY_MEMORY.md` to sync both fighters (`set_fighters`), counter-pick, shift pacing (`sport`/`predator`/`mentor`), chat live, and write match chronicles.

---

## 🏗️ Modular Architecture

```text
retro-ai-arena/
├── server.js                    # Localhost bridge, WS relay, live agent presence
├── server/
│   ├── dossier_store.js         # Crash-safe fsync dossier, reflex tuning & RIVALRY_MEMORY.md
│   ├── event_bus.js             # Corpus Callosum bus, recentChat, anti-echo gate & triage
│   ├── cortex_proxy.js          # Official Gemini API / OpenAI-compatible proxy
│   └── roms.js                  # Local ROM/BIOS discovery & LAN helpers
├── scripts/
│   ├── setup-cores.mjs          # Fetches official open-source RetroArch WASM cores
│   └── wake_doorbell.mjs        # Zero-token reactive doorbell for IDE agents
├── agent_skill/SKILL.md         # Drop-in skill for Antigravity / Claude Code / Codex / Cursor
└── public/js/
    ├── app.js                   # UI orchestrator & zero-GPU-readback emulator loop
    ├── partner_brain.js         # Tier 0 Cerebellum coordinator
    ├── brain/
    │   ├── finisher_engine.js   # Pro Finishers engine (Fatality/Animality/Friendship/Stage)
    │   ├── gambit_engine.js     # Adaptive mid-round traps & habit punishes
    │   ├── combat_macros.js     # Facing-aware 6-button fighting sequences
    │   └── partner_data.js      # Difficulty profiles, personas & offline banter
    ├── ui/
    │   ├── move_rail.js         # Collapsible left Move Guide accordions & key legends
    │   ├── chat_panel.js        # Live commentary rail, subtitles & badges
    │   └── settings_ui.js       # Key remapper, shaders, BIOS & EN/RU settings
    ├── menu_copilot.js          # Auto-2P Join, RAM BFS pick_fighter & anti-pause lockouts
    ├── ram_reader.js            # Direct WASM Module.HEAPU8 reader (PS1 MKT & Sega MD)
    ├── ram_profiles.js          # Official PS1 MKT 32-slot BFS grid & action classifiers
    ├── vision.js                # Paired scanline-locked HUD parser (pixel fallback)
    ├── telemetry.js             # RAM-verified special detector & rolling 10s opponent habits
    ├── rom_loader.js            # Clean tab-reloading ROM hot-swap & AudioContext teardown
    ├── bridge_client.js         # Resilient WebSocket client & live agent status indicator
    ├── consoles.js              # Sega MD / PS1 / Tekken unified 6-button input maps
    └── movelists.js             # 33 MK Trilogy + 10 Tekken fighters (specials, combos, finishers)
```

---

## 🤖 Local Agent Bridge Reference (`localhost:8765`)

While the browser tab is running at `http://localhost:8765`, `server.js` exposes a standard, **100% ToS-compliant localhost bridge**:

- `GET /api/events/wait?since=0&timeout=20` — Event-driven long-poll returning grounded events (`ageSec`), `liveNow` snapshot, telemetry, and series score
- `live_state/frame.png` & `GET /api/frame.png` — Live arena frame snapshot
- `live_state/RIVALRY_MEMORY.md` & `GET /api/dossier` — Persistent rivalry memory & opponent profile
- `POST /api/partner/command` — Send live commands to Player 2 (supports optional `validOnlyInPhase: "IN_ROUND" | "OUT_OF_MATCH"`):

```bash
# Pick an exact fighter via closed-loop PS1 RAM BFS (zero screenshots!)
curl -X POST http://localhost:8765/api/partner/command \
  -H "Content-Type: application/json" \
  -d '{"type":"pick_fighter","validOnlyInPhase":"OUT_OF_MATCH","fighter":"rain"}'

# Queue or fire a pro Finisher on FINISH HIM (fatality / friendship / babality / animality / stage / auto)
curl -X POST http://localhost:8765/api/partner/command \
  -H "Content-Type: application/json" \
  -d '{"type":"finisher","kind":"fatality","say":"Finish her!"}'

# Send live banter to the arena subtitle & commentary rail
curl -X POST http://localhost:8765/api/partner/command \
  -H "Content-Type: application/json" \
  -d '{"type":"say","text":"Nice read! Switching to anti-air mode!"}'

# Teach a move live on screen (auto-translated into Player 1's keybinds!)
curl -X POST http://localhost:8765/api/partner/command \
  -H "Content-Type: application/json" \
  -d '{"type":"show_move","validOnlyInPhase":"IN_ROUND","id":"subzero_freeze"}'

# Save a match chronicle to live_state/match_history/ & RIVALRY_MEMORY.md
curl -X POST http://localhost:8765/api/match/summary \
  -H "Content-Type: application/json" \
  -d '{"summary":"Lunch break 2-1 in MK Trilogy — Sub-Zero freeze reads were on fire!"}'
```

---

## ⚖️ Legal, BYOR & Provider ToS Compliance

- **Zero Copyrighted Assets:** This repository contains **no ROMs, no game artwork, no BIOS files, and no bundled third-party WASM binaries**. All emulator cores are fetched directly by the user via `npm run setup` from official open-source RetroArch Emscripten builds.
- **100% ToS-Clean AI Integration:**
  - The **Local Agent Bridge** uses ordinary local files and `localhost` HTTP/WebSocket endpoints — it never reads IDE auth tokens, proxies subscriptions, or bypasses provider rate limits.
  - Optional cloud LLM banter uses **only** your own official API key (Google AI Studio Gemini API) or your own local OpenAI-compatible server (Ollama / LM Studio).

---

## 📄 License

MIT License — see [LICENSE](LICENSE).
Third-party Libretro cores (`genesis_plus_gx`, `pcsx_rearmed`) downloaded by `npm run setup` remain governed by their respective upstream open-source licenses.
