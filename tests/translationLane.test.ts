import { strict as assert } from "node:assert";
import { test } from "node:test";
import { Window } from "happy-dom";
import { updateSettings } from "../src/host/settings.ts";
import { maybeTranslate, resetTranslation, stopPendingTranslation } from "../src/host/translationLane.ts";

test("translation rows belong to song and line occurrence, not lyric text", { timeout: 3000 }, async (t) => {
  const window = new Window({ url: "https://example.invalid/" });
  const { document, localStorage } = window;
  Object.assign(globalThis, { window, document, localStorage });
  t.after(() => {
    resetTranslation();
    return window.happyDOM.close();
  });
  updateSettings({ aiAutoTranslate: true, aiApiKey: "mock", aiModel: "mock" });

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
  assert.equal(waiting?.aborted, false);
  stopPendingTranslation();
  assert.equal(waiting?.aborted, true);
  display(pending);
  assert.equal(calls, 3);
});
