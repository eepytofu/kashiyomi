// Versioned IndexedDB store for song translations and live /models catalogs.
// Keeps localStorage clean (and sweeps any legacy kashiyomi:txcache* keys once).
// Falls back to in-memory Maps when IndexedDB is absent (tests or restricted profiles).

import type { ModelOption, TranslationProviderId } from "../engine/translationProviders.ts";

export type CachedSongRecord = {
  readonly key: string;
  readonly title: string;
  readonly artist: string;
  readonly provider: TranslationProviderId;
  readonly model: string;
  readonly targetLang: string;
  readonly lines: readonly string[];
  readonly updatedAt: number;
};

export type CachedModelCatalog = {
  readonly cacheKey: string;
  readonly provider: TranslationProviderId;
  readonly endpoint: string;
  readonly keyHash: string;
  readonly models: readonly ModelOption[];
  readonly fetchedAt: number;
};

const DB_NAME = "kashiyomi-translation";
const DB_VERSION = 1;
const SONGS_STORE = "songs";
const MODELS_STORE = "models";

export const MAX_CACHED_SONGS = 500;
export const MODEL_CATALOG_TTL_MS = 24 * 60 * 60 * 1000;

const LEGACY_CACHE_PREFIX = "kashiyomi:txcache";

let dbPromise: Promise<IDBDatabase | null> | undefined;
let legacyCleaned = false;

const memorySongs = new Map<string, CachedSongRecord>();
const memoryModels = new Map<string, CachedModelCatalog>();

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise !== undefined) return dbPromise;
  if (typeof indexedDB === "undefined") {
    dbPromise = Promise.resolve(null);
    return dbPromise;
  }
  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(SONGS_STORE)) {
          const songs = db.createObjectStore(SONGS_STORE, { keyPath: "key" });
          songs.createIndex("updatedAt", "updatedAt", { unique: false });
        }
        if (!db.objectStoreNames.contains(MODELS_STORE)) {
          db.createObjectStore(MODELS_STORE, { keyPath: "cacheKey" });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = undefined;
        };
        resolve(db);
      };
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function txRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB request failed"));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

/** One-time cleanup of old localStorage `kashiyomi:txcache*` entries. */
export function cleanupLegacyLocalStorageCache(): void {
  if (legacyCleaned || typeof localStorage === "undefined") return;
  legacyCleaned = true;
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && (key === LEGACY_CACHE_PREFIX || key.startsWith(`${LEGACY_CACHE_PREFIX}:`))) {
        toRemove.push(key);
      }
    }
    for (const key of toRemove) {
      localStorage.removeItem(key);
    }
  } catch {
    // localStorage unavailable or read-only.
  }
}

function isValidSongRecord(value: unknown, expectedLines: number): value is CachedSongRecord {
  if (!value || typeof value !== "object") return false;
  const rec = value as Partial<CachedSongRecord>;
  return (
    typeof rec.key === "string" &&
    Array.isArray(rec.lines) &&
    rec.lines.length === expectedLines &&
    rec.lines.every((line) => typeof line === "string")
  );
}

export async function getCachedSong(
  key: string,
  expectedLines: number,
  now = Date.now(),
): Promise<string[] | undefined> {
  cleanupLegacyLocalStorageCache();
  const db = await openDb();
  if (!db) {
    const rec = memorySongs.get(key);
    if (!isValidSongRecord(rec, expectedLines)) return undefined;
    memorySongs.set(key, { ...rec, updatedAt: now });
    return [...rec.lines];
  }
  try {
    const tx = db.transaction(SONGS_STORE, "readwrite");
    const store = tx.objectStore(SONGS_STORE);
    const rec = await txRequest(store.get(key));
    if (!isValidSongRecord(rec, expectedLines)) return undefined;
    // Touch recency for LRU without changing the translated payload.
    store.put({ ...rec, updatedAt: now });
    await txDone(tx).catch(() => {});
    return [...rec.lines];
  } catch {
    return undefined;
  }
}

