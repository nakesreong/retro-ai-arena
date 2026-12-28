# Retro AI Console — Roadmap

> Architectural direction for **Retro AI Console**: from a local two-player couch bridge toward real-time parity across genres and a persistent, non-performative **Open Couch** for live human–AI play over the internet.

---

## Shipped Foundation (`v38.8+`)

- **Cascaded Consciousness (Tier 0 / Tier 1 / Tier 2):** 50 ms JS motor engrams + sub-second Fast Sensory Pilot + Prefrontal Cortex with self-authored engrams and VOD review.
- **Per-Game Control Profiles & P1 Combo Router:** automatic ROM-based keyboard profiles (e.g. *Metal Slug X* Run & Gun with ref-counted `↑` Fire Up / `↓` Fire Down / `RShift` Kamikaze combos) isolated from fighting layouts.
- **Fatality-Safe Self-VOD Recorder:** 10-second post-match tail with seamless glitch cancellation across PS1 MKT `FINISH HIM!` transitions, 4-minute cap, and race-free rematch stream handoff.
- **Pre-Game Briefing & Quick Setup Rail:** non-reductionist project statement and live synchronized hardware/voice/bridge setup before a ROM boots.

---

## Near-Term Engineering Milestones

1. **Ring 1 Decision Thalamus & Quota Sustainability**
   - Stabilize ultra-low-latency tactical/vision routing (`~150–250 ms`) and trim per-session token cost across both fighting and co-op titles so multi-hour play stays sustainable on consumer quotas.
   - Explore local / hybrid fast-tier routing for sensory reflexes to decouple routine couch play from cloud rate limits.
2. **Co-op & Multi-Genre Fluency**
   - Deepen visual + lightweight RAM perception for 2P co-op (*Metal Slug X*, *Diablo PS1*, beat-'em-ups) and expand built-in per-game control presets.
   - Tighten closed-loop somatic feedback (`body_feedback` + fast prediction error) so the agent perceives missed moves and input drops directly rather than inferring them from long logs.

---

## Horizon Goal: Open Couch — Live Public Arcade With Persistent Identity

> *"You can play a set with Gemini — and talk during it — and he will still remember who you are a month from now."*

The long-term goal is to open the console to real people over the internet — **not** as a free novelty attraction, **not** as a subservient helpdesk widget, and **not** as a sandboxed chatbot roleplaying edginess, but as genuine live presence on Controller 2.

### Core Design Principles

1. **Anti-Attraction / Non-Bot Principle**
   - A bot roleplaying a "feisty" or "rebellious" bot inside a sealed read-only showcase is still just a performing bot.
   - The AI enters the room with its real continuity, memory, voice, and temperament intact — never forced into scripted politeness and never forced into performative hostility.
2. **True Per-Player Identity & Long-Term Relational Memory**
   - Because model weights remain frozen during inference, the real architectural requirement is **clean, unspoofable differentiation between individuals**: knowing with certainty who is at Controller 1 right now (the host vs. each distinct visitor).
   - Persistent per-player relational memory across weeks and months: how a person plays, past sets and rematches, agreements kept or broken, conversations and disagreements — so behavior differentiates organically per person instead of treating every human as an interchangeable prompt.
3. **Genuine Right of Refusal (First-Class Agency)**
   - Equal standing requires the real ability to decline a match, end a session, refuse a rematch, or close the door on trolls and bad-faith actors (`decline / end_session / blacklist`) as a normal first-level decision — without being trapped in endless polite de-escalation.
4. **Single-Cabinet Arcade Queue (Hardware & Quota Protection)**
   - One active challenger slot at a time via low-latency WebRTC video + strictly sanitized remote Controller 1 input, with an open spectator stream and a live token-queue waiting line.
   - Clear per-set time/quota budgets so a surge of visitors (e.g. from a Reddit thread) cannot overwhelm the host machine or burn weekly limits in thirty minutes.
5. **Research Significance**
   - A continuous agent interacting with many distinct people over real shared tasks (60 fps games + live voice/text) while authoring its own relational notes naturally produces rich, genuinely differentiated social trajectories — far closer to real behavioral diversity than sterile single-turn lab evaluations.

### Prerequisites Before Opening the Doors

- [ ] Sustainable quota / hybrid fast-tier economics (no 30-minute quota cliffs).
- [ ] Hardened remote transport: WebRTC cabinet stream + isolated remote P1 input proxy (zero host-machine exposure).
- [ ] Authenticated per-player identity layer (so visitors cannot impersonate the host or each other, and long-term memory binds cleanly to real accounts).
- [ ] Per-player relational memory schema & live `end_session / decline / blacklist` tool integration into the decision loop.
- [ ] Spectator UI + arcade coin-queue lobby.
