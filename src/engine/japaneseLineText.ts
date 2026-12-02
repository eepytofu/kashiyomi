// Turning a Japanese lyric line into the two strings the rest of the pipeline
// needs: what the user sees, and what the analyzer is given.

import { repairJapaneseHan } from "./hanRepair.ts";
import { maskHintBrackets, projectReadingHints, type ReadingHint } from "./readingHints.ts";
import { kataToHira, usesKatakanaOkurigana } from "./kana.ts";

export type JapaneseLineTextOptions = {
  /** Rewrite Chinese glyph forms back to Japanese ones (梦见 → 夢見). */
  hanRepair: boolean;
  /** Consume authored readings: 天（そら） displays as 天 and reads そら. */
  readingHints: boolean;
};

export type PreparedJapaneseLine = {
  /** What goes on screen, after repair and hint removal. */
  displayText: string;
  /** Same length as displayText, adjusted so the analyzer can parse it. */
  analysisText: string;
  /** Authored readings to place, empty when the setting is off. */
  hints: readonly ReadingHint[];
};

export function prepareJapaneseLine(
  source: string,
  options: JapaneseLineTextOptions,
): PreparedJapaneseLine {
  // Repair always runs for analysis; the setting only picks what's shown. Otherwise turning it
  // off hands the analyzer 梦见てる and the line loses its furigana. It's 1:1, so offsets still
  // line up.
  const repaired = repairJapaneseHan(source);
  const shown = options.hanRepair ? repaired : source;

  // Hints on: the bracketed reading leaves the line and becomes the furigana. Hints off: the
  // line stays exactly as NetEase serves it.
  const display = options.readingHints ? projectReadingHints(shown) : { displayText: shown, hints: [] };
  // Bracket placement is unchanged by Han repair. Blanking keeps offsets when hints are off.
  const unbracketed = !options.readingHints
    ? maskHintBrackets(repaired)
    : repaired === shown ? display.displayText : projectReadingHints(repaired).displayText;

  // Katakana-okurigana lines (夜ニ紛レ) are analyzed as hiragana; the conversion
  // is one character to one, so offsets still match what is displayed.
  const analysisText = usesKatakanaOkurigana(unbracketed)
    ? kataToHira(unbracketed)
    : unbracketed;

  return { ...display, analysisText };
}
