import { beforeEach, describe, expect, it } from 'vitest';
import {
  readStoredBoolean,
  readStoredNumber,
  writeStoredBoolean,
  writeStoredNumber,
} from './storage';

describe('storage', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('returns null when nothing is stored', () => {
    expect(readStoredNumber('missing')).toBeNull();
  });

  it('round-trips a number', () => {
    writeStoredNumber('key', 42);
    expect(localStorage.getItem('key')).toBe('42');
    expect(readStoredNumber('key')).toBe(42);
  });

  it('round-trips a fractional number', () => {
    writeStoredNumber('key', 18.5);
    expect(readStoredNumber('key')).toBe(18.5);
  });

  it('returns null for invalid stored values', () => {
    localStorage.setItem('key', 'not-a-number');
    expect(readStoredNumber('key')).toBeNull();
    localStorage.setItem('key', '');
    expect(readStoredNumber('key')).toBeNull();
  });

  it('returns the fallback when nothing is stored', () => {
    expect(readStoredBoolean('missing')).toBe(false);
    expect(readStoredBoolean('missing', true)).toBe(true);
  });

  it('round-trips a boolean', () => {
    writeStoredBoolean('key', true);
    expect(localStorage.getItem('key')).toBe('true');
    expect(readStoredBoolean('key')).toBe(true);

    writeStoredBoolean('key', false);
    expect(localStorage.getItem('key')).toBe('false');
    expect(readStoredBoolean('key', true)).toBe(false);
  });

  it('returns the fallback for invalid stored values', () => {
    localStorage.setItem('key', 'not-a-boolean');
    expect(readStoredBoolean('key', true)).toBe(true);
  });

  it('never throws when storage is unavailable', () => {
    const original = Storage.prototype.getItem;
    Storage.prototype.getItem = () => {
      throw new Error('denied');
    };
    try {
      expect(readStoredNumber('key')).toBeNull();
      expect(readStoredBoolean('key', true)).toBe(true);
    } finally {
      Storage.prototype.getItem = original;
    }

    const originalSet = Storage.prototype.setItem;
    Storage.prototype.setItem = () => {
      throw new Error('denied');
    };
    try {
      expect(() => writeStoredNumber('key', 1)).not.toThrow();
      expect(() => writeStoredBoolean('key', true)).not.toThrow();
    } finally {
      Storage.prototype.setItem = originalSet;
    }
  });
});
