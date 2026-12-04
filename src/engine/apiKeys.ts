// Multiple API keys with rotation and failure-aware cooldowns.

import type { TranslationErrorKind } from "./translationProviders.ts";

/** Default rest period for rate-limited keys when Retry-After is absent. */
export const RATE_LIMIT_COOLDOWN_MS = 60 * 1000;
/** Rest period for rejected or out-of-credit keys before retrying. */
export const KEY_COOLDOWN_MS = 10 * 60 * 1000;

/**
 * Split a user-entered key field into unique individual keys. Newlines and
 * commas both separate keys so pasting a list works either way.
 */
export function parseApiKeys(value: string): string[] {
  const seen = new Set<string>();
  const keys: string[] = [];
  for (const part of value.split(/[\n,]+/u)) {
    const trimmed = part.trim();
    if (trimmed === "" || seen.has(trimmed)) continue;
    seen.add(trimmed);
    keys.push(trimmed);
  }
  return keys;
}

/**
 * Rotate from the last key that worked. Keys cooling down after a limit go last
 * but are never dropped, so a stale cooldown can't block translation.
 */
export function orderApiKeys(
  keys: readonly string[],
  startIndex: number,
  cooldown: ReadonlyMap<string, number>,
  now: number,
): string[] {
  if (keys.length <= 1) return [...keys];
  const base = ((startIndex % keys.length) + keys.length) % keys.length;
  const rotated: string[] = [];
  for (let i = 0; i < keys.length; i++) {
    rotated.push(keys[(base + i) % keys.length]!);
  }
  const ready = rotated.filter((key) => (cooldown.get(key) ?? 0) <= now);
  const resting = rotated.filter((key) => (cooldown.get(key) ?? 0) > now);
  return [...ready, ...resting];
}

/** Failures that belong to a specific key and warrant trying the next key. */
export function isKeySwitchableError(kind: TranslationErrorKind): boolean {
  return kind === "rate_limit" || kind === "quota" || kind === "auth";
}

export function keyCooldownMsFor(
  kind: TranslationErrorKind,
  retryAfterMs?: number,
): number {
  if (kind === "rate_limit") {
    return retryAfterMs ?? RATE_LIMIT_COOLDOWN_MS;
  }
  return KEY_COOLDOWN_MS;
}

export function maskApiKey(key: string): string {
  return key.length <= 8 ? "…" : `${key.slice(0, 4)}…${key.slice(-4)}`;
}
