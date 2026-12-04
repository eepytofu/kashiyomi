// Plugin settings persisted as one JSON blob in localStorage.

import type { DictionaryEdition } from "../engine/dictionarySource.ts";
import {
  clampTimeoutSeconds,
  DEFAULT_TIMEOUT_SECONDS,
  inferPresetFromBaseUrl,
  isTranslationProviderId,
  normalizeGeminiThinkingLevel,
  normalizeReasoningEffort,
  type GeminiThinkingLevel,
  type ReasoningEffort,
  type TranslationProviderId,
} from "../engine/translationProviders.ts";

export type ProviderCredentials = {
  apiKey: string;
  model: string;
  baseUrl?: string;
};

export type TranslationSettings = {
  enabled: boolean;
  provider: TranslationProviderId;
  /** Per-provider saved keys, selected model, and (for custom) base URL. */
  providers: Partial<Record<TranslationProviderId, ProviderCredentials>>;
  targetLang: string;
  customPrompt: string;
  /** Send sanitized title and artist as prompt context. */
  songContext: boolean;
  timeoutSeconds: number;
  reasoningEffort: ReasoningEffort;
  thinkingLevel: GeminiThinkingLevel;
};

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
  translation: TranslationSettings;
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

export const DEFAULT_TRANSLATION_SETTINGS: TranslationSettings = {
  enabled: false,
  provider: "openai",
  providers: {},
  targetLang: "English",
  customPrompt: "",
  songContext: true,
  timeoutSeconds: DEFAULT_TIMEOUT_SECONDS,
  reasoningEffort: "",
  thinkingLevel: "",
};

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
  translation: { ...DEFAULT_TRANSLATION_SETTINGS, providers: {} },
  readingOverrides: "",
};

const LEGACY_TRANSLATION_KEYS = [
  "aiAutoTranslate",
  "aiProvider",
  "aiBaseUrl",
  "aiApiKey",
  "aiModel",
  "aiTargetLang",
  "aiCustomPrompt",
  "aiSongContext",
] as const;

let current: Settings | undefined;
let legacyPreference: DictionaryEdition = "core";

function dictionaryPreference(raw: unknown): DictionaryEdition {
  if (typeof raw !== "object" || raw === null) return "core";
  const source = raw as Record<string, unknown>;
  const value = source.dictEdition ?? source.dictPreferredEdition;
  return value === "full" ? "full" : "core";
}

function sanitizeProviders(
  raw: unknown,
): Partial<Record<TranslationProviderId, ProviderCredentials>> {
  const result: Partial<Record<TranslationProviderId, ProviderCredentials>> = {};
  if (!raw || typeof raw !== "object") return result;
  for (const [id, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (!isTranslationProviderId(id) || !entry || typeof entry !== "object") continue;
    const item = entry as Record<string, unknown>;
    const creds: ProviderCredentials = {
      apiKey: typeof item.apiKey === "string" ? item.apiKey : "",
      model: typeof item.model === "string" ? item.model : "",
    };
    if (typeof item.baseUrl === "string" && item.baseUrl.trim() !== "") {
      creds.baseUrl = item.baseUrl;
    }
    result[id] = creds;
  }
  return result;
}

/**
 * Normalize stored translation settings, migrating the old flat `ai*` keys once
 * so existing keys/models/custom proxy URLs carry over cleanly.
 */
function readTranslationSettings(source: Record<string, unknown>): {
  settings: TranslationSettings;
  migrated: boolean;
} {
  if (source.translation && typeof source.translation === "object") {
    const raw = source.translation as Record<string, unknown>;
    const hasLegacy = LEGACY_TRANSLATION_KEYS.some((key) => key in source);
    return {
      settings: {
        enabled: raw.enabled === true,
        provider: isTranslationProviderId(raw.provider) ? raw.provider : DEFAULT_TRANSLATION_SETTINGS.provider,
        providers: sanitizeProviders(raw.providers),
        targetLang:
          typeof raw.targetLang === "string" && raw.targetLang.trim() !== ""
            ? raw.targetLang
            : DEFAULT_TRANSLATION_SETTINGS.targetLang,
        customPrompt: typeof raw.customPrompt === "string" ? raw.customPrompt : "",
        songContext: raw.songContext !== false,
        timeoutSeconds: clampTimeoutSeconds(raw.timeoutSeconds),
        reasoningEffort: normalizeReasoningEffort(raw.reasoningEffort),
        thinkingLevel: normalizeGeminiThinkingLevel(raw.thinkingLevel),
      },
      migrated: hasLegacy,
    };
  }

  const hasLegacy = LEGACY_TRANSLATION_KEYS.some((key) => key in source);
  if (!hasLegacy) {
    return {
      settings: { ...DEFAULT_TRANSLATION_SETTINGS, providers: {} },
      migrated: false,
    };
  }

  const legacyProvider = source.aiProvider === "gemini" ? "gemini" : inferPresetFromBaseUrl(
    typeof source.aiBaseUrl === "string" ? source.aiBaseUrl : undefined,
  );
  const apiKey = typeof source.aiApiKey === "string" ? source.aiApiKey : "";
  const model = typeof source.aiModel === "string" ? source.aiModel : "";
  const baseUrl = typeof source.aiBaseUrl === "string" ? source.aiBaseUrl.trim() : "";
  const providers: Partial<Record<TranslationProviderId, ProviderCredentials>> = {};
  if (apiKey !== "" || model !== "" || (legacyProvider === "custom" && baseUrl !== "")) {
    providers[legacyProvider] = {
      apiKey,
      model,
      ...(legacyProvider === "custom" && baseUrl !== "" ? { baseUrl } : {}),
    };
  }
  return {
    settings: {
      enabled: source.aiAutoTranslate === true,
      provider: legacyProvider,
      providers,
      targetLang:
        typeof source.aiTargetLang === "string" && source.aiTargetLang.trim() !== ""
          ? source.aiTargetLang
          : DEFAULT_TRANSLATION_SETTINGS.targetLang,
      customPrompt: typeof source.aiCustomPrompt === "string" ? source.aiCustomPrompt : "",
      songContext: source.aiSongContext !== false,
      timeoutSeconds: DEFAULT_TIMEOUT_SECONDS,
      reasoningEffort: "",
      thinkingLevel: "",
    },
    migrated: true,
  };
}

/** One-time migration hint for native recovery; never persisted as live state. */
export function legacyDictionaryPreference(): DictionaryEdition {
  getSettings();
  return legacyPreference;
}

export function getProviderCredentials(
  provider: TranslationProviderId,
  settings: TranslationSettings = getSettings().translation,
): ProviderCredentials {
  const saved = settings.providers[provider];
  return {
    apiKey: saved?.apiKey ?? "",
    model: saved?.model ?? "",
    baseUrl: saved?.baseUrl ?? "",
  };
}

function persist(settings: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // localStorage full or unavailable; keep the in-memory value.
  }
}

