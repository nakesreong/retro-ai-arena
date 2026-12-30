#!/usr/bin/env node
// Cross-platform CLI helper for Retro AI Arena's Local Agent Bridge.
// Eliminates curl / PowerShell / bash UTF-8 quoting issues so any IDE agent
// (Antigravity, Claude Code, Codex, Cursor) can run the 3-tier cascade cleanly.

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __cliDir = path.dirname(fileURLToPath(import.meta.url));
function resolveArenaBaseUrl() {
  if (process.env.ARENA_URL) return process.env.ARENA_URL.replace(/\/+$/, "");
  try {
    const portFile = path.join(__cliDir, "..", "live_state", "server_port.txt");
    if (fs.existsSync(portFile)) {
      const p = Number(fs.readFileSync(portFile, "utf8").trim());
      if (Number.isInteger(p) && p >= 1024 && p <= 65535) return `http://localhost:${p}`;
    }
  } catch {
    // Fallback to default 8765
  }
  return "http://localhost:8765";
}

const BASE_URL = resolveArenaBaseUrl();

const STREAM_PROFILES = {
  fast: {
    role: "fast",
    compact: "1",
    timeout: 30,
    types: "p1_special,big_swing,gambit_resolved,round_end,match_exited,show_move_done,finish_him_ready,p2_finisher_attempt,menu_timer_ticking,player_chat,agreement_updated,body_feedback,ram_trigger,world_shift,mind_nudge"
  },
  prefrontal: {
    role: "agent",
    compact: "0",
    timeout: 35,
    types: "rom_loaded,char_select_entered,pick_paused_for_engram,p1_fighter_locked,round_end,match_exited,replay_ready,callout,escalate_chat,body_feedback,consolidation_ready,policy_loaded,engram_autoloaded,stance_changed,policy_numb,session_mode_changed,ram_map_loaded,ram_trigger,world_shift,mind_nudge,real_world_pulse"
  },
  tower: {
    role: "agent",
    compact: "0",
    timeout: 35,
    types: "rom_loaded,tower_match_won,tower_match_lost,tower_menu,tower_auto_paused,tower_destiny_selected,replay_ready,ram_p2_pick_failed,char_select_entered,match_exited,policy_numb,policy_loaded,engram_autoloaded,agreement_updated,body_feedback,consolidation_ready,callout,player_chat,session_mode_changed,mind_nudge,real_world_pulse"
  },
  all: {
    role: "agent",
    compact: "0",
    timeout: 30,
    types: ""
  }
};

function parseFlags(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else {
      positional.push(a);
    }
  }
  return { positional, flags };
}

async function readStdin() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString("utf8").trim();
}

async function httpJson(method, path, body = undefined) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json; charset=utf-8" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = { raw: text };
  }
  if (!res.ok) {
    console.error(JSON.stringify({ ok: false, status: res.status, path, error: parsed }, null, 2));
    process.exit(1);
  }
  return parsed;
}

