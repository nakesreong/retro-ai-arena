// Local Voice Bridge: GPU/CPU Whisper STT Worker + Official Gemini 3.8 Flash TTS Proxy (v24)
// 100% optional & graceful: if Python/faster-whisper or API key is absent, degrades cleanly.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

const ALLOWED_TTS_MODELS = new Set([
  "gemini-3.8-flash-lite-tts",
  "gemini-3.8-flash-tts",
  "gemini-2.5-flash-preview-tts"
]);

const ALLOWED_TTS_VOICES = new Set([
  "Fenrir",
  "Alnilam",
  "Charon",
  "Orus",
  "Enceladus",
  "Puck",
  "Umbriel",
  "Schedar"
]);

function resolvePythonBin() {
  if (process.env.STT_PYTHON && fs.existsSync(process.env.STT_PYTHON)) {
    return process.env.STT_PYTHON;
  }
  if (process.platform === "win32") {
    const localPy = path.join(os.homedir(), "AppData", "Local", "Python", "bin", "python.exe");
    if (fs.existsSync(localPy)) return localPy;
    return "python";
  }
  return "python3";
}

function wrapPcmAsWav(pcmBuf, sampleRate = 24000, channels = 1, bitsPerSample = 16) {
  if (pcmBuf.length >= 4 && pcmBuf.slice(0, 4).toString("ascii") === "RIFF") {
    return pcmBuf;
  }
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcmBuf.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16); // Subchunk1Size (PCM)
  header.writeUInt16LE(1, 20);  // AudioFormat (1 = PCM)
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcmBuf.length, 40);
  return Buffer.concat([header, pcmBuf]);
}

function parseSampleRate(mimeType = "") {
  const m = String(mimeType).match(/rate=(\d+)/i);
  const r = m ? Number(m[1]) : 24000;
  return Number.isFinite(r) && r >= 8000 && r <= 96000 ? r : 24000;
}

function mimeToExt(mimeType = "") {
  const low = String(mimeType).toLowerCase();
  if (low.includes("wav")) return ".wav";
  if (low.includes("ogg")) return ".ogg";
  if (low.includes("mp4") || low.includes("m4a")) return ".m4a";
  if (low.includes("mpeg") || low.includes("mp3")) return ".mp3";
  return ".webm";
}

class VoiceBridge {
  constructor({ rootDir }) {
    this.rootDir = rootDir;
    this.workerScript = path.join(rootDir, "scripts", "stt_worker.py");
    this.pythonBin = resolvePythonBin();

    this.worker = null;
    this.workerReady = false;
    this.workerLoading = false;
    this.workerMeta = { model: process.env.STT_MODEL || "large-v3-turbo", device: null, computeType: null };
    this.workerError = null;
    this.stdoutBuf = "";
    this.nextReqId = 1;
    this.pending = new Map();
    this.readyWaiters = [];

    this.ttsCache = new Map();
    this.ttsMaxCache = 24;

    const cleanup = () => this.shutdown();
    process.once("exit", cleanup);
    process.once("SIGINT", cleanup);
    process.once("SIGTERM", cleanup);
  }

  getTtsKey(explicitKey = "") {
    return (
      String(explicitKey || "").trim() ||
      String(process.env.GEMINI_TTS_API_KEY || "").trim() ||
      String(process.env.GEMINI_API_KEY || "").trim() ||
      String(process.env.GOOGLE_API_KEY || "").trim()
    );
  }

  getStatus() {
    const workerExists = fs.existsSync(this.workerScript);
    return {
      sttScriptAvailable: workerExists,
      sttReady: this.workerReady,
      sttLoading: this.workerLoading,
      sttModel: this.workerMeta.model,
      sttDevice: this.workerMeta.device,
      sttError: this.workerError,
      ttsGeminiConfigured: Boolean(this.getTtsKey()),
      ttsDefaultModel: process.env.GEMINI_TTS_MODEL || "gemini-3.8-flash-lite-tts",
      ttsDefaultVoice: process.env.GEMINI_TTS_VOICE || "Fenrir",
      ttsVoices: Array.from(ALLOWED_TTS_VOICES)
    };
  }

