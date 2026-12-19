import { describe, expect, it } from 'vitest';
import type { DailyTemperature, SeasonRecord } from '../models';
import {
  mergeDailyTemperatures,
  parseDailyTemperatureCsv,
  withFallbackOutdoorTemperatures,
} from './daily-temperatures';

const row = (date: string, avg: number): DailyTemperature => ({
  date,
  timestamp: new Date(`${date}T12:00:00Z`).getTime(),
  min: avg - 2,
  max: avg + 2,
  avg,
});

describe('parseDailyTemperatureCsv', () => {
  it('parses valid rows and skips header, blanks and malformed dates', () => {
    const rows = parseDailyTemperatureCsv(
      [
        '\uFEFFdate,min,max,avg',
        '2024-01-01,1.5,9,5.2',
        '',
        'not-a-date,1,2,3',
        '2024-01-02,,,',
        '2024-01-03,-4,2,',
      ].join('\r\n'),
    );

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      date: '2024-01-01',
      min: 1.5,
      max: 9,
      avg: 5.2,
    });
    expect(rows[1]).toMatchObject({
      date: '2024-01-03',
      min: -4,
      max: 2,
      avg: null,
    });
  });
});

describe('mergeDailyTemperatures', () => {
  it('keeps API rows over fallback rows for the same date', () => {
    const api = [row('2024-01-01', 10)];
    const fallback = [row('2024-01-01', 5), row('2024-01-02', 6)];

    const merged = mergeDailyTemperatures(api, fallback);

    expect(merged.map((entry) => [entry.date, entry.avg])).toEqual([
      ['2024-01-01', 10],
      ['2024-01-02', 6],
    ]);
  });

  it('fills missing dates and sorts chronologically', () => {
    const api = [row('2024-01-03', 3)];
    const fallback = [row('2024-01-01', 1), row('2024-01-02', 2)];

    expect(
      mergeDailyTemperatures(api, fallback).map((entry) => entry.date),
    ).toEqual(['2024-01-01', '2024-01-02', '2024-01-03']);
  });
});

describe('withFallbackOutdoorTemperatures', () => {
  const seasonRecord = (
    overrides: Partial<SeasonRecord> = {},
  ): SeasonRecord => ({
    rowNumber: 1,
    timestamp: Date.UTC(2024, 0, 1),
    date: '2024-01-01',
    dateLabel: '1 Jan 2024',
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
  });

  it('fills webAvg from daily mean when both web and ESP temps are missing', () => {
    const enriched = withFallbackOutdoorTemperatures(
      [seasonRecord(), seasonRecord({ date: '2024-01-02' })],
      [row('2024-01-01', 5), row('2024-01-02', 7)],
    );

    expect(enriched.map((record) => record.webAvg)).toEqual([5, 7]);
  });

  it('keeps existing web/ESP readings and uses min/max midpoint when avg is null', () => {
    const enriched = withFallbackOutdoorTemperatures(
      [
        seasonRecord({ webAvg: 12 }),
        seasonRecord({ date: '2024-01-02', espAvg: 14 }),
        seasonRecord({ date: '2024-01-03' }),
      ],
      [
        row('2024-01-01', 5),
        row('2024-01-02', 7),
        { ...row('2024-01-03', 0), min: 2, max: 6, avg: null },
      ],
    );

    expect(enriched.map((record) => record.webAvg)).toEqual([12, null, 4]);
  });
});
