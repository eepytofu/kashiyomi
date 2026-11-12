// Whole-song AI translation: prompt construction and strict response parsing.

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
 * length, so title and artist cannot smuggle instructions into the prompt.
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
    "- No commentary, no code fences, no keys, just the JSON array.",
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
    // Input lines are numbered for alignment; a model that returns a line
    // "unchanged" often echoes that numbering back, so strip it.
    lines.push(entry.trim().replace(/^\d{1,3}[.．、)]\s*/u, ""));
  }
  return lines;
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

/** Stable cache key for one song's translation under one configuration. */
export function translationCacheKey(
  lines: readonly string[],
  provider: string,
  model: string,
  targetLang: string,
  customInstructions: string,
  context: TranslationPromptOptions & TranslationMeta = {},
): string {
  const include = context.includeSongContext !== false;
  const title = include ? sanitizeSongContext(context.title) : "";
  const artist = include ? sanitizeSongContext(context.artist) : "";
  return `${provider}|${model}|${targetLang}|${hash(customInstructions)}|${include ? "1" : "0"}|${hash(`${title}\0${artist}`)}|${hash(lines.join("\n"))}`;
}

function hash(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) {
    h = ((h << 5) + h + text.charCodeAt(i)) >>> 0;
  }
  return h.toString(36);
}
