import { strict as assert } from "node:assert";
import { readdirSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { test } from "node:test";

// src/engine/ has to run anywhere: the tests, the bench and the renderer.
// Host concerns (DOM, BetterNCM, storage, network) belong in src/host/.
const ROOT = resolve(import.meta.dirname, "..");
const ENGINE = join(ROOT, "src", "engine");
// The dictionary pin is shared by the bundle and the DLL, so the engine reads it from the root.
const ALLOWED_OUTSIDE = new Set([join(ROOT, "dictionary-releases.json")]);
const HOST_GLOBALS =
  /(?<![.\w$])(window|document|globalThis|self|localStorage|sessionStorage|indexedDB|caches|navigator|location|fetch|XMLHttpRequest|WebSocket|EventSource|MutationObserver|requestAnimationFrame|betterncm|BetterNCM|legacyNativeCmder|channel|loadedPlugins|process|require)(?![\w$])/;

const files = readdirSync(ENGINE).filter((name) => name.endsWith(".ts"));

// Comments mention words like "document" freely; only code counts.
const stripComments = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

function specifiers(source: string): string[] {
  const found: string[] = [];
  for (const m of source.matchAll(/\b(?:import|export)\b[^;]*?\bfrom\s*["']([^"']+)["']/g)) found.push(m[1]!);
  for (const m of source.matchAll(/\bimport\s*(?:\(\s*)?["']([^"']+)["']/g)) found.push(m[1]!);
  return found;
}

test("the engine folder is not empty", () => {
  assert.ok(files.length > 0);
});

for (const name of files) {
  const path = join(ENGINE, name);
  const code = stripComments(readFileSync(path, "utf8"));

  test(`engine/${name} imports only engine code and libraries`, () => {
    for (const spec of specifiers(code)) {
      if (spec.startsWith(".")) {
        const target = resolve(dirname(path), spec);
        const inside = !relative(ENGINE, target).startsWith("..");
        assert.ok(inside || ALLOWED_OUTSIDE.has(target), `${name} imports ${spec}`);
      } else {
        const bare = spec.replace(/^node:/, "").split("/")[0]!;
        assert.ok(!spec.startsWith("node:") && !builtinModules.includes(bare), `${name} imports ${spec}`);
      }
    }
  });

  test(`engine/${name} uses no host globals`, () => {
    code.split("\n").forEach((line, i) => {
      const hit = HOST_GLOBALS.exec(line);
      assert.equal(hit, null, `${name}:${i + 1} uses ${hit?.[1]}: ${line.trim()}`);
    });
  });
}
