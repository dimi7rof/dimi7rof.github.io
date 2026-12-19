import { DailyTemperature, Kpis, SeasonRecord } from '../models';

export type Num = number | null | undefined;
export type TrendStatus = 'improving' | 'stable' | 'degrading';
export type Confidence = 'low' | 'medium' | 'high';

export const BGN_PER_EUR = 1.95583;
export const KG_PER_BAG = 15; // same as bagWeightKg in the Apps Script
export const DAY_MS = 24 * 3_600_000;
/** Rows with (base − outdoor) below this are skipped: the division explodes near the base temperature. */
export const MIN_DEGREE_DELTA = 2;
/** Rolling windows with less accumulated heat are too noisy to plot as kg/degree-day. */
export const MIN_ROLLING_DEGREE_DAYS = 2;
/** Intervals shorter than this are drawn with a different marker (noisy data). */
export const SHORT_INTERVAL_HOURS = 24;
/** Indoor comfort band used when recommending a burner setting. */
export const COMFORT_MIN = 20.5;
export const COMFORT_MAX = 23.5;

export interface OutdoorBucket {
  key: string;
  label: string;
  min: number;
  max: number;
}

/** Outdoor-temperature buckets for the settings-efficiency table. */
export const OUTDOOR_BUCKETS: OutdoorBucket[] = [
  { key: 'lt-5', label: '< -5°C', min: -Infinity, max: -5 },
  { key: 'm5-0', label: '-5…0°C', min: -5, max: 0 },
  { key: '0-5', label: '0…5°C', min: 0, max: 5 },
  { key: '5-10', label: '5…10°C', min: 5, max: 10 },
  { key: '10-15', label: '10…15°C', min: 10, max: 15 },
  { key: 'gte15', label: '≥ 15°C', min: 15, max: Infinity },
];

export interface SettingsEfficiencyGroup {
  key: string;
  settingsKey: string;
  label: string;
  bucketKey: string;
  records: number;
  days: number;
  kg: number;
  degreeDays: number;
  cost: number;
  costDays: number;
  indoorWeighted: number;
  indoorDays: number;
  kgPerDay: number | null;
  kgPerDegreeDay: number | null;
  costPerDay: number | null;
  indoorAvg: number | null;
  comfortOk: boolean | null;
  confidence: Confidence;
}

export interface SettingsBucket extends OutdoorBucket {
  groups: SettingsEfficiencyGroup[];
}

export interface SettingsEfficiency {
  buckets: SettingsBucket[];
  all: SettingsEfficiencyGroup[];
}

export interface EfficiencyDegradation {
  early: number;
  late: number;
  changePct: number;
  slopePer30d: number | null;
  status: TrendStatus;
  records: number;
  days: number;
}

export interface RecommendedSetting {
  group: SettingsEfficiencyGroup;
  bucket: SettingsBucket;
  current: number;
  exactMatch: boolean;
  currentLabel: string | null;
  currentGroup: SettingsEfficiencyGroup | null;
  savingPct: number | null;
  isCurrent: boolean;
}

export interface RefillInfo {
  latest: SeasonRecord;
  avgGapH: number | null;
  nextTs: number | null;
}

export interface ScatterPoint {
  x: number;
  y: number;
}

export interface TempPoint extends ScatterPoint {
  record: SeasonRecord;
}

export interface LinearFit {
  slope: number;
  intercept: number;
  r2: number | null;
}

export interface CumulativePoint {
  x: number;
  y: number;
  kg: number;
  record: SeasonRecord;
}

export interface RollingPoint {
  x: number;
  y: number;
  kg: number;
  degreeDays: number;
  days: number;
  record: SeasonRecord;
}

export interface NormalizedPoint {
  temp: number;
  kgPerDegreeDay: number;
  normalized: number;
}

function isFiniteNumber(value: number | null | undefined): value is number {
  return value != null && Number.isFinite(value);
}

/** Consumption of one row in bags/day (falls back to kg/day). */
export function bagsOf(record: SeasonRecord): number | null {
  return (
    record.bagsPerDay ??
    (record.kgPerDay == null ? null : record.kgPerDay / KG_PER_BAG)
  );
}

/** Outdoor temperature of the row: own ESP sensor first, web value as fallback (older seasons). */
export function outdoorOf(record: SeasonRecord): number | null {
  return record.espAvg ?? record.webAvg ?? null;
}

/** Average of the two floor sensors, used as an indoor-temperature proxy. */
export function indoorOf(record: SeasonRecord): number | null {
  return record.f1Max == null || record.f2Max == null
    ? null
    : (record.f1Max + record.f2Max) / 2;
}

/** Work per day: (avg floor-1 + floor-2)/2 − outdoor web avg; null when any input is missing. */
export function workOf(record: SeasonRecord): number | null {
  const f1 = record.f1Max;
  const f2 = record.f2Max;
  const out = record.webAvg;
  return f1 == null || f2 == null || out == null ? null : (f1 + f2) / 2 - out;
}

/** Kg recorded for a row, falling back to kg/day × interval length. */
function rowKg(record: SeasonRecord, days: number): number | null {
  if (isFiniteNumber(record.kg)) return record.kg;
  if (isFiniteNumber(record.kgPerDay)) return record.kgPerDay * days;
  return null;
}

