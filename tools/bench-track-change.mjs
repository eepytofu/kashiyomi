// First-annotation latency: how long a new song's lyrics sit unannotated
// before the rows appear. The one performance number a user can actually see.
//
//   node tools/bench-track-change.mjs      # then change the track in NCM
//
const PORT = process.env.NCM_DEBUG_PORT ?? "9223";
const TIMEOUT_MS = 120000;

const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
const page = targets.find((t) => t.type === "page" && !/devtools:/.test(t.url ?? ""));
if (!page) throw new Error(`no page target on port ${PORT}`);

const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => {
  ws.addEventListener("open", r, { once: true });
  ws.addEventListener("error", j, { once: true });
});

let nextId = 1;
function evaluate(expression) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const onMessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id !== id) return;
      ws.removeEventListener("message", onMessage);
      if (msg.error) return reject(new Error(JSON.stringify(msg.error)));
      if (msg.result.exceptionDetails) return reject(new Error(JSON.stringify(msg.result.exceptionDetails)));
      resolve(msg.result.result.value);
    };
    ws.addEventListener("message", onMessage);
    ws.send(JSON.stringify({
      id, method: "Runtime.evaluate",
      params: { expression, returnByValue: true, awaitPromise: true },
    }));
  });
}

await evaluate(`(() => {
  const k = globalThis.kashiyomi;
  if (!k?.lyricState) throw new Error("This benchmark needs the current Kashiyomi bundle");
  globalThis.__kbObserver?.disconnect();
  let previous = k.lyricState().key;
  let started;
  let background;
  const samples = [];
  const observer = new MutationObserver(() => {
    const state = k.lyricState();
    if (state.lines === 0) return;
    if (state.key === previous) {
      started = undefined;
      background = false;
      return;
    }
    if (!state.complete) {
      started ??= performance.now();
      background ||= document.hidden;
      return;
    }
    if (started === undefined) {
      previous = state.key;
      return;
    }
    samples.push({ ms: performance.now() - started, lines: state.lines, background: background || document.hidden });
    previous = state.key;
    started = undefined;
    background = false;
  });
  observer.observe(document.body, {
    attributes: true, attributeFilter: ["data-kashiyomi-src"], childList: true, characterData: true, subtree: true,
  });
  globalThis.__kbObserver = observer;
  globalThis.__kb = samples;
  return true;
})()`);

console.log("recorder armed. change tracks in NCM — as many as you like.");
console.log("waiting up to 2 minutes, reporting when you stop...\n");

const started = Date.now();
// Stop once samples stop arriving, so the user does not have to wait out the
// full timeout after their last skip.
const QUIET_MS = 20000;
let samples = [];
let lastChange = Date.now();
while (Date.now() - started < TIMEOUT_MS) {
  await new Promise((r) => setTimeout(r, 500));
  const next = await evaluate("globalThis.__kb");
  if (next.length !== samples.length) {
    samples = next;
    lastChange = Date.now();
    const s = samples[samples.length - 1];
    console.log(`  #${samples.length}  ${s.ms.toFixed(1)} ms over ${s.lines} lines${s.background ? " (background)" : ""}`);
  }
  if (samples.length > 0 && Date.now() - lastChange > QUIET_MS) break;
}

await evaluate(`globalThis.__kbObserver.disconnect(); delete globalThis.__kbObserver; delete globalThis.__kb; true`);

if (samples.length === 0) {
  console.log("timed out with no completed track change.");
  ws.close();
  process.exit(2);
}

const BUDGET = 500;
const foreground = samples.filter((s) => !s.background);
const ms = (foreground.length > 0 ? foreground : samples).map((s) => s.ms).sort((a, b) => a - b);
const median = ms[Math.floor(ms.length / 2)];
const worst = ms[ms.length - 1];
console.log(`\nfirst-annotation latency over ${ms.length} ${foreground.length > 0 ? "foreground" : "background"} track change(s)`);
console.log(`  best   ${ms[0].toFixed(1)} ms`);
console.log(`  median ${median.toFixed(1)} ms`);
console.log(`  worst  ${worst.toFixed(1)} ms`);
if (foreground.length > 0) console.log(`  budget ${BUDGET} ms   ${worst <= BUDGET ? "ok" : "OVER"}`);
if (foreground.length !== samples.length) console.log("Background timings include browser timer throttling.");
console.log(`\nMeasured between lyric DOM changes and completion of the original lyric rows.`);
ws.close();
