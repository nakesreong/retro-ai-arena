// Passive WebAudio tap for Retro AI Console ReplayRecorder.
// Loaded BEFORE emulator WASM boots so every RetroArch / SDL2 / OpenAL AudioNode
// connected to AudioContext.destination is mirrored into a MediaStreamAudioDestinationNode
// without altering live speaker playback or muting when a recording ends.
(function installArenaAudioTap() {
  if (typeof window === "undefined" || window.__arenaAudioTapInstalled) return;
  const AudioNodeCtor = window.AudioNode;
  if (!AudioNodeCtor || !AudioNodeCtor.prototype || typeof AudioNodeCtor.prototype.connect !== "function") return;

  window.__arenaAudioTapInstalled = true;
  const origConnect = AudioNodeCtor.prototype.connect;
  const tappedContexts = new Set();

  function ensureDest(ctx) {
    if (!ctx || typeof ctx.createMediaStreamDestination !== "function") return null;
    if (typeof window.OfflineAudioContext === "function" && ctx instanceof window.OfflineAudioContext) return null;
    if (!ctx.__arenaMediaDest) {
      try {
        ctx.__arenaMediaDest = ctx.createMediaStreamDestination();
        ctx.__arenaTapCount = 0;
        tappedContexts.add(ctx);
      } catch {
        return null;
      }
    }
    ctx.__arenaLastTouch = Date.now();
    return ctx.__arenaMediaDest;
  }

  AudioNodeCtor.prototype.connect = function patchedConnect(destination, ...rest) {
    const result = origConnect.call(this, destination, ...rest);
    try {
      const ctx = this && this.context;
      if (ctx && destination && destination === ctx.destination) {
        const mediaDest = ensureDest(ctx);
        if (mediaDest && this !== mediaDest) {
          origConnect.call(this, mediaDest);
          ctx.__arenaTapCount = (ctx.__arenaTapCount || 0) + 1;
        }
      }
    } catch {
      // Never interfere with live emulator audio routing
    }
    return result;
  };

  function pickBestContext() {
    let best = null;
    for (const ctx of Array.from(tappedContexts)) {
      if (!ctx || ctx.state === "closed" || !ctx.__arenaMediaDest?.stream) {
        tappedContexts.delete(ctx);
        continue;
      }
      if (!best) {
        best = ctx;
        continue;
      }
      const curRunning = ctx.state === "running" ? 1 : 0;
      const bestRunning = best.state === "running" ? 1 : 0;
      if (curRunning !== bestRunning) {
        if (curRunning > bestRunning) best = ctx;
        continue;
      }
      if ((ctx.__arenaLastTouch || 0) > (best.__arenaLastTouch || 0)) {
        best = ctx;
      }
    }
    return best;
  }

  window.__arenaAudioTap = {
    getAudioTracks() {
      const ctx = pickBestContext();
      if (!ctx?.__arenaMediaDest?.stream) return [];
      try {
        const liveTracks = ctx.__arenaMediaDest.stream
          .getAudioTracks()
          .filter((t) => t && t.readyState === "live");
        if (!liveTracks.length) return [];
        // Clone track so stopping the MediaRecorder stream NEVER kills live emulator audio!
        return [typeof liveTracks[0].clone === "function" ? liveTracks[0].clone() : liveTracks[0]];
      } catch {
        return [];
      }
    },
    getStatus() {
      const ctx = pickBestContext();
      return {
        installed: true,
        contexts: tappedContexts.size,
        activeState: ctx?.state || null,
        hasLiveAudio: Boolean(ctx?.__arenaMediaDest?.stream?.getAudioTracks?.().some((t) => t.readyState === "live"))
      };
    }
  };
})();