/** Interval length in days; short or missing intervals count as one day. */
export function intervalDays(record: SeasonRecord): number {
  const hours = record.hours;
  return hours != null && Number.isFinite(hours) && hours > 0 ? hours / 24 : 1;
}

/** Water pump value, falling back to the legacy `cleaner` column. */
export function waterPumpOf(record: SeasonRecord): string | number | null {
  if (record.waterPump != null && String(record.waterPump).trim() !== '') {
    return record.waterPump;
  }
  return record.cleaner;
}

export function hasSettings(record: SeasonRecord): boolean {
  return [
    record.feed,
    record.pause,
    record.fan,
    record.targetTemp,
    record.correction,
    waterPumpOf(record),
  ].some((value) => value != null && String(value).trim() !== '');
}

export function settingsKeyOf(record: SeasonRecord): string {
  return [
    record.feed,
    record.pause,
    record.fan,
    record.targetTemp,
    record.correction,
    waterPumpOf(record),
  ]
    .map((value) => (value == null ? '' : String(value)))
    .join('|');
}

export function settingsLabel(record: SeasonRecord): string {
  const part = (value: unknown) =>
    value == null || value === '' ? '—' : String(value);
  return `${part(record.feed)} / ${part(record.pause)} · ${part(record.fan)} · ${part(
    record.targetTemp,
  )}°C · ${part(record.correction)} · ${part(waterPumpOf(record))}`;
}

export function bucketOf(temperature: number): OutdoorBucket {
  return (
    OUTDOOR_BUCKETS.find(
      (bucket) => temperature >= bucket.min && temperature < bucket.max,
    ) ?? OUTDOOR_BUCKETS[OUTDOOR_BUCKETS.length - 1]
  );
}

/** One point per day that has both an outdoor temperature and a consumption value. */
export function tempPoints(records: readonly SeasonRecord[]): TempPoint[] {
  const points: TempPoint[] = [];
  records.forEach((record) => {
    const temperature = outdoorOf(record);
    const bags = bagsOf(record);
    if (temperature == null || bags == null) return;
    if (!Number.isFinite(temperature) || !Number.isFinite(bags)) return;
    points.push({ x: temperature, y: bags, record });
  });
  return points;
}

/** Least-squares fit of y against x. Requires at least two distinct x values. */
export function linearFit(
  points: readonly ScatterPoint[],
): LinearFit | null {
  if (points.length < 2) return null;

  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;
  for (const point of points) {
    sumX += point.x;
    sumY += point.y;
    sumXY += point.x * point.y;
    sumXX += point.x * point.x;
  }

  const n = points.length;
  const denominator = n * sumXX - sumX * sumX;
  if (!denominator) return null;

  const slope = (n * sumXY - sumX * sumY) / denominator;
  const intercept = (sumY - slope * sumX) / n;
  const meanY = sumY / n;

  let total = 0;
  let residual = 0;
  for (const point of points) {
    const predicted = slope * point.x + intercept;
    total += (point.y - meanY) ** 2;
    residual += (point.y - predicted) ** 2;
  }

  return {
    slope,
    intercept,
    r2: total > 0 ? Math.max(0, 1 - residual / total) : null,
  };
}

/** Least-squares fit of consumption against outdoor temperature. */
export function tempFit(records: readonly SeasonRecord[]): LinearFit | null {
  return linearFit(tempPoints(records));
}

/**
 * Cumulative heating degree-days against cumulative kg for the season.
 * Every row with a temperature and consumption contributes its kg; degree-days
 * clamp at zero above the base temperature and are weighted by the interval
 * length. Uses the same totals as seasonEfficiency so the final slope equals
 * the season KPI.
 */
export function cumulative(
  records: readonly SeasonRecord[],
  base: number,
): CumulativePoint[] {
  let degreeDays = 0;
  let kg = 0;
  const points: CumulativePoint[] = [];

  records.forEach((record) => {
    const temperature = outdoorOf(record);
    if (temperature == null || !Number.isFinite(temperature)) return;
    const days = intervalDays(record);
    const dayKg = rowKg(record, days);
    if (dayKg == null || !Number.isFinite(dayKg)) return;
    degreeDays += Math.max(0, base - temperature) * days;
    kg += dayKg;
    points.push({ x: degreeDays, y: kg, kg: dayKg, record });
  });

  return points;
}

export function cumulativeSlope(
  points: readonly CumulativePoint[],
): number | null {
  if (!points.length) return null;
  const last = points[points.length - 1];
  return last.x > 0 ? last.y / last.x : null;
}

/**
 * Rolling kg per degree-day: for each record, divide the kg consumed in the
 * trailing N calendar days by the degree-days accumulated in the same window.
 * Each row covers the interval ending at its timestamp for `hours`; intervals
 * are weighted by their length and clipped to the window, so long refill gaps
 * don't count as one day. Rows missing consumption or outdoor temperature do
 * not contribute. Records must be sorted ascending by timestamp.
 */
