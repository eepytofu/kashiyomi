import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  romanizeMixedLine,
  detectSongLanguage,
  detectLineLanguage,
} from "../src/engine/lyricLanguage.ts";
import { repairJapaneseHan } from "../src/engine/hanRepair.ts";

test("kana lines mark a document as japanese", () => {
  const primaryLanguage = detectSongLanguage([
    "さくら さくら哀しき 唄よ",
    "灯篭の灯に照らされてゆく",
  ]).primaryLanguage;
  assert.equal(primaryLanguage, "japanese");
});

test("han-only majority marks a document as chinese", () => {
  const primaryLanguage = detectSongLanguage([
    "樱花呀 樱花呀 哀怜感伤之歌呀",
    "正被灯笼烛光给照耀着呢",
    "就为了在幸福的日子中逐渐消散的",
  ]).primaryLanguage;
  assert.equal(primaryLanguage, "chinese");
});

test("ambiguous Han lines do not outvote clear kana", () => {
  assert.equal(detectSongLanguage(["春風", "山月", "かな"]).primaryLanguage, "japanese");
});

test("a small japanese island does not flip a chinese document", () => {
  const primaryLanguage = detectSongLanguage([
    "我在每夜彻夜狂想",
    "说不出的抱歉",
    "冰冷霜雪的溶消而歌唱吧",
    "曲折的历史长河",
    "ように",
  ]).primaryLanguage;
  assert.equal(primaryLanguage, "chinese");
});

test("kana in a line forces the japanese route", () => {
  assert.equal(detectLineLanguage("だんだん剥がれてく Fake のゴールド", "chinese"), "japanese");
});

test("a short edge kana loan in a chinese document is mixed", () => {
  // Constructed. One kana run at the end, shorter than the Han.
  const line = "如果我下手太重すみません";
  assert.equal(detectLineLanguage(line, "chinese"), "mixed");
  assert.equal(detectLineLanguage("如果 我 下手 太重 すみません", "chinese"), "mixed");
  assert.equal(
    romanizeMixedLine(line, { tones: false, joinWords: false }),
    "ru guo wo xia shou tai zhong sumimasen",
  );
  assert.equal(romanizeMixedLine(line, { tones: false, joinWords: false, pinyin: false }), "sumimasen");
  assert.equal(romanizeMixedLine(line, { tones: false, joinWords: false, romaji: false }), "ru guo wo xia shou tai zhong");
});

test("a quoted edge loan keeps its opening punctuation", () => {
  // Constructed. The quote is not part of either script run.
  const line = "「如果我下手太重」すみません";
  assert.equal(detectLineLanguage(line, "chinese"), "mixed");
  assert.equal(
    romanizeMixedLine(line, { tones: false, joinWords: false }),
    "\" ru guo wo xia shou tai zhong\" sumimasen",
  );
});

test("a latin aside stays inside its brackets", () => {
  // Constructed. （OK） is neither kana nor a reading hint.
  const options = { tones: false, joinWords: false };
  assert.equal(
    romanizeMixedLine("如果我（OK）下手太重すみません", options),
    "ru guo wo (OK) xia shou tai zhong sumimasen",
  );
  assert.equal(
    romanizeMixedLine("如果我下手太重（OK）すみません", options),
    "ru guo wo xia shou tai zhong (OK) sumimasen",
  );
});

test("hint kana does not flip a chinese document", () => {
  // Constructed. Only the last line has real kana; the glosses are markup.
  const loan = "如果我下手太重すみません";
  const lines = ["Hello如果天空(そら)", "（注）如果天空(そら)", loan];
  const doc = detectSongLanguage(lines);
  assert.equal(doc.primaryLanguage, "chinese");
  assert.equal(detectLineLanguage(loan, doc), "mixed");
});

test("an accepted reading hint is not a kana loan", () => {
  // Constructed. The parenthetical is markup, so both lines are Chinese and
  // the reading is the pinyin of what the hint leaves behind.
  assert.equal(detectLineLanguage("Hello如果天空(そら)", "chinese"), "chinese");
  assert.equal(detectLineLanguage("（注）如果天空(そら)", "chinese"), "chinese");
  assert.equal(
    romanizeMixedLine("（注）如果天空(そら)", { tones: false, joinWords: false }),
    "(zhu) ru guo tian kong",
  );
  assert.equal(
    romanizeMixedLine("Hello如果天空(そら)", { tones: false, joinWords: false }),
    "Hello ru guo tian kong",
  );
});

test("grammatical japanese in a chinese document stays japanese", () => {
  // Constructed. Kana between Han, or more kana than Han, is a Japanese line.
  assert.equal(detectLineLanguage("本当にすみません", "chinese"), "japanese");
  assert.equal(detectLineLanguage("神戸の風吹き運ぶ花の香", "chinese"), "japanese");
  assert.equal(detectLineLanguage("如果我下手太重すみません", "japanese"), "japanese");
});

