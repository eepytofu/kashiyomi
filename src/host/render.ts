// DOM rendering for annotated lyric lines. The line element's text is
// replaced with ruby markup; reading rows (romaji or pinyin) are appended as
// small sublines inside the same element so they scroll with the line.

import { panelLang } from "./i18n.ts";
import type { JapaneseLineAnnotation } from "../engine/japaneseAnnotation.ts";

export const MARK_ATTR = "data-kashiyomi";
/**
 * The untouched lyric text a line was annotated from. Kanji repair rewrites
 * the visible text, so without remembering the source we would later read our
 * own repaired output back out of the DOM and treat it as the original.
 */
export const SRC_ATTR = "data-kashiyomi-src";
export const ROW_CLASS = "kashiyomi-row";

// Ideographic space included: lyrics use U+3000 for phrase breaks far more
// often than an ASCII space.
const SPACE_CHAR = /[\s　]/u;

export function renderJapaneseLine(
  el: HTMLElement,
  displayText: string,
  annotation: JapaneseLineAnnotation,
  options: { furigana: boolean; romaji: boolean },
): void {
  el.textContent = "";
  el.setAttribute("lang", "ja");
  let cursor = 0;
  if (options.furigana) {
    for (const segment of annotation.furigana) {
      if (segment.start > cursor) {
        el.appendChild(document.createTextNode(displayText.slice(cursor, segment.start)));
      }
      const ruby = document.createElement("ruby");
      const classes = ["kashiyomi-ruby"];
      if (segment.origin === "authored") classes.push("kashiyomi-authored");
      // Wide readings only collide across a space, so the clearance goes only on the sides that
      // face a space.
      if (SPACE_CHAR.test(displayText[segment.start - 1] ?? "")) classes.push("kashiyomi-ruby-gap-start");
      if (SPACE_CHAR.test(displayText[segment.end] ?? "")) classes.push("kashiyomi-ruby-gap-end");
      ruby.className = classes.join(" ");
      ruby.appendChild(document.createTextNode(displayText.slice(segment.start, segment.end)));
      const rt = document.createElement("rt");
      rt.textContent = segment.reading;
      ruby.appendChild(rt);
      el.appendChild(ruby);
      cursor = segment.end;
    }
  }
  if (cursor < displayText.length) {
    el.appendChild(document.createTextNode(displayText.slice(cursor)));
  }
  if (options.romaji && annotation.romaji !== "") {
    el.appendChild(romajiRow(annotation));
  }
}

// Authored (source-provided) readings color their romaji too, matching the
// amber furigana, so both derived layers show the same provenance.
function romajiRow(annotation: JapaneseLineAnnotation): HTMLElement {
  const row = document.createElement("div");
  row.className = ROW_CLASS;
  if (!annotation.romajiSegments.some((segment) => segment.origin === "authored")) {
    row.textContent = annotation.romaji;
    return row;
  }
  for (const segment of annotation.romajiSegments) {
    if (segment.origin === "authored") {
      const span = document.createElement("span");
      span.className = "kashiyomi-authored-romaji";
      span.textContent = segment.text;
      row.appendChild(span);
    } else {
      row.appendChild(document.createTextNode(segment.text));
    }
  }
  return row;
}

/** Say why a Japanese line has no reading, in the place the reading would be. */
export function renderNoticeRow(el: HTMLElement, message: string): void {
  const row = document.createElement("div");
  row.className = `${ROW_CLASS} kashiyomi-notice`;
  // Panel language, not the song's: this row is the plugin talking. Untagged, it would get the
  // reading-row font and render Chinese in a Japanese face.
  row.setAttribute("lang", panelLang() === "zh" ? "zh" : "en");
  row.textContent = message;
  el.appendChild(row);
}

export function renderPinyinRow(el: HTMLElement, pinyinText: string): void {
  el.setAttribute("lang", "zh");
  el.appendChild(readingRow(pinyinText));
}

function readingRow(text: string): HTMLElement {
  const row = document.createElement("div");
  row.className = ROW_CLASS;
  row.textContent = text;
  return row;
}

