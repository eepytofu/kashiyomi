import { acTree, type Match } from "pinyin-pro/dist/esm/common/segmentit/index.mjs";
import { addDict } from "pinyin-pro";

type Dict = Record<string, string | [string] | [string, number] | [string, number, string]>;

const COMPLETE = "kashiyomi-complete";
const NORMAL_PRIORITY = 1;
const DICT_PROBABILITY = 2e-8;
const DICT_GAPS: Dict = {
  应和: ["yìng hè", 3e-10],
  只应: ["zhǐ yīng", 3e-10],
  只影: ["zhī yǐng", 3e-10],
};
let registered = false;

/** Keep the complete phrase table as data; the library still chooses and reads the words. */
export function registerCompleteDict(dict: Dict): void {
  if (registered) return;
  const characters: Dict = Object.create(null);
  let maxLength = 0;
  for (const word in dict) {
    maxLength = Math.max(maxLength, word.length);
    if (word.length === 1 || (word.length === 2 && word.codePointAt(0)! > 0xffff)) {
      characters[word] = dict[word]!;
    }
  }
  // Single-character entries also set the library's fallback readings.
  addDict(characters, { name: COMPLETE, dict1: "replace" });
  addDict(DICT_GAPS, { name: "kashiyomi-gaps" });

  // The pinned library's lookup is separate from its segmentation and tone rules.
  // Find complete-dictionary hits for this line without building a second trie.
  const match = acTree.match.bind(acTree);
  acTree.match = (text, surname, chars = [...text]) =>
    matchComplete(dict, maxLength, chars, match(text, surname, chars));
  registered = true;
}

function matchComplete(dict: Dict, maxLength: number, chars: string[], base: Match[]): Match[] {
  const matches = new Map(base.map((hit) => [hit.index * chars.length + hit.length - 1, hit]));
  for (let end = 0; end < chars.length; end++) {
    let word = "";
    for (let start = end; start >= 0; start--) {
      word = chars[start]! + word;
      if (word.length > maxLength) break;
      const entry = dict[word];
      if (entry === undefined || !Object.prototype.hasOwnProperty.call(dict, word)) continue;
      const length = end - start + 1;
      const key = start * chars.length + length - 1;
      const current = matches.get(key);
      const [pinyin, weight, pos] = typeof entry === "string" ? [entry, undefined, undefined] : entry;
      const probability = weight ?? DICT_PROBABILITY * length * length;
      if (current && (current.priority > NORMAL_PRIORITY || current.probability > probability)) continue;
      matches.set(key, { zh: word, pinyin, probability, length, priority: NORMAL_PRIORITY, index: start, pos });
    }
  }
  // The segmenter consumes matches in end order, longest first at each end.
  return [...matches.values()].sort((a, b) =>
    (a.index + a.length) - (b.index + b.length) || b.length - a.length);
}
