// Session Token, Model & Quota Benchmark Meter UI (Dark Neobrutalism)
// Lets the user start/stop session timers from the top bar, watch live token usage per model,
// enter optional 5h quota % before/after, and compare saved runs across models (Helium High/Med, Carbon, Flash).

function fmtTok(n) {
  const num = Number(n || 0);
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}K`;
  return String(num);
}

function fmtDur(sec) {
  const s = Math.max(0, Math.floor(Number(sec || 0)));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function createMeterUi({ prefs, t, getCurrentRomName, els }) {
  const {
    btnMeter,
    modal,
    btnClose,
    titleEl,
    hintEl,
    inpLabel,
    inpQuotaStart,
    inpQuotaEnd,
    selScope,
    btnStart,
    btnStop,
    btnRefresh,
    liveGrid,
    modelsBox,
    historyBox
  } = els;

  let state = { recording: false, live: null, history: [] };
  let pollTimer = null;
  let tickTimer = null;
  let isOpen = false;

  function updateHeaderButton() {
    if (!btnMeter) return;
    const ru = prefs.lang === "ru";
    if (state.recording && state.live?.startedAtMs) {
      const sec = Math.max(0, Math.floor((Date.now() - state.live.startedAtMs) / 1000));
      btnMeter.classList.add("recording");
      btnMeter.textContent = `📊 REC ${fmtDur(sec)}`;
      btnMeter.title = ru
        ? `Идёт замер сессии (${state.live.label}) — кликни для разбивки по моделям и квоте`
        : `Recording session meter (${state.live.label}) — click for model & quota breakdown`;
    } else {
      btnMeter.classList.remove("recording");
      btnMeter.textContent = ru ? "📊 Квота" : "📊 Meter";
      btnMeter.title = ru
        ? "Замер лимитов и токенов сессии по моделям"
        : "Session token & quota benchmark meter";
    }
  }

  function render() {
    const ru = prefs.lang === "ru";
    if (titleEl) titleEl.textContent = ru ? "📊 Замер лимитов и моделей" : "📊 Session Quota & Token Meter";
    if (hintEl) {
      hintEl.textContent = ru
        ? "Засекай сессию перед игрой — счётчик автоматически читает токены по каждой модели из локальных логов Antigravity, а если вписать % квоты (5ч) до и после, посчитает точный расход %/час."
        : "Start a benchmark before playing — automatically tracks live tokens & turns per model from local Antigravity transcripts, plus optional 5h quota % delta and %/hour burn rate.";
    }
    const lblLabel = document.getElementById("lbl-meter-label");
    const lblScope = document.getElementById("lbl-meter-scope");
    const lblQStart = document.getElementById("lbl-meter-qstart");
    const lblQEnd = document.getElementById("lbl-meter-qend");
    if (lblLabel) lblLabel.textContent = ru ? "Метка сессии / модель" : "Session Label / Model";
    if (lblScope) lblScope.textContent = ru ? "Фильтр потоков" : "Streams Scope";
    if (lblQStart) lblQStart.textContent = ru ? "Квота 5ч ДО (%)" : "5h Quota BEFORE (%)";
    if (lblQEnd) lblQEnd.textContent = ru ? "Квота 5ч ПОСЛЕ (%)" : "5h Quota AFTER (%)";
    if (selScope && selScope.options.length >= 2) {
      selScope.options[0].textContent = ru ? "🎮 Только игровые потоки" : "🎮 Gaming Streams Only";
      selScope.options[1].textContent = ru ? "🌐 Все активные вкладки IDE" : "🌐 All Active IDE Tabs";
    }
    if (inpQuotaStart) inpQuotaStart.placeholder = ru ? "напр. 12" : "e.g. 12";
    if (inpQuotaEnd) inpQuotaEnd.placeholder = ru ? "напр. 19" : "e.g. 19";

    const rec = Boolean(state.recording && state.live);
    if (btnStart) {
      btnStart.textContent = rec
        ? ru ? "↺ Перезапустить замер" : "↺ Restart Meter"
        : ru ? "▶ Засечь сессию" : "▶ Start Session";
    }
    if (btnStop) {
      btnStop.disabled = !rec;
      btnStop.textContent = ru ? "⏹ Стоп и сохранить" : "⏹ Stop & Save";
    }
    if (btnRefresh) {
      btnRefresh.textContent = ru ? "↻ Обновить" : "↻ Refresh";
    }

    if (rec) {
      const l = state.live;
      const elapsed = l.startedAtMs ? Math.max(0, Math.floor((Date.now() - l.startedAtMs) / 1000)) : l.elapsedSec || 0;
      if (liveGrid) {
        liveGrid.innerHTML = `
          <div class="meter-stat">
            <span class="meter-k">${ru ? "ВРЕМЯ" : "ELAPSED"}</span>
            <span class="meter-v meter-v-volt">${fmtDur(elapsed)}</span>
            <span class="meter-sub">${esc(l.label)}</span>
          </div>
          <div class="meter-stat">
            <span class="meter-k">${ru ? "ХОДЫ (ПУСТЫХ)" : "TURNS (EMPTY)"}</span>
            <span class="meter-v">${l.turns} <small>(${l.emptyPolls})</small></span>
            <span class="meter-sub">${l.streams?.length || 0} ${ru ? "поток(ов)" : "stream(s)"}</span>
          </div>
          <div class="meter-stat">
            <span class="meter-k">${ru ? "НОВЫЕ / ВЫХОД" : "NEW IN / OUT"}</span>
            <span class="meter-v meter-v-cyan">${fmtTok(l.inputTokens)} / ${fmtTok(l.outputTokens)}</span>
            <span class="meter-sub">${ru ? "токенов" : "tokens"}</span>
          </div>
          <div class="meter-stat">
            <span class="meter-k">${ru ? "КЭШ / ПИК ОКНА" : "CACHE / PEAK CTX"}</span>
            <span class="meter-v meter-v-mint">${fmtTok(l.cacheReadTokens)} / ${fmtTok(l.peakContextTokens)}</span>
            <span class="meter-sub">${l.quotaStart5h !== null ? `5h start: ${l.quotaStart5h}%` : ru ? "5h % не задан" : "5h % optional"}</span>
          </div>
        `;
      }

      if (modelsBox) {
        const models = l.byModel || [];
        if (models.length === 0) {
          modelsBox.innerHTML = `<div class="meter-empty">${
            ru
              ? "Пока 0 ходов с момента старта замера — разбуди агента или сделай ход в игре."
              : "0 model turns recorded since start — wake your agent or play a round."
          }</div>`;
        } else {
          modelsBox.innerHTML = `
            <div class="meter-section-head">${ru ? "Разбивка по моделям (живой замер)" : "Live Per-Model Breakdown"}</div>
            <div class="meter-model-list">
              ${models
                .map(
                  (m) => `
                <div class="meter-model-row">
                  <span class="meter-model-name">${esc(m.model)}</span>
                  <span class="meter-model-num">${m.turns} ${ru ? "ход." : "t"}</span>
                  <span class="meter-model-num">in ${fmtTok(m.inputTokens)}</span>
                  <span class="meter-model-num">cache ${fmtTok(m.cacheReadTokens)}</span>
                  <span class="meter-model-num">out ${fmtTok(m.outputTokens)}</span>
                  <span class="meter-model-num">${ru ? "пик" : "peak"} ${fmtTok(m.peakContextTokens)}</span>
                </div>`
                )
                .join("")}
            </div>
          `;
        }
      }
    } else {
      if (liveGrid) {
        liveGrid.innerHTML = `<div class="meter-empty">${
          ru
            ? "Замер не запущен. Впиши метку (например «Diablo · Helium High»), по желанию текущий % квоты 5ч и жми «▶ Засечь сессию»."
            : "Meter idle. Enter a label (e.g. 'Diablo · Helium High'), optional current 5h quota %, and press Start."
        }</div>`;
      }
      if (modelsBox) modelsBox.innerHTML = "";
    }

    if (historyBox) {
      const list = state.history || [];
      if (list.length === 0) {
        historyBox.innerHTML = `<div class="meter-empty">${
          ru ? "Сохранённых замеров пока нет — останови первый замер, чтобы сравнить модели." : "No saved benchmarks yet — stop a session to compare models."
        }</div>`;
      } else {
        historyBox.innerHTML = `
          <div class="meter-section-head">${ru ? "История замеров моделей" : "Saved Model Benchmarks"}</div>
          <div class="meter-history-list">
            ${list
              .map((r) => {
                const mods = (r.byModel || []).map((m) => `${m.model} (${m.turns})`).join(" + ") || "—";
                const qText =
                  r.quotaDelta5h !== null
                    ? `${r.quotaDelta5h >= 0 ? "+" : ""}${r.quotaDelta5h}% 5h (${r.burnPerHour5h}%/${ru ? "ч" : "h"})`
                    : ru
                    ? "квота —"
                    : "quota —";
                const dt = (r.endedAt || r.startedAt || "").slice(5, 16).replace("T", " ");
                return `
                  <div class="meter-hist-row">
                    <div class="meter-hist-main">
                      <div class="meter-hist-title">
                        <strong>${esc(r.label)}</strong>
                        <span class="meter-hist-date">${esc(dt)} · ${fmtDur(r.elapsedSec)}</span>
                      </div>
                      <div class="meter-hist-meta">
                        <span>${esc(mods)}</span>
                      </div>
                      <div class="meter-hist-nums">
                        <span>${r.turns} ${ru ? "ходов" : "turns"} (${r.emptyPolls} ${ru ? "пуст." : "empty"})</span>
                        <span>in ${fmtTok(r.inputTokens)} · cache ${fmtTok(r.cacheReadTokens)} · out ${fmtTok(r.outputTokens)} · ${ru ? "пик" : "peak"} ${fmtTok(r.peakContextTokens)}</span>
                        <span class="meter-hist-quota">${esc(qText)}</span>
                      </div>
                    </div>
                    <button type="button" class="btn btn-ghost btn-xs meter-del-btn" data-del-id="${esc(r.id)}" title="${ru ? "Удалить запись" : "Delete run"}">✕</button>
                  </div>`;
              })
              .join("")}
          </div>
        `;
        historyBox.querySelectorAll(".meter-del-btn").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const id = btn.getAttribute("data-del-id");
            if (!id) return;
            try {
              const resp = await fetch(`/api/meter/${encodeURIComponent(id)}`, { method: "DELETE" });
              if (resp.ok) {
                state = await resp.json();
                render();
                updateHeaderButton();
              }
            } catch {
              // Ignore
            }
          });
        });
      }
    }

    updateHeaderButton();
  }

  async function refresh() {
    try {
      const resp = await fetch("/api/meter");
      if (!resp.ok) return;
      state = await resp.json();
      if (state.recording && state.live && inpLabel && !inpLabel.value) {
        inpLabel.value = state.live.label || "";
      }
      if (state.recording && state.live && inpQuotaStart && inpQuotaStart.value === "" && state.live.quotaStart5h !== null) {
        inpQuotaStart.value = String(state.live.quotaStart5h);
      }
      render();
    } catch {
      // Offline PWA mode
    }
  }

  function startTimers() {
    if (!tickTimer) {
      tickTimer = setInterval(() => {
        if (state.recording) updateHeaderButton();
      }, 1000);
    }
    if (isOpen && !pollTimer) {
      pollTimer = setInterval(() => {
        if (isOpen) refresh();
      }, 4000);
    }
  }

  function stopModalPoll() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function open() {
    if (!modal) return;
    isOpen = true;
    modal.classList.remove("hidden");
    if (inpLabel && !inpLabel.value && !state.recording) {
      const rom = (getCurrentRomName?.() || "").replace(/\s*\([^)]*\)/g, "").replace(/\.[a-z0-9]+$/i, "").trim();
      inpLabel.value = rom ? `${rom} · Helium High` : "Session · Helium High";
    }
    refresh();
    startTimers();
  }

  function close() {
    if (!modal) return;
    isOpen = false;
    modal.classList.add("hidden");
    stopModalPoll();
  }

  function bindEvents() {
    btnMeter?.addEventListener("click", open);
    btnClose?.addEventListener("click", close);
    modal?.addEventListener("click", (e) => {
      if (e.target === modal) close();
    });
    btnRefresh?.addEventListener("click", refresh);

    btnStart?.addEventListener("click", async () => {
      try {
        const body = {
          label: inpLabel?.value?.trim() || getCurrentRomName?.() || "Session",
          romName: getCurrentRomName?.() || null,
          quotaStart5h: inpQuotaStart?.value?.trim() || null,
          scope: selScope?.value || "gaming"
        };
        const resp = await fetch("/api/meter/start", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body)
        });
        if (resp.ok) {
          state = await resp.json();
          if (inpQuotaEnd) inpQuotaEnd.value = "";
          render();
          startTimers();
        }
      } catch {
        // Ignore
      }
    });

    btnStop?.addEventListener("click", async () => {
      try {
        const body = {
          quotaEnd5h: inpQuotaEnd?.value?.trim() || null
        };
        const resp = await fetch("/api/meter/stop", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body)
        });
        if (resp.ok) {
          state = await resp.json();
          if (inpQuotaEnd) inpQuotaEnd.value = "";
          render();
        }
      } catch {
        // Ignore
      }
    });

    refresh();
    startTimers();
  }

  return { bindEvents, refresh, render, open, close };
}
