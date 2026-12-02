import { strict as assert } from "node:assert";
import { test } from "node:test";
import { findBundleLeaks, isBetterNcmDll, validReadingAsset } from "../tools/package.mjs";

test("a clean bundle has no leaks", () => {
  assert.deepEqual(findBundleLeaks('const a = "assets/sudachi/char.def";'), []);
});

test("dev build leftovers are caught", () => {
  assert.deepEqual(findBundleLeaks("//# sourceMappingURL=main.js.map"), ["a source map reference"]);
  assert.deepEqual(findBundleLeaks('"C:\\Users\\someone\\x"'), ["a Windows user path"]);
  assert.deepEqual(findBundleLeaks('"c:/Users/example/x"'), ["a Windows user path"]);
  assert.deepEqual(findBundleLeaks(String.raw`"C:\\Users\\example\\x"`), ["a Windows user path"]);
  assert.deepEqual(findBundleLeaks('"/home/someone/x"'), ["a home directory path"]);
  assert.deepEqual(findBundleLeaks('"see .agents/STATE.md"'), ["a private docs path"]);
});

test("rejects placeholders and stale dictionary shapes before packaging", () => {
  assert.equal(isBetterNcmDll(Buffer.from("not a DLL")), false);
  assert.equal(validReadingAsset("assets/jmdict/readings.json", "{}"), false);
  assert.equal(validReadingAsset("assets/pinyin/complete.json", '{"字":"zì"}'), false);
  assert.equal(validReadingAsset("assets/pinyin/complete.json", ' [{"字":"zì"},"文字\\twén zì\\n",1] '), true);
});
