import { strict as assert } from "node:assert";
import { test } from "node:test";
import { kanaToRomaji } from "../src/engine/romaji.ts";

// Constructed textbook kana, including the particle specials (は/へ/を).
// 灯篭 is the 桜花繚乱 word used elsewhere; そら appears as an authored
// reading in the captured アマツキツネ line (japaneseLineText.test.ts).
test("basic syllables", () => {
  assert.equal(kanaToRomaji("そら"), "sora");
  assert.equal(kanaToRomaji("あかり"), "akari");
  assert.equal(kanaToRomaji("サクラ"), "sakura");
});

test("wapuro long vowels stay spelled out", () => {
  assert.equal(kanaToRomaji("とうきょう"), "toukyou");
  assert.equal(kanaToRomaji("ゆうき"), "yuuki");
});

test("prolonged sound mark repeats the vowel", () => {
  assert.equal(kanaToRomaji("ラーメン"), "raamen");
  assert.equal(kanaToRomaji("スーパー"), "suupaa");
});

test("sokuon doubles the consonant, tch before ch", () => {
  assert.equal(kanaToRomaji("きって"), "kitte");
  assert.equal(kanaToRomaji("まっちゃ"), "matcha");
  assert.equal(kanaToRomaji("あっ"), "a");
});

test("n and n'", () => {
  assert.equal(kanaToRomaji("しんや"), "shin'ya");
  assert.equal(kanaToRomaji("てんいん"), "ten'in");
  assert.equal(kanaToRomaji("さんぽ"), "sanpo");
  assert.equal(kanaToRomaji("ほん"), "hon");
});

test("digraphs", () => {
  assert.equal(kanaToRomaji("しゃしん"), "shashin");
  assert.equal(kanaToRomaji("じゅう"), "juu");
  assert.equal(kanaToRomaji("ちょう"), "chou");
});

test("non-kana passes through", () => {
  assert.equal(kanaToRomaji("Fake の gold"), "Fake no gold");
});

test("foreign sounds and halfwidth kana keep their pronunciation", () => {
  assert.equal(kanaToRomaji("フュージョン"), "fyuujon");
  assert.equal(kanaToRomaji("ﾊﾟｰﾃｨｰ"), "paatii");
  assert.equal(kanaToRomaji("は\u3099"), "ba");
});
