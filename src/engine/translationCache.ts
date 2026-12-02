// Each song is stored on its own, so replaying it never reads or rewrites other lyrics.

export type CacheStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  keys(): string[];
};

export const CACHE_KEY = "kashiyomi:txcache";
export const CACHE_CAP = 500;
const ENTRY_PREFIX = CACHE_KEY + ":";

function read(storage: CacheStorage, key: string): unknown {
  try {
    const value = storage.getItem(key);
    return value === null ? undefined : JSON.parse(value);
  } catch {
    return undefined;
  }
}

function strings(values: unknown): values is string[] {
  return Array.isArray(values) && values.every((value) => typeof value === "string");
}

function readOrder(storage: CacheStorage): string[] {
  const order = read(storage, CACHE_KEY);
  if (strings(order)) return order;
  // A failed index write must not make a song that was saved unreachable.
  return storage.keys().filter((key) => key.startsWith(ENTRY_PREFIX))
    .map((key) => key.slice(ENTRY_PREFIX.length));
}

/** Update recency without rewriting any translation body. */
export function cacheGet(storage: CacheStorage, key: string, expectedLines: number): string[] | undefined {
  const lines = read(storage, ENTRY_PREFIX + key);
  if (!strings(lines) || lines.length !== expectedLines) return undefined;
  try {
    const order = readOrder(storage);
    if (order[order.length - 1] !== key) {
      storage.setItem(CACHE_KEY, JSON.stringify([...order.filter((entry) => entry !== key), key]));
    }
  } catch {
    // A hit still works when its recency can't be saved.
  }
  return lines;
}

export function cachePut(storage: CacheStorage, key: string, lines: string[]): void {
  try {
    const body = JSON.stringify(lines);
    const path = ENTRY_PREFIX + key;
    const order = readOrder(storage).filter((entry) => entry !== key);
    const evict = (count: number): void => {
      for (const oldest of order.splice(0, count)) storage.removeItem(ENTRY_PREFIX + oldest);
    };
    const save = (): boolean => {
      try {
        storage.setItem(path, body);
        storage.setItem(CACHE_KEY, JSON.stringify([...order, key]));
        return true;
      } catch {
        storage.removeItem(path);
        return false;
      }
    };
    evict(Math.max(0, order.length - CACHE_CAP + 1));
    if (save()) return;
    // One bounded retry; a single oversized song shouldn't flush the whole cache.
    evict(Math.ceil(order.length / 2));
    if (!save()) storage.setItem(CACHE_KEY, JSON.stringify(order));
  } catch {
    // Storage can be disabled, or even the index may no longer fit.
  }
}

export function cacheCount(storage: CacheStorage): number {
  try {
    return readOrder(storage).length;
  } catch {
    return 0;
  }
}

export function cacheClear(storage: CacheStorage): void {
  try {
    for (const key of storage.keys()) {
      if (key === CACHE_KEY || key.startsWith(ENTRY_PREFIX)) storage.removeItem(key);
    }
  } catch {
    // Caching isn't available in every browser profile.
  }
}
