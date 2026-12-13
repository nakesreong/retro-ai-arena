// Push-to-Talk & Click-to-Talk Voice Input Controller (v24)
// Mode "auto": uses local GPU/CPU Whisper (/api/stt) when available, seamlessly falls back to browser Web Speech API.
// Hold V anywhere (outside text inputs) or hold/click the Mic button beside the chat bar to speak mid-fight!

export function createVoiceInput({
  prefs,
  els,
  voice,
  onTranscript,
  onStatus,
  onFocusCanvas
}) {
  let sttServerAvailable = false;
  let recording = false;
  let transcribing = false;
  let pttKeyHeld = false;
  let activeBackend = null; // "whisper" | "browser"
  let mediaStream = null;
  let mediaRecorder = null;
  let audioChunks = [];
  let recordStartedAt = 0;
  let browserRec = null;
  let browserTranscript = "";

  function setServerAvailable(flag) {
    sttServerAvailable = Boolean(flag);
  }

  function updateMicUi(state, hint = "") {
    const btn = els.btnMicPtt;
    if (!btn) return;
    btn.classList.toggle("recording", state === "recording");
    btn.classList.toggle("processing", state === "processing");
    if (state === "recording") {
      btn.textContent = "●";
      btn.title = hint || (prefs.lang === "ru" ? "Запись... Отпусти V или кликни, чтобы отправить" : "Recording... Release V or click to send");
    } else if (state === "processing") {
      btn.textContent = "…";
      btn.title = hint || (prefs.lang === "ru" ? "Распознаю речь (Whisper)..." : "Transcribing speech (Whisper)...");
    } else {
      btn.textContent = "🎤";
      btn.title = hint || (prefs.lang === "ru" ? "Голосовой чат (зажми V или кнопку)" : "Push-to-Talk voice chat (hold V or click)");
    }
  }

  function chooseBackend() {
    const mode = prefs.sttMode || "auto";
    if (mode === "whisper") return "whisper";
    if (mode === "browser") return "browser";
    return sttServerAvailable ? "whisper" : "browser";
  }

  async function ensureMicStream() {
    if (mediaStream && mediaStream.active) return mediaStream;
    mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      }
    });
    return mediaStream;
  }

  async function sendBlobToWhisper(blob, mimeType) {
    transcribing = true;
    updateMicUi("processing");
    try {
      const lang = prefs.sttLang && prefs.sttLang !== "auto" ? prefs.sttLang : "auto";
      const qs = new URLSearchParams({ lang });
      const resp = await fetch(`/api/stt?${qs.toString()}`, {
        method: "POST",
        headers: { "Content-Type": mimeType || "audio/webm" },
        body: blob
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || `STT HTTP ${resp.status}`);
      }
      const text = String(data.text || "").trim();
      if (text) {
        onStatus?.(
          prefs.lang === "ru"
            ? `🎤 (${data.durationMs || "?"}мс, ${data.device || "local"}): ${text}`
            : `🎤 (${data.durationMs || "?"}ms, ${data.device || "local"}): ${text}`
        );
        await onTranscript?.(text);
      }
    } catch (err) {
      onStatus?.(
        prefs.lang === "ru"
          ? `Ошибка локального STT: ${err.message}`
          : `Local STT error: ${err.message}`
      );
      if ((prefs.sttMode || "auto") === "auto") {
        sttServerAvailable = false;
      }
    } finally {
      transcribing = false;
      updateMicUi("idle");
      onFocusCanvas?.();
    }
  }

  async function startWhisperRecording() {
    const stream = await ensureMicStream();
    const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
      ? "audio/webm;codecs=opus"
      : MediaRecorder.isTypeSupported("audio/webm")
      ? "audio/webm"
      : "";
    audioChunks = [];
    recordStartedAt = performance.now();
    mediaRecorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    mediaRecorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) audioChunks.push(ev.data);
    };
    mediaRecorder.onstop = () => {
      const elapsed = performance.now() - recordStartedAt;
      const chunks = audioChunks.slice();
      audioChunks = [];
      if (elapsed < 220 || !chunks.length) {
        updateMicUi("idle");
        onFocusCanvas?.();
        return;
      }
      const blob = new Blob(chunks, { type: mediaRecorder?.mimeType || mimeType || "audio/webm" });
      sendBlobToWhisper(blob, blob.type);
    };
    mediaRecorder.start();
    activeBackend = "whisper";
    recording = true;
    updateMicUi("recording");
  }

  function startBrowserRecognition() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      onStatus?.(
        prefs.lang === "ru"
          ? "В этом браузере нет Web Speech API (используй Chrome или локальный Whisper)."
          : "Web Speech API is unavailable in this browser (use Chrome or local Whisper)."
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
    rec.onerror = () => {
      recording = false;
      activeBackend = null;
      updateMicUi("idle");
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
    if (recording || transcribing) return;
    // Stop partner TTS immediately so mic never picks up echo
    voice?.interrupt?.();

    const backend = chooseBackend();
    if (backend === "whisper") {
      try {
        await startWhisperRecording();
        return;
      } catch (err) {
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
      }
    } else {
      startBrowserRecognition();
    }
  }

  function stopRecording() {
    if (!recording) return;
    recording = false;
    if (activeBackend === "whisper" && mediaRecorder && mediaRecorder.state !== "inactive") {
      try {
        mediaRecorder.stop();
      } catch {
        updateMicUi("idle");
      }
    } else if (activeBackend === "browser" && browserRec) {
      try {
        browserRec.stop();
      } catch {
        updateMicUi("idle");
      }
    }
    activeBackend = null;
  }

  function handleKeyDown(e) {
    if (!e.isTrusted || e.repeat) return false;
    if (e.code !== "KeyV") return false;
    if (e.ctrlKey || e.altKey || e.metaKey) return false;
    pttKeyHeld = true;
    e.preventDefault();
    startRecording();
    return true;
  }

  function handleKeyUp(e) {
    if (!e.isTrusted) return false;
    if (e.code !== "KeyV" || !pttKeyHeld) return false;
    pttKeyHeld = false;
    e.preventDefault();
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
      if (recording) {
        stopRecording();
      } else {
        startRecording();
      }
    });

    btn.addEventListener("pointerup", () => {
      // Hold-to-talk if held >= 300ms; quick click acts as toggle!
      if (recording && performance.now() - pointerDownAt >= 300) {
        stopRecording();
      }
      btn.blur();
      onFocusCanvas?.();
    });

    btn.addEventListener("pointerleave", () => {
      if (recording && performance.now() - pointerDownAt >= 300) {
        stopRecording();
      }
    });

    updateMicUi("idle");
  }

  return {
    setServerAvailable,
    startRecording,
    stopRecording,
    handleKeyDown,
    handleKeyUp,
    bindEvents,
    isRecording: () => recording
  };
}
