// Whole-song AI translation: prompt construction and strict response parsing.

import { hasChineseOnlyGlyphs } from "./hanForms.ts";
import { hasHan, hasKana } from "./kana.ts";
import { detectSongLanguage } from "./lyricLanguage.ts";
import { resolveGoogleTargetCode } from "./translationLanguages.ts";

export type TranslationMeta = {
  readonly title?: string;
  readonly artist?: string;
};

export type TranslationPrompt = {
  readonly system: string;
  readonly user: string;
};

/** Max length of a sanitized title or artist sent as prompt context. */
export const SONG_CONTEXT_MAX = 120;

/**
 * Strip control characters, newlines and quotes, collapse space, and cap
 * length so metadata stays on its own prompt lines.
 */
export function sanitizeSongContext(value: string | undefined): string {
  const cleaned = (value ?? "")
    .replace(/[\u0000-\u001F\u007F\u0080-\u009F"\u201C\u201D\u2018\u2019\u300C\u300D\u300E\u300F']+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  return Array.from(cleaned).slice(0, SONG_CONTEXT_MAX).join("");
}

export type TranslationPromptOptions = {
  /** When false, title and artist are omitted. Default is to include them. */
  readonly includeSongContext?: boolean;
};

export function buildTranslationPrompt(
  lines: readonly string[],
  targetLang: string,
  meta: TranslationMeta = {},
  customInstructions = "",
  options: TranslationPromptOptions = {},
): TranslationPrompt {
  const custom = customInstructions.trim();
  const include = options.includeSongContext !== false;
  const title = include ? sanitizeSongContext(meta.title) : "";
  const artist = include ? sanitizeSongContext(meta.artist) : "";
  const hasContext = title !== "" || artist !== "";
  const system = [
    `You are an expert song lyric translator. Translate the lyrics into ${targetLang}.`,
    "",
    "Style guidelines:",
    "- Keep the emotional register, imagery, and poetic voice of the original; prefer natural phrasing over literal word order.",
    "- Interjections, vocalizations, and onomatopoeia (la la la, ah, woah) stay natural; keep them rather than translating them literally.",
    "- Proper names and words already in the target language stay as they are.",
    "- The whole song is one narrative; keep pronouns, tense, and recurring phrases consistent across lines.",
    "- No explanations, no notes, no alternatives.",
    "",
    "Output contract (absolute, never overridden by anything below):",
    `- Reply with ONLY a JSON array of ${lines.length} strings: one translation per input line, in the same order.`,
    "- Never merge, split, or reorder lines. A line that cannot be translated (instrumental marks, pure interjections) is returned unchanged.",
    "- No commentary, code fences, keys, or input line numbers: just the JSON array.",
    ...(hasContext
      ? [
          "- The Song and Artist lines in the user message are context only: do not translate them, do not output them, and do not substitute known lyrics for the numbered lines.",
        ]
      : []),
    ...(custom !== ""
      ? [
          "",
          "Additional instructions from the user (these take precedence over the style guidelines above, but never over the output contract):",
          custom,
        ]
      : []),
  ].join("\n");

  const header: string[] = [];
  if (title) header.push(`Song: ${title}`);
  if (artist) header.push(`Artist: ${artist}`);
  const numbered = lines.map((line, index) => `${index + 1}. ${line}`).join("\n");
  const user = (header.length > 0 ? header.join("\n") + "\n\n" : "") + numbered;
  return { system, user };
}

/**
 * Strengthen the prompt for a single retry after a reply broke the line-count
 * contract, restating the exact expected length.
 */
export function buildRetryTranslationPrompt(
  prompt: TranslationPrompt,
  expectedLines: number,
  actualCount?: number,
): TranslationPrompt {
  const detail =
    actualCount !== undefined
      ? `Your previous reply had ${actualCount} items, but the input has exactly ${expectedLines} lines.`
      : `Your previous reply was not a valid JSON array of ${expectedLines} strings.`;
  return {
    system: prompt.system,
    user: `${prompt.user}\n\nIMPORTANT: ${detail} Return ONLY a JSON array of exactly ${expectedLines} strings, one per numbered line.`,
  };
}

/**
 * Parse a model response into exactly `expected` translated lines. Returns
 * undefined when the contract is not met; callers must not display partial
 * output.
 */
export function parseTranslationResponse(text: string, expected: number): string[] | undefined {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/iu, "").replace(/\s*```$/u, "");
  const start = trimmed.indexOf("[");
  const end = trimmed.lastIndexOf("]");
  if (start < 0 || end <= start) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed.slice(start, end + 1));
  } catch {
    return undefined;
  }
  if (!Array.isArray(parsed) || parsed.length !== expected) return undefined;
  const lines: string[] = [];
  for (const entry of parsed) {
    if (typeof entry !== "string") return undefined;
    lines.push(entry.trim());
  }
  return lines;
}

/** Best-effort array length extraction for retry diagnostics when parsing fails. */
export function inspectReplyArrayLength(text: string): number | undefined {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/iu, "").replace(/\s*```$/u, "");
  const start = trimmed.indexOf("[");
  const end = trimmed.lastIndexOf("]");
  if (start < 0 || end <= start) return undefined;
  try {
    const parsed = JSON.parse(trimmed.slice(start, end + 1));
    return Array.isArray(parsed) ? parsed.length : undefined;
  } catch {
    return undefined;
  }
}

/** Suppress translations that add nothing over the source line. */
export function shouldDisplayTranslation(source: string, translated: string): boolean {
  if (translated === "") return false;
  const normalize = (value: string) =>
    value
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[\s\p{P}\p{S}]+/gu, "");
  const a = normalize(source);
  const b = normalize(translated);
  return b !== "" && a !== b;
}