export function rolling(
  records: readonly SeasonRecord[],
  base: number,
  periodDays: number,
): RollingPoint[] {
  const periodMs = periodDays * DAY_MS;
  const points: RollingPoint[] = [];

  records.forEach((record, index) => {
    let kg = 0;
    let degreeDays = 0;
    let days = 0;
    let usable = 0;
    const windowEnd = record.timestamp;
    const windowStart = windowEnd - periodMs;

    for (let i = index; i >= 0; i--) {
      const candidate = records[i];
      const durationDays = intervalDays(candidate);
      const durationMs = durationDays * DAY_MS;
      const end = candidate.timestamp;
      if (end <= windowStart) break;
      const start = end - durationMs;
      const overlapMs =
        Math.min(end, windowEnd) - Math.max(start, windowStart);
      if (overlapMs <= 0) continue;

      const temperature = outdoorOf(candidate);
      const dayKg = rowKg(candidate, durationDays);
      if (temperature == null || dayKg == null) continue;
      if (!Number.isFinite(temperature) || !Number.isFinite(dayKg)) continue;

      const fraction = overlapMs / durationMs;
      kg += dayKg * fraction;
      degreeDays += Math.max(0, base - temperature) * (overlapMs / DAY_MS);
      days += overlapMs / DAY_MS;
      usable += 1;
    }

    if (usable < 2 || degreeDays < MIN_ROLLING_DEGREE_DAYS) return;
    points.push({
      x: record.timestamp,
      y: kg / degreeDays,
      kg,
      degreeDays,
      days,
      record,
    });
  });

  return points;
}

/** Burner settings grouped by outdoor-temperature bucket, ranked by weather-normalized efficiency. */
export function settingsEfficiency(
  records: readonly SeasonRecord[],
  base: number,
): SettingsEfficiency {
  const buckets: SettingsBucket[] = OUTDOOR_BUCKETS.map((bucket) => ({
    ...bucket,
    groups: [],
  }));
  const map = new Map<string, SettingsEfficiencyGroup>();

  records.forEach((record) => {
    if (!hasSettings(record)) return;
    const temperature = outdoorOf(record);
    const kgPerDay = record.kgPerDay;
    if (
      temperature == null ||
      kgPerDay == null ||
      !Number.isFinite(temperature) ||
      !Number.isFinite(kgPerDay)
    )
      return;

    const delta = base - temperature;
    if (delta < MIN_DEGREE_DELTA) return;

    const days = intervalDays(record);
    const kg = record.kg ?? kgPerDay * days;
    if (kg == null || !Number.isFinite(kg) || kg <= 0) return;

    const degreeDays = delta * days;
    const bucket = bucketOf(temperature);
    const settingsKey = settingsKeyOf(record);
    const mapKey = `${bucket.key}::${settingsKey}`;
    let group = map.get(mapKey);
    if (!group) {
      group = {
        key: mapKey,
        settingsKey,
        label: settingsLabel(record),
        bucketKey: bucket.key,
        records: 0,
        days: 0,
        kg: 0,
        degreeDays: 0,
        cost: 0,
        costDays: 0,
        indoorWeighted: 0,
        indoorDays: 0,
        kgPerDay: null,
        kgPerDegreeDay: null,
        costPerDay: null,
        indoorAvg: null,
        comfortOk: null,
        confidence: 'low',
      };
      map.set(mapKey, group);
    }

    group.records += 1;
    group.days += days;
    group.kg += kg;
    group.degreeDays += degreeDays;

    const costPerDay = record.costPerDay;
    if (isFiniteNumber(costPerDay)) {
      group.cost += costPerDay * days;
      group.costDays += days;
    }

    const indoor = indoorOf(record);
    if (indoor != null) {
      group.indoorWeighted += indoor * days;
      group.indoorDays += days;
    }
  });

  const all = [...map.values()];
  all.forEach((group) => {
    group.kgPerDay = group.days > 0 ? group.kg / group.days : null;
    group.kgPerDegreeDay =
      group.degreeDays > 0 ? group.kg / group.degreeDays : null;
    group.costPerDay =
      group.costDays > 0 ? group.cost / group.costDays : null;
    group.indoorAvg =
      group.indoorDays > 0 ? group.indoorWeighted / group.indoorDays : null;
    group.comfortOk =
      group.indoorAvg == null
        ? null
        : group.indoorAvg >= COMFORT_MIN && group.indoorAvg <= COMFORT_MAX;
    group.confidence =
      group.days >= 7 ? 'high' : group.days >= 3 ? 'medium' : 'low';
  });

  all.forEach((group) => {
    buckets
      .find((bucket) => bucket.key === group.bucketKey)
      ?.groups.push(group);
  });

  buckets.forEach((bucket) => {
    bucket.groups.sort(
      (a, b) => (a.kgPerDegreeDay ?? Infinity) - (b.kgPerDegreeDay ?? Infinity),
    );
  });

  return { buckets: buckets.filter((bucket) => bucket.groups.length), all };
}

