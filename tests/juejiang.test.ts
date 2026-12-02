import { strict as assert } from "node:assert";
import { test } from "node:test";
import { classifyLines } from "../src/engine/lineKinds.ts";
import { hasCreditShape, isCreditLine } from "../src/engine/metadata.ts";

// NetEase provider text for 倔强, not a DOM capture.
test("the trailing credits do not absorb the last sung line", () => {
  const lines = ["啦啦啦啦啦啦啦啦", "协力：陈建良", "民谣吉他：怪兽", "鼓：冠佑", "和声编写：玛莎"];
  assert.deepEqual(
    classifyLines(lines.map((text) => ({ text, translation: "untranslated" }))),
    ["lyric", "credit", "credit", "credit", "credit"],
  );
});

test("民谣吉他 is a credit on the role table, not only inside the run", () => {
  // It used to fail both tests at once: 吉他 covers 2 of 4 characters, and the
  // shape fallback rejected 他 as a sentence character. Failing both meant the
  // run could not bridge it either, since continuation depends on the shape.
  assert.equal(isCreditLine("民谣吉他：怪兽"), true);
  assert.equal(hasCreditShape("民谣吉他：怪兽"), true);
});

test("a guitar credit is not disqualified by the 他 in 吉他", () => {
  assert.equal(hasCreditShape("电吉他：怪兽 / 石头"), true);
  assert.equal(hasCreditShape("吉他：蔡科俊"), true);
  // 钢 was missing while 琴 was present, so 钢琴 scored 0.50 and needed the run.
  assert.equal(isCreditLine("钢琴：阿信 / 玛莎"), true);
});

test("他 still marks a sentence when it is not part of a role", () => {
  // The exemption is per-character and morpheme-scoped, so the pronoun keeps
  // doing its job: these must not read as credit-shaped labels.
  assert.equal(hasCreditShape("他说：我不会回来了"), false);
  assert.equal(hasCreditShape("我们都是他的孩子：致青春"), false);
});
