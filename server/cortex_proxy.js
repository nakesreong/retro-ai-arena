// Optional ToS-clean Cortex Query Proxy:
// 1. Ring 1 Gemini Decisions API (models/gemini-decision-2, 0 output tokens, ~170ms on free key)
// 2. OpenAI-compatible / Local Ollama / LM Studio endpoint
// 3. Official Google Gemini API (gemini-3.8-flash with systemInstruction + Local Persona Pack + session dossier)
// 4. Falls back cleanly to built-in 100% offline Local Cortex

async function queryCortex(body, { dossierStore, decisionThalamus } = {}) {
  const provider = (body.provider || "auto").toLowerCase();
  const lang = body.lang === "ru" ? "ru" : "en";
  const partnerName = (body.partnerName || "Partner AI").slice(0, 32);
  const playerName = (body.playerName || "Player 1").slice(0, 32);
  const persona = (body.persona || "warm, witty, supportive rival").slice(0, 180);
  const localPersona = dossierStore.loadLocalPersona();
  const seriesScore = dossierStore.dossier.seriesScore;

  const recentLog = dossierStore
    .readRecentMatchLog(10)
    .map((e) => `${e.event}${e.special?.name ? `(${e.special.name})` : ""}[${e.p1Hp ?? "?"}/${e.p2Hp ?? "?"}]`)
    .join(", ");

  if ((provider === "gemini_decision" || provider === "ring1") && decisionThalamus) {
    return decisionThalamus.evaluateTactics(body, {
      recentLog,
      seriesScore,
      auto: body.auto !== false
    });
  }

  const baseSystemPrompt =
    lang === "ru"
      ? `Ты — ${partnerName}, живой ИИ-партнёр (${persona}), играющий на 2-м геймпаде против ${playerName} в ретро-файтинг. Ответь СТРОГО одним JSON без markdown: {"tactic":"aggro|zoner|anti_air|defensive|playful","gambit":"anti_sweep_punish|anti_sweep_jumpkick|punish_no_block|bait_uppercut|fake_fireball_punish|corner_escape_mix|null","taunt":"живая реплика на русском до 110 символов"}`
      : `You are ${partnerName}, an AI partner with a distinct personality (${persona}), playing Player 2 in a classic retro fighting game against ${playerName}. Reply STRICTLY with one JSON object (no markdown): {"tactic":"aggro|zoner|anti_air|defensive|playful","gambit":"anti_sweep_punish|anti_sweep_jumpkick|punish_no_block|bait_uppercut|fake_fireball_punish|corner_escape_mix|null","taunt":"short lively in-character banter under 110 chars"}`;

  const systemPrompt = localPersona?.systemInstruction
    ? `${localPersona.systemInstruction}\n\n${localPersona.dynamicBrief || ""}\n\n${baseSystemPrompt}`.trim()
    : baseSystemPrompt;

  const userPrompt = [
    `Console=${body.system || "md"}, P1Fighter=${body.fighter || "Fighter"}, P1_HP=${body.p1Hp}%, P2_HP=${body.p2Hp}%, Distance=${body.distance}, Jumps=${body.jumpRate}, Difficulty=${body.difficulty}, Mood=${body.mood || "playful"}`,
    `SeriesScore=${playerName}:${seriesScore.p1} vs ${partnerName}:${seriesScore.p2}`,
    body.p1Stats
      ? `P1Stats: blockRatio=${body.p1Stats.blockRatio}, punches=${body.p1Stats.punches}, kicks=${body.p1Stats.kicks}, specials=${body.p1Stats.specialAttempts}`
      : "",
    body.p1Habits10s
      ? `Last10s: sweeps=${body.p1Habits10s.sweeps}, uppercuts=${body.p1Habits10s.uppercuts}, jumps=${body.p1Habits10s.jumps}`
      : "",
    recentLog ? `RecentLog: ${recentLog}` : "",
    `Event=${body.event || "tick"}`
  ]
    .filter(Boolean)
    .join("\n");

  const customEndpoint = (body.customEndpoint || process.env.CORTEX_OPENAI_URL || "").trim();
  if ((provider === "openai_compat" || (provider === "auto" && customEndpoint)) && customEndpoint) {
    const model = (body.customModel || process.env.CORTEX_OPENAI_MODEL || "llama3.2").trim();
    const key = (body.apiKey || process.env.CORTEX_OPENAI_KEY || "").trim();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    try {
      const headers = { "Content-Type": "application/json" };
      if (key) headers["Authorization"] = `Bearer ${key}`;
      const resp = await fetch(customEndpoint, {
        method: "POST",
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          model,
          temperature: 0.85,
          max_tokens: 180,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt }
          ]
        })
      });
      if (!resp.ok) return { mode: "local", reason: `compat_http_${resp.status}` };
      const data = await resp.json();
      const rawText = (data?.choices?.[0]?.message?.content || "").trim();
      const jsonMatch = rawText.match(/\{[\s\S]*\}/);
      const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : rawText);
      return {
        mode: "cloud",
        label: `LLM ${model}`,
        tactic: parsed.tactic || "adaptive",
        gambit: parsed.gambit && parsed.gambit !== "null" ? parsed.gambit : null,
        taunt: typeof parsed.taunt === "string" ? parsed.taunt.slice(0, 130) : null
      };
    } catch (err) {
      return { mode: "local", reason: err.name === "AbortError" ? "timeout" : "compat_error" };
    } finally {
      clearTimeout(timer);
    }
  }

  const geminiKey = (body.apiKey || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
  if ((provider === "gemini" || provider === "auto") && geminiKey) {
    const model = (body.model || process.env.GEMINI_CORTEX_MODEL || "gemini-3.8-flash").trim();
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: "user", parts: [{ text: userPrompt }] }],
          generationConfig: {
            temperature: 0.85,
            maxOutputTokens: 220,
            responseMimeType: "application/json"
          }
        })
      });
      if (!resp.ok) return { mode: "local", reason: `gemini_http_${resp.status}` };
      const data = await resp.json();
      const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
      const parsed = JSON.parse(rawText);
      return {
        mode: "cloud",
        label: `GEMINI ${model}`,
        tactic: parsed.tactic || "adaptive",
        gambit: parsed.gambit && parsed.gambit !== "null" ? parsed.gambit : null,
        taunt: typeof parsed.taunt === "string" ? parsed.taunt.slice(0, 130) : null
      };
    } catch (err) {
      return { mode: "local", reason: err.name === "AbortError" ? "timeout" : "gemini_error" };
    } finally {
      clearTimeout(timer);
    }
  }

  return { mode: "local", reason: "offline_local_cortex" };
}

module.exports = { queryCortex };
