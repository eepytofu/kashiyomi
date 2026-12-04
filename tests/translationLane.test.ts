import { strict as assert } from "node:assert";
import { test } from "node:test";
import { Window } from "happy-dom";
import {
  resetSettingsCacheForTests,
  updateProviderCredentials,
  updateTranslationSettings,
} from "../src/host/settings.ts";
import { resetTranslationDbForTests } from "../src/host/translationDb.ts";
import {
  maybeTranslate,
  resetTranslation,
  setTranslationSettleMsForTests,
  stopPendingTranslation,
  translationLaneStatus,
} from "../src/host/translationLane.ts";
import { resetTranslatorStateForTests } from "../src/host/translator.ts";

function setupDom(t: test.TestContext): Window {
  const window = new Window({ url: "https://example.invalid/" });
  const { document, localStorage } = window;
  Object.assign(globalThis, { window, document, localStorage });
  resetSettingsCacheForTests();
  resetTranslationDbForTests();
  resetTranslatorStateForTests();
  setTranslationSettleMsForTests(0);
  t.after(() => {
    resetTranslation();
    resetSettingsCacheForTests();
    resetTranslationDbForTests();
    resetTranslatorStateForTests();
    return window.happyDOM.close();
  });
  return window;
}

test("translation rows belong to song and line occurrence, use standalone .kashiyomi-tx, and ignore late metadata", { timeout: 3000 }, async (t) => {
  const window = setupDom(t);
  const { document } = window;
  updateTranslationSettings({ enabled: true, provider: "openai", targetLang: "English" });
  updateProviderCredentials("openai", { apiKey: "mock", model: "mock-model" });

  const header = document.createElement("div");
  header.setAttribute("data-testid", "tid_tracktitle_container");
  const titleEl = document.createElement("span");
  titleEl.className = "title";
  titleEl.title = "Old Title";
  header.appendChild(titleEl);
  document.body.appendChild(header);

  const first = document.createElement("p") as unknown as HTMLElement;
  const second = document.createElement("p") as unknown as HTMLElement;
  const group = (a: string, b: string) => [{ el: first, text: a }, { el: second, text: b }];
  const rows = () => [first, second].map((el) => el.querySelector(".kashiyomi-tx")?.textContent);
  const display = (lines: ReturnType<typeof group>) => maybeTranslate(lines, () => {})?.();
  const completion = (lines: ReturnType<typeof group>) =>
    new Promise<void>((resolve) => maybeTranslate(lines, resolve)?.());

  let calls = 0;
  let reply = ["First meaning", "Second meaning"];
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return Response.json({ choices: [{ message: { content: JSON.stringify(reply) } }] });
  });

  const repeated = group("雨", "雨");
  await completion(repeated);
  display(repeated);
  assert.deepEqual(rows(), reply);
  assert.equal(first.querySelector(".kashiyomi-tx")?.className, "kashiyomi-tx");

  // Late track title mutation on the same lyric lines must NOT trigger another API call.
  titleEl.title = "Settled Title";
  display(repeated);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(calls, 1);

  reply = ["New meaning", "New line"];
  const next = group("雨", "風");
  const finished = completion(next);
  assert.deepEqual(rows(), [undefined, undefined]);
  await finished;
  display(next);
  assert.deepEqual(rows(), reply);

  let waiting: AbortSignal | undefined;
  t.mock.method(globalThis, "fetch", (_url: string, options: RequestInit) => {
    calls++;
    const signal = options.signal!;
    waiting = signal;
    return new Promise<Response>((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
  });
  const pending = group("雪", "月");
  display(pending);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(waiting?.aborted, false);
  stopPendingTranslation();
  assert.equal(waiting?.aborted, true);
  display(pending);
  assert.equal(calls, 3);
});

test("does not call API when NCM lyrics page is closed, translates when opened", { timeout: 3000 }, async (t) => {
  const window = setupDom(t);
  const { document } = window;
  updateTranslationSettings({ enabled: true, provider: "openai", targetLang: "English" });
  updateProviderCredentials("openai", { apiKey: "mock", model: "mock-model" });

  // Mount NCM's vinyl container WITHOUT body.vinyl-mode (lyrics page closed offscreen).
  const vinyl = document.createElement("div");
  vinyl.id = "vinyl-page-container";
  document.body.appendChild(vinyl);

  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return Response.json({ choices: [{ message: { content: JSON.stringify(["Rain", "Wind"]) } }] });
  });

  const first = document.createElement("p") as unknown as HTMLElement;
  const second = document.createElement("p") as unknown as HTMLElement;
  const lines = [{ el: first, text: "雨" }, { el: second, text: "風" }];

  maybeTranslate(lines, () => {});
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(calls, 0);

  // Now open the lyrics page (`body.vinyl-mode` added).
  document.body.classList.add("vinyl-mode");
  await new Promise<void>((resolve) => maybeTranslate(lines, resolve)?.());
  assert.equal(calls, 1);
});

test("skips same-language songs without hitting the API", { timeout: 3000 }, async (t) => {
  const window = setupDom(t);
  const { document } = window;
  updateTranslationSettings({ enabled: true, provider: "openai", targetLang: "English" });
  updateProviderCredentials("openai", { apiKey: "mock", model: "mock-model" });

  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return Response.json({ choices: [{ message: { content: '["a","b"]' } }] });
  });

  const first = document.createElement("p") as unknown as HTMLElement;
  const second = document.createElement("p") as unknown as HTMLElement;
  maybeTranslate(
    [
      { el: first, text: "I can feel the light in your heart" },
      { el: second, text: "When the night is all we know" },
    ],
    () => {},
  );
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(calls, 0);
  assert.equal(translationLaneStatus().status, "skipped");
});

test("retries once on line-count mismatch and succeeds with corrected reply", { timeout: 3000 }, async (t) => {
  const window = setupDom(t);
  const { document } = window;
  updateTranslationSettings({ enabled: true, provider: "openai", targetLang: "English" });
  updateProviderCredentials("openai", { apiKey: "mock", model: "mock-model" });

  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    const content = calls === 1 ? '["Only one line"]' : '["Rain", "Wind"]';
    return Response.json({ choices: [{ message: { content } }] });
  });

  const first = document.createElement("p") as unknown as HTMLElement;
  const second = document.createElement("p") as unknown as HTMLElement;
  const lines = [{ el: first, text: "雨" }, { el: second, text: "風" }];
  await new Promise<void>((resolve) => maybeTranslate(lines, resolve)?.());
  maybeTranslate(lines, () => {})?.();
  assert.equal(calls, 2);
  assert.equal(first.querySelector(".kashiyomi-tx")?.textContent, "Rain");
  assert.equal(second.querySelector(".kashiyomi-tx")?.textContent, "Wind");
});

test("Google Translate provider runs without any API key", { timeout: 3000 }, async (t) => {
  const window = setupDom(t);
  const { document } = window;
  updateTranslationSettings({ enabled: true, provider: "google", targetLang: "English" });

  t.mock.method(globalThis, "fetch", async () => {
    return Response.json([[["Rain\n", "雨\n"], ["Wind", "風"]]]);
  });

  const first = document.createElement("p") as unknown as HTMLElement;
  const second = document.createElement("p") as unknown as HTMLElement;
  const lines = [{ el: first, text: "雨" }, { el: second, text: "風" }];
  await new Promise<void>((resolve) => maybeTranslate(lines, resolve)?.());
  maybeTranslate(lines, () => {})?.();
  assert.equal(first.querySelector(".kashiyomi-tx")?.textContent, "Rain");
  assert.equal(second.querySelector(".kashiyomi-tx")?.textContent, "Wind");
});
