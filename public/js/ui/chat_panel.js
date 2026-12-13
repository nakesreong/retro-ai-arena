// Arena Chat Panel, Subtitles, Ticker & Status Badges UI Module

import { TACTIC_LABELS, MOOD_LABELS, GAMBIT_CATALOG } from "../partner_brain.js";

export function createChatPanel({
  prefs,
  els,
  voice,
  tabId,
  getActiveTactic,
  onPlayerActivity
}) {
  let subtitleHideTimer = null;

  function showPartnerLine(text, { speak = true, forceSpeak = false, pushFeed = true } = {}) {
    if (!text) return;
    if (els.partnerQuipEl) els.partnerQuipEl.textContent = text;

    if (els.arenaSubtitleEl && els.subSpeakerEl && els.subTextEl) {
      els.subSpeakerEl.textContent = prefs.partnerName.toUpperCase();
      els.subTextEl.textContent = text;
      els.arenaSubtitleEl.classList.remove("hidden");
      els.arenaSubtitleEl.style.animation = "none";
      void els.arenaSubtitleEl.offsetWidth;
      els.arenaSubtitleEl.style.animation = "";
      if (subtitleHideTimer) clearTimeout(subtitleHideTimer);
      subtitleHideTimer = setTimeout(() => {
        els.arenaSubtitleEl.classList.add("hidden");
      }, 5800);
    }

    if (pushFeed && els.feedListEl) {
      const empty = els.feedListEl.querySelector(".feed-empty");
      if (empty) empty.remove();
      const hhmmss = new Date().toTimeString().slice(0, 8);
      const tLabels = TACTIC_LABELS[prefs.lang] || TACTIC_LABELS.en;
      const tact = tLabels[getActiveTactic?.()] || "";

      const card = document.createElement("div");
      card.className = "feed-item";
      const head = document.createElement("div");
      head.className = "feed-item-head";
      const nameEl = document.createElement("span");
      nameEl.className = "feed-name";
      nameEl.textContent = prefs.partnerName;
      const metaEl = document.createElement("span");
      metaEl.className = "feed-meta";
      metaEl.textContent = tact ? `${tact} • ${hhmmss}` : hhmmss;
      head.append(nameEl, metaEl);

      const msgEl = document.createElement("p");
      msgEl.className = "feed-msg";
      msgEl.textContent = text;

      card.append(head, msgEl);
      els.feedListEl.appendChild(card);

      while (els.feedListEl.children.length > 40) {
        els.feedListEl.firstElementChild.remove();
      }
      els.feedListEl.scrollTop = els.feedListEl.scrollHeight;
    }

    if (speak) {
      voice.speak(text, { force: forceSpeak });
    }
  }

  function appendPlayerChatBubble(senderName, text) {
    if (!text || !els.feedListEl) return;
    const empty = els.feedListEl.querySelector(".feed-empty");
    if (empty) empty.remove();
    const hhmmss = new Date().toTimeString().slice(0, 8);

    const card = document.createElement("div");
    card.className = "feed-item from-player";
    const head = document.createElement("div");
    head.className = "feed-item-head";
    const nameEl = document.createElement("span");
    nameEl.className = "feed-name";
    nameEl.textContent = senderName || prefs.playerName;
    const metaEl = document.createElement("span");
    metaEl.className = "feed-meta";
    metaEl.textContent = `1P • ${hhmmss}`;
    head.append(nameEl, metaEl);

    const msgEl = document.createElement("p");
    msgEl.className = "feed-msg";
    msgEl.textContent = text;

    card.append(head, msgEl);
    els.feedListEl.appendChild(card);

    while (els.feedListEl.children.length > 50) {
      els.feedListEl.firstElementChild.remove();
    }
    els.feedListEl.scrollTop = els.feedListEl.scrollHeight;
  }

  async function sendPlayerChat(rawText) {
    const text = String(rawText || "").trim();
    if (!text) return;
    onPlayerActivity?.();
    appendPlayerChatBubble(prefs.playerName, text);
    try {
      await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, sender: prefs.playerName, tabId })
      });
    } catch {
      // Offline fallback
    }
  }

  function updateTacticBadge(mode) {
    if (!els.tacticBadgeEl) return;
    const labels = TACTIC_LABELS[prefs.lang] || TACTIC_LABELS.en;
    els.tacticBadgeEl.textContent = labels[mode] || String(mode || "").toUpperCase();
  }

  function updateMoodBadge(mood) {
    if (!els.moodBadgeEl) return;
    const labels = MOOD_LABELS[prefs.lang] || MOOD_LABELS.en;
    els.moodBadgeEl.textContent = labels[mood] || mood;
  }

  function updateGambitBadge(ev) {
    if (!els.gambitBadgeEl) return;
    if (!ev || ev.type === "expired" || ev.type === "resolved") {
      els.gambitBadgeEl.classList.add("hidden");
      els.gambitBadgeEl.classList.remove("triggered");
      return;
    }
    const id = ev.gambit?.id;
    const spec = GAMBIT_CATALOG[id];
    const label = spec ? (spec[prefs.lang] || spec.en) : id || "TRAP";
    els.gambitBadgeEl.textContent = ev.type === "triggered" ? `⚡ ${label}` : `🎯 ${label}`;
    els.gambitBadgeEl.classList.toggle("triggered", ev.type === "triggered");
    els.gambitBadgeEl.classList.remove("hidden");
  }

  function updateScoreBadge(dossier) {
    if (!els.scoreBadgeEl || !dossier) return;
    const m = dossier.matchScore || { p1: 0, p2: 0 };
    const r = dossier.seriesScore || { p1: 0, p2: 0, draws: 0 };
    els.scoreBadgeEl.textContent = `${m.p1} : ${m.p2} (R ${r.p1}:${r.p2})`;
    els.scoreBadgeEl.title = `Matches (Sets): ${m.p1}:${m.p2} | All-Time Rounds: ${r.p1}:${r.p2} (draws: ${r.draws || 0})`;
  }

  return {
    showPartnerLine,
    appendPlayerChatBubble,
    sendPlayerChat,
    updateTacticBadge,
    updateMoodBadge,
    updateGambitBadge,
    updateScoreBadge
  };
}
