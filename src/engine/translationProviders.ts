// Provider specs, endpoint normalization, live /models parsing, request/response
// builders, Google Translate batching, and HTTP error classification. Pure: no
// network, DOM, or storage.

import type { TranslationPrompt } from "./aiTranslation.ts";
import { resolveGoogleTargetCode } from "./translationLanguages.ts";

export type TranslationProviderId =
  | "google"
  | "openai"
  | "gemini"
  | "anthropic"
  | "deepseek"
  | "openrouter"
  | "grok"
  | "custom";

export type ProviderWireFormat = "google" | "openai" | "gemini" | "anthropic";

export type ReasoningEffort = "" | "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

export const REASONING_EFFORTS: readonly ReasoningEffort[] = [
  "",
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

export type GeminiThinkingLevel = "" | "MINIMAL" | "LOW" | "MEDIUM" | "HIGH";

export const GEMINI_THINKING_LEVELS: readonly GeminiThinkingLevel[] = [
  "",
  "MINIMAL",
  "LOW",
  "MEDIUM",
  "HIGH",
];

export const TIMEOUT_CHOICES_SECONDS = [60, 120, 180, 300, 600] as const;
export const DEFAULT_TIMEOUT_SECONDS = 180;
export const MIN_TIMEOUT_SECONDS = 15;
export const MAX_TIMEOUT_SECONDS = 600;

export type ProviderSpec = {
  readonly id: TranslationProviderId;
  readonly label: string;
  readonly format: ProviderWireFormat;
  readonly defaultBaseUrl: string;
  readonly customBaseUrl: boolean;
  readonly needsKey: boolean;
  readonly keyRequired: boolean;
  readonly needsModel: boolean;
  readonly keyPlaceholder: string;
  readonly supportsReasoningEffort: boolean;
  readonly supportsThinkingLevel: boolean;
  readonly supportsPromptOptions: boolean;
};

export const TRANSLATION_PROVIDERS: readonly ProviderSpec[] = [
  {
    id: "google",
    label: "Google Translate",
    format: "google",
    defaultBaseUrl: "https://translate.googleapis.com",
    customBaseUrl: false,
    needsKey: false,
    keyRequired: false,
    needsModel: false,
    keyPlaceholder: "",
    supportsReasoningEffort: false,
    supportsThinkingLevel: false,
    supportsPromptOptions: false,
  },
  {
    id: "openai",
    label: "OpenAI",
    format: "openai",
    defaultBaseUrl: "https://api.openai.com/v1",
    customBaseUrl: false,
    needsKey: true,
    keyRequired: true,
    needsModel: true,
    keyPlaceholder: "sk-...",
    supportsReasoningEffort: true,
    supportsThinkingLevel: false,
    supportsPromptOptions: true,
  },
  {
    id: "gemini",
    label: "Gemini",
    format: "gemini",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
    customBaseUrl: false,
    needsKey: true,
    keyRequired: true,
    needsModel: true,
    keyPlaceholder: "AIza... / AQ...",
    supportsReasoningEffort: false,
    supportsThinkingLevel: true,
    supportsPromptOptions: true,
  },
  {
    id: "anthropic",
    label: "Claude (Anthropic)",
    format: "anthropic",
    defaultBaseUrl: "https://api.anthropic.com/v1",
    customBaseUrl: false,
    needsKey: true,
    keyRequired: true,
    needsModel: true,
    keyPlaceholder: "sk-ant-...",
    supportsReasoningEffort: false,
    supportsThinkingLevel: false,
    supportsPromptOptions: true,
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    format: "openai",
    defaultBaseUrl: "https://api.deepseek.com/v1",
    customBaseUrl: false,
    needsKey: true,
    keyRequired: true,
    needsModel: true,
    keyPlaceholder: "sk-...",
    supportsReasoningEffort: true,
    supportsThinkingLevel: false,
    supportsPromptOptions: true,
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    format: "openai",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    customBaseUrl: false,
    needsKey: true,
    keyRequired: true,
    needsModel: true,
    keyPlaceholder: "sk-or-...",
    supportsReasoningEffort: true,
    supportsThinkingLevel: false,
    supportsPromptOptions: true,
  },
  {
    id: "grok",
    label: "Grok (xAI)",
    format: "openai",
    defaultBaseUrl: "https://api.x.ai/v1",
    customBaseUrl: false,
    needsKey: true,
    keyRequired: true,
    needsModel: true,
    keyPlaceholder: "xai-...",
    supportsReasoningEffort: true,
    supportsThinkingLevel: false,
    supportsPromptOptions: true,
  },
  {
    id: "custom",
    label: "Custom (OpenAI-compatible)",
    format: "openai",
    defaultBaseUrl: "",
    customBaseUrl: true,
    needsKey: true,
    keyRequired: false,
    needsModel: true,
    keyPlaceholder: "sk-...",
    supportsReasoningEffort: true,
    supportsThinkingLevel: false,
    supportsPromptOptions: true,
  },
];

const SPEC_MAP = new Map<string, ProviderSpec>(
  TRANSLATION_PROVIDERS.map((spec) => [spec.id, spec]),
);

export function isTranslationProviderId(value: unknown): value is TranslationProviderId {
  return typeof value === "string" && SPEC_MAP.has(value);
}

export function getProviderSpec(id: TranslationProviderId): ProviderSpec {
  return SPEC_MAP.get(id) ?? SPEC_MAP.get("openai")!;
}

export function clampTimeoutSeconds(value: unknown): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return DEFAULT_TIMEOUT_SECONDS;
  return Math.min(MAX_TIMEOUT_SECONDS, Math.max(MIN_TIMEOUT_SECONDS, Math.round(num)));
}

