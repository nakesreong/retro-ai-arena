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
- **Lightweight Real-Time Combat Telemetry (`GET /api/telemetry`) + Persistent Match Chronicles:** Tracks Player 1 inputs, special move attempts, block ratio, HP swings, cornering, and round history in tiny JSON (~150 bytes) so AI agents react fast without burning vision tokens on every tick, and save match summaries in `live_state/match_history/`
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
1. Drop your legally obtained Sega Mega Drive (`.bin`, `.md`, `.gen`, `.smd`, `.zip`) or PlayStation 1 (`.chd`, `.pbp`, `.iso`, or `.cue` + `.bin`) files into `./roms/` — they automatically appear as 1-click launch buttons on **both PC and phone over LAN**.
2. Or simply drag & drop a file directly into the browser window.
3. *(Optional for PS1)*: `pcsx_rearmed` boots with its built-in **HLE BIOS** out of the box. For maximum PS1 compatibility, you may place your own legally dumped PS1 BIOS (e.g. `scph5501.bin`) into `./bios/`.

---

## 🤖 Playing With Your AI via Local Agent Bridge (Antigravity / IDE Agents)

Open this repository as a workspace in **Google Antigravity** (or any local agent IDE). While the browser tab is running at `http://localhost:8765`, `server.js` exposes a standard, **100% ToS-compliant localhost bridge**:

- `live_state/frame.png` & `GET /api/frame.png` — Live arena frame snapshot
- `live_state/match_state.json` & `GET /api/state` — Live match telemetry (console, HP, distance, jumps, tactic, events)
- `POST /api/partner/command` — Send live commands to Player 2:

```bash
# Send live banter to the arena banner
curl -X POST http://localhost:8765/api/partner/command \
  -H "Content-Type: application/json" \
  -d '{"type":"say","text":"Nice read! Switching to anti-air mode!"}'

# Switch tactic & difficulty live
curl -X POST http://localhost:8765/api/partner/command \
  -H "Content-Type: application/json" \
  -d '{"type":"tactic","mode":"anti_air","difficulty":"balanced"}'

# Execute a framed fighting move on Player 2
curl -X POST http://localhost:8765/api/partner/command \
  -H "Content-Type: application/json" \
  -d '{"type":"macro","move":"uppercut"}'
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
