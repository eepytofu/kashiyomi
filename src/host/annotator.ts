// Watches NCM's lyric DOM and annotates lines in place: classify each line,
// route it to Japanese or Chinese, then hand it to the matching renderer.
// Everything that knows NCM's markup lives in lyricDom.ts.

import {
  projectMixedLineReading,
  resolveDocumentContext,
  resolveLineRoute,
  type LineTranslationState,
} from "../engine/cjk.ts";
import { annotateJapaneseLine, type JapaneseLineAnnotation } from "../engine/japanese.ts";
import { applyJmdictReadings, type JmdictReadings } from "../engine/jmdictReadings.ts";
import { applyHeteronymDefaults } from "../engine/japaneseHeteronyms.ts";
import {
  applyReadingOverrides,
  parseReadingOverrides,
} from "../engine/readingOverrides.ts";
import { ensureJmdictReadings } from "./jmdictDict.ts";
import { projectReadingHints } from "../engine/hints.ts";
import { romanizeMandarin } from "../engine/pinyin.ts";
import { hasHan, hasKana } from "../engine/kana.ts";
import { classifyLines, type ClassifiableLine } from "../engine/lineKinds.ts";
import { prepareJapaneseLine, type PreparedJapaneseLine } from "../engine/lineText.ts";
import { nativeAnalyze } from "./native.ts";
import { dictionaryAvailable } from "./dictionary.ts";
import { t } from "./i18n.ts";
import { ensurePinyinDict } from "./pinyinDict.ts";
import { ROW_CLASS, renderJapaneseLine, renderNoticeRow, renderPinyinRow } from "./render.ts";
import {
  applyScriptFont,
  clearAnnotations,
  findLineElements,
  isAnnotatedFrom,
  isOriginalLyricElement,
  lyricsChanged,
  markAnnotated,
  sourceText,
  translationStateFor,
} from "./lyricDom.ts";
import { cachedAnnotation, rememberAnnotation } from "./analysisCache.ts";
import { maybeTranslate, resetTranslation, type OriginalLine } from "./translationLane.ts";
import { getSettings } from "./settings.ts";
import { log } from "./log.ts";
import type { AssetPaths } from "./paths.ts";

let assetPaths: AssetPaths | undefined;
let observer: MutationObserver | undefined;
let scanTimer: number | undefined;
let scanning = false;
let revision = 0;
let pendingRetry: number | undefined;

