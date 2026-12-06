import { beforeEach, describe, expect, it } from 'vitest';
import { readStoredNumber, writeStoredNumber } from './storage';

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

  it('never throws when storage is unavailable', () => {
    const original = Storage.prototype.getItem;
    Storage.prototype.getItem = () => {
      throw new Error('denied');
    };
    try {
      expect(readStoredNumber('key')).toBeNull();
    } finally {
      Storage.prototype.getItem = original;
    }

    const originalSet = Storage.prototype.setItem;
    Storage.prototype.setItem = () => {
      throw new Error('denied');
    };
    try {
      expect(() => writeStoredNumber('key', 1)).not.toThrow();
    } finally {
      Storage.prototype.setItem = originalSet;
    }
  });
});