export async function putCachedSong(record: CachedSongRecord): Promise<void> {
  cleanupLegacyLocalStorageCache();
  const db = await openDb();
  if (!db) {
    memorySongs.set(record.key, { ...record, lines: [...record.lines] });
    if (memorySongs.size > MAX_CACHED_SONGS) {
      const sorted = [...memorySongs.values()].sort((a, b) => a.updatedAt - b.updatedAt);
      const excess = sorted.length - MAX_CACHED_SONGS;
      for (let i = 0; i < excess; i++) {
        memorySongs.delete(sorted[i]!.key);
      }
    }
    return;
  }
  try {
    const tx = db.transaction(SONGS_STORE, "readwrite");
    const store = tx.objectStore(SONGS_STORE);
    store.put({ ...record, lines: [...record.lines] });
    const total = await txRequest(store.count());
    let toEvict = total - MAX_CACHED_SONGS;
    if (toEvict > 0) {
      const index = store.index("updatedAt");
      await new Promise<void>((resolve) => {
        const cursorReq = index.openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (!cursor || toEvict <= 0) {
            resolve();
            return;
          }
          cursor.delete();
          toEvict -= 1;
          cursor.continue();
        };
        cursorReq.onerror = () => resolve();
      });
    }
    await txDone(tx);
  } catch {
    // Storage quota or profile restriction; translation still succeeds in memory.
  }
}

export async function countCachedSongs(): Promise<number> {
  cleanupLegacyLocalStorageCache();
  const db = await openDb();
  if (!db) return memorySongs.size;
  try {
    const tx = db.transaction(SONGS_STORE, "readonly");
    return await txRequest(tx.objectStore(SONGS_STORE).count());
  } catch {
    return 0;
  }
}

export async function clearCachedSongs(): Promise<void> {
  cleanupLegacyLocalStorageCache();
  memorySongs.clear();
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(SONGS_STORE, "readwrite");
    tx.objectStore(SONGS_STORE).clear();
    await txDone(tx);
  } catch {
    // Ignore restricted profile errors.
  }
}

export async function getCachedModels(
  cacheKey: string,
  now = Date.now(),
): Promise<readonly ModelOption[] | undefined> {
  const db = await openDb();
  if (!db) {
    const entry = memoryModels.get(cacheKey);
    if (!entry || now - entry.fetchedAt >= MODEL_CATALOG_TTL_MS) return undefined;
    return entry.models;
  }
  try {
    const tx = db.transaction(MODELS_STORE, "readonly");
    const entry = (await txRequest(tx.objectStore(MODELS_STORE).get(cacheKey))) as
      | CachedModelCatalog
      | undefined;
    if (!entry || !Array.isArray(entry.models) || now - entry.fetchedAt >= MODEL_CATALOG_TTL_MS) {
      return undefined;
    }
    return entry.models;
  } catch {
    return undefined;
  }
}

export async function putCachedModels(entry: CachedModelCatalog): Promise<void> {
  const db = await openDb();
  if (!db) {
    memoryModels.set(entry.cacheKey, entry);
    return;
  }
  try {
    const tx = db.transaction(MODELS_STORE, "readwrite");
    tx.objectStore(MODELS_STORE).put(entry);
    await txDone(tx);
  } catch {
    // Ignore storage quota errors.
  }
}

export async function clearCachedModels(): Promise<void> {
  memoryModels.clear();
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(MODELS_STORE, "readwrite");
    tx.objectStore(MODELS_STORE).clear();
    await txDone(tx);
  } catch {
    // Ignore restricted profile errors.
  }
}

/** Reset in-memory handles (for isolated unit tests). */
export function resetTranslationDbForTests(): void {
  memorySongs.clear();
  memoryModels.clear();
  dbPromise = undefined;
  legacyCleaned = false;
}
