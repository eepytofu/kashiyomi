import { strict as assert } from "node:assert";
import { test } from "node:test";
import { findBundleLeaks } from "../tools/package.mjs";

test("a clean bundle has no leaks", () => {
  assert.deepEqual(findBundleLeaks('const a = "assets/sudachi/char.def";'), []);
});

test("dev build leftovers are caught", () => {
  assert.deepEqual(findBundleLeaks("//# sourceMappingURL=main.js.map"), ["a source map reference"]);
  assert.deepEqual(findBundleLeaks('"C:\\Users\\someone\\x"'), ["a Windows user path"]);
  assert.deepEqual(findBundleLeaks('"/home/someone/x"'), ["a home directory path"]);
  assert.deepEqual(findBundleLeaks('"see .agents/STATE.md"'), ["a private docs path"]);
});
