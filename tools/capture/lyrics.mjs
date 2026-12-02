// Capture the lyric lines NetEase is actually rendering, over the Chrome
// DevTools Protocol, so a fixture is traceable to the live player.
//
//   node tools/capture/lyrics.mjs                 # pretty summary
//   node tools/capture/lyrics.mjs --json > x.json # machine-readable
//
// NCM must be running with --remote-debugging-port=9223.
//
// Two things this gets right that an ad-hoc snippet does not:
//
//   - It reads `data-kashiyomi-src`, the untouched original, in preference to
//     the rendered text. Kanji repair rewrites the DOM (繼續 to 継続), so
//     reading textContent back can capture our own output as if it were the
//     source.
//   - It records translation presence per line, which only exists in the DOM
//     while NCM's 译 toggle is on and is not recoverable from the text.

import { connectNcmCdp } from "../cdp.mjs";

const asJson = process.argv.includes("--json");
const { evaluate, close } = await connectNcmCdp();

// This runs in NCM, not Node. Match the lyric selectors and provider-row
// heuristic in src/host/lyricDom.ts.
const script = String.raw`(() => {
  const SELECTORS = ["ul.lyric li p", 'ul[class*="lyric"] li p', ".lyric-scroll p"];
  let nodes = [];
  for (const selector of SELECTORS) {
    const matches = [...document.querySelectorAll(selector)];
    if (matches.length >= 2) { nodes = matches; break; }
  }
  const HAN = /\p{Script=Han}/u;
  const KANA = /[ぁ-ゟ゠-ヿｦ-ﾟ]/u;
  const rendered = (el) => {
    const clone = el.cloneNode(true);
    for (const own of clone.querySelectorAll(".kashiyomi-row, rt")) own.remove();
    return (clone.textContent ?? "").trim();
  };
  const lines = [];
  let fromAttr = 0;
  for (const el of nodes) {
    // Only the first <p> in an entry is the lyric; 译 and 音 render as later
    // siblings of it.
    const li = el.closest("li");
    if (!li || li.querySelector("p") !== el) continue;
    const stored = el.getAttribute("data-kashiyomi-src");
    if (stored !== null) fromAttr += 1;
    const text = stored ?? rendered(el);
    if (text === "") continue;
    let translated = false;
    for (let sib = el.nextElementSibling; sib; sib = sib.nextElementSibling) {
      if (sib.tagName !== "P") continue;
      const t = (sib.textContent ?? "").trim();
      if (HAN.test(t) && !KANA.test(t)) translated = true;
    }
    lines.push({ text, translated, onScreen: rendered(el) });
  }
  return JSON.stringify({
    capturedAt: new Date().toISOString(),
    // How many lines came from the stored original rather than the screen. If
    // this is below lines.length the plugin had not annotated everything yet;
    // rescan and capture again before trusting the text.
    fromSourceAttribute: fromAttr,
    translationRowsVisible: lines.some((l) => l.translated),
    lines,
  });
})()`;

const raw = await evaluate(script);
close();

if (asJson) {
  console.log(raw);
} else {
  const data = JSON.parse(raw);
  const repaired = data.lines.filter((l) => l.text !== l.onScreen).length;
  console.log(`${data.lines.length} lines, ${data.fromSourceAttribute} from data-kashiyomi-src`);
  console.log(`译 rows visible: ${data.translationRowsVisible}`);
  console.log(`lines the plugin rewrote on screen: ${repaired}`);
  if (data.fromSourceAttribute < data.lines.length) {
    console.log("WARNING: some lines fell back to screen text; capture again after a rescan");
  }
  console.log("");
  for (const line of data.lines) {
    console.log(`${line.translated ? "tx" : "  "}  ${line.text}`);
  }
}
