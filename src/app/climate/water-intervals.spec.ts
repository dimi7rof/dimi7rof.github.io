import { describe, expect, it } from 'vitest';
import {
  HOT_CHANGE_MIN,
  HotPoint,
  computeWaterIntervals,
} from './water-intervals';

const MINUTE = 60_000;
const BASE = Date.UTC(2026, 0, 1);

function readings(hots: number[]): HotPoint[] {
  return hots.map((hot, index) => ({
    t: BASE + index * MINUTE,
    floor0: null,
    floor1: null,
    floor2: null,
    out: null,
    hot,
    cold: null,
    pressure: null,
    humidity: null,
  }));
}

const coolings = (hots: number[]) =>
  computeWaterIntervals(readings(hots)).filter((i) => i.type === 'cooling');

const coolingsWith = (hots: number[], min: number) =>
  computeWaterIntervals(readings(hots), min).filter(
    (i) => i.type === 'cooling',
  );

describe('computeWaterIntervals', () => {
  it('returns nothing without at least two readings', () => {
    expect(computeWaterIntervals([])).toEqual([]);
    expect(computeWaterIntervals(readings([10]))).toEqual([]);
  });

  it('does not start a cooling from a peak that the water already left', () => {
    // 50 -> 44.5 is only a 5.5° fall, then a 2° recovery interrupts it. The
    // later 3° drop is not a continuous 6° fall, so nothing is a cooling even
    // though 50 -> 43 alone would look big enough.
    expect(coolings([40, 50, 45, 44.5, 46.5, 43])).toEqual([]);
  });

  it('uses the local peak when a later plunge is deep enough', () => {
    // The high of 50 is 9° above 41, but the water recovered to 49 first. The
    // cooling therefore starts at 49 and lasts the final 8° fall.
    const [cooling] = coolings([40, 50, 48, 47, 49, 47, 46, 45, 44, 41]);
    expect(cooling?.from.hot).toBe(49);
    expect(cooling?.to.hot).toBe(41);
    expect(cooling?.hotChange).toBe(-8);
  });

  it('detects a continuous fall of the minimum swing', () => {
    const [cooling] = coolings([40, 50, 49, 48, 47, 46, 45, 44]);
    expect(cooling?.hotChange).toBe(-HOT_CHANGE_MIN);
  });

  it('honours a custom minimum drop', () => {
    // A 4° fall is not a cooling at the 6°C default, but is one at 4°C.
    expect(coolings([40, 50, 49, 48, 47, 46])).toHaveLength(0);
    expect(coolingsWith([40, 50, 49, 48, 47, 46], 6)).toHaveLength(0);
    expect(coolingsWith([40, 50, 49, 48, 47, 46], 4)).toHaveLength(1);
    expect(coolingsWith([40, 50, 49, 48, 47], 4)).toHaveLength(0);
  });

  it('breaks a fall on any upward wobble, with no tolerance', () => {
    // Both strictly falling legs are only 3°, and the intervening rise breaks
    // the continuity so the 50 -> 46 total is not a single 4° fall.
    expect(coolingsWith([40, 50, 49, 48, 47, 49, 48, 47, 46], 4)).toEqual([]);
  });

  it('breaks a fall on a flat reading', () => {
    // The plateau splits 50 -> 46 into a 1° leg and a 4° leg; only the second
    // qualifies, starting from the plateau.
    const [cooling] = coolingsWith([50, 49, 49, 48, 47, 46, 45], 4);
    expect(cooling?.from.hot).toBe(49);
    expect(cooling?.to.hot).toBe(45);
    expect(cooling?.hotChange).toBe(-4);
  });

  it('ends a cooling at the first non-falling reading and starts a new one later', () => {
    // 50 -> 44 is a 6° cooling; the rise to 46 ends it. A later uninterrupted
    // 46 -> 40 fall is another cooling.
    const intervals = computeWaterIntervals(
      readings([50, 49, 48, 47, 46, 45, 44, 46, 45, 44, 43, 42, 41, 40]),
    );
    expect(intervals.map((i) => i.type)).toEqual([
      'cooling',
      'burning',
      'cooling',
    ]);
    expect(intervals[0]).toMatchObject({
      from: { hot: 46 },
      to: { hot: 40 },
      hotChange: -6,
    });
    expect(intervals[2]).toMatchObject({
      from: { hot: 50 },
      to: { hot: 44 },
      hotChange: -6,
    });
  });

  it('merges adjacent burning legs into a single interval', () => {
    const intervals = computeWaterIntervals(readings([40, 45, 42, 46, 44, 48]));
    expect(intervals).toHaveLength(1);
    expect(intervals[0]).toMatchObject({
      type: 'burning',
      from: { hot: 40 },
      to: { hot: 48 },
    });
  });

  it('detects cooling in hot-temperature readings', () => {
    const intervals = computeWaterIntervals(
      readings([
        40.61, 40.74, 39.11, 38.24, 38.99, 39.05, 39.74, 39.17, 39.24, 39.36,
        39.61, 39.36, 39.11, 39.17, 39.74, 39.92, 39.99, 39.99, 37.55, 35.42,
        34.24, 33.17, 32.11, 30.42, 28.67, 27.49, 26.74, 26.24, 25.86, 25.49,
        25.61, 26.74, 29.67, 29.99,
      ]),
    );
    expect(intervals.map((i) => i.type)).toEqual([
      'burning',
      'cooling',
      'burning',
    ]);
    const [, cooling] = intervals;
    // The noisy 39.99° plateau is flat, so the cooling starts at the last
    // 39.99° reading where the strictly falling run begins.
    expect(cooling?.from.hot).toBe(39.99);
    expect(cooling?.to.hot).toBe(25.49);
    expect(cooling?.durationMs).toBe(12 * MINUTE);
    expect(cooling?.hotChange).toBeCloseTo(-14.5, 10);
  });

  it('fills the time around a cooling with burning intervals', () => {
    const intervals = computeWaterIntervals(
      readings([40, 50, 49, 48, 47, 46, 45, 44, 42, 44, 46]),
    );
    expect(intervals.map((i) => i.type)).toEqual([
      'burning',
      'cooling',
      'burning',
    ]);
    expect(intervals[1].from.hot).toBe(50);
    expect(intervals[1].to.hot).toBe(42);
  });
});
