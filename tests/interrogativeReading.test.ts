import { strict as assert } from "node:assert";
import { test } from "node:test";
import { correctInterrogativeReading } from "../src/engine/interrogativeReading.ts";
import type { AnalyzerToken } from "../src/engine/tokens.ts";

// Constructed cases use the readings returned by Sudachi Full.
function token(surface: string, readingKana: string, start = 0): AnalyzerToken {
  return {
    surface,
    start,
    end: start + surface.length,
    readingKana,
    partOfSpeech: "pronoun",
    rawPos: ["代名詞"],
  };
}

const readings = (tokens: readonly AnalyzerToken[]) =>
  correctInterrogativeReading(tokens).map((t) => t.readingKana);

test("an explicit formal reading isn't forced into a different register", () => {
  assert.deepEqual(readings([token("私", "ワタクシ")]), ["ワタクシ"]);
});

test("何 assimilates to a following coronal and stays なん", () => {
  for (const next of ["だ", "で", "と", "の", "て"]) {
    assert.equal(
      readings([token("何", "ナン"), token(next, "ダ", 1)])[0],
      "ナン",
      `何${next}`,
    );
  }
});

test("何 before anything else reads なに", () => {
  // The measured failures: 何を, 何か, 何も all came back ナン.
  for (const next of ["を", "も", "が", "か", "は", "より"]) {
    assert.equal(
      readings([token("何", "ナン"), token(next, "ヲ", 1)])[0],
      "ナニ",
      `何${next}`,
    );
  }
});

test("何 followed by kanji keeps なん, since 何人 is なんにん", () => {
  assert.equal(readings([token("何", "ナン"), token("人", "ニン", 1)])[0], "ナン");
});

test("a bare 何 with nothing after it is the interrogative なに", () => {
  assert.equal(readings([token("何", "ナン")])[0], "ナニ");
});

test("a reading that is already right is not rewritten", () => {
  // 何度 arrives as its own compound reading ナンド and must survive untouched.
  assert.deepEqual(readings([token("何度", "ナンド")]), ["ナンド"]);
  // And an analyzer that one day returns ナニ itself must not be flipped back.
  assert.deepEqual(readings([token("何", "ナニ"), token("も", "モ", 1)]), ["ナニ", "モ"]);
});

test("tokens needing no change are passed through unchanged", () => {
  const untouched = [token("空", "ソラ"), token("は", "ハ", 1)];
  const out = correctInterrogativeReading(untouched);
  assert.equal(out[0], untouched[0], "same reference, not a copy");
  assert.equal(out[1], untouched[1]);
});
