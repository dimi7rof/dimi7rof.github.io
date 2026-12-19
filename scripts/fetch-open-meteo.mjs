#!/usr/bin/env node
/**
 * Downloads daily outdoor temperatures for Bratsigovo from Open-Meteo's
 * historical archive (ERA5-Land, free/non-commercial, CC BY 4.0) and writes
 * import-ready CSV files under `.data/weather/`.
 *
 * Usage:
 *   node scripts/fetch-open-meteo.mjs
 *   node scripts/fetch-open-meteo.mjs 2019-08-01 2026-12-19
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = resolve(ROOT, '.data/weather');
const SEASONS_DIR = resolve(OUT_DIR, 'seasons');
const ASSET_DIR = resolve(ROOT, 'src/assets/weather');

const LATITUDE = 42.0239;
const LONGITUDE = 24.3756;
const TIMEZONE = 'Europe/Sofia';
const MODEL = 'era5_land';

const end = process.argv[3] || new Date().toISOString().slice(0, 10);
const start = process.argv[2] || '2018-08-01';

const url = new URL('https://archive-api.open-meteo.com/v1/archive');
url.searchParams.set('latitude', String(LATITUDE));
url.searchParams.set('longitude', String(LONGITUDE));
url.searchParams.set('start_date', start);
url.searchParams.set('end_date', end);
url.searchParams.set(
  'daily',
  'temperature_2m_mean,temperature_2m_max,temperature_2m_min',
);
url.searchParams.set('timezone', TIMEZONE);
url.searchParams.set('models', MODEL);

console.log(`Fetching ${start} → ${end} from Open-Meteo (${MODEL})...`);
const response = await fetch(url, {
  headers: { 'User-Agent': 'dimi7rof.github.io weather data fetch' },
});
if (!response.ok) {
  throw new Error(`Open-Meteo responded ${response.status}: ${await response.text()}`);
}
const data = await response.json();
const daily = data.daily ?? {};
const times = daily.time ?? [];
if (!times.length) throw new Error('Open-Meteo returned no daily rows.');

const csvCell = (value) => {
  if (value == null || !Number.isFinite(value)) return '';
  return String(value);
};

const header = 'date,min,max,avg';
// ERA5-Land lags ~5 days; drop trailing days that have no mean yet.
const rows = times
  .map((date, index) =>
    [
      date,
      csvCell(daily.temperature_2m_min?.[index]),
      csvCell(daily.temperature_2m_max?.[index]),
      csvCell(daily.temperature_2m_mean?.[index]),
    ].join(','),
  )
  .filter((_, index) => Number.isFinite(daily.temperature_2m_mean?.[index]));

await mkdir(SEASONS_DIR, { recursive: true });
await mkdir(ASSET_DIR, { recursive: true });
const dailyCsv = `${header}\n${rows.join('\n')}\n`;
await writeFile(resolve(OUT_DIR, 'bratsigovo-daily.csv'), dailyCsv);
await writeFile(resolve(ASSET_DIR, 'bratsigovo-daily.csv'), dailyCsv);

/** Same Aug–Jul season grouping as the dashboard (`seasonOfDate`). */
const seasonOf = (date) => {
  const [year, month] = date.split('-').map(Number);
  const startYear = month >= 8 ? year : year - 1;
  const pad = (value) => String(value % 100).padStart(2, '0');
  return `${pad(startYear)}-${pad(startYear + 1)}`;
};

const seasonRows = new Map();
for (const row of rows) {
  const season = seasonOf(row.slice(0, 10));
  if (!seasonRows.has(season)) seasonRows.set(season, []);
  seasonRows.get(season).push(row);
}

const written = [];
for (const [season, lines] of [...seasonRows].sort(([a], [b]) => a.localeCompare(b))) {
  const file = resolve(SEASONS_DIR, `${season}.csv`);
  await writeFile(file, `${header}\n${lines.join('\n')}\n`);
  written.push({ season, days: lines.length });
}

const readme = `# Bratsigovo daily temperatures (Open-Meteo, ERA5-Land)

Downloaded from the Open-Meteo Historical Weather API on ${new Date().toISOString().slice(0, 10)}.

- Requested point: ${LATITUDE}, ${LONGITUDE} (Bratsigovo, Bulgaria)
- Grid cell returned: ${data.latitude}, ${data.longitude} (elevation ${data.elevation} m)
- Model: ${MODEL} (ERA5-Land, ~11 km reanalysis; modelled, not a station reading)
- Timezone: ${TIMEZONE}
- Range: ${rows[0]?.split(',')[0]} → ${rows.at(-1)?.split(',')[0]} (${rows.length} days)
- Columns: \`date,min,max,avg\` — daily min/max/mean at 2 m in °C

## Files

- \`bratsigovo-daily.csv\` — all days in one file
- \`seasons/YY-YY.csv\` — split by Aug–Jul heating season (same naming as the dashboard)

## Attribution & caveats

- Contains modified Copernicus Climate Change Service information (ERA5-Land); Open-Meteo data is CC BY 4.0.
- Free API is for non-commercial use; see https://open-meteo.com/en/docs/historical-weather-api
- Reanalysis can differ from your web thermometer by ~1–3 °C, especially on clear/inversion days.
  Calibrate against seasons where you recorded \`webAvg\` before using these values as direct substitutes.

## Refresh

Run \`node scripts/fetch-open-meteo.mjs\` (optionally pass \`start\` and \`end\` as YYYY-MM-DD).
`;

await writeFile(resolve(OUT_DIR, 'README.md'), readme);

console.log(`Wrote ${rows.length} days to .data/weather/bratsigovo-daily.csv`);
console.log(
  `Season files: ${written.map((entry) => `${entry.season} (${entry.days}d)`).join(', ')}`,
);
