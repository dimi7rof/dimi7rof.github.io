import { ClimatePoint } from '../models';

/** A cold-water fall of at least this many degrees marks a cooling interval. */
export const COLD_CHANGE_MIN = 8;

/**
 * How far cold water may wobble back up during a cooling before the cooling is
 * considered over. Small upward steps (up to this many degrees above the run's
 * lowest reading) are treated as noise and ignored.
 */
export const COLD_RISE_TOLERANCE = 1;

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
 * A cooling interval is a maximal run that stays within `coldRiseTolerance`
 * degrees of its lowest reading: the water may wobble back up a little without
 * ending the cooling, but a rise above that is a burn. The run ends at its
 * trough, so small upward wiggles do not cut the cooling short or shrink its
 * cold change, and the run loses at least `coldChangeMin` degrees in total from
 * its starting peak. Every other part is burning, and adjacent burning legs are
 * merged.
 *
 * `coldChangeMin` defaults to `COLD_CHANGE_MIN` (8°C); the climate page lets
 * the user pick 6, 8 or 10 instead. `coldRiseTolerance` defaults to
 * `COLD_RISE_TOLERANCE` (1°C).
 */
export function computeWaterIntervals(
  points: ColdPoint[],
  coldChangeMin = COLD_CHANGE_MIN,
  coldRiseTolerance = COLD_RISE_TOLERANCE,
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

  // Coolings: maximal runs that never rise more than `coldRiseTolerance`
  // above their own trough. Each run is reported at that trough.
  const coolings: { start: number; end: number }[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    if (points[i + 1].cold >= points[i].cold) continue;
    let last = i + 1;
    let trough = last;
    while (last + 1 < points.length) {
      const next = points[last + 1].cold;
      if (next > points[trough].cold + coldRiseTolerance) break;
      last++;
      if (next < points[trough].cold) trough = last;
    }
    if (points[i].cold - points[trough].cold >= coldChangeMin) {
      coolings.push({ start: i, end: trough });
    }
    i = last - 1;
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
