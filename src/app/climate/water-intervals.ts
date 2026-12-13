import { ClimatePoint } from '../models';

/** A cold-water fall of at least this many degrees marks a cooling interval. */
export const COLD_CHANGE_MIN = 8;

/** A climate reading whose cold-water value is known. */
export type ColdPoint = ClimatePoint & { cold: number };

export interface WaterInterval {
  type: 'burning' | 'cooling';
  from: ColdPoint;
  to: ColdPoint;
  durationMs: number;
  coldChange: number;
}

/**
 * Split the cold-water readings into burning and cooling intervals.
 *
 * A cooling interval is a maximal run of strictly falling cold-water readings:
 * every reading inside it is lower than the one before, with no upward or flat
 * step, and the run loses at least `coldChangeMin` degrees in total. Every
 * other part is burning, and adjacent burning legs are merged.
 *
 * `coldChangeMin` defaults to `COLD_CHANGE_MIN` (8°C); the climate page lets
 * the user pick 6, 8 or 10 instead.
 */
export function computeWaterIntervals(
  points: ColdPoint[],
  coldChangeMin = COLD_CHANGE_MIN,
): WaterInterval[] {
  if (points.length < 2) return [];

  const intervals: WaterInterval[] = [];

  const push = (
    type: WaterInterval['type'],
    from: ColdPoint,
    to: ColdPoint,
  ) => {
    if (to.t === from.t) return;
    const last = intervals[intervals.length - 1];
    if (type === 'burning' && last?.type === 'burning') {
      last.to = to;
      last.durationMs = to.t - last.from.t;
      last.coldChange = to.cold - last.from.cold;
      return;
    }
    intervals.push({
      type,
      from,
      to,
      durationMs: to.t - from.t,
      coldChange: to.cold - from.cold,
    });
  };

  // Coolings: maximal runs of strictly decreasing cold-water readings.
  const coolings: { start: number; end: number }[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    if (points[i + 1].cold >= points[i].cold) continue;
    let end = i + 1;
    while (end + 1 < points.length && points[end + 1].cold < points[end].cold) {
      end++;
    }
    if (points[i].cold - points[end].cold >= coldChangeMin) {
      coolings.push({ start: i, end });
    }
    i = end - 1;
  }

  let cursor = 0;
  for (const { start, end } of coolings) {
    if (start > cursor) push('burning', points[cursor], points[start]);
    push('cooling', points[start], points[end]);
    cursor = end;
  }
  if (cursor < points.length - 1) {
    push('burning', points[cursor], points[points.length - 1]);
  }

  return intervals;
}
