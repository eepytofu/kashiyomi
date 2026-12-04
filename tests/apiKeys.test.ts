import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  isKeySwitchableError,
  KEY_COOLDOWN_MS,
  keyCooldownMsFor,
  maskApiKey,
  orderApiKeys,
  parseApiKeys,
  RATE_LIMIT_COOLDOWN_MS,
} from "../src/engine/apiKeys.ts";

test("parses keys separated by newlines or commas and deduplicates", () => {
  assert.deepEqual(parseApiKeys("key-a\nkey-b\nkey-c"), ["key-a", "key-b", "key-c"]);
  assert.deepEqual(parseApiKeys("key-a, key-b ,key-a ,key-c"), ["key-a", "key-b", "key-c"]);
  assert.deepEqual(parseApiKeys("  key-a  "), ["key-a"]);
  assert.deepEqual(parseApiKeys("\n\n"), []);
});

test("single key needs no rotation", () => {
  assert.deepEqual(orderApiKeys(["only"], 0, new Map(), 0), ["only"]);
});

test("rotation resumes after the last working key", () => {
  const keys = ["a", "b", "c"];
  assert.deepEqual(orderApiKeys(keys, 0, new Map(), 0), ["a", "b", "c"]);
  assert.deepEqual(orderApiKeys(keys, 1, new Map(), 0), ["b", "c", "a"]);
  assert.deepEqual(orderApiKeys(keys, 2, new Map(), 0), ["c", "a", "b"]);
});

test("resting keys are tried last but not dropped", () => {
  const keys = ["a", "b", "c"];
  const cooldown = new Map([["a", 5_000]]);
  assert.deepEqual(orderApiKeys(keys, 0, cooldown, 1_000), ["b", "c", "a"]);
  assert.deepEqual(orderApiKeys(keys, 0, cooldown, 6_000), ["a", "b", "c"]);
});

test("all keys resting still yields every key", () => {
  const keys = ["a", "b"];
  const cooldown = new Map([
    ["a", 9_000],
    ["b", 9_000],
  ]);
  assert.deepEqual(orderApiKeys(keys, 0, cooldown, 1_000).sort(), ["a", "b"]);
});

test("only key-scoped failures rotate to the next key", () => {
  assert.equal(isKeySwitchableError("rate_limit"), true);
  assert.equal(isKeySwitchableError("quota"), true);
  assert.equal(isKeySwitchableError("auth"), true);
  assert.equal(isKeySwitchableError("bad_request"), false);
  assert.equal(isKeySwitchableError("server"), false);
  assert.equal(isKeySwitchableError("not_found"), false);
  assert.equal(isKeySwitchableError("timeout"), false);
});

test("cooldown respects Retry-After for rate limits and longer rest for auth/quota", () => {
  assert.equal(keyCooldownMsFor("rate_limit"), RATE_LIMIT_COOLDOWN_MS);
  assert.equal(keyCooldownMsFor("rate_limit", 12_000), 12_000);
  assert.equal(keyCooldownMsFor("auth"), KEY_COOLDOWN_MS);
  assert.equal(keyCooldownMsFor("quota"), KEY_COOLDOWN_MS);
});

test("masks keys safely", () => {
  assert.equal(maskApiKey("short"), "…");
  assert.equal(maskApiKey("sk-1234567890abcd"), "sk-1…abcd");
});