/** Best setting for the current outdoor temperature, with a fallback to the nearest bucket. */
export function recommendedSetting(
  records: readonly SeasonRecord[],
  current: number | null,
  base: number,
): RecommendedSetting | null {
  const efficiency = settingsEfficiency(records, base);
  if (current == null || !efficiency.all.length) return null;

  const bestOf = (bucket: SettingsBucket) => {
    const comfortable = bucket.groups.filter(
      (group) => group.kgPerDegreeDay != null && group.comfortOk !== false,
    );
    const pool = comfortable.length
      ? comfortable
      : bucket.groups.filter((group) => group.kgPerDegreeDay != null);
    return pool[0] ?? null;
  };

  const exactBucket = efficiency.buckets.find(
    (bucket) => current >= bucket.min && current < bucket.max,
  );
  let bucket = exactBucket ?? null;
  let group = bucket ? bestOf(bucket) : null;
  let exactMatch = group !== null;

  if (!group) {
    const midpoint = (candidate: SettingsBucket) => {
      if (Number.isFinite(candidate.min) && Number.isFinite(candidate.max))
        return (candidate.min + candidate.max) / 2;
      return current;
    };
    const nearest = [...efficiency.buckets].sort(
      (a, b) =>
        Math.abs(midpoint(a) - current) - Math.abs(midpoint(b) - current),
    );
    for (const candidate of nearest) {
      const best = bestOf(candidate);
      if (best) {
        bucket = candidate;
        group = best;
        exactMatch = false;
        break;
      }
    }
  }

  if (!group || !bucket) return null;

  const latest = records.at(-1) ?? null;
  const currentKey =
    latest && hasSettings(latest) ? settingsKeyOf(latest) : null;
  const currentLabel =
    latest && hasSettings(latest) ? settingsLabel(latest) : null;
  const currentGroup = currentKey
    ? (bucket.groups.find(
        (candidate) => candidate.settingsKey === currentKey,
      ) ?? null)
    : null;
  const savingPct =
    currentGroup?.kgPerDegreeDay != null &&
    group.kgPerDegreeDay != null &&
    currentGroup.kgPerDegreeDay > 0
      ? ((currentGroup.kgPerDegreeDay - group.kgPerDegreeDay) /
          currentGroup.kgPerDegreeDay) *
        100
      : null;

  return {
    group,
    bucket,
    current,
    exactMatch,
    currentLabel,
    currentGroup,
    savingPct,
    isCurrent: currentKey === group.settingsKey,
  };
}

/** Early-vs-late season efficiency change at the selected base temperature. */
export function efficiencyDegradation(
  records: readonly SeasonRecord[],
  base: number,
): EfficiencyDegradation | null {
  const rows = records
    .map((record) => {
      const temperature = outdoorOf(record);
      const kgPerDay = record.kgPerDay;
      if (
        temperature == null ||
        kgPerDay == null ||
        !Number.isFinite(temperature) ||
        !Number.isFinite(kgPerDay)
      )
        return null;
      const delta = base - temperature;
      if (delta < MIN_DEGREE_DELTA) return null;
      const days = intervalDays(record);
      const kg = record.kg ?? kgPerDay * days;
      if (kg == null || !Number.isFinite(kg) || kg <= 0) return null;
      return { ts: record.timestamp, kg, degreeDays: delta * days, days };
    })
    .filter(
      (
        row,
      ): row is {
        ts: number;
        kg: number;
        degreeDays: number;
        days: number;
      } => row !== null,
    )
    .sort((a, b) => a.ts - b.ts);

  if (rows.length < 4) return null;
  const totalDays = rows.reduce((sum, row) => sum + row.days, 0);
  if (totalDays < 7) return null;

  const aggregate = (part: typeof rows) => {
    const kg = part.reduce((sum, row) => sum + row.kg, 0);
    const degreeDays = part.reduce((sum, row) => sum + row.degreeDays, 0);
    return degreeDays > 0 ? kg / degreeDays : null;
  };

  const middle = Math.floor(rows.length / 2);
  const early = aggregate(rows.slice(0, middle));
  const late = aggregate(rows.slice(middle));
  if (early == null || late == null || early <= 0) return null;

  const changePct = ((late - early) / early) * 100;

  // Linear trend of kg/degree-day over days since the first usable row.
  const first = rows[0].ts;
  const points = rows.map((row) => ({
    x: (row.ts - first) / DAY_MS,
    y: row.kg / row.degreeDays,
  }));
  const fit = linearFit(points);

  return {
    early,
    late,
    changePct,
    slopePer30d: fit == null ? null : fit.slope * 30,
    status:
      changePct >= 5
        ? 'degrading'
        : changePct <= -5
          ? 'improving'
          : 'stable',
    records: rows.length,
    days: totalDays,
  };
}

/** Refill = a dated row with bags > 0. Next refill = latest refill + average of the last 3 gaps. */
export function refill(records: readonly SeasonRecord[]): RefillInfo | null {
  const refills = records.filter((record) => (record.bags ?? 0) > 0);
  const latest = refills.at(-1);
  if (!latest) return null;

  const pts = refills.slice(-4); // up to 4 refills -> 3 gaps
  const gaps = pts
    .slice(1)
    .map(
      (record, index) =>
        ((record.timestamp - pts[index].timestamp) / 3_600_000 /
          record.bags!) *
        5,
    );
  const avgGapH = gaps.length
    ? gaps.reduce((a, b) => a + b, 0) / gaps.length
    : null;

  let nextTs: number | null = null;
  if (avgGapH !== null) {
    const date = new Date(latest.timestamp + avgGapH * 3_600_000);
    date.setMinutes(date.getMinutes() >= 30 ? 60 : 0, 0, 0); // nearest hour
    nextTs = date.getTime();
  }
  return { latest, avgGapH, nextTs };
}

export interface BurnForecast {
  /** Bags burned since the latest refill, or null when unknown. */
  expectedBags: number | null;
  /** Rate source behind the projection, or null when there is nothing to project. */
  basis: 'temperature' | 'refills' | null;
  /** Indoor temperature (°C) used by the temperature basis, else null. */
  indoor: number | null;
  /** Outdoor temperature (°C) used by the temperature basis, else null. */
  outdoor: number | null;
}

