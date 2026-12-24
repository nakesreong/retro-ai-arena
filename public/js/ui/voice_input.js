// Push-to-Talk & Click-to-Talk Voice Input Controller (v38.0)
// Features:
//   - 16kHz Mono PCM Ring-Buffer Recorder (450ms pre-roll BEFORE pressing V + 280ms tail padding AFTER releasing V)
//     so first words and final syllables are NEVER clipped!
//   - Software 80Hz high-pass filter + gentle peak/RMS auto-normalization (-3 dBFS, max 9x gain)
//     for crisp Russian/English accuracy on quiet laptop mics without triggering Windows hardware APOs!
//   - Raw non-communications mic capture (echoCancellation/NS/AGC off) kept warm for 90s idle
//     so Windows/Realtek/Intel SST never ducks or drops game audio while holding V!
//   - Automatic MediaRecorder fallback if WebAudio capture is unavailable, plus Web Speech API browser fallback.

const TARGET_SAMPLE_RATE = 16000;
const PRE_ROLL_MS = 480;
const TAIL_PAD_MS = 280;
const WARM_IDLE_MS = 90000;
const MAX_RECORD_MS = 25000;

function downsampleTo16k(floatBuf, inputRate) {
  if (!floatBuf || !floatBuf.length) return new Float32Array(0);
  if (inputRate === TARGET_SAMPLE_RATE) return new Float32Array(floatBuf);
  const ratio = inputRate / TARGET_SAMPLE_RATE;
  const outLen = Math.max(1, Math.floor(floatBuf.length / ratio));
  const out = new Float32Array(outLen);
  let offset = 0;
  for (let i = 0; i < outLen; i++) {
    const nextOffset = Math.min(floatBuf.length, Math.round((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = offset; j < nextOffset; j++) {
      sum += floatBuf[j];
      count++;
    }
    out[i] = count > 0 ? sum / count : 0;
    offset = nextOffset;
  }
  return out;
}

function concatFloatChunks(chunks) {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Float32Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

function conditionAndEncodeWav16k(samples) {
  const n = samples.length;
  if (n === 0) return new Blob([], { type: "audio/wav" });

  // 1. 1st-order 80Hz High-Pass Filter (removes laptop fan/desk low-end rumble & DC offset)
  const rc = 1 / (2 * Math.PI * 80);
  const dt = 1 / TARGET_SAMPLE_RATE;
  const alpha = rc / (rc + dt);
  const filtered = new Float32Array(n);
  let prevIn = samples[0];
  let prevOut = 0;
  let peak = 0;
  for (let i = 0; i < n; i++) {
    const cur = samples[i];
    const y = alpha * (prevOut + cur - prevIn);
    filtered[i] = y;
    prevIn = cur;
    prevOut = y;
    const a = Math.abs(y);
    if (a > peak) peak = a;
  }

  // 2. Gentle peak auto-normalization toward -2.8 dBFS (0.72), clamped to max 9x gain so silence stays quiet
  let gain = 1.0;
  if (peak >= 0.004 && peak < 0.72) {
    gain = Math.min(9.0, 0.72 / peak);
  } else if (peak > 0.95) {
    gain = 0.88 / peak;
  }

  // 3. Encode clean 16kHz 16-bit mono PCM WAV (44-byte RIFF header)
  const dataBytes = n * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buf);
  const writeStr = (off, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, TARGET_SAMPLE_RATE, true);
  view.setUint32(28, TARGET_SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataBytes, true);

  let off = 44;
  for (let i = 0; i < n; i++) {
    let v = filtered[i] * gain;
    if (v > 0.92 || v < -0.92) v = Math.tanh(v);
    const s = Math.max(-32768, Math.min(32767, Math.round(v * 32767)));
    view.setInt16(off, s, true);
    off += 2;
  }
  return new Blob([buf], { type: "audio/wav" });
}

export function createVoiceInput({
  prefs,
  els,
  voice,
  onTranscript,
  onStatus,
  onMicOpened,
  onMicReleased,
  onFocusCanvas
}) {
  let sttServerAvailable = false;
  let recording = false;
  let starting = false;
  let startSeq = 0;
  let transcribing = false;
  let pttKeyHeld = false;
  let activeBackend = null; // "pcm" | "media" | "browser"
  let activeServerProvider = "auto";

  // Warm raw mic & PCM ring-buffer state
  let mediaStream = null;
  let captureCtx = null;
  let sourceNode = null;
  let processorNode = null;
  let silentGainNode = null;
  let warmIdleTimer = null;
  let tailTimer = null;
  let maxRecTimer = null;
  let preRollChunks = [];
  let preRollSamples = 0;
  let captureChunks = [];
  let captureSamples = 0;
  let recordStartedAt = 0;

  // Fallbacks
  let mediaRecorder = null;
  let mediaChunks = [];
  let browserRec = null;
  let browserTranscript = "";

  function setServerAvailable(flag) {
    sttServerAvailable = Boolean(flag);
  }

  function isMicWarm() {
    return Boolean(
      mediaStream &&
      mediaStream.active &&
      captureCtx &&
      captureCtx.state !== "closed" &&
      processorNode
    );
  }

  function updateMicUi(state, hint = "") {
    const btn = els.btnMicPtt;
    if (!btn) return;
    btn.classList.toggle("recording", state === "recording");
    btn.classList.toggle("opening", state === "opening");
    btn.classList.toggle("processing", state === "processing");
    btn.classList.toggle("warm", isMicWarm());
    if (state === "opening") {
      btn.textContent = "◌";
      btn.title = hint || (prefs.lang === "ru" ? "Открываю микрофон..." : "Opening microphone...");
    } else if (state === "recording") {
      btn.textContent = "●";
      btn.title = hint || (prefs.lang === "ru" ? "Запись... Отпусти V или кликни, чтобы отправить" : "Recording... Release V or click to send");
    } else if (state === "processing") {
      btn.textContent = "…";
      btn.title = hint || (prefs.lang === "ru" ? "Распознаю речь..." : "Transcribing speech...");
    } else {
      btn.textContent = "🎤";
      btn.title = hint || (prefs.lang === "ru" ? "Голосовой чат (зажми V или кнопку)" : "Push-to-Talk voice chat (hold V or click)");
    }
  }

  function chooseBackend() {
    const mode = prefs.sttMode || "auto";
    if (mode === "browser") return { kind: "browser", provider: "browser" };
    if (mode === "whisper") return { kind: "server", provider: "whisper" };
    if (mode === "gemini") return { kind: "server", provider: "gemini" };
    return sttServerAvailable ? { kind: "server", provider: "auto" } : { kind: "browser", provider: "browser" };
  }

  function clearWarmIdleTimer() {
    if (warmIdleTimer) {
      clearTimeout(warmIdleTimer);
      warmIdleTimer = null;
    }
  }

  function scheduleWarmIdleRelease() {
    clearWarmIdleTimer();
    warmIdleTimer = setTimeout(() => {
      warmIdleTimer = null;
      if (!recording && !starting) {
        releaseMicStream();
        updateMicUi("idle");
      }
    }, WARM_IDLE_MS);
  }

  function clearCaptureTimers() {
    if (tailTimer) {
      clearTimeout(tailTimer);
      tailTimer = null;
    }
    if (maxRecTimer) {
      clearTimeout(maxRecTimer);
      maxRecTimer = null;
    }
  }

  function teardownPcmGraph() {
    try { processorNode?.disconnect(); } catch {}
    try { sourceNode?.disconnect(); } catch {}
    try { silentGainNode?.disconnect(); } catch {}
    processorNode = null;
    sourceNode = null;
    silentGainNode = null;
    if (captureCtx) {
      const ctx = captureCtx;
      captureCtx = null;
      try {
        if (ctx.state !== "closed") ctx.close().catch(() => {});
      } catch {}
    }
    preRollChunks = [];
    preRollSamples = 0;
  }

  function releaseMicStream() {
    clearWarmIdleTimer();
    clearCaptureTimers();
    teardownPcmGraph();
    if (mediaStream) {
      try {
        for (const track of mediaStream.getTracks()) {
          track.stop();
        }
      } catch {
        // Ignore track teardown errors
      }
      mediaStream = null;
    }
    try {
      onMicReleased?.();
    } catch {
      // Non-fatal
    }
  }

  async function ensureWarmPcmPipeline() {
    if (isMicWarm()) {
      if (captureCtx.state === "suspended") {
        await captureCtx.resume().catch(() => {});
      }
      return true;
    }
    teardownPcmGraph();
    if (!mediaStream || !mediaStream.active) {
      // IMPORTANT: Keep echoCancellation / noiseSuppression / autoGainControl FALSE!
      // On Windows (Realtek + Intel SST / BT headsets), enabling AEC/NS opens a WASAPI Communications
      // session that ducks other audio by 80% or stalls Emscripten WebAudio playback.
      mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false
        }
      });
      try {
        onMicOpened?.();
      } catch {
        // Non-fatal
      }
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;

    const ctx = new AudioCtx();
    if (ctx.state === "suspended") {
      await ctx.resume().catch(() => {});
    }
    const src = ctx.createMediaStreamSource(mediaStream);
    const proc = ctx.createScriptProcessor(2048, 1, 1);
    const gain = ctx.createGain();
    gain.gain.value = 0; // Zero speaker loopback!

    const maxPreRollSamples = Math.round((TARGET_SAMPLE_RATE * PRE_ROLL_MS) / 1000);
    proc.onaudioprocess = (ev) => {
      const input = ev.inputBuffer.getChannelData(0);
      if (!input || !input.length) return;
      const ds = downsampleTo16k(input, ctx.sampleRate || 48000);
      if (!ds.length) return;

      // Always keep a fresh rolling 480ms pre-buffer while mic is warm
      preRollChunks.push(ds);
      preRollSamples += ds.length;
      while (preRollSamples > maxPreRollSamples && preRollChunks.length > 1) {
        const dropped = preRollChunks.shift();
        preRollSamples -= dropped.length;
      }

      // While recording (or during 280ms tail padding), append to active utterance
      if (recording || tailTimer) {
        captureChunks.push(ds);
        captureSamples += ds.length;
      }
    };

    src.connect(proc);
    proc.connect(gain);
    gain.connect(ctx.destination);

    captureCtx = ctx;
    sourceNode = src;
    processorNode = proc;
    silentGainNode = gain;
    return true;
  }

  async function sendBlobToServer(blob, mimeType, provider = "auto") {
    transcribing = true;
    updateMicUi("processing");
    try {
      const lang = prefs.sttLang && prefs.sttLang !== "auto" ? prefs.sttLang : "auto";
      const qs = new URLSearchParams({ lang, provider: provider || "auto" });
      const resp = await fetch(`/api/stt?${qs.toString()}`, {
        method: "POST",
        headers: { "Content-Type": mimeType || "audio/wav" },
        body: blob
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || `STT HTTP ${resp.status}`);
      }
      const text = String(data.text || "").trim();
      if (text) {
        const tag = data.device || provider || "stt";
        onStatus?.(
          prefs.lang === "ru"
            ? `🎤 (${data.durationMs || "?"}мс, ${tag}): ${text}`
            : `🎤 (${data.durationMs || "?"}ms, ${tag}): ${text}`
        );
        await onTranscript?.(text);
      } else {
        onStatus?.(
          prefs.lang === "ru"
            ? "🎤 Речь не распознана — удерживай V чуть дольше и говори чётче."
            : "🎤 No speech detected — hold V a bit longer and speak clearly."
        );
      }
    } catch (err) {
      onStatus?.(
        prefs.lang === "ru"
          ? `Ошибка STT: ${err.message}`
          : `STT error: ${err.message}`
      );
      if ((prefs.sttMode || "auto") === "auto" && /no stt backend|not configured|not installed/i.test(String(err.message))) {
        sttServerAvailable = false;
      }
    } finally {
      transcribing = false;
      updateMicUi("idle");
      onFocusCanvas?.();
    }
  }

  function finalizePcmUtterance() {
    clearCaptureTimers();
    const chunks = captureChunks.slice();
    const totalSamples = captureSamples;
    captureChunks = [];
    captureSamples = 0;
    const elapsed = performance.now() - recordStartedAt;
    scheduleWarmIdleRelease();

    // Require at least ~180ms of actual held PTT + real audio samples
    if (elapsed < 180 || totalSamples < 2400) {
      updateMicUi("idle");
      onFocusCanvas?.();
      return;
    }

    const pcm = concatFloatChunks(chunks);
    const wavBlob = conditionAndEncodeWav16k(pcm);
    sendBlobToServer(wavBlob, "audio/wav", activeServerProvider);
  }

  async function startServerRecording(provider = "auto", token = startSeq) {
    clearWarmIdleTimer();
    clearCaptureTimers();
    const alreadyWarm = isMicWarm();
    if (!alreadyWarm) {
      updateMicUi("opening");
    }

    let pcmOk = false;
    try {
      pcmOk = await ensureWarmPcmPipeline();
    } catch (err) {
      throw err;
    }

    // Guard against quick PTT release while getUserMedia was resolving
    if (token !== startSeq) {
      if (!alreadyWarm) scheduleWarmIdleRelease();
      updateMicUi("idle");
      onFocusCanvas?.();
      return;
    }

    activeServerProvider = provider || "auto";
    recordStartedAt = performance.now();

    if (pcmOk) {
      // Prepend the rolling 480ms pre-buffer so first syllables spoken right as V goes down are NEVER clipped!
      captureChunks = preRollChunks.slice();
      captureSamples = preRollSamples;
      activeBackend = "pcm";
      recording = true;
      updateMicUi("recording");
      maxRecTimer = setTimeout(() => {
        if (recording && activeBackend === "pcm") stopRecording();
      }, MAX_RECORD_MS);
      return;
    }

    // Legacy MediaRecorder fallback if WebAudio ScriptProcessor unavailable
    const stream = mediaStream;
    const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
      ? "audio/webm;codecs=opus"
      : MediaRecorder.isTypeSupported("audio/webm")
      ? "audio/webm"
      : "";
    mediaChunks = [];
    const rec = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    mediaRecorder = rec;
    rec.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) mediaChunks.push(ev.data);
    };
    rec.onstop = () => {
      const elapsed = performance.now() - recordStartedAt;
      const chunks = mediaChunks.slice();
      mediaChunks = [];
      const recMime = rec.mimeType || mimeType || "audio/webm";
      if (mediaRecorder === rec) mediaRecorder = null;
      scheduleWarmIdleRelease();
      if (elapsed < 220 || !chunks.length) {
        updateMicUi("idle");
        onFocusCanvas?.();
        return;
      }
      const blob = new Blob(chunks, { type: recMime });
      sendBlobToServer(blob, blob.type, activeServerProvider);
    };
    rec.start();
    activeBackend = "media";
    recording = true;
    updateMicUi("recording");
  }

  function startBrowserRecognition() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      onStatus?.(
        prefs.lang === "ru"
          ? "В этом браузере нет Web Speech API (используй Chrome или серверный STT)."
          : "Web Speech API is unavailable in this browser (use Chrome or server STT)."
      );
      return false;
    }
    browserTranscript = "";
    const rec = new SR();
    const sttLang = prefs.sttLang && prefs.sttLang !== "auto" ? prefs.sttLang : prefs.lang;
    rec.lang = sttLang === "ru" ? "ru-RU" : "en-US";
    rec.interimResults = false;
    rec.continuous = false;
    rec.maxAlternatives = 1;

    rec.onresult = (ev) => {
      const parts = [];
      for (let i = 0; i < ev.results.length; i++) {
        const t = ev.results[i]?.[0]?.transcript;
        if (t) parts.push(t.trim());
      }
      browserTranscript = parts.join(" ").trim();
    };
    rec.onerror = (ev) => {
      const code = ev?.error || "unknown";
      recording = false;
      activeBackend = null;
      updateMicUi("idle");
      if (code !== "aborted") {
        onStatus?.(
          prefs.lang === "ru"
            ? `Ошибка браузерного STT (${code})`
            : `Browser STT error (${code})`
        );
      }
    };
    rec.onend = async () => {
      recording = false;
      activeBackend = null;
      updateMicUi("idle");
      const txt = browserTranscript.trim();
      browserTranscript = "";
      if (txt) await onTranscript?.(txt);
      onFocusCanvas?.();
    };
    browserRec = rec;
    activeBackend = "browser";
    recording = true;
    updateMicUi("recording");
    rec.start();
    return true;
  }

  async function startRecording() {
    if (recording || starting || transcribing || tailTimer) return;
    // Stop partner TTS immediately so mic never picks up echo (never touches game audio!)
    voice?.interrupt?.();

    const myToken = ++startSeq;
    const backend = chooseBackend();
    if (backend.kind === "server") {
      starting = true;
      try {
        await startServerRecording(backend.provider, myToken);
        return;
      } catch (err) {
        releaseMicStream();
        if (myToken !== startSeq) {
          updateMicUi("idle");
          return;
        }
        if ((prefs.sttMode || "auto") === "auto") {
          startBrowserRecognition();
          return;
        }
        onStatus?.(
          prefs.lang === "ru"
            ? `Нет доступа к микрофону: ${err.message}`
            : `Microphone error: ${err.message}`
        );
        updateMicUi("idle");
      } finally {
        starting = false;
      }
    } else {
      startBrowserRecognition();
    }
  }

  function stopRecording({ immediate = false } = {}) {
    startSeq++;
    if (!recording) {
      if (starting) {
        starting = false;
        updateMicUi("idle");
      }
      if (immediate && tailTimer) {
        clearCaptureTimers();
        captureChunks = [];
        captureSamples = 0;
        updateMicUi("idle");
      }
      return;
    }
    recording = false;
    const prevBackend = activeBackend;
    activeBackend = null;

    if (prevBackend === "pcm") {
      if (maxRecTimer) {
        clearTimeout(maxRecTimer);
        maxRecTimer = null;
      }
      if (immediate) {
        clearCaptureTimers();
        captureChunks = [];
        captureSamples = 0;
        updateMicUi("idle");
        return;
      }
      // Keep collecting PCM frames for 280ms AFTER releasing V so the final syllable is NEVER chopped off!
      updateMicUi("processing");
      tailTimer = setTimeout(() => {
        tailTimer = null;
        finalizePcmUtterance();
      }, TAIL_PAD_MS);
    } else if (prevBackend === "media" && mediaRecorder && mediaRecorder.state !== "inactive") {
      try {
        mediaRecorder.stop();
      } catch {
        releaseMicStream();
        updateMicUi("idle");
      }
    } else if (prevBackend === "browser" && browserRec) {
      try {
        browserRec.stop();
      } catch {
        updateMicUi("idle");
      }
    } else {
      updateMicUi("idle");
    }
  }

  function cancelRecording() {
    pttKeyHeld = false;
    stopRecording({ immediate: true });
    releaseMicStream();
    updateMicUi("idle");
  }

  function handleKeyDown(e) {
    if (!e.isTrusted || e.repeat) return false;
    if (e.code !== "KeyV") return false;
    if (e.ctrlKey || e.altKey || e.metaKey) return false;
    pttKeyHeld = true;
    e.preventDefault();
    e.stopImmediatePropagation();
    startRecording();
    return true;
  }

  function handleKeyUp(e) {
    if (!e.isTrusted) return false;
    if (e.code !== "KeyV" || !pttKeyHeld) return false;
    pttKeyHeld = false;
    e.preventDefault();
    e.stopImmediatePropagation();
    stopRecording();
    return true;
  }

  function bindEvents() {
    const btn = els.btnMicPtt;
    if (!btn) return;
    let pointerDownAt = 0;

    btn.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      pointerDownAt = performance.now();
      if (recording || starting) {
        stopRecording();
      } else {
        startRecording();
      }
    });

    btn.addEventListener("pointerup", () => {
      // Hold-to-talk if held >= 300ms; quick click acts as toggle!
      if ((recording || starting) && performance.now() - pointerDownAt >= 300) {
        stopRecording();
      }
      btn.blur();
      onFocusCanvas?.();
    });

    btn.addEventListener("pointerleave", () => {
      if ((recording || starting) && performance.now() - pointerDownAt >= 300) {
        stopRecording();
      }
    });

    updateMicUi("idle");
  }

  return {
    setServerAvailable,
    startRecording,
    stopRecording,
    cancelRecording,
    handleKeyDown,
    handleKeyUp,
    bindEvents,
    isRecording: () => recording || starting || Boolean(tailTimer)
  };
}
