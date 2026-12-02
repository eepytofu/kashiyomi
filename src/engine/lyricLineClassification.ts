// Keep sung text by default. Shape-only credits need a confirmed role in the same block.

import type { LineTranslationState } from "./lyricLanguage.ts";
import { creditedSingers, hasCreditShape, isCopyrightNotice, isCreditAnchor, isPartMarkerLine } from "./lyricMetadata.ts";

export type LineKind = "lyric" | "credit" | "marker" | "notice";
export type LyricLineInput = {
  text: string;
  translation: LineTranslationState;
};

export function classifyLyricLines(lines: readonly LyricLineInput[]): LineKind[] {
  const singers = creditedSingers(lines);
  const kinds: LineKind[] = [];
  const candidates: number[] = [];
  let anchored = false;

  function endBlock(): void {
    if (anchored) {
      for (const index of candidates) kinds[index] = "credit";
    }
    candidates.length = 0;
    anchored = false;
  }

  for (const [index, { text, translation }] of lines.entries()) {
    if (isCopyrightNotice(text)) {
      endBlock();
      kinds.push("notice");
    } else if (isPartMarkerLine(text, singers)) {
      kinds.push("marker");
    } else if (isCreditAnchor(text)) {
      anchored = true;
      kinds.push("credit");
    } else {
      kinds.push("lyric");
      if (translation !== "translated" && hasCreditShape(text)) candidates.push(index);
      else endBlock();
    }
  }
  endBlock();
  return kinds;
}