export interface BurnForecastContext {
  /**
   * Current outdoor temperature from the climate sensor. Used for the uncovered
   * part of the period (e.g. today before its daily row exists) and as the
   * fallback when no daily temperatures are available.
   */
  outdoor?: number | null;
  /**
   * Daily outdoor readings (min/max/avg). When present they drive the
   * projection by integrating the actual temperature over the period since the
   * last refill, instead of applying the latest reading to the whole period.
   */
  daily?: readonly DailyTemperature[];
}

function emptyBurnForecast(): BurnForecast {
  return { expectedBags: null, basis: null, indoor: null, outdoor: null };
}

function dailyTemperatureOf(row: DailyTemperature): number | null {
  if (isFiniteNumber(row.avg)) return row.avg;
  if (isFiniteNumber(row.min) && isFiniteNumber(row.max)) {
    return (row.min + row.max) / 2;
  }
  return null;
}

/** Local-midnight timestamp of a `yyyy-MM-dd` date or of the day containing `ts`. */
function localDayStart(value: number | string): number | null {
  if (typeof value === 'string') {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) return null;
    return new Date(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3]),
    ).getTime();
  }
  const date = new Date(value);
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
  ).getTime();
}

/** Next local midnight; follows calendar days across DST changes. */
function nextDayStart(dayStart: number): number {
  const date = new Date(dayStart);
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() + 1,
  ).getTime();
}

interface PeriodTemperature {
  /** Accumulated (indoor − outdoor) °C·days over the period. */
  degreeDays: number;
  /** Time-weighted mean outdoor temperature over the period. */
  avgOutdoor: number;
  /** Overlap days backed by a recorded daily temperature. */
  coveredDays: number;
}

/**
 * Integrates the outdoor temperature over `[start, end]` using daily readings,
 * weighting each calendar day by its overlap with the window. Days missing from
 * the daily data (typically today) fall back to `fallbackOutdoor`. Returns null
 * when no day in the window has a recorded temperature.
 */
function periodTemperature(
  daily: readonly DailyTemperature[] | undefined,
  start: number,
  end: number,
  indoor: number,
  fallbackOutdoor: number,
): PeriodTemperature | null {
  if (!daily?.length || end <= start) return null;

  const temps = new Map<number, number>();
  daily.forEach((row) => {
    const day = localDayStart(row.date);
    const value = dailyTemperatureOf(row);
    if (day == null || value == null) return;
    temps.set(day, value);
  });
  if (!temps.size) return null;

  let degreeDays = 0;
  let outdoorSum = 0;
  let days = 0;
  let coveredDays = 0;

  let day = localDayStart(start);
  if (day == null) return null;
  for (; day < end; day = nextDayStart(day)) {
    const overlapStart = Math.max(start, day);
    const overlapEnd = Math.min(end, nextDayStart(day));
    const overlapDays = (overlapEnd - overlapStart) / DAY_MS;
    if (overlapDays <= 0) continue;

    const recorded = temps.get(day);
    const outdoor = recorded ?? fallbackOutdoor;
    outdoorSum += outdoor * overlapDays;
    degreeDays += Math.max(0, indoor - outdoor) * overlapDays;
    days += overlapDays;
    if (recorded != null) coveredDays += overlapDays;
  }

  if (days <= 0 || coveredDays <= 0) return null;
  return { degreeDays, avgOutdoor: outdoorSum / days, coveredDays };
}

/**
 * Bags burned since the latest refill. Takes the newest row that has both
 * consumption and temperatures and rescales its kg/day from the row's own
 * indoor−outdoor difference to the heat demand of the period: degree-days
 * integrated from daily outdoor readings since the refill, with the current
 * outdoor temperature filling uncovered time. Without daily readings, projects
 * that rate onto the current outdoor temperature instead.
 */
function temperatureBurnForecast(
  records: readonly SeasonRecord[],
  elapsedDays: number,
  refillTimestamp: number,
  now: number,
  liveOutdoor: number | null | undefined,
  daily: readonly DailyTemperature[] | undefined,
): BurnForecast | null {
  for (let index = records.length - 1; index >= 0; index--) {
    const record = records[index];
    const indoor = indoorOf(record);
    const measuredOutdoor = outdoorOf(record);
    const kgPerDay = isFiniteNumber(record.kgPerDay)
      ? record.kgPerDay
      : isFiniteNumber(record.bagsPerDay)
        ? record.bagsPerDay * KG_PER_BAG
        : null;
    if (
      indoor == null ||
      measuredOutdoor == null ||
      kgPerDay == null ||
      kgPerDay <= 0
    )
      continue;

    const currentOutdoor = isFiniteNumber(liveOutdoor)
      ? liveOutdoor
      : measuredOutdoor;
    const measuredDelta = indoor - measuredOutdoor;
    if (measuredDelta < MIN_DEGREE_DELTA) {
      return null;
    }

    const period = periodTemperature(
      daily,
      refillTimestamp,
      now,
      indoor,
      currentOutdoor,
    );
    if (period) {
      const kgPerDegreeDay = kgPerDay / measuredDelta;
      return {
        expectedBags: (kgPerDegreeDay * period.degreeDays) / KG_PER_BAG,
        basis: 'temperature',
        indoor,
        outdoor: period.avgOutdoor,
      };
    }

    const currentDelta = indoor - currentOutdoor;
    if (currentDelta < MIN_DEGREE_DELTA) {
      return null;
    }

    const currentKgPerDay = kgPerDay * (currentDelta / measuredDelta);
    return {
      expectedBags: (currentKgPerDay / KG_PER_BAG) * elapsedDays,
      basis: 'temperature',
      indoor,
      outdoor: currentOutdoor,
    };
  }
  return null;
}