export function normalizeReasoningEffort(value: unknown): ReasoningEffort {
  if (typeof value !== "string") return "";
  return (REASONING_EFFORTS as readonly string[]).includes(value)
    ? (value as ReasoningEffort)
    : "";
}

export function normalizeGeminiThinkingLevel(value: unknown): GeminiThinkingLevel {
  if (typeof value !== "string") return "";
  const upper = value.toUpperCase();
  return (GEMINI_THINKING_LEVELS as readonly string[]).includes(upper)
    ? (upper as GeminiThinkingLevel)
    : "";
}

/**
 * Clean up a user-entered OpenAI-compatible base URL so pasting a full
 * `/chat/completions` or `/models` URL still resolves both routes cleanly.
 */
export function normalizeBaseUrl(raw: string | undefined): string {
  const trimmed = (raw ?? "").trim();
  if (trimmed === "") return "";
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return "";
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
  let pathname = parsed.pathname.replace(/\/+$/u, "");
  pathname = pathname.replace(/\/(?:chat\/completions|models)$/iu, "");
  return `${parsed.origin}${pathname}`;
}

export function resolveProviderEndpoint(
  provider: TranslationProviderId,
  customBaseUrl?: string,
): string {
  const spec = getProviderSpec(provider);
  if (!spec.customBaseUrl) return spec.defaultBaseUrl;
  return normalizeBaseUrl(customBaseUrl);
}

/** Match a legacy OpenAI base URL to a first-class preset when migrating settings. */
export function inferPresetFromBaseUrl(raw: string | undefined): TranslationProviderId {
  const normalized = normalizeBaseUrl(raw);
  if (normalized === "") return "openai";
  for (const spec of TRANSLATION_PROVIDERS) {
    if (!spec.customBaseUrl && spec.format === "openai" && spec.defaultBaseUrl === normalized) {
      return spec.id;
    }
  }
  return "custom";
}

export type ModelOption = {
  readonly id: string;
  readonly label: string;
};

export type HttpRequestSpec = {
  readonly url: string;
  readonly method: "GET" | "POST";
  readonly headers: Record<string, string>;
  readonly body?: string;
};

