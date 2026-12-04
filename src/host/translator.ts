// Song translation transport, live /models discovery, connection tests, and IndexedDB caching.
// Protocol building, response parsing, and error classification live in src/engine/.

import {
  buildRetryTranslationPrompt,
  buildTranslationPrompt,
  inspectReplyArrayLength,
  parseTranslationResponse,
  translationCacheKey,
  type TranslationMeta,
} from "../engine/aiTranslation.ts";
import {
  isKeySwitchableError,
  keyCooldownMsFor,
  maskApiKey,
  orderApiKeys,
  parseApiKeys,
} from "../engine/apiKeys.ts";
import {
  buildGoogleTranslateRequest,
  buildModelsRequest,
  buildTranslationRequest,
  chunkLinesForGoogle,
  classifyHttpFailure,
  getProviderSpec,
  hashKeyIdentity,
  parseJsonBody,
  parseModelsResponse,
  readGoogleTranslateReply,
  resolveProviderEndpoint,
  sanitizeErrorSnippet,
  type HttpRequestSpec,
  type ModelOption,
  type TranslationError,
  type TranslationProviderId,
} from "../engine/translationProviders.ts";
import { log } from "./log.ts";
import {
  getProviderCredentials,
  getSettings,
  type TranslationSettings,
} from "./settings.ts";
import {
  clearCachedModels,
  clearCachedSongs,
  countCachedSongs,
  getCachedModels,
  getCachedSong,
  putCachedModels,
  putCachedSong,
} from "./translationDb.ts";

export { clearCachedModels };

export function cachedTranslationCount(): Promise<number> {
  return countCachedSongs();
}

export function clearTranslationCache(): Promise<void> {
  return clearCachedSongs();
}

export type TranslationRunOutcome =
  | { readonly ok: true; readonly lines: string[]; readonly fromCache: boolean }
  | { readonly ok: false; readonly aborted: boolean; readonly error?: TranslationError };

export type ModelsFetchResult = {
  readonly models: readonly ModelOption[];
  readonly fromCache: boolean;
  readonly error?: TranslationError;
};

export type ConnectionTestResult = {
  readonly ok: boolean;
  readonly latencyMs: number;
  readonly sample?: string;
  readonly modelCount?: number;
  readonly error?: TranslationError;
};

class RequestFailure extends Error {
  readonly detail: TranslationError;

  constructor(detail: TranslationError) {
    super(detail.message);
    this.detail = detail;
  }
}

/** Keys that recently hit a limit or rejection, mapped to when they may be reused. */
const keyCooldown = new Map<string, number>();
let keyCursor = 0;

/** Deduplicate concurrent /models fetches for the same provider/endpoint/key. */
const inflightModels = new Map<string, Promise<ModelsFetchResult>>();

export function resetTranslatorStateForTests(): void {
  keyCooldown.clear();
  keyCursor = 0;
  inflightModels.clear();
}

export function translationConfigured(
  tSettings: TranslationSettings = getSettings().translation,
): boolean {
  const spec = getProviderSpec(tSettings.provider);
  if (spec.id === "google") return true;
  const creds = getProviderCredentials(tSettings.provider, tSettings);
  const endpoint = resolveProviderEndpoint(tSettings.provider, creds.baseUrl);
  if (endpoint === "") return false;
  if (spec.needsModel && creds.model.trim() === "") return false;
  if (spec.keyRequired && parseApiKeys(creds.apiKey).length === 0) return false;
  return true;
}

function activeEffortFor(tSettings: TranslationSettings): string {
  const spec = getProviderSpec(tSettings.provider);
  if (spec.supportsReasoningEffort) return tSettings.reasoningEffort;
  if (spec.supportsThinkingLevel) return tSettings.thinkingLevel;
  return "";
}

