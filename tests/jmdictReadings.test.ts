import { strict as assert } from "node:assert";
import { test } from "node:test";
import { applyJmdictReadings } from "../src/engine/jmdictReadings.ts";
import { assertAnalyzerTokens, type AnalyzerToken } from "../src/engine/tokens.ts";

function token(
  surface: string,
  start: number,
  readingKana: string,
): AnalyzerToken {
  return {
    surface,
    start,
    end: start + surface.length,
    readingKana,
    partOfSpeech: "noun",
    rawPos: [],
  };
}

// The exporter stores hiragana. 磊々 was missing in real Sudachi output for 千本桜.
test("fills a missing reading in katakana and preserves its source range", () => {
  const tokens = [token("磊々", 0, ""), token("落々", 2, "ラクラク")];
  const result = applyJmdictReadings(tokens, { 磊々: "らいらい" });

  assertAnalyzerTokens("磊々落々", result);
  assert.deepEqual(result[0], { ...tokens[0], readingKana: "ライライ" });
  assert.equal(result[1], tokens[1]);
});

test("keeps analyzer readings even when JMdict lists a different reading", () => {
  const tokens = [token("秋桜", 0, "コスモス"), token("常世", 2, "ツネヨ")];
  const readings = { 秋桜: "あきざくら", 常世: "とこよ" };

  assert.deepEqual(applyJmdictReadings(tokens, readings), tokens);
});

test("leaves unknown Han and kana-only surfaces unchanged", () => {
  const tokens = [token("夢", 0, ""), token("ゆく", 1, "")];
  assert.deepEqual(applyJmdictReadings(tokens, { ゆく: "いく" }), tokens);
});

test("ignores inherited properties of the reading table", () => {
  const tokens = [token("夢", 0, "")];
  const readings = Object.create({ 夢: "ゆめ" }) as Record<string, string>;
  assert.deepEqual(applyJmdictReadings(tokens, readings), tokens);
});