export type TranslationCallOptions = TranslationPrompt & {
  readonly provider: TranslationProviderId;
  readonly endpoint: string;
  readonly apiKey: string;
  readonly model: string;
  readonly reasoningEffort?: ReasoningEffort;
  readonly thinkingLevel?: GeminiThinkingLevel;
};

export type TranslationRequestSpec = HttpRequestSpec & {
  readonly readReply: (data: unknown) => string;
};

// Anthropic 2026-10-21 removes legacy sampling fields (temperature/top_p/top_k) and
// is the current standard Messages API version.
const ANTHROPIC_VERSION = "2026-10-21";
// Anthropic requires max_tokens on every Messages request; keep room for whole songs.
const ANTHROPIC_MAX_TOKENS = 8192;

export function buildModelsRequest(
  provider: TranslationProviderId,
  endpoint: string,
  apiKey: string,
): HttpRequestSpec | undefined {
  const spec = getProviderSpec(provider);
  if (!spec.needsModel || endpoint === "") return undefined;
  if (spec.format === "gemini") {
    return {
      url: `${endpoint}/models?pageSize=1000`,
      method: "GET",
      headers: apiKey ? { "x-goog-api-key": apiKey } : {},
    };
  }
  if (spec.format === "anthropic") {
    const headers: Record<string, string> = {
      "anthropic-version": ANTHROPIC_VERSION,
      "anthropic-dangerous-direct-browser-access": "true",
    };
    if (apiKey) headers["x-api-key"] = apiKey;
    return {
      url: `${endpoint}/models?limit=100`,
      method: "GET",
      headers,
    };
  }
  const headers: Record<string, string> = {};
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  return {
    url: `${endpoint}/models`,
    method: "GET",
    headers,
  };
}

function readOpenAiReply(data: unknown): string {
  const record = data as {
    choices?: {
      message?: { content?: string | { type?: string; text?: string }[] | null };
      text?: string;
    }[];
  };
  const choice = record?.choices?.[0];
  const content = choice?.message?.content;
  if (typeof content === "string" && content.trim() !== "") return content;
  if (Array.isArray(content)) {
    const joined = content
      .filter((part) => part && typeof part.text === "string" && part.type !== "thinking" && part.type !== "reasoning")
      .map((part) => part.text ?? "")
      .join("");
    if (joined.trim() !== "") return joined;
  }
  if (typeof choice?.text === "string" && choice.text.trim() !== "") return choice.text;
  throw new Error("no content in response");
}

function readGeminiReply(data: unknown): string {
  const record = data as {
    candidates?: {
      content?: { parts?: { text?: string; thought?: boolean }[] };
    }[];
  };
  const parts = record?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts) || parts.length === 0) {
    throw new Error("no candidates in response");
  }
  // Thinking-enabled Gemini models include thought parts ahead of the answer.
  const visible = parts
    .filter((part) => part && !part.thought && typeof part.text === "string")
    .map((part) => part.text ?? "")
    .join("");
  if (visible.trim() !== "") return visible;
  throw new Error("no text parts in response");
}

function readAnthropicReply(data: unknown): string {
  const record = data as {
    content?: { type?: string; text?: string }[];
  };
  if (!Array.isArray(record?.content)) {
    throw new Error("no content in response");
  }
  const text = record.content
    .filter((block) => block && block.type === "text" && typeof block.text === "string")
    .map((block) => block.text ?? "")
    .join("");
  if (text.trim() !== "") return text;
  throw new Error("no text blocks in response");
}

