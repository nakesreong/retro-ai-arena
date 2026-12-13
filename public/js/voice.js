// AI Partner Voice Synthesizer with Sequential AudioQueue (v24)
// Supports:
//   1) Official Google Gemini 3.8 Flash-Lite / Flash TTS via POST /api/tts (natural adult voices: Charon, Fenrir, Orus, etc.)
//   2) Optional browser Web Speech API fallback (only when explicitly chosen in Settings)
// Off by default until toggled on via the topbar Voice button.

export class PartnerVoice {
  constructor() {
    this.enabled = localStorage.getItem("arena_voice_enabled_v2") === "true";
    this.lang = "en";
    this.provider = localStorage.getItem("arena_tts_provider") || "gemini"; // "gemini" | "browser"
    this.ttsModel = localStorage.getItem("arena_tts_model") || "gemini-3.8-flash-lite-tts";
    this.ttsVoice = localStorage.getItem("arena_tts_voice") || "Charon";
    this.apiKey = "";

    this.voices = [];
    this.queue = [];
    this.playing = false;
    this.currentAudio = null;
    this.currentUrl = null;
    this.lastQueuedAt = 0;

    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      const load = () => {
        this.voices = window.speechSynthesis.getVoices() || [];
      };
      load();
      window.speechSynthesis.addEventListener?.("voiceschanged", load);
    }
  }

  configure({ lang, provider, ttsModel, ttsVoice, apiKey } = {}) {
    if (lang) this.lang = lang === "ru" ? "ru" : "en";
    if (provider === "gemini" || provider === "browser") {
      this.provider = provider;
      localStorage.setItem("arena_tts_provider", provider);
    }
    if (ttsModel) {
      this.ttsModel = ttsModel;
      localStorage.setItem("arena_tts_model", ttsModel);
    }
    if (ttsVoice) {
      this.ttsVoice = ttsVoice;
      localStorage.setItem("arena_tts_voice", ttsVoice);
    }
    if (apiKey !== undefined) {
      this.apiKey = String(apiKey || "").trim();
    }
  }

  isSupported() {
    return typeof window !== "undefined";
  }

  setEnabled(flag) {
    this.enabled = Boolean(flag);
    localStorage.setItem("arena_voice_enabled_v2", String(this.enabled));
    if (!this.enabled) this.stop();
  }

  setLang(lang) {
    this.lang = lang === "ru" ? "ru" : "en";
  }

  interrupt() {
    this.stop();
  }

  stop() {
    this.queue = [];
    this.playing = false;
    if (this.currentAudio) {
      try {
        this.currentAudio.pause();
        this.currentAudio.src = "";
      } catch {}
      this.currentAudio = null;
    }
    if (this.currentUrl) {
      try {
        URL.revokeObjectURL(this.currentUrl);
      } catch {}
      this.currentUrl = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
    }
  }

  _cleanForSpeech(raw) {
    return String(raw || "")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\)+/g, "")
      .replace(/\(+/g, "")
      .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  _pickBrowserVoice() {
    if (!this.voices.length && "speechSynthesis" in window) {
      this.voices = window.speechSynthesis.getVoices() || [];
    }
    const prefix = this.lang === "ru" ? "ru" : "en";
    const matching = this.voices.filter((v) => (v.lang || "").toLowerCase().startsWith(prefix));
    if (!matching.length) return null;
    const preferredNames =
      this.lang === "ru"
        ? [/dmitry/i, /pavel/i, /maxim/i, /google русский/i]
        : [/daniel/i, /george/i, /ryan/i, /guy/i, /david/i, /alex/i, /google uk english male/i];
    for (const rx of preferredNames) {
      const hit = matching.find((v) => rx.test(v.name || ""));
      if (hit) return hit;
    }
    return matching[0];
  }

  async _playGeminiItem(item) {
    const resp = await fetch("/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: item.text,
        lang: item.lang,
        voice: item.voice || this.ttsVoice,
        model: item.model || this.ttsModel,
        apiKey: this.apiKey || undefined
      })
    });
    if (!resp.ok) {
      throw new Error(`TTS HTTP ${resp.status}`);
    }
    const blob = await resp.blob();
    if (!this.enabled && !item.bypassEnabled) return;

    const url = URL.createObjectURL(blob);
    this.currentUrl = url;
    const audio = new Audio(url);
    audio.volume = 0.95;
    this.currentAudio = audio;

    await new Promise((resolve) => {
      const finish = () => {
        if (this.currentAudio === audio) this.currentAudio = null;
        if (this.currentUrl === url) {
          URL.revokeObjectURL(url);
          this.currentUrl = null;
        }
        resolve();
      };
      audio.onended = finish;
      audio.onerror = finish;
      audio.play().catch(finish);
    });
  }

  async _playBrowserItem(item) {
    if (!("speechSynthesis" in window)) return;
    await new Promise((resolve) => {
      try {
        const utt = new SpeechSynthesisUtterance(item.text);
        const v = this._pickBrowserVoice();
        if (v) {
          utt.voice = v;
          utt.lang = v.lang;
        } else {
          utt.lang = item.lang === "ru" ? "ru-RU" : "en-GB";
        }
        utt.pitch = 0.88;
        utt.rate = 1.07;
        utt.volume = 0.92;
        utt.onend = () => resolve();
        utt.onerror = () => resolve();
        window.speechSynthesis.speak(utt);
      } catch {
        resolve();
      }
    });
  }

  async _drainQueue() {
    if (this.playing) return;
    this.playing = true;
    try {
      while (this.queue.length > 0) {
        const item = this.queue.shift();
        if (!item || (!this.enabled && !item.bypassEnabled)) continue;
        try {
          if ((item.provider || this.provider) === "gemini") {
            await this._playGeminiItem(item);
          } else {
            await this._playBrowserItem(item);
          }
        } catch {
          // Non-fatal: silently skip failed audio without disrupting gameplay
        }
      }
    } finally {
      this.playing = false;
    }
  }

  speak(text, { force = false } = {}) {
    if (!this.enabled || !this.isSupported()) return;
    const clean = this._cleanForSpeech(text);
    if (!clean) return;

    const now = performance.now();
    if (!force && now - this.lastQueuedAt < 2200 && this.queue.length >= 2) return;
    this.lastQueuedAt = now;

    // Keep queue compact (max 2 pending) so commentary never lags behind a fast round
    while (this.queue.length >= 2) {
      this.queue.shift();
    }
    const lang = /[а-яё]/i.test(clean) ? "ru" : this.lang;
    this.queue.push({ text: clean, lang, provider: this.provider, voice: this.ttsVoice, model: this.ttsModel });
    this._drainQueue();
  }

  async testVoice({ text, voice, model, provider } = {}) {
    this.stop();
    const isRu = this.lang === "ru";
    const sample =
      text ||
      (isRu
        ? "Голос на связи. Бери своего Шао Кана — сейчас проверим, чей гарпун быстрее."
        : "Voice online. Pick your fighter — let us see who owns the corner this round.");
    this.queue.push({
      text: this._cleanForSpeech(sample),
      lang: isRu ? "ru" : "en",
      provider: provider || this.provider,
      voice: voice || this.ttsVoice,
      model: model || this.ttsModel,
      bypassEnabled: true
    });
    await this._drainQueue();
  }
}
