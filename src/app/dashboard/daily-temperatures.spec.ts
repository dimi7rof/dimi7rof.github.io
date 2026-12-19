import { describe, expect, it } from 'vitest';
import type { DailyTemperature } from '../models';
import {
  mergeDailyTemperatures,
  parseDailyTemperatureCsv,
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
