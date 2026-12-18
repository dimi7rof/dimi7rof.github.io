import { describe, expect, it } from 'vitest';
import type { DailyTemperature, OverviewSeason, SeasonRecord } from '../models';
import { BGN_PER_EUR } from './analytics';
import {
  consumptionByTemperature,
  cumulativeBySeason,
  monthlyEfficiency,
  monthlyIndoorBySeason,
  outdoorSeasonExtremes,
  seasonalDegreeDays,
  weatherEfficiencyAttribution,
} from './compare-charts';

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

function record(
  date: string,
  overrides: Partial<SeasonRecord> = {},
): SeasonRecord {
  const timestamp = Date.parse(`${date}T12:00:00Z`);
  return {
    rowNumber: 1,
    timestamp,
    date,
    dateLabel: date,
    bags: null,
    kg: null,
    hours: null,
    bagsPerDay: null,
    kgPerHour: null,
    kgPerDay: null,
    costPerDay: null,
    webAvg: null,
    weather: '',
    espMin: null,
    espMax: null,
    espAvg: null,
    waterMax: null,
    f1Max: null,
    f2Max: null,
    feed: '',
    pause: '',
    fan: '',
    targetTemp: null,
    correction: null,
    cleaner: '',
    info: '',
    stockBags: null,
    stockKg: null,
    ...overrides,
  };
}

const MONTHS = ['Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar', 'Apr'];

