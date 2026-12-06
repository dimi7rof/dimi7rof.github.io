/**
 * localStorage helpers that never throw (private mode, quota, disabled storage).
 */

/** Read a finite number from localStorage; null when missing or invalid. */
export function readStoredNumber(key: string): number | null {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null || raw.trim() === '') return null;
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

/** Persist a number to localStorage; silently ignores storage failures. */
export function writeStoredNumber(key: string, value: number): void {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    /* ignore */
  }
}
