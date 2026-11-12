# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased] / 0.1.0

First version of Kashiyomi, a [BetterNCM](https://github.com/std-microblock/BetterNCM) plugin that adds furigana, romaji, pinyin, and optional AI translation on NetEase Cloud Music's native lyrics page.

### Added

- Furigana above kanji and romaji below Japanese lyrics, generated locally with [sudachi.rs](https://github.com/WorksApplications/sudachi.rs) and SudachiDict. Readings the analyzer cannot supply may be filled from a shipped JMdict table. Unknown readings are left unchanged.
- Lyric-provided readings can override the dictionary. For example, `天(そら)` is displayed as `天` with `そら` as its furigana and romaji reading. Authored readings use a different color from inferred readings.
- Local `word=reading` overrides for names or lyric-specific readings the dictionary cannot choose correctly.
- Pinyin below Chinese lyrics, generated with [Pinyin Pro](https://github.com/zh-lx/pinyin-pro) and its complete dictionary. Tone marks and word grouping can be toggled separately.
- Optional AI translation below the original lyrics, for Gemini and OpenAI-compatible `chat/completions` endpoints, with configurable models, target languages, base URLs, and extra instructions. When enabled, the selected provider receives the song title, artist, original lyric lines, target language, and instructions; the API key authenticates that request. Settings, keys, and up to 500 cached translations stay in the local browser profile. Multiple keys can be used for automatic fallback.
- Separate font stacks for Japanese and Chinese text, to avoid incorrect glyph forms caused by [Han Unification](https://heistak.github.io/your-code-displays-japanese-wrong/). The Chinese font also applies to NetEase Cloud Music's own Chinese translation rows.
- Runtime Japanese dictionaries, not bundled with the plugin. First run offers Core (about 207 MB installed, selected by default) and Full (about 343 MB installed). Both editions can remain installed, but only one is active; settings can switch or remove either edition. Dictionaries are kept outside the plugin folder, so reinstalling Kashiyomi reuses them. Core tries the official WorksApplications CloudFront distribution, the Tsinghua PyPI mirror, then PyPI; Full tries CloudFront, then GitHub Releases. Updates appear only when a Kashiyomi release ships a new reviewed pin.
- Repair of Simplified Chinese character forms used in Japanese lyrics, so `梦见ては` is displayed as `夢見ては`.
- Per-line Japanese and Chinese detection in mixed-language songs.
- Katakana okurigana, such as `夜ニ紛レ`, is normalized only during analysis. The displayed lyric stays unchanged.
- Production credits are skipped by default, while standalone singer and section markers are always ignored. Readings for credit lines can be enabled.
- Copying lyrics excludes the furigana, romaji, pinyin, and translation rows added by Kashiyomi.
- Adjustable furigana size, and a settings panel in English and Simplified Chinese.
- A packager (`tools/package.mjs`) and a GitHub Actions release workflow that write `dist/kashiyomi-<version>.plugin`. The `.plugin` is a zip with `manifest.json`, `main.js`, and `backend.dll` at the root, plus `LICENSE`, `THIRD_PARTY_NOTICES.md`, and the Sudachi, Pinyin Pro, and JMdict asset files the plugin needs at runtime. The large Japanese Sudachi dictionaries are not included.
- A security policy ([SECURITY.md](SECURITY.md)) for vulnerability reports, and a bug report issue template.
