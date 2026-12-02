// In-memory cache of line analysis results.

import type { JapaneseLineAnnotation } from "../engine/japanese.ts";

const ANALYSIS_CACHE_CAP = 600;
type CachedLine = { displayText: string; annotation: JapaneseLineAnnotation };
const analysisCache = new Map<string, CachedLine>();

export function cachedAnnotation(text: string): CachedLine | undefined {
  const hit = analysisCache.get(text);
  if (hit) {
    // Refresh insertion order so active songs survive eviction.
    analysisCache.delete(text);
    analysisCache.set(text, hit);
  }
  return hit;
}

export function rememberAnnotation(text: string, annotation: CachedLine): void {
  analysisCache.set(text, annotation);
  while (analysisCache.size > ANALYSIS_CACHE_CAP) {
    const oldest = analysisCache.keys().next();
    if (oldest.done) break;
    analysisCache.delete(oldest.value);
  }
}

/** Drop cached analysis (settings that change readings invalidate it). */
export function resetAnalysisCache(): void {
  analysisCache.clear();
}
