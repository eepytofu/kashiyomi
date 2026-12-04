import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  SONG_CONTEXT_MAX,
  buildRetryTranslationPrompt,
  buildTranslationPrompt,
  inspectReplyArrayLength,
  isSongAlreadyInTargetLanguage,
  parseTranslationResponse,
  sanitizeSongContext,
  shouldDisplayTranslation,
  translationCacheKey,
} from "../src/engine/aiTranslation.ts";

// Lyric-shaped 桜花繚乱 sample, checked against the analyzer but not verified as a NetEase capture.
test("prompt numbers every line and states the count", () => {
  const { system, user } = buildTranslationPrompt(
    ["灯篭の灯に照らされてゆく", "幸せな日々に消えてゆく"],
    "English",
    { title: "桜花繚乱", artist: "初音ミク" },
  );
  assert.match(system, /JSON array of 2 strings/);
  assert.match(user, /Song: 桜花繚乱/);
  assert.match(user, /1\. 灯篭の灯に照らされてゆく/);
  assert.match(user, /2\. 幸せな日々に消えてゆく/);
});

test("custom instructions land in the system prompt", () => {
  const { system } = buildTranslationPrompt(["a"], "English", {}, "Prefer poetic phrasing.");
  assert.match(system, /Prefer poetic phrasing\./);
});

test("parses a clean JSON array", () => {
  assert.deepEqual(parseTranslationResponse('["one", "two"]', 2), ["one", "two"]);
});

test("parses arrays wrapped in code fences or prose", () => {
  assert.deepEqual(parseTranslationResponse('```json\n["one", "two"]\n```', 2), ["one", "two"]);
  assert.deepEqual(parseTranslationResponse('Here you go: ["one", "two"]', 2), ["one", "two"]);
});

test("preserves decimal values and intentional numbering", () => {
  assert.deepEqual(parseTranslationResponse('["3.14 is pi", "2. Keep me"]', 2), [
    "3.14 is pi", "2. Keep me",
  ]);
});

test("rejects wrong counts and non-strings", () => {
  assert.equal(parseTranslationResponse('["one"]', 2), undefined);
  assert.equal(parseTranslationResponse('["one", 2]', 2), undefined);
  assert.equal(parseTranslationResponse("not json at all", 1), undefined);
});

test("identical translations are suppressed", () => {
  assert.equal(shouldDisplayTranslation("La la la!", "la la la"), false);
  assert.equal(shouldDisplayTranslation("灯篭", "Stone lantern"), true);
  assert.equal(shouldDisplayTranslation("a", ""), false);
});

test("cache key changes with any configuration input", () => {
  const base = translationCacheKey(["a", "b"], "openai", "m1", "English", "");
  assert.notEqual(base, translationCacheKey(["a", "c"], "openai", "m1", "English", ""));
  assert.notEqual(base, translationCacheKey(["a", "b"], "gemini", "m1", "English", ""));
  assert.notEqual(base, translationCacheKey(["a", "b"], "openai", "m2", "English", ""));
  assert.notEqual(base, translationCacheKey(["a", "b"], "openai", "m1", "Indonesian", ""));
  assert.notEqual(base, translationCacheKey(["a", "b"], "openai", "m1", "English", "poetic"));
  assert.notEqual(base, translationCacheKey(["a", "b"], "openai", "m1", "English", "", {}, "https://example.invalid"));
});

test("sanitizeSongContext strips controls, newlines and quotes, then caps length", () => {
  assert.equal(sanitizeSongContext('  "Hello\nWorld"  '), "Hello World");
  assert.equal(sanitizeSongContext("O'Connor"), "O Connor");
  assert.equal(sanitizeSongContext("a\u0000b\u0007c"), "a b c");
  const long = "あ".repeat(SONG_CONTEXT_MAX + 10);
  assert.equal(sanitizeSongContext(long), "あ".repeat(SONG_CONTEXT_MAX));
  assert.equal(sanitizeSongContext('"""'), "");
  assert.equal(sanitizeSongContext(undefined), "");
});