test("shared han forms follow the document instead of forcing japanese", () => {
  // Constructed. 芸, 腺, and 弁 are the only Japanese-looking characters.
  assert.equal(detectLineLanguage("困天地芸芸衆生", "chinese"), "chinese");
  assert.equal(detectLineLanguage("甲状腺功能正常", "chinese"), "chinese");
  assert.equal(detectLineLanguage("弁言", "chinese"), "chinese");
  assert.equal(detectLineLanguage("困天地芸芸衆生", "japanese"), "japanese");
  assert.equal(detectLineLanguage("甲状腺功能正常", "japanese"), "japanese");
  assert.equal(detectLineLanguage("弁言", "japanese"), "japanese");
  // 戦 is still distinctive, including inside a Chinese document.
  assert.equal(detectLineLanguage("反戦記録", "chinese"), "japanese");
  // Already Chinese from other glyphs. 于 is simplified.
  assert.equal(detectLineLanguage("弁言附于卷首", "chinese"), "chinese");
});

test("han-only lines follow the song language", () => {
  assert.equal(detectLineLanguage("灯篭", "japanese"), "japanese");
  assert.equal(detectLineLanguage("正被灯笼烛光给照耀着呢", "chinese"), "chinese");
});

test("halfwidth katakana is recognized as japanese", () => {
  assert.equal(detectLineLanguage("ｱﾏﾂｷﾂﾈは空を駆ける", "chinese"), "japanese");
  assert.equal(detectLineLanguage("ﾆｼｷﾉｿﾃﾞ", "chinese"), "japanese");
});

test("latin-only lines route nowhere", () => {
  assert.equal(detectLineLanguage("It's hard to say goodbye", "japanese"), undefined);
});

test("chinese lines inside a japanese song are not read as japanese", () => {
  // 無 mixes Japanese verses with Chinese ones; the Chinese lines are
  // Han-only, so without a per-line signal they inherit the song language.
  for (const line of [
    "但我爱的人都会一个一个死去",
    "但我的生活还会一遍一遍继续",
    "就求你不要孑然一身地老去",
    "我不想五味杂陈地…",
  ]) {
    assert.equal(detectLineLanguage(line, "japanese"), "chinese", line);
  }
});

test("repaired output must never be routed as if it were the source", () => {
  // Kanji repair rewrites simplified forms into Japanese ones (继续 to 継続).
  // If that output were ever read back as a line's source, the line would
  // then look Japanese and stay misrouted. Both forms must route the same.
  //
  // Written in simplified because that is what NetEase serves; the earlier
  // traditional spelling of this fixture stopped being rewritten at all once
  // repair was narrowed to simplified, so it had quietly stopped testing this.
  const source = "但我的生活还会一遍一遍继续";
  const repaired = repairJapaneseHan(source);
  assert.notEqual(repaired, source, "fixture should actually be rewritten");
  assert.equal(detectLineLanguage(source, "japanese"), "chinese");
  assert.equal(detectLineLanguage(repaired, "japanese"), "chinese");
});

test("kanji-only japanese lines still follow the japanese document", () => {
  for (const line of ["夢見", "花鳥風月", "君想", "嗚呼", "絶体絶命"]) {
    assert.equal(detectLineLanguage(line, "japanese"), "japanese", line);
  }
});

// Captured from 無 (立入禁止). Keep distinct Japanese lines and Chinese
// lines with both explicit and ambiguous orthography.
const MU_JAPANESE = [
  "嗚呼",
  "僕らの居場所はどこなんだ",
  "まさか本当に所謂心の中",
  "されどこんな空っぽな僕の体",
];
const MU_CHINESE = [
  "但我的生活还会一遍一遍继续",
  "世间无常所谓轮回",
  "无可奈何花落去",
];

test("a bilingual song separates its chinese verses from its japanese ones", () => {
  // Its classical lines (无可奈何花落去, 身外尽空虚) carry no Chinese function
  // words, so only the document context separates them from Japanese kanbun.
  // Verified against the running app with 译 off: 16 chinese, 13 japanese.
  const doc = detectSongLanguage([...MU_JAPANESE, ...MU_CHINESE]);
  assert.equal(doc.bilingual, true);
  for (const line of MU_CHINESE) assert.equal(detectLineLanguage(line, doc), "chinese", line);
  for (const line of MU_JAPANESE) assert.equal(detectLineLanguage(line, doc), "japanese", line);
});