export function buildTranslationRequest(options: TranslationCallOptions): TranslationRequestSpec {
  const spec = getProviderSpec(options.provider);
  if (spec.format === "gemini") {
    const modelId = options.model.trim().replace(/^models\//u, "");
    const generationConfig: Record<string, unknown> = {
      responseMimeType: "application/json",
    };
    const thinkingLevel = normalizeGeminiThinkingLevel(options.thinkingLevel);
    if (thinkingLevel !== "") {
      generationConfig.thinkingConfig = { thinkingLevel };
    }
    return {
      url: `${options.endpoint}/models/${encodeURIComponent(modelId)}:generateContent`,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(options.apiKey ? { "x-goog-api-key": options.apiKey } : {}),
      },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: options.system }] },
        contents: [{ role: "user", parts: [{ text: options.user }] }],
        generationConfig,
      }),
      readReply: readGeminiReply,
    };
  }

  if (spec.format === "anthropic") {
    return {
      url: `${options.endpoint}/messages`,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "anthropic-version": ANTHROPIC_VERSION,
        "anthropic-dangerous-direct-browser-access": "true",
        ...(options.apiKey ? { "x-api-key": options.apiKey } : {}),
      },
      body: JSON.stringify({
        model: options.model.trim(),
        max_tokens: ANTHROPIC_MAX_TOKENS,
        system: options.system,
        messages: [{ role: "user", content: options.user }],
      }),
      readReply: readAnthropicReply,
    };
  }

  // Omit temperature and max_tokens so reasoning models and proxies do not reject
  // unsupported parameters or truncate mid-thought.
  const payload: Record<string, unknown> = {
    model: options.model.trim(),
    messages: [
      { role: "system", content: options.system },
      { role: "user", content: options.user },
    ],
  };
  const effort = normalizeReasoningEffort(options.reasoningEffort);
  if (spec.supportsReasoningEffort && effort !== "") {
    payload.reasoning_effort = effort;
  }

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (options.apiKey) headers.Authorization = `Bearer ${options.apiKey}`;
  return {
    url: `${options.endpoint}/chat/completions`,
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    readReply: readOpenAiReply,
  };
}

/** Max encoded query length per Google Translate GET request to stay well under URL limits. */
const GOOGLE_CHUNK_MAX_ENCODED = 1500;