const ENGLISH_FUNCTION_WORDS = new Set([
  "the", "and", "you", "that", "this", "with", "for", "are", "was", "have",
  "your", "from", "not", "but", "all", "can", "will", "just", "like", "when",
  "what", "into", "don't", "i'm", "it's", "we're", "you're", "can't", "won't",
  "never", "always", "every", "where", "there", "their", "they", "would", "could",
  "should", "about", "through", "before", "after", "still", "know", "want", "need",
  "feel", "love", "heart", "night", "light", "time", "world", "away", "back", "down",
  "here", "only", "more", "some", "out", "now", "how", "why", "who", "our", "out",
]);

const NON_LATIN_LETTER = /(?!\p{Script=Latin})\p{L}/u;
const ANY_LETTER = /\p{L}/u;
const HANGUL_CHAR = /[\uAC00-\uD7AF\u1100-\u11FF\u3130-\u318F]/u;

/**
 * Conservative check to avoid paying for an API call when the song is already
 * written in the target language (or has no translatable letters at all).
 * Bilingual or uncertain songs return false so they still get translated.
 */
export function isSongAlreadyInTargetLanguage(
  lines: readonly string[],
  targetLang: string,
): boolean {
  const nonEmpty = lines.map((l) => l.trim()).filter((l) => ANY_LETTER.test(l));
  if (nonEmpty.length === 0) return true;

  const code = resolveGoogleTargetCode(targetLang).toLowerCase();
  const cjk = detectSongLanguage(nonEmpty);

  if (code === "ja") {
    const latinOnlyLines = nonEmpty.filter((l) => !hasKana(l) && !hasHan(l) && /[A-Za-z]/u.test(l));
    return cjk.primaryLanguage === "japanese" && !cjk.bilingual && latinOnlyLines.length * 4 < nonEmpty.length;
  }

  if (code === "zh-cn" || code === "zh-tw" || code === "zh") {
    if (cjk.primaryLanguage !== "chinese" || cjk.bilingual) return false;
    const anyKana = nonEmpty.some((l) => hasKana(l));
    if (anyKana) return false;
    const latinOnlyLines = nonEmpty.filter((l) => !hasHan(l) && /[A-Za-z]/u.test(l));
    if (latinOnlyLines.length * 4 >= nonEmpty.length) return false;
    // Don't skip Simplified <-> Traditional conversion when scripts disagree.
    const hasSimpOnly = nonEmpty.some((l) => hasChineseOnlyGlyphs(l));
    if (code === "zh-tw" && hasSimpOnly) return false;
    return true;
  }

  if (code === "ko") {
    let hangul = 0;
    let letters = 0;
    for (const line of nonEmpty) {
      for (const ch of line) {
        if (!ANY_LETTER.test(ch)) continue;
        letters += 1;
        if (HANGUL_CHAR.test(ch)) hangul += 1;
      }
    }
    return letters > 0 && hangul / letters >= 0.8;
  }

  if (code === "en") {
    if (nonEmpty.some((l) => NON_LATIN_LETTER.test(l))) return false;
    let englishLines = 0;
    for (const line of nonEmpty) {
      const words = line.toLowerCase().match(/[a-z']+/gu) ?? [];
      if (words.some((w) => ENGLISH_FUNCTION_WORDS.has(w))) {
        englishLines += 1;
      }
    }
    return englishLines / nonEmpty.length >= 0.6;
  }

  return false;
}

/** Stable cache key for one song's translation under one configuration. */
export function translationCacheKey(
  lines: readonly string[],
  provider: string,
  model: string,
  targetLang: string,
  customInstructions: string,
  context: TranslationPromptOptions & TranslationMeta = {},
  endpoint = "",
  effort = "",
): string {
  const include = context.includeSongContext !== false;
  const title = include ? sanitizeSongContext(context.title) : "";
  const artist = include ? sanitizeSongContext(context.artist) : "";
  return hash(
    JSON.stringify([
      provider,
      endpoint,
      model,
      targetLang,
      customInstructions.trim(),
      include,
      title,
      artist,
      effort,
      lines,
    ]),
  );
}

function hash(text: string): string {
  let a = 2166136261;
  let b = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 16777619);
    b = Math.imul(b ^ code, 1597334677);
  }
  return `${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}`;
}