/**
 * Bags burned since the latest refill up to `now`. Prefers the newest row with
 * consumption and indoor/outdoor temperatures, rescaled to the degree-days
 * accumulated since the refill from daily outdoor temperatures (or to the
 * current outdoor temperature when no daily data exists); falls back to the
 * average burn rate of the last 3 refills (bags per day between consecutive
 * refills, where a refill has bags > 0).
 */
export function expectedBurnForecast(
  records: readonly SeasonRecord[],
  now = Date.now(),
  context: BurnForecastContext = {},
): BurnForecast {
  const info = refill(records);
  if (!info) return emptyBurnForecast();

  const elapsedDays = Math.max(0, (now - info.latest.timestamp) / DAY_MS);
  const temperature = temperatureBurnForecast(
    records,
    elapsedDays,
    info.latest.timestamp,
    now,
    context.outdoor,
    context.daily,
  );
  if (temperature) return temperature;

  const refills = records.filter((record) => (record.bags ?? 0) > 0);
  if (refills.length < 2) return emptyBurnForecast();

  const gaps: { bags: number; days: number }[] = [];
  for (let i = 1; i < refills.length; i++) {
    const days = (refills[i].timestamp - refills[i - 1].timestamp) / DAY_MS;
    if (days > 0) gaps.push({ bags: refills[i].bags ?? 0, days });
  }
  const recent = gaps.slice(-3);
  const days = recent.reduce((sum, gap) => sum + gap.days, 0);
  if (days <= 0) return emptyBurnForecast();

  const bagsPerDay =
    recent.reduce((sum, gap) => sum + gap.bags, 0) / days;
  return {
    expectedBags: bagsPerDay * elapsedDays,
    basis: 'refills',
    indoor: null,
    outdoor: null,
  };
}

/** Stock in bags, falling back to kg. */
export function stockBagsOf(
  kpis: Partial<Kpis>,
  kgPerBag = KG_PER_BAG,
): number | null {
  return (
    kpis.stockBags ?? (kpis.stockKg != null ? kpis.stockKg / kgPerBag : null)
  );
}

/** Days of autonomy from stock ÷ consumption rate, or null when it cannot be computed. */
export function autonomyFrom(
  stockBags: Num,
  ratePerDay: Num,
): number | null {
  const stock = stockBags == null ? null : Number(stockBags);
  const rate = ratePerDay == null ? null : Number(ratePerDay);
  if (
    stock == null ||
    rate == null ||
    !Number.isFinite(stock) ||
    !Number.isFinite(rate)
  )
    return null;
  if (rate <= 0) return null;
  return stock / rate;
}

/** Records in a trailing window of `days` days, anchored to the latest record. */
export function recentRecords(
  records: readonly SeasonRecord[],
  days: number,
): SeasonRecord[] {
  const latestTimestamp = records.at(-1)?.timestamp;
  if (latestTimestamp == null) return [];
  const cutoff = latestTimestamp - days * DAY_MS;
  return records.filter((record) => record.timestamp >= cutoff);
}

/** Average consumption (bags/day) over the last `days` days of records. */
export function averageRecentConsumption(
  records: readonly SeasonRecord[],
  days = 7,
): number | null {
  const recent = recentRecords(records, days)
    .map((record) => bagsOf(record))
    .filter((value): value is number => value != null && Number.isFinite(value));
  return recent.length
    ? recent.reduce((a, b) => a + b, 0) / recent.length
    : null;
}

/** Consumption (bags/day) from the latest recorded day, falling back to the KPI. */
export function latestConsumptionBagsPerDay(
  records: readonly SeasonRecord[],
  kpis: Partial<Kpis>,
  kgPerBag = KG_PER_BAG,
): number | null {
  const latest = records.at(-1) ?? kpis.latest ?? null;
  return (
    (latest ? bagsOf(latest) : null) ??
    (kpis.latestKgPerDay != null ? kpis.latestKgPerDay / kgPerBag : null)
  );
}

/**
 * Year every season is projected onto for the cross-season comparison chart.
 * Its second half (January–July) is a leap year, so 29 February rows stay put.
 */
export const SEASON_ALIGN_YEAR = 2003;

/**
 * Places a row on a shared August–July axis so seasons of different years can
 * be overlaid: August–December maps to the first year of the season,
 * January–July to the second. Falls back to the row's own timestamp when the
 * sheet date is missing or malformed.
 */
export function alignedTimestamp(
  record: Pick<SeasonRecord, 'date' | 'timestamp'>,
  referenceYear = SEASON_ALIGN_YEAR,
): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(record.date ?? '');
  if (!match) return record.timestamp;

  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return record.timestamp;
  }

  const year = month >= 8 ? referenceYear : referenceYear + 1;
  const timestamp = new Date(year, month - 1, day).getTime();
  return Number.isFinite(timestamp) ? timestamp : record.timestamp;
}

