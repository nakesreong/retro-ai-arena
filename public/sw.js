const CACHE_NAME = "retro-ai-console-v38-10-audio-combos-antiecho";
const STATIC_ASSETS = [
  "/",
  "/index.html",
  "/styles.css",
  "/manifest.json",
  "/icon.svg",
  "/vendor/nostalgist.js",
  "/js/audio_tap.js",
  "/js/i18n.js",
  "/js/consoles.js",
  "/js/movelists.js",
  "/js/game_guides.js",
  "/js/romstore.js",
  "/js/vision.js",
  "/js/ram_profiles.js",
  "/js/ram_reader.js",
  "/js/telemetry.js",
  "/js/menu_copilot.js",
  "/js/rom_loader.js",
  "/js/bridge_client.js",
  "/js/voice.js",
  "/js/brain/partner_data.js",
  "/js/brain/gambit_engine.js",
  "/js/brain/combat_macros.js",
  "/js/brain/finisher_engine.js",
  "/js/brain/policy_runtime.js",
  "/js/partner_brain.js",
  "/js/touchpad.js",
  "/js/ui/chat_panel.js",
  "/js/ui/move_rail.js",
  "/js/ui/settings_ui.js",
  "/js/ui/voice_input.js",
  "/js/ui/meter_ui.js",
  "/js/app.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (
    event.request.method !== "GET" ||
    url.origin !== self.location.origin ||
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/ws") ||
    url.pathname.startsWith("/roms/") ||
    url.pathname.startsWith("/bios/")
  ) {
    return;
  }

  // Cache-first for heavy immutable .wasm cores; network-first with offline fallback for app shell
  if (url.pathname.endsWith(".wasm")) {
    event.respondWith(
      caches.match(event.request).then(
        (cached) =>
          cached ||
          fetch(event.request).then((resp) => {
            if (resp.ok) {
              const clone = resp.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
            }
            return resp;
          })
      )
    );
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then((resp) => {
        if (resp.ok) {
          const clone = resp.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return resp;
      })
      .catch(() => caches.match(event.request))
  );
});
