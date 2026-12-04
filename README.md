# Kashiyomi（歌詞読み）

English | [简体中文](README.zh-CN.md)

A [BetterNCM](https://github.com/std-microblock/BetterNCM) plugin that adds furigana, romaji, pinyin, and optional AI translation directly to the native lyrics page.

![一梦红尘](previews/一梦红尘.avif)

## Features

- First run offers two Japanese dictionaries: Core (about 193 MiB, selected by default) and Full (about 315 MiB). You can keep both installed and switch between them in Kashiyomi settings. Reinstalling the plugin keeps your dictionaries.
- Dictionaries are downloaded separately. Core tries CloudFront, the Tsinghua PyPI mirror, then PyPI. Full tries CloudFront, then GitHub Releases. Kashiyomi only offers dictionary updates when a new plugin version includes one.
- Furigana above kanji and romaji below Japanese lyrics, generated locally with [sudachi.rs](https://github.com/WorksApplications/sudachi.rs) and SudachiDict. A bundled JMdict table fills some missing Japanese readings. Unknown readings stay unchanged.
- Kashiyomi uses readings written into the lyrics. For example, `天(そら)` appears as `天` with `そら` above it and `sora` in the romaji row. A different color distinguishes these readings from guesses.
- Add custom readings as `word=reading`.
- Pinyin below Chinese lyrics, generated locally with [Pinyin Pro](https://github.com/zh-lx/pinyin-pro) and its complete dictionary. Tone marks and word grouping can be toggled separately.
- Song translation is off by default and only runs while the lyrics page is open. When enabled, Kashiyomi sends lyric lines and the target language to the selected provider; AI providers also receive your extra instructions and, by default, the song title and artist as context (which can be turned off). Supports free Google Translate as well as OpenAI, Gemini, Claude, DeepSeek, OpenRouter, Grok, and custom OpenAI-compatible endpoints, with live model discovery and multiple API keys for fallback. Keys and up to 500 cached translations stay in the local browser profile.
- Japanese text, Chinese text, and reading rows have separate font settings. The Chinese font also applies to NetEase’s Chinese translation rows.

- Simplified Chinese forms used in Japanese lyrics can be repaired before annotation, so `梦见ては` is displayed as `夢見ては`.
- Japanese and Chinese are detected per line in mixed-language songs.
- Katakana okurigana, such as `夜ニ紛レ`, is normalized only during analysis. The displayed lyric stays unchanged.
- Production credits are skipped by default, while standalone singer and section markers are always ignored. Readings for credit lines can be enabled.
- Copying lyrics excludes the furigana, romaji, pinyin, and translation rows added by Kashiyomi.
- Furigana size is adjustable, and the settings panel is available in English and Simplified Chinese.

## Status

Early development. It works on the songs I test, but mixed-language routing and uncommon readings can still be wrong.

There is no tagged release yet. The repository can build a `.plugin` zip, as described below. That package has not been install-tested in NetEase Cloud Music.

## Packaged plugin

GitHub Actions builds `dist/kashiyomi-<version>.plugin` on version tags or manual runs. To build it locally, follow the source build below, skip `npm run fetch-dict` and `npm run dev-install`, then run the package command.

```powershell
node tools/package.mjs --dll native/target/release/kashiyomi_backend.dll
```

Pass `--out PATH` to write the package elsewhere.

## Build and install from source

Requirements:

* NetEase Cloud Music 3.x with BetterNCM
* Node.js 26 or newer
* A stable Rust toolchain with the MSVC target

Quit NetEase Cloud Music completely before installation, including the tray process.

```powershell
git clone https://github.com/eepytofu/kashiyomi.git
cd kashiyomi
npm ci
npm run fetch-dict
npm run export-pinyin
npm run export-jmdict
npm run build
cd native
cargo build --release
cd ..
npm run dev-install
```

`npm run fetch-dict` fetches Core for development. Run `npm run fetch-dict -- full` to fetch Full instead.

By default, `npm run dev-install` installs Kashiyomi to `C:\betterncm\plugins_dev\Kashiyomi`. To use another directory:

```powershell
npm run dev-install -- "D:/path/to/plugins_dev/Kashiyomi"
```

Restart NetEase Cloud Music after installation.

## Development

```powershell
npm test
npm run typecheck
cd native
cargo test
```

## Credits

- [sudachi.rs](https://github.com/WorksApplications/sudachi.rs) and [SudachiDict](https://github.com/WorksApplications/SudachiDict) (Apache-2.0) for Japanese analysis.
- [Pinyin Pro](https://github.com/zh-lx/pinyin-pro) and [opencc-js](https://github.com/nk2028/opencc-js) for Chinese readings and simplified-form repair.
- [InfLink-rs](https://github.com/apoint123/inflink-rs) for showing how a Rust native plugin talks to BetterNCM.
- [Furigana-api-fixed](https://github.com/Hxjjxg/Furigana-api-fixed) and [MuttonString/Furigana](https://github.com/MuttonString/Furigana) as prior work on annotating NCM lyrics.
- My [spicy-lyrics fork](https://github.com/eepytofu/spicy-lyrics) for earlier versions of many of these features.

## Security

To report a vulnerability, see [SECURITY.md](SECURITY.md).

## License

[GNU Affero General Public License v3.0](LICENSE)
