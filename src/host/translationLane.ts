// The song translation lane: visibility-gated, settled per song, one request per
// track, and standalone NCM-matched translation rows.

import {
  isSongAlreadyInTargetLanguage,
  shouldDisplayTranslation,
} from "../engine/aiTranslation.ts";
import { cjkFontLanguageForTarget, detectCjkFontLanguage } from "../engine/cjkFontLanguage.ts";
import { isLyricsPageVisible, readTrackMeta } from "./lyricDom.ts";
import { log } from "./log.ts";
import { getSettings } from "./settings.ts";
import {
  lookupCachedSongTranslation,
  translateSong,
  translationConfigured,
} from "./translator.ts";

export type OriginalLine = { el: HTMLElement; text: string };

export const TX_ROW_CLASS = "kashiyomi-tx";

/** Wait for NCM's lyrics DOM and track header to settle before sending an API call. */
const DEFAULT_SETTLE_MS = 350;
let settleMs = DEFAULT_SETTLE_MS;

export type SongTranslationStatus = "pending" | "ready" | "skipped" | "failed";

type SongTranslation = {
  /** Keyed on the lyric lines alone so late header/meta commits never re-trigger or abort. */
  key: string;
  status: SongTranslationStatus;
  settleTimer?: number;
  controller?: AbortController;
  rows?: readonly string[];
  lastError?: string;
};

let current: SongTranslation | undefined;

/** Allow tests to run without real-time settle waits. */
export function setTranslationSettleMsForTests(ms: number): void {
  settleMs = ms;
}

/** Forget the current song's translation state (call when translation settings change). */
export function resetTranslation(): void {
  if (current?.settleTimer !== undefined) {
    window.clearTimeout(current.settleTimer);
  }
  current?.controller?.abort();
  current = undefined;
}

/** Cancel an in-flight request without retrying the same song automatically. */
export function stopPendingTranslation(): void {
  if (!current) return;
  if (current.settleTimer !== undefined) {
    window.clearTimeout(current.settleTimer);
    current.settleTimer = undefined;
  }
  current.controller?.abort();
  current.controller = undefined;
  if (current.status === "pending") {
    current.status = "skipped";
  }
}

/** Allow a failed song to retry cleanly (e.g. on Re-annotate). */
export function clearFailedTranslation(): void {
  if (current?.status === "failed") {
    resetTranslation();
  }
}

export function translationLaneStatus(): {
  readonly status: SongTranslationStatus | "idle";
  readonly lastError?: string;
} {
  if (!current) return { status: "idle" };
  return { status: current.status, lastError: current.lastError };
}

function attachTranslationRows(
  originals: readonly OriginalLine[],
  rows: readonly string[] | undefined,
): void {
  // The row sits inside the lyric <p>, so without its own lang it inherits the lyric's script
  // (a Chinese translation would appear in a Japanese font). Tag from what came back; the
  // target setting is only a fallback.
  const targetFallback = cjkFontLanguageForTarget(getSettings().translation.targetLang);
  for (const [index, { el }] of originals.entries()) {
    const translated = rows?.[index];
    const existing = el.querySelector(`.${TX_ROW_CLASS}`);
    if (!translated) {
      existing?.remove();
      continue;
    }
    if (existing?.textContent === translated) continue;
    const row = document.createElement("div");
    row.className = TX_ROW_CLASS;
    row.textContent = translated;
    const lang = detectCjkFontLanguage(translated, targetFallback);
    if (lang !== undefined) row.setAttribute("lang", lang);
    if (existing) existing.replaceWith(row);
    else el.appendChild(row);
  }
}

function applyTranslatedRows(
  request: SongTranslation,
  texts: readonly string[],
  translated: readonly string[],
  onTranslated: () => void,
): void {
  request.rows = translated.map((target, index) =>
    shouldDisplayTranslation(texts[index]!, target) ? target : "",
  );
  request.status = "ready";
  request.lastError = undefined;
  onTranslated();
}

/**
 * Attach whatever has already been translated, and start a settled request for
 * the song if the lyrics page is actually visible. `onTranslated` runs when new
 * output arrives, so the caller can rescan and attach it.
 */
