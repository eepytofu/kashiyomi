// Per-line CJK routing: Japanese readings, pinyin, or nothing. Han-only lines are ambiguous, so
// the song's context helps; a line that itself looks Chinese still wins.

import { hasChineseOnlyGlyphs, hasJapaneseOnlyGlyphs } from "./hanForms.ts";
import { projectReadingHints } from "./hints.ts";
import { HAN_CHAR, KANA_CHAR, hasHan, hasKana } from "./kana.ts";
import { toLatinPunctuation } from "./latinPunctuation.ts";
import { romanizeMandarin, type PinyinOptions } from "./pinyin.ts";
import { kanaToRomaji } from "./romaji.ts";

export type CjkDocumentBranch = "japanese" | "chinese" | undefined;
export type CjkLineRoute = "japanese" | "chinese" | "mixed" | undefined;

export type CjkDocumentContext = {
  readonly branch: CjkDocumentBranch;
  /**
   * The song pairs kana-bearing Japanese lines with long kana-free Han lines,
   * so those Han lines are Chinese rather than kanji-only Japanese.
   */
  readonly bilingual: boolean;
  /**
   * The player is showing Chinese translations for at least some lines, which
   * makes their presence per line meaningful evidence.
   */
  readonly hasTranslations: boolean;
};

/**
 * Whether the player shows a Chinese translation under this particular line.
 */
export type LineTranslationState = "translated" | "untranslated" | "unknown";

// Characters that are ordinary Chinese function words and essentially never
// appear in Japanese lyric text.
const CHINESE_MARKERS = new Set(
  [..."的是你她们們这這么麼怎吗嗎呢吧让讓给说說个咱您哪嘛很什也"],
);

// Dropped 給: it's also everyday Japanese (給料, 供給), and NetEase serves simplified 给 anyway.
// Re-add only if a captured song uses 給 as the verb.

// Chinese word patterns whose characters are individually ambiguous but whose
// pairing is not.
const CHINESE_BIGRAMS = [
  "我不", "不要", "不想", "不是", "不会", "不能", "我的", "你的", "他的", "她的",
  "我们", "我們", "你们", "你們", "他们", "他們", "一个", "一個", "这个", "這個",
  "那个", "那個", "什么", "什麼", "怎么", "怎麼", "因为", "因為", "所以", "可以",
  "已经", "已經", "还是", "還是", "就是", "没有", "沒有", "知道", "时候",
  "如果", "但是", "只是", "还有", "還有", "多少", "为了", "為了", "一起", "起来",
  "起來", "出来", "下去", "过去", "现在",
];

// Dropped 時候/過去/現在/出來: each is also a normal Japanese word, and NetEase serves the simplified
// forms, which stay.

/**
 * Japanese lines almost always have kana, so this many kana-free Han characters in a row is likely
 * Chinese. Only used once the song already looks bilingual: a Japanese song can still contain
 * 天上天下唯我独尊.
 */
const HAN_RUN_CHINESE_LENGTH = 5;

/**
 * Normalize a line before any script test. Halfwidth katakana (ｱﾏﾂｷﾂﾈ) lives
 * in a different code range from normal kana, so without this a line written
 * that way reads as having no kana at all and gets routed as Chinese.
 */
export function normalizeForDetection(line: string): string {
  return line.normalize("NFKC");
}

/** NFKC, then drop accepted reading hints. Their kana is markup, not the line's script. */
function textForScript(rawLine: string): string {
  return projectReadingHints(normalizeForDetection(rawLine)).displayText;
}

function hanCount(line: string): number {
  let count = 0;
  for (const ch of line) {
    if (HAN_CHAR.test(ch)) count += 1;
  }
  return count;
}

/**
 * Vocabulary signal: Chinese function words or word patterns. Reliable on
 * modern lyrics, but classical or literary lines (無可奈何花落去) contain
 * none, which is why the document context matters too.
 */
function hasChineseVocabulary(rawLine: string): boolean {
  const line = normalizeForDetection(rawLine);
  for (const ch of line) {
    if (CHINESE_MARKERS.has(ch)) return true;
  }
  const compact = line.replace(/\s+/gu, "");
  return CHINESE_BIGRAMS.some((bigram) => compact.includes(bigram));
}

/**
 * Positive evidence that a kana-free line is Chinese. Glyph forms catch literary lines with no
 * function words. Vocabulary catches Chinese typed with Japanese forms (継続 for 继续).
 */
