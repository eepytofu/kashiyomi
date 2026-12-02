// Mandarin pinyin via pinyin-pro. The default dictionary gets common words
// wrong (诗行 is shī háng), so the host registers the complete one before romanizing.

import { OutputFormat, segment } from "pinyin-pro";
import { toLatinPunctuation } from "./latinPunctuation.ts";

export type PinyinOptions = {
  /** Tone marks (shī háng) vs bare syllables (shi hang). */
  readonly tones: boolean;
  /**
   * Join syllables that belong to one segmented word (měiyè) instead of
   * spacing every syllable (měi yè).
   */
  readonly joinWords: boolean;
};

/**
 * Romanize a Mandarin line. Non-Han runs (Latin, digits, punctuation) pass
 * through as-is; a space separates every output token.
 */
export function romanizeMandarin(text: string, options: PinyinOptions): string {
  const groups = segment(text, {
    format: OutputFormat.AllArray,
    nonZh: "consecutive",
    toneType: options.tones ? "symbol" : "none",
    // Show the pronounced tones of 一 and 不 for singing.
    toneSandhi: true,
  });
  const parts: string[] = [];
  let preceding = "";
  for (let index = 0; index < groups.length; index++) {
    const group = groups[index]!;
    const read = group.map((entry) => entry.result.trim()).filter((piece) => piece !== "");
    if (read.length === 0) continue;
    const pieces = reReadHeteronym(group, read, preceding, groups[index + 1]);
    preceding = (preceding + group.map((entry) => entry.origin).join("")).slice(-2);
    if (options.joinWords && group.every((entry) => HAN.test(entry.origin))) {
      parts.push(joinOneWord(pieces));
    } else {
      parts.push(...pieces);
    }
  }
  return toLatinPunctuation(parts.join(" "));
}

const HAN = /\p{Script=Han}/u;

type SegmentEntry = { readonly origin?: string; readonly result: string };

/** 应 standing on its own reads yīng, the modal "ought to / surely", not yìng. */
function readModalAsLevelTone(
  pieces: readonly string[],
  next: readonly SegmentEntry[] | undefined,
): readonly string[] {
  if (pieces[0] !== "yìng") return pieces;
  const following = firstChar(next);
  if (!HAN.test(following) || ASPECT_MARKERS.has(following)) return pieces;
  return ["yīng"];
}

/** A lone 只 reads zhǐ "only", not zhī, the classifier. */
function readLoneZhiAsOnly(
  pieces: readonly string[],
  preceding: string,
  next: readonly SegmentEntry[] | undefined,
): readonly string[] {
  if (pieces[0] !== "zhī") return pieces;
  if (!HAN.test(firstChar(next)) || CLASSIFIER_INTRO.test(preceding)) return pieces;
  return ["zhǐ"];
}

const CLASSIFIER_INTRO = /(?:[0-9０-９零〇一二三四五六七八九十百千万萬亿億两兩几幾这這那每某半多数數]|多少)$/u;

function firstChar(group: readonly SegmentEntry[] | undefined): string {
  return [...(group?.[0]?.origin ?? "")][0] ?? "";
}

/** Re-read a heteronym whose single-character fallback is wrong for this text. */
function reReadHeteronym(
  group: readonly SegmentEntry[],
  pieces: readonly string[],
  preceding: string,
  next: readonly SegmentEntry[] | undefined,
): readonly string[] {
  if (group.length !== 1) return pieces;
  const char = group[0]?.origin ?? "";
  if (char === "应") return readModalAsLevelTone(pieces, next);
  if (char === "只") return readLoneZhiAsOnly(pieces, preceding, next);
  return pieces;
}

/** 道 joins the aspect markers: it is the classical quotative, 应道 "answered". */
const ASPECT_MARKERS = new Set(["了", "着", "过", "道"]);

function joinOneWord(pieces: readonly string[]): string {
  // GB/T 16159 separates inner a/e/o syllables (Xī’ān). Length alone
  // doesn't show where an idiom has an internal word boundary.
  return pieces.map((piece, index) =>
    index > 0 && /^[aeo]/u.test(piece.normalize("NFD")) ? `'${piece}` : piece,
  ).join("");
}
