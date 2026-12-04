# Kashiyomi（歌詞読み）

[English](README.md) | 简体中文

一个直接在网易云原生歌词页上添加振假名、罗马音、拼音和可选 AI 翻译的 [BetterNCM](https://github.com/std-microblock/BetterNCM) 插件。

![一梦红尘](previews/一梦红尘.avif)

## 功能

- 首次运行时可选择两种日语词典：Core（约 193 MiB，默认选中）或 Full（约 315 MiB）。可同时安装两种词典，并在 Kashiyomi 设置中切换。重装插件不会删除已安装的词典。
- 词典需要单独下载。Core 依次尝试 CloudFront、清华 PyPI 镜像和 PyPI；Full 依次尝试 CloudFront 和 GitHub Releases。只有新版本插件带来新版词典时，Kashiyomi 才会提示更新。
- 在日语歌词的汉字上方显示振假名，下方显示罗马音。读音由本地的 [sudachi.rs](https://github.com/WorksApplications/sudachi.rs) 和 SudachiDict 生成。内置 JMdict 读音表可补全部分缺失的日语读音。无法识别的部分保留原样。
- Kashiyomi 会采用歌词自带的读音提示。例如 `天(そら)` 显示为 `天`，上方标注振假名 `そら`，罗马音行显示 `sora`。歌词提供的读音会用不同颜色标出。
- 可用 `词=读音` 添加自定义读音。
- 在中文歌词下方显示拼音，由本地的 [Pinyin Pro](https://github.com/zh-lx/pinyin-pro) 和完整词典生成。可分别开关声调标注和按词分组拼音。
- 歌曲翻译默认关闭，仅在打开歌词页时运行。启用后，Kashiyomi 会将原始歌词和目标语言发送给所选服务商；使用 AI 服务商时还会发送额外指示，并默认附带歌曲名和歌手作为上下文（可在设置中关闭）。支持免费的 Google 翻译，以及 OpenAI、Gemini、Claude、DeepSeek、OpenRouter、Grok 和自定义 OpenAI 兼容接口，可实时获取模型列表并配置多个 API 密钥自动轮换。密钥和最多 500 首歌曲的译文保存在本地浏览器配置中。
- 日语、中文和注音行可分别设置字体。中文字体也会用于网易云自带的中文翻译行。

- 修复日语歌词中误用的简体字，例如将 `梦见ては` 显示为 `夢見ては`。
- 日中混排歌曲会按行判断语言。
- `夜ニ紛レ` 这类片假名送假名只会在分析时临时转换，显示内容不会改变。
- 制作信息默认不注音，单独一行的演唱者和段落标记会直接跳过。需要时可以为制作信息开启注音。
- 复制歌词时不会带上 Kashiyomi 添加的振假名、罗马音、拼音和翻译行。
- 振假名大小可调，设置面板提供英文和简体中文。

## 状态

项目仍处于早期开发阶段。目前在我测试的歌曲上可以正常使用，但日中混排判断和少见读音仍可能出错。

目前还没有打标签的发布版本。仓库可以按下文所述构建 `.plugin` 压缩包，该压缩包尚未在网易云音乐中做过安装测试。

## 打包的插件

GitHub Actions 会在推送版本标签或手动触发时构建 `dist/kashiyomi-<version>.plugin`。如需在本地打包，按照下文从源码构建，跳过 `npm run fetch-dict` 和 `npm run dev-install`，再运行打包命令。

```powershell
node tools/package.mjs --dll native/target/release/kashiyomi_backend.dll
```

可通过 `--out PATH` 指定其他输出路径。

## 从源码构建并安装

需要以下环境：

* 安装了 BetterNCM 的网易云音乐 3.x
* Node.js 26 或更高版本
* 稳定版 Rust 工具链（MSVC）

安装前请完全退出网易云音乐，包括托盘进程。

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

`npm run fetch-dict` 会下载用于开发的 Core 词典。要改用 Full，请运行 `npm run fetch-dict -- full`。

`npm run dev-install` 默认将 Kashiyomi 安装到 `C:\betterncm\plugins_dev\Kashiyomi`。如需使用其他目录：

```powershell
npm run dev-install -- "D:/path/to/plugins_dev/Kashiyomi"
```

安装完成后，请重新启动网易云音乐。

## 开发

```powershell
npm test
npm run typecheck
cd native
cargo test
```

## 鸣谢

- [sudachi.rs](https://github.com/WorksApplications/sudachi.rs) 与 [SudachiDict](https://github.com/WorksApplications/SudachiDict)（Apache-2.0），用于日语分析。
- [Pinyin Pro](https://github.com/zh-lx/pinyin-pro) 与 [opencc-js](https://github.com/nk2028/opencc-js)，用于中文注音和简体字修复。
- [InfLink-rs](https://github.com/apoint123/inflink-rs)，提供了 Rust 原生插件与 BetterNCM 对接的参考实现。
- [Furigana-api-fixed](https://github.com/Hxjjxg/Furigana-api-fixed) 与 [MuttonString/Furigana](https://github.com/MuttonString/Furigana)，网易云歌词注音的先行项目。
- 我的 [spicy-lyrics fork](https://github.com/eepytofu/spicy-lyrics)，其中包含这些功能的早期实现。

## 安全

如需报告漏洞，请参阅 [SECURITY.md](SECURITY.md)。

## 许可证

[GNU Affero General Public License v3.0](LICENSE)