function looksChinese(line: string): boolean {
  return hasChineseVocabulary(line) || hasChineseOnlyGlyphs(line);
}

/**
 * Classify the whole song. Chinese needs at least twice as many Han-only lines as kana lines, so a
 * small Japanese island can't flip it.
 */
export function resolveDocumentBranch(lines: readonly string[]): CjkDocumentBranch {
  return resolveDocumentContext(lines).branch;
}

export function resolveDocumentContext(
  lines: readonly string[],
  translationStates: readonly LineTranslationState[] = [],
): CjkDocumentContext {
  // Composition: how much of the song is kana-bearing versus kana-free. A
  // repeated chorus really is more of the document, so this counts every
  // occurrence.
  let kanaLines = 0;
  let hanOnlyLines = 0;
  for (const line of lines) {
    const text = textForScript(line);
    if (hasKana(text)) kanaLines += 1;
    else if (hasHan(text)) hanOnlyLines += 1;
  }

  // Evidence of a *second language* is counted over distinct lines instead. A
  // chorus line repeated four times is one piece of evidence, not four.
  // Counting repeats let 千本桜's chorus make the song look bilingual.
  let distinctKanaLines = 0;
  let longHanOnlyLines = 0;
  let chineseEvidenceLines = 0;
  for (const rawLine of new Set(lines)) {
    const line = textForScript(rawLine);
    if (hasKana(line)) {
      distinctKanaLines += 1;
      continue;
    }
    if (!hasHan(line)) continue;
    const chinese = looksChinese(line);
    if (chinese) chineseEvidenceLines += 1;
    // A line showing Japanese orthography is evidence of a Japanese song, not
    // of a second language, so it must not count unless it also carries
    // positive Chinese evidence.
    if (
      chinese ||
      (!hasJapaneseOnlyGlyphs(line) && hanCount(line) >= HAN_RUN_CHINESE_LENGTH)
    ) {
      longHanOnlyLines += 1;
    }
  }

  let branch: CjkDocumentBranch;
  if (kanaLines === 0 && hanOnlyLines === 0) branch = undefined;
  else if (hanOnlyLines >= kanaLines * 2) branch = "chinese";
  else if (kanaLines >= 1) branch = "japanese";
  else branch = "chinese";

  // A second language has to show itself. Missing Japanese spelling isn't proof of Chinese (千本桜
  // is all four-kanji compounds), so require one line with real Chinese evidence plus a pattern
  // of kana-free lines.
  const bilingual =
    distinctKanaLines >= 2 && chineseEvidenceLines >= 1 && longHanOnlyLines >= 2;
  const hasTranslations = translationStates.some((state) => state === "translated");
  return { branch, bilingual, hasTranslations };
}

/**
 * Route one line, strongest evidence first. NetEase's translation (译) beats glyph guesses because
 * it's the player's own call per line.
 */
export function resolveLineRoute(
  rawLine: string,
  doc: CjkDocumentBranch | CjkDocumentContext,
  translation: LineTranslationState = "unknown",
): CjkLineRoute {
  const context: CjkDocumentContext =
    typeof doc === "object" && doc !== null
      ? doc
      : { branch: doc, bilingual: false, hasTranslations: false };
  // Accepted reading hints are markup, so their kana doesn't count. 如果天(そら) is rejected as a
  // chant, so its kana does count.
  const line = textForScript(rawLine);
  const kana = hasKana(line);
  const han = hasHan(line);
  if (!kana && !han) return undefined;
  // A Chinese song sometimes ends a Mandarin line with one short kana loan
  // (すみません). That is not a Japanese sentence: the Han is read as
  // Mandarin and the kana as romaji. Kana between Han, a second kana run,
  // or as much kana as Han is still a Japanese line.
  if (kana && han && context.branch === "chinese" && isEdgeKanaLoan(line)) return "mixed";
  if (kana) return "japanese";
  // If NCM is translating this song, whether this line got a translation beats any glyph guess.
  if (context.hasTranslations && translation === "translated") return "japanese";
  if (context.hasTranslations && translation === "untranslated") return "chinese";
  if (looksChinese(line)) return "chinese";
  if (hasJapaneseOnlyGlyphs(line)) return "japanese";
  if (context.bilingual && hanCount(line) >= HAN_RUN_CHINESE_LENGTH) return "chinese";
  return context.branch ?? "chinese";
}

