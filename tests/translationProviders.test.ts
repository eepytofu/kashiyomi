import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  buildGoogleTranslateRequest,
  buildModelsRequest,
  buildTranslationRequest,
  chunkLinesForGoogle,
  classifyHttpFailure,
  inferPresetFromBaseUrl,
  normalizeBaseUrl,
  parseJsonBody,
  parseModelsResponse,
  parseRetryAfterMs,
  readGoogleTranslateReply,
  sanitizeErrorSnippet,
} from "../src/engine/translationProviders.ts";
import { resolveGoogleTargetCode } from "../src/engine/translationLanguages.ts";

test("normalizeBaseUrl strips trailing endpoints and rejects non-http URLs", () => {
  assert.equal(normalizeBaseUrl("https://api.example.com/v1/"), "https://api.example.com/v1");
  assert.equal(
    normalizeBaseUrl("https://api.example.com/v1/chat/completions"),
    "https://api.example.com/v1",
  );
  assert.equal(
    normalizeBaseUrl("http://localhost:11434/v1/models/"),
    "http://localhost:11434/v1",
  );
  assert.equal(normalizeBaseUrl("ftp://example.com/v1"), "");
  assert.equal(normalizeBaseUrl("not a url"), "");
});

test("inferPresetFromBaseUrl maps official URLs to presets and proxies to custom", () => {
  assert.equal(inferPresetFromBaseUrl("https://api.openai.com/v1"), "openai");
  assert.equal(inferPresetFromBaseUrl("https://api.deepseek.com/v1/"), "deepseek");
  assert.equal(inferPresetFromBaseUrl("https://openrouter.ai/api/v1"), "openrouter");
  assert.equal(inferPresetFromBaseUrl("https://api.x.ai/v1"), "grok");
  assert.equal(inferPresetFromBaseUrl("https://my-proxy.example/v1"), "custom");
});

test("buildModelsRequest builds provider-native headers and skips google", () => {
  assert.equal(buildModelsRequest("google", "https://translate.googleapis.com", ""), undefined);

  const gemini = buildModelsRequest("gemini", "https://generativelanguage.googleapis.com/v1beta", "AQ.test");
  assert.equal(gemini?.url, "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000");
  assert.equal(gemini?.headers["x-goog-api-key"], "AQ.test");

  const claude = buildModelsRequest("anthropic", "https://api.anthropic.com/v1", "sk-ant-key");
  assert.equal(claude?.headers["anthropic-version"], "2026-10-21");
  assert.equal(claude?.headers["anthropic-dangerous-direct-browser-access"], "true");
  assert.equal(claude?.headers["x-api-key"], "sk-ant-key");

  const custom = buildModelsRequest("custom", "http://localhost:11434/v1", "");
  assert.equal(custom?.url, "http://localhost:11434/v1/models");
  assert.equal(custom?.headers.Authorization, undefined);
});

