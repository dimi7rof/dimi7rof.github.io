import { describe, expect, it } from 'vitest';
import type { DailyTemperature } from '../models';
import { outdoorSeasonExtremes } from './compare-charts';

function day(
  date: string,
  min: number | null,
  max: number | null,
): DailyTemperature {
  return {
    date,
    timestamp: Date.parse(`${date}T12:00:00Z`),
    min,
    max,
    avg: min != null && max != null ? (min + max) / 2 : null,
  };
}

const DAILY: DailyTemperature[] = [
  day('2023-09-01', 12, 26),
  day('2024-01-14', -8, 2),
  day('2024-02-03', -12, -1),
  day('2024-06-20', 9, 15),
  day('2024-11-05', -3, 8),
];

describe('outdoorSeasonExtremes', () => {
  it('keeps the season order and finds the min/max dates in the season range', () => {
    const result = outdoorSeasonExtremes(
      DAILY,
      ['23-24', '24-25'],
      'season',
      'en-GB',
    );
    expect(result).toEqual([
      {
        season: '23-24',
        min: { value: -12, date: '3 Feb' },
        max: { value: 2, date: '14 Jan' },
      },
      {
        season: '24-25',
        min: { value: -3, date: '5 Nov' },
        max: { value: 8, date: '5 Nov' },
      },
    ]);
  });

  it('includes May–September readings in the full range', () => {
    const result = outdoorSeasonExtremes(DAILY, ['23-24'], 'full', 'en-GB');
    expect(result).toEqual([
      {
        season: '23-24',
        min: { value: -12, date: '3 Feb' },
        max: { value: 26, date: '1 Sept' },
      },
    ]);
  });

  it('omits seasons without readings', () => {
    expect(outdoorSeasonExtremes(DAILY, ['22-23'], 'full', 'en-GB')).toEqual(
      [],
    );
  });
});
