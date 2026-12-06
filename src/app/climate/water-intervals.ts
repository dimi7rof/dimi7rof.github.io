import { ClimatePoint } from '../models';

/** A cold-water fall of at least this many degrees marks a cooling interval. */
export const COLD_CHANGE_MIN = 6;
/**
 * Minimum move away from an extreme that confirms a turn. Smaller wobbles are
 * treated as sensor noise and stay inside the current trend.
 */
export const COLD_REVERSAL_MIN = 2;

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
 * The turning points of the series are found first, so every cooling starts at
 * the local peak it actually fell from instead of an older, higher peak. A
 * downward leg that loses at least `COLD_CHANGE_MIN` degrees is a cooling
 * interval; every other leg is burning, and adjacent burning legs are merged.
 */
export function computeWaterIntervals(points: ColdPoint[]): WaterInterval[] {
  if (points.length < 2) return [];

  // Indices of the confirmed peaks and troughs, starting at the first reading.
  const turns = [0];
  let direction: 1 | -1 = 1;
  let extreme = 0;

  const addTurn = (index: number) => {
    if (turns[turns.length - 1] !== index) turns.push(index);
  };

  for (let i = 1; i < points.length; i++) {
    const cold = points[i].cold;
    if (direction === 1) {
      if (cold > points[extreme].cold) {
        extreme = i;
      } else if (points[extreme].cold - cold >= COLD_REVERSAL_MIN) {
        addTurn(extreme);
        direction = -1;
        extreme = i;
      }
    } else if (cold < points[extreme].cold) {
      extreme = i;
    } else if (cold - points[extreme].cold >= COLD_REVERSAL_MIN) {
      addTurn(extreme);
      direction = 1;
      extreme = i;
    }
  }
  addTurn(extreme);

  const intervals: WaterInterval[] = [];
  for (let i = 1; i < turns.length; i++) {
    const from = points[turns[i - 1]];
    const to = points[turns[i]];
    if (to.t === from.t) continue;

    const type = from.cold - to.cold >= COLD_CHANGE_MIN ? 'cooling' : 'burning';
    const last = intervals[intervals.length - 1];
    if (type === 'burning' && last?.type === 'burning') {
      last.to = to;
      last.durationMs = to.t - last.from.t;
      last.coldChange = to.cold - last.from.cold;
      continue;
    }
    intervals.push({
      type,
      from,
      to,
      durationMs: to.t - from.t,
      coldChange: to.cold - from.cold,
    });
  }

  return intervals;
}
