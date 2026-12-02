// A lexical reading layer over the analyzer's output.

import { HAN_CHAR, hiraToKata } from "./kana.ts";
import type { AnalyzerToken } from "./tokens.ts";

/** Surface → its single JMdict reading. Built by the export tool. */
export type JmdictReadings = {
  readonly get: (surface: string) => string | undefined;
};

/** Keep the parsed table rather than making a second index for the same data. */
export function jmdictReadings(map: Readonly<Record<string, string>>): JmdictReadings {
  return {
    get: (surface) => Object.prototype.hasOwnProperty.call(map, surface) ? map[surface] : undefined,
  };
}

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
    const found = readings.get(token.surface);
    if (found === undefined) return token;
    return { ...token, readingKana: hiraToKata(found) };
  });
}
