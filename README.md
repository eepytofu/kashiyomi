# Kashiyomi（歌詞読み）

English | [简体中文](README.zh-CN.md)

A [BetterNCM](https://github.com/std-microblock/BetterNCM) plugin that adds furigana, romaji, pinyin, and optional AI translation directly to the native lyrics page.

![一梦红尘](previews/一梦红尘.avif)

## Features

- First run offers the Core (about 207 MB installed) and Full (about 343 MB installed) Japanese dictionaries, with Core selected by default. Both editions can remain installed, but only one is active at a time; Kashiyomi settings can switch or remove either edition.
- Dictionaries are not bundled with the plugin. They are downloaded at runtime and kept outside the plugin folder, so reinstalling Kashiyomi reuses them instead of downloading them again. Core tries the official WorksApplications CloudFront distribution, the Tsinghua PyPI mirror, then PyPI; Full tries CloudFront, then GitHub Releases. Updates only appear when a Kashiyomi release ships a new reviewed pin—there is no live “latest release” check.
- Furigana above kanji and romaji below Japanese lyrics, generated locally with [sudachi.rs](https://github.com/WorksApplications/sudachi.rs) and SudachiDict. Unknown readings are left unchanged.
- Lyric-provided readings can override the dictionary. For example, `天(そら)` is displayed as `天` with `そら` as its furigana and romaji reading. Authored readings use a different color from inferred readings.
- Local reading overrides can be added as `word=reading` entries for names or lyric-specific readings the dictionary cannot choose correctly.
- Pinyin below Chinese lyrics, generated with [Pinyin Pro](https://github.com/zh-lx/pinyin-pro) and its complete dictionary. Tone marks and word grouping can be toggled separately.
- Optional AI translation below the original lyrics. It supports Gemini and OpenAI-compatible `chat/completions` endpoints, with configurable models, target languages, base URLs, and extra instructions. When enabled, the selected provider receives the song title, artist, original lyric lines, target language, and instructions; the API key authenticates that request. Settings, keys, and up to 500 cached translations stay in the local browser profile. Multiple keys can be used for automatic fallback.
- Separate font stacks for Japanese and Chinese text to avoid incorrect glyph forms caused by [Han Unification](https://heistak.github.io/your-code-displays-japanese-wrong/). The Chinese font also applies to NCM's Chinese translation rows.

### QoL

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

GitHub Actions (`.github/workflows/release.yml`) builds the plugin on a `v*` tag or a manual workflow dispatch. After tests, typecheck, the Pinyin and JMdict table exports, the JavaScript bundle, and the native library, it runs `node tools/package.mjs`, which writes `dist/kashiyomi-<version>.plugin`.

The `.plugin` file is a zip. At the root are `manifest.json`, `main.js`, and `backend.dll`, which is where the manifest looks for them, plus `LICENSE`, `THIRD_PARTY_NOTICES.md`, and the Sudachi, Pinyin Pro, and JMdict asset files the plugin needs at runtime (eleven files in total). The large Japanese Sudachi dictionaries are not in the package; they are downloaded when the plugin first runs, as described above.

To build the same zip locally, run the source build steps below except `npm run dev-install` and `npm run fetch-dict` (those are only for a development install), then:

```powershell
node tools/package.mjs --dll native/target/release/kashiyomi_backend.dll
```

That writes `dist/kashiyomi-<version>.plugin`, using the version in `manifest.json`. Pass `--out PATH` to choose a different output path. The release workflow copies the DLL to `dist/backend.dll` and runs `node tools/package.mjs` with no arguments, which is equivalent.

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

`npm run fetch-dict` downloads SudachiDict Core, about 207 MB installed, so a development build has one without going through the first-run download. Pass `full` to fetch the roughly 343 MB Full edition. Runtime installs use the embedded, reviewed release manifest described above; the development fetch is not part of the plugin package. `npm run export-pinyin` prepares Pinyin Pro's complete dictionary, and `npm run export-jmdict` builds the roughly 7 MB JMdict reading table used to fill readings the analyzer cannot supply.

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
