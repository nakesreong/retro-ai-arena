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
  constructor({ getCanvas, getAudioTracks, onEvent, onError } = {}) {
    this.getCanvas = getCanvas;
    this.getAudioTracks = getAudioTracks || (() => (typeof window !== "undefined" ? window.__arenaAudioTap?.getAudioTracks?.() || [] : []));
    this.onEvent = onEvent;
    this.onError = onError;

    // "tower_only" (default: auto-record every Tower Dojo fight) | "all" | "off"
    this.autoRecordMode = "tower_only";
    this.preferMp4 = false; // flipped to true when server has no ffmpeg so Chrome records compact native MP4!
    this.fps = 15;
    this.bitsPerSecond = 380_000;
    this.audioBitsPerSecond = 96_000;
    this.maxDurationMs = 240_000;   // 4 min cap (covers full 3-round MK sets + Fatality & Metal Slug runs)
    this.postMatchTailMs = 10_000;  // Keep recording 10s after match-exit event so Fatalities are NEVER cut off!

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
    this._pendingStopMeta = null;
    this._pendingStopAt = 0;
  }

  setAutoRecordMode(mode) {
    if (mode === true || mode === "all" || mode === "on") this.autoRecordMode = "all";
    else if (mode === false || mode === "off" || mode === "none") this.autoRecordMode = "off";
    else if (mode === "tower_only" || mode === "tower") this.autoRecordMode = "tower_only";
    return this.autoRecordMode;
  }

  setPostMatchTailMs(ms) {
    const num = Number(ms);
    if (Number.isFinite(num)) {
      this.postMatchTailMs = Math.max(0, Math.min(30_000, Math.round(num)));
    }
    return this.postMatchTailMs;
  }

  setMaxDurationMs(ms) {
    const num = Number(ms);
    if (Number.isFinite(num)) {
      this.maxDurationMs = Math.max(30_000, Math.min(600_000, Math.round(num)));
    }
    return this.maxDurationMs;
  }

  hasPendingStop() {
    return Boolean(this._stopDelayTimer);
  }

  cancelPendingStop() {
    if (!this._stopDelayTimer) return false;
    clearTimeout(this._stopDelayTimer);
    this._stopDelayTimer = null;
    this._pendingStopMeta = null;
    this._pendingStopAt = 0;
    this.onEvent?.("replay_stop_cancelled", { recording: this.recording });
    return true;
  }

  flushPendingStopNow(overrideMeta = null) {
    if (!this.recording || !this._stopDelayTimer) return Promise.resolve(null);
    const merged = { ...(this._pendingStopMeta || {}), ...(overrideMeta || {}) };
    return this.stopAndUpload(merged);
  }

  shouldAutoRecord(sessionMode) {
    if (this.autoRecordMode === "off") return false;
    if (this.autoRecordMode === "all") return true;
    return sessionMode === "tower_solo";
  }

  pickMimeType(hasAudio = false) {
    if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
      return "";
    }
    const candidates = hasAudio
      ? this.preferMp4
        ? [
            "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
            "video/mp4",
            "video/webm;codecs=vp8,opus",
            "video/webm;codecs=vp9,opus",
            "video/webm"
          ]
        : [
            "video/webm;codecs=vp8,opus",
            "video/webm;codecs=vp9,opus",
            "video/webm",
            "video/mp4"
          ]
      : this.preferMp4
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
    this._pendingStopMeta = null;
    this._pendingStopAt = 0;
  }

  _stopMediaStream(stream) {
    if (!stream) return;
    try {
      for (const track of stream.getTracks()) track.stop();
    } catch {
      // Ignore track stop errors
    }
  }

  _releaseStream() {
    if (this.stream) {
      this._stopMediaStream(this.stream);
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
      const videoStream = canvas.captureStream(this.fps);
      let audioTracks = [];
      try {
        const rawTracks = this.getAudioTracks?.() || [];
        audioTracks = Array.isArray(rawTracks)
          ? rawTracks.filter((t) => t && t.readyState === "live")
          : [];
      } catch {
        audioTracks = [];
      }

      let stream = videoStream;
      let hasAudio = false;
      if (audioTracks.length > 0 && typeof MediaStream === "function") {
        const vTracks = typeof videoStream.getVideoTracks === "function" ? videoStream.getVideoTracks() : [];
        if (vTracks.length > 0) {
          stream = new MediaStream([...vTracks, audioTracks[0]]);
          hasAudio = true;
        }
      }

      let mimeType = this.pickMimeType(hasAudio);
      const makeOpts = (mime, withAudio) => ({
        ...(mime ? { mimeType: mime } : {}),
        videoBitsPerSecond: this.bitsPerSecond,
        ...(withAudio ? { audioBitsPerSecond: this.audioBitsPerSecond } : {})
      });
      let recorder;
      try {
        recorder = new MediaRecorder(stream, makeOpts(mimeType, hasAudio));
      } catch {
        // Graceful fallback to video-only stream if browser rejects combined audio codec
        if (hasAudio) {
          for (const at of audioTracks) {
            try { at.stop(); } catch {}
          }
          hasAudio = false;
          stream = videoStream;
          mimeType = this.pickMimeType(false);
        }
        recorder = new MediaRecorder(stream, makeOpts(mimeType, false));
      }

      const sessionChunks = [];
      this.stream = stream;
      this.mediaRecorder = recorder;
      this.chunks = sessionChunks;
      this.startedAt = Date.now();
      this.meta = {
        p1Fighter: meta.p1Fighter || null,
        p2Fighter: meta.p2Fighter || null,
        fightersLocked: false,
        hasAudio,
        sessionMode: meta.sessionMode || "fighting_2p",
        matchMode: meta.matchMode || null,
        romName: meta.romName || null,
        outcome: "in_progress",
        startedAt: new Date(this.startedAt).toISOString(),
        mimeType: mimeType || recorder.mimeType || "video/webm"
      };
      this.recording = true;

      recorder.ondataavailable = (ev) => {
        if (ev?.data && ev.data.size > 0) sessionChunks.push(ev.data);
      };
      recorder.onerror = (ev) => {
        this.onError?.(ev?.error?.message || "MediaRecorder error");
        if (this.mediaRecorder === recorder) this.abort();
      };

      const effectiveMaxMs = Number.isFinite(Number(meta.maxDurationMs))
        ? Math.max(30_000, Math.min(600_000, Math.round(Number(meta.maxDurationMs))))
        : this.maxDurationMs;
      recorder.start(1000);
      this._maxTimer = setTimeout(() => {
        this.stopAndUpload({ reason: "max_duration_cap" }).catch(() => {});
      }, effectiveMaxMs);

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
    if (patch.outcome) {
      this.meta.outcome = patch.outcome;
      if (patch.outcome === "win" || patch.outcome === "loss") {
        this.meta.fightersLocked = true;
      }
    }
    if (patch.lockFighters) this.meta.fightersLocked = true;
    // Never overwrite fighter names after match outcome is locked or during post-match Fatality/menu tail
    // (e.g., Noob Saibot Fatality temporarily overwriting P1's RAM char slot before CONTINUE!).
    const canUpdateFighters = !this.meta.fightersLocked && !this.hasPendingStop();
    if (patch.p1Fighter && (canUpdateFighters || !this.meta.p1Fighter)) {
      this.meta.p1Fighter = patch.p1Fighter;
    }
    if (patch.p2Fighter && (canUpdateFighters || !this.meta.p2Fighter)) {
      this.meta.p2Fighter = patch.p2Fighter;
    }
    if (patch.matchMode && canUpdateFighters) this.meta.matchMode = patch.matchMode;
    if (patch.p1Hp !== undefined) this.meta.p1Hp = patch.p1Hp;
    if (patch.p2Hp !== undefined) this.meta.p2Hp = patch.p2Hp;
  }

  scheduleStopAndUpload(delayMs = this.postMatchTailMs, extraMeta = {}) {
    if (!this.recording) return false;
    const waitMs = Number.isFinite(Number(delayMs)) ? Math.max(0, Math.round(Number(delayMs))) : this.postMatchTailMs;
    if (waitMs <= 0) {
      this.stopAndUpload(extraMeta).catch(() => {});
      return true;
    }
    if (this._stopDelayTimer) clearTimeout(this._stopDelayTimer);
    this._pendingStopMeta = { ...(this._pendingStopMeta || {}), ...(extraMeta || {}) };
    this._pendingStopAt = Date.now() + waitMs;
    this.onEvent?.("replay_stop_scheduled", {
      delayMs: waitMs,
      reason: this._pendingStopMeta.reason || null,
      outcome: this._pendingStopMeta.outcome || this.meta?.outcome || null
    });
    this._stopDelayTimer = setTimeout(() => {
      const pendingMeta = this._pendingStopMeta || {};
      this._stopDelayTimer = null;
      this._pendingStopMeta = null;
      this._pendingStopAt = 0;
      this.stopAndUpload(pendingMeta).catch(() => {});
    }, waitMs);
    return true;
  }

  async stopAndUpload(extraMeta = {}) {
    const inheritedPending = this._pendingStopMeta || {};
    this._clearTimers();
    if (!this.recording || !this.mediaRecorder) return null;

    const recorder = this.mediaRecorder;
    const streamToClose = this.stream;
    const chunks = this.chunks;
    const durationSec = Number(Math.max(0, (Date.now() - this.startedAt) / 1000).toFixed(1));
    const finalMeta = {
      ...(this.meta || {}),
      ...inheritedPending,
      ...extraMeta,
      durationSec,
      endedAt: new Date().toISOString()
    };

    this.recording = false;
    this.mediaRecorder = null;
    this.stream = null;
    this.chunks = [];
    this.meta = null;

    const blob = await new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        this._stopMediaStream(streamToClose);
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
      postMatchTailMs: this.postMatchTailMs,
      maxDurationMs: this.maxDurationMs,
      recording: this.recording,
      pendingStop: Boolean(this._stopDelayTimer),
      pendingStopRemainingMs: this._stopDelayTimer ? Math.max(0, this._pendingStopAt - Date.now()) : 0,
      uploading: this.uploading,
      lastReplay: this.lastReplay
    };
  }
}
