// Clean ROM Loader, AudioContext Teardown & Chat-Preserving Hot-Swap Manager for Retro AI Arena

import { listCachedRoms, getCachedRom } from "./romstore.js";

const HOTSWAP_KEY = "arena_hotswap_v16";
const trackedAudioContexts = [];

export function installAudioContextTracker() {
  const OrigAC = window.AudioContext || window.webkitAudioContext;
  if (!OrigAC || OrigAC.__arenaTracked) return;
  class TrackedAudioContext extends OrigAC {
    constructor(...args) {
      super(...args);
      trackedAudioContexts.push(this);
    }
  }
  TrackedAudioContext.__arenaTracked = true;
  if (window.AudioContext) window.AudioContext = TrackedAudioContext;
  if (window.webkitAudioContext) window.webkitAudioContext = TrackedAudioContext;
}

export async function closeAllTrackedAudioContexts() {
  while (trackedAudioContexts.length > 0) {
    const ctx = trackedAudioContexts.pop();
    try {
      if (ctx && ctx.state !== "closed") await ctx.close();
    } catch {
      // Ignore already-closed contexts
    }
  }
}

export async function resumeAllTrackedAudioContexts() {
  for (const ctx of trackedAudioContexts) {
    try {
      if (ctx && ctx.state === "suspended") await ctx.resume();
    } catch {
      // Ignore restricted or closed contexts
    }
  }
}

export function snapshotFeedItems(feedListEl) {
  if (!feedListEl) return [];
  return Array.from(feedListEl.querySelectorAll(".feed-item"))
    .slice(-40)
    .map((el) => ({
      fromPlayer: el.classList.contains("from-player"),
      name: el.querySelector(".feed-name")?.textContent || "",
      meta: el.querySelector(".feed-meta")?.textContent || "",
      text: el.querySelector(".feed-msg")?.textContent || ""
    }))
    .filter((x) => x.text);
}

export function restoreFeedItems(feedListEl, items) {
  if (!Array.isArray(items) || !items.length || !feedListEl) return;
  const empty = feedListEl.querySelector(".feed-empty");
  if (empty) empty.remove();
  for (const item of items) {
    const card = document.createElement("div");
    card.className = item.fromPlayer ? "feed-item from-player" : "feed-item";
    const head = document.createElement("div");
    head.className = "feed-item-head";
    const nameEl = document.createElement("span");
    nameEl.className = "feed-name";
    nameEl.textContent = item.name;
    const metaEl = document.createElement("span");
    metaEl.className = "feed-meta";
    metaEl.textContent = item.meta;
    head.append(nameEl, metaEl);
    const msgEl = document.createElement("p");
    msgEl.className = "feed-msg";
    msgEl.textContent = item.text;
    card.append(head, msgEl);
    feedListEl.appendChild(card);
  }
  feedListEl.scrollTop = feedListEl.scrollHeight;
}

