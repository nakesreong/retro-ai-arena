#!/usr/bin/env node
// Unit tests for Fatality-safe 10s post-match tail, glitch cancellation, and safe stream handoff in ReplayRecorder

import assert from "node:assert/strict";
import { ReplayRecorder } from "../public/js/replay_recorder.js";

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL  ${name}\n        ${err.stack || err.message}`);
    failed++;
  }
}

function makeFakeEnv() {
  const streams = [];
  const uploads = [];

  class FakeMediaRecorder {
    static isTypeSupported() { return true; }
    constructor(stream, opts) {
      this.stream = stream;
      this.mimeType = opts?.mimeType || "video/webm";
      this.state = "inactive";
      this.ondataavailable = null;
      this.onstop = null;
      this.onerror = null;
    }
    start() {
      this.state = "recording";
      setTimeout(() => {
        if (this.state === "recording") {
          this.ondataavailable?.({ data: new Blob([new Uint8Array(8192)], { type: this.mimeType }) });
        }
      }, 5);
    }
    stop() {
      if (this.state === "inactive") return;
      this.state = "inactive";
      this.ondataavailable?.({ data: new Blob([new Uint8Array(8192)], { type: this.mimeType }) });
      setTimeout(() => this.onstop?.(), 15);
    }
  }

  const fakeCanvas = {
    captureStream() {
      const track = { stopped: false, stop() { this.stopped = true; } };
      const stream = { id: streams.length + 1, tracks: [track], getTracks() { return this.tracks; } };
      streams.push(stream);
      return stream;
    }
  };

  const fakeFetch = async (url, opts) => {
    const meta = JSON.parse(Buffer.from(opts.headers["X-Replay-Meta"], "base64").toString("utf8"));
    const replay = { id: `rep_${uploads.length + 1}`, meta, bytes: opts.body.size };
    uploads.push(replay);
    return { ok: true, status: 200, json: async () => ({ ok: true, replay }) };
  };

  return { FakeMediaRecorder, fakeCanvas, fakeFetch, streams, uploads };
}

const origMR = globalThis.MediaRecorder;
const origFetch = globalThis.fetch;

console.log("\n=== ReplayRecorder Fatality 10s Tail Test Suite ===\n");

await test("Defaults use 10s post-match tail and 4-minute max duration cap", async () => {
  const rec = new ReplayRecorder();
  assert.equal(rec.postMatchTailMs, 10_000);
  assert.equal(rec.maxDurationMs, 240_000);
  assert.equal(rec.hasPendingStop(), false);

  rec.setPostMatchTailMs(12_500);
  assert.equal(rec.postMatchTailMs, 12_500);
  rec.setPostMatchTailMs(999_999);
  assert.equal(rec.postMatchTailMs, 30_000);
});

await test("PS1 MKT 750ms gstate=0x00 blink before FINISH HIM cancels pending stop seamlessly without splitting video", async () => {
  const env = makeFakeEnv();
  globalThis.MediaRecorder = env.FakeMediaRecorder;
  globalThis.fetch = env.fakeFetch;

  const events = [];
  const rec = new ReplayRecorder({
    getCanvas: () => env.fakeCanvas,
    onEvent: (name, payload) => events.push({ name, payload })
  });
  rec.setPostMatchTailMs(120);

  assert.equal(rec.start({ p1Fighter: "shang_tsung", p2Fighter: "kabal" }), true);
  rec.startedAt = Date.now() - 5000; // pass >= 1.5s min duration check
  rec.noteMatchMetadata({ outcome: "win", p1Hp: 0, p2Hp: 7 });

  // Simulate gstate=0x00 blink right before FINISH HIM
  rec.scheduleStopAndUpload(rec.postMatchTailMs, { outcome: "win", reason: "TITLE_OR_MENU" });
  assert.equal(rec.hasPendingStop(), true);
  assert.equal(rec.getStatus().pendingStop, true);

  // Match resumes for Fatality after 40ms (well within 10s tail!)
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(rec.cancelPendingStop(), true);
  assert.equal(rec.hasPendingStop(), false);
  assert.equal(rec.recording, true);

  // Wait past original 120ms deadline — MUST still be recording the Fatality!
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(rec.recording, true);
  assert.equal(env.uploads.length, 0);

  // Now Fatality ends and game goes to CONTINUE -> tail fires cleanly and uploads single complete video
  rec.scheduleStopAndUpload(60, { outcome: "win", reason: "CONTINUE" });
  await new Promise((r) => setTimeout(r, 130));
  assert.equal(rec.recording, false);
  assert.equal(env.uploads.length, 1);
  assert.equal(env.uploads[0].meta.outcome, "win");
  assert.equal(env.uploads[0].meta.reason, "CONTINUE");
  assert.ok(events.some((e) => e.name === "replay_stop_cancelled"));
});

await test("flushPendingStopNow + immediate new match start closes old stream without killing new match stream", async () => {
  const env = makeFakeEnv();
  globalThis.MediaRecorder = env.FakeMediaRecorder;
  globalThis.fetch = env.fakeFetch;

  const rec = new ReplayRecorder({ getCanvas: () => env.fakeCanvas });
  rec.start({ p1Fighter: "stryker", p2Fighter: "kabal" });
  rec.startedAt = Date.now() - 6000;
  rec.scheduleStopAndUpload(10_000, { outcome: "win", reason: "POST_MATCH_MENU" });

  // Player jumps straight into Match 2 before 10s tail expires
  const flushPromise = rec.flushPendingStopNow();
  assert.equal(rec.recording, false);
  assert.equal(rec.start({ p1Fighter: "rain", p2Fighter: "kabal" }), true);

  await flushPromise;
  await new Promise((r) => setTimeout(r, 30));

  assert.equal(env.streams.length, 2);
  assert.equal(env.streams[0].tracks[0].stopped, true, "Match 1 stream must be cleanly released");
  assert.equal(env.streams[1].tracks[0].stopped, false, "Match 2 stream must stay alive!");
  assert.equal(rec.recording, true);
  assert.equal(env.uploads.length, 1);
  assert.equal(env.uploads[0].meta.p1Fighter, "stryker");

  rec.abort();
});

await test("Fighter names lock once match outcome is decided (Noob Fatality RAM overwrite cannot rename sub_zero to noob_saibot)", async () => {
  const env = makeFakeEnv();
  globalThis.MediaRecorder = env.FakeMediaRecorder;
  globalThis.fetch = env.fakeFetch;

  const rec = new ReplayRecorder({ getCanvas: () => env.fakeCanvas });
  rec.start({ p1Fighter: "sub_zero", p2Fighter: "noob_saibot" });
  rec.startedAt = Date.now() - 8000;
  rec.noteMatchMetadata({ outcome: "win", p1Hp: 0, p2Hp: 100 });
  // Simulate Noob Saibot Fatality RAM transition overwriting P1 fighter slot to noob_saibot
  rec.noteMatchMetadata({ p1Fighter: "noob_saibot", p2Fighter: "noob_saibot" });
  rec.scheduleStopAndUpload(40, { outcome: "win", reason: "CONTINUE" });
  rec.noteMatchMetadata({ p1Fighter: "kano", p2Fighter: "rain" });

  await new Promise((r) => setTimeout(r, 110));
  assert.equal(env.uploads.length, 1);
  assert.equal(env.uploads[0].meta.p1Fighter, "sub_zero");
  assert.equal(env.uploads[0].meta.p2Fighter, "noob_saibot");
  assert.equal(env.uploads[0].meta.outcome, "win");
});

await test("ReplayRecorder attaches live WebAudio track when available & server ffmpeg preserves AAC audio", async () => {
  const env = makeFakeEnv();
  const origMediaStream = globalThis.MediaStream;
  globalThis.MediaRecorder = env.FakeMediaRecorder;
  globalThis.fetch = env.fakeFetch;
  globalThis.MediaStream = class FakeMediaStream {
    constructor(tracks = []) {
      this._tracks = [...tracks];
    }
    getTracks() { return this._tracks; }
    getVideoTracks() { return this._tracks.filter((t) => t.kind === "video"); }
    getAudioTracks() { return this._tracks.filter((t) => t.kind === "audio"); }
  };

  const fakeAudioTrack = { kind: "audio", readyState: "live", stopped: false, stop() { this.stopped = true; } };
  const fakeCanvasWithKind = {
    captureStream() {
      const vTrack = { kind: "video", readyState: "live", stopped: false, stop() { this.stopped = true; } };
      return new globalThis.MediaStream([vTrack]);
    }
  };

  const rec = new ReplayRecorder({
    getCanvas: () => fakeCanvasWithKind,
    getAudioTracks: () => [fakeAudioTrack]
  });
  assert.equal(rec.start({ p1Fighter: "cyrax", p2Fighter: "reptile" }), true);
  assert.equal(rec.meta.hasAudio, true, "ReplayRecorder must capture audio track when available");
  assert.equal(rec.stream.getAudioTracks().length, 1);
  assert.equal(rec.stream.getVideoTracks().length, 1);
  rec.abort();
  assert.equal(fakeAudioTrack.stopped, true, "Cloned audio track must be cleanly stopped on abort");
  globalThis.MediaStream = origMediaStream;

  // Verify server replay transcoder encodes AAC audio instead of stripping with -an
  const fs = await import("node:fs");
  const path = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const storePath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "server", "replay_store.js");
  const storeSrc = fs.readFileSync(storePath, "utf8");
  assert.ok(storeSrc.includes('"-c:a", "aac"'), "replay_store.js must encode AAC audio");
  assert.ok(!storeSrc.includes('"-an"'), "replay_store.js must NOT strip audio with -an");
});

globalThis.MediaRecorder = origMR;
globalThis.fetch = origFetch;

console.log(`\n=== Result: ${passed} passed, ${failed} failed ===\n`);
if (failed > 0) process.exit(1);