  shutdown() {
    if (this.worker && !this.worker.killed) {
      try {
        this.worker.kill();
      } catch {
        // Ignore
      }
    }
    this.worker = null;
    this.workerReady = false;
    this.workerLoading = false;
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new Error("STT worker shut down"));
    }
    this.pending.clear();
  }

  async ensureSttWorker() {
    if (this.worker && this.workerReady) return this.workerMeta;
    if (!fs.existsSync(this.workerScript)) {
      throw new Error("scripts/stt_worker.py not found");
    }

    if (this.worker && this.workerLoading) {
      return new Promise((resolve, reject) => {
        this.readyWaiters.push({ resolve, reject });
      });
    }

    this.workerLoading = true;
    this.workerReady = false;
    this.workerError = null;
    this.stdoutBuf = "";

    return new Promise((resolve, reject) => {
      this.readyWaiters.push({ resolve, reject });
      const child = spawn(this.pythonBin, ["-u", this.workerScript], {
        cwd: this.rootDir,
        env: {
          ...process.env,
          PYTHONIOENCODING: "utf-8",
          STT_MODEL: process.env.STT_MODEL || "large-v3-turbo",
          STT_DEVICE: process.env.STT_DEVICE || "auto"
        },
        stdio: ["pipe", "pipe", "pipe"]
      });
      this.worker = child;

      const failBoot = (msg) => {
        this.workerLoading = false;
        this.workerReady = false;
        this.workerError = msg;
        const waiters = this.readyWaiters.splice(0);
        for (const w of waiters) w.reject(new Error(msg));
      };

      const bootTimer = setTimeout(() => {
        if (!this.workerReady) {
          this.shutdown();
          failBoot("Whisper worker startup timed out (model download or CUDA init took > 180s)");
        }
      }, 180000);

      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk) => {
        this.stdoutBuf += chunk;
        let nl;
        while ((nl = this.stdoutBuf.indexOf("\n")) !== -1) {
          const line = this.stdoutBuf.slice(0, nl).trim();
          this.stdoutBuf = this.stdoutBuf.slice(nl + 1);
          if (!line) continue;
          let msg;
          try {
            msg = JSON.parse(line);
          } catch {
            continue;
          }

          if (msg.ready !== undefined) {
            clearTimeout(bootTimer);
            this.workerLoading = false;
            if (msg.ready) {
              this.workerReady = true;
              this.workerMeta = {
                model: msg.model || this.workerMeta.model,
                device: msg.device || "unknown",
                computeType: msg.computeType || null,
                loadMs: msg.loadMs || 0
              };
              const waiters = this.readyWaiters.splice(0);
              for (const w of waiters) w.resolve(this.workerMeta);
            } else {
              failBoot(msg.error || "STT worker failed to initialize");
            }
            continue;
          }

          if (msg.id && this.pending.has(msg.id)) {
            const p = this.pending.get(msg.id);
            this.pending.delete(msg.id);
            clearTimeout(p.timer);
            if (msg.ok) p.resolve(msg);
            else p.reject(new Error(msg.error || "STT transcription failed"));
          }
        }
      });

      let stderrTail = "";
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (d) => {
        stderrTail = (stderrTail + d).slice(-1200);
      });

      child.on("error", (err) => {
        clearTimeout(bootTimer);
        this.worker = null;
        failBoot(`Failed to spawn Python STT worker (${this.pythonBin}): ${err.message}`);
      });

      child.on("exit", (code) => {
        clearTimeout(bootTimer);
        this.worker = null;
        const wasReady = this.workerReady;
        this.workerReady = false;
        this.workerLoading = false;
        const errMsg = `STT worker exited (code ${code})${stderrTail ? `: ${stderrTail.trim().slice(-240)}` : ""}`;
        if (!wasReady && this.readyWaiters.length > 0) {
          failBoot(errMsg);
        } else {
          this.workerError = errMsg;
        }
        for (const [, p] of this.pending) {
          clearTimeout(p.timer);
          p.reject(new Error(errMsg));
        }
        this.pending.clear();
      });
    });
  }

  async transcribeBuffer(audioBuf, { mimeType = "audio/webm", language = "auto", prompt = "" } = {}) {
    if (!audioBuf || audioBuf.length < 200) {
      return { ok: true, text: "", empty: true };
    }
    await this.ensureSttWorker();

    const id = this.nextReqId++;
    const tmpFile = path.join(os.tmpdir(), `arena_stt_${process.pid}_${id}_${Date.now()}${mimeToExt(mimeType)}`);
    fs.writeFileSync(tmpFile, audioBuf);

    try {
      const result = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          this.pending.delete(id);
          reject(new Error("STT transcription timed out (>30s)"));
        }, 30000);
        this.pending.set(id, { resolve, reject, timer });
        this.worker.stdin.write(
          JSON.stringify({ id, audioPath: tmpFile, language, prompt }) + "\n",
          "utf8"
        );
      });
      return result;
    } finally {
      try {
        fs.unlinkSync(tmpFile);
      } catch {
        // Ignore cleanup failure
      }
    }
  }

  async synthesizeGeminiTts({
    text,
    lang = "ru",
    voice = "",
    model = "",
    stylePrompt = "",
    apiKey = ""
  }) {
    const cleanText = String(text || "")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\)+/g, "")
      .replace(/\(+/g, "")
      .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 380);

    if (!cleanText) {
      throw new Error("Empty text for TTS");
    }

    const key = this.getTtsKey(apiKey);
    if (!key) {
      const err = new Error("No Gemini TTS API key configured (set GEMINI_TTS_API_KEY in .env or Settings)");
      err.statusCode = 400;
      throw err;
    }

    const chosenModel = ALLOWED_TTS_MODELS.has(model)
      ? model
      : (ALLOWED_TTS_MODELS.has(process.env.GEMINI_TTS_MODEL) ? process.env.GEMINI_TTS_MODEL : "gemini-3.8-flash-lite-tts");
    const chosenVoice = ALLOWED_TTS_VOICES.has(voice)
      ? voice
      : (ALLOWED_TTS_VOICES.has(process.env.GEMINI_TTS_VOICE) ? process.env.GEMINI_TTS_VOICE : "Fenrir");

    const isRu = lang === "ru" || /[а-яё]/i.test(cleanText);
    const defaultStyle = isRu
      ? "[Speak naturally in Russian with a warm, grounded, dry-witted adult male baritone voice, relaxed conversational fighting-game sparring pace, natural breaths, zero theatrical exaggeration.]"
      : "[Speak naturally in English with a warm, grounded, dry-witted adult male British baritone voice, relaxed conversational fighting-game sparring pace, natural breaths, zero theatrical exaggeration.]";
    const style = stylePrompt ? `[${String(stylePrompt).replace(/^\[|\]$/g, "").slice(0, 240)}]` : defaultStyle;

    const cacheKey = `${chosenModel}|${chosenVoice}|${isRu ? "ru" : "en"}|${cleanText}`;
    if (this.ttsCache.has(cacheKey)) {
      return {
        wav: this.ttsCache.get(cacheKey),
        model: chosenModel,
        voice: chosenVoice,
        cached: true
      };
    }

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(chosenModel)}:generateContent?key=${encodeURIComponent(key)}`;
    const resp = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: `${style}\n\n${cleanText}` }] }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: chosenVoice }
            }
          }
        }
      })
    });

    if (!resp.ok) {
      const errBody = await resp.text().catch(() => "");
      const err = new Error(`Gemini TTS HTTP ${resp.status}: ${errBody.slice(0, 260)}`);
      err.statusCode = resp.status === 429 ? 429 : 502;
      throw err;
    }

    const data = await resp.json();
    const parts = data?.candidates?.[0]?.content?.parts || [];
    const audioPart = parts.find((p) => p?.inlineData?.data);
    if (!audioPart) {
      const err = new Error("Gemini TTS returned no audio payload");
      err.statusCode = 502;
      throw err;
    }

    const rawBuf = Buffer.from(audioPart.inlineData.data, "base64");
    const sampleRate = parseSampleRate(audioPart.inlineData.mimeType || "");
    const wav = wrapPcmAsWav(rawBuf, sampleRate, 1, 16);

    this.ttsCache.set(cacheKey, wav);
    if (this.ttsCache.size > this.ttsMaxCache) {
      const oldest = this.ttsCache.keys().next().value;
      this.ttsCache.delete(oldest);
    }

    return { wav, model: chosenModel, voice: chosenVoice, cached: false };
  }
}

module.exports = { VoiceBridge, ALLOWED_TTS_MODELS, ALLOWED_TTS_VOICES, wrapPcmAsWav };
