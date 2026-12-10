# 🕹️ Retro AI Arena

**Play classic 16-bit & 32-bit fighting games alongside your AI partner — right in your browser or fullscreen on your phone.**

Most retro emulators give you a faceless, input-reading 1995 CPU that cheats on frame 0 and never speaks a word. **Retro AI Arena** flips the script: it puts a customizable, personality-driven **AI Partner** on Player 2 using a neurobiology-inspired **Two-Contour Brain**:

1. **Cerebellum (Reflexes — 0–16 ms local loop):** Reads the live fighting HUD and arena motion directly from the emulator canvas, then executes authentic multi-frame 6-button inputs on Player 2 with **humane reaction latency** (`Chill`, `Balanced`, or `Fierce`) — no unfair zero-frame input reading.
2. **Cortex (Personality & Strategy):** Tracks your patterns (jump-ins, aggression, HP leads), shifts tactics dynamically (`Adaptive`, `Playful`, `Pressure`, `Zoning`, `Anti-Air`, `Defensive`), and talks back in real time — powered either by:
   - **100% Offline Local Cortex** (built-in adaptive heuristics + EN/RU banter across 3 personas, zero API calls),
   - **Official Google Gemini API** (your own [Google AI Studio](https://aistudio.google.com/) API key),
   - **Local LLM / OpenAI-Compatible API** (e.g., Ollama / LM Studio on your own GPU), or
   - **Local Agent Bridge (`localhost:8765`)** so your AI coding/agent IDE (**Google Antigravity**, Claude Code, Codex, Cursor, or scripts) can watch `live_state/frame.png` + `match_state.json` and coach, banter, or throw moves right from your chat session!

---

## ✨ Features

- **Dual-Console Offline WebAssembly Engine** (via [Nostalgist.js](https://nostalgist.js.org/) + Libretro):
  - **Sega Mega Drive / Genesis** (`genesis_plus_gx`, full 6-button arcade pad support)
  - **PlayStation 1 (PSX)** (`pcsx_rearmed`, supports `.chd`, `.pbp`, `.iso`, and multi-track `.cue` + `.bin`, with built-in HLE BIOS + optional user BIOS in `./bios/`)
- **Unified 6-Button Fighting Controls** across both consoles (`HP / LP / HK / LK / BLK / RUN`):
  - **Desktop Keyboard + Interactive Key Remapper:** Click any action in Settings (`⚙️`) and press any key to remap (`WASD + Arrows + RShift/RCtrl`, `WASD + UIO/JKL`, or custom — Player 2 dynamically allocates collision-free keys automatically!)
  - **Mobile Fullscreen PWA:** Install directly to your phone's Home Screen over Wi-Fi; features a **gliding 8-way touch D-pad** (pull off quarter-circles without lifting your thumb), ergonomic 6-button arc with haptics, and quick-special macros
- **Symmetrical Dynamic Move Guides (`1P` Left Rail + Honest `2P` Repertoire):**
  - Left-side collapsible move rail covers **28 Mortal Kombat Trilogy / UMKT fighters** and **10 Tekken 3 / Tekken 1 fighters** (auto-switches roster when you load Tekken!), dynamically translating **both directions and strikes** into Player 1's actual custom keyboard binds (`WASD + Arrows`, etc.).
  - Player 2 draws its combat specials **honestly from its own fighter's entry** in the exact same catalog (`set_fighters`), plus **Show-and-Teach (`show_move`)** demonstrates moves live on screen and prints the exact keys for Player 1!
- **Auto-2P Copilot & Sporting Flow:** Automatically claims Player 2 when you start browsing Character Select, waits for you to lock your fighter (`4.2s` deep-agent counter-pick window) before follow-picking, and hits `Continue` after victories — with dynamic `Sport`, `Predator`, `Sensei`, and `Fixed` pacing.
- **Temporal Grounding + Lightweight Telemetry (`GET /api/events/wait`, `GET /api/telemetry`):** Event-driven long-polling (zero wasted polling tokens!) with per-event `ageSec`, a real-time `liveNow` snapshot, and `validOnlyInPhase` command guards so AI agents never confuse past frames with the live arena state.
- **Cross-Session Rivalry Memory (`live_state/RIVALRY_MEMORY.md`):** Automatically keeps a compact, IDE-ready Markdown memory of your series score, habits, highlights, and match chronicles so your coding partner remembers your lunch-break duels when you return to work!
- **CRT Tube / Crisp Pixel / Soft Retro Filters** so 90s digitized sprites look rich and alive on modern monitors
- **Customizable AI Partner Identity & Bilingual UI (`EN / RU`):** Name Player 1 and your AI Partner, pick or customize their personality, and use `2P Start` + `Pick 2P` to have your AI join 2-Player Versus matches seamlessly
- **Quick Save / Load States** (`F5` / `F8`) & offline `IndexedDB` caching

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
3. **Optional Dual-Stream Setup (Fast Reflex + Deep Strategist):**
   - **Fast tier (e.g. Flash):** Listens to `GET /api/events/wait?types=big_swing,gambit_resolved,show_move_done` for snappy mid-round commentary and gambits.
   - **Deep reasoning tier:** Listens to `GET /api/events/wait?types=rom_loaded,p1_fighter_locked,round_end,match_exited,callout` to inspect `frame.png`, sync both move guides (`set_fighters`), make cheeky counter-picks (like picking Kano into Sonya), and save match chronicles to `RIVALRY_MEMORY.md`.

---

## 🤖 Local Agent Bridge Reference (`localhost:8765`)

While the browser tab is running at `http://localhost:8765`, `server.js` exposes a standard, **100% ToS-compliant localhost bridge**:

- `GET /api/events/wait?since=0&timeout=20` — Event-driven long-poll returning grounded events (`ageSec`), `liveNow` snapshot, telemetry, and series score
- `live_state/frame.png` & `GET /api/frame.png` — Live arena frame snapshot
- `live_state/RIVALRY_MEMORY.md` & `GET /api/dossier` — Persistent rivalry memory & opponent profile
- `POST /api/partner/command` — Send live commands to Player 2 (supports optional `validOnlyInPhase: "IN_ROUND" | "OUT_OF_MATCH"`):

```bash
# Sync both fighters' move guides & Player 2's honest special pool
curl -X POST http://localhost:8765/api/partner/command \
  -H "Content-Type: application/json" \
  -d '{"type":"set_fighters","p1":"sub_zero","p2":"scorpion"}'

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