function makeSongCacheKey(
  lines: readonly string[],
  meta: TranslationMeta,
  tSettings: TranslationSettings,
): { key: string; endpoint: string; model: string } {
  const spec = getProviderSpec(tSettings.provider);
  const creds = getProviderCredentials(tSettings.provider, tSettings);
  const endpoint = resolveProviderEndpoint(tSettings.provider, creds.baseUrl);
  const model = spec.needsModel ? creds.model.trim() : "";
  const key = translationCacheKey(
    lines,
    tSettings.provider,
    model,
    tSettings.targetLang,
    spec.supportsPromptOptions ? tSettings.customPrompt : "",
    spec.supportsPromptOptions
      ? { includeSongContext: tSettings.songContext, title: meta.title, artist: meta.artist }
      : { includeSongContext: false },
    endpoint,
    activeEffortFor(tSettings),
  );
  return { key, endpoint, model };
}

/** Fast cache lookup before paying the settle delay or hitting the network. */
export async function lookupCachedSongTranslation(
  lines: readonly string[],
  meta: TranslationMeta,
): Promise<string[] | undefined> {
  const tSettings = getSettings().translation;
  if (!translationConfigured(tSettings) || lines.length === 0) return undefined;
  const { key } = makeSongCacheKey(lines, meta, tSettings);
  return getCachedSong(key, lines.length);
}

async function fetchJson(spec: HttpRequestSpec, signal: AbortSignal): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(spec.url, {
      method: spec.method,
      headers: spec.headers,
      body: spec.body,
      signal,
    });
  } catch (err) {
    if (signal.aborted) throw err;
    const message = err instanceof Error ? sanitizeErrorSnippet(err.message) : "network error";
    throw new RequestFailure({ kind: "network", message: message || "network error" });
  }
  const bodyText = await response.text().catch(() => "");
  if (!response.ok) {
    throw new RequestFailure(
      classifyHttpFailure(response.status, bodyText, response.headers.get("Retry-After"), Date.now()),
    );
  }
  const parsed = parseJsonBody(bodyText);
  if (!parsed.ok) throw new RequestFailure(parsed.error);
  return parsed.data;
}

/**
 * Try each configured key in turn until one answers. Key-specific failures
 * (401/402/403/429) put that key on cooldown (respecting Retry-After) and rotate
 * to the next key for the same song.
 */
async function requestWithKeys<T>(
  keys: readonly string[],
  attempt: (key: string) => Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  if (keys.length === 0) {
    // Custom OpenAI-compatible endpoints (e.g. local Ollama) may not need a key.
    return attempt("");
  }
  const ordered = orderApiKeys(keys, keyCursor, keyCooldown, Date.now());
  let lastError: unknown;
  for (const key of ordered) {
    if (signal.aborted) throw new Error("aborted");
    try {
      const result = await attempt(key);
      keyCursor = keys.indexOf(key);
      keyCooldown.delete(key);
      return result;
    } catch (err) {
      if (err instanceof RequestFailure && isKeySwitchableError(err.detail.kind)) {
        const cooldown = keyCooldownMsFor(err.detail.kind, err.detail.retryAfterMs);
        keyCooldown.set(key, Date.now() + cooldown);
        if (keys.length > 1) {
          log.warn(
            `API key ${maskApiKey(key)} unavailable (${err.detail.message}); trying the next key`,
          );
        }
        lastError = err;
        continue;
      }
      throw err;
    }
  }
  throw lastError ?? new RequestFailure({ kind: "auth", message: "no usable API key" });
}

async function translateChunkGoogle(
  chunk: readonly string[],
  targetLang: string,
  signal: AbortSignal,
): Promise<string[]> {
  const joined = chunk.join("\n");
  const data = await fetchJson(buildGoogleTranslateRequest(joined, targetLang), signal);
  const translated = readGoogleTranslateReply(data);
  const split = translated.split(/\r?\n/u).map((s) => s.trim());
  if (split.length === chunk.length) return split;

  // Google occasionally merges or splits newlines on multi-line blocks; fall back per-line for that chunk only.
  const singleLines: string[] = [];
  for (const line of chunk) {
    if (signal.aborted) throw new Error("aborted");
    if (line.trim() === "") {
      singleLines.push("");
      continue;
    }
    const singleData = await fetchJson(buildGoogleTranslateRequest(line, targetLang), signal);
    singleLines.push(readGoogleTranslateReply(singleData).trim());
  }
  return singleLines;
}

