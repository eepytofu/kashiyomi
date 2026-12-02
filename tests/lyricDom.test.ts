import { strict as assert } from "node:assert";
import { test } from "node:test";
import { Window } from "happy-dom";
import { isAnnotatedFrom, lyricsChanged, markAnnotated, sourceText } from "../src/host/lyricDom.ts";

test("track changes and lyric edits matter, ordinary player changes do not", () => {
  const window = new Window();
  const { document } = window;
  document.body.innerHTML = "<footer><span>0:00</span></footer><main></main>";
  const observer = new window.MutationObserver(() => {});
  observer.observe(document.body, { childList: true, characterData: true, subtree: true });
  const changed = () => lyricsChanged(observer.takeRecords() as unknown as MutationRecord[]);

  document.querySelector("footer span")!.textContent = "0:01";
  assert.equal(changed(), false);

  const main = document.querySelector("main")!;
  main.innerHTML = '<section><ul class="lyric"><li><p>original</p></li></ul></section>';
  assert.equal(changed(), true);

  const line = main.querySelector("p")!;
  line.className = "active";
  assert.equal(changed(), false);
  line.firstChild!.nodeValue = "updated";
  assert.equal(changed(), true);

  line.parentElement!.insertAdjacentHTML("beforeend", "<p>provider translation</p>");
  assert.equal(changed(), true);
  main.firstElementChild!.remove();
  assert.equal(changed(), true);
  observer.disconnect();
});

test("an identical host line replacing ruby still needs annotation", () => {
  const { document } = new Window();
  const line = document.createElement("p") as unknown as HTMLElement;
  line.innerHTML = '<ruby class="kashiyomi-ruby">空<rt>そら</rt></ruby>';
  markAnnotated(line, "空");
  assert.equal(isAnnotatedFrom(line, "空"), true);
  line.textContent = "空";
  assert.equal(isAnnotatedFrom(line, sourceText(line)), false);
});

test("recover the original line without counting the readings or translation", () => {
  const { document } = new Window();
  const line = document.createElement("p") as unknown as HTMLElement;
  line.innerHTML = '<ruby class="kashiyomi-ruby">夢<rt>ゆめ</rt></ruby>見てる<div class="kashiyomi-row">yumemiteru</div>';
  markAnnotated(line, "梦见てる", "夢見てる");
  assert.equal(sourceText(line), "梦见てる");
  line.textContent = "別の歌詞";
  assert.equal(sourceText(line), "別の歌詞");
});
