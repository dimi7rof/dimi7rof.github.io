import { describe, expect, it } from 'vitest';
import {
  COLD_CHANGE_MIN,
  ColdPoint,
  computeWaterIntervals,
} from './water-intervals';

const MINUTE = 60_000;
const BASE = Date.UTC(2026, 0, 1);

function readings(colds: number[]): ColdPoint[] {
  return colds.map((cold, index) => ({
    t: BASE + index * MINUTE,
    floor0: null,
    floor1: null,
    floor2: null,
    out: null,
    hot: null,
    cold,
    pressure: null,
    humidity: null,
  }));
}

const coolings = (colds: number[]) =>
  computeWaterIntervals(readings(colds)).filter((i) => i.type === 'cooling');

const coolingsWith = (colds: number[], min: number) =>
  computeWaterIntervals(readings(colds), min).filter(
    (i) => i.type === 'cooling',
  );

const coolingsWithTolerance = (colds: number[], tolerance: number) =>
  computeWaterIntervals(readings(colds), COLD_CHANGE_MIN, tolerance).filter(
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
    expect(cooling?.from.cold).toBe(49);
    expect(cooling?.to.cold).toBe(41);
    expect(cooling?.coldChange).toBe(-8);
  });

  it('detects a continuous fall of the minimum swing', () => {
    const [cooling] = coolings([40, 50, 49, 48, 47, 46, 45, 44, 42]);
    expect(cooling?.coldChange).toBe(-COLD_CHANGE_MIN);
  });

  it('honours a custom minimum drop', () => {
    // A 6° fall is not a cooling at the 8°C default, but is one at 6°C.
    expect(coolings([40, 50, 49, 48, 47, 46, 45, 44])).toHaveLength(0);
    expect(coolingsWith([40, 50, 49, 48, 47, 46, 45, 44], 8)).toHaveLength(0);
    expect(coolingsWith([40, 50, 49, 48, 47, 46, 45, 44], 6)).toHaveLength(1);
    // A 5° fall never counts, whatever the minimum.
    expect(coolingsWith([40, 50, 49, 48, 47, 46, 45], 6)).toHaveLength(0);
  });

  it('requires three consecutive falls before a cooling starts', () => {
    // The sharp 50 -> 46 -> 40 drop reverses before a third consecutive fall,
    // so it is not a cooling even though the total fall exceeds 8°. The later
    // three-step fall is only 3°, below the minimum.
    expect(coolings([50, 46, 40, 41, 40, 39, 38])).toEqual([]);
  });

  it('ignores upward wiggles within the default two-degree tolerance inside a cooling', () => {
    // Three consecutive falls start the cooling; two small recoveries (+0.7
    // and +0.8 above the trough) stay within the 2° tolerance and do not end
    // it. It keeps running down to 42 and reports that trough.
    const [cooling] = coolings([40, 50, 49, 48, 47, 47.7, 46, 46.8, 44, 42]);
    expect(cooling?.from.cold).toBe(50);
    expect(cooling?.to.cold).toBe(42);
    expect(cooling?.coldChange).toBe(-8);
  });

  it('ends a cooling when the water rises more than the tolerance', () => {
    // 46 -> 47.5 is a 1.5° recovery, more than the explicit 1° tolerance, so
    // the fall is split and neither half reaches 8°. A 2° tolerance keeps it whole.
    const colds = [40, 52, 50, 47, 46, 47.5, 45, 44, 43, 42];
    expect(coolingsWithTolerance(colds, 1)).toEqual([]);
    const [cooling] = coolingsWithTolerance(colds, 2);
    expect(cooling?.from.cold).toBe(52);
    expect(cooling?.to.cold).toBe(42);
  });

  it('merges adjacent burning legs into a single interval', () => {
    const intervals = computeWaterIntervals(readings([40, 45, 42, 46, 44, 48]));
    expect(intervals).toHaveLength(1);
    expect(intervals[0]).toMatchObject({
      type: 'burning',
      from: { cold: 40 },
      to: { cold: 48 },
    });
  });

  it('detects cooling in cold-temperature readings', () => {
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
    // The noisy 39–40° plateau only falls once before rising again, so the
    // cooling starts at the 39.99° peak where three consecutive falls begin.
    expect(cooling?.from.cold).toBe(39.99);
    expect(cooling?.to.cold).toBe(25.49);
    expect(cooling?.durationMs).toBe(12 * MINUTE);
    expect(cooling?.coldChange).toBeCloseTo(-14.5, 10);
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
    expect(intervals[1].from.cold).toBe(50);
    expect(intervals[1].to.cold).toBe(42);
  });
});