/**
 * True when the only kana is one run at the start or the end, and there is
 * less of it than Han. Spaces and punctuation do not break the run. Han does.
 */
function isEdgeKanaLoan(line: string): boolean {
  let kanaCount = 0;
  let hanCount = 0;
  let kanaRuns = 0;
  let inKanaRun = false;
  let first: "han" | "kana" | undefined;
  let last: "han" | "kana" | undefined;
  for (const ch of line) {
    if (KANA_CHAR.test(ch)) {
      kanaCount += 1;
      if (!inKanaRun) kanaRuns += 1;
      inKanaRun = true;
      first ??= "kana";
      last = "kana";
    } else if (HAN_CHAR.test(ch)) {
      hanCount += 1;
      inKanaRun = false;
      first ??= "han";
      last = "han";
    }
  }
  if (kanaCount === 0 || hanCount === 0) return false;
  const kanaIsInternal = first === "han" && last === "han";
  return kanaRuns === 1 && !kanaIsInternal && kanaCount < hanCount;
}

// While an opener is still uncommitted, the text inside it stays with the
// opener. A closed latin aside (OK) belongs to the Han around it. An opener
// whose next word is kana belongs to that kana, so the pair is not reversed.
const OPENING_BRACKET = /[（(「『【《〈〔〖［\[]/u;
const CLOSING_BRACKET = /[）)」』】》〉〕〗］\]]/u;

function hasUncommittedOpener(text: string): boolean {
  for (const ch of text) if (OPENING_BRACKET.test(ch)) return true;
  return false;
}

function bracketDepth(text: string): number {
  let depth = 0;
  for (const ch of text) {
    if (OPENING_BRACKET.test(ch)) depth += 1;
    else if (CLOSING_BRACKET.test(ch)) depth -= 1;
  }
  return depth;
}

function interiorScript(text: string): "han" | "kana" | "other" {
  let han = false;
  let kana = false;
  for (const ch of text) {
    if (HAN_CHAR.test(ch)) han = true;
    else if (KANA_CHAR.test(ch)) kana = true;
  }
  if (han && !kana) return "han";
  if (kana && !han) return "kana";
  return "other";
}

/**
 * The reading row for a mixed line: Mandarin for each Han run, romaji for
 * each kana run. Leading punctuation is kept, and each bracket stays with
 * the run it belongs to. Accepted reading hints are removed first.
 */
export function projectMixedLineReading(text: string, options: PinyinOptions): string {
  const line = textForScript(text);
  const parts: string[] = [];
  let kind: "han" | "kana" | undefined;
  let run = "";
  // An uncommitted opener and the text inside it, or leading non-script text.
  let pending = "";
  const flush = (): void => {
    const script = kind;
    const value = run.trim();
    kind = undefined;
    run = "";
    if (script === undefined || value === "") return;
    const reading = script === "han" ? romanizeMandarin(value, options) : kanaToRomaji(value);
    const trimmed = reading.trim();
    if (trimmed !== "") parts.push(trimmed);
  };
  for (const ch of line) {
    if (OPENING_BRACKET.test(ch)) {
      pending += ch;
      continue;
    }
    if (CLOSING_BRACKET.test(ch) || (!HAN_CHAR.test(ch) && !KANA_CHAR.test(ch))) {
      // The closer and the latin inside an open pair stay with the opener.
      if (kind === undefined || hasUncommittedOpener(pending)) pending += ch;
      else run += ch;
      continue;
    }
    const script = HAN_CHAR.test(ch) ? "han" : "kana";
    // A finished latin aside belongs to the run before it, not the next script.
    const closedAside =
      hasUncommittedOpener(pending) &&
      bracketDepth(pending) === 0 &&
      interiorScript(pending) !== script;
    if (closedAside && kind !== undefined && kind !== script) {
      run += pending;
      pending = "";
    }
    if (kind !== script) {
      flush();
      kind = script;
      run = pending;
      pending = "";
    } else if (pending !== "") {
      run += pending;
      pending = "";
    }
    run += ch;
  }
  if (kind !== undefined && hasUncommittedOpener(pending)) {
    run += pending;
    pending = "";
  }
  flush();
  const tail = pending.trim();
  if (tail !== "") {
    const literal = toLatinPunctuation(tail);
    if (literal !== "") parts.push(literal);
  }
  return parts.join(" ");
}