test("repeated verses do not disturb a bilingual song", () => {
  // 無 repeats both its Japanese and Chinese verses. Evidence is counted over
  // distinct lines, so the repeats must change nothing.
  const doc = detectSongLanguage([
    ...MU_JAPANESE, ...MU_CHINESE, ...MU_JAPANESE, ...MU_CHINESE,
  ]);
  assert.equal(doc.bilingual, true);
  for (const line of MU_CHINESE) assert.equal(detectLineLanguage(line, doc), "chinese", line);
});

test("traditional spelling of the same verses still routes chinese", () => {
  // Rarer than simplified and harder: traditional overlaps heavily with
  // Japanese kyuujitai, so of these only 離離虛無無所歸 (虛) carries
  // Chinese-only glyph evidence, against three of four when simplified.
  const chinese = ["世間無常所謂輪迴", "離離虛無無所歸", "無可奈何花落去", "身外尽空虚"];
  const doc = detectSongLanguage([...MU_JAPANESE, ...chinese]);
  assert.equal(doc.bilingual, true);
  for (const line of chinese) assert.equal(detectLineLanguage(line, doc), "chinese", line);
});

test("a japanese song built on four-character compounds stays japanese", () => {
  // 千本桜 is full of kana-free 熟語 lines. Japanese-only character forms
  // (戦 not 战/戰) and the iteration mark 々 identify them.
  // Captured from the running app on 2026-08-03. An earlier version of this
  // fixture contained 六根清浄 大革命, a line the song does not have, and wrote
  // 大胆不敵に ハイカラ革命 without its space.
  const doc = detectSongLanguage([
    "大胆不敵に ハイカラ革命",
    "磊々落々 反戦国家",
    "日の丸印の二輪車転がし",
    "悪霊退散 ICBM",
    "少年少女戦国無双",
    "環状線を走り抜けて",
    "三千世界 常世之闇",
  ]);
  assert.equal(doc.bilingual, false, "japanese compounds are not a second language");
  for (const line of ["磊々落々 反戦国家", "少年少女戦国無双", "三千世界 常世之闇"]) {
    assert.equal(detectLineLanguage(line, doc), "japanese", line);
  }
});

test("a repeated chorus line is one piece of evidence, not two", () => {
  // 千本桜 repeats 三千世界 常世之闇 and 少年少女戦国無双 in the chorus. Counting
  // occurrences rather than distinct lines let a single kana-free line clear
  // the bilingual threshold on its own, after which every kana-free line in
  // this all-Japanese song routed to Chinese.
  const lines = [
    "大胆不敵に ハイカラ革命",
    "磊々落々 反戦国家",
    "日の丸印の二輪車転がし",
    "悪霊退散 ICBM",
    "環状線を走り抜けて",
    "少年少女戦国無双",
    "三千世界 常世之闇",
    "君ノ声モ届カナイヨ",
    "嘆ク唄モ聞コエナイヨ",
    "三千世界 常世之闇",
    "少年少女戦国無双",
  ];
  const doc = detectSongLanguage(lines);
  assert.equal(doc.bilingual, false, "a repeated line is not a second language");
  for (const line of ["三千世界 常世之闇", "少年少女戦国無双", "磊々落々 反戦国家"]) {
    assert.equal(detectLineLanguage(line, doc), "japanese", line);
  }
});

test("a repeated chinese line is one piece of evidence, not two", () => {
  // The 千本桜 case above cannot catch occurrence-counting: it carries no
  // Chinese line at all, so the evidence requirement rejects it whichever way
  // the counting goes. This song has exactly one, repeated — distinct
  // counting sees one piece of evidence, occurrence counting sees two.
  const doc = detectSongLanguage([
    "僕らの居場所はどこなんだ",
    "探せばほんの少しは残っているんだろうか",
    "我不想五味杂陈地…",
    "我不想五味杂陈地…",
  ]);
  assert.equal(doc.bilingual, false);
});

test("a repeated kana line does not reach the bilingual kana threshold", () => {
  // Same defect from the other side: one distinct Japanese line sung three
  // times is not two Japanese lines.
  const doc = detectSongLanguage([
    "僕らの居場所はどこなんだ",
    "僕らの居場所はどこなんだ",
    "僕らの居場所はどこなんだ",
    "我不想五味杂陈地…",
    "但我爱的人都会一个一个死去",
  ]);
  assert.equal(doc.bilingual, false);
});

test("japanese orthography is not evidence of a second language", () => {
  // 磊々落々 反戦国家 is kana-free and long, but 々 and 戦 mark it Japanese.
  // Counting it as second-language evidence makes an ordinary Japanese song
  // that happens to carry one Chinese line look bilingual, after which its
  // kana-free lines route to Chinese — the 千本桜 bug.
  const doc = detectSongLanguage([
    "僕らの居場所はどこなんだ",
    "探せばほんの少しは残っているんだろうか",
    "我不想五味杂陈地…",
    "磊々落々 反戦国家",
  ]);
  assert.equal(doc.bilingual, false);
  assert.equal(detectLineLanguage("三千世界 常世之闇", doc), "japanese");
});

