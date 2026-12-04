// Kashiyomi entry point. BetterNCM injects this bundle into the NCM renderer.

import { parseApiKeys } from "./engine/apiKeys.ts";
import { clearAnnotationCache } from "./host/annotationCache.ts";
import { lyricState, rescan, startAnnotator } from "./host/annotator.ts";
import { resolveAssetPaths } from "./host/assetPaths.ts";
import { buildConfigPanel } from "./host/configPanel/index.ts";
import { installCopyHandler } from "./host/lyricClipboard.ts";
import {
  activeAnalyzerKey,
  activateDictionary,
  cancelDictionary,
  configureDictionary,
  dictionaryListenerCount,
  dictionarySnapshot,
  installDictionary,
  onDictionaryChange,
  removeDictionary,
  waitForDictionaryRecovery,
} from "./host/dictionary.ts";
import { log } from "./host/log.ts";
import { getSettings, legacyDictionaryPreference } from "./host/settings.ts";
import { openDictionaryDialog } from "./host/dictionaryDialog/dialog.ts";
import { applyStyles } from "./host/lyricStyles.ts";

async function start(): Promise<void> {
  applyStyles();
  const paths = await resolveAssetPaths();
  if (!paths) {
    log.warn("asset paths unresolved; Japanese analysis disabled");
    return;
  }
  log.info("asset paths", paths);
  const configured = configureDictionary(paths.dictDir, paths.resourceDir, legacyDictionaryPreference());
  if (!configured.ok) log.warn("dictionary configuration failed", configured.errorCode);

  startAnnotator(paths);
  installCopyHandler();

  let analyzerKey = activeAnalyzerKey();
  onDictionaryChange(() => {
    const next = activeAnalyzerKey();
    if (next === analyzerKey) return;
    analyzerKey = next;
    clearAnnotationCache();
    rescan();
  });

  const recovered = await waitForDictionaryRecovery();
  if (recovered.configured && recovered.analyzer.state !== "failed" &&
      !getSettings().dictSetupAnswered && recovered.installed.length === 0) {
    openDictionaryDialog({ firstRun: true });
  }

  (window as unknown as Record<string, unknown>).kashiyomi = {
    state: dictionarySnapshot,
    rescan,
    lyricState,
    dictionary: () => ({ ...dictionarySnapshot(), listeners: dictionaryListenerCount() }),
    setup: (firstRun = false) => openDictionaryDialog({ firstRun }),
    installDictionary,
    activateDictionary,
    removeDictionary,
    cancelDictionary,
    settings: () => {
      const settings = getSettings();
      const redactedProviders: Record<string, { apiKey: string; model: string; baseUrl?: string }> = {};
      for (const [id, creds] of Object.entries(settings.translation.providers)) {
        if (!creds) continue;
        const count = parseApiKeys(creds.apiKey).length;
        redactedProviders[id] = {
          ...creds,
          apiKey: count === 0 ? "" : `<redacted: ${count} key${count === 1 ? "" : "s"}>`,
        };
      }
      return {
        ...settings,
        translation: {
          ...settings.translation,
          providers: redactedProviders,
        },
      };
    },
  };
}

plugin.onLoad(() => {
  log.info("loaded");
  void start();
});

plugin.onConfig(() => buildConfigPanel());