test("title and artist are sanitized and marked as context only", () => {
  const { system, user } = buildTranslationPrompt(
    ["一行"],
    "English",
    { title: 'Song\n"Title"', artist: "Artist\u0007Name" },
  );
  assert.match(user, /Song: Song Title/);
  assert.match(user, /Artist: Artist Name/);
  assert.doesNotMatch(user, /\n"/);
  assert.match(
    system,
    /Song and Artist lines in the user message are context only/,
  );
  assert.match(system, /do not substitute known lyrics/);
});

test("song context can be turned off", () => {
  const { system, user } = buildTranslationPrompt(
    ["一行"],
    "English",
    { title: "桜花繚乱", artist: "初音ミク" },
    "",
    { includeSongContext: false },
  );
  assert.doesNotMatch(user, /Song:/);
  assert.doesNotMatch(user, /Artist:/);
  assert.doesNotMatch(user, /桜花繚乱/);
  assert.doesNotMatch(system, /context only/);
});

test("empty-after-sanitize context is omitted", () => {
  const { system, user } = buildTranslationPrompt(["一行"], "English", {
    title: '"""',
    artist: "\n",
  });
  assert.doesNotMatch(user, /Song:/);
  assert.doesNotMatch(system, /context only/);
});

test("cache key changes with song context", () => {
  const base = translationCacheKey(["a"], "openai", "m1", "English", "", {
    title: "A",
    artist: "B",
  });
  assert.notEqual(
    base,
    translationCacheKey(["a"], "openai", "m1", "English", "", {
      title: "A",
      artist: "C",
    }),
  );
  assert.notEqual(
    base,
    translationCacheKey(["a"], "openai", "m1", "English", "", {
      includeSongContext: false,
      title: "A",
      artist: "B",
    }),
  );
  assert.equal(
    translationCacheKey(["a"], "openai", "m1", "English", "", {
      includeSongContext: false,
      title: "A",
    }),
    translationCacheKey(["a"], "openai", "m1", "English", "", { includeSongContext: false }),
  );
  assert.notEqual(
    translationCacheKey(["a"], "openai", "m1", "English", "", {}, "", "low"),
    translationCacheKey(["a"], "openai", "m1", "English", "", {}, "", "high"),
  );
});

test("buildRetryTranslationPrompt restates exact expected line count", () => {
  const base = buildTranslationPrompt(["雨", "風"], "English");
  const retry = buildRetryTranslationPrompt(base, 2, 3);
  assert.match(retry.user, /had 3 items/);
  assert.match(retry.user, /exactly 2 strings/);
  assert.equal(inspectReplyArrayLength('["a", "b", "c"]'), 3);
  assert.equal(inspectReplyArrayLength("not json"), undefined);
});

test("isSongAlreadyInTargetLanguage skips same-language songs conservatively", () => {
  assert.equal(
    isSongAlreadyInTargetLanguage(
      ["I can feel the light in your heart", "When the night is all we know", "Just stay with me now"],
      "English",
    ),
    true,
  );
  assert.equal(
    isSongAlreadyInTargetLanguage(["灯篭の灯に照らされてゆく", "幸せな日々に消えてゆく"], "English"),
    false,
  );
  assert.equal(
    isSongAlreadyInTargetLanguage(["灯篭の灯に照らされてゆく", "幸せな日々に消えてゆく"], "日本語"),
    true,
  );
  assert.equal(
    isSongAlreadyInTargetLanguage(["我的世界因为你而发光", "我们一起走向未来"], "简体中文"),
    true,
  );
  // Simplified Chinese targeting Traditional Chinese should still be allowed to convert.
  assert.equal(
    isSongAlreadyInTargetLanguage(["我的世界因为你而发光", "我们一起走向未来"], "繁體中文"),
    false,
  );
  // Non-English Latin lyrics targeting English must not be falsely skipped.
  assert.equal(
    isSongAlreadyInTargetLanguage(["Aku cinta kamu selamanya", "Jangan pergi tinggalkan aku"], "English"),
    false,
  );
  // Instrumental-only lines need no translation.
  assert.equal(isSongAlreadyInTargetLanguage(["...", "♪ ♪"], "English"), true);
});