export function chunkLinesForGoogle(lines: readonly string[]): string[][] {
  const chunks: string[][] = [];
  let current: string[] = [];
  let encodedLen = 0;
  for (const line of lines) {
    const clean = line.replace(/\r?\n+/gu, " ");
    const pieceLen = encodeURIComponent(clean).length + 3;
    if (current.length > 0 && encodedLen + pieceLen > GOOGLE_CHUNK_MAX_ENCODED) {
      chunks.push(current);
      current = [];
      encodedLen = 0;
    }
    current.push(clean);
    encodedLen += pieceLen;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

export function buildGoogleTranslateRequest(
  text: string,
  targetLang: string,
): HttpRequestSpec {
  const tl = resolveGoogleTargetCode(targetLang);
  const url =
    `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto` +
    `&tl=${encodeURIComponent(tl)}&dt=t&q=${encodeURIComponent(text)}`;
  return { url, method: "GET", headers: {} };
}

export function readGoogleTranslateReply(data: unknown): string {
  if (!Array.isArray(data) || !Array.isArray(data[0])) {
    throw new Error("unexpected Google Translate response");
  }
  let out = "";
  for (const segment of data[0] as unknown[]) {
    if (Array.isArray(segment) && typeof segment[0] === "string") {
      out += segment[0];
    }
  }
  return out;
}

const OPENAI_NON_CHAT =
  /(?:embedding|whisper|tts|dall-e|moderation|audio|realtime|transcribe|image|sora|babbage|davinci|instruct|codex-edit|-\d{4}-\d{2}-\d{2}$)/i;
const GEMINI_NON_CHAT =
  /(?:embedding|aqa|imagen|veo|tts|audio|live|transcribe|robotics|computer-use|image)/i;
const GROK_NON_CHAT = /(?:image|imagine|video)/i;

function dedupeModels(list: readonly ModelOption[]): ModelOption[] {
  const seen = new Set<string>();
  const result: ModelOption[] = [];
  for (const item of list) {
    const id = item.id.trim();
    if (id === "" || seen.has(id)) continue;
    seen.add(id);
    result.push({ id, label: item.label.trim() || id });
  }
  return result;
}

function sortNewestFirst(list: ModelOption[]): ModelOption[] {
  return [...list].sort((a, b) => b.id.localeCompare(a.id, undefined, { numeric: true }));
}

/**
 * Parse a live `/models` response into selectable chat models. Returns an empty
 * list when the payload shape is unexpected; no hardcoded fallback models.
 */
export function parseModelsResponse(provider: TranslationProviderId, data: unknown): ModelOption[] {
  const spec = getProviderSpec(provider);
  if (!spec.needsModel) return [];
  const record = data as Record<string, unknown> | null;
  if (!record || typeof record !== "object") return [];

  if (spec.format === "gemini") {
    const raw = Array.isArray(record.models) ? record.models : [];
    const parsed: ModelOption[] = [];
    for (const entry of raw) {
      if (!entry || typeof entry !== "object") continue;
      const item = entry as {
        name?: unknown;
        displayName?: unknown;
        supportedGenerationMethods?: unknown;
      };
      if (
        !Array.isArray(item.supportedGenerationMethods) ||
        !item.supportedGenerationMethods.includes("generateContent")
      ) {
        continue;
      }
      const id = String(item.name ?? "").replace(/^models\//u, "").trim();
      if (id === "" || GEMINI_NON_CHAT.test(id)) continue;
      const label = typeof item.displayName === "string" && item.displayName.trim() !== ""
        ? item.displayName.trim()
        : id;
      parsed.push({ id, label });
    }
    return sortNewestFirst(dedupeModels(parsed));
  }

  if (spec.format === "anthropic") {
    const raw = Array.isArray(record.data) ? record.data : [];
    const parsed: ModelOption[] = [];
    for (const entry of raw) {
      if (!entry || typeof entry !== "object") continue;
      const item = entry as { id?: unknown; display_name?: unknown };
      const id = String(item.id ?? "").trim();
      if (id === "") continue;
      const label = typeof item.display_name === "string" && item.display_name.trim() !== ""
        ? item.display_name.trim()
        : id;
      parsed.push({ id, label });
    }
    return dedupeModels(parsed);
  }

  // OpenAI-compatible: standard `{ data: [{ id, name? }] }`, plus `{ models: [...] }` fallback.
  const raw = Array.isArray(record.data)
    ? record.data
    : Array.isArray(record.models)
      ? record.models
      : [];
  const parsed: ModelOption[] = [];
  for (const entry of raw) {
    if (typeof entry === "string") {
      parsed.push({ id: entry, label: entry });
      continue;
    }
    if (!entry || typeof entry !== "object") continue;
    const item = entry as { id?: unknown; name?: unknown; display_name?: unknown };
    const id = String(item.id ?? item.name ?? "").trim();
    if (id === "") continue;
    if (provider === "openai" && OPENAI_NON_CHAT.test(id)) continue;
    if (provider === "grok" && GROK_NON_CHAT.test(id)) continue;
    const display = typeof item.display_name === "string" && item.display_name.trim() !== ""
      ? item.display_name.trim()
      : typeof item.name === "string" && item.name.trim() !== "" && item.name !== id
        ? `${item.name.trim()} (${id})`
        : id;
    parsed.push({ id, label: display });
  }
  const deduped = dedupeModels(parsed);
  return provider === "openrouter" || provider === "custom"
    ? deduped
    : sortNewestFirst(deduped);
}

export type TranslationErrorKind =
  | "timeout"
  | "auth"
  | "quota"
  | "rate_limit"
  | "not_found"
  | "bad_request"
  | "server"
  | "network"
  | "invalid_response"
  | "line_count";

export type TranslationError = {
  readonly kind: TranslationErrorKind;
  readonly status?: number;
  readonly message: string;
  readonly retryAfterMs?: number;
};

const MAX_RETRY_AFTER_MS = 24 * 60 * 60 * 1000;
const MIN_RETRY_AFTER_MS = 5_000;

export function parseRetryAfterMs(
  retryAfterHeader: string | null | undefined,
  bodyText: string,
  now: number,
): number | undefined {
  const header = (retryAfterHeader ?? "").trim();
  if (header !== "") {
    const seconds = Number(header);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(MAX_RETRY_AFTER_MS, Math.max(MIN_RETRY_AFTER_MS, Math.round(seconds * 1000)));
    }
    const parsedDate = Date.parse(header);
    if (Number.isFinite(parsedDate)) {
      const delta = parsedDate - now;
      return Math.min(MAX_RETRY_AFTER_MS, Math.max(MIN_RETRY_AFTER_MS, delta));
    }
  }
  if (/\bper day\b|\bdaily\b/iu.test(bodyText)) return 60 * 60 * 1000;
  if (/\bper hour\b|\bhourly\b/iu.test(bodyText)) return 15 * 60 * 1000;
  return undefined;
}

export function sanitizeErrorSnippet(text: string): string {
  return text
    .replace(/\b(?:sk|xai|gsk)[\w-]{8,}\b/gu, "[redacted]")
    .replace(/\bAIza[\w-]{8,}\b/gu, "[redacted]")
    .replace(/\bAQ\.[\w.-]{8,}\b/gu, "[redacted]")
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, 180);
}

function extractApiErrorMessage(bodyText: string): string {
  const trimmed = bodyText.trim();
  if (trimmed === "") return "";
  if (trimmed.startsWith("<")) return "endpoint returned HTML instead of JSON";
  try {
    const parsed = JSON.parse(trimmed) as {
      error?: string | { message?: unknown };
      message?: unknown;
      detail?: unknown;
    };
    const msg =
      typeof parsed?.error === "string"
        ? parsed.error
        : typeof parsed?.error?.message === "string"
          ? parsed.error.message
          : typeof parsed?.message === "string"
            ? parsed.message
            : typeof parsed?.detail === "string"
              ? parsed.detail
              : "";
    if (msg !== "") return sanitizeErrorSnippet(msg);
  } catch {
    // Plain-text error body; fall through to sanitized snippet.
  }
  return sanitizeErrorSnippet(trimmed);
}

export function classifyHttpFailure(
  status: number,
  bodyText: string,
  retryAfterHeader: string | null | undefined,
  now: number,
): TranslationError {
  const detail = extractApiErrorMessage(bodyText);
  const suffix = detail ? `: ${detail}` : "";
  if (status === 401 || status === 403) {
    return { kind: "auth", status, message: `HTTP ${status}${suffix}` };
  }
  if (status === 402) {
    return { kind: "quota", status, message: `HTTP ${status}${suffix}` };
  }
  if (status === 429) {
    return {
      kind: "rate_limit",
      status,
      message: `HTTP 429${suffix}`,
      retryAfterMs: parseRetryAfterMs(retryAfterHeader, bodyText, now),
    };
  }
  if (status === 404) {
    return { kind: "not_found", status, message: `HTTP 404${suffix}` };
  }
  if (status === 400 || status === 422) {
    return { kind: "bad_request", status, message: `HTTP ${status}${suffix}` };
  }
  if (status === 408 || status >= 500) {
    return { kind: "server", status, message: `HTTP ${status}${suffix}` };
  }
  return { kind: "bad_request", status, message: `HTTP ${status}${suffix}` };
}

export function parseJsonBody(
  bodyText: string,
): { ok: true; data: unknown } | { ok: false; error: TranslationError } {
  const trimmed = bodyText.trim();
  if (trimmed === "") {
    return { ok: false, error: { kind: "invalid_response", message: "empty response body" } };
  }
  if (trimmed.startsWith("<")) {
    return {
      ok: false,
      error: { kind: "invalid_response", message: "endpoint returned HTML instead of JSON" },
    };
  }
  try {
    return { ok: true, data: JSON.parse(trimmed) };
  } catch {
    return {
      ok: false,
      error: {
        kind: "invalid_response",
        message: `invalid JSON response: ${sanitizeErrorSnippet(trimmed)}`,
      },
    };
  }
}

/** Stable short hash for scoping cached model lists to an API key without storing the key. */
export function hashKeyIdentity(value: string): string {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash.toString(36);
}