async function translateViaGoogle(
  lines: readonly string[],
  targetLang: string,
  signal: AbortSignal,
): Promise<string[]> {
  const chunks = chunkLinesForGoogle(lines);
  const out: string[] = [];
  for (const chunk of chunks) {
    if (signal.aborted) throw new Error("aborted");
    const translated = await translateChunkGoogle(chunk, targetLang, signal);
    out.push(...translated);
  }
  return out;
}

function stripVerbatimLineNumbering(lines: readonly string[], translated: string[]): string[] {
  return translated.map((target, index) => {
    const source = lines[index]!;
    return target === `${index + 1}. ${source}` ? source : target;
  });
}

function toTranslationError(err: unknown): TranslationError {
  if (err instanceof RequestFailure) return err.detail;
  const message = err instanceof Error ? sanitizeErrorSnippet(err.message) : "translation failed";
  return { kind: "invalid_response", message: message || "translation failed" };
}

/**
 * Translate a whole song. Checks IndexedDB first, rotates API keys with
 * Retry-After cooldowns, performs one bounded retry on line-count mismatch,
 * and never returns partial output.
 */
export async function translateSong(
  lines: readonly string[],
  meta: TranslationMeta,
  signal: AbortSignal,
): Promise<TranslationRunOutcome> {
  const tSettings = getSettings().translation;
  if (!translationConfigured(tSettings) || lines.length === 0) {
    return { ok: false, aborted: false };
  }

  const { key, endpoint, model } = makeSongCacheKey(lines, meta, tSettings);
  const hit = await getCachedSong(key, lines.length);
  if (signal.aborted) return { ok: false, aborted: true };
  if (hit) {
    log.debug("translation cache hit");
    return { ok: true, lines: hit, fromCache: true };
  }

  if (tSettings.provider === "google") {
    log.info(`translating ${lines.length} lines via google`);
    try {
      const translated = await translateViaGoogle(lines, tSettings.targetLang, signal);
      if (signal.aborted) return { ok: false, aborted: true };
      await putCachedSong({
        key,
        title: meta.title ?? "",
        artist: meta.artist ?? "",
        provider: "google",
        model: "",
        targetLang: tSettings.targetLang,
        lines: translated,
        updatedAt: Date.now(),
      });
      return { ok: true, lines: translated, fromCache: false };
    } catch (err) {
      if (signal.aborted) return { ok: false, aborted: true };
      return { ok: false, aborted: false, error: toTranslationError(err) };
    }
  }

  const creds = getProviderCredentials(tSettings.provider, tSettings);
  const keys = parseApiKeys(creds.apiKey);
  const prompt = buildTranslationPrompt(lines, tSettings.targetLang, meta, tSettings.customPrompt, {
    includeSongContext: tSettings.songContext,
  });

  log.info(
    `translating ${lines.length} lines via ${tSettings.provider}/${model}` +
      (keys.length > 1 ? ` (${keys.length} keys available)` : ""),
  );

  const callModel = async (currentPrompt: typeof prompt): Promise<string> => {
    return requestWithKeys(
      keys,
      async (apiKey) => {
        const req = buildTranslationRequest({
          provider: tSettings.provider,
          endpoint,
          apiKey,
          model,
          reasoningEffort: tSettings.reasoningEffort,
          thinkingLevel: tSettings.thinkingLevel,
          ...currentPrompt,
        });
        const data = await fetchJson(req, signal);
        try {
          return req.readReply(data);
        } catch (err) {
          throw new RequestFailure({
            kind: "invalid_response",
            message: err instanceof Error ? err.message : "unexpected response shape",
          });
        }
      },
      signal,
    );
  };

  try {
    let raw = await callModel(prompt);
    if (signal.aborted) return { ok: false, aborted: true };
    let parsed = parseTranslationResponse(raw, lines.length);

    if (!parsed) {
      const actual = inspectReplyArrayLength(raw);
      log.warn(
        `translation reply broke the ${lines.length}-line contract` +
          (actual !== undefined ? ` (got ${actual})` : "") +
          "; retrying once",
      );
      raw = await callModel(buildRetryTranslationPrompt(prompt, lines.length, actual));
      if (signal.aborted) return { ok: false, aborted: true };
      parsed = parseTranslationResponse(raw, lines.length);
    }

    if (!parsed) {
      return {
        ok: false,
        aborted: false,
        error: {
          kind: "line_count",
          message: `reply did not match the ${lines.length}-line contract`,
        },
      };
    }

    const cleaned = stripVerbatimLineNumbering(lines, parsed);
    await putCachedSong({
      key,
      title: meta.title ?? "",
      artist: meta.artist ?? "",
      provider: tSettings.provider,
      model,
      targetLang: tSettings.targetLang,
      lines: cleaned,
      updatedAt: Date.now(),
    });
    return { ok: true, lines: cleaned, fromCache: false };
  } catch (err) {
    if (signal.aborted) return { ok: false, aborted: true };
    return { ok: false, aborted: false, error: toTranslationError(err) };
  }
}