async function runBlockingPoll(profileKey, { since = null, ver = 0, mindVer = 0, chatId = 0, chunkTimeout = null, onceOnly = false, maxWaitSec = null } = {}) {
  const prof = STREAM_PROFILES[String(profileKey || "all").toLowerCase()];
  if (!prof) {
    console.error(`Unknown poll stream "${profileKey}". Use: fast | prefrontal | tower | all`);
    process.exit(2);
  }
  let curSince = since !== null && Number.isFinite(Number(since)) ? Number(since) : null;
  if (curSince === null) {
    const st = await httpJson("GET", "/api/state");
    curSince = Number(st.eventSeq || 0);
  }
  const cTimeout = chunkTimeout !== null && Number.isFinite(Number(chunkTimeout)) ? Number(chunkTimeout) : prof.timeout;
  const maxW = maxWaitSec !== null && Number.isFinite(Number(maxWaitSec)) ? Number(maxWaitSec) : onceOnly ? cTimeout : 600;
  const startedMs = Date.now();

  const buildQs = (tSec) => {
    const qs = new URLSearchParams({
      since: String(Math.max(0, curSince)),
      timeout: String(Math.min(45, Math.max(1, Math.round(tSec)))),
      role: prof.role,
      compact: prof.compact
    });
    if (ver > 0) qs.set("knownStateVer", String(ver));
    if (mindVer > 0) qs.set("knownMindVer", String(mindVer));
    if (chatId > 0) qs.set("knownChatId", String(chatId));
    if (prof.types) qs.set("types", prof.types);
    return qs;
  };

  let lastData = null;
  while (true) {
    const elapsedSec = (Date.now() - startedMs) / 1000;
    const remainSec = maxW > 0 ? Math.max(1, maxW - elapsedSec) : cTimeout;
    const tSec = Math.min(cTimeout, remainSec);
    try {
      const res = await fetch(`${BASE_URL}/api/events/wait?${buildQs(tSec).toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      lastData = data;
      if (data.woke || onceOnly) return data;
      if (Number.isFinite(Number(data.seq)) && Number(data.seq) > curSince) {
        curSince = Number(data.seq);
      }
    } catch (err) {
      if (onceOnly) {
        console.error(JSON.stringify({ ok: false, error: err.message }));
        process.exit(1);
      }
      await new Promise((r) => setTimeout(r, 1200));
    }
    if (maxW > 0 && (Date.now() - startedMs) / 1000 >= maxW) {
      return lastData || { woke: false, seq: curSince, events: [] };
    }
  }
}

async function maybeChainPoll(actionResp, flags) {
  const targetStream = flags["and-poll"];
  if (!targetStream) {
    console.log(JSON.stringify(actionResp));
    return;
  }
  const streamName = targetStream === true ? "fast" : String(targetStream).toLowerCase();
  let since = Number.isFinite(Number(actionResp?.seq)) ? Number(actionResp.seq) : null;
  let ver = Number.isFinite(Number(actionResp?.stateVersion)) ? Number(actionResp.stateVersion) : (flags.ver !== undefined ? Number(flags.ver) : 0);
  let mindVer = Number.isFinite(Number(actionResp?.mindVersion)) ? Number(actionResp.mindVersion) : (flags["mind-ver"] !== undefined ? Number(flags["mind-ver"]) : 0);
  let chatId = Number.isFinite(Number(actionResp?.lastChatId)) ? Number(actionResp.lastChatId) : (flags["chat-id"] !== undefined ? Number(flags["chat-id"]) : 0);
  if (since === null) {
    const st = await httpJson("GET", "/api/state");
    since = Number(st.eventSeq || 0);
    if (!ver) ver = Number(st.stateVersion || 0);
    if (!mindVer) mindVer = Number(st.mindVersion || 0);
    if (!chatId) chatId = Number(st.lastChatId || 0);
  }
  const pollData = await runBlockingPoll(streamName, {
    since,
    ver,
    mindVer,
    chatId,
    chunkTimeout: flags.timeout !== undefined ? Number(flags.timeout) : null,
    onceOnly: Boolean(flags.once),
    maxWaitSec: flags["max-wait"] !== undefined ? Number(flags["max-wait"]) : null
  });
  console.log(JSON.stringify({ act: actionResp, poll: pollData }));
}

function printUsage() {
  console.log(`Retro AI Console CLI (${BASE_URL})

Usage:
  node scripts/arena_cli.mjs status
  node scripts/arena_cli.mjs poll <fast|prefrontal|tower|all> [--since <seq>] [--ver <stateVer>] [--mind-ver <mindVer>] [--chat-id <lastChatId>] [--max-wait <sec=600>] [--once]
  node scripts/arena_cli.mjs mind [--felt "<mood>: <note>"] [--moment "<1st-person flash>"] [--kind <felt|notice|turning_point|banter|real_world>] [--by <fast|prefrontal>] [--wake-deep] [--hyp "<text>"] [--intent "<text>"] [--remind "<text>"] [--meta key=val] [--pocket '<json>']
  node scripts/arena_cli.mjs recall "<query>" | --recent   (on-demand episodic memory lookup in AI Mirror)
  node scripts/arena_cli.mjs clock                         (live local time, NOC shift status & external cross-chat cues)
  node scripts/arena_cli.mjs meter [start|stop] [--label "<name>"] [--quota <5h%>] [--quota-weekly <wk%>] [--scope <gaming|all>] [--notes "<text>"]
  node scripts/arena_cli.mjs body [--role fast|deep] [--md] (role-scoped live body schema, fingerMap & moves)
  node scripts/arena_cli.mjs act --hands <keep|drop|guard|pause|resume|clear_rules> [--sec <N>] [--no-finishers] [--no-specials] [--no-throws] [--no-sweeps] [--no-block] [--no-attack] [--let-p1-finish] [--note "<text>"] [--pad-press "BTN1,BTN2"] [--pad-hold "BTN"] [--pad-release] [--finisher [kind]] [--stance <name>] [--pick <fighter>] [--pause-on-round] [--and-poll <fast|prefrontal|tower>] [--felt "<mood>: <note>"] [--moment "<flash>"] [--hyp "<private>"] [--intent "<private>"] [--remind "<text>"] [--meta k=v] [--decide "<private>"] [--why "<why>"] [--wake-deep] [--source <fast_pilot|prefrontal>] [--topic <topic>] [--say "<msg>"] [--reply-to <seq>] [--triage <handled|escalate>] [--reason "<why>"]
  node scripts/arena_cli.mjs agree <status|hold|go|set|clear> [--sec <N>] [--guard] [--no-finishers] [--no-specials] [--no-throws] [--no-sweeps] [--no-block] [--no-attack] [--let-p1-finish] [--note "<text>"] [--source <fast_pilot|prefrontal>] [--say "<msg>"]
  node scripts/arena_cli.mjs pause <on|off|toggle> [--source <fast_pilot|prefrontal>] [--say "<msg>"]
  node scripts/arena_cli.mjs tower [--limit 20] [--column <novice|warrior|master|champion>] [--autopause <on|off>]
  node scripts/arena_cli.mjs replay [list|latest|keep <label>|auto <on|off|tower>|start|stop] [--id <replayId>] [--limit 10]
  node scripts/arena_cli.mjs trace                        (inspect RAM-verified combat intent timeline & per-cast branch ROI)
  node scripts/arena_cli.mjs say --source <fast_pilot|prefrontal> --text "<message>" [--topic <topic>] [--reply-to <seq>] [--force] [--board '<json>']
  node scripts/arena_cli.mjs cmd '<json>'                 (or pass - to read JSON from stdin)
  node scripts/arena_cli.mjs pick <fighter> [--say "<msg>"]
  node scripts/arena_cli.mjs finisher [kind=auto] [--say "<msg>"]
  node scripts/arena_cli.mjs triage --seq <seq> --action <handled|escalate> [--text "<msg>"] [--reason "<reason>"]
  node scripts/arena_cli.mjs board '<json>'
  node scripts/arena_cli.mjs policy [--file <path> | --code '<js>' | -] [--name "<name>"] [--mode <fighting_2p|coop_2p|freehand>] [--intent "<secret>"] [--mask "<voiceMask>"] [--fighter <id>] [--stance <name>] [--save] [--secret true|false] [--ttl <rounds>]
  node scripts/arena_cli.mjs policy --clear | --status
  node scripts/arena_cli.mjs policies
  node scripts/arena_cli.mjs stance <name> [--patch '<json>'] [--mask "<voiceMask>"] [--why "<rationale>"] [--say "<msg>"]
  node scripts/arena_cli.mjs mode <fighting_2p|tower_solo|coop_2p|freehand> [--say "<msg>"]
  node scripts/arena_cli.mjs pad <press|hold|release|seq> [BTN1,BTN2,... | "LEFT:120:150,CROSS:160"] [--ms 120] [--merge]
  node scripts/arena_cli.mjs snap [--width 512]
  node scripts/arena_cli.mjs ram <status|locate|snapshot|filter|read|hexdump> [--op <eq|neq|gt|lt|inc|dec|changed|unchanged|range|delta>] [--val <n>] [--min <n>] [--max <n>] [--type <u8|s8|u16|s16|u32|u16be>] [--offset <0x...>] [--len 64] [--limit 40] [--fields '<json>']
  node scripts/arena_cli.mjs ram-map [--list | --file <path> | --json '<json>' | --save | --clear]
  node scripts/arena_cli.mjs decide "<my decision>" [--why "<rationale>"] [--kind <tactical|reflection|stance_switch|policy_author>] [--verdict <paid_off|backfired|mixed|noted>] [--outcome "<summary>"] [--resolve <id|last>]
  node scripts/arena_cli.mjs agency [--limit 20]
  node scripts/arena_cli.mjs skills [fighter]
  node scripts/arena_cli.mjs skills --set '<json>'       (or pass - to read JSON from stdin)
  node scripts/arena_cli.mjs tune '<json>'
  node scripts/arena_cli.mjs summary "<chronicle>" [--consolidate] [--tower]
`);
}

async function main() {
  const [subcmd, ...rest] = process.argv.slice(2);
  if (!subcmd || subcmd === "-h" || subcmd === "--help") {
    printUsage();
    process.exit(0);
  }

  const { positional, flags } = parseFlags(rest);

  if (subcmd === "status") {
    const [info, state, dossier] = await Promise.all([
      httpJson("GET", "/api/info"),
      httpJson("GET", "/api/state"),
      httpJson("GET", "/api/dossier")
    ]);
    console.log(
      JSON.stringify(
        {
          version: info.version,
          wsClients: info.wsClients,
          agentActive: info.agentActive,
          eventSeq: state.eventSeq,
          stateVersion: state.stateVersion,
          mindVersion: state.mindVersion || 1,
          lastChatId: state.lastChatId || 0,
          liveNow: state.liveNow,
          matchScore: dossier.matchScore || { p1: 0, p2: 0 },
          matchesPlayed: dossier.matchesPlayed || 0,
          currentSet: dossier.currentSet || { p1: 0, p2: 0 },
          roundScore: dossier.seriesScore || null,
          roundsPlayed: dossier.roundsPlayed || 0
        },
        null,
        2
      )
    );
    return;
  }

  if (subcmd === "poll") {
    const profileKey = (positional[0] || "all").toLowerCase();
    const data = await runBlockingPoll(profileKey, {
      since: flags.since !== undefined ? Number(flags.since) : null,
      ver: flags.ver !== undefined ? Number(flags.ver) : 0,
      mindVer: flags["mind-ver"] !== undefined ? Number(flags["mind-ver"]) : 0,
      chatId: flags["chat-id"] !== undefined ? Number(flags["chat-id"]) : 0,
      chunkTimeout: flags.timeout !== undefined ? Number(flags.timeout) : null,
      onceOnly: Boolean(flags.once),
      maxWaitSec: flags["max-wait"] !== undefined ? Number(flags["max-wait"]) : null
    });
    console.log(JSON.stringify(data));
    return;
  }

  if (subcmd === "mind") {
    const hasWrite =
      flags.felt !== undefined ||
      flags.mood !== undefined ||
      flags.note !== undefined ||
      flags.moment !== undefined ||
      flags.hyp !== undefined ||
      flags.intent !== undefined ||
      flags.remind !== undefined ||
      flags.meta !== undefined ||
      flags.pocket !== undefined ||
      flags["wake-deep"] !== undefined ||
      flags["clear-reminders"] !== undefined ||
      positional.length > 0;

    if (!hasWrite) {
      const limit = flags.limit !== undefined ? `?limit=${Math.max(4, Math.min(24, Number(flags.limit) || 16))}` : "";
      const data = await httpJson("GET", `/api/mind${limit}`);
      console.log(JSON.stringify(data, null, 2));
      return;
    }

    const body = {};
    if (flags.by) body.by = String(flags.by);
    if (flags.felt !== undefined) {
      const rawFelt = String(flags.felt).trim();
      const colonIdx = rawFelt.indexOf(":");
      if (colonIdx > 0 && colonIdx < 32) {
        body.feltState = {
          mood: rawFelt.slice(0, colonIdx).trim(),
          note: rawFelt.slice(colonIdx + 1).trim()
        };
      } else {
        body.feltState = { mood: rawFelt };
      }
    }
    if (flags.mood !== undefined) {
      body.feltState = { ...(body.feltState || {}), mood: String(flags.mood) };
    }
    if (flags.note !== undefined) {
      body.feltState = { ...(body.feltState || {}), note: String(flags.note) };
    }
    if (flags.intensity !== undefined) {
      body.feltState = { ...(body.feltState || {}), intensity: Number(flags.intensity) };
    }
    const momentTxt = flags.moment !== undefined ? String(flags.moment) : positional.join(" ").trim();
    if (momentTxt) {
      body.moment = { text: momentTxt, kind: String(flags.kind || "felt") };
    }
    if (flags["wake-deep"]) {
      body.wakeDeep = true;
      if (flags.reason) body.reason = String(flags.reason);
    }
    const pocket = flags.pocket ? JSON.parse(String(flags.pocket)) : {};
    if (flags.hyp !== undefined) pocket.addHypothesis = String(flags.hyp);
    if (flags.intent !== undefined) pocket.addIntention = String(flags.intent);
    if (flags.remind !== undefined) pocket.addReminder = String(flags.remind);
    if (flags["clear-reminders"]) pocket.clearReminders = true;
    if (flags.meta !== undefined) {
      const rawMeta = String(flags.meta);
      const eqIdx = rawMeta.indexOf("=");
      if (eqIdx > 0) {
        const k = rawMeta.slice(0, eqIdx).trim();
        const v = rawMeta.slice(eqIdx + 1).trim();
        pocket.setMeta = { ...(pocket.setMeta || {}), [k]: v };
      }
    }
    if (Object.keys(pocket).length > 0) body.pocket = pocket;

    const resp = await httpJson("POST", "/api/mind", body);
    console.log(JSON.stringify(resp, null, 2));
    return;
  }

  if (subcmd === "recall") {
    const query = flags.query !== undefined ? String(flags.query) : positional.join(" ").trim();
    const recent = Boolean(flags.recent) || !query;
    const resp = await httpJson("POST", "/api/memory/recall", { query, recent });
    console.log(JSON.stringify(resp, null, 2));
    return;
  }

  if (subcmd === "clock") {
    const resp = await httpJson("GET", "/api/world/pulse");
    console.log(JSON.stringify(resp, null, 2));
    return;
  }

  if (subcmd === "meter") {
    const action = String(positional[0] || "status").trim().toLowerCase();
    if (action === "start") {
      const body = {};
      if (flags.label) body.label = String(flags.label);
      else if (positional.length > 1) body.label = positional.slice(1).join(" ");
      if (flags.quota !== undefined) body.quotaStart5h = flags.quota;
      if (flags["quota-weekly"] !== undefined) body.quotaStartWeekly = flags["quota-weekly"];
      if (flags.scope) body.scope = String(flags.scope);
      const resp = await httpJson("POST", "/api/meter/start", body);
      console.log(JSON.stringify(resp, null, 2));
      return;
    }
    if (action === "stop") {
      const body = {};
      if (flags.quota !== undefined) body.quotaEnd5h = flags.quota;
      if (flags["quota-weekly"] !== undefined) body.quotaEndWeekly = flags["quota-weekly"];
      if (flags.notes) body.notes = String(flags.notes);
      const resp = await httpJson("POST", "/api/meter/stop", body);
      console.log(JSON.stringify(resp, null, 2));
      return;
    }
    const resp = await httpJson("GET", "/api/meter");
    console.log(JSON.stringify(resp, null, 2));
    return;
  }

  if (subcmd === "say") {
    const text = flags.text !== undefined ? String(flags.text) : positional.join(" ");
    if (!text.trim()) {
      console.error("Missing --text for say command.");
      process.exit(2);
    }
    const payload = {
      type: "say",
      source: String(flags.source || "agent"),
      text: text.trim()
    };
    if (flags.topic) payload.topic = String(flags.topic);
    if (flags["reply-to"]) payload.replyToSeq = Number(flags["reply-to"]);
    if (flags.force) payload.force = true;
    if (flags.board) payload.boardPatch = JSON.parse(String(flags.board));

    const resp = await httpJson("POST", "/api/partner/command", payload);
    console.log(JSON.stringify(resp));
    return;
  }

  if (subcmd === "cmd") {
    const raw = positional[0] === "-" || !positional[0] ? await readStdin() : positional[0];
    if (!raw) {
      console.error("Missing JSON payload for cmd.");
      process.exit(2);
    }
    const body = JSON.parse(raw);
    const resp = await httpJson("POST", "/api/partner/command", body);
    console.log(JSON.stringify(resp));
    return;
  }

  if (subcmd === "pick") {
    const fighter = positional[0];
    if (!fighter) {
      console.error("Usage: node scripts/arena_cli.mjs pick <fighter> [--pause-on-round] [--and-poll <stream>] [--say \"...\"]");
      process.exit(2);
    }
    // MenuCopilot handles CHAR_SELECT immediately and queues pendingFighter if called from POST_MATCH_MENU / CONTINUE / mid-set!
    const body = { type: "pick_fighter", fighter };
    if (flags["pause-on-round"]) body.pauseOnRound = true;
    if (flags.say) body.say = String(flags.say);
    const resp = await httpJson("POST", "/api/partner/command", body);
    await maybeChainPoll(resp, flags);
    return;
  }

  if (subcmd === "finisher") {
    const kind = positional[0] || "auto";
    const body = { type: "finisher", finisherKind: kind };
    if (flags.say) body.say = String(flags.say);
    const resp = await httpJson("POST", "/api/partner/command", body);
    console.log(JSON.stringify(resp));
    return;
  }

  if (subcmd === "triage") {
    const body = {
      seq: Number(flags.seq || 0),
      action: String(flags.action || "escalate")
    };
    if (flags.text) body.text = String(flags.text);
    if (flags.reason) body.reason = String(flags.reason);
    const resp = await httpJson("POST", "/api/chat/triage", body);
    console.log(JSON.stringify(resp));
    return;
  }

  if (subcmd === "board") {
    const raw = positional[0] === "-" || !positional[0] ? await readStdin() : positional[0];
    const resp = await httpJson("POST", "/api/cortex/board", JSON.parse(raw));
    console.log(JSON.stringify(resp));
    return;
  }

  if (subcmd === "policy") {
    if (flags.status) {
      const data = await httpJson("GET", "/api/policy");
      console.log(JSON.stringify(data, null, 2));
      return;
    }
    if (flags.clear) {
      const data = await httpJson("DELETE", "/api/policy");
      console.log(JSON.stringify(data));
      return;
    }
    let code = "";
    if (flags.file) {
      const fs = await import("fs");
      code = fs.readFileSync(String(flags.file), "utf8");
    } else if (flags.code === "-" || (!flags.code && positional[0] === "-")) {
      code = await readStdin();
    } else if (flags.code !== undefined) {
      code = String(flags.code);
    } else if (positional[0]) {
      const fs = await import("fs");
      if (fs.existsSync(positional[0])) code = fs.readFileSync(positional[0], "utf8");
      else code = positional.join(" ");
    } else {
      code = await readStdin();
    }
    if (!code || !code.trim()) {
      console.error("Missing policy code. Pass --file <path>, --code <js>, or pipe stdin.");
      process.exit(2);
    }
    const payload = { code: code.trim() };
    if (flags.name) payload.name = String(flags.name);
    if (flags.mode) payload.mode = String(flags.mode).trim().toLowerCase();
    if (flags.intent) payload.intent = String(flags.intent);
    if (flags.mask) payload.voiceMask = String(flags.mask);
    if (flags.fighter) payload.fighter = String(flags.fighter);
    if (flags.stance) payload.stance = String(flags.stance);
    if (flags.save) payload.saveFighter = flags.save === true ? true : String(flags.save);
    if (flags.secret !== undefined) payload.secret = String(flags.secret) !== "false";
    if (flags.ttl !== undefined) payload.ttlRounds = Number(flags.ttl);
    if (flags.say) payload.say = String(flags.say);
    const resp = await httpJson("POST", "/api/policy", payload);
    console.log(JSON.stringify(resp));
    return;
  }

  if (subcmd === "policies") {
    const data = await httpJson("GET", "/api/policies");
    console.log(JSON.stringify(data, null, 2));
    return;
  }

  if (subcmd === "stance") {
    const stance = positional[0] || (flags.name ? String(flags.name) : "");
    if (!stance) {
      console.error("Usage: node scripts/arena_cli.mjs stance <name> [--patch '<json>'] [--mask \"...\"] [--say \"...\"]");
      process.exit(2);
    }
    const payload = { stance };
    if (flags.patch) {
      const rawPatch = flags.patch === "-" ? await readStdin() : String(flags.patch);
      payload.patch = JSON.parse(rawPatch);
    }
    if (flags.mask !== undefined) payload.voiceMask = String(flags.mask);
    if (flags.why) payload.rationale = String(flags.why);
    if (flags.rationale) payload.rationale = String(flags.rationale);
    if (flags.say) payload.say = String(flags.say);
    const resp = await httpJson("POST", "/api/policy/stance", payload);
    console.log(JSON.stringify(resp));
    return;
  }

  if (subcmd === "pause") {
    const arg = String(positional[0] || "toggle").trim().toLowerCase();
    let paused = "toggle";
    if (["on", "true", "1", "yes"].includes(arg)) paused = true;
    else if (["off", "false", "0", "no", "resume"].includes(arg)) paused = false;
    else if (arg !== "toggle") {
      console.error("Usage: node scripts/arena_cli.mjs pause <on|off|toggle> [--say \"...\"]");
      process.exit(2);
    }
    const body = { type: "pause", paused };
    if (flags.source) body.source = String(flags.source);
    if (flags.say) body.say = String(flags.say);
    const resp = await httpJson("POST", "/api/partner/command", body);
    console.log(JSON.stringify(resp));
    return;
  }

  if (subcmd === "body" || subcmd === "fingers") {
    const role = String(flags.role || positional[0] || "deep").trim().toLowerCase();
    const qs = role === "fast" || role === "fast_pilot" ? "?role=fast" : "?role=deep";
    const data = await httpJson("GET", `/api/body${qs}`);
    if (flags.md || flags.markdown) {
      console.log(data.markdown || "");
    } else {
      console.log(JSON.stringify(data.body, null, 2));
    }
    return;
  }

  if (subcmd === "act") {
    const hands = String(flags.hands || positional[0] || "").trim().toLowerCase();
    if (!["keep", "drop", "guard", "pause", "resume", "clear_rules"].includes(hands)) {
      console.error("Usage: node scripts/arena_cli.mjs act --hands <keep|drop|guard|pause|resume|clear_rules> [--say \"...\"] [--source fast_pilot|prefrontal] [--triage handled|escalate]");
      process.exit(2);
    }
    const payload = {
      hands,
      source: String(flags.source || flags.by || "agent").trim()
    };
    if (flags.sec !== undefined) payload.sec = Number(flags.sec);
    if (flags.note !== undefined) payload.note = String(flags.note);

    const parseBoolFlag = (val) => val !== "false" && val !== "0" && val !== "off";
    const rules = {};
    if (flags["no-finishers"] !== undefined) rules.noFinishers = parseBoolFlag(flags["no-finishers"]);
    if (flags["no-specials"] !== undefined) rules.noSpecials = parseBoolFlag(flags["no-specials"]);
    if (flags["no-throws"] !== undefined) rules.noThrows = parseBoolFlag(flags["no-throws"]);
    if (flags["no-sweeps"] !== undefined) rules.noSweeps = parseBoolFlag(flags["no-sweeps"]);
    if (flags["no-block"] !== undefined) rules.noBlock = parseBoolFlag(flags["no-block"]);
    if (flags["no-attack"] !== undefined) rules.noAttack = parseBoolFlag(flags["no-attack"]);
    if (flags["let-p1-finish"] !== undefined) rules.letP1Finish = parseBoolFlag(flags["let-p1-finish"]);
    if (Object.keys(rules).length > 0) payload.rules = rules;

    const splitBtns = (v) =>
      String(v || "")
        .split(/[,\s+]+/)
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);
    if (flags["pad-press"] !== undefined) payload.padPress = splitBtns(flags["pad-press"]);
    if (flags["pad-hold"] !== undefined) payload.padHold = splitBtns(flags["pad-hold"]);
    if (flags["pad-release"] !== undefined) {
      payload.padRelease = flags["pad-release"] === true ? true : splitBtns(flags["pad-release"]);
    }
    if (flags.ms !== undefined) payload.padMs = Number(flags.ms);
    if (flags.merge) payload.merge = true;

    if (flags.finisher !== undefined) {
      payload.finisher = flags.finisher === true ? "auto" : String(flags.finisher).trim();
    }
    if (flags.stance) payload.stance = String(flags.stance).trim();
    if (flags.pick) payload.pick = String(flags.pick).trim();
    if (flags["pause-on-round"]) payload.pauseOnRound = true;
    if (flags["thinking-done"]) payload.thinkingDone = true;
    else if (flags.thinking !== undefined) {
      payload.thinking = flags.thinking === true ? "thinking" : String(flags.thinking).trim();
    }

    if (flags.felt) payload.felt = String(flags.felt);
    if (flags.moment) payload.moment = String(flags.moment);
    if (flags.kind) payload.momentKind = String(flags.kind);
    if (flags.hyp) payload.hyp = String(flags.hyp);
    if (flags.intent) payload.intent = String(flags.intent);
    if (flags.remind) payload.remind = String(flags.remind);
    if (flags.meta) {
      const mStr = String(flags.meta);
      const eq = mStr.indexOf("=");
      if (eq > 0) payload.meta = { [mStr.slice(0, eq).trim()]: mStr.slice(eq + 1).trim() };
    }
    if (flags.decide) payload.decide = String(flags.decide);
    if (flags.why) payload.why = String(flags.why);
    if (flags["wake-deep"]) payload.wakeDeep = true;

    if (flags.say !== undefined) payload.say = String(flags.say);
    else if (flags.text !== undefined) payload.say = String(flags.text);
    if (flags.topic) payload.topic = String(flags.topic);
    if (flags["reply-to"] !== undefined) payload.replyToSeq = Number(flags["reply-to"]);
    if (flags.seq !== undefined && payload.replyToSeq === undefined) payload.replyToSeq = Number(flags.seq);
    if (flags.force) payload.force = true;
    if (flags.board) payload.boardPatch = JSON.parse(String(flags.board));
    if (flags.triage) payload.triage = String(flags.triage);
    if (flags.reason) payload.triageReason = String(flags.reason);

    const resp = await httpJson("POST", "/api/act", payload);
    await maybeChainPoll(resp, flags);
    return;
  }

  if (subcmd === "agree" || subcmd === "agreements" || subcmd === "pact") {
    const action = String(positional[0] || "status").trim().toLowerCase();
    const source = String(flags.source || flags.by || "agent").trim();
    if (action === "status" || action === "get") {
      const data = await httpJson("GET", "/api/agreements");
      console.log(JSON.stringify(data, null, 2));
      return;
    }
    const payload = { by: source, source };
    if (flags.say) payload.say = String(flags.say);
    if (action === "hold" || action === "stand" || action === "drop") {
      const sec = flags.sec !== undefined ? Number(flags.sec) : null;
      payload.set = {
        holdStill: {
          active: true,
          guard: Boolean(flags.guard),
          indefinite: sec === null || !Number.isFinite(sec),
          durationSec: sec !== null && Number.isFinite(sec) ? sec : null
        }
      };
      if (flags.note !== undefined) payload.set.note = String(flags.note);
      const resp = await httpJson("POST", "/api/agreements", payload);
      console.log(JSON.stringify(resp));
      return;
    }
    if (action === "go" || action === "resume" || action === "fight") {
      payload.set = { holdStill: false, noAttack: false, letP1Finish: false };
      const resp = await httpJson("POST", "/api/agreements", payload);
      console.log(JSON.stringify(resp));
      return;
    }
    if (action === "clear" || action === "reset") {
      const target = positional.slice(1).map((s) => s.trim()).filter(Boolean);
      payload.clear = target.length > 0 ? target : true;
      const resp = await httpJson("POST", "/api/agreements", payload);
      console.log(JSON.stringify(resp));
      return;
    }
    if (action === "set") {
      const set = {};
      const parseBoolFlag = (val) => val !== "false" && val !== "0" && val !== "off";
      if (flags.hold !== undefined) {
        const on = parseBoolFlag(flags.hold);
        const sec = flags.sec !== undefined ? Number(flags.sec) : null;
        set.holdStill = on
          ? { active: true, guard: Boolean(flags.guard), indefinite: sec === null || !Number.isFinite(sec), durationSec: sec }
          : false;
      }
      if (flags["no-finishers"] !== undefined) set.noFinishers = parseBoolFlag(flags["no-finishers"]);
      if (flags["no-specials"] !== undefined) set.noSpecials = parseBoolFlag(flags["no-specials"]);
      if (flags["no-throws"] !== undefined) set.noThrows = parseBoolFlag(flags["no-throws"]);
      if (flags["no-sweeps"] !== undefined) set.noSweeps = parseBoolFlag(flags["no-sweeps"]);
      if (flags["no-block"] !== undefined) set.noBlock = parseBoolFlag(flags["no-block"]);
      if (flags["no-attack"] !== undefined) set.noAttack = parseBoolFlag(flags["no-attack"]);
      if (flags["let-p1-finish"] !== undefined) set.letP1Finish = parseBoolFlag(flags["let-p1-finish"]);
      if (flags.note !== undefined) set.note = String(flags.note);
      payload.set = set;
      const resp = await httpJson("POST", "/api/agreements", payload);
      console.log(JSON.stringify(resp));
      return;
    }
    console.error("Usage: node scripts/arena_cli.mjs agree <status|hold|go|set|clear> [flags] [--say \"...\"]");
    process.exit(2);
  }

  if (subcmd === "tower") {
    if (flags.column !== undefined || flags.autopause !== undefined) {
      const body = { type: "set_tower_config" };
      if (flags.column !== undefined) {
        const col = String(flags.column).trim().toLowerCase();
        if (!["novice", "warrior", "master", "champion"].includes(col)) {
          console.error("Usage: node scripts/arena_cli.mjs tower --column <novice|warrior|master|champion> [--autopause on|off]");
          process.exit(2);
        }
        body.towerColumn = col;
      }
      if (flags.autopause !== undefined) {
        const ap = String(flags.autopause).trim().toLowerCase();
        body.autoPauseOnContinue = !["off", "false", "0", "no"].includes(ap);
      }
      if (flags.say) body.say = String(flags.say);
      const resp = await httpJson("POST", "/api/partner/command", body);
      console.log(JSON.stringify(resp));
      return;
    }
    const limit = flags.limit !== undefined ? Number(flags.limit) : 20;
    const data = await httpJson("GET", `/api/tower?limit=${Math.max(5, Math.min(80, limit || 20))}`);
    console.log(JSON.stringify(data, null, 2));
    return;
  }

  if (subcmd === "replay") {
    const action = String(positional[0] || "list").trim().toLowerCase();
    if (action === "list") {
      const limit = flags.limit !== undefined ? Number(flags.limit) : 10;
      const data = await httpJson("GET", `/api/replays?limit=${Math.max(1, Math.min(50, limit || 10))}`);
      console.log(JSON.stringify(data, null, 2));
      return;
    }
    if (action === "latest") {
      const data = await httpJson("GET", "/api/replays?limit=1");
      console.log(JSON.stringify({ ok: true, ffmpegAvailable: data.ffmpegAvailable, latest: data.latest || null }, null, 2));
      return;
    }
    if (action === "keep") {
      const label = positional.slice(1).join("_") || String(flags.label || "highlight");
      const resp = await httpJson("POST", "/api/replays/keep", { id: flags.id || null, label });
      console.log(JSON.stringify(resp, null, 2));
      return;
    }
    if (action === "auto") {
      const modeArg = String(positional[1] || "tower").trim().toLowerCase();
      const autoRecordMode =
        ["on", "all", "true", "1"].includes(modeArg)
          ? "all"
          : ["off", "none", "false", "0"].includes(modeArg)
            ? "off"
            : "tower_only";
      const body = { type: "set_replay_config", autoRecordMode };
      if (flags.tail !== undefined) body.postMatchTailMs = Math.round(Number(flags.tail) * 1000);
      if (flags["max-sec"] !== undefined) body.maxDurationMs = Math.round(Number(flags["max-sec"]) * 1000);
      const resp = await httpJson("POST", "/api/partner/command", body);
      console.log(JSON.stringify(resp));
      return;
    }
    if (action === "start" || action === "stop") {
      const body = { type: action === "start" ? "replay_start" : "replay_stop" };
      if (action === "start" && flags.tail !== undefined) body.postMatchTailMs = Math.round(Number(flags.tail) * 1000);
      if (action === "start" && flags["max-sec"] !== undefined) body.maxDurationMs = Math.round(Number(flags["max-sec"]) * 1000);
      if (action === "stop" && flags.tail !== undefined) body.delayMs = Math.round(Number(flags.tail) * 1000);
      const resp = await httpJson("POST", "/api/partner/command", body);
      console.log(JSON.stringify(resp));
      return;
    }
    console.error("Usage: node scripts/arena_cli.mjs replay [list|latest|keep <label>|auto <on|off|tower> [--tail 10]|start [--tail 10]|stop [--tail N]]");
    process.exit(2);
  }

  if (subcmd === "trace") {
    const data = await httpJson("GET", "/api/intent-trace");
    console.log(JSON.stringify(data, null, 2));
    return;
  }

  if (subcmd === "mode") {
    const mode = String(positional[0] || flags.mode || "").trim().toLowerCase();
    if (!["fighting_2p", "tower_solo", "coop_2p", "freehand"].includes(mode)) {
      console.error("Usage: node scripts/arena_cli.mjs mode <fighting_2p|tower_solo|coop_2p|freehand> [--say \"...\"]");
      process.exit(2);
    }
    const body = { type: "set_mode", mode, source: "agent" };
    if (flags.say) body.say = String(flags.say);
    const resp = await httpJson("POST", "/api/partner/command", body);
    console.log(JSON.stringify(resp));
    return;
  }

  if (subcmd === "pad") {
    const action = String(positional[0] || "").trim().toLowerCase();
    if (!["press", "hold", "release", "seq"].includes(action)) {
      console.error("Usage: node scripts/arena_cli.mjs pad <press|hold|release|seq> [BTN1,BTN2,... | \"LEFT:120:150,CROSS:160\"] [--ms 120] [--merge]");
      process.exit(2);
    }
    if (action === "seq") {
      const spec = positional.slice(1).join(",");
      if (!spec.trim()) {
        console.error("Usage: node scripts/arena_cli.mjs pad seq \"LEFT:120:150,CROSS:160\"");
        process.exit(2);
      }
      const steps = spec
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => {
          const [btnPart, msPart, gapPart] = part.split(":");
          const hold = String(btnPart || "")
            .split("+")
            .map((b) => b.trim().toUpperCase())
            .filter(Boolean);
          const step = { hold, ms: Number(msPart) || 120 };
          if (gapPart !== undefined) step.gap = Number(gapPart) || 0;
          return step;
        })
        .filter((s) => s.hold.length > 0);
      const resp = await httpJson("POST", "/api/partner/command", { type: "pad_seq", steps });
      console.log(JSON.stringify(resp));
      return;
    }
    const rawBtns = positional.slice(1).join(",");
    const buttons = rawBtns
      ? rawBtns.split(/[,\s+]+/).map((s) => s.trim().toUpperCase()).filter(Boolean)
      : [];
    const body = { type: `pad_${action}`, buttons };
    if (flags.ms !== undefined) body.durationMs = Number(flags.ms);
    if (flags.merge) body.merge = true;
    const resp = await httpJson("POST", "/api/partner/command", body);
    console.log(JSON.stringify(resp));
    return;
  }

  if (subcmd === "decide") {
    const payload = {};
    if (flags.resolve !== undefined) {
      payload.resolve = true;
      if (flags.resolve !== true && flags.resolve !== "last") payload.resolveId = String(flags.resolve);
    } else {
      const decision = flags.text !== undefined ? String(flags.text) : positional.join(" ");
      if (!decision.trim()) {
        console.error("Usage: node scripts/arena_cli.mjs decide \"<my decision>\" [--why \"...\"] [--verdict paid_off|backfired|mixed] [--outcome \"...\"]");
        process.exit(2);
      }
      payload.decision = decision.trim();
    }
    if (flags.kind) payload.kind = String(flags.kind);
    if (flags.why) payload.rationale = String(flags.why);
    if (flags.rationale) payload.rationale = String(flags.rationale);
    if (flags.verdict) payload.verdict = String(flags.verdict);
    if (flags.outcome) payload.outcome = String(flags.outcome);
    const resp = await httpJson("POST", "/api/agency/decision", payload);
    console.log(JSON.stringify(resp, null, 2));
    return;
  }

  if (subcmd === "agency") {
    const limit = flags.limit !== undefined ? Number(flags.limit) : 20;
    const data = await httpJson("GET", `/api/agency/journal?limit=${Math.max(1, Math.min(80, limit || 20))}`);
    console.log(JSON.stringify(data, null, 2));
    return;
  }

  if (subcmd === "snap") {
    const body = {};
    if (flags.width !== undefined) body.maxWidth = Number(flags.width);
    const resp = await httpJson("POST", "/api/frame/capture", body);
    console.log(JSON.stringify(resp));
    return;
  }

  if (subcmd === "ram") {
    const action = String(positional[0] || "status").trim().toLowerCase();
    const body = { action };
    if (flags.op) body.op = String(flags.op);
    if (flags.val !== undefined) body.value = Number(flags.val);
    if (flags.value !== undefined) body.value = Number(flags.value);
    if (flags.min !== undefined) body.min = Number(flags.min);
    if (flags.max !== undefined) body.max = Number(flags.max);
    if (flags.type) body.dataType = String(flags.type);
    if (flags.offset !== undefined) body.offset = flags.offset;
    else if (positional[1] && (action === "hexdump" || action === "read")) body.offset = positional[1];
    if (flags.len !== undefined) body.len = Number(flags.len);
    if (flags.start !== undefined) body.start = flags.start;
    if (flags.end !== undefined) body.end = flags.end;
    if (flags.limit !== undefined) body.limit = Number(flags.limit);
    if (flags["keep-prev"]) body.keepPrev = true;
    if (flags.fields) {
      const rawFields = flags.fields === "-" ? await readStdin() : String(flags.fields);
      body.fields = JSON.parse(rawFields);
    }
    const resp = await httpJson("POST", "/api/ram/scan", body);
    console.log(JSON.stringify(resp, null, 2));
    return;
  }

  if (subcmd === "ram-map") {
    if (flags.list || (!flags.file && !flags.json && !flags.clear && !positional[0])) {
      const data = await httpJson("GET", "/api/ram/maps");
      console.log(JSON.stringify(data, null, 2));
      return;
    }
    if (flags.clear) {
      const data = await httpJson("POST", "/api/ram/map", { clear: true });
      console.log(JSON.stringify(data));
      return;
    }
    let raw;
    if (flags.file) {
      const fs = await import("fs");
      raw = fs.readFileSync(String(flags.file), "utf8");
    } else if (flags.json === "-" || positional[0] === "-") {
      raw = await readStdin();
    } else if (flags.json) {
      raw = String(flags.json);
    } else if (positional[0]) {
      const fs = await import("fs");
      raw = fs.existsSync(positional[0]) ? fs.readFileSync(positional[0], "utf8") : positional.join(" ");
    }
    const mapDef = JSON.parse(raw);
    const payload = { map: mapDef, save: Boolean(flags.save) };
    if (flags.slug) payload.slug = String(flags.slug);
    const resp = await httpJson("POST", "/api/ram/map", payload);
    console.log(JSON.stringify(resp, null, 2));
    return;
  }

  if (subcmd === "mirror") {
    const action = String(positional[0] || "status").trim().toLowerCase();
    if (action === "mode") {
      const mode = String(positional[1] || flags.mode || "").trim().toLowerCase();
      if (!["off", "blend", "imitate"].includes(mode)) {
        console.error("Usage: node scripts/arena_cli.mjs mirror mode <off|blend|imitate> [--say \"...\"]");
        process.exit(2);
      }
      const body = { mode };
      if (flags.say) body.say = String(flags.say);
      const resp = await httpJson("POST", "/api/mirror/mode", body);
      await maybeChainPoll(resp, flags);
      return;
    }
    if (action === "synth") {
      const fighter = positional[1] || flags.fighter || null;
      const body = {
        ...(fighter ? { fighter } : {}),
        save: Boolean(flags.save),
        apply: Boolean(flags.apply),
        ...(flags.say ? { say: String(flags.say) } : {})
      };
      const resp = await httpJson("POST", "/api/mirror/synth", body);
      console.log(JSON.stringify(resp, null, 2));
      return;
    }
    if (action === "reset") {
      const fighter = positional[1] || flags.fighter || null;
      const resp = await httpJson("POST", "/api/mirror/reset", fighter ? { fighter } : {});
      console.log(JSON.stringify(resp, null, 2));
      return;
    }
    const fighter = action === "status" ? (positional[1] || flags.fighter || "") : action;
    const qs = fighter ? `?fighter=${encodeURIComponent(fighter)}` : "";
    const data = await httpJson("GET", `/api/mirror${qs}`);
    console.log(JSON.stringify(data, null, 2));
    return;
  }

  if (subcmd === "skills") {
    if (flags.set !== undefined || positional[0] === "-") {
      const raw = flags.set === "-" || flags.set === true || positional[0] === "-"
        ? await readStdin()
        : String(flags.set);
      if (!raw) {
        console.error("Missing JSON payload for skills --set.");
        process.exit(2);
      }
      const resp = await httpJson("POST", "/api/skills", JSON.parse(raw));
      console.log(JSON.stringify(resp, null, 2));
      return;
    }
    const fighter = positional[0] ? `?fighter=${encodeURIComponent(positional[0])}` : "";
    const data = await httpJson("GET", `/api/skills${fighter}`);
    console.log(JSON.stringify(data, null, 2));
    return;
  }

  if (subcmd === "tune") {
    const raw = positional[0] === "-" || !positional[0] ? await readStdin() : positional[0];
    const resp = await httpJson("POST", "/api/reflex/tuning", JSON.parse(raw));
    console.log(JSON.stringify(resp));
    return;
  }

  if (subcmd === "ring1") {
    const action = String(positional[0] || "status").trim().toLowerCase();
    if (action === "status") {
      const data = await httpJson("GET", "/api/decision/status");
      console.log(JSON.stringify(data, null, 2));
      return;
    }
    if (action === "tactics") {
      const body = { auto: false };
      if (flags.event) body.event = String(flags.event);
      if (flags.deadline) body.deadlineMs = Number(flags.deadline);
      const data = await httpJson("POST", "/api/decision/tactics", body);
      console.log(JSON.stringify(data, null, 2));
      return;
    }
    if (action === "vision") {
      const preset = positional[1] || flags.preset || "mkt_fight";
      const body = {
        preset,
        capture: Boolean(flags.capture),
        ...(flags.file ? { filePath: String(flags.file) } : {}),
        ...(flags.resolution ? { resolution: String(flags.resolution) } : {}),
        ...(flags.context ? { contextText: String(flags.context) } : {}),
        ...(flags.deadline ? { deadlineMs: Number(flags.deadline) } : {})
      };
      const data = await httpJson("POST", "/api/decision/vision", body);
      console.log(JSON.stringify(data, null, 2));
      return;
    }
    console.error("Usage: node scripts/arena_cli.mjs ring1 <status|tactics|vision [preset] [--capture] [--file path] [--resolution low|medium]>");
    process.exit(2);
  }

  if (subcmd === "summary") {
    const summary = flags.text !== undefined ? String(flags.text) : positional.join(" ");
    if (!summary.trim()) {
      console.error("Missing summary text.");
      process.exit(2);
    }
    const resp = await httpJson("POST", "/api/match/summary", {
      summary: summary.trim(),
      consolidate: Boolean(flags.consolidate),
      tower: Boolean(flags.tower)
    });
    console.log(JSON.stringify(resp));
    return;
  }

  console.error(`Unknown subcommand "${subcmd}". Run with --help for usage.`);
  process.exit(2);
}

main().catch((err) => {
  console.error(JSON.stringify({ ok: false, error: err.message }));
  process.exit(1);
});