export function getSettings(): Settings {
  if (!current) {
    try {
      const raw = localStorage.getItem(KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : {};
      const source =
        typeof parsed === "object" && parsed !== null
          ? (parsed as Record<string, unknown>)
          : {};
      legacyPreference = dictionaryPreference(source);
      const { settings: translation, migrated } = readTranslationSettings(source);
      current = {
        ...DEFAULTS,
        ...(source as Partial<Settings>),
        translation,
        dictSetupAnswered: source.dictSetupAnswered === true,
      };
      const cleaned = current as unknown as Record<string, unknown>;
      for (const obsolete of [
        "dictEdition",
        "dictPreferredEdition",
        "dictVersion",
        "dictVersions",
        "dictCheckedAt",
        ...LEGACY_TRANSLATION_KEYS,
      ]) {
        delete cleaned[obsolete];
      }
      if (migrated) persist(current);
    } catch {
      current = {
        ...DEFAULTS,
        translation: { ...DEFAULT_TRANSLATION_SETTINGS, providers: {} },
      };
    }
  }
  return current;
}

export function updateSettings(patch: Partial<Settings>): Settings {
  const base = getSettings();
  current = {
    ...base,
    ...patch,
    translation: patch.translation
      ? {
          ...base.translation,
          ...patch.translation,
          providers: patch.translation.providers
            ? { ...patch.translation.providers }
            : { ...base.translation.providers },
        }
      : base.translation,
  };
  persist(current);
  return current;
}

export function updateTranslationSettings(patch: Partial<TranslationSettings>): Settings {
  const base = getSettings().translation;
  return updateSettings({
    translation: {
      ...base,
      ...patch,
      providers: patch.providers ? { ...patch.providers } : { ...base.providers },
    },
  });
}

export function updateProviderCredentials(
  provider: TranslationProviderId,
  patch: Partial<ProviderCredentials>,
): Settings {
  const base = getSettings().translation;
  const existing = getProviderCredentials(provider, base);
  const next: ProviderCredentials = {
    apiKey: patch.apiKey !== undefined ? patch.apiKey : existing.apiKey,
    model: patch.model !== undefined ? patch.model : existing.model,
    ...(patch.baseUrl !== undefined
      ? patch.baseUrl.trim() !== ""
        ? { baseUrl: patch.baseUrl }
        : {}
      : existing.baseUrl
        ? { baseUrl: existing.baseUrl }
        : {}),
  };
  return updateTranslationSettings({
    providers: {
      ...base.providers,
      [provider]: next,
    },
  });
}

/** Drop cached in-memory settings (for isolated unit tests). */
export function resetSettingsCacheForTests(): void {
  current = undefined;
  legacyPreference = "core";
}
