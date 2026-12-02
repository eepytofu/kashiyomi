import { strict as assert } from "node:assert";
import { test } from "node:test";
import { classifyLines } from "../src/engine/lineKinds.ts";

// Captured from 白马过了离原 in NetEase. Keep the singer aliases and the credit boundary.
test("duet labels use the singers credited by the lyric file", () => {
  const lines = [
    "演唱：海伊、星尘Minus",
    "笛子：囚牛",
    "和声编写：雾敛",
    "【合】",
    "白马过了离原，三月的天，春风漫草野",
    "【minus】",
    "庭中树，初长成还不及肩",
    "【海伊】",
    "是你么，按图指点三千言",
  ];
  assert.deepEqual(
    classifyLines(lines.map((text) => ({ text, translation: "untranslated" }))),
    ["credit", "credit", "credit", "marker", "lyric", "marker", "lyric", "marker", "lyric"],
  );
});
