// Kana classification and conversion.

const KATAKANA_START = 0x30a1;
const KATAKANA_END = 0x30f6;
const KATA_TO_HIRA_OFFSET = 0x60;

/** ー and anything that isn't kana pass through. */
export function kataToHira(text: string): string {
  let out = "";
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    out += code >= KATAKANA_START && code <= KATAKANA_END
      ? String.fromCodePoint(code - KATA_TO_HIRA_OFFSET)
      : ch;
  }
  return out;
}

const HIRAGANA_START = 0x3041;
const HIRAGANA_END = 0x3096;

/** ー and anything that isn't kana pass through. */
export function hiraToKata(text: string): string {
  let out = "";
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    out += code >= HIRAGANA_START && code <= HIRAGANA_END
      ? String.fromCodePoint(code + KATA_TO_HIRA_OFFSET)
      : ch;
  }
  return out;
}

export const KANA_CHAR = /[ぁ-ゖァ-ヺーゝゞヽヾ]/u;
export const KANA_ONLY = /^[ぁ-ゖァ-ヺーゝゞヽヾ]+$/u;

/** Han ideographs plus the marks that behave like kanji inside words. */
export const HAN_CHAR = /[\p{Script=Han}々〆ヵヶ]/u;

const HIRAGANA_CHAR = /[ぁ-ゖ]/u;
const KATAKANA_CHAR = /[ァ-ヺ]/u;

export function hasKana(text: string): boolean {
  return KANA_CHAR.test(text);
}

/**
 * Older or stylized lyrics write okurigana in katakana (夜ニ紛レ), which the analyzer can't parse.
 * Conversion is 1:1, so offsets still match the screen. Only whole lines with no hiragana count;
 * otherwise the katakana is just vocabulary (ハイカラ).
 */
export function usesKatakanaOkurigana(text: string): boolean {
  return HAN_CHAR.test(text) && KATAKANA_CHAR.test(text) && !HIRAGANA_CHAR.test(text);
}

export function hasHan(text: string): boolean {
  return HAN_CHAR.test(text);
}
