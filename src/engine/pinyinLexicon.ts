import { acTree, type Match } from "pinyin-pro/dist/esm/common/segmentit/index.mjs";
import { addDict } from "pinyin-pro";

type Entry = string | [string] | [string, number] | [string, number, string];
type Dict = Record<string, Entry>;
export type PackedPinyin = [characters: Dict, phrases: string, count: number];

const NORMAL_PRIORITY = 1;
const DICT_PROBABILITY = 2e-8;
const HASH_SEED = 2166136261;
const DICT_GAPS: Dict = {
  应和: ["yìng hè", 3e-10],
  只应: ["zhǐ yīng", 3e-10],
  只影: ["zhī yǐng", 3e-10],
};
let registered = false;

/** Store the phrase data in one string, without a JS object and array per entry. */
export function packPinyin(dict: Dict): PackedPinyin {
  const characters: Dict = Object.create(null);
  const phrases: string[] = [];
  for (const [word, entry] of Object.entries(dict)) {
    if ([...word].length === 1) {
      characters[word] = entry;
    } else {
      const fields = typeof entry === "string" ? [word, entry] : [word, ...entry];
      if (fields.some((field) => typeof field === "string" && /[\t\r\n]/u.test(field))) {
        throw new Error("unexpected separator in pinyin dictionary entry");
      }
      phrases.push(fields.join("\t"));
    }
  }
  return [characters, phrases.length === 0 ? "" : phrases.join("\n") + "\n", phrases.length];
}

export function registerCompleteDict([characters, phrases, count]: PackedPinyin): void {
  if (registered) return;
  const index = new PhraseIndex(phrases, count);
  addDict(characters, { name: "kashiyomi-complete", dict1: "replace" });
  addDict(DICT_GAPS, { name: "kashiyomi-gaps" });

  // Keep Pinyin Pro's segmentation and tone rules; replace only phrase lookup.
  const match = acTree.match.bind(acTree);
  acTree.match = (text, surname, chars = [...text]) =>
    mergeMatches(index, chars, match(text, surname, chars));
  registered = true;
}

function hashWord(text: string, start: number, end: number, hash = HASH_SEED): number {
  for (let i = end - 1; i >= start; i--) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  }
  return hash;
}

class PhraseIndex {
  private readonly slots: Uint32Array;
  private readonly text: string;
  readonly maxLength: number;

  constructor(text: string, count: number) {
    // Zero is an empty slot. Other entries are offsets into the text plus one.
    if (!Number.isSafeInteger(count) || count < 0 || count > text.length) {
      throw new Error("invalid pinyin phrase count");
    }
    this.text = text;
    this.slots = new Uint32Array(2 ** Math.ceil(Math.log2(Math.max(1, count * 1.5))));
    const mask = this.slots.length - 1;
    let maxLength = 0;
    let seen = 0;
    for (let start = 0; start < text.length;) {
      const end = text.indexOf("\n", start);
      const wordEnd = text.indexOf("\t", start);
      if (end < 0 || wordEnd < start || wordEnd >= end || seen >= count) {
        throw new Error("invalid pinyin phrase table");
      }
      maxLength = Math.max(maxLength, wordEnd - start);
      let slot = hashWord(text, start, wordEnd) & mask;
      while (this.slots[slot]) slot = (slot + 1) & mask;
      this.slots[slot] = start + 1;
      start = end + 1;
      seen++;
    }
    if (seen !== count) throw new Error("incomplete pinyin phrase table");
    this.maxLength = maxLength;
  }

  match(word: string, hash: number, start: number, length: number): Match | undefined {
    const mask = this.slots.length - 1;
    for (let slot = hash & mask; this.slots[slot]; slot = (slot + 1) & mask) {
      const offset = this.slots[slot]! - 1;
      const wordEnd = offset + word.length;
      if (this.text[wordEnd] !== "\t" || !this.text.startsWith(word, offset)) continue;
      const end = this.text.indexOf("\n", wordEnd);
      const [pinyin, weight, pos] = this.text.slice(wordEnd + 1, end).split("\t");
      return {
        zh: word, pinyin: pinyin!, pos,
        probability: weight === undefined ? DICT_PROBABILITY * length * length : Number(weight),
        length, priority: NORMAL_PRIORITY, index: start,
      };
    }
    return undefined;
  }
}

function mergeMatches(index: PhraseIndex, chars: string[], base: Match[]): Match[] {
  const matches: Match[] = [];
  let baseIndex = base.length - 1;
  // Pinyin Pro yields matches by end position, longest first for a shared end.
  // Walk both lists backwards to merge them without sorting or a Map.
  for (let end = chars.length; end > 0; end--) {
    let word = "";
    let hash = HASH_SEED;
    for (let start = end - 1; start >= 0; start--) {
      const char = chars[start]!;
      word = char + word;
      if (word.length > index.maxLength) break;
      hash = hashWord(char, 0, char.length, hash);
      const current = base[baseIndex];
      const same = current?.index === start && current.index + current.length === end;
      const phrase = start === end - 1 ? undefined : index.match(word, hash, start, end - start);
      if (same) {
        baseIndex--;
        matches.push(phrase && current.priority === NORMAL_PRIORITY && current.probability <= phrase.probability
          ? phrase : current);
      } else if (phrase) {
        matches.push(phrase);
      }
    }
    while (baseIndex >= 0 && base[baseIndex]!.index + base[baseIndex]!.length === end) {
      matches.push(base[baseIndex--]!);
    }
  }
  return matches.reverse();
}