export function maybeTranslate(
  originals: readonly OriginalLine[],
  onTranslated: () => void,
): (() => void) | undefined {
  const tSettings = getSettings().translation;
  if (!tSettings.enabled || !translationConfigured(tSettings) || originals.length < 2) {
    if (current) {
      resetTranslation();
      attachTranslationRows(originals, undefined);
    }
    return undefined;
  }

  const texts = originals.map((entry) => entry.text);
  const key = JSON.stringify(texts);

  // Never fire network requests while NCM's lyrics container is hidden offscreen.
  if (!isLyricsPageVisible()) {
    if (current && current.key !== key) {
      resetTranslation();
    }
    if (current?.key === key && current.rows) {
      const song = current;
      return () => {
        if (current === song) attachTranslationRows(originals, song.rows);
      };
    }
    return undefined;
  }

  if (current?.key !== key) {
    resetTranslation();
    const request: SongTranslation = { key, status: "pending" };
    current = request;
    attachTranslationRows(originals, undefined);

    if (isSongAlreadyInTargetLanguage(texts, tSettings.targetLang)) {
      request.status = "skipped";
      log.debug(`translation skipped: lyrics already in ${tSettings.targetLang}`);
      return undefined;
    }

    const startNetworkTranslation = (): void => {
      if (current !== request || request.status !== "pending") return;
      if (!isLyricsPageVisible()) {
        // Lyrics closed during the settle window; drop pending state so opening again translates.
        resetTranslation();
        return;
      }
      const latestSettings = getSettings().translation;
      if (!latestSettings.enabled || !translationConfigured(latestSettings)) {
        resetTranslation();
        return;
      }
      const meta = readTrackMeta();
      const controller = new AbortController();
      request.controller = controller;
      const timeoutMs = latestSettings.timeoutSeconds * 1000;
      let timedOut = false;
      const timeout = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);

      void translateSong(texts, meta, controller.signal)
        .then((outcome) => {
          if (current !== request) return;
          if (timedOut) {
            request.status = "failed";
            request.lastError = `timed out after ${latestSettings.timeoutSeconds}s`;
            log.warn(`translation timed out after ${latestSettings.timeoutSeconds}s`);
            return;
          }
          if (outcome.ok) {
            applyTranslatedRows(request, texts, outcome.lines, onTranslated);
            log.info(
              `translation ready for ${request.rows!.filter(Boolean).length} lines` +
                (outcome.fromCache ? " (cached)" : ""),
            );
            return;
          }
          if (!outcome.aborted) {
            request.status = "failed";
            request.lastError = outcome.error?.message ?? "translation failed";
            log.warn(`translation failed (${outcome.error?.kind ?? "unknown"}): ${request.lastError}`);
          }
        })
        .catch((error: unknown) => {
          if (current !== request) return;
          if (timedOut) {
            request.status = "failed";
            request.lastError = `timed out after ${latestSettings.timeoutSeconds}s`;
            log.warn(`translation timed out after ${latestSettings.timeoutSeconds}s`);
            return;
          }
          if (!controller.signal.aborted) {
            request.status = "failed";
            request.lastError = error instanceof Error ? error.message : String(error);
            log.warn("translation failed", error);
          }
        })
        .finally(() => {
          window.clearTimeout(timeout);
          request.controller = undefined;
        });
    };

    // Check IndexedDB right away so cached songs render with zero settle delay;
    // uncached songs wait for NCM's track header to settle before making an API call.
    const initialMeta = readTrackMeta();
    void lookupCachedSongTranslation(texts, initialMeta).then((cached) => {
      if (current !== request || request.status !== "pending") return;
      if (cached) {
        applyTranslatedRows(request, texts, cached, onTranslated);
        log.debug("translation cache hit");
        return;
      }
      if (settleMs <= 0) {
        startNetworkTranslation();
      } else {
        request.settleTimer = window.setTimeout(() => {
          request.settleTimer = undefined;
          startNetworkTranslation();
        }, settleMs);
      }
    });
  }

  const song = current;
  return () => {
    if (current === song) attachTranslationRows(originals, song.rows);
  };
}
