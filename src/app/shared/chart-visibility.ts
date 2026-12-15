import { signal, type WritableSignal } from '@angular/core';
import { readStoredBoolean, writeStoredBoolean } from './storage';

export interface ChartVisibility<K extends string> {
  readonly signals: Record<K, WritableSignal<boolean>>;
  toggle(key: K): void;
  /** Read every signal so an Angular effect tracks visibility changes. */
  track(): void;
}

/**
 * Per-chart visibility toggles persisted in localStorage.
 * Keys are stored as `<prefix>Hide<ChartKey>` (e.g. `seasonHideConsumption`).
 */
export function createChartVisibility<const K extends string>(
  prefix: string,
  keys: readonly K[],
): ChartVisibility<K> {
  const storageKey = (key: K) =>
    `${prefix}Hide${key.charAt(0).toUpperCase()}${key.slice(1)}`;
  const signals = {} as Record<K, WritableSignal<boolean>>;
  for (const key of keys) {
    signals[key] = signal(readStoredBoolean(storageKey(key), false));
  }
  return {
    signals,
    toggle(key: K) {
      const hidden = !signals[key]();
      signals[key].set(hidden);
      writeStoredBoolean(storageKey(key), hidden);
    },
    track() {
      for (const key of keys) signals[key]();
    },
  };
}