test("parseModelsResponse parses live catalogs without hardcoded fallbacks", () => {
  assert.deepEqual(parseModelsResponse("openai", {}), []);
  assert.deepEqual(
    parseModelsResponse("openai", {
      data: [
        { id: "gpt-5.6" },
        { id: "text-embedding-3-large" },
        { id: "gpt-5.6-2026-09-01" },
        { id: "o4-mini" },
      ],
    }).map((m) => m.id),
    ["o4-mini", "gpt-5.6"],
  );

  assert.deepEqual(
    parseModelsResponse("gemini", {
      models: [
        {
          name: "models/gemini-4-flash",
          displayName: "Gemini 4 Flash",
          supportedGenerationMethods: ["generateContent"],
        },
        {
          name: "models/text-embedding-005",
          supportedGenerationMethods: ["embedContent"],
        },
        {
          name: "models/gemini-4-tts",
          supportedGenerationMethods: ["generateContent"],
        },
      ],
    }),
    [{ id: "gemini-4-flash", label: "Gemini 4 Flash" }],
  );

  assert.deepEqual(
    parseModelsResponse("anthropic", {
      data: [{ id: "claude-sonnet-5-5", display_name: "Claude Sonnet 5.5" }],
    }),
    [{ id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" }],
  );

  assert.deepEqual(
    parseModelsResponse("custom", { data: [{ id: "my-proxy-model(high)" }] }),
    [{ id: "my-proxy-model(high)", label: "my-proxy-model(high)" }],
  );
});

test("buildTranslationRequest omits sampling fields and applies optional effort/thinking", () => {
  const openai = buildTranslationRequest({
    provider: "openai",
    endpoint: "https://api.openai.com/v1",
    apiKey: "sk-key",
    model: "test-model",
    system: "sys",
    user: "usr",
    reasoningEffort: "max",
  });
  const openaiBody = JSON.parse(openai.body!);
  assert.equal(openaiBody.temperature, undefined);
  assert.equal(openaiBody.max_tokens, undefined);
  assert.equal(openaiBody.reasoning_effort, "max");

  const gemini = buildTranslationRequest({
    provider: "gemini",
    endpoint: "https://generativelanguage.googleapis.com/v1beta",
    apiKey: "AQ.key",
    model: "models/gemini-test",
    system: "sys",
    user: "usr",
    thinkingLevel: "LOW",
  });
  assert.match(gemini.url, /\/models\/gemini-test:generateContent$/);
  const geminiBody = JSON.parse(gemini.body!);
  assert.equal(geminiBody.generationConfig.responseMimeType, "application/json");
  assert.deepEqual(geminiBody.generationConfig.thinkingConfig, { thinkingLevel: "LOW" });
  assert.equal(
    gemini.readReply({
      candidates: [
        { content: { parts: [{ text: "internal thought", thought: true }, { text: '["hi"]' }] } },
      ],
    }),
    '["hi"]',
  );

  const claude = buildTranslationRequest({
    provider: "anthropic",
    endpoint: "https://api.anthropic.com/v1",
    apiKey: "sk-ant-key",
    model: "claude-sonnet-5-5",
    system: "sys",
    user: "usr",
  });
  assert.equal(claude.headers["anthropic-version"], "2026-10-21");
  const claudeBody = JSON.parse(claude.body!);
  assert.equal(claudeBody.temperature, undefined);
  assert.equal(
    claude.readReply({
      content: [{ type: "thinking", text: "hmm" }, { type: "text", text: '["hello"]' }],
    }),
    '["hello"]',
  );
});

test("Google Translate helpers map language labels, chunk safely, and parse responses", () => {
  assert.equal(resolveGoogleTargetCode("English"), "en");
  assert.equal(resolveGoogleTargetCode("简体中文"), "zh-CN");
  assert.equal(resolveGoogleTargetCode("Bahasa Indonesia"), "id");
  assert.equal(resolveGoogleTargetCode("fr"), "fr");

  const chunks = chunkLinesForGoogle(Array.from({ length: 80 }, (_, i) => `これはテストの歌詞行 ${i}`));
  assert.ok(chunks.length > 1);
  assert.equal(chunks.flat().length, 80);

  const req = buildGoogleTranslateRequest("雨\n風", "English");
  assert.match(req.url, /tl=en/);
  assert.equal(readGoogleTranslateReply([[["Rain\n", "雨\n"], ["Wind", "風"]]]), "Rain\nWind");
});

test("classifies HTTP errors, parses Retry-After, detects HTML, and redacts keys", () => {
  assert.equal(classifyHttpFailure(401, '{"error":{"message":"bad key sk-secret123456"}}', null, 0).kind, "auth");
  assert.match(
    classifyHttpFailure(401, '{"error":{"message":"bad key sk-secret123456"}}', null, 0).message,
    /\[redacted\]/,
  );
  assert.equal(sanitizeErrorSnippet("failed with AQ.Ab8RN6abcdef123"), "failed with [redacted]");
  assert.equal(classifyHttpFailure(429, "rate limit per day", null, 0).retryAfterMs, 60 * 60 * 1000);
  assert.equal(parseRetryAfterMs("30", "", 0), 30_000);

  const html = parseJsonBody("<html><body>502 Bad Gateway</body></html>");
  assert.equal(html.ok, false);
  if (!html.ok) assert.match(html.error.message, /HTML instead of JSON/);
});
