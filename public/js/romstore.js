// Offline IndexedDB storage for user-provided ROMs (<= 64 MB) & Quick Save States

const DB_NAME = "retro_ai_arena_db";
const DB_VERSION = 1;
const STORE_ROMS = "roms";
const STORE_STATES = "states";
const MAX_CACHE_BYTES = 64 * 1024 * 1024; // Skip caching massive 400MB PS1 ISOs in IndexedDB

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_ROMS)) {
        db.createObjectStore(STORE_ROMS, { keyPath: "name" });
      }
      if (!db.objectStoreNames.contains(STORE_STATES)) {
        db.createObjectStore(STORE_STATES, { keyPath: "slot" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveRomToCache(name, blob, system = "md") {
  if (!blob || blob.size > MAX_CACHE_BYTES) return false;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_ROMS, "readwrite");
    tx.objectStore(STORE_ROMS).put({
      name,
      system,
      blob,
      size: blob.size,
      savedAt: Date.now()
    });
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

export async function listCachedRoms() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_ROMS, "readonly");
    const req = tx.objectStore(STORE_ROMS).getAll();
    req.onsuccess = () => {
      const items = (req.result || []).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
      resolve(items);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function getCachedRom(name) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_ROMS, "readonly");
    const req = tx.objectStore(STORE_ROMS).get(name);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

export async function saveQuickState(romName, stateBlob, thumbnailBlob) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_STATES, "readwrite");
    tx.objectStore(STORE_STATES).put({
      slot: `quick:${romName}`,
      romName,
      state: stateBlob,
      thumbnail: thumbnailBlob || null,
      savedAt: Date.now()
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadQuickState(romName) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_STATES, "readonly");
    const req = tx.objectStore(STORE_STATES).get(`quick:${romName}`);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}
