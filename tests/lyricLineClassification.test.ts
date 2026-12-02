import { strict as assert } from "node:assert";
import { test } from "node:test";
import { classifyLyricLines, type LyricLineInput } from "../src/engine/lyricLineClassification.ts";

/** Shorthand for a song NCM is showing no 译 rows for. */
function untranslated(...texts: string[]): LyricLineInput[] {
  return texts.map((text) => ({ text, translation: "untranslated" as const }));
}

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
    classifyLyricLines(untranslated(...lines)),
    ["credit", "credit", "credit", "marker", "lyric", "marker", "lyric", "marker", "lyric"],
  );
});

// NetEase provider text for 倔强, not a DOM capture.
test("the trailing credits do not absorb the last sung line", () => {
  const lines = ["啦啦啦啦啦啦啦啦", "协力：陈建良", "民谣吉他：怪兽", "鼓：冠佑", "和声编写：玛莎"];
  assert.deepEqual(
    classifyLyricLines(untranslated(...lines)),
    ["lyric", "credit", "credit", "credit", "credit"],
  );
});

test("a marker outranks the credit tests", () => {
  // Markers are skipped whatever the credits setting says, so they must never
  // come back as "credit" — the caller annotates credits on request but never
  // annotates markers.
  assert.deepEqual(classifyLyricLines(untranslated("【合】", "[Chorus]", "（合）")), [
    "marker",
    "marker",
    "marker",
  ]);
});

test("a parenthesized lyric line stays a lyric", () => {
  // Captured from 白马过了离原 in NetEase.
  assert.deepEqual(classifyLyricLines(untranslated("（白马过了离原，三月的天，春风漫草野）")), [
    "lyric",
  ]);
});

test("ambiguous openings stay lyrics even when the next line has a translation", () => {
  const lines: LyricLineInput[] = [
    { text: "風：你別說話", translation: "untranslated" },
    { text: "鼓：还在心里敲", translation: "untranslated" },
    { text: "明日はきっと晴れる", translation: "translated" },
  ];
  assert.deepEqual(classifyLyricLines(lines), ["lyric", "lyric", "lyric"]);
});

test("a listed role is a credit wherever it sits and however 译 is set", () => {
  // The table path is independent of position and translation state: it is the
  // only path that works with 译 off, which is the default.
  const lines: LyricLineInput[] = [];
  for (let i = 0; i < 9; i++) {
    lines.push({ text: "白马过了离原", translation: "untranslated" });
  }
  lines.push({ text: "笛子：囚牛", translation: "untranslated" });
  const kinds = classifyLyricLines(lines);
  assert.equal(kinds[kinds.length - 1], "credit");
});

test("a translated opening line is a lyric even when it is credit-shaped", () => {
  // The player translating it is what says it is not a credit — NetEase never
  // translates the credit block.
  const song: LyricLineInput[] = [
    { text: "作词：某人", translation: "untranslated" },
    { text: "谢怜：苏尚卿", translation: "translated" },
    { text: "白马过了离原", translation: "translated" },
  ];
  assert.deepEqual(classifyLyricLines(song), ["credit", "lyric", "lyric"]);
});

test("a credit block at the foot of the song is found too", () => {
  // Captured from 归家 in NetEase. The sung lines separate two credit blocks.
  const kinds = classifyLyricLines(
    untranslated(
      "作词: 释子 / 公子无琊",
      "文案故事：康玉婷（网易云音乐用户@糖果超级咸）",
      "/题记/",
      "那时节 芳草萋萋寒鸦日暮",
      "惟愿戴荣光与你归家",
      "分轨：向往",
      "吉他：大牛",
      "企划题字：毫克",
      "插画：RedMatcha",
      "设计：马睿",
      "出品：网易云音乐·国风堂",
    ),
  );
  assert.deepEqual(kinds, [
    "credit",
    // Unlisted, reached by growing forward from 作词.
    "credit",
    // The head block stops here: /题记/ carries no colon at all.
    "lyric",
    "lyric",
    "lyric",
    // The foot block, grown backward from 吉他 and 出品.
    "credit",
    "credit",
    "credit",
    "credit",
    "credit",
    "credit",
  ]);
});

test("a block whose first line is shape-only is still found whole", () => {
  // Constructed from a voice-actor credit pattern observed in 悦神.
  const kinds = classifyLyricLines(
    untranslated("白马过了离原", "谢怜：苏尚卿", "花城：杨天翔", "出品：网易云音乐"),
  );
  assert.deepEqual(kinds, ["lyric", "credit", "credit", "credit"]);
});

test("an unlisted role inside the opening block is a credit with 译 off", () => {
  // From a NetEase screenshot of 太成都 with provider translations off.
  const kinds = classifyLyricLines(
    untranslated(
      "编曲: YYKBZ / Yoken_Official / Myles William",
      "女声: Laurie",
      "混音: 高宇豪",
      "母带: Colin Leonard at SING Mastering",
      "录音室: Dark Horse Studio",
      "带你去看成都的街",
    ),
  );
  assert.deepEqual(kinds, ["credit", "credit", "credit", "credit", "credit", "lyric"]);
});

test("a run ends at the first line that is not credit-shaped", () => {
  // From a NetEase screenshot of 悦神. The bracketed credit is a section marker.
  const kinds = classifyLyricLines(
    untranslated(
      "作词：狐周周",
      "笛子：囚牛 二胡：辰小弦 混音：Mr.曾经",
      "原著：墨香铜臭",
      "谢怜：苏尚卿 花城：杨天翔",
      "【配音鸣谢：729声工场】",
      "天官赐福 百无禁忌",
      "混音：某人",
    ),
  );
  assert.deepEqual(kinds, [
    "credit",
    "credit",
    "credit",
    "credit",
    "marker",
    "lyric",
    // Past the run, the role table still stands on its own.
    "credit",
  ]);
});

test("the run does not reach a credit-shaped line past the first lyric", () => {
  // The break is only observable here. A line that is not credit-shaped stays a
  // lyric whatever the run says, so ending the run on it changes nothing; what
  // the break protects is the *next* shaped line. Without it the run covers the
  // whole song and PV：某人 at the bottom is silently dropped.
  // Caught by `lyricLineClassification/run-never-breaks`, which survived until this case
  // existed.
  assert.deepEqual(classifyLyricLines(untranslated("作词：某人", "白马过了离原", "谢怜：苏尚卿")), [
    "credit",
    "lyric",
    "lyric",
  ]);
});

test("shape alone cannot open a credit block", () => {
  // Without an anchor a song whose first lines merely carry colons would lose
  // them. 答案是：我不知道 is not credit-shaped, but PV：某人 is, and one
  // credit-shaped opener must not be enough to start a run.
  assert.deepEqual(classifyLyricLines(untranslated("谢怜：苏尚卿", "花城：杨天翔", "白马过了离原")), [
    "lyric",
    "lyric",
    "lyric",
  ]);
});

test("indices line up with the input", () => {
  const song = untranslated("演唱：海伊", "白马过了离原", "【海伊】", "三月的天");
  const kinds = classifyLyricLines(song);
  assert.equal(kinds.length, song.length);
  assert.deepEqual(kinds, ["credit", "lyric", "marker", "lyric"]);
});

test("an empty song classifies to nothing", () => {
  assert.deepEqual(classifyLyricLines([]), []);
});
