// The AI translation lane: one request per song, and the rows it produces.

import { shouldDisplayTranslation } from "../engine/aiTranslation.ts";
import { detectCjkFontLanguage, cjkFontLanguageForTarget } from "../engine/cjkFontLanguage.ts";
import { readTrackMeta } from "./lyricDom.ts";
import { ROW_CLASS } from "./render.ts";
import { getSettings } from "./settings.ts";
import { translateSong, translationConfigured } from "./translator.ts";
import { log } from "./log.ts";

export type OriginalLine = { el: HTMLElement; text: string };

const REQUEST_TIMEOUT_MS = 60_000;
type SongTranslation = {
  key: string;
  controller?: AbortController;
  rows?: readonly string[];
};
let current: SongTranslation | undefined;

/** Forget the current song's translation state (call when AI settings change). */
export function resetTranslation(): void {
  current?.controller?.abort();
  current = undefined;
}

export function stopPendingTranslation(): void {
  // Keep the current song handled so clearing storage doesn't send it again.
  current?.controller?.abort();
}

function attachTranslationRows(originals: readonly OriginalLine[], rows: readonly string[] | undefined): void {
  // The row sits inside the lyric <p>, so without its own lang it inherits the lyric's script
  // (a Chinese translation would appear in a Japanese font). Tag from what came back; the
  // target setting is only a fallback.
  const targetFallback = cjkFontLanguageForTarget(getSettings().aiTargetLang);
  for (const [index, { el }] of originals.entries()) {
    const translated = rows?.[index];
    const existing = el.querySelector(".kashiyomi-tx");
    if (!translated) {
      existing?.remove();
      continue;
    }
    if (existing?.textContent === translated) continue;
    // The row is shown even when NCM is displaying its own 译 for this line.
    const row = document.createElement("div");
    row.className = `${ROW_CLASS} kashiyomi-tx`;
    row.textContent = translated;
    // Undefined for a translation with no Han at all, which is left untagged so
    // it takes the reading-row font like every other Latin row.
    const lang = detectCjkFontLanguage(translated, targetFallback);
    if (lang !== undefined) row.setAttribute("lang", lang);
    if (existing) existing.replaceWith(row);
    else el.appendChild(row);
  }
}

/**
 * Attach whatever has already been translated, and start a request for the
 * song if one is warranted. `onTranslated` runs when new output arrives, so
 * the caller can rescan and attach it.
 */
export function maybeTranslate(
  originals: readonly OriginalLine[],
  onTranslated: () => void,
): (() => void) | undefined {
  const settings = getSettings();
  if (!settings.aiAutoTranslate || !translationConfigured() || originals.length < 2) {
    if (current) {
      resetTranslation();
      attachTranslationRows(originals, undefined);
    }
    return undefined;
  }
  const texts = originals.map((entry) => entry.text);
  const meta = readTrackMeta();
  const key = JSON.stringify([meta.title, meta.artist, texts]);
  if (current?.key !== key) {
    resetTranslation();
    const controller = new AbortController();
    const request: SongTranslation = { key, controller };
    current = request;
    attachTranslationRows(originals, undefined);
    const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    void translateSong(texts, meta, controller.signal).then((translated) => {
      if (!translated || controller.signal.aborted || current !== request) return;
      request.rows = translated.map((target, index) => shouldDisplayTranslation(texts[index]!, target) ? target : "");
      log.info(`translation ready for ${request.rows.filter(Boolean).length} lines`);
      onTranslated();
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) log.warn("translation failed", error);
    }).finally(() => {
      window.clearTimeout(timeout);
      request.controller = undefined;
    });
  }
  const song = current;
  return () => {
    if (current === song) attachTranslationRows(originals, song.rows);
  };
}