function overviewSeason(
  name: string,
  currency: string,
  months: { recordedKg: number; recordedCost: number | null }[],
): OverviewSeason {
  return {
    name,
    currency,
    totalKg: months.reduce((sum, month) => sum + month.recordedKg, 0),
    averageKgPerDay: null,
    months: MONTHS.map((month, index) => ({
      month,
      averageKgPerDay: null,
      recordedKg: months[index]?.recordedKg ?? 0,
      recordedCost: months[index]?.recordedCost ?? null,
    })),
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

describe('seasonalDegreeDays', () => {
  it('buckets Oct–Apr monthly totals across the season boundary', () => {
    const result = seasonalDegreeDays(DAILY, ['23-24', '24-25'], 18);
    const first = result[0];
    expect(first.season).toBe('23-24');
    // Sep is outside the monthly chart but still counts toward the total.
    expect(first.total).toBeCloseTo(51.5);
    expect(first.months).toEqual([null, null, null, 21, 24.5, null, null]);

    const second = result[1];
    expect(second.season).toBe('24-25');
    expect(second.total).toBeCloseTo(15.5);
    expect(second.months).toEqual([null, 15.5, null, null, null, null, null]);
  });

  it('falls back to the min/max midpoint when avg is missing', () => {
    const rows: DailyTemperature[] = [
      {
        date: '2024-01-10',
        timestamp: Date.parse('2024-01-10T12:00:00Z'),
        min: 2,
        max: 6,
        avg: null,
      },
    ];
    const [entry] = seasonalDegreeDays(rows, ['23-24'], 18);
    expect(entry.months[3]).toBe(14);
    expect(entry.total).toBe(14);
  });

  it('returns null values for seasons without readings', () => {
    const [entry] = seasonalDegreeDays(DAILY, ['22-23'], 18);
    expect(entry.total).toBeNull();
    expect(entry.months.every((value) => value == null)).toBe(true);
  });
});

describe('monthlyEfficiency', () => {
  const degreeDays = seasonalDegreeDays(DAILY, ['23-24'], 18);
  const season = overviewSeason('23-24', 'BGN', [
    { recordedKg: 200, recordedCost: null },
    { recordedKg: 0, recordedCost: null },
    { recordedKg: 100, recordedCost: 100 },
    { recordedKg: 210, recordedCost: 200 * BGN_PER_EUR },
    { recordedKg: 490, recordedCost: null },
    { recordedKg: 999, recordedCost: 10 },
    { recordedKg: 50, recordedCost: 5 },
  ]);

  it('divides recorded kg by monthly degree-days', () => {
    const [entry] = monthlyEfficiency([season], degreeDays, 'kg');
    expect(entry.values[0]).toBeNull(); // no October degree-days
    expect(entry.values[1]).toBeNull(); // no November degree-days
    expect(entry.values[2]).toBeNull();
    expect(entry.values[3]).toBeCloseTo(10);
    expect(entry.values[4]).toBeCloseTo(20);
    expect(entry.values[5]).toBeNull();
    expect(entry.values[6]).toBeNull();
  });

  it('converts costs to EUR before dividing', () => {
    const [entry] = monthlyEfficiency([season], degreeDays, 'cost');
    expect(entry.values[3]).toBeCloseTo(200 / 21);
    expect(entry.values[4]).toBeNull();
    expect(entry.values[5]).toBeNull();
  });
});

describe('cumulativeBySeason', () => {
  it('accumulates kg in aligned-date order and fills missing kg from the daily rate', () => {
    const result = cumulativeBySeason(
      [
        {
          name: '23-24',
          records: [
            record('2023-11-01', {
              dateLabel: '1 Nov',
              kgPerDay: 2,
              hours: 48,
            }),
            record('2023-10-01', { dateLabel: '1 Oct', kg: 10 }),
          ],
        },
        {
          name: '24-25',
          records: [
            record('2024-12-01', { dateLabel: '1 Dec', kg: 7 }),
            record('2024-12-02', { dateLabel: '2 Dec', kg: null }),
          ],
        },
      ],
      'en-GB',
    );

    expect(result).toHaveLength(2);
    expect(result[0].name).toBe('23-24');
    expect(result[0].points.map((point) => point.y)).toEqual([10, 14]);
    expect(result[0].totalKg).toBe(14);
    expect(new Date(result[0].points[0].x).getFullYear()).toBe(2003);
    expect(result[0].points[0].date).toBe('1 Oct');
    expect(result[1].totalKg).toBe(7);
    expect(result[1].points).toHaveLength(1);
  });

  it('drops seasons with no usable consumption rows', () => {
    expect(
      cumulativeBySeason(
        [{ name: '22-23', records: [record('2022-10-01')] }],
        'en-GB',
      ),
    ).toEqual([]);
  });
});

describe('consumptionByTemperature', () => {
  it('builds daily points and a least-squares fit per season', () => {
    const result = consumptionByTemperature([
      {
        name: '24-25',
        records: [
          record('2024-10-01', { espAvg: 10, kgPerDay: 4, dateLabel: '1 Oct' }),
          record('2024-10-02', { webAvg: 5, kgPerDay: 7, dateLabel: '2 Oct' }),
          record('2024-10-03', { espAvg: 0, kgPerDay: 10, dateLabel: '3 Oct' }),
          record('2024-10-04', { kgPerDay: 99, dateLabel: '4 Oct' }),
        ],
      },
      { name: '23-24', records: [record('2023-10-01')] },
    ]);

    expect(result).toHaveLength(1);
    expect(result[0].name).toBe('24-25');
    expect(result[0].points.map((point) => point.x)).toEqual([10, 5, 0]);
    expect(result[0].points.map((point) => point.y)).toEqual([4, 7, 10]);
    expect(result[0].fit?.slope).toBeCloseTo(-0.6);
    expect(result[0].fit?.intercept).toBeCloseTo(10);
    expect(result[0].fit?.r2).toBeCloseTo(1);
  });

  it('returns no points when temperature is missing', () => {
    const result = consumptionByTemperature([
      {
        name: '24-25',
        records: [record('2024-10-01', { kgPerDay: 5 })],
      },
    ]);
    expect(result).toEqual([]);
  });
});

describe('monthlyIndoorBySeason', () => {
  it('averages floor sensors into Oct–Apr monthly buckets', () => {
    const result = monthlyIndoorBySeason([
      {
        name: '24-25',
        records: [
          record('2024-10-01', { f1Max: 21, f2Max: 23 }),
          record('2024-10-15', { f1Max: 19, f2Max: 21 }),
          record('2024-11-02', { f1Max: 20, f2Max: 22 }),
          record('2024-09-30', { f1Max: 30, f2Max: 30 }),
          record('2024-10-20', { f1Max: 30 }),
        ],
      },
    ]);
    expect(result[0].name).toBe('24-25');
    expect(result[0].values).toEqual([21, 21, null, null, null, null, null]);
  });
});

describe('weatherEfficiencyAttribution', () => {
  it('splits a change into weather and efficiency effects that sum to the total', () => {
    const rows = weatherEfficiencyAttribution(
      [
        overviewSeason('24-25', 'EUR', [
          { recordedKg: 900, recordedCost: null },
        ]),
        overviewSeason('23-24', 'EUR', [
          { recordedKg: 1000, recordedCost: null },
        ]),
      ],
      [
        { season: '24-25', months: [], total: 550 },
        { season: '23-24', months: [], total: 500 },
      ],
    );
    expect(rows).toHaveLength(1);
    const row = rows[0];
    expect(row.season).toBe('24-25');
    expect(row.changeKg).toBeCloseTo(-100);
    expect(row.weatherKg).toBeCloseTo(50 * ((900 / 550 + 1000 / 500) / 2));
    expect(row.efficiencyKg).toBeCloseTo(
      (900 / 550 - 1000 / 500) * ((550 + 500) / 2),
    );
    expect(row.weatherKg + row.efficiencyKg).toBeCloseTo(row.changeKg);
  });

  it('shows only a weather effect when efficiency is unchanged', () => {
    const [row] = weatherEfficiencyAttribution(
      [
        overviewSeason('24-25', 'EUR', [
          { recordedKg: 1100, recordedCost: null },
        ]),
        overviewSeason('23-24', 'EUR', [
          { recordedKg: 1000, recordedCost: null },
        ]),
      ],
      [
        { season: '24-25', months: [], total: 550 },
        { season: '23-24', months: [], total: 500 },
      ],
    );
    expect(row.weatherKg).toBeCloseTo(100);
    expect(row.efficiencyKg).toBeCloseTo(0);
  });

  it('skips pairs without degree-day data', () => {
    expect(
      weatherEfficiencyAttribution(
        [
          overviewSeason('24-25', 'EUR', [
            { recordedKg: 900, recordedCost: null },
          ]),
          overviewSeason('23-24', 'EUR', [
            { recordedKg: 1000, recordedCost: null },
          ]),
        ],
        [{ season: '24-25', months: [], total: 550 }],
      ),
    ).toEqual([]);
  });
});
