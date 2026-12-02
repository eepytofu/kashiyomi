// Stage a complete development plugin before swapping it into BetterNCM.
import { cp, mkdir, mkdtemp, open, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const repo = path.resolve(import.meta.dirname, "..");
const betterncm = process.env.BETTERNCM_DIR ?? "C:/betterncm";
const target = path.resolve(process.argv[2] ?? path.join(betterncm, "plugins_dev", "Kashiyomi"));
const parent = path.dirname(target);
if (target === parent) throw new Error("Choose a plugin directory, not a drive root.");

const slash = (file) => path.join(repo, file).replaceAll("\\", "/");
const devPaths = {
  dictDir: slash("assets/dict"),
  resourceDir: slash("assets/sudachi"),
  pinyinDictPath: slash("assets/pinyin/complete.json"),
  jmdictPath: slash("assets/jmdict/readings.json"),
};

// A loaded Windows DLL may be readable but not writable. Don't touch the
// working install until it is possible to replace the native half as well.
try {
  const dll = await open(path.join(target, "backend.dll"), "r+");
  await dll.close();
} catch (error) {
  if (error.code !== "ENOENT") {
    throw new Error("Cannot replace backend.dll. Quit NetEase Cloud Music before installing.", { cause: error });
  }
}

await mkdir(parent, { recursive: true });
const stagingRoot = path.dirname(parent);
const stage = await mkdtemp(path.join(stagingRoot, ".kashiyomi-install-"));
if (path.dirname(path.resolve(stage)) !== stagingRoot) throw new Error("Unexpected staging directory");
const next = path.join(stage, "next");
const previous = path.join(stage, "previous");
let keepPrevious = false;
try {
  await mkdir(next);
  await cp(path.join(repo, "native/target/release/kashiyomi_backend.dll"), path.join(next, "backend.dll"));
  await cp(path.join(repo, "dist/main.js"), path.join(next, "main.js"));
  await cp(path.join(repo, "manifest.json"), path.join(next, "manifest.json"));
  await cp(path.join(repo, "assets/sudachi"), path.join(next, "assets/sudachi"), { recursive: true });
  await writeFile(path.join(next, "dev-paths.json"), JSON.stringify(devPaths, null, 2));

  try {
    await rename(target, previous);
    keepPrevious = true;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  try {
    await rename(next, target);
  } catch (error) {
    if (keepPrevious) {
      await rename(previous, target).catch((cause) => {
        throw new Error(`Could not restore the previous plugin from ${previous}`, { cause });
      });
      keepPrevious = false;
    }
    throw error;
  }
  keepPrevious = false;
} finally {
  if (!keepPrevious) await rm(stage, { recursive: true, force: true });
}
console.log(`Installed to ${target}. Restart NetEase Cloud Music to load the DLL.`);
