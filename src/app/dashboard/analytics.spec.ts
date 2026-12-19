import { describe, expect, it } from 'vitest';
import { Kpis, SeasonRecord } from '../models';
import {
  BGN_PER_EUR,
  BurnForecast,
  DAY_MS,
  KG_PER_BAG,
  SEASON_ALIGN_YEAR,
  alignedTimestamp,
  averageRecentConsumption,
  autonomyFrom,
  bagsOf,
  bucketOf,
  consumptionByTemperature,
  cumulative,
  cumulativeSlope,
  efficiencyByBucket,
  efficiencyDegradation,
  expectedBurnForecast,
  hasSettings,
  indoorOf,
  intervalDays,
  kgPerDegree,
  latestConsumptionBagsPerDay,
  linearFit,
  normalise,
  outdoorOf,
  recentRecords,
  recommendedSetting,
  refill,
  rolling,
  seasonEfficiency,
  seasonNormalizedAverage,
  settingsEfficiency,
  settingsKeyOf,
  settingsLabel,
  stockBagsOf,
  tempFit,
  tempPoints,
  toEur,
  workOf,
} from './analytics';

const HOUR = 3_600_000;
const BASE = 18;

function record(overrides: Partial<SeasonRecord> = {}): SeasonRecord {
  return {
    rowNumber: 1,
    timestamp: Date.UTC(2026, 0, 1),
    date: '2026-01-01',
    dateLabel: '1 Jan 2026',
    bags: null,
    kg: null,
    hours: 24,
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

function day(index: number, overrides: Partial<SeasonRecord> = {}): SeasonRecord {
  return record({
    rowNumber: index + 1,
    timestamp: Date.UTC(2026, 0, 1) + index * DAY_MS,
    ...overrides,
  });
}

function settings(
  feed: string,
  pause: string,
  fan: string,
): Partial<SeasonRecord> {
  return { feed, pause, fan, targetTemp: 21, correction: 0, cleaner: '1' };
}

const SETTING_A = settings('3', '10', '20');
const SETTING_B = settings('4', '10', '30');
const SETTING_C = settings('5', '15', '40');

describe('consumption helpers', () => {
  it('prefers bags/day and falls back to kg/day using the bag weight', () => {
    expect(bagsOf(record({ bagsPerDay: 2.5, kgPerDay: 100 }))).toBe(2.5);
    expect(bagsOf(record({ kgPerDay: KG_PER_BAG * 2 }))).toBe(2);
    expect(bagsOf(record({ kgPerDay: 0 }))).toBe(0);
    expect(bagsOf(record())).toBeNull();
  });

  it('uses the ESP outdoor sensor before the web fallback', () => {
    expect(outdoorOf(record({ espAvg: -3, webAvg: 1 }))).toBe(-3);
    expect(outdoorOf(record({ espAvg: null, webAvg: 4 }))).toBe(4);
    expect(outdoorOf(record())).toBeNull();
  });

  it('computes heating work from both floor sensors and the web temperature', () => {
    expect(workOf(record({ f1Max: 22, f2Max: 24, webAvg: 5 }))).toBe(18);
    expect(workOf(record({ f1Max: 22, f2Max: null, webAvg: 5 }))).toBeNull();
    expect(workOf(record({ f1Max: 22, f2Max: 24, webAvg: null }))).toBeNull();
  });

  it('computes the indoor proxy as the mean of the two floor sensors', () => {
    expect(indoorOf(record({ f1Max: 21, f2Max: 23 }))).toBe(22);
    expect(indoorOf(record({ f1Max: 21 }))).toBeNull();
  });

  it('turns intervals into days, defaulting invalid intervals to one day', () => {
    expect(intervalDays(record({ hours: 36 }))).toBe(1.5);
    expect(intervalDays(record({ hours: 12 }))).toBe(0.5);
    expect(intervalDays(record({ hours: null }))).toBe(1);
    expect(intervalDays(record({ hours: 0 }))).toBe(1);
    expect(intervalDays(record({ hours: -4 }))).toBe(1);
    expect(intervalDays(record({ hours: Number.NaN }))).toBe(1);
  });
});

describe('temperature scatter and regression', () => {
  it('keeps only rows with a finite outdoor temperature and consumption', () => {
    const points = tempPoints([
      record({ espAvg: 5, bagsPerDay: 2 }),
      record({ espAvg: -2, kgPerDay: 30 }),
      record({ webAvg: 8 }),
      record({ espAvg: 4, bagsPerDay: Number.NaN }),
      record({ espAvg: Number.NaN, bagsPerDay: 2 }),
    ]);

    expect(points.map((point) => [point.x, point.y])).toEqual([
      [5, 2],
      [-2, 2],
    ]);
  });

  it('fits a perfect least-squares line', () => {
    const fit = linearFit([
      { x: 0, y: 1 },
      { x: 1, y: 3 },
      { x: 2, y: 5 },
    ]);

    expect(fit?.slope).toBeCloseTo(2);
    expect(fit?.intercept).toBeCloseTo(1);
    expect(fit?.r2).toBeCloseTo(1);
  });

  it('returns null when the line is not identifiable or there are too few points', () => {
    expect(linearFit([{ x: 1, y: 2 }])).toBeNull();
    expect(
      linearFit([
        { x: 1, y: 2 },
        { x: 1, y: 3 },
      ]),
    ).toBeNull();
  });

  it('reports no R² for a constant series', () => {
    const fit = linearFit([
      { x: 0, y: 5 },
      { x: 1, y: 5 },
      { x: 2, y: 5 },
    ]);

    expect(fit?.slope).toBe(0);
    expect(fit?.intercept).toBe(5);
    expect(fit?.r2).toBeNull();
  });

  it('fits temperature against bags/day from the season records', () => {
    const fit = tempFit([
      day(0, { espAvg: 10, bagsPerDay: 4 }),
      day(1, { espAvg: 5, bagsPerDay: 3 }),
      day(2, { espAvg: 0, bagsPerDay: 2 }),
      day(3, { espAvg: 10, bagsPerDay: 4 }),
    ]);

    expect(fit?.slope).toBeCloseTo(0.2);
  });
});

describe('cumulative and rolling efficiency', () => {
  it('accumulates degree-days and kg, skipping rows with missing inputs', () => {
    const points = cumulative(
      [
        day(0, { espAvg: 10, kg: 10 }),
        day(1, { espAvg: 5, kg: 20 }),
        day(2, { espAvg: null, kg: 99 }),
        day(3, { espAvg: 20, kg: 5 }),
        day(4, { espAvg: 8, kg: null }),
      ],
      BASE,
    );

    expect(points.map((point) => [point.x, point.y])).toEqual([
      [8, 10],
      [21, 30],
      [21, 35],
    ]);
    expect(cumulativeSlope(points)).toBeCloseTo(35 / 21);
  });

  it('weights intervals like the season efficiency summary', () => {
    const rows = [
      day(0, { espAvg: 10, kg: 20, hours: 24 }),
      day(1, { espAvg: 4, kg: 60, hours: 48 }),
      day(2, { espAvg: 17, kg: 10, hours: 24 }),
      day(3, { espAvg: 8, kg: null, kgPerDay: 15, hours: 24 }),
      day(4, { espAvg: 19, kg: 5, hours: 24 }),
    ];

    const points = cumulative(rows, BASE);
    const summary = seasonEfficiency(rows, BASE, 5);

    expect(points.map((point) => [point.x, point.y])).toEqual([
      [8, 20],
      [36, 80],
      [37, 90],
      [47, 105],
      [47, 110],
    ]);
    expect(summary.kgPerDegreeDay).toBeCloseTo(110 / 47);
    expect(cumulativeSlope(points)).toBeCloseTo(summary.kgPerDegreeDay!);
  });

  it('returns no cumulative slope without usable points', () => {
    expect(cumulativeSlope([])).toBeNull();
    expect(cumulativeSlope(cumulative([day(0, { espAvg: 20, kg: 5 })], BASE))).toBeNull();
  });

  it('uses a trailing calendar window and skips insufficient windows', () => {
    const points = rolling(
      [
        day(0, { espAvg: 10, kg: 10 }),
        day(1, { espAvg: 10, kg: 10 }),
        day(2, { espAvg: 10, kg: 10 }),
      ],
      BASE,
      7,
    );

    expect(points).toHaveLength(2);
    expect(points[0]).toMatchObject({ kg: 20, degreeDays: 16, days: 2 });
    expect(points[0].y).toBeCloseTo(1.25);
    expect(points[1]).toMatchObject({ kg: 30, degreeDays: 24, days: 3 });
    expect(points[1].y).toBeCloseTo(1.25);
  });

  it('excludes a record exactly one period old and skips null days', () => {
    const singleDay = rolling(
      [
        day(0, { espAvg: 10, kg: 10 }),
        day(1, { espAvg: 10, kg: 10 }),
      ],
      BASE,
      1,
    );
    expect(singleDay).toHaveLength(0);

    const withGap = rolling(
      [
        day(0, { espAvg: 10, kg: 10 }),
        day(1, { espAvg: null, kg: 100 }),
        day(2, { espAvg: 10, kg: 10 }),
      ],
      BASE,
      7,
    );
    expect(withGap[withGap.length - 1]).toMatchObject({
      kg: 20,
      degreeDays: 16,
      days: 2,
    });
  });

  it('weights intervals by hours and clips them to the window', () => {
    const weighted = rolling(
      [
        day(0, { espAvg: 10, kg: 20, hours: 24 }),
        day(2, { espAvg: 6, kg: 60, hours: 48 }),
      ],
      BASE,
      7,
    );

    expect(weighted).toHaveLength(1);
    expect(weighted[0]).toMatchObject({ kg: 80, degreeDays: 32, days: 3 });
    expect(weighted[0].y).toBeCloseTo(80 / 32);

    // A 4-day interval ending on day 0 only overlaps a 2-day window by 1 day.
    const clipped = rolling(
      [
        day(0, { espAvg: 10, kg: 80, hours: 96 }),
        day(1, { espAvg: 10, kg: 20, hours: 24 }),
      ],
      BASE,
      2,
    );

    expect(clipped).toHaveLength(1);
    expect(clipped[0].kg).toBeCloseTo(40);
    expect(clipped[0].degreeDays).toBeCloseTo(16);
    expect(clipped[0].days).toBeCloseTo(2);
    expect(clipped[0].y).toBeCloseTo(40 / 16);
  });
});

describe('settings efficiency ranking', () => {
  it('groups by bucket and settings key, aggregates cost and days', () => {
    const result = settingsEfficiency(
      [
        day(0, {
          espAvg: 2,
          kg: 30,
          kgPerDay: 30,
          hours: 48,
          costPerDay: 6,
          f1Max: 21,
          f2Max: 22,
          ...SETTING_A,
        }),
        day(1, {
          espAvg: 2,
          kg: 10,
          kgPerDay: 10,
          costPerDay: 2,
          f1Max: 22,
          f2Max: 22,
          ...SETTING_A,
        }),
      ],
      BASE,
    );

    expect(result.all).toHaveLength(1);
    const group = result.all[0];
    expect(group.bucketKey).toBe('0-5');
    expect(group.records).toBe(2);
    expect(group.days).toBe(3);
    expect(group.kg).toBe(40);
    expect(group.degreeDays).toBe(48);
    expect(group.kgPerDay).toBeCloseTo(40 / 3);
    expect(group.kgPerDegreeDay).toBeCloseTo(40 / 48);
    expect(group.cost).toBe(14);
    expect(group.costDays).toBe(3);
    expect(group.costPerDay).toBeCloseTo(14 / 3);
    expect(group.indoorAvg).toBeCloseTo((21.5 * 2 + 22) / 3);
    expect(group.comfortOk).toBe(true);
    expect(group.confidence).toBe('medium');
  });

  it('averages cost only over days that report a cost', () => {
    const result = settingsEfficiency(
      [
        day(0, {
          espAvg: 2,
          kg: 32,
          kgPerDay: 32,
          costPerDay: 3,
          ...SETTING_A,
        }),
        day(1, {
          espAvg: 2,
          kg: 32,
          kgPerDay: 32,
          costPerDay: null,
          ...SETTING_A,
        }),
      ],
      BASE,
    );

    expect(result.all[0].cost).toBe(3);
    expect(result.all[0].costDays).toBe(1);
    expect(result.all[0].costPerDay).toBe(3);
  });

  it('ranks settings by kg/degree-day regardless of comfort', () => {
    const result = settingsEfficiency(
      [
        day(0, {
          espAvg: 2,
          kg: 32,
          kgPerDay: 32,
          f1Max: 21,
          f2Max: 22,
          ...SETTING_A,
        }),
        day(1, {
          espAvg: 2,
          kg: 32,
          kgPerDay: 32,
          f1Max: 21,
          f2Max: 22,
          ...SETTING_A,
        }),
        day(2, {
          espAvg: 2,
          kg: 10,
          kgPerDay: 10,
          f1Max: 18,
          f2Max: 18,
          ...SETTING_B,
        }),
        day(3, {
          espAvg: 2,
          kg: 20,
          kgPerDay: 20,
          f1Max: 22,
          f2Max: 22,
          ...SETTING_C,
        }),
        day(4, {
          espAvg: 2,
          kg: 20,
          kgPerDay: 20,
          f1Max: 22,
          f2Max: 22,
          ...SETTING_C,
        }),
        day(5, {
          espAvg: 2,
          kg: 20,
          kgPerDay: 20,
          f1Max: 22,
          f2Max: 22,
          ...SETTING_C,
        }),
      ],
      BASE,
    );

    const bucket = result.buckets.find((candidate) => candidate.key === '0-5');
    expect(bucket?.groups.map((group) => group.settingsKey)).toEqual([
      settingsKeyOf(record(SETTING_B)),
      settingsKeyOf(record(SETTING_C)),
      settingsKeyOf(record(SETTING_A)),
    ]);
    const [b, c, a] = bucket!.groups;
    expect(c.kgPerDegreeDay).toBeCloseTo(60 / 48);
    expect(c.confidence).toBe('medium');
    expect(a.kgPerDegreeDay).toBeCloseTo(2);
    expect(b.kgPerDegreeDay).toBeCloseTo(10 / 16);
    expect(b.comfortOk).toBe(false);
  });

  it('uses the documented confidence thresholds', () => {
    const make = (count: number, key: Partial<SeasonRecord>) =>
      settingsEfficiency(
        Array.from({ length: count }, (_, index) =>
          day(index, {
            espAvg: 2,
            kg: 16,
            kgPerDay: 16,
            f1Max: 22,
            f2Max: 22,
            ...key,
          }),
        ),
        BASE,
      ).all[0];

    expect(make(7, SETTING_A).confidence).toBe('high');
    expect(make(3, SETTING_B).confidence).toBe('medium');
    expect(make(2, SETTING_C).confidence).toBe('low');
  });

  it('treats missing indoor temperatures as unknown comfort', () => {
    const result = settingsEfficiency(
      [
        day(0, {
          espAvg: 2,
          kg: 32,
          kgPerDay: 32,
          ...SETTING_A,
        }),
      ],
      BASE,
    );

    expect(result.all[0].indoorAvg).toBeNull();
    expect(result.all[0].comfortOk).toBeNull();
  });

  it('uses an inclusive 20.5–23.5°C comfort band', () => {
    const comfortAt = (indoor: number) =>
      settingsEfficiency(
        [
          day(0, {
            espAvg: 2,
            kg: 32,
            kgPerDay: 32,
            f1Max: indoor,
            f2Max: indoor,
            ...SETTING_A,
          }),
        ],
        BASE,
      ).all[0].comfortOk;

    expect(comfortAt(20.5)).toBe(true);
    expect(comfortAt(23.5)).toBe(true);
    expect(comfortAt(20.4)).toBe(false);
    expect(comfortAt(23.6)).toBe(false);
  });

  it('filters rows too close to the base temperature or without a positive kg value', () => {
    const result = settingsEfficiency(
      [
        day(0, { espAvg: 17, kg: 30, kgPerDay: 30, ...SETTING_A }),
        day(1, { espAvg: 2, kg: 0, kgPerDay: 0, ...SETTING_A }),
        day(2, { espAvg: 2, kg: -5, kgPerDay: -5, ...SETTING_A }),
        day(3, { espAvg: 2, kg: 30, kgPerDay: 30 }),
      ],
      BASE,
    );

    expect(result.all).toHaveLength(0);
  });

  it('maps outdoor temperatures to the right bucket boundaries', () => {
    expect(bucketOf(-5.1).key).toBe('lt-5');
    expect(bucketOf(-5).key).toBe('m5-0');
    expect(bucketOf(0).key).toBe('0-5');
    expect(bucketOf(5).key).toBe('5-10');
    expect(bucketOf(15).key).toBe('gte15');
  });

  it('describes settings consistently', () => {
    const row = record(SETTING_A);
    expect(hasSettings(row)).toBe(true);
    expect(hasSettings(record())).toBe(false);
    expect(settingsKeyOf(row)).toBe('3|10|20|21|0|1');
    expect(settingsLabel(row)).toBe('3 / 10 · 20 · 21°C · 0 · 1');
  });
});

describe('recommended setting', () => {
  const records = [
    day(0, {
      espAvg: 2,
      kg: 32,
      kgPerDay: 32,
      f1Max: 21,
      f2Max: 22,
      ...SETTING_A,
    }),
    day(1, {
      espAvg: 2,
      kg: 32,
      kgPerDay: 32,
      f1Max: 21,
      f2Max: 22,
      ...SETTING_A,
    }),
    day(2, {
      espAvg: 2,
      kg: 24,
      kgPerDay: 24,
      f1Max: 21,
      f2Max: 22,
      ...SETTING_B,
    }),
    day(3, {
      espAvg: 7,
      kg: 16,
      kgPerDay: 16,
      f1Max: 21,
      f2Max: 22,
      ...SETTING_C,
    }),
  ];

  it('picks the best comfortable setting in the exact bucket and reports the saving', () => {
    const latestUsesA = [...records, day(4, {
      espAvg: 2,
      kg: 32,
      kgPerDay: 32,
      f1Max: 21,
      f2Max: 22,
      ...SETTING_A,
    })];
    const match = recommendedSetting(latestUsesA, 2, BASE);

    expect(match?.bucket.key).toBe('0-5');
    expect(match?.group.settingsKey).toBe(settingsKeyOf(record(SETTING_B)));
    expect(match?.exactMatch).toBe(true);
    expect(match?.savingPct).toBeCloseTo((2 - 1.5) / 2 * 100);
    expect(match?.isCurrent).toBe(false);
  });

  it('marks the recommendation as current when the latest row already uses it', () => {
    const latestUsesB = [...records, day(4, {
      espAvg: 2,
      kg: 24,
      kgPerDay: 24,
      f1Max: 21,
      f2Max: 22,
      ...SETTING_B,
    })];
    const match = recommendedSetting(latestUsesB, 2, BASE);

    expect(match?.group.settingsKey).toBe(settingsKeyOf(record(SETTING_B)));
    expect(match?.isCurrent).toBe(true);
    expect(match?.savingPct).toBeCloseTo(0);
  });

  it('falls back to the nearest non-empty bucket', () => {
    const match = recommendedSetting(records, 12, BASE);

    expect(match?.bucket.key).toBe('5-10');
    expect(match?.exactMatch).toBe(false);
    expect(match?.group.settingsKey).toBe(settingsKeyOf(record(SETTING_C)));
  });

  it('returns null when there is no current temperature or no usable groups', () => {
    expect(recommendedSetting(records, null, BASE)).toBeNull();
    expect(recommendedSetting([], 2, BASE)).toBeNull();
  });

  it('still recommends the best option when no comfortable setting exists', () => {
    const onlyUncomfortable = [
      day(0, {
        espAvg: 2,
        kg: 24,
        kgPerDay: 24,
        f1Max: 18,
        f2Max: 18,
        ...SETTING_A,
      }),
      day(1, {
        espAvg: 2,
        kg: 32,
        kgPerDay: 32,
        f1Max: 18,
        f2Max: 18,
        ...SETTING_B,
      }),
    ];

    const match = recommendedSetting(onlyUncomfortable, 2, BASE);
    expect(match?.group.comfortOk).toBe(false);
    expect(match?.group.settingsKey).toBe(settingsKeyOf(record(SETTING_A)));
  });
});

describe('efficiency degradation', () => {
  it('compares early and late halves and fits a trend', () => {
    const rows = [
      ...Array.from({ length: 4 }, (_, index) =>
        day(index, { espAvg: 2, kg: 32, kgPerDay: 32 }),
      ),
      ...Array.from({ length: 4 }, (_, index) =>
        day(index + 4, { espAvg: 2, kg: 48, kgPerDay: 48 }),
      ),
    ];

    const result = efficiencyDegradation(rows, BASE);

    expect(result?.early).toBeCloseTo(2);
    expect(result?.late).toBeCloseTo(3);
    expect(result?.changePct).toBeCloseTo(50);
    expect(result?.status).toBe('degrading');
    expect(result?.slopePer30d).toBeCloseTo((4 / 21) * 30);
    expect(result?.records).toBe(8);
    expect(result?.days).toBe(8);
  });

  it('classifies small changes as stable and lower consumption as improving', () => {
    const stable = efficiencyDegradation(
      [
        ...Array.from({ length: 4 }, (_, index) =>
          day(index, { espAvg: 2, kg: 32, kgPerDay: 32 }),
        ),
        ...Array.from({ length: 4 }, (_, index) =>
          day(index + 4, { espAvg: 2, kg: 32.8, kgPerDay: 32.8 }),
        ),
      ],
      BASE,
    );
    expect(stable?.status).toBe('stable');

    const improving = efficiencyDegradation(
      [
        ...Array.from({ length: 4 }, (_, index) =>
          day(index, { espAvg: 2, kg: 32, kgPerDay: 32 }),
        ),
        ...Array.from({ length: 4 }, (_, index) =>
          day(index + 4, { espAvg: 2, kg: 16, kgPerDay: 16 }),
        ),
      ],
      BASE,
    );
    expect(improving?.status).toBe('improving');
  });

  it('requires enough usable records and enough days', () => {
    const threeRows = Array.from({ length: 3 }, (_, index) =>
      day(index, { espAvg: 2, kg: 32, kgPerDay: 32 }),
    );
    expect(efficiencyDegradation(threeRows, BASE)).toBeNull();

    const fourShortRows = Array.from({ length: 4 }, (_, index) =>
      day(index, { espAvg: 2, kg: 32, kgPerDay: 32, hours: 24 }),
    );
    expect(efficiencyDegradation(fourShortRows, BASE)).toBeNull();

    const fourLongRows = Array.from({ length: 4 }, (_, index) =>
      day(index, { espAvg: 2, kg: 64, kgPerDay: 32, hours: 48 }),
    );
    expect(efficiencyDegradation(fourLongRows, BASE)?.records).toBe(4);
  });
});

describe('refill projection', () => {
  it('normalises gaps per bag and projects from the latest refill', () => {
    const start = Date.UTC(2026, 0, 1);
    const result = refill([
      record({ timestamp: start, bags: 10 }),
      record({ timestamp: start + 100 * HOUR, bags: 10 }),
    ]);

    expect(result?.avgGapH).toBeCloseTo(50);
    expect(result?.latest.bags).toBe(10);
    const next = result!.nextTs!;
    const projected = start + 150 * HOUR;
    // The projection is rounded to the nearest local hour.
    expect(Math.abs(next - projected)).toBeLessThanOrEqual(30 * 60_000);
    expect(new Date(next).getMinutes()).toBe(0);
    expect(new Date(next).getSeconds()).toBe(0);
  });

  it('averages up to three per-bag gaps', () => {
    const start = Date.UTC(2026, 0, 1);
    const result = refill([
      record({ timestamp: start, bags: 10 }),
      record({ timestamp: start + 100 * HOUR, bags: 10 }),
      record({ timestamp: start + 300 * HOUR, bags: 5 }),
      record({ timestamp: start + 600 * HOUR, bags: 15 }),
    ]);

    expect(result?.avgGapH).toBeCloseTo((50 + 200 + 100) / 3);
  });

  it('returns null without refills and no projection from a single refill', () => {
    expect(refill([])).toBeNull();
    expect(refill([record({ bags: 0 })])).toBeNull();

    const single = refill([record({ timestamp: Date.UTC(2026, 0, 1), bags: 10 })]);
    expect(single?.avgGapH).toBeNull();
    expect(single?.nextTs).toBeNull();
  });
});

describe('expected burn forecast', () => {
  it('rescales the newest consumption to the current outdoor temperature', () => {
    const start = Date.UTC(2026, 0, 1);
    const records = [
      record({
        timestamp: start,
        bags: 10,
        kgPerDay: 60,
        espAvg: 2,
        f1Max: 22,
        f2Max: 22,
      }),
      record({
        timestamp: start + 2 * DAY_MS,
        bags: 0,
        kgPerDay: 60,
        espAvg: 2,
        f1Max: 22,
        f2Max: 22,
      }),
    ];
    // 60 kg/day at ΔT 20 °C; a -3 °C reading raises ΔT to 25 °C → 75 kg/day.
    const result = expectedBurnForecast(records, start + 2 * DAY_MS, {
      outdoor: -3,
    });
    expect(result.basis).toBe('temperature');
    expect(result.indoor).toBe(22);
    expect(result.outdoor).toBe(-3);
    expect(result.expectedBags).toBeCloseTo((75 / KG_PER_BAG) * 2);
  });

  it('uses the newest recorded outdoor temperature when no live reading exists', () => {
    const start = Date.UTC(2026, 0, 1);
    const records = [
      record({ timestamp: start, bags: 10 }),
      record({
        timestamp: start + 2 * DAY_MS,
        bags: 0,
        kgPerDay: 60,
        espAvg: 2,
        f1Max: 22,
        f2Max: 22,
      }),
    ];
    const result = expectedBurnForecast(records, start + 2 * DAY_MS);
    expect(result.basis).toBe('temperature');
    expect(result.outdoor).toBe(2);
    expect(result.expectedBags).toBeCloseTo((60 / KG_PER_BAG) * 2);
  });

  it('integrates daily outdoor temperatures over the period since the last refill', () => {
    const start = new Date(2026, 0, 1).getTime();
    const now = new Date(2026, 0, 4).getTime();
    const records = [
      record({
        timestamp: start,
        bags: 10,
        kgPerDay: 60,
        espAvg: 2,
        f1Max: 22,
        f2Max: 22,
      }),
    ];
    const daily = [
      { date: '2026-01-01', timestamp: start, min: 8, max: 12, avg: 10 },
      { date: '2026-01-02', timestamp: start + DAY_MS, min: 0, max: 0, avg: 0 },
      {
        date: '2026-01-03',
        timestamp: start + 2 * DAY_MS,
        min: -14,
        max: -6,
        avg: -10,
      },
    ];
    // 3 kg per °C·day (60 kg/day at ΔT 20 °C) × 66 degree-days / 15.
    const result = expectedBurnForecast(records, now, {
      outdoor: -3,
      daily,
    });
    expect(result.basis).toBe('temperature');
    expect(result.indoor).toBe(22);
    expect(result.outdoor).toBeCloseTo(0);
    expect(result.expectedBags).toBeCloseTo((3 * 66) / KG_PER_BAG);
  });

  it('weights partial days and fills uncovered time with the live outdoor temperature', () => {
    const start = new Date(2026, 0, 1).getTime();
    const now = new Date(2026, 0, 3, 12).getTime(); // 2.5 days since refill
    const records = [
      record({
        timestamp: start,
        bags: 10,
        kgPerDay: 60,
        espAvg: 2,
        f1Max: 22,
        f2Max: 22,
      }),
    ];
    const daily = [
      { date: '2026-01-01', timestamp: start, min: null, max: null, avg: 10 },
      {
        date: '2026-01-02',
        timestamp: start + DAY_MS,
        min: null,
        max: null,
        avg: 0,
      },
      // 2026-01-03 is missing: its half day falls back to the live -2 °C.
    ];
    // (22−10) + (22−0) + (22−(−2)) × 0.5 = 46 degree-days × 3 kg / 15.
    const result = expectedBurnForecast(records, now, {
      outdoor: -2,
      daily,
    });
    expect(result.basis).toBe('temperature');
    expect(result.outdoor).toBeCloseTo((10 + 0 + -2 * 0.5) / 2.5);
    expect(result.expectedBags).toBeCloseTo((3 * 46) / KG_PER_BAG);
  });

  it('falls back to the single-point rescaling without daily temperatures', () => {
    const start = new Date(2026, 0, 1).getTime();
    const records = [
      record({
        timestamp: start,
        bags: 10,
        kgPerDay: 60,
        espAvg: 2,
        f1Max: 22,
        f2Max: 22,
      }),
    ];
    const now = start + 2 * DAY_MS;
    const expected = (75 / KG_PER_BAG) * 2;
    expect(
      expectedBurnForecast(records, now, { outdoor: -3, daily: [] })
        .expectedBags,
    ).toBeCloseTo(expected);
    expect(
      expectedBurnForecast(records, now, {
        outdoor: -3,
        // A day outside the refill period does not count as coverage.
        daily: [
          {
            date: '2025-12-31',
            timestamp: start - DAY_MS,
            min: null,
            max: null,
            avg: 0,
          },
        ],
      }).expectedBags,
    ).toBeCloseTo(expected);
  });

  it('falls back to the refill rate when temperatures are missing', () => {
    const start = Date.UTC(2026, 0, 1);
    const records = [
      record({ timestamp: start, bags: 10, kgPerDay: 60 }),
      record({ timestamp: start + 10 * DAY_MS, bags: 10, kgPerDay: 60 }),
    ];
    const result = expectedBurnForecast(records, start + 12 * DAY_MS);
    expect(result.basis).toBe('refills');
    expect(result.indoor).toBeNull();
    expect(result.outdoor).toBeNull();
    expect(result.expectedBags).toBeCloseTo(2);
  });

  it('forecasts bags burned since the last refill from the last 3 refills', () => {
    const start = Date.UTC(2026, 0, 1);
    const records = [
      record({ timestamp: start, bags: 10 }),
      record({ timestamp: start + 10 * DAY_MS, bags: 10 }),
      record({ timestamp: start + 20 * DAY_MS, bags: 10 }),
    ];
    // 20 bags over 20 days = 1 bag/day; 2 days after the last refill = 2 bags.
    const result = expectedBurnForecast(records, start + 22 * DAY_MS);
    expect(result.expectedBags).toBeCloseTo(2);
  });

  it('averages only the last three refills consumption', () => {
    const start = Date.UTC(2026, 0, 1);
    const records = [
      record({ timestamp: start, bags: 1 }), // 100-day gap at 0.1 bags/day
      record({ timestamp: start + 100 * DAY_MS, bags: 10 }),
      record({ timestamp: start + 110 * DAY_MS, bags: 10 }),
      record({ timestamp: start + 120 * DAY_MS, bags: 10 }),
      record({ timestamp: start + 130 * DAY_MS, bags: 10 }),
    ];
    // The old 0.1 bags/day gap is excluded: 1 bag/day × 5 days.
    const result = expectedBurnForecast(records, start + 135 * DAY_MS);
    expect(result.expectedBags).toBeCloseTo(5);
  });

  it('weights the last three intervals by their length', () => {
    const start = Date.UTC(2026, 0, 1);
    const records = [
      record({ timestamp: start, bags: 0.5 }),
      record({ timestamp: start + 1 * DAY_MS, bags: 1 }),
      record({ timestamp: start + 4 * DAY_MS, bags: 9 }),
    ];
    // 10 bags over 4 days (2.5 bags/day) × 2 days since the last refill.
    const result = expectedBurnForecast(records, start + 6 * DAY_MS);
    expect(result.expectedBags).toBeCloseTo(5);
  });

  it('returns zero at the last refill and null without enough refills', () => {
    const start = Date.UTC(2026, 0, 1);
    const records = [
      record({ timestamp: start, bags: 10 }),
      record({ timestamp: start + 10 * DAY_MS, bags: 10 }),
    ];
    expect(
      expectedBurnForecast(records, start + 10 * DAY_MS).expectedBags,
    ).toBe(0);

    const empty: BurnForecast = {
      expectedBags: null,
      basis: null,
      indoor: null,
      outdoor: null,
    };
    expect(expectedBurnForecast([])).toEqual(empty);
    expect(
      expectedBurnForecast([
        record({ timestamp: Date.UTC(2026, 0, 1), bags: 10 }),
      ]),
    ).toEqual(empty);
  });
});

describe('stock, autonomy and recent consumption', () => {
  it('converts stock to bags and prefers the explicit bag value', () => {
    const kpis: Partial<Kpis> = { stockBags: 10, stockKg: 300 };
    expect(stockBagsOf(kpis)).toBe(10);
    expect(stockBagsOf({ stockKg: 30 })).toBe(2);
    expect(stockBagsOf({ stockKg: 30 }, 10)).toBe(3);
    expect(stockBagsOf({})).toBeNull();
  });

  it('computes autonomy and rejects non-positive or non-finite rates', () => {
    expect(autonomyFrom(10, 2)).toBe(5);
    expect(autonomyFrom(0, 2)).toBe(0);
    expect(autonomyFrom(10, 0)).toBeNull();
    expect(autonomyFrom(10, -1)).toBeNull();
    expect(autonomyFrom(null, 2)).toBeNull();
    expect(autonomyFrom(10, Number.NaN)).toBeNull();
  });

  it('anchors the recent window to the latest record', () => {
    const records = [
      day(0, { bagsPerDay: 9 }),
      day(3, { bagsPerDay: 2 }),
      day(10, { bagsPerDay: 4 }),
    ];

    expect(recentRecords(records, 7).map((row) => row.rowNumber)).toEqual([4, 11]);
    expect(averageRecentConsumption(records, 7)).toBe(3);
    expect(averageRecentConsumption([], 7)).toBeNull();
  });

  it('reads latest consumption from records before the KPI fallback', () => {
    const kpis: Partial<Kpis> = { latestKgPerDay: 45 };
    expect(
      latestConsumptionBagsPerDay(
        [day(0, { bagsPerDay: 3, kgPerDay: 60 })],
        kpis,
      ),
    ).toBe(3);
    expect(
      latestConsumptionBagsPerDay(
        [day(0, { bagsPerDay: null, kgPerDay: 30 })],
        kpis,
      ),
    ).toBe(2);
    expect(latestConsumptionBagsPerDay([], kpis)).toBe(3);
    expect(latestConsumptionBagsPerDay([], {})).toBeNull();
  });
});

describe('cross-season date alignment', () => {
  it('projects August–July rows onto a shared season axis', () => {
    const october = alignedTimestamp(record({ date: '2023-10-18' }));
    const january = alignedTimestamp(record({ date: '2024-01-05' }));
    const nextOctober = alignedTimestamp(record({ date: '2024-10-02' }));

    expect(new Date(october).getFullYear()).toBe(SEASON_ALIGN_YEAR);
    expect(new Date(october).getMonth()).toBe(9);
    expect(new Date(october).getDate()).toBe(18);

    expect(new Date(january).getFullYear()).toBe(SEASON_ALIGN_YEAR + 1);
    expect(new Date(january).getMonth()).toBe(0);
    expect(new Date(january).getDate()).toBe(5);

    // The next season starts on the same axis as the previous one.
    expect(nextOctober).toBe(new Date(SEASON_ALIGN_YEAR, 9, 2).getTime());
    expect(january).toBeGreaterThan(october);

    // 29 February survives the projection (the reference second half is leap).
    const leapDay = alignedTimestamp(record({ date: '2024-02-29' }));
    expect(new Date(leapDay).getMonth()).toBe(1);
    expect(new Date(leapDay).getDate()).toBe(29);
  });

  it('keeps the row timestamp when the sheet date is unusable', () => {
    const timestamp = Date.UTC(2026, 0, 1);
    expect(alignedTimestamp(record({ date: '', timestamp }))).toBe(timestamp);
    expect(
      alignedTimestamp(record({ date: '2026-13-40', timestamp })),
    ).toBe(timestamp);
  });
});

describe('weather normalisation and cost conversion', () => {
  it('normalises daily kg to a reference outdoor temperature', () => {
    expect(normalise(record({ espAvg: 5, kgPerDay: 26 }), BASE, 5)).toEqual({
      temp: 5,
      kgPerDegreeDay: 2,
      normalized: 26,
    });
    expect(normalise(record({ espAvg: 16.5, kgPerDay: 10 }), BASE, 5)).toBeNull();
    expect(normalise(record({ espAvg: null, kgPerDay: 10 }), BASE, 5)).toBeNull();
  });

  it('weights the season average by degree-days', () => {
    const average = seasonNormalizedAverage(
      [
        day(0, { espAvg: 5, kg: 26, kgPerDay: 26, hours: 24 }),
        day(1, { espAvg: 1, kg: 78, kgPerDay: 39, hours: 48 }),
      ],
      BASE,
      5,
    );

    expect(average).toBeCloseTo((104 / 47) * 13);
  });

  it('skips rows without hours or a usable normalised value', () => {
    expect(
      seasonNormalizedAverage(
        [
          day(0, { espAvg: 5, kg: 26, kgPerDay: 26, hours: null }),
          day(1, { espAvg: 16.5, kg: 26, kgPerDay: 26, hours: 24 }),
        ],
        BASE,
        5,
      ),
    ).toBeNull();
  });

  it('computes kg per degree only for positive work', () => {
    expect(kgPerDegree(record({ kgPerDay: 10 }), 5)).toBe(2);
    expect(kgPerDegree(record({ kgPerDay: 10 }), 0)).toBeNull();
    expect(kgPerDegree(record({ kgPerDay: 10 }), null)).toBeNull();
    expect(kgPerDegree(record({ kgPerDay: null }), 5)).toBeNull();
  });

  it('converts BGN to EUR and rounds to cents', () => {
    expect(toEur(100, 'EUR')).toBe(100);
    expect(toEur(BGN_PER_EUR * 100, 'BGN')).toBe(100);
    expect(toEur(100.005, 'EUR')).toBe(100.01);
    expect(toEur(null, 'BGN')).toBeNull();
  });
});

describe('season efficiency summary', () => {
  it('aggregates degree-days, cost, hours and indoor comfort across rows', () => {
    const summary = seasonEfficiency(
      [
        day(0, {
          espAvg: 10,
          kg: 20,
          kgPerDay: 20,
          costPerDay: 4,
          hours: 24,
          f1Max: 21,
          f2Max: 23,
        }),
        day(1, {
          espAvg: 2,
          kg: 30,
          kgPerDay: 30,
          costPerDay: 6,
          hours: 24,
          f1Max: 22,
          f2Max: 22,
        }),
        // Near the base temperature: still contributes kg and its (small)
        // degree-days, while also counting in total cost, hours and burn rate.
        day(2, {
          espAvg: 17,
          kg: 10,
          kgPerDay: 10,
          costPerDay: 2,
          hours: 12,
          f1Max: 18,
          f2Max: 18,
        }),
      ],
      BASE,
      5,
    );

    expect(summary.degreeDays).toBe(24.5);
    expect(summary.kg).toBe(60);
    expect(summary.kgPerDegreeDay).toBeCloseTo(60 / 24.5);
    expect(summary.costPerDegreeDay).toBeCloseTo(11 / 24.5);
    expect(summary.kgPerHour).toBeCloseTo(60 / 60);
    expect(summary.kgPerDay).toBeCloseTo(24);
    expect(summary.normalisedKgPerDay).toBeCloseTo((50 / 24) * 13);
    expect(summary.outdoorAvg).toBeCloseTo(8.2);
    expect(summary.costPerDay).toBeCloseTo(4.4);
    expect(summary.days).toBeCloseTo(2.5);
    expect(summary.hours).toBe(60);
    expect(summary.cost).toBe(11);
    expect(summary.indoorAvg).toBeCloseTo(21.2);
    expect(summary.comfortOk).toBe(true);
  });

  it('falls back to kg/day when the row has no kg total', () => {
    const summary = seasonEfficiency(
      [day(0, { espAvg: 2, kgPerDay: 16, hours: 48 })],
      BASE,
      5,
    );

    expect(summary.kg).toBe(32);
    expect(summary.kgPerDegreeDay).toBeCloseTo(32 / 32);
    expect(summary.kgPerHour).toBeCloseTo(32 / 48);
  });

  it('reports null ratios and an outside-comfort flag when data is missing', () => {
    const empty = seasonEfficiency([], BASE, 5);
    expect(empty.kgPerDegreeDay).toBeNull();
    expect(empty.costPerDegreeDay).toBeNull();
    expect(empty.kgPerHour).toBeNull();
    expect(empty.kgPerDay).toBeNull();
    expect(empty.normalisedKgPerDay).toBeNull();
    expect(empty.outdoorAvg).toBeNull();
    expect(empty.costPerDay).toBeNull();
    expect(empty.days).toBe(0);
    expect(empty.indoorAvg).toBeNull();
    expect(empty.comfortOk).toBeNull();
    expect(empty.cost).toBeNull();

    const cold = seasonEfficiency(
      [day(0, { espAvg: 2, kg: 16, f1Max: 18, f2Max: 18 })],
      BASE,
      5,
    );
    expect(cold.comfortOk).toBe(false);
    expect(cold.costPerDegreeDay).toBeNull();
  });
});

describe('efficiency by outdoor bucket', () => {
  it('aggregates kg and degree-days per bucket and flags comfort', () => {
    const buckets = efficiencyByBucket(
      [
        day(0, { espAvg: 2, kg: 32, hours: 24, f1Max: 22, f2Max: 22 }),
        day(1, { espAvg: 3, kg: 16, hours: 12, f1Max: 22, f2Max: 22 }),
        day(2, { espAvg: 7, kg: 30, hours: 24, f1Max: 18, f2Max: 18 }),
        // Within MIN_DEGREE_DELTA of the base temperature: ignored.
        day(3, { espAvg: 17, kg: 10, hours: 24 }),
      ],
      BASE,
    );

    expect(buckets.map((bucket) => bucket.key)).toEqual(['0-5', '5-10']);
    const cold = buckets[0];
    expect(cold.days).toBe(1.5);
    expect(cold.kg).toBe(48);
    expect(cold.degreeDays).toBe(23.5);
    expect(cold.kgPerDegreeDay).toBeCloseTo(48 / 23.5);
    expect(cold.kgPerDay).toBeCloseTo(32);
    expect(cold.indoorAvg).toBeCloseTo(22);
    expect(cold.comfortOk).toBe(true);

    const mild = buckets[1];
    expect(mild.kgPerDegreeDay).toBeCloseTo(30 / 11);
    expect(mild.comfortOk).toBe(false);
  });

  it('skips rows without temperature or consumption and returns no empty buckets', () => {
    expect(
      efficiencyByBucket(
        [
          day(0, { espAvg: null, kg: 10 }),
          day(1, { espAvg: 2, kg: null, kgPerDay: null }),
        ],
        BASE,
      ),
    ).toEqual([]);
  });
});

describe('average consumption by outdoor temperature', () => {
  it('buckets rows per rounded degree, weighted by days', () => {
    const buckets = consumptionByTemperature([
      day(0, { espAvg: 2.6, kg: 32, hours: 24 }),
      day(1, { espAvg: 3.2, kg: 16, hours: 12 }),
      day(2, { espAvg: 1.4, kgPerDay: 20, kg: null, hours: 24 }),
      day(3, { espAvg: -3.6, kg: 10, hours: 24 }),
    ]);

    expect(buckets.map((bucket) => bucket.label)).toEqual([
      '-4°C',
      '1°C',
      '3°C',
    ]);

    const three = buckets[2];
    expect(three.degree).toBe(3);
    expect(three.days).toBe(1.5);
    expect(three.kg).toBe(48);
    expect(three.kgPerDay).toBeCloseTo(32);
    expect(three.bagsPerDay).toBeCloseTo(32 / KG_PER_BAG);
    expect(three.avgTemp).toBeCloseTo((2.6 * 1 + 3.2 * 0.5) / 1.5);

    const one = buckets[1];
    expect(one.kgPerDay).toBeCloseTo(20);
    expect(one.avgTemp).toBeCloseTo(1.4);
  });

  it('skips rows missing temperature or consumption', () => {
    expect(
      consumptionByTemperature([
        day(0, { espAvg: null, kg: 10 }),
        day(1, { espAvg: 2, kg: null, kgPerDay: null }),
      ]),
    ).toEqual([]);
  });
});
