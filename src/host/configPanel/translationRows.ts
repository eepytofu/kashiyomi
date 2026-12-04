// Translation settings card: clean setup order, per-provider credentials, live
// /models discovery, connection test, and IndexedDB cache controls.

import { parseApiKeys } from "../../engine/apiKeys.ts";
import { COMMON_TARGET_LANGS } from "../../engine/translationLanguages.ts";
import {
  GEMINI_THINKING_LEVELS,
  getProviderSpec,
  normalizeBaseUrl,
  REASONING_EFFORTS,
  TIMEOUT_CHOICES_SECONDS,
  TRANSLATION_PROVIDERS,
  type GeminiThinkingLevel,
  type ModelOption,
  type ReasoningEffort,
  type TranslationProviderId,
} from "../../engine/translationProviders.ts";
import { rescanTranslation } from "../annotator.ts";
import {
  t,
  tKeysConfigured,
  tModelsLoaded,
  tSeconds,
  tSongsCached,
  type StringKey,
} from "../i18n.ts";
import {
  getProviderCredentials,
  getSettings,
  updateProviderCredentials,
  updateTranslationSettings,
} from "../settings.ts";
import { resetTranslation, stopPendingTranslation } from "../translationLane.ts";
import {
  cachedTranslationCount,
  clearTranslationCache,
  fetchProviderModels,
  testTranslationConnection,
} from "../translator.ts";
import { dropdown, type DropdownOption } from "./dropdown.ts";
import { onPanelTeardown } from "./lifecycle.ts";
import { card, row, rowText, textInput } from "./rows.ts";

const CUSTOM_SENTINEL = "__custom__";

function providerDisplayLabel(id: TranslationProviderId): string {
  if (id === "google") return t("aiProviderGoogle");
  if (id === "custom") return t("aiProviderCustom");
  return getProviderSpec(id).label;
}

function effortLabel(effort: ReasoningEffort): string {
  const map: Record<ReasoningEffort, StringKey> = {
    "": "aiEffortDefault",
    none: "aiEffortNone",
    minimal: "aiEffortMinimal",
    low: "aiEffortLow",
    medium: "aiEffortMedium",
    high: "aiEffortHigh",
    xhigh: "aiEffortXHigh",
    max: "aiEffortMax",
  };
  return t(map[effort]);
}

function thinkingLevelLabel(level: GeminiThinkingLevel): string {
  const map: Record<GeminiThinkingLevel, StringKey> = {
    "": "aiEffortDefault",
    MINIMAL: "aiEffortMinimal",
    LOW: "aiEffortLow",
    MEDIUM: "aiEffortMedium",
    HIGH: "aiEffortHigh",
  };
  return t(map[level]);
}

function buildSwitch(checked: boolean, onChange: (value: boolean) => void): HTMLElement {
  const toggle = document.createElement("label");
  toggle.className = "kc-switch";
  const box = document.createElement("input");
  box.type = "checkbox";
  box.checked = checked;
  box.onchange = () => onChange(box.checked);
  const track = document.createElement("span");
  track.className = "kc-track";
  toggle.appendChild(box);
  toggle.appendChild(track);
  return toggle;
}

function setStatus(el: HTMLElement, text: string, tone: "muted" | "ok" | "err" = "muted"): void {
  el.textContent = text;
  el.className =
    tone === "ok"
      ? "kc-status kc-status-ok"
      : tone === "err"
        ? "kc-status kc-status-err"
        : "kc-status";
  el.style.display = text === "" ? "none" : "";
}

function cacheDesc(count: number): string {
  const desc = t("aiClearCacheDesc");
  const stored = `(${tSongsCached(count)})`;
  return desc === "" ? stored : `${desc} ${stored}`;
}

