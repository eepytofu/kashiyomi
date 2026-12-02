import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

export async function connectNcmCdp({
  port = process.env.NCM_DEBUG_PORT ?? "9223",
  matchesPage = (url) => !url.startsWith("devtools:"),
} = {}) {
  const response = await fetch(`http://127.0.0.1:${port}/json`);
  if (!response.ok) throw new Error(`CDP target lookup failed: HTTP ${response.status}`);
  const targets = await response.json();
  const page = targets.find((target) =>
    target.type === "page" && target.webSocketDebuggerUrl && matchesPage(target.url ?? ""),
  );
  if (!page) throw new Error(`No NCM page on CDP port ${port}`);

  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", () => reject(new Error("Could not connect to the NCM page")), { once: true });
  });

  let id = 0;
  const pending = new Map();
  socket.addEventListener("message", (event) => {
    const reply = JSON.parse(event.data);
    const request = pending.get(reply.id);
    if (!request) return;
    pending.delete(reply.id);
    if (reply.error) request.reject(new Error(JSON.stringify(reply.error)));
    else request.resolve(reply.result);
  });
  socket.addEventListener("close", () => {
    for (const request of pending.values()) request.reject(new Error("NCM closed the CDP connection"));
    pending.clear();
  });

  function command(method, params = {}) {
    if (socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error("NCM CDP connection is closed"));
    const commandId = ++id;
    return new Promise((resolve, reject) => {
      pending.set(commandId, { resolve, reject });
      socket.send(JSON.stringify({ id: commandId, method, params }));
    });
  }

  async function evaluate(expression) {
    const result = await command("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  }

  return { command, evaluate, close: () => socket.close() };
}

if (import.meta.main) {
  const [mode, value] = process.argv.slice(2);
  const { command, evaluate, close } = await connectNcmCdp();
  try {
    if (mode === "--eval") {
      console.log(JSON.stringify(await evaluate(value), null, 2));
    } else if (mode === "--screenshot") {
      const target = path.resolve(value);
      await mkdir(path.dirname(target), { recursive: true });
      const result = await command("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      await writeFile(target, Buffer.from(result.data, "base64"));
      console.log(target);
    } else if (mode === "--reload") {
      await command("Page.reload", { ignoreCache: true });
      console.log("reload requested");
    } else if (mode === "--command") {
      const params = process.argv[4] ? JSON.parse(process.argv[4]) : {};
      console.log(JSON.stringify(await command(value, params), null, 2));
    } else {
      throw new Error("Use --eval EXPRESSION, --screenshot PATH, --reload, or --command METHOD JSON");
    }
  } finally {
    close();
  }
}
