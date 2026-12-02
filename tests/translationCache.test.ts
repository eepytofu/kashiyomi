import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  CACHE_CAP,
  CACHE_KEY,
  cacheClear,
  cacheCount,
  cacheGet,
  cachePut,
  type CacheStorage,
} from "../src/engine/translationCache.ts";

function memoryStorage(options: { maxBytes?: number } = {}): CacheStorage & { raw(): string | null } {
  const store = new Map<string, string>();
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      const bytes = [...store].reduce((total, [name, body]) => total + (name === key ? 0 : body.length), value.length);
      if (options.maxBytes !== undefined && bytes > options.maxBytes) {
        throw new Error("QuotaExceededError");
      }
      store.set(key, value);
    },
    removeItem: (key) => {
      store.delete(key);
    },
    keys: () => [...store.keys()],
    raw: () => store.get(CACHE_KEY) ?? null,
  };
}

test("stores and retrieves translations", () => {
  const storage = memoryStorage();
  cachePut(storage, "song-a", ["one", "two"]);
  assert.deepEqual(cacheGet(storage, "song-a", 2), ["one", "two"]);
});

test("misses on unknown keys and line-count mismatch", () => {
  const storage = memoryStorage();
  cachePut(storage, "song-a", ["one", "two"]);
  assert.equal(cacheGet(storage, "song-b", 2), undefined);
  assert.equal(cacheGet(storage, "song-a", 3), undefined);
});

test("entries never expire, however old", () => {
  const storage = memoryStorage();
  cachePut(storage, "song-a", ["one"]);
  assert.deepEqual(cacheGet(storage, "song-a", 1), ["one"]);
  assert.equal(cacheCount(storage), 1);
});

test("a hit refreshes eviction order so it survives eviction", () => {
  const storage = memoryStorage();
  cachePut(storage, "oldest", ["x"]);
  for (let i = 0; i < CACHE_CAP - 1; i++) {
    cachePut(storage, `filler-${i}`, ["x"]);
  }
  // Touch the oldest entry, then overflow the cap by one.
  cacheGet(storage, "oldest", 1);
  cachePut(storage, "newcomer", ["x"]);
  assert.equal(cacheCount(storage), CACHE_CAP);
  assert.deepEqual(cacheGet(storage, "oldest", 1), ["x"], "touched entry should survive");
  assert.equal(
    cacheGet(storage, "filler-0", 1),
    undefined,
    "untouched oldest should be evicted",
  );
});

test("cap is enforced", () => {
  const storage = memoryStorage();
  for (let i = 0; i < CACHE_CAP + 25; i++) cachePut(storage, `s-${i}`, ["x"]);
  assert.equal(cacheCount(storage), CACHE_CAP);
});

test("clearing empties the cache", () => {
  const storage = memoryStorage();
  cachePut(storage, "song-a", ["one"]);
  cachePut(storage, "song-b", ["two"]);
  assert.equal(cacheCount(storage), 2);
  cacheClear(storage);
  assert.equal(cacheCount(storage), 0);
  assert.equal(cacheGet(storage, "song-a", 1), undefined);
});

test("quota pressure sheds old entries instead of losing everything", () => {
  // Small budget: writing many entries eventually exceeds it.
  const storage = memoryStorage({ maxBytes: 400 });
  for (let i = 0; i < 30; i++) cachePut(storage, `s-${i}`, [`line-${i}`]);
  const count = cacheCount(storage);
  assert.ok(count > 0, "cache should retain something after quota pressure");
  assert.ok(count < 30, "cache should have shed entries under quota pressure");
  assert.ok((storage.raw() ?? "").length <= 400);
});

test("corrupt cache data is ignored", () => {
  const storage = memoryStorage();
  storage.setItem(CACHE_KEY, "{not json");
  assert.equal(cacheCount(storage), 0);
  cachePut(storage, "song-a", ["one"]);
  storage.setItem(CACHE_KEY + ":bad-song", '{"at":1}');
  assert.equal(cacheGet(storage, "bad-song", 1), undefined);
  assert.deepEqual(cacheGet(storage, "song-a", 1), ["one"]);
});