test("either kind of chinese vocabulary evidence is enough on its own", () => {
  // 很 is a function-word marker carrying no bigram; 知道/時候 are bigrams
  // whose characters are individually ambiguous. Lines carrying both let
  // either mechanism be deleted unnoticed.
  assert.equal(detectLineLanguage("很好啊", "japanese"), "chinese");
  assert.equal(detectLineLanguage("知道時候", "japanese"), "chinese");
});

test("a chinese bigram split by a space is still evidence", () => {
  // NCM lyrics are often spaced for phrasing, which would otherwise break a
  // bigram in half.
  assert.equal(detectLineLanguage("知 道", "japanese"), "chinese");
});

test("a short kana-free line is not chinese by length alone", () => {
  // The long-Han-run rung has a floor: four-character compounds are the
  // normal shape of a kana-free Japanese lyric line.
  const bilingual = { primaryLanguage: "japanese", bilingual: true } as const;
  assert.equal(detectLineLanguage("花鳥風月", bilingual), "japanese");
});

test("a han-only line with no document context falls back to chinese", () => {
  // Reached only when the song language is unknown; kanji-only text
  // with nothing else to go on is likelier Chinese than Japanese.
  assert.equal(detectLineLanguage("花鳥風月", undefined), "chinese");
});

test("length alone is not evidence of a second language", () => {
  // Two distinct kana-free lines with no Chinese vocabulary and no
  // Chinese-only glyphs. Absence of Japanese orthography is not presence of
  // Chinese, so this song is not bilingual.
  const doc = detectSongLanguage([
    "僕らの居場所はどこなんだ",
    "探せばほんの少しは残っているんだろうか",
    "三千世界 常世之闇",
    "天上天下唯我独尊",
  ]);
  assert.equal(doc.bilingual, false);
  assert.equal(detectLineLanguage("三千世界 常世之闇", doc), "japanese");
  assert.equal(detectLineLanguage("天上天下唯我独尊", doc), "japanese");
});

test("japanese orthography outranks the bilingual length rule", () => {
  const bilingual = { primaryLanguage: "japanese", bilingual: true } as const;
  // 磊々落々反戦国家 carries both the iteration mark and a Japanese-only form;
  // 少年少女戦国無双 carries only the latter, so it covers that path alone.
  assert.equal(detectLineLanguage("磊々落々反戦国家", bilingual), "japanese");
  assert.equal(detectLineLanguage("少年少女戦国無双", bilingual), "japanese");
});

test("a set phrase in an all-japanese song stays japanese", () => {
  const doc = detectSongLanguage([
    "僕らの居場所はどこなんだ",
    "まさか本当に所謂心の中",
    "探せばほんの少しは残っているんだろうか",
    "天上天下唯我独尊",
  ]);
  assert.equal(doc.bilingual, false, "one set phrase is not a second language");
  assert.equal(detectLineLanguage("天上天下唯我独尊", doc), "japanese");
});

test("a sibling supports Japanese spelling but cannot override language evidence", () => {
  const japanese = detectSongLanguage(["大胆不敵に ハイカラ革命", "少年少女战国无双", "戦々恐々"]);
  assert.equal(detectLineLanguage("少年少女战国无双", japanese, "translated"), "japanese");
  assert.equal(detectLineLanguage("少年少女战国无双", japanese, "unknown"), "chinese");
  assert.equal(detectLineLanguage("戦々恐々", japanese, "untranslated"), "japanese");
  assert.equal(detectLineLanguage("青空", japanese, "untranslated"), "japanese");
  const chinese = detectSongLanguage(["月亮代表我的心", "晚风轻轻吹过"]);
  assert.equal(detectLineLanguage("月亮代表我的心", chinese, "translated"), "chinese");
  assert.equal(detectLineLanguage("月亮代表我的心", japanese, "translated"), "chinese");
  assert.equal(detectLineLanguage("大丈夫です", chinese), "japanese");
});

test("an authored reading is not a loan or a reason to change neighboring lines", () => {
  assert.equal(detectLineLanguage("青空(そら)", "chinese"), "japanese");
  assert.equal(detectLineLanguage("如果天(そら)", "chinese"), "chinese");
});

test("給 is not Chinese evidence, but 给 is", () => {
  const doc = { primaryLanguage: "japanese" as const, bilingual: false };
  assert.equal(detectLineLanguage("供給支給", doc, "unknown"), "japanese");
  assert.equal(detectLineLanguage("给我", doc, "unknown"), "chinese");
});
