// Lazy loader for the complete pinyin dictionary. The dictionary is a JSON
// exported from @pinyin-pro/data at build time; it stays out of the main
// bundle and is read from disk only when a Chinese line first appears.

import { registerCompleteDict } from "../engine/pinyinLexicon.ts";
import { log } from "./log.ts";

let loading: Promise<void> | undefined;

export function loadPinyinDictionary(pinyinDictPath: string): Promise<void> {
  loading ??= (async () => {
    try {
      const raw = await betterncm.fs.readFileText(pinyinDictPath);
      registerCompleteDict(JSON.parse(raw));
      log.info("pinyin complete dictionary loaded");
    } catch (err) {
      log.warn("pinyin complete dictionary failed to load; using built-in dictionary", err);
    }
  })();
  return loading;
}
