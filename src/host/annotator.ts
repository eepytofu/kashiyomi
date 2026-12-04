// Watches NCM's lyric DOM and annotates lines in place: classify each line,
// route it to Japanese or Chinese, then hand it to the matching renderer.
// Everything that knows NCM's markup lives in lyricDom.ts.

import {
  romanizeMixedLine,
  detectSongLanguage,
  detectLineLanguage,
} from "../engine/lyricLanguage.ts";
import { annotateJapaneseLine, type JapaneseLineAnnotation } from "../engine/japaneseAnnotation.ts";
import { applyJmdictReadings, type JmdictReadings } from "../engine/jmdictReadings.ts";
import { correctInterrogativeReading } from "../engine/interrogativeReading.ts";
import {
  applyReadingOverrides,
  parseReadingOverrides,
} from "../engine/readingOverrides.ts";
import { loadJmdictReadings } from "./loadJmdictReadings.ts";
import { projectReadingHints } from "../engine/readingHints.ts";
import { repairJapaneseHan } from "../engine/hanRepair.ts";
import { romanizeMandarin } from "../engine/pinyin.ts";
import { hasHan, hasKana } from "../engine/kana.ts";
import { classifyLyricLines, type LyricLineInput } from "../engine/lyricLineClassification.ts";
import { prepareJapaneseLine, type PreparedJapaneseLine } from "../engine/japaneseLineText.ts";
import { nativeAnalyze } from "./nativeClient.ts";
import { dictionaryAvailable } from "./dictionary.ts";
import { t } from "./i18n.ts";
import { loadPinyinDictionary } from "./loadPinyinDictionary.ts";
import { ROW_CLASS, renderJapaneseLine, renderNoticeRow, renderPinyinRow } from "./render.ts";
import {
  applyScriptFont,
  clearAnnotation,
  clearAnnotations,
  findLineElements,
  isAnnotatedFrom,
  isOriginalLyricElement,
  lyricsChanged,
  markAnnotated,
  sourceText,
  providerTranslationHint,
  watchLyricsVisibility,
} from "./lyricDom.ts";
import { cachedAnnotation, cacheAnnotation } from "./annotationCache.ts";
import { clearFailedTranslation, maybeTranslate, resetTranslation } from "./translationLane.ts";
import { getSettings } from "./settings.ts";
import { log } from "./log.ts";
import type { AssetPaths } from "./assetPaths.ts";

let assetPaths: AssetPaths | undefined;
let observer: MutationObserver | undefined;
let stopWatchingVisibility: (() => void) | undefined;
let scanTimer: number | undefined;
let scanning = false;
let revision = 0;
let pendingRetry: number | undefined;
const renderedRoute = new WeakMap<HTMLElement, string>();

