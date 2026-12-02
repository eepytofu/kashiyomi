import { HAN_CHAR, hiraToKata } from "./kana.ts";
import type { AnalyzerToken } from "./tokens.ts";

/** Surface → its single JMdict reading, from the exported table. */
export type JmdictReadings = Readonly<Record<string, string>>;

/**
 * Fill readings the analyzer abstained on, returning a new token stream.
 * Ranges and surfaces are untouched, so the result still satisfies
 * `assertAnalyzerTokens` against the same text.
 */
export function applyJmdictReadings(
  tokens: readonly AnalyzerToken[],
  readings: JmdictReadings,
): AnalyzerToken[] {
  return tokens.map((token) => {
    // Kana-only surfaces have nothing to look up: the reading is the surface.
    if (token.readingKana !== "" || !HAN_CHAR.test(token.surface)) return token;
    const found = Object.prototype.hasOwnProperty.call(readings, token.surface)
      ? readings[token.surface]
      : undefined;
    if (found === undefined) return token;
    return { ...token, readingKana: hiraToKata(found) };
  });
}
