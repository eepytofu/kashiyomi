import type { JapaneseLineAnnotation } from "../engine/japaneseAnnotation.ts";

const MAX_CACHED_LINES = 600;
type CachedAnnotation = { displayText: string; annotation: JapaneseLineAnnotation };
const annotations = new Map<string, CachedAnnotation>();

export function cachedAnnotation(sourceText: string): CachedAnnotation | undefined {
  const hit = annotations.get(sourceText);
  if (hit) {
    // Refresh insertion order so active songs survive eviction.
    annotations.delete(sourceText);
    annotations.set(sourceText, hit);
  }
  return hit;
}

export function cacheAnnotation(sourceText: string, entry: CachedAnnotation): void {
  annotations.set(sourceText, entry);
  while (annotations.size > MAX_CACHED_LINES) {
    const oldest = annotations.keys().next();
    if (oldest.done) break;
    annotations.delete(oldest.value);
  }
}

export function clearAnnotationCache(): void {
  annotations.clear();
}