export function startAnnotator(paths: AssetPaths): void {
  assetPaths = paths;
  observer?.disconnect();
  stopWatchingVisibility?.();
  observer = new MutationObserver((records) => {
    if (lyricsChanged(records)) scheduleScan();
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  stopWatchingVisibility = watchLyricsVisibility(scheduleScan);
  scheduleScan();
  log.info("annotator started");
}

export function rescan(): void {
  clearFailedTranslation();
  clearAnnotations();
  observer?.takeRecords();
  scheduleScan();
}

export function rescanTranslation(): void {
  resetTranslation();
  for (const row of document.querySelectorAll(".kashiyomi-tx")) row.remove();
  scheduleScan();
}

function scheduleScan(): void {
  revision++;
  if (!scanning && scanTimer === undefined) {
    scanTimer = window.setTimeout(runScan, 50);
  }
}

async function runScan(): Promise<void> {
  scanTimer = undefined;
  scanning = true;
  const started = revision;
  try {
    await scan(started);
  } catch (error) {
    log.warn("lyric scan failed", error);
  } finally {
    scanning = false;
    if (started !== revision) scheduleScan();
  }
}

// Sudachi rejects inputs over ~48KB; a lyric line should never be near that,
// so anything huge is a sign of something else going wrong.
const MAX_LINE_CHARS = 800;

// Readiness uses the same original lines as the annotation pass, not provider rows.
export function lyricState(): { key: string; lines: number; complete: boolean } {
  const lines = findLineElements().filter(isOriginalLyricElement)
    .map((el) => ({ el, text: sourceText(el) }))
    .filter(({ text }) => text !== "" && text.length <= MAX_LINE_CHARS);
  return {
    key: JSON.stringify(lines.map(({ text }) => text)),
    lines: lines.length,
    complete: lines.length > 0 && lines.every(({ el, text }) => isAnnotatedFrom(el, text)),
  };
}

type PendingLine = { el: HTMLElement; original: string };

async function scan(started: number): Promise<void> {
  const settings = getSettings();
  const elements = findLineElements();
  if (elements.length === 0) {
    resetTranslation();
    return;
  }

  // First pass collects the lyric elements. What each line *is* cannot be
  // decided yet: classifyLyricLines needs the whole song, because two of its
  // signals are document-level.
  const scanned: (LyricLineInput & { el: HTMLElement })[] = [];
  for (const el of elements) {
    // 译 and 音 rows aren't the lyric, but Chinese ones still get lang=zh so the Chinese font
    // reaches them.
    if (!isOriginalLyricElement(el)) {
      const siblingText = (el.textContent ?? "").trim();
      if (hasHan(siblingText) && !hasKana(siblingText)) el.setAttribute("lang", "zh");
      continue;
    }
    const text = sourceText(el);
    if (text === "" || text.length > MAX_LINE_CHARS) continue;
    scanned.push({ el, text, translation: providerTranslationHint(el) });
  }

  const kinds = classifyLyricLines(scanned);

  const originals = scanned.filter((_, index) => kinds[index] === "lyric");
  const docContext = detectSongLanguage(originals.map((line) => line.text));
  const unrouted: PendingLine[] = [];
  const japanese: PendingLine[] = [];
  const chinese: PendingLine[] = [];
  const mixed: PendingLine[] = [];
  const pending = new Map<PendingLine, string>();
  for (const [index, { el, text, translation }] of scanned.entries()) {
    const kind = kinds[index]!;
    const enabled = kind === "lyric" || (kind === "credit" && settings.annotateCredits);
    const route = enabled ? detectLineLanguage(text, docContext, translation) : undefined;
    const key = route ?? `font:${docContext.primaryLanguage ?? ""}`;
    if (renderedRoute.get(el) === key && isAnnotatedFrom(el, text)) continue;
    const line = { el, original: text };
    pending.set(line, key);
    if (route === "japanese") japanese.push(line);
    else if (route === "mixed") mixed.push(line);
    else if (route === "chinese") chinese.push(line);
    else unrouted.push(line);
  }

  const paintTranslation = maybeTranslate(originals, scheduleScan);
  if (pending.size === 0) {
    paintTranslation?.();
    observer?.takeRecords();
    return;
  }

  log.debug(`scan: ${pending.size} changed lines, song language: ${docContext.primaryLanguage ?? "none"}`);
  // Han-only lines routed to Japanese are the cases most likely to be wrong,
  // so name them in the log to make misrouting diagnosable.
  if (settings.debug) {
    const hanOnlyJapanese = japanese
      .map((line) => line.original)
      .filter((original) => !hasKana(original));
    if (hanOnlyJapanese.length > 0) {
      log.debug(`han-only lines routed japanese: ${JSON.stringify(hanOnlyJapanese)}`);
    }
    if (chinese.length > 0) {
      log.debug(`lines routed chinese: ${JSON.stringify(chinese.map((l) => l.original))}`);
    }
    if (mixed.length > 0) {
      log.debug(`lines routed mixed: ${JSON.stringify(mixed.map((l) => l.original))}`);
    }
  }

  const japaneseEnabled = settings.furigana || settings.romaji;
  const loadJmdict = japanese.length > 0 && japaneseEnabled && dictionaryAvailable();
  const loadPinyin = settings.pinyin && (chinese.length > 0 || mixed.length > 0);
  // Switching songs can remove old AI rows above. Those mutations are ours.
  observer?.takeRecords();
  const [jmdict] = await Promise.all([
    assetPaths && loadJmdict ? loadJmdictReadings(assetPaths.jmdictPath) : undefined,
    assetPaths && loadPinyin ? loadPinyinDictionary(assetPaths.pinyinDictPath) : undefined,
  ]);
  // NetEase can replace or recycle the lines while a dictionary is loading.
  const records = observer?.takeRecords();
  if (records && lyricsChanged(records)) scheduleScan();
  if (revision !== started) return;

  for (const [line, key] of pending) {
    clearAnnotation(line.el);
    renderedRoute.set(line.el, key);
  }
  for (const { el, original } of unrouted) {
    applyScriptFont(el, original, docContext.primaryLanguage);
    markAnnotated(el, original);
  }
  renderMandarin(chinese, settings.pinyin, romanizeMandarin, settings);
  renderMandarin(
    mixed,
    settings.pinyin || settings.romaji,
    (line, options) => romanizeMixedLine(line, { ...options, pinyin: settings.pinyin, romaji: settings.romaji }),
    settings,
  );
  if (japaneseEnabled && japanese.length > 0) {
    annotateJapanese(japanese, jmdict, settings);
  } else {
    renderJapaneseWithoutReadings(japanese, settings);
  }
  paintTranslation?.();
  // The synchronous writes above are ours, not new lyrics to scan.
  observer?.takeRecords();
}

function renderJapaneseWithoutReadings(
  lines: readonly PendingLine[],
  settings: ReturnType<typeof getSettings>,
  notice?: string,
): void {
  for (const [index, { el, original }] of lines.entries()) {
    const display = settings.hanRepair ? repairJapaneseHan(original) : original;
    el.setAttribute("lang", "ja");
    if (display !== original) el.textContent = display;
    if (index === 0 && notice) renderNoticeRow(el, notice);
    markAnnotated(el, original, display);
  }
}

function renderMandarin(
  lines: readonly PendingLine[],
  enabled: boolean,
  read: typeof romanizeMandarin,
  settings: ReturnType<typeof getSettings>,
): void {
  const options = { tones: settings.pinyinTones, joinWords: settings.pinyinJoinWords };
  for (const { el, original } of lines) {
    el.setAttribute("lang", "zh");
    if (!enabled) {
      markAnnotated(el, original);
      continue;
    }
    const stripped = projectReadingHints(original).displayText;
    const shown = settings.readingHints ? stripped : original;
    if (shown !== original) el.textContent = shown;
    const reading = read(stripped, options);
    for (const row of el.querySelectorAll(`.${ROW_CLASS}`)) row.remove();
    if (reading !== "") renderPinyinRow(el, reading);
    markAnnotated(el, original, shown);
  }
}

function annotateJapanese(
  lines: readonly PendingLine[],
  jmdict: JmdictReadings | undefined,
  settings: ReturnType<typeof getSettings>,
): void {

  // Check that a dictionary is installed before asking the analyzer: with none, analyze reports
  // "pending" forever and the notice never shows.
  if (!dictionaryAvailable()) {
    renderJapaneseWithoutReadings(lines, settings, settings.lyricDictNotice ? t("dictNoticeMissing") : undefined);
    return;
  }

  // A repeated chorus needs only one annotation, including its authored hints.
  const work = new Map<string, PreparedJapaneseLine & { lines: PendingLine[] }>();
  for (const line of lines) {
    const hit = cachedAnnotation(line.original);
    if (hit) {
      applyAnnotation(line, hit.displayText, hit.annotation, settings);
      continue;
    }
    const existing = work.get(line.original);
    if (existing) existing.lines.push(line);
    else work.set(line.original, { ...prepareJapaneseLine(line.original, settings), lines: [line] });
  }
  if (work.size === 0) return;
  const pendingAnalysis = [...work.values()];
  const result = nativeAnalyze(pendingAnalysis.map((entry) => entry.analysisText));
  if (result.kind === "pending") {
    // A dictionary that is installed and still mapping does finish, so this
    // retry is now only ever waiting for something real.
    log.debug("analyzer still loading; retrying soon");
    if (pendingRetry === undefined) {
      pendingRetry = window.setTimeout(() => {
        pendingRetry = undefined;
        scheduleScan();
      }, 1500);
    }
    return;
  }
  if (result.kind === "unavailable") {
    log.warn("native analyzer unavailable", result.error ?? "");
    // A dictionary is on disk but the backend can't serve it. Stay quiet on the page instead of
    // blaming a dictionary that's there.
    renderJapaneseWithoutReadings(pendingAnalysis.flatMap((entry) => entry.lines), settings);
    return;
  }
  log.debug(`analyzed ${pendingAnalysis.length} distinct lines`);
  // Parsed once per batch; it's the same string for every line.
  const overrides = parseReadingOverrides(settings.readingOverrides);
  for (let i = 0; i < pendingAnalysis.length; i++) {
    const { lines: occurrences, displayText, analysisText, hints } = pendingAnalysis[i]!;
    const raw = result.lines[i] ?? [];
    // JMdict only fills blanks, then the user's list overrides everything. Authored hints still
    // win later, in annotateJapaneseLine.
    const filled = jmdict ? applyJmdictReadings(raw, jmdict) : raw;
    const corrected = correctInterrogativeReading(filled);
    const tokens = applyReadingOverrides(corrected, overrides);
    try {
      const annotation = annotateJapaneseLine(analysisText, tokens, hints);
      cacheAnnotation(occurrences[0]!.original, { displayText, annotation });
      for (const line of occurrences) applyAnnotation(line, displayText, annotation, settings);
    } catch (err) {
      // Fail closed: tokens did not match the text; leave the line alone.
      log.debug("annotation failed for line, leaving as-is", displayText, err);
      for (const line of occurrences) {
        line.el.setAttribute("lang", "ja");
        markAnnotated(line.el, line.original);
      }
    }
  }
}

function applyAnnotation(
  line: PendingLine,
  displayText: string,
  annotation: JapaneseLineAnnotation,
  settings: ReturnType<typeof getSettings>,
): void {
  renderJapaneseLine(line.el, displayText, annotation, {
    furigana: settings.furigana,
    romaji: settings.romaji,
  });
  // renderedText(el) recovers displayText, so mark with that; the source is kept for routing on
  // later scans.
  markAnnotated(line.el, line.original, displayText);
}
