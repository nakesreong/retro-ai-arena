// Lightweight Browser Voice Synthesizer (Web Speech API) for the AI Partner
// 100% offline, zero API cost, cleans emoji/markdown/parentheses before speaking.

export class PartnerVoice {
  constructor() {
    // Off by default — user requested no robotic browser TTS unless explicitly toggled on
    this.enabled = localStorage.getItem("arena_voice_enabled_v2") === "true";
    this.lang = "en";
    this.voices = [];
    this.lastSpokenAt = 0;

    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      const load = () => {
        this.voices = window.speechSynthesis.getVoices() || [];
      };
      load();
      window.speechSynthesis.addEventListener?.("voiceschanged", load);
    }
  }

  isSupported() {
    return typeof window !== "undefined" && "speechSynthesis" in window;
  }

  setEnabled(flag) {
    this.enabled = Boolean(flag);
    localStorage.setItem("arena_voice_enabled_v2", String(this.enabled));
    if (!this.enabled) this.stop();
  }

  setLang(lang) {
    this.lang = lang === "ru" ? "ru" : "en";
  }

  stop() {
    if (this.isSupported()) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }
  }

  _cleanForSpeech(raw) {
    return String(raw || "")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\)+/g, "")
      .replace(/\(+/g, "")
      // Strip emoji & pictographs so TTS doesn't read "tiger face" aloud
      .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  _pickVoice() {
    if (!this.voices.length && this.isSupported()) {
      this.voices = window.speechSynthesis.getVoices() || [];
    }
    const prefix = this.lang === "ru" ? "ru" : "en";
    const matching = this.voices.filter((v) => (v.lang || "").toLowerCase().startsWith(prefix));
    if (!matching.length) return null;

    // Prefer deeper / male voices (e.g. Microsoft Dmitry / Pavel / Daniel / George / Guy / David)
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

  speak(text, { force = false } = {}) {
    if (!this.enabled || !this.isSupported()) return;
    const clean = this._cleanForSpeech(text);
    if (!clean) return;

    const now = performance.now();
    if (!force && now - this.lastSpokenAt < 3800) return;
    this.lastSpokenAt = now;

    try {
      window.speechSynthesis.cancel();
      const utt = new SpeechSynthesisUtterance(clean);
      const voice = this._pickVoice();
      if (voice) {
        utt.voice = voice;
        utt.lang = voice.lang;
      } else {
        utt.lang = this.lang === "ru" ? "ru-RU" : "en-GB";
      }
      utt.pitch = 0.88;
      utt.rate = 1.07;
      utt.volume = 0.92;
      window.speechSynthesis.speak(utt);
    } catch {
      // Ignore browser autoplay restrictions before first user click
    }
  }
}
