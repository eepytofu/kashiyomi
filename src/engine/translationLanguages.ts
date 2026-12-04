// Shared target language table for UI dropdown, font hints, Google Translate codes,
// and conservative same-language skipping. Pure: no DOM, storage, or network.

export type TargetLanguageEntry = {
  readonly label: string;
  readonly search: string;
  readonly googleCode: string;
};

/**
 * Shortcut list for the target language picker. Custom takes anything else;
 * each entry also carries its Google Translate language code.
 */
export const COMMON_TARGET_LANGS: readonly TargetLanguageEntry[] = [
  { label: "English", search: "english", googleCode: "en" },
  { label: "简体中文", search: "chinese simplified", googleCode: "zh-CN" },
  { label: "繁體中文", search: "chinese traditional", googleCode: "zh-TW" },
  { label: "日本語", search: "japanese", googleCode: "ja" },
  { label: "한국어", search: "korean", googleCode: "ko" },
  { label: "Bahasa Indonesia", search: "indonesian", googleCode: "id" },
  { label: "Bahasa Melayu", search: "malay", googleCode: "ms" },
  { label: "Basa Jawa", search: "javanese", googleCode: "jw" },
  { label: "Basa Sunda", search: "sundanese", googleCode: "su" },
  { label: "Tiếng Việt", search: "vietnamese", googleCode: "vi" },
  { label: "ไทย", search: "thai", googleCode: "th" },
  { label: "Filipino", search: "filipino tagalog", googleCode: "tl" },
  { label: "ភាសាខ្មែរ", search: "khmer", googleCode: "km" },
  { label: "မြန်မာ", search: "burmese myanmar", googleCode: "my" },
  { label: "Español", search: "spanish", googleCode: "es" },
  { label: "Português", search: "portuguese", googleCode: "pt" },
  { label: "Français", search: "french", googleCode: "fr" },
  { label: "Deutsch", search: "german", googleCode: "de" },
  { label: "Italiano", search: "italian", googleCode: "it" },
  { label: "Nederlands", search: "dutch", googleCode: "nl" },
  { label: "Polski", search: "polish", googleCode: "pl" },
  { label: "Čeština", search: "czech", googleCode: "cs" },
  { label: "Română", search: "romanian", googleCode: "ro" },
  { label: "Magyar", search: "hungarian", googleCode: "hu" },
  { label: "Svenska", search: "swedish", googleCode: "sv" },
  { label: "Norsk", search: "norwegian", googleCode: "no" },
  { label: "Dansk", search: "danish", googleCode: "da" },
  { label: "Suomi", search: "finnish", googleCode: "fi" },
  { label: "Türkçe", search: "turkish", googleCode: "tr" },
  { label: "Ελληνικά", search: "greek", googleCode: "el" },
  { label: "Русский", search: "russian", googleCode: "ru" },
  { label: "Українська", search: "ukrainian", googleCode: "uk" },
  { label: "עברית", search: "hebrew", googleCode: "iw" },
  { label: "العربية", search: "arabic", googleCode: "ar" },
  { label: "فارسی", search: "persian farsi", googleCode: "fa" },
  { label: "اردو", search: "urdu", googleCode: "ur" },
  { label: "हिन्दी", search: "hindi", googleCode: "hi" },
  { label: "বাংলা", search: "bengali", googleCode: "bn" },
  { label: "தமிழ்", search: "tamil", googleCode: "ta" },
  { label: "Kiswahili", search: "swahili", googleCode: "sw" },
];

const EXTRA_CODE_ALIASES: Record<string, string> = {
  "zh-hans": "zh-CN",
  "zh-cn": "zh-CN",
  "zh-sg": "zh-CN",
  "zh-hant": "zh-TW",
  "zh-tw": "zh-TW",
  "zh-hk": "zh-TW",
  "chinese": "zh-CN",
  "simplified chinese": "zh-CN",
  "traditional chinese": "zh-TW",
  "japanese": "ja",
  "korean": "ko",
  "indonesian": "id",
  "malay": "ms",
  "javanese": "jw",
  "sundanese": "su",
  "vietnamese": "vi",
  "thai": "th",
  "tagalog": "tl",
  "filipino": "tl",
  "spanish": "es",
  "portuguese": "pt",
  "french": "fr",
  "german": "de",
  "italian": "it",
  "dutch": "nl",
  "russian": "ru",
  "arabic": "ar",
  "hindi": "hi",
  "hebrew": "iw",
};

/**
 * Resolve a target language setting (display label or ISO code) to a Google
 * Translate `tl` parameter. Falls back to `"en"` only when blank; unknown
 * custom text is passed through normalized if it looks like a language tag.
 */
export function resolveGoogleTargetCode(targetLang: string): string {
  const trimmed = targetLang.trim();
  if (trimmed === "") return "en";
  const lower = trimmed.toLowerCase();
  for (const entry of COMMON_TARGET_LANGS) {
    if (entry.label.toLowerCase() === lower || entry.googleCode.toLowerCase() === lower) {
      return entry.googleCode;
    }
    if (entry.search.split(" ").includes(lower)) {
      return entry.googleCode;
    }
  }
  const alias = EXTRA_CODE_ALIASES[lower];
  if (alias) return alias;
  if (/^[a-z]{2,3}(?:-[a-z0-9]{2,4})?$/iu.test(trimmed)) {
    return trimmed;
  }
  return trimmed;
}