/** Weather-normalized consumption of one row, or null when it can't be computed reliably. */
export function normalise(
  record: SeasonRecord,
  base: number,
  ref: number,
): NormalizedPoint | null {
  const temp = outdoorOf(record);
  if (temp == null || record.kgPerDay == null) return null;
  const delta = base - temp;
  if (delta < MIN_DEGREE_DELTA) return null;
  const kgPerDegreeDay = record.kgPerDay / delta;
  return { temp, kgPerDegreeDay, normalized: kgPerDegreeDay * (base - ref) };
}

/**
 * Season average normalized consumption, weighted by degree-days
 * (long intervals count more than short ones).
 */
export function seasonNormalizedAverage(
  records: readonly SeasonRecord[],
  base: number,
  ref: number,
): number | null {
  let kgSum = 0;
  let degreeDays = 0;
  records.forEach((record) => {
    const normalized = normalise(record, base, ref);
    if (!normalized || record.kg == null || !record.hours) return;
    kgSum += record.kg;
    degreeDays += ((base - normalized.temp) * record.hours) / 24;
  });
  return degreeDays > 0 ? (kgSum / degreeDays) * (base - ref) : null;
}

export interface SeasonEfficiencySummary {
  /** Season kg per degree-day at the selected base temperature. */
  kgPerDegreeDay: number | null;
  /** Season cost per degree-day (same rows as the kg ratio). */
  costPerDegreeDay: number | null;
  /** Average kg burned per elapsed hour (kg ÷ interval hours). */
  kgPerHour: number | null;
  /** Day-weighted average kg/day across rows that report hours. */
  kgPerDay: number | null;
  /** Season kg/day normalized to the reference outdoor temperature. */
  normalisedKgPerDay: number | null;
  /** Day-weighted average outdoor temperature. */
  outdoorAvg: number | null;
  /** Day-weighted average cost per day (in the season's own currency). */
  costPerDay: number | null;
  /** Day-weighted average indoor temperature. */
  indoorAvg: number | null;
  /** Whether `indoorAvg` sits inside the comfort band. */
  comfortOk: boolean | null;
  /** Total monitored days (sum of each row's interval). */
  days: number;
  degreeDays: number;
  kg: number;
  cost: number | null;
  hours: number;
}

/**
 * Season-level burner efficiency summary. Ratios are aggregated across rows
 * (not averaged per row) so long intervals weigh more than short ones.
 * Degree-days clamp at zero above the base temperature and every row with a
 * temperature and consumption contributes its kg, matching the cumulative
 * chart totals.
 */
export function seasonEfficiency(
  records: readonly SeasonRecord[],
  base: number,
  reference: number,
): SeasonEfficiencySummary {
  let degreeDays = 0;
  let kg = 0;
  let costForDegree = 0;
  let totalCost = 0;
  let totalCostDays = 0;
  let hours = 0;
  let kgForRate = 0;
  let hoursForRate = 0;
  let indoorWeighted = 0;
  let indoorDays = 0;
  let outdoorWeighted = 0;
  let outdoorDays = 0;
  let totalDays = 0;

  records.forEach((record) => {
    const days = intervalDays(record);
    totalDays += days;
    const recordKg = rowKg(record, days);
    const temperature = outdoorOf(record);
    if (temperature != null && Number.isFinite(temperature)) {
      outdoorWeighted += temperature * days;
      outdoorDays += days;
    }

    if (
      recordKg != null &&
      temperature != null &&
      Number.isFinite(temperature)
    ) {
      degreeDays += Math.max(0, base - temperature) * days;
      kg += recordKg;
      if (isFiniteNumber(record.costPerDay)) {
        costForDegree += record.costPerDay * days;
      }
    }

    if (isFiniteNumber(record.costPerDay)) {
      totalCost += record.costPerDay * days;
      totalCostDays += days;
    }

    if (isFiniteNumber(record.hours) && record.hours > 0) {
      hours += record.hours;
      if (recordKg != null) {
        kgForRate += recordKg;
        hoursForRate += record.hours;
      }
    }

    const indoor = indoorOf(record);
    if (indoor != null && Number.isFinite(indoor)) {
      indoorWeighted += indoor * days;
      indoorDays += days;
    }
  });

  const indoorAvg = indoorDays > 0 ? indoorWeighted / indoorDays : null;
  const outdoorAvg = outdoorDays > 0 ? outdoorWeighted / outdoorDays : null;
  const kgPerDay = hoursForRate > 0 ? (kgForRate / hoursForRate) * 24 : null;

  return {
    kgPerDegreeDay: degreeDays > 0 ? kg / degreeDays : null,
    costPerDegreeDay:
      degreeDays > 0 && totalCostDays > 0 ? costForDegree / degreeDays : null,
    kgPerHour: hoursForRate > 0 ? kgForRate / hoursForRate : null,
    kgPerDay,
    normalisedKgPerDay: seasonNormalizedAverage(records, base, reference),
    outdoorAvg,
    costPerDay: totalCostDays > 0 ? totalCost / totalCostDays : null,
    indoorAvg,
    comfortOk:
      indoorAvg == null
        ? null
        : indoorAvg >= COMFORT_MIN && indoorAvg <= COMFORT_MAX,
    days: totalDays,
    degreeDays,
    kg,
    cost: totalCostDays > 0 ? totalCost : null,
    hours,
  };
}

