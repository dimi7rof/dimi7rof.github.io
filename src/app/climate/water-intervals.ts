import { ClimatePoint } from '../models';

/** A hot-water fall of at least this many degrees marks a cooling interval. */
export const HOT_CHANGE_MIN = 6;

/** A climate reading whose hot-water value is known. */
export type HotPoint = ClimatePoint & { hot: number };

export interface WaterInterval {
  type: 'burning' | 'cooling';
  from: HotPoint;
  to: HotPoint;
  durationMs: number;
  hotChange: number;
}

/**
 * Split the hot-water readings into burning and cooling intervals.
 *
 * A cooling interval is a maximal run of strictly falling hot-water readings
 * whose total fall from peak to trough is at least `hotChangeMin` degrees.
 * There is no wobble tolerance: any flat or rising reading ends the fall, and
 * the remaining part after that can only start a new cooling from its own
 * peak. Every other part is burning, and adjacent burning legs are merged.
 *
 * `hotChangeMin` defaults to `HOT_CHANGE_MIN` (6°C); the climate page lets
 * the user pick 4, 6 or 8 instead.
 */
export function computeWaterIntervals(
  points: HotPoint[],
  hotChangeMin = HOT_CHANGE_MIN,
): WaterInterval[] {
  if (points.length < 2) return [];

  const intervals: WaterInterval[] = [];

  const push = (type: WaterInterval['type'], from: HotPoint, to: HotPoint) => {
    if (to.t === from.t) return;
    const last = intervals[intervals.length - 1];
    if (type === 'burning' && last?.type === 'burning') {
      last.to = to;
      last.durationMs = to.t - last.from.t;
      last.hotChange = to.hot - last.from.hot;
      return;
    }
    intervals.push({
      type,
      from,
      to,
      durationMs: to.t - from.t,
      hotChange: to.hot - from.hot,
    });
  };

  // Coolings: maximal runs where each reading is strictly lower than the
  // previous one, provided the whole run falls by at least `hotChangeMin`.
  const coolings: { start: number; end: number }[] = [];
  let runStart = 0;
  for (let i = 1; i < points.length; i++) {
    if (points[i].hot < points[i - 1].hot) continue;
    const runEnd = i - 1;
    if (
      runStart < runEnd &&
      points[runStart].hot - points[runEnd].hot >= hotChangeMin
    ) {
      coolings.push({ start: runStart, end: runEnd });
    }
    runStart = i;
  }
  const lastEnd = points.length - 1;
  if (
    runStart < lastEnd &&
    points[runStart].hot - points[lastEnd].hot >= hotChangeMin
  ) {
    coolings.push({ start: runStart, end: lastEnd });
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

  return intervals.reverse();
}