const MODELS_TIMEOUT_MS = 15_000;
const TEST_CONNECTION_TIMEOUT_MS = 25_000;

/**
 * Live `/models` auto-discovery for any AI provider (including Custom
 * OpenAI-compatible proxies), cached in IndexedDB for 24h per endpoint and key.
 */
export async function fetchProviderModels(
  provider: TranslationProviderId,
  options: {
    readonly force?: boolean;
    readonly baseUrl?: string;
    readonly apiKey?: string;
    readonly signal?: AbortSignal;
  } = {},
): Promise<ModelsFetchResult> {
  const spec = getProviderSpec(provider);
  if (!spec.needsModel) return { models: [], fromCache: false };

  const tSettings = getSettings().translation;
  const saved = getProviderCredentials(provider, tSettings);
  const rawBaseUrl = options.baseUrl !== undefined ? options.baseUrl : saved.baseUrl;
  const rawKeys = options.apiKey !== undefined ? options.apiKey : saved.apiKey;
  const endpoint = resolveProviderEndpoint(provider, rawBaseUrl);
  if (endpoint === "") {
    return {
      models: [],
      fromCache: false,
      error: { kind: "bad_request", message: "invalid or empty base URL" },
    };
  }
  const keys = parseApiKeys(rawKeys);
  if (spec.keyRequired && keys.length === 0) {
    return { models: [], fromCache: false };
  }
  const firstKey = keys[0] ?? "";
  const keyHash = hashKeyIdentity(firstKey);
  const cacheKey = `${provider}|${endpoint}|${keyHash}`;

  if (!options.force) {
    const cached = await getCachedModels(cacheKey);
    if (cached && cached.length > 0) {
      return { models: cached, fromCache: true };
    }
  }

  const existing = inflightModels.get(cacheKey);
  if (existing) return existing;

  const task = (async (): Promise<ModelsFetchResult> => {
    const req = buildModelsRequest(provider, endpoint, firstKey);
    if (!req) return { models: [], fromCache: false };

    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), MODELS_TIMEOUT_MS);
    const onExternalAbort = () => controller.abort();
    options.signal?.addEventListener("abort", onExternalAbort, { once: true });

    try {
      const data = await fetchJson(req, controller.signal);
      const models = parseModelsResponse(provider, data);
      if (models.length > 0) {
        await putCachedModels({
          cacheKey,
          provider,
          endpoint,
          keyHash,
          models,
          fetchedAt: Date.now(),
        });
      }
      return { models, fromCache: false };
    } catch (err) {
      if (options.signal?.aborted) return { models: [], fromCache: false };
      if (controller.signal.aborted) {
        return {
          models: [],
          fromCache: false,
          error: { kind: "timeout", message: "model list request timed out" },
        };
      }
      return { models: [], fromCache: false, error: toTranslationError(err) };
    } finally {
      window.clearTimeout(timer);
      options.signal?.removeEventListener("abort", onExternalAbort);
      inflightModels.delete(cacheKey);
    }
  })();

  inflightModels.set(cacheKey, task);
  return task;
}

