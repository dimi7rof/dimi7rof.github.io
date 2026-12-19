import type { DailyTemperature, SeasonRecord } from '../models';

/** Parses the bundled Open-Meteo CSV (`date,min,max,avg`). */
export function parseDailyTemperatureCsv(csv: string): DailyTemperature[] {
  const rows: DailyTemperature[] = [];
  const lines = csv.replace(/^\uFEFF/, '').split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const [date, minText, maxText, avgText] = line
      .split(',')
      .map((cell) => cell.trim());
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date ?? '');
    if (!match) continue;

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const timestamp = new Date(year, month - 1, day).getTime();
    if (!Number.isFinite(timestamp)) continue;

    const parseValue = (value: string | undefined): number | null => {
      if (value === undefined || value === '') return null;
      const number = Number(value);
      return Number.isFinite(number) ? number : null;
    };

    const min = parseValue(minText);
    const max = parseValue(maxText);
    const avg = parseValue(avgText);
    if (min === null && max === null && avg === null) continue;

    rows.push({ date, timestamp, min, max, avg });
  }

  return rows;
}

/**
 * Fills dates missing from the API response with bundled historical rows.
 * API rows always win when the same date is present in both sources.
 */
export function mergeDailyTemperatures(
  apiRows: readonly DailyTemperature[],
  fallbackRows: readonly DailyTemperature[],
): DailyTemperature[] {
  const byDate = new Map<string, DailyTemperature>();
  for (const row of apiRows) {
    if (row?.date) byDate.set(row.date, row);
  }
  for (const row of fallbackRows) {
    if (row?.date && !byDate.has(row.date)) byDate.set(row.date, row);
  }
  return [...byDate.values()].sort(
    (a, b) => a.timestamp - b.timestamp || a.date.localeCompare(b.date),
  );
}

function dailyMean(row: DailyTemperature): number | null {
  if (row.avg != null && Number.isFinite(row.avg)) return row.avg;
  if (
    row.min != null &&
    row.max != null &&
    Number.isFinite(row.min) &&
    Number.isFinite(row.max)
  ) {
    return (row.min + row.max) / 2;
  }
  return null;
}

/**
 * Copies season rows, filling `webAvg` from daily temperatures only when the
 * row has neither its own ESP nor web outdoor temperature.
 */
export function withFallbackOutdoorTemperatures(
  records: readonly SeasonRecord[],
  daily: readonly DailyTemperature[],
): SeasonRecord[] {
  const byDate = new Map<string, number>();
  for (const row of daily) {
    const mean = dailyMean(row);
    if (row.date && mean != null) byDate.set(row.date, mean);
  }

  return records.map((record) => {
    if (record.espAvg != null || record.webAvg != null) return record;
    const fallback = byDate.get(record.date);
    return fallback == null ? record : { ...record, webAvg: fallback };
  });
}
