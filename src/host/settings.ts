// Plugin settings persisted as one JSON blob in localStorage.

import type { DictionaryEdition } from "../engine/dictionarySource.ts";

export type Settings = {
  furigana: boolean;
  romaji: boolean;
  pinyin: boolean;
  pinyinTones: boolean;
  pinyinJoinWords: boolean;
  hanRepair: boolean;
  readingHints: boolean;
  /** Annotate production credit lines (作詞: …) as if they were lyrics. */
  annotateCredits: boolean;
  debug: boolean;
  /** Whether the first-run setup has been answered, and how. */
  dictSetupAnswered: boolean;
  /** rt size as a percentage of the base lyric font. */
  furiganaSize: number;
  /** Show a line on Japanese lyrics when no dictionary is installed. */
  lyricDictNotice: boolean;
  /** Use a Japanese font stack on Japanese lyric lines (Han unification). */
  useJpFont: boolean;
  jpFontStack: string;
  /**
   * Use a Chinese font stack on Chinese text: Chinese lyrics, and Chinese
   * translation lines under foreign lyrics.
   */
  useZhFont: boolean;
  zhFontStack: string;
  /**
   * Font for reading rows (romaji, pinyin) and Latin translation rows, so the same romaji doesn't
   * switch faces between lines of a bilingual song.
   */
  useRowFont: boolean;
  rowFontStack: string;
  /** Settings panel language; unset follows the page locale. */
  panelLang?: "en" | "zh";
  aiAutoTranslate: boolean;
  aiProvider: "openai" | "gemini";
  aiBaseUrl: string;
  aiApiKey: string;
  aiModel: string;
  aiTargetLang: string;
  aiCustomPrompt: string;
  /** Send sanitized title and artist as prompt context. */
  aiSongContext: boolean;
  /** One `word=reading` per line; blank lines and # comments allowed. */
  readingOverrides: string;
};

export const DEFAULT_JP_FONT_STACK =
  "'Yu Gothic UI', 'Yu Gothic', 'Meiryo', 'Noto Sans JP', 'Source Han Sans JP', sans-serif";

export const DEFAULT_ZH_FONT_STACK =
  "'Microsoft YaHei UI', 'Microsoft YaHei', 'Noto Sans SC', 'Source Han Sans SC', sans-serif";

const KEY = "kashiyomi:settings";

/**
 * Furigana size as a percentage of the lyric text, bounded so the slider cannot
 * be dragged into a setting that looks like a bug. NCM renders lyrics at 22px,
 * so 50% is 11px and the old floor of 10% was 2.2px (measured 2026-08-04).
 */
export const MIN_FURIGANA_SIZE = 50;
export const MAX_FURIGANA_SIZE = 100;

const DEFAULTS: Settings = {
  furigana: true,
  romaji: true,
  pinyin: true,
  pinyinTones: true,
  pinyinJoinWords: true,
  hanRepair: true,
  readingHints: true,
  annotateCredits: false,
  debug: false,
  dictSetupAnswered: false,
  furiganaSize: 50,
  lyricDictNotice: true,
  useJpFont: true,
  jpFontStack: DEFAULT_JP_FONT_STACK,
  useZhFont: false,
  zhFontStack: DEFAULT_ZH_FONT_STACK,
  // Reading rows are Latin, so the Japanese font stack is only a starting point; a Chinese user
  // can switch it to the Chinese one.
  useRowFont: true,
  rowFontStack: DEFAULT_JP_FONT_STACK,
  aiAutoTranslate: false,
  aiProvider: "openai",
  aiBaseUrl: "https://api.openai.com/v1",
  aiApiKey: "",
  aiModel: "",
  aiTargetLang: "English",
  aiCustomPrompt: "",
  aiSongContext: true,
  readingOverrides: "",
};

let current: Settings | undefined;
let legacyPreference: DictionaryEdition = "core";

function dictionaryPreference(raw: unknown): DictionaryEdition {
  if (typeof raw !== "object" || raw === null) return "core";
  const source = raw as Record<string, unknown>;
  const value = source.dictEdition ?? source.dictPreferredEdition;
  return value === "full" ? "full" : "core";
}

/** One-time migration hint for native recovery; never persisted as live state. */
export function legacyDictionaryPreference(): DictionaryEdition {
  getSettings();
  return legacyPreference;
}

export function getSettings(): Settings {
  if (!current) {
    try {
      const raw = localStorage.getItem(KEY);
      const stored: unknown = raw ? JSON.parse(raw) : {};
      legacyPreference = dictionaryPreference(stored);
      current = {
        ...DEFAULTS,
        ...(stored as Partial<Settings>),
        dictSetupAnswered:
          typeof stored === "object" && stored !== null &&
          (stored as Record<string, unknown>).dictSetupAnswered === true,
      };
      const cleaned = current as unknown as Record<string, unknown>;
      for (const obsolete of ["dictEdition", "dictPreferredEdition", "dictVersion", "dictVersions", "dictCheckedAt"]) {
        delete cleaned[obsolete];
      }
    } catch {
      current = { ...DEFAULTS };
    }
  }
  return current;
}

export function updateSettings(patch: Partial<Settings>): Settings {
  current = { ...getSettings(), ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // localStorage full or unavailable; keep the in-memory value.
  }
  return current;
}