export function buildTranslationCard(): HTMLElement {
  const box = card();
  const teardownController = new AbortController();
  let disposed = false;
  onPanelTeardown(() => {
    disposed = true;
    teardownController.abort();
  });

  // 1. Enable toggle (top row; collapses every dependent row when off).
  const enableRow = row();
  enableRow.appendChild(rowText(t("aiAuto"), t("aiAutoDesc")));
  enableRow.appendChild(
    buildSwitch(getSettings().translation.enabled, (checked) => {
      updateTranslationSettings({ enabled: checked });
      syncVisibility();
      if (checked) {
        void loadModels(false);
        rescanTranslation();
      } else {
        rescanTranslation();
      }
    }),
  );

  // 2. Provider selector.
  const providerRowEl = row();
  providerRowEl.appendChild(rowText(t("aiProvider"), t("aiProviderDesc")));
  const providerDropdown = dropdown({
    options: TRANSLATION_PROVIDERS.map((spec) => ({
      value: spec.id,
      label: providerDisplayLabel(spec.id),
    })),
    value: getSettings().translation.provider,
    label: t("aiProvider"),
    onChange: (value) => {
      const next = value as TranslationProviderId;
      updateTranslationSettings({ provider: next });
      // Clear stale song state without firing a live paid translation mid-setup.
      resetTranslation();
      syncProviderFields();
      syncVisibility();
      setStatus(testStatus, "");
      void loadModels(false);
    },
  });
  providerRowEl.appendChild(providerDropdown.el);

  // 3. Base URL (Custom provider only).
  const baseUrlRowEl = row();
  baseUrlRowEl.style.flexWrap = "wrap";
  baseUrlRowEl.appendChild(rowText(t("aiBaseUrl"), t("aiBaseUrlDesc")));
  const baseUrlInput = textInput("");
  baseUrlInput.style.flex = "1 1 100%";
  baseUrlInput.placeholder = "https://your-proxy.example/v1";
  const baseUrlHint = document.createElement("div");
  baseUrlHint.className = "kc-status";
  baseUrlHint.style.display = "none";
  baseUrlInput.onchange = () => {
    const raw = baseUrlInput.value.trim();
    updateProviderCredentials("custom", { baseUrl: raw });
    resetTranslation();
    if (raw !== "" && normalizeBaseUrl(raw) === "") {
      setStatus(baseUrlHint, t("aiBaseUrlInvalid"), "err");
    } else {
      setStatus(baseUrlHint, "");
      void loadModels(true);
    }
  };
  baseUrlRowEl.appendChild(baseUrlInput);
  baseUrlRowEl.appendChild(baseUrlHint);

  // 4. API keys (all AI providers; reveal toggle + live key count).
  const apiKeyRowEl = row();
  apiKeyRowEl.style.flexWrap = "wrap";
  const apiKeyText = rowText(t("aiApiKey"), t("aiApiKeyDesc"));
  const apiKeyDescEl = apiKeyText.querySelector<HTMLElement>(".kc-desc");
  apiKeyRowEl.appendChild(apiKeyText);

  const apiKeyActions = document.createElement("div");
  apiKeyActions.className = "kc-inline";
  const keyCountPill = document.createElement("span");
  keyCountPill.className = "kc-pill";
  const revealBtn = document.createElement("button");
  revealBtn.type = "button";
  revealBtn.className = "kc-button";
  revealBtn.textContent = t("aiApiKeyShow");
  apiKeyActions.appendChild(keyCountPill);
  apiKeyActions.appendChild(revealBtn);
  apiKeyRowEl.appendChild(apiKeyActions);

  const keyArea = document.createElement("textarea");
  keyArea.className = "kc-input";
  keyArea.rows = 2;
  keyArea.spellcheck = false;
  keyArea.style.cssText += "flex:1 1 100%;resize:vertical;min-height:52px;";
  let keysVisible = false;
  const paintKeyMask = (): void => {
    keyArea.style.setProperty("-webkit-text-security", keysVisible ? "none" : "disc");
    revealBtn.textContent = keysVisible ? t("aiApiKeyHide") : t("aiApiKeyShow");
  };
  const paintKeyCount = (): void => {
    const provider = getSettings().translation.provider;
    const spec = getProviderSpec(provider);
    const count = parseApiKeys(keyArea.value).length;
    if (count === 0 && !spec.keyRequired) {
      keyCountPill.textContent = t("aiApiKeyOptional");
      keyCountPill.style.display = "";
    } else if (count > 0) {
      keyCountPill.textContent = tKeysConfigured(count);
      keyCountPill.style.display = "";
    } else {
      keyCountPill.style.display = "none";
    }
  };
  paintKeyMask();
  revealBtn.onclick = () => {
    keysVisible = !keysVisible;
    paintKeyMask();
  };
  keyArea.oninput = paintKeyCount;
  keyArea.onblur = () => {
    const provider = getSettings().translation.provider;
    const prev = getProviderCredentials(provider).apiKey;
    if (keyArea.value !== prev) {
      updateProviderCredentials(provider, { apiKey: keyArea.value });
      resetTranslation();
      void loadModels(true);
    }
    paintKeyCount();
  };
  apiKeyRowEl.appendChild(keyArea);

  // 5. Model selector (live /models dropdown + refresh + manual custom ID input).
  const modelRowEl = row();
  modelRowEl.style.flexWrap = "wrap";
  modelRowEl.appendChild(rowText(t("aiModel"), t("aiModelDesc")));

  const modelControls = document.createElement("div");
  modelControls.className = "kc-inline-full";
  let liveModels: readonly ModelOption[] = [];
  let modelFetchSeq = 0;

  const modelCustomInput = textInput("");
  modelCustomInput.style.flex = "1 1 100%";
  modelCustomInput.placeholder = t("aiModelPlaceholder");
  modelCustomInput.onchange = () => {
    const provider = getSettings().translation.provider;
    const next = modelCustomInput.value.trim();
    updateProviderCredentials(provider, { model: next });
    if (next !== "") rescanTranslation();
    else resetTranslation();
  };

  const modelDropdown = dropdown({
    options: [{ value: CUSTOM_SENTINEL, label: t("customOption") }],
    value: CUSTOM_SENTINEL,
    label: t("aiModel"),
    onChange: (value) => {
      const provider = getSettings().translation.provider;
      if (value === CUSTOM_SENTINEL) {
        modelCustomInput.style.display = "";
        modelCustomInput.focus();
        return;
      }
      modelCustomInput.style.display = "none";
      modelCustomInput.value = value;
      updateProviderCredentials(provider, { model: value });
      rescanTranslation();
    },
  });

  const refreshModelsBtn = document.createElement("button");
  refreshModelsBtn.type = "button";
  refreshModelsBtn.className = "kc-button";
  refreshModelsBtn.textContent = t("aiModelRefresh");
  refreshModelsBtn.onclick = () => {
    void loadModels(true);
  };

  modelControls.appendChild(modelDropdown.el);
  modelControls.appendChild(refreshModelsBtn);
  modelRowEl.appendChild(modelControls);
  modelRowEl.appendChild(modelCustomInput);

  const modelStatus = document.createElement("div");
  modelStatus.className = "kc-status";
  modelStatus.style.display = "none";
  modelRowEl.appendChild(modelStatus);

  const paintModelControls = (): void => {
    const provider = getSettings().translation.provider;
    const selected = getProviderCredentials(provider).model.trim();
    const options: DropdownOption[] = [
      ...liveModels.map((m) => ({ value: m.id, label: m.label, search: m.id })),
      { value: CUSTOM_SENTINEL, label: t("customOption") },
    ];
    const inList = selected !== "" && liveModels.some((m) => m.id === selected);
    modelDropdown.setOptions(options, inList ? selected : CUSTOM_SENTINEL);
    modelCustomInput.value = selected;
    modelCustomInput.style.display = inList ? "none" : "";
  };

  const loadModels = async (force: boolean): Promise<void> => {
    const tSettings = getSettings().translation;
    if (!tSettings.enabled) return;
    const provider = tSettings.provider;
    const spec = getProviderSpec(provider);
    if (!spec.needsModel) return;

    const creds = getProviderCredentials(provider, tSettings);
    const hasEndpoint = spec.customBaseUrl ? normalizeBaseUrl(creds.baseUrl) !== "" : true;
    const hasKey = !spec.keyRequired || parseApiKeys(creds.apiKey).length > 0;
    if (!hasEndpoint || !hasKey) {
      liveModels = [];
      paintModelControls();
      setStatus(modelStatus, t("aiModelNeedConfig"), "muted");
      return;
    }

    const seq = ++modelFetchSeq;
    refreshModelsBtn.disabled = true;
    setStatus(modelStatus, t("aiModelLoading"), "muted");
    const result = await fetchProviderModels(provider, {
      force,
      baseUrl: creds.baseUrl,
      apiKey: creds.apiKey,
      signal: teardownController.signal,
    });
    if (disposed || seq !== modelFetchSeq || getSettings().translation.provider !== provider) {
      return;
    }
    refreshModelsBtn.disabled = false;
    liveModels = result.models;
    paintModelControls();
    if (result.error) {
      setStatus(modelStatus, result.error.message, "err");
    } else if (result.models.length > 0) {
      setStatus(modelStatus, tModelsLoaded(result.models.length), "muted");
    } else {
      setStatus(modelStatus, t("aiModelEmpty"), "muted");
    }
  };

  // 6. Test connection row.
  const testRowEl = row();
  testRowEl.style.flexWrap = "wrap";
  testRowEl.appendChild(rowText(t("aiTest"), t("aiTestDesc")));
  const testBtn = document.createElement("button");
  testBtn.type = "button";
  testBtn.className = "kc-button";
  testBtn.textContent = t("aiTestAction");
  const testStatus = document.createElement("div");
  testStatus.className = "kc-status";
  testStatus.style.display = "none";
  testBtn.onclick = async () => {
    const provider = getSettings().translation.provider;
    // Commit any unsaved input values before testing.
    if (provider === "custom" && baseUrlInput.value.trim() !== (getProviderCredentials("custom").baseUrl ?? "")) {
      updateProviderCredentials("custom", { baseUrl: baseUrlInput.value.trim() });
    }
    if (getProviderSpec(provider).needsKey && keyArea.value !== getProviderCredentials(provider).apiKey) {
      updateProviderCredentials(provider, { apiKey: keyArea.value });
    }
    if (getProviderSpec(provider).needsModel && modelCustomInput.style.display !== "none") {
      const typed = modelCustomInput.value.trim();
      if (typed !== getProviderCredentials(provider).model) {
        updateProviderCredentials(provider, { model: typed });
      }
    }
    testBtn.disabled = true;
    testBtn.textContent = t("aiTestRunning");
    setStatus(testStatus, "");
    const res = await testTranslationConnection({
      provider,
      signal: teardownController.signal,
    });
    if (disposed) return;
    testBtn.disabled = false;
    testBtn.textContent = t("aiTestAction");
    if (res.ok) {
      const detail = res.sample
        ? `OK · ${res.latencyMs} ms · ${res.sample}`
        : res.modelCount !== undefined
          ? `OK · ${res.latencyMs} ms · ${tModelsLoaded(res.modelCount)}`
          : `OK · ${res.latencyMs} ms`;
      setStatus(testStatus, detail, "ok");
    } else {
      setStatus(testStatus, res.error?.message ?? "connection failed", "err");
    }
  };
  testRowEl.appendChild(testBtn);
  testRowEl.appendChild(testStatus);

  // 7. Target language row.
  const targetLangRowEl = row();
  targetLangRowEl.style.flexWrap = "wrap";
  targetLangRowEl.appendChild(rowText(t("aiTargetLang"), t("aiTargetLangDesc")));
  const initialLang = getSettings().translation.targetLang;
  const initialListed = COMMON_TARGET_LANGS.some((lang) => lang.label === initialLang);
  const langCustomInput = textInput(initialListed ? "" : initialLang);
  langCustomInput.style.flex = "1 1 100%";
  langCustomInput.style.display = initialListed ? "none" : "";
  langCustomInput.placeholder = "Sundanese / Jawa / ...";
  langCustomInput.onchange = () => {
    const val = langCustomInput.value.trim();
    if (val !== "") {
      updateTranslationSettings({ targetLang: val });
      rescanTranslation();
    }
  };
  const langDropdown = dropdown({
    options: [
      ...COMMON_TARGET_LANGS.map((lang) => ({
        value: lang.label,
        label: lang.label,
        search: lang.search,
      })),
      { value: CUSTOM_SENTINEL, label: t("customOption") },
    ],
    value: initialListed ? initialLang : CUSTOM_SENTINEL,
    label: t("aiTargetLang"),
    onChange: (value) => {
      if (value === CUSTOM_SENTINEL) {
        langCustomInput.style.display = "";
        langCustomInput.focus();
        return;
      }
      langCustomInput.style.display = "none";
      updateTranslationSettings({ targetLang: value });
      rescanTranslation();
    },
  });
  targetLangRowEl.appendChild(langDropdown.el);
  targetLangRowEl.appendChild(langCustomInput);

  // 8. Request timeout row (AI providers).
  const timeoutRowEl = row();
  timeoutRowEl.appendChild(rowText(t("aiTimeout"), t("aiTimeoutDesc")));
  const timeoutDropdown = dropdown({
    options: TIMEOUT_CHOICES_SECONDS.map((s) => ({
      value: String(s),
      label: tSeconds(s),
    })),
    value: String(getSettings().translation.timeoutSeconds),
    label: t("aiTimeout"),
    onChange: (value) => {
      updateTranslationSettings({ timeoutSeconds: Number(value) });
    },
  });
  timeoutRowEl.appendChild(timeoutDropdown.el);

  // 9. Reasoning effort row (OpenAI-compatible providers).
  const reasoningRowEl = row();
  reasoningRowEl.appendChild(rowText(t("aiReasoningEffort"), t("aiReasoningEffortDesc")));
  const reasoningDropdown = dropdown({
    options: REASONING_EFFORTS.map((effort) => ({
      value: effort,
      label: effortLabel(effort),
    })),
    value: getSettings().translation.reasoningEffort,
    label: t("aiReasoningEffort"),
    onChange: (value) => {
      updateTranslationSettings({ reasoningEffort: value as ReasoningEffort });
      resetTranslation();
    },
  });
  reasoningRowEl.appendChild(reasoningDropdown.el);

  // 10. Thinking level row (Gemini).
  const thinkingRowEl = row();
  thinkingRowEl.appendChild(rowText(t("aiThinkingLevel"), t("aiThinkingLevelDesc")));
  const thinkingDropdown = dropdown({
    options: GEMINI_THINKING_LEVELS.map((level) => ({
      value: level,
      label: thinkingLevelLabel(level),
    })),
    value: getSettings().translation.thinkingLevel,
    label: t("aiThinkingLevel"),
    onChange: (value) => {
      updateTranslationSettings({ thinkingLevel: value as GeminiThinkingLevel });
      resetTranslation();
    },
  });
  thinkingRowEl.appendChild(thinkingDropdown.el);

  // 11. Song context toggle (AI providers).
  const songContextRowEl = row();
  songContextRowEl.appendChild(rowText(t("aiSongContext"), t("aiSongContextDesc")));
  songContextRowEl.appendChild(
    buildSwitch(getSettings().translation.songContext, (checked) => {
      updateTranslationSettings({ songContext: checked });
      rescanTranslation();
    }),
  );

  // 12. Extra instructions (AI providers).
  const customPromptRowEl = row();
  customPromptRowEl.style.flexWrap = "wrap";
  customPromptRowEl.appendChild(rowText(t("aiCustomPrompt"), t("aiCustomPromptDesc")));
  const customPromptInput = textInput(getSettings().translation.customPrompt);
  customPromptInput.style.flex = "1 1 100%";
  customPromptInput.onchange = () => {
    updateTranslationSettings({ customPrompt: customPromptInput.value });
    rescanTranslation();
  };
  customPromptRowEl.appendChild(customPromptInput);

  // 13. Cached translations row (IndexedDB count loaded asynchronously).
  const cacheRowEl = row();
  const cacheText = rowText(t("aiClearCache"), cacheDesc(0));
  const cacheDescEl = cacheText.querySelector<HTMLElement>(".kc-desc");
  cacheRowEl.appendChild(cacheText);
  const clearBtn = document.createElement("button");
  clearBtn.type = "button";
  clearBtn.className = "kc-button";
  clearBtn.textContent = t("clear");
  clearBtn.disabled = true;
  clearBtn.style.opacity = "0.5";
  const updateCacheCount = (count: number): void => {
    if (cacheDescEl) cacheDescEl.textContent = cacheDesc(count);
    clearBtn.disabled = count === 0;
    clearBtn.style.opacity = count === 0 ? "0.5" : "";
  };
  void cachedTranslationCount().then((count) => {
    if (!disposed) updateCacheCount(count);
  });
  clearBtn.onclick = () => {
    stopPendingTranslation();
    void clearTranslationCache().then(() => {
      if (disposed) return;
      clearBtn.textContent = t("cleared");
      updateCacheCount(0);
    });
  };
  cacheRowEl.appendChild(clearBtn);

  const syncProviderFields = (): void => {
    const provider = getSettings().translation.provider;
    const spec = getProviderSpec(provider);
    const creds = getProviderCredentials(provider);
    baseUrlInput.value = creds.baseUrl ?? "";
    setStatus(baseUrlHint, "");
    keyArea.value = creds.apiKey;
    keyArea.placeholder = spec.keyPlaceholder;
    if (apiKeyDescEl) {
      apiKeyDescEl.textContent = spec.keyRequired ? t("aiApiKeyDesc") : t("aiApiKeyOptionalDesc");
    }
    paintKeyCount();
    liveModels = [];
    setStatus(modelStatus, "");
    paintModelControls();
  };

  // Insert and remove rows rather than toggling display:none so `.kc-row + .kc-row`
  // dividers never double up or disappear.
  const syncVisibility = (): void => {
    const tSettings = getSettings().translation;
    const spec = getProviderSpec(tSettings.provider);
    const desired: HTMLElement[] = [enableRow];
    if (tSettings.enabled) {
      desired.push(providerRowEl);
      if (spec.customBaseUrl) desired.push(baseUrlRowEl);
      if (spec.needsKey) desired.push(apiKeyRowEl);
      if (spec.needsModel) desired.push(modelRowEl);
      desired.push(testRowEl);
      desired.push(targetLangRowEl);
      if (spec.needsModel) desired.push(timeoutRowEl);
      if (spec.supportsReasoningEffort) desired.push(reasoningRowEl);
      if (spec.supportsThinkingLevel) desired.push(thinkingRowEl);
      if (spec.supportsPromptOptions) {
        desired.push(songContextRowEl);
        desired.push(customPromptRowEl);
      }
      desired.push(cacheRowEl);
    }

    const desiredSet = new Set(desired);
    for (const child of [...box.children]) {
      if (!desiredSet.has(child as HTMLElement)) child.remove();
    }
    for (let i = 0; i < desired.length; i++) {
      const node = desired[i]!;
      if (box.children[i] !== node) {
        box.insertBefore(node, box.children[i] ?? null);
      }
    }
  };

  syncProviderFields();
  syncVisibility();
  if (getSettings().translation.enabled) {
    void loadModels(false);
  }
  return box;
}