/**
 * Verify the configured provider, endpoint, key, and (when set) model with one
 * lightweight request so users get immediate feedback in Settings.
 */
export async function testTranslationConnection(
  options: {
    readonly provider?: TranslationProviderId;
    readonly baseUrl?: string;
    readonly apiKey?: string;
    readonly model?: string;
    readonly signal?: AbortSignal;
  } = {},
): Promise<ConnectionTestResult> {
  const tSettings = getSettings().translation;
  const provider = options.provider ?? tSettings.provider;
  const spec = getProviderSpec(provider);
  const saved = getProviderCredentials(provider, tSettings);
  const rawBaseUrl = options.baseUrl !== undefined ? options.baseUrl : saved.baseUrl;
  const rawKeys = options.apiKey !== undefined ? options.apiKey : saved.apiKey;
  const model = (options.model !== undefined ? options.model : saved.model).trim();

  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), TEST_CONNECTION_TIMEOUT_MS);
  const onExternalAbort = () => controller.abort();
  options.signal?.addEventListener("abort", onExternalAbort, { once: true });

  try {
    if (provider === "google") {
      const data = await fetchJson(buildGoogleTranslateRequest("こんにちは", "English"), controller.signal);
      const sample = readGoogleTranslateReply(data).trim();
      return { ok: sample !== "", latencyMs: Date.now() - startedAt, sample };
    }

    const endpoint = resolveProviderEndpoint(provider, rawBaseUrl);
    if (endpoint === "") {
      return {
        ok: false,
        latencyMs: Date.now() - startedAt,
        error: { kind: "bad_request", message: "enter a valid http(s) base URL first" },
      };
    }

    const keys = parseApiKeys(rawKeys);
    if (spec.keyRequired && keys.length === 0) {
      return {
        ok: false,
        latencyMs: Date.now() - startedAt,
        error: { kind: "auth", message: "enter an API key first" },
      };
    }

    if (model === "") {
      const modelsReq = buildModelsRequest(provider, endpoint, keys[0] ?? "");
      if (!modelsReq) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: { kind: "bad_request", message: "choose or enter a model first" },
        };
      }
      const data = await fetchJson(modelsReq, controller.signal);
      const models = parseModelsResponse(provider, data);
      return { ok: true, latencyMs: Date.now() - startedAt, modelCount: models.length };
    }

    const prompt = buildTranslationPrompt(["こんにちは"], "English", {}, "", {
      includeSongContext: false,
    });
    const req = buildTranslationRequest({
      provider,
      endpoint,
      apiKey: keys[0] ?? "",
      model,
      reasoningEffort: tSettings.reasoningEffort,
      thinkingLevel: tSettings.thinkingLevel,
      ...prompt,
    });
    const data = await fetchJson(req, controller.signal);
    const raw = req.readReply(data);
    const parsed = parseTranslationResponse(raw, 1);
    return {
      ok: true,
      latencyMs: Date.now() - startedAt,
      sample: parsed?.[0] ?? raw.trim().slice(0, 60),
    };
  } catch (err) {
    if (controller.signal.aborted && !options.signal?.aborted) {
      return {
        ok: false,
        latencyMs: Date.now() - startedAt,
        error: { kind: "timeout", message: "connection test timed out" },
      };
    }
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: toTranslationError(err),
    };
  } finally {
    window.clearTimeout(timer);
    options.signal?.removeEventListener("abort", onExternalAbort);
  }
}
