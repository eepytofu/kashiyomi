// Builds the installable .plugin: a zip with manifest.json, main.js and
// backend.dll at the root, the way the manifest names them.
//
//   node tools/package.mjs [--dll PATH] [--out PATH]
//
// Only the files listed in FILES go in. Dictionaries are downloaded at runtime
// and must never ship, so there is no directory walking here.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";

const ROOT = resolve(import.meta.dirname, "..");

// Things a dev build can leak into the bundle.
const BUNDLE_LEAKS = [
  [/sourceMappingURL=/, "a source map reference"],
  [/[a-z]:[\\/]+users[\\/]+/iu, "a Windows user path"],
  [/\/home\/[a-z]/, "a home directory path"],
  [/\.agents[\\/]/u, "a private docs path"],
];

/** What a bundle would leak if shipped, as readable labels. */
export function findBundleLeaks(text) {
  return BUNDLE_LEAKS.filter(([pattern]) => pattern.test(text)).map(([, what]) => what);
}

export function isBetterNcmDll(data) {
  if (data.length < 64 || data.toString("ascii", 0, 2) !== "MZ") return false;
  const pe = data.readUInt32LE(0x3c);
  return pe > 0 && pe + 24 <= data.length &&
    data.readUInt32LE(pe) === 0x4550 &&
    data.readUInt16LE(pe + 4) === 0x8664 &&
    (data.readUInt16LE(pe + 22) & 0x2000) !== 0 &&
    data.includes("BetterNCMPluginMain\0");
}

export function validReadingAsset(name, raw) {
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    return false;
  }
  if (!value || typeof value !== "object") return false;
  if (name === "assets/jmdict/readings.json") {
    const readings = Object.values(value);
    return !Array.isArray(value) && readings.length > 0 &&
      readings.every((reading) => typeof reading === "string" && reading.length > 0);
  }
  if (!Array.isArray(value) || value.length !== 3) return false;
  const [characters, phrases, count] = value;
  if (!characters || typeof characters !== "object" || Array.isArray(characters) ||
      Object.keys(characters).length === 0 || typeof phrases !== "string" ||
      !Number.isSafeInteger(count) || count <= 0 || !phrases.endsWith("\n")) return false;
  let lines = 0;
  for (let start = 0; start < phrases.length;) {
    const end = phrases.indexOf("\n", start);
    const tab = phrases.indexOf("\t", start);
    if (tab <= start || tab + 1 >= end) return false;
    lines++;
    start = end + 1;
  }
  return lines === count;
}

if (import.meta.main) main();

function main() {
  const args = process.argv.slice(2);
  const option = (name) => {
    const i = args.indexOf(name);
    return i === -1 ? undefined : args[i + 1];
  };

  const manifest = JSON.parse(readFileSync(join(ROOT, "manifest.json"), "utf8"));
  const dll = option("--dll") ?? "dist/backend.dll";
  const out = resolve(ROOT, option("--out") ?? `dist/kashiyomi-${manifest.version}.plugin`);

  // [path inside the package, path in the repo]
  const FILES = [
    ["manifest.json", "manifest.json"],
    [manifest.injects.Main[0].file, "dist/main.js"],
    [manifest.native_plugin, dll],
    ["LICENSE", "LICENSE"],
    ["THIRD_PARTY_NOTICES.md", "THIRD_PARTY_NOTICES.md"],
    ["assets/sudachi/char.def", "assets/sudachi/char.def"],
    ["assets/sudachi/rewrite.def", "assets/sudachi/rewrite.def"],
    ["assets/sudachi/sudachi.json", "assets/sudachi/sudachi.json"],
    ["assets/sudachi/unk.def", "assets/sudachi/unk.def"],
    ["assets/pinyin/complete.json", "assets/pinyin/complete.json"],
    ["assets/jmdict/readings.json", "assets/jmdict/readings.json"],
  ];

  const problems = [];
  const entries = [];
  for (const [name, source] of FILES) {
    const path = resolve(ROOT, source);
    if (!existsSync(path)) {
      problems.push(`missing ${source}`);
      continue;
    }
    const data = readFileSync(path);
    if (name.endsWith(".js")) {
      const text = data.toString("utf8");
      for (const what of findBundleLeaks(text)) problems.push(`${source} contains ${what}`);
    }
    if (name === manifest.native_plugin && !isBetterNcmDll(data)) problems.push(`${source} is not a Windows x64 BetterNCM DLL`);
    if ((name === "assets/pinyin/complete.json" || name === "assets/jmdict/readings.json") &&
        !validReadingAsset(name, data.toString("utf8"))) problems.push(`${source} is not a valid reading asset`);
    entries.push({ name, data });
  }
  if (problems.length > 0) {
    for (const p of problems) console.error(p);
    process.exit(1);
  }

  // Plain zip writer: deflate, no extras. Fixed timestamp so the same inputs give the same file.
  const DOS_TIME = 0;
  const DOS_DATE = (2020 - 1980) << 9 | 1 << 5 | 1;
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, "utf8");
    const packed = deflateRawSync(data, { level: 9 });
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, packed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += local.length + nameBuf.length + packed.length;
  }
  const centralSize = centrals.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);

  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, Buffer.concat([...locals, ...centrals, end]));
  console.log(`${out}: ${entries.length} files`);
}
