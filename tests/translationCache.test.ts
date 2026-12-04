import { strict as assert } from "node:assert";
import { test } from "node:test";
import { Window } from "happy-dom";
import {
  clearCachedModels,
  clearCachedSongs,
  cleanupLegacyLocalStorageCache,
  countCachedSongs,
  getCachedModels,
  getCachedSong,
  MAX_CACHED_SONGS,
  MODEL_CATALOG_TTL_MS,
  putCachedModels,
  putCachedSong,
  resetTranslationDbForTests,
} from "../src/host/translationDb.ts";
import {
  getProviderCredentials,
  getSettings,
  resetSettingsCacheForTests,
} from "../src/host/settings.ts";

test("song cache stores, retrieves, caps LRU, and clears cleanly", async () => {
  resetTranslationDbForTests();
  await putCachedSong({
    key: "song-a",
    title: "Title",
    artist: "Artist",
    provider: "openai",
    model: "test-model",
    targetLang: "English",
    lines: ["one", "two"],
    updatedAt: 100,
  });

  assert.deepEqual(await getCachedSong("song-a", 2, 200), ["one", "two"]);
  assert.equal(await getCachedSong("song-a", 3, 200), undefined);
  assert.equal(await getCachedSong("missing", 2, 200), undefined);
  assert.equal(await countCachedSongs(), 1);

  for (let i = 0; i < MAX_CACHED_SONGS + 10; i++) {
    await putCachedSong({
      key: `filler-${i}`,
      title: "",
      artist: "",
      provider: "openai",
      model: "m",
      targetLang: "English",
      lines: ["x"],
      updatedAt: 300 + i,
    });
  }
  assert.equal(await countCachedSongs(), MAX_CACHED_SONGS);
  assert.equal(await getCachedSong("song-a", 2, 9999), undefined);

  await clearCachedSongs();
  assert.equal(await countCachedSongs(), 0);
});

test("model catalog cache honors 24h TTL", async () => {
  resetTranslationDbForTests();
  await putCachedModels({
    cacheKey: "openai|https://api.openai.com/v1|abc",
    provider: "openai",
    endpoint: "https://api.openai.com/v1",
    keyHash: "abc",
    models: [{ id: "m1", label: "M1" }],
    fetchedAt: 1_000,
  });

  assert.deepEqual(
    await getCachedModels("openai|https://api.openai.com/v1|abc", 1_000 + MODEL_CATALOG_TTL_MS - 1),
    [{ id: "m1", label: "M1" }],
  );
  assert.equal(
    await getCachedModels("openai|https://api.openai.com/v1|abc", 1_000 + MODEL_CATALOG_TTL_MS),
    undefined,
  );
  await clearCachedModels();
});

test("cleanupLegacyLocalStorageCache removes old kashiyomi:txcache* keys only", async (t) => {
  const window = new Window({ url: "https://example.invalid/" });
  Object.assign(globalThis, { window, localStorage: window.localStorage });
  t.after(() => window.happyDOM.close());

  resetTranslationDbForTests();
  window.localStorage.setItem("kashiyomi:settings", '{"debug":true}');
  window.localStorage.setItem("kashiyomi:txcache", '["abc"]');
  window.localStorage.setItem("kashiyomi:txcache:abc", '["hi"]');
  window.localStorage.setItem("other-plugin", "keep");

  cleanupLegacyLocalStorageCache();
  assert.equal(window.localStorage.getItem("kashiyomi:txcache"), null);
  assert.equal(window.localStorage.getItem("kashiyomi:txcache:abc"), null);
  assert.equal(window.localStorage.getItem("kashiyomi:settings"), '{"debug":true}');
  assert.equal(window.localStorage.getItem("other-plugin"), "keep");
});

test("migrates legacy flat ai* settings into grouped settings.translation", async (t) => {
  const window = new Window({ url: "https://example.invalid/" });
  Object.assign(globalThis, { window, localStorage: window.localStorage });
  t.after(() => {
    resetSettingsCacheForTests();
    return window.happyDOM.close();
  });

  resetSettingsCacheForTests();
  window.localStorage.setItem(
    "kashiyomi:settings",
    JSON.stringify({
      aiAutoTranslate: true,
      aiProvider: "openai",
      aiBaseUrl: "https://proxy.example/v1",
      aiApiKey: "sk-legacy-key",
      aiModel: "custom-model",
      aiTargetLang: "Bahasa Indonesia",
      aiCustomPrompt: "Natural tone",
      aiSongContext: false,
    }),
  );

  const settings = getSettings();
  assert.equal(settings.translation.enabled, true);
  assert.equal(settings.translation.provider, "custom");
  assert.equal(settings.translation.targetLang, "Bahasa Indonesia");
  assert.equal(settings.translation.customPrompt, "Natural tone");
  assert.equal(settings.translation.songContext, false);
  const creds = getProviderCredentials("custom", settings.translation);
  assert.equal(creds.baseUrl, "https://proxy.example/v1");
  assert.equal(creds.apiKey, "sk-legacy-key");
  assert.equal(creds.model, "custom-model");

  const savedRaw = JSON.parse(window.localStorage.getItem("kashiyomi:settings")!);
  assert.equal(savedRaw.aiApiKey, undefined);
  assert.equal(savedRaw.translation.provider, "custom");
});