export function createRomLoader(ctx) {
  let cachedServerRoms = [];
  let serverBiosFiles = [];
  let romLoadingBusy = false;

  const setRomLoadingProgress = (visible, label = "", pct = 0) => {
    const panel = ctx.romLoadingPanel;
    if (!panel) return;
    panel.classList.toggle("hidden", !visible);
    if (visible) {
      const clamped = Math.max(0, Math.min(100, Math.round(pct)));
      if (ctx.romLoadingLabel) ctx.romLoadingLabel.textContent = label;
      if (ctx.romLoadingPct) ctx.romLoadingPct.textContent = `${clamped}%`;
      if (ctx.romLoadingFill) ctx.romLoadingFill.style.width = `${clamped}%`;
    }
    document.querySelectorAll(".rom-chip").forEach((b) => {
      b.disabled = visible;
    });
  };

  // Cleanly tear down the running Emscripten WASM + AudioContext + 700MB MEMFS by reloading the tab
  // while preserving chat history, fighters & server-side live agent session seamlessly!
  const triggerCleanRomReload = ({ romName, source, system }) => {
    try {
      sessionStorage.setItem(
        HOTSWAP_KEY,
        JSON.stringify({
          romName,
          source,
          system,
          feed: snapshotFeedItems(ctx.feedListEl),
          ...ctx.getSessionSnapshot(),
          savedAt: Date.now()
        })
      );
    } catch {
      // Ignore storage quota errors
    }
    ctx.beforeReload?.();
    closeAllTrackedAudioContexts().finally(() => {
      window.location.reload();
    });
  };

  const loadServerRom = async (rom, { allowCleanReload = true } = {}) => {
    if (!rom || romLoadingBusy) return;
    if (ctx.isRomRunning() && allowCleanReload) {
      triggerCleanRomReload({ romName: rom.name, source: "server", system: rom.system });
      return;
    }
    romLoadingBusy = true;
    ctx.launcherOverlay.classList.remove("hidden");
    const totalMb = (rom.size || 0) / 1048576;
    const list = rom.files || [{ name: rom.name, url: rom.url }];
    const loadingWord = ctx.getLang() === "ru" ? "Загружаю" : "Loading";
    ctx.statusPill.textContent = `${loadingWord} ${rom.name}...`;
    setRomLoadingProgress(
      true,
      list.length > 1
        ? `${loadingWord} ${rom.name} (0/${list.length} • ${totalMb.toFixed(0)} MB)...`
        : `${loadingWord} ${rom.name} (${totalMb.toFixed(1)} MB)...`,
      4
    );

    try {
      const fetchedFiles = new Array(list.length);
      let doneCount = 0;
      let loadedBytes = 0;
      const concurrency = Math.min(4, list.length);
      let cursor = 0;
      const worker = async () => {
        while (cursor < list.length) {
          const i = cursor++;
          const f = list[i];
          const res = await fetch(f.url);
          if (!res.ok) throw new Error(`HTTP ${res.status} loading ${f.name}`);
          const blob = await res.blob();
          fetchedFiles[i] = new File([blob], f.name, { type: "application/octet-stream" });
          doneCount++;
          loadedBytes += blob.size || 0;
          const pct = rom.size > 0 ? Math.min(94, (loadedBytes / rom.size) * 94) : (doneCount / list.length) * 94;
          const loadedMb = (loadedBytes / 1048576).toFixed(0);
          const label =
            list.length > 1
              ? `${loadingWord} ${rom.name} (${doneCount}/${list.length} • ${loadedMb}/${totalMb.toFixed(0)} MB)`
              : `${loadingWord} ${rom.name} (${loadedMb} MB)`;
          ctx.statusPill.textContent = label;
          setRomLoadingProgress(true, label, pct);
        }
      };
      await Promise.all(Array.from({ length: concurrency }, worker));
      const forcedConsole = ctx.getForcedConsole();
      const forced = forcedConsole === "auto" ? rom.system : forcedConsole;
      await ctx.launchRom(rom.name, fetchedFiles, forced);
    } catch (err) {
      console.error("Failed to fetch server ROM:", err);
      setRomLoadingProgress(false);
      ctx.statusPill.textContent = `Error: ${err.message}`;
    } finally {
      romLoadingBusy = false;
    }
  };

  const loadCachedRomByName = async (name, { allowCleanReload = true } = {}) => {
    if (!name || romLoadingBusy) return;
    const item = await getCachedRom(name);
    if (!item?.blob) return;
    if (ctx.isRomRunning() && allowCleanReload) {
      triggerCleanRomReload({ romName: item.name, source: "cache", system: item.system || "md" });
      return;
    }
    romLoadingBusy = true;
    try {
      const f = new File([item.blob], item.name, { type: "application/octet-stream" });
      const forcedConsole = ctx.getForcedConsole();
      const forced = forcedConsole === "auto" ? item.system || "md" : forcedConsole;
      await ctx.launchRom(item.name, [f], forced);
    } finally {
      romLoadingBusy = false;
    }
  };

  const handleRemoteLoadRom = async (query) => {
    const q = String(query || "").trim().toLowerCase();
    if (!q) return;
    if (!cachedServerRoms.length) await refreshRomLists();
    const found =
      cachedServerRoms.find((r) => r.name.toLowerCase() === q) ||
      cachedServerRoms.find((r) => r.name.toLowerCase().includes(q));
    if (found) await loadServerRom(found);
  };

  const refreshRomLists = async () => {
    const serverBlock = ctx.serverRomsBlock;
    const serverList = ctx.serverRomsList;
    const cachedBlock = ctx.cachedRomsBlock;
    const cachedList = ctx.cachedRomsList;

    try {
      const resp = await fetch("/api/roms");
      if (resp.ok) {
        const { roms, bios } = await resp.json();
        cachedServerRoms = roms || [];
        serverBiosFiles = bios || [];
        ctx.onBiosUpdated?.(serverBiosFiles);
        if (roms && roms.length > 0) {
          serverBlock.classList.remove("hidden");
          serverList.innerHTML = roms
            .map((r, idx) => {
              const icon = r.system === "psx" ? "💿" : "📀";
              const cls = r.system === "psx" ? "rom-chip psx" : "rom-chip";
              const tag = r.system === "psx" ? "PS1" : "MD";
              return `<button class="${cls}" data-idx="${idx}">${icon} [${tag}] ${r.name} (${(r.size / 1048576).toFixed(1)} MB)</button>`;
            })
            .join("");
          serverList.querySelectorAll(".rom-chip").forEach((btn) => {
            btn.addEventListener("click", () => {
              const rom = roms[Number(btn.dataset.idx)];
              if (rom) loadServerRom(rom);
            });
          });
        } else {
          serverBlock.classList.add("hidden");
        }
      }
    } catch {
      serverBlock.classList.add("hidden");
    }

    try {
      const cached = await listCachedRoms();
      if (cached.length > 0) {
        cachedBlock.classList.remove("hidden");
        cachedList.innerHTML = cached
          .map((r) => {
            const tag = r.system === "psx" ? "PS1" : "MD";
            const cls = r.system === "psx" ? "rom-chip psx" : "rom-chip";
            return `<button class="${cls}" data-cache-name="${r.name}">⚡ [${tag}] ${r.name} (${(r.size / 1048576).toFixed(1)} MB)</button>`;
          })
          .join("");
        cachedList.querySelectorAll(".rom-chip").forEach((btn) => {
          btn.addEventListener("click", () => loadCachedRomByName(btn.dataset.cacheName));
        });
      } else {
        cachedBlock.classList.add("hidden");
      }
    } catch {
      cachedBlock.classList.add("hidden");
    }
  };

  const maybeResumeCleanRomSwap = async () => {
    const raw = sessionStorage.getItem(HOTSWAP_KEY);
    if (!raw) return;
    sessionStorage.removeItem(HOTSWAP_KEY);
    try {
      const pending = JSON.parse(raw);
      if (!pending || Date.now() - (pending.savedAt || 0) > 30000) return;
      if (Array.isArray(pending.feed)) restoreFeedItems(ctx.feedListEl, pending.feed);
      ctx.restoreSessionSnapshot?.(pending);
      if (pending.source === "server") {
        const found = cachedServerRoms.find((r) => r.name === pending.romName);
        if (found) await loadServerRom(found, { allowCleanReload: false });
      } else if (pending.source === "cache") {
        await loadCachedRomByName(pending.romName, { allowCleanReload: false });
      }
    } catch {
      // Non-fatal
    }
  };

  return {
    isBusy: () => romLoadingBusy,
    getServerBiosFiles: () => serverBiosFiles,
    setServerBiosFiles: (list) => {
      serverBiosFiles = Array.isArray(list) ? list : [];
    },
    setRomLoadingProgress,
    loadServerRom,
    loadCachedRomByName,
    handleRemoteLoadRom,
    refreshRomLists,
    maybeResumeCleanRomSwap
  };
}