export interface BucketEfficiency {
  key: string;
  label: string;
  days: number;
  kg: number;
  degreeDays: number;
  kgPerDegreeDay: number | null;
  kgPerDay: number | null;
  indoorAvg: number | null;
  comfortOk: boolean | null;
}

/**
 * Efficiency per outdoor-temperature bucket, aggregating every row with a
 * usable temperature and consumption value. Unlike settingsEfficiency this
 * does not require burner settings, so it shows where the season's losses
 * concentrate regardless of how often settings were recorded.
 */
export function efficiencyByBucket(
  records: readonly SeasonRecord[],
  base: number,
): BucketEfficiency[] {
  interface Acc extends BucketEfficiency {
    indoorWeighted: number;
    indoorDays: number;
  }
  const map = new Map<string, Acc>();

  records.forEach((record) => {
    const temperature = outdoorOf(record);
    if (temperature == null) return;
    const days = intervalDays(record);
    const recordKg = isFiniteNumber(record.kg)
      ? record.kg
      : isFiniteNumber(record.kgPerDay)
        ? record.kgPerDay * days
        : null;
    if (recordKg == null) return;
    const delta = base - temperature;
    if (delta < MIN_DEGREE_DELTA) return;

    const bucket = bucketOf(temperature);
    let acc = map.get(bucket.key);
    if (!acc) {
      acc = {
        key: bucket.key,
        label: bucket.label,
        days: 0,
        kg: 0,
        degreeDays: 0,
        kgPerDegreeDay: null,
        kgPerDay: null,
        indoorAvg: null,
        comfortOk: null,
        indoorWeighted: 0,
        indoorDays: 0,
      };
      map.set(bucket.key, acc);
    }
    acc.days += days;
    acc.kg += recordKg;
    acc.degreeDays += delta * days;
    const indoor = indoorOf(record);
    if (indoor != null && Number.isFinite(indoor)) {
      acc.indoorWeighted += indoor * days;
      acc.indoorDays += days;
    }
  });

  return OUTDOOR_BUCKETS.filter((bucket) => map.has(bucket.key)).map(
    (bucket) => {
      const acc = map.get(bucket.key)!;
      const indoorAvg =
        acc.indoorDays > 0 ? acc.indoorWeighted / acc.indoorDays : null;
      return {
        key: acc.key,
        label: acc.label,
        days: acc.days,
        kg: acc.kg,
        degreeDays: acc.degreeDays,
        kgPerDegreeDay:
          acc.degreeDays > 0 ? acc.kg / acc.degreeDays : null,
        kgPerDay: acc.days > 0 ? acc.kg / acc.days : null,
        indoorAvg,
        comfortOk:
          indoorAvg == null
            ? null
            : indoorAvg >= COMFORT_MIN && indoorAvg <= COMFORT_MAX,
      };
    },
  );
}

export interface TemperatureConsumption {
  degree: number;
  label: string;
  avgTemp: number;
  days: number;
  kg: number;
  kgPerDay: number | null;
  bagsPerDay: number | null;
}

/**
 * Average consumption per 1°C outdoor-temperature bucket. Temperatures are
 * rounded to the nearest degree so each bar covers [d - 0.5, d + 0.5) °C.
 * Consumption and temperatures are weighted by each row's interval in days.
 */
export function consumptionByTemperature(
  records: readonly SeasonRecord[],
): TemperatureConsumption[] {
  interface Acc {
    degree: number;
    days: number;
    kg: number;
    tempWeighted: number;
    tempDays: number;
  }
  const map = new Map<number, Acc>();

  records.forEach((record) => {
    const temperature = outdoorOf(record);
    if (temperature == null || !Number.isFinite(temperature)) return;
    const days = intervalDays(record);
    const recordKg = isFiniteNumber(record.kg)
      ? record.kg
      : isFiniteNumber(record.kgPerDay)
        ? record.kgPerDay * days
        : null;
    if (recordKg == null) return;

    const degree = Math.round(temperature) || 0;
    let acc = map.get(degree);
    if (!acc) {
      acc = { degree, days: 0, kg: 0, tempWeighted: 0, tempDays: 0 };
      map.set(degree, acc);
    }
    acc.days += days;
    acc.kg += recordKg;
    acc.tempWeighted += temperature * days;
    acc.tempDays += days;
  });

  return [...map.values()]
    .sort((a, b) => a.degree - b.degree)
    .map((acc) => {
      const kgPerDay = acc.days > 0 ? acc.kg / acc.days : null;
      return {
        degree: acc.degree,
        label: `${acc.degree}°C`,
        avgTemp: acc.tempDays > 0 ? acc.tempWeighted / acc.tempDays : acc.degree,
        days: acc.days,
        kg: acc.kg,
        kgPerDay,
        bagsPerDay: kgPerDay == null ? null : kgPerDay / KG_PER_BAG,
      };
    });
}

/** kg consumed per degree of heating work; null when the work is not positive. */
export function kgPerDegree(
  record: SeasonRecord,
  degrees: number | null | undefined,
): number | null {
  const kg = record.kgPerDay;
  return degrees == null || kg == null || degrees <= 0 ? null : kg / degrees;
}

/** Convert a cost to EUR, rounding to cents. Null values pass through. */
export function toEur(value: number | null, currency: string): number | null {
  return value === null
    ? null
    : Math.round((currency === 'BGN' ? value / BGN_PER_EUR : value) * 100) / 100;
}
