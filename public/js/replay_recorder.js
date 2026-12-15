// Autonomous Canvas Self-VOD Recorder for Retro AI Arena (v30.0)
// Captures the emulator canvas cleanly via `canvas.captureStream(15)` + `MediaRecorder`
// (zero desktop gdigrab fragility, zero WebGL readPixels() stalls, works behind other windows!)
// and uploads compact fight replays to `POST /api/replays/upload` for Prefrontal VOD Film Study.

function encodeMetaHeader(obj) {
  const json = JSON.stringify(obj || {});
  const bytes = new TextEncoder().encode(json);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

export class ReplayRecorder {
  constructor({ getCanvas, onEvent, onError } = {}) {
    this.getCanvas = getCanvas;
    this.onEvent = onEvent;
    this.onError = onError;

    // "tower_only" (default: auto-record every Tower Dojo fight) | "all" | "off"
    this.autoRecordMode = "tower_only";
    this.preferMp4 = false; // flipped to true when server has no ffmpeg so Chrome records compact native MP4!
    this.fps = 15;
    this.bitsPerSecond = 380_000;
    this.maxDurationMs = 95_000;

    this.recording = false;
    this.uploading = false;
    this.mediaRecorder = null;
    this.stream = null;
    this.chunks = [];
    this.meta = null;
    this.startedAt = 0;
    this.lastReplay = null;
    this._maxTimer = null;
    this._stopDelayTimer = null;
  }

  setAutoRecordMode(mode) {
    if (mode === true || mode === "all" || mode === "on") this.autoRecordMode = "all";
    else if (mode === false || mode === "off" || mode === "none") this.autoRecordMode = "off";
    else if (mode === "tower_only" || mode === "tower") this.autoRecordMode = "tower_only";
    return this.autoRecordMode;
  }

  shouldAutoRecord(sessionMode) {
    if (this.autoRecordMode === "off") return false;
    if (this.autoRecordMode === "all") return true;
    return sessionMode === "tower_solo";
  }

  pickMimeType() {
    if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
      return "";
    }
    const candidates = this.preferMp4
      ? [
          "video/mp4;codecs=avc1.42E01E",
          "video/mp4",
          "video/webm;codecs=vp8",
          "video/webm"
        ]
      : [
          "video/webm;codecs=vp8",
          "video/webm",
          "video/mp4;codecs=avc1.42E01E",
          "video/mp4"
        ];
    for (const mime of candidates) {
      try {
        if (MediaRecorder.isTypeSupported(mime)) return mime;
      } catch {
        // Ignore unsupported codec query
      }
    }
    return "";
  }

  _clearTimers() {
    if (this._maxTimer) {
      clearTimeout(this._maxTimer);
      this._maxTimer = null;
    }
    if (this._stopDelayTimer) {
      clearTimeout(this._stopDelayTimer);
      this._stopDelayTimer = null;
    }
  }

  _releaseStream() {
    if (this.stream) {
      try {
        for (const track of this.stream.getTracks()) track.stop();
      } catch {
        // Ignore track stop errors
      }
      this.stream = null;
    }
  }

  start(meta = {}) {
    if (this.recording) return false;
    if (typeof MediaRecorder === "undefined") return false;
    const canvas = this.getCanvas?.();
    if (!canvas || typeof canvas.captureStream !== "function") return false;

    this._clearTimers();
    try {
      const stream = canvas.captureStream(this.fps);
      const mimeType = this.pickMimeType();
      const opts = mimeType
        ? { mimeType, videoBitsPerSecond: this.bitsPerSecond }
        : { videoBitsPerSecond: this.bitsPerSecond };
      const recorder = new MediaRecorder(stream, opts);

      this.stream = stream;
      this.mediaRecorder = recorder;
      this.chunks = [];
      this.startedAt = Date.now();
      this.meta = {
        p1Fighter: meta.p1Fighter || null,
        p2Fighter: meta.p2Fighter || null,
        sessionMode: meta.sessionMode || "fighting_2p",
        matchMode: meta.matchMode || null,
        romName: meta.romName || null,
        outcome: "in_progress",
        startedAt: new Date(this.startedAt).toISOString(),
        mimeType: mimeType || recorder.mimeType || "video/webm"
      };
      this.recording = true;

      recorder.ondataavailable = (ev) => {
        if (ev?.data && ev.data.size > 0) this.chunks.push(ev.data);
      };
      recorder.onerror = (ev) => {
        this.onError?.(ev?.error?.message || "MediaRecorder error");
        this.abort();
      };

      recorder.start(1000);
      this._maxTimer = setTimeout(() => {
        this.stopAndUpload({ reason: "max_duration_cap" }).catch(() => {});
      }, this.maxDurationMs);

      this.onEvent?.("replay_recording_started", {
        p1Fighter: this.meta.p1Fighter,
        p2Fighter: this.meta.p2Fighter,
        sessionMode: this.meta.sessionMode
      });
      return true;
    } catch (err) {
      this._releaseStream();
      this.recording = false;
      this.mediaRecorder = null;
      this.onError?.(err?.message || String(err));
      return false;
    }
  }

  noteMatchMetadata(patch = {}) {
    if (!this.recording || !this.meta) return;
    if (patch.p1Fighter) this.meta.p1Fighter = patch.p1Fighter;
    if (patch.p2Fighter) this.meta.p2Fighter = patch.p2Fighter;
    if (patch.matchMode) this.meta.matchMode = patch.matchMode;
    if (patch.outcome) this.meta.outcome = patch.outcome;
    if (patch.p1Hp !== undefined) this.meta.p1Hp = patch.p1Hp;
    if (patch.p2Hp !== undefined) this.meta.p2Hp = patch.p2Hp;
  }

  scheduleStopAndUpload(delayMs = 900, extraMeta = {}) {
    if (!this.recording) return;
    if (this._stopDelayTimer) clearTimeout(this._stopDelayTimer);
    this._stopDelayTimer = setTimeout(() => {
      this._stopDelayTimer = null;
      this.stopAndUpload(extraMeta).catch(() => {});
    }, Math.max(0, delayMs));
  }

  async stopAndUpload(extraMeta = {}) {
    this._clearTimers();
    if (!this.recording || !this.mediaRecorder) return null;

    const recorder = this.mediaRecorder;
    const chunks = this.chunks;
    const durationSec = Number(Math.max(0, (Date.now() - this.startedAt) / 1000).toFixed(1));
    const finalMeta = {
      ...(this.meta || {}),
      ...extraMeta,
      durationSec,
      endedAt: new Date().toISOString()
    };

    this.recording = false;
    this.mediaRecorder = null;
    this.chunks = [];
    this.meta = null;

    const blob = await new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        this._releaseStream();
        const type = finalMeta.mimeType || recorder.mimeType || "video/webm";
        resolve(new Blob(chunks, { type }));
      };
      recorder.onstop = done;
      setTimeout(done, 1500);
      try {
        if (recorder.state !== "inactive") recorder.stop();
        else done();
      } catch {
        done();
      }
    });

    if (!blob || blob.size < 4096 || durationSec < 1.5) {
      return null;
    }

    this.uploading = true;
    try {
      const resp = await fetch("/api/replays/upload", {
        method: "POST",
        headers: {
          "Content-Type": blob.type || "video/webm",
          "X-Replay-Meta": encodeMetaHeader(finalMeta)
        },
        body: blob
      });
      if (!resp.ok) {
        const txt = await resp.text().catch(() => "");
        throw new Error(`Replay upload HTTP ${resp.status}: ${txt.slice(0, 120)}`);
      }
      const data = await resp.json();
      if (data?.replay) {
        this.lastReplay = data.replay;
      }
      return data?.replay || null;
    } catch (err) {
      this.onError?.(err?.message || String(err));
      return null;
    } finally {
      this.uploading = false;
    }
  }

  abort() {
    this._clearTimers();
    if (this.mediaRecorder) {
      try {
        this.mediaRecorder.onstop = null;
        if (this.mediaRecorder.state !== "inactive") this.mediaRecorder.stop();
      } catch {
        // Ignore stop errors during abort
      }
      this.mediaRecorder = null;
    }
    this._releaseStream();
    this.recording = false;
    this.chunks = [];
    this.meta = null;
  }

  getStatus() {
    return {
      autoRecordMode: this.autoRecordMode,
      recording: this.recording,
      uploading: this.uploading,
      lastReplay: this.lastReplay
    };
  }
}
