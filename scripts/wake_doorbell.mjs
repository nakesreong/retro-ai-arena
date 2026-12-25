#!/usr/bin/env node
// Zero-token, zero-CPU reactive doorbell for Retro AI Arena.
// Runs in the background and blocks on HTTP long-poll (/api/events/wait).
// Exits with code 0 the instant Player 1 clicks "Wake / Позвать", sends a chat
// message, locks a fighter, swaps a ROM, or enters a real (non-Attract-Mode) match.

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __doorbellDir = path.dirname(fileURLToPath(import.meta.url));
function resolveBaseUrl() {
  if (process.env.ARENA_URL) return process.env.ARENA_URL.replace(/\/+$/, "");
  try {
    const pf = path.join(__doorbellDir, "..", "live_state", "server_port.txt");
    if (fs.existsSync(pf)) {
      const p = Number(fs.readFileSync(pf, "utf8").trim());
      if (Number.isInteger(p) && p >= 1024 && p <= 65535) return `http://localhost:${p}`;
    }
  } catch {}
  return "http://localhost:8765";
}

const BASE_URL = resolveBaseUrl();
const WATCH_TYPES = "callout,player_chat,rom_loaded,p1_fighter_locked,match_start";

function parseSinceArg() {
  const idx = process.argv.indexOf("--since");
  if (idx !== -1 && process.argv[idx + 1] !== undefined) {
    const n = Number(process.argv[idx + 1]);
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return null;
}

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} on ${url}`);
  return res.json();
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  let since = parseSinceArg();
  while (since === null) {
    try {
      const st = await fetchJson(`${BASE_URL}/api/state`);
      since = Number(st.eventSeq || 0);
    } catch {
      await sleep(2000);
    }
  }

  while (true) {
    try {
      const url = `${BASE_URL}/api/events/wait?since=${since}&types=${WATCH_TYPES}&timeout=25&role=doorbell`;
      const data = await fetchJson(url);
      const events = Array.isArray(data?.events) ? data.events : [];
      if (!data?.woke || events.length === 0) continue;

      const latestSeq = Math.max(since, ...events.map((e) => Number(e.seq || 0)));
      const st = await fetchJson(`${BASE_URL}/api/state`).catch(() => ({}));

      // Always wake on explicit callout, chat, fighter lock, or ROM load.
      // Ignore match_start if it came from unattended Attract Mode (p1ActiveInSession === false).
      const meaningful = events.filter((ev) => {
        if (ev.type === "callout" || ev.type === "player_chat" || ev.type === "p1_fighter_locked" || ev.type === "rom_loaded") {
          return true;
        }
        if (ev.type === "match_start") {
          return st.p1ActiveInSession !== false;
        }
        return false;
      });

      if (meaningful.length === 0) {
        since = latestSeq;
        continue;
      }

      const payload = {
        woke: true,
        wakeReason: meaningful.map((e) => e.type).join(","),
        prevSeq: since,
        latestSeq,
        romName: st.romName || null,
        system: st.system || null,
        p1ActiveInSession: st.p1ActiveInSession ?? null,
        events: meaningful
      };
      console.log(JSON.stringify(payload, null, 2));
      process.exit(0);
    } catch {
      await sleep(2000);
    }
  }
}

main();