export function startAnnotator(paths: AssetPaths): void {
  assetPaths = paths;
  observer?.disconnect();
  observer = new MutationObserver((records) => {
    if (lyricsChanged(records)) scheduleScan();
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  scheduleScan();
  log.info("annotator started");
}

export function rescan(): void {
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

type PendingLine = { el: HTMLElement; original: string; translation: LineTranslationState };

async function scan(started: number): Promise<void> {
  const settings = getSettings();
  const elements = findLineElements();
  if (elements.length === 0) return;

  // First pass collects the lyric elements. What each line *is* cannot be
  // decided yet: classifyLines needs the whole song, because two of its
  // signals are document-level.
  const scanned: (ClassifiableLine & { el: HTMLElement })[] = [];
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
    scanned.push({ el, text, translation: translationStateFor(el) });
  }

  const kinds = classifyLines(scanned);

  const pending: PendingLine[] = [];
  // Lines we will not annotate but must still give a font to. They cannot be
  // labelled here: the document branch is the fallback for a line with no
  // script of its own, and it is not known until `allTexts` below is complete.
  const unrouted: OriginalLine[] = [];
  const allTexts: string[] = [];
  const translationStates: LineTranslationState[] = [];
  const originals: OriginalLine[] = [];
  for (const [index, line] of scanned.entries()) {
    const { el, text } = line;
    const kind = kinds[index]!;
    // Markers and rights notices are never annotated, whatever the credits
    // setting says. A credit answers "who made this"; these two answer nothing
    // and have nothing to read.
    if (kind === "marker" || kind === "notice") {
      if (!isAnnotatedFrom(el, text)) unrouted.push({ el, text });
      continue;
    }
    if (kind === "lyric") {
      allTexts.push(text);
      originals.push({ el, text });
      translationStates.push(line.translation);
    } else if (!settings.annotateCredits) {
      if (!isAnnotatedFrom(el, text)) unrouted.push({ el, text });
      continue;
    }
    if (isAnnotatedFrom(el, text)) continue;
    pending.push({ el, original: text, translation: line.translation });
  }

  if (pending.length === 0 && unrouted.length === 0) {
    maybeTranslate(originals, scheduleScan);
    observer?.takeRecords();
    return;
  }

  const docContext = resolveDocumentContext(allTexts, translationStates);
  log.debug(
    `scan: ${pending.length} new lines, document branch: ${docContext.branch ?? "none"}` +
      (docContext.bilingual ? " (bilingual)" : ""),
  );

  const japanese: PendingLine[] = [];
  const chinese: PendingLine[] = [];
  const mixed: PendingLine[] = [];
  const other: PendingLine[] = [];
  for (const line of pending) {
    const route = resolveLineRoute(line.original, docContext, line.translation);
    if (route === "japanese") japanese.push(line);
    else if (route === "mixed") mixed.push(line);
    else if (route === "chinese" && hasHan(line.original)) chinese.push(line);
    else other.push(line);
  }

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
  const mixedEnabled = settings.pinyin || japaneseEnabled;
  const loadJmdict = japanese.length > 0 && japaneseEnabled && dictionaryAvailable();
  const loadPinyin = (chinese.length > 0 && settings.pinyin) || (mixed.length > 0 && mixedEnabled);
  const [jmdict] = await Promise.all([
    assetPaths && loadJmdict ? ensureJmdictReadings(assetPaths.jmdictPath) : undefined,
    assetPaths && loadPinyin ? ensurePinyinDict(assetPaths.pinyinDictPath) : undefined,
  ]);
  // NetEase can replace or recycle the lines while a dictionary is loading.
  const records = observer?.takeRecords();
  if (records && lyricsChanged(records)) scheduleScan();
  if (revision !== started) return;

  for (const line of unrouted) {
    applyScriptFont(line.el, line.text, docContext.branch);
    markAnnotated(line.el, line.text);
  }
  for (const { el, original } of other) {
    if (docContext.branch === "japanese") el.setAttribute("lang", "ja");
    else if (docContext.branch === "chinese") el.setAttribute("lang", "zh");
    markAnnotated(el, original);
  }
  renderMandarin(chinese, settings.pinyin, romanizeMandarin, settings);
  renderMandarin(mixed, mixedEnabled, projectMixedLineReading, settings);
  let complete = true;
  if (japaneseEnabled && japanese.length > 0) {
    complete = annotateJapanese(japanese, jmdict, settings);
  } else {
    for (const line of japanese) {
      line.el.setAttribute("lang", "ja");
      markAnnotated(line.el, line.original);
    }
  }
  if (complete) maybeTranslate(originals, scheduleScan);
  // The synchronous writes above are ours, not new lyrics to scan.
  observer?.takeRecords();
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
): boolean {

  // Check that a dictionary is installed before asking the analyzer: with none, analyze reports
  // "pending" forever and the notice never shows.
  if (!dictionaryAvailable()) {
    for (const line of lines) {
      // Kanji repair needs no dictionary, so still apply it. Hints stay in the line: with no
      // ruby to move them into, the author's reading would just disappear.
      const repaired = prepareJapaneseLine(line.original, {
        hanRepair: settings.hanRepair,
        readingHints: false,
      }).displayText;
      renderJapaneseLine(
        line.el,
        repaired,
        { furigana: [], romaji: "", romajiSegments: [] },
        { furigana: false, romaji: false },
      );
      markAnnotated(line.el, line.original, repaired);
    }
    // After the loop: `renderJapaneseLine` clears the element, so a notice added earlier would
    // be wiped.
    const first = lines[0];
    if (first && settings.lyricDictNotice) renderNoticeRow(first.el, t("dictNoticeMissing"));
    return true;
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
  if (work.size === 0) return true;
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
    return false;
  }
  if (result.kind === "unavailable") {
    log.warn("native analyzer unavailable", result.error ?? "");
    // A dictionary is on disk but the backend can't serve it. Stay quiet on the page instead of
    // blaming a dictionary that's there.
    for (const entry of pendingAnalysis) {
      for (const line of entry.lines) {
        line.el.setAttribute("lang", "ja");
        markAnnotated(line.el, line.original);
      }
    }
    return true;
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
    const corrected = applyHeteronymDefaults(filled);
    const tokens = applyReadingOverrides(corrected, overrides);
    try {
      const annotation = annotateJapaneseLine(analysisText, tokens, hints);
      rememberAnnotation(occurrences[0]!.original, { displayText, annotation });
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
  return true;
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
