import type { ElementRef } from '@angular/core';
import type { ChartStore } from '../shared/chart.utils';
import { destroyChart, upsertChart } from '../shared/chart.utils';
import { chartBase, cssVar, lineDataset } from '../shared/chart-theme';
import type { DailyTemperature } from '../models';
import { SEASON_ALIGN_YEAR, alignedTimestamp, toEur } from './analytics';
import type { DashboardStore } from './dashboard.store';

const MONTHS_BG = ['Окт', 'Ное', 'Дек', 'Яну', 'Фев', 'Мар', 'Апр'];

/** The outdoor chart can show the whole Aug–Jul season or just Oct–Apr. */
export type OutdoorRange = 'season' | 'full';

/** Which daily reading the outdoor chart plots. */
export type OutdoorMeasure = 'min' | 'max' | 'avg';

export interface OutdoorView {
  range: OutdoorRange;
  measure: OutdoorMeasure;
}

export interface OutdoorExtreme {
  value: number;
  date: string;
}

export interface OutdoorSeasonExtremes {
  season: string;
  min: OutdoorExtreme | null;
  max: OutdoorExtreme | null;
}

export interface CompareChartRefs {
  monthlyAverage?: ElementRef<HTMLCanvasElement>;
  monthlyTotal?: ElementRef<HTMLCanvasElement>;
  monthlyCost?: ElementRef<HTMLCanvasElement>;
  normalizedCompare?: ElementRef<HTMLCanvasElement>;
  outdoorCompare?: ElementRef<HTMLCanvasElement>;
}

export function renderCompareCharts(
  store: DashboardStore,
  charts: ChartStore,
  refs: CompareChartRefs,
  outdoorView: OutdoorView,
): void {
  const data = store.overviewData();
  if (!data) {
    destroyChart(charts, 'monthlyAverage');
    destroyChart(charts, 'monthlyTotal');
    destroyChart(charts, 'monthlyCost');
    return;
  }

  const base = chartBase(store.locale());
  const palette = store.palette;
  const labels = store.i18n.lang() === 'bg' ? MONTHS_BG : data.monthNames;

  if (refs.monthlyAverage) {
    upsertChart(charts, 'monthlyAverage', refs.monthlyAverage.nativeElement, {
      type: 'line',
      data: {
        labels,
        datasets: data.seasons.map((season, index) => ({
          ...lineDataset(
            season.name,
            season.months.map((month) => month.averageKgPerDay ?? null),
            palette[index % palette.length],
          ),
          spanGaps: false,
        })),
      },
      options: base,
    });
  } else {
    destroyChart(charts, 'monthlyAverage');
  }

  if (refs.monthlyTotal) {
    upsertChart(charts, 'monthlyTotal', refs.monthlyTotal.nativeElement, {
      type: 'bar',
      data: {
        labels,
        datasets: data.seasons.map((season, index) => ({
          label: season.name,
          data: season.months.map((month) =>
            month.recordedKg > 0 ? month.recordedKg : null,
          ),
          backgroundColor: `${palette[index % palette.length]}bb`,
          borderRadius: 4,
          maxBarThickness: 22,
        })),
      },
      options: base,
    });
  } else {
    destroyChart(charts, 'monthlyTotal');
  }

  // Costs in EUR (BGN seasons are converted); seasons without a cost column are skipped.
  const costSeasons = data.seasons
    .map((season, index) => ({ season, index }))
    .filter(({ season }) =>
      season.months.some((month) => month.recordedCost != null),
    );

  if (refs.monthlyCost) {
    upsertChart(charts, 'monthlyCost', refs.monthlyCost.nativeElement, {
      type: 'bar',
      data: {
        labels,
        datasets: costSeasons.map(({ season, index }) => ({
          label: season.name,
          currency: season.currency,
          data: season.months.map((month) =>
            toEur(month.recordedCost ?? null, season.currency),
          ),
          original: season.months.map((month) => month.recordedCost ?? null),
          backgroundColor: `${palette[index % palette.length]}bb`,
          borderRadius: 4,
          maxBarThickness: 22,
        })),
      },
      options: {
        ...base,
        plugins: {
          ...base.plugins,
          tooltip: {
            ...base.plugins.tooltip,
            callbacks: {
              label: (context: any) =>
                context.parsed.y == null
                  ? ''
                  : `${context.dataset.label}: ${store.fmt(context.parsed.y, 2)} EUR` +
                    (context.dataset.currency === 'BGN'
                      ? ` (${store.fmt(context.dataset.original[context.dataIndex], 2)} BGN)`
                      : ''),
            },
          },
        },
        scales: {
          ...base.scales,
          y: {
            ...base.scales.y,
            title: {
              display: true,
              text: 'EUR',
              color: cssVar('--muted'),
              font: { size: 9 },
            },
          },
        },
      },
    });
  } else {
    destroyChart(charts, 'monthlyCost');
  }

  renderNormalizedComparison(store, charts, refs.normalizedCompare);
  renderOutdoorComparison(store, charts, refs.outdoorCompare, outdoorView);
}

function renderNormalizedComparison(
  store: DashboardStore,
  charts: ChartStore,
  ref: ElementRef<HTMLCanvasElement> | undefined,
): void {
  const seasons = store.normalizedSeasons();
  if (!seasons.length || !ref) {
    destroyChart(charts, 'normalizedCompare');
    return;
  }

  // Chart.js rewrites `options.scales` while building a chart, so the shared
  // `base` has already been resolved for the category axis charts above.
  // Start from a fresh base to keep the category tick formatter off the time axis.
  const base = chartBase(store.locale());
  const palette = store.palette;
  const balance = store.baseTemp();
  const reference = store.refTemp();
  const locale = store.locale();
  const datasets = seasons
    .map((season, index) => ({
      label: season.name,
      data: season.records.flatMap((record) => {
        const normalized = store.normalise(record, balance, reference);
        if (!normalized) return [];
        // Seasons live in different years; project every row onto the same
        // August–July axis so the lines overlap instead of advancing by year.
        const x = alignedTimestamp(record);
        return [
          {
            x,
            y: normalized.normalized,
            date: record.dateLabel,
            xLabel: new Date(x).toLocaleDateString(locale, {
              day: 'numeric',
              month: 'short',
            }),
          },
        ];
      }),
      borderColor: palette[index % palette.length],
      backgroundColor: `${palette[index % palette.length]}20`,
      borderWidth: 1.6,
      pointRadius: 0,
      tension: 0.25,
      spanGaps: true,
      fill: false,
    }))
    // Seasons without usable temperature data would only add empty legend rows.
    .filter((dataset) => dataset.data.length > 0);

  if (!datasets.length) {
    destroyChart(charts, 'normalizedCompare');
    return;
  }

  upsertChart(charts, 'normalizedCompare', ref.nativeElement, {
    type: 'line',
    data: { datasets },
    options: {
      ...base,
      interaction: { mode: 'nearest', intersect: false, axis: 'x' },
      scales: {
        ...base.scales,
        x: {
          ...base.scales.x,
          type: 'time',
          offset: false,
          // The shared axis spans one Aug–Jul season: label it by month only.
          time: {
            unit: 'month',
            displayFormats: { month: 'MMM' },
          },
        },
        y: {
          ...base.scales.y,
          min: 0,
          title: {
            display: true,
            text: `kg/${store.t('perDay')}`,
            color: cssVar('--muted'),
            font: { size: 9 },
          },
        },
      },
      plugins: {
        ...base.plugins,
        tooltip: {
          ...base.plugins.tooltip,
          callbacks: {
            // The x values are projected dates, so show the row's real date.
            title: (items: any[]) => items[0]?.raw?.date ?? '',
            label: (context: any) =>
              context.parsed.y == null
                ? ''
                : `${context.dataset.label}: ${store.fmt(context.parsed.y, 1)} kg/${store.t('perDay')}`,
          },
        },
      },
    },
  });
}

/**
 * Outdoor temperature per season on the same August–July axis as the
 * normalized comparison, so the weather behind each season can be compared.
 * Season tabs only have refill dates, so this uses every daily row from the
 * shared `avg` tab.
 */
function renderOutdoorComparison(
  store: DashboardStore,
  charts: ChartStore,
  ref: ElementRef<HTMLCanvasElement> | undefined,
  view: OutdoorView,
): void {
  const daily = store.dailyTemperatures();
  const seasonNames = store.seasons().length
    ? store.seasons().map((season) => season.name)
    : store.normalizedSeasons().map((season) => season.name);
  if (!daily.length || !seasonNames.length || !ref) {
    destroyChart(charts, 'outdoorCompare');
    return;
  }

  const allowed = new Set(seasonNames);
  const locale = store.locale();
  const measure = view.measure;
  const pointsBySeason = new Map<string, any[]>();
  daily.forEach((row) => {
    // The selected reading (avg / min / max) is what gets plotted.
    const value = row[measure];
    if (value == null || !Number.isFinite(value)) return;
    const season = seasonOfDate(row.date);
    if (!season || !allowed.has(season)) return;
    // The heating season view drops the warm months so the winter curve can
    // use the full height of the chart.
    if (view.range === 'season') {
      const month = monthOfDate(row.date);
      if (month == null || (month > 4 && month < 10)) return;
    }
    // Seasons live in different years; project every row onto the same
    // August–July axis so the lines overlap instead of advancing by year.
    const x = alignedTimestamp(row);
    const points = pointsBySeason.get(season) ?? [];
    points.push({
      x,
      y: value,
      min: row.min,
      max: row.max,
      date: new Date(row.timestamp).toLocaleDateString(locale, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      }),
      xLabel: new Date(x).toLocaleDateString(locale, {
        day: 'numeric',
        month: 'short',
      }),
    });
    pointsBySeason.set(season, points);
  });

  // Keep the newest-first season order (and colours) of the other charts.
  const palette = store.palette;
  const datasets = seasonNames.flatMap((name, index) => {
    const data = pointsBySeason.get(name);
    if (!data?.length) return [];
    return [
      {
        label: name,
        data,
        borderColor: palette[index % palette.length],
        backgroundColor: `${palette[index % palette.length]}20`,
        borderWidth: 1.6,
        pointRadius: 0,
        tension: 0.25,
        spanGaps: true,
        fill: false,
      },
    ];
  });

  if (!datasets.length) {
    destroyChart(charts, 'outdoorCompare');
    return;
  }

  // Fresh base: the time axis must not inherit the category scale options
  // Chart.js resolved for the monthly charts above.
  const base = chartBase(locale);
  upsertChart(charts, 'outdoorCompare', ref.nativeElement, {
    type: 'line',
    data: { datasets },
    options: {
      ...base,
      interaction: { mode: 'nearest', intersect: false, axis: 'x' },
      scales: {
        ...base.scales,
        x: {
          ...base.scales.x,
          type: 'time',
          offset: false,
          // The heating season view clips the shared axis to October–April.
          ...(view.range === 'season'
            ? {
                min: new Date(SEASON_ALIGN_YEAR, 9, 1).getTime(),
                max: new Date(SEASON_ALIGN_YEAR + 1, 4, 1).getTime(),
              }
            : {}),
          // The shared axis spans one Aug–Jul season: label it by month only.
          time: {
            unit: 'month',
            displayFormats: { month: 'MMM' },
          },
        },
        y: {
          ...base.scales.y,
          // Outdoor readings go below zero, so a zero baseline would flatten
          // the winter curve.
          beginAtZero: false,
          title: {
            display: true,
            text: '°C',
            color: cssVar('--muted'),
            font: { size: 9 },
          },
        },
      },
      plugins: {
        ...base.plugins,
        tooltip: {
          ...base.plugins.tooltip,
          callbacks: {
            // The x values are projected dates, so show the row's real date.
            title: (items: any[]) => items[0]?.raw?.date ?? '',
            label: (context: any) => {
              if (context.parsed.y == null) return '';
              const min = context.raw?.min;
              const max = context.raw?.max;
              // The min–max range only adds information on the average line.
              const range =
                measure === 'avg' &&
                Number.isFinite(min) &&
                Number.isFinite(max)
                  ? ` (${store.fmt(min, 1)}–${store.fmt(max, 1)})`
                  : '';
              return `${context.dataset.label}: ${store.fmt(context.parsed.y, 1)} °C${range}`;
            },
          },
        },
      },
    },
  });
}

/**
 * Coldest and warmest daily reading per season for the selected range, with
 * the date each extreme occurred. Seasons without data are omitted.
 */
export function outdoorSeasonExtremes(
  daily: readonly DailyTemperature[],
  seasonNames: readonly string[],
  range: OutdoorRange,
  locale: string,
): OutdoorSeasonExtremes[] {
  const allowed = new Set(seasonNames);
  const bySeason = new Map<string, OutdoorSeasonExtremes>();
  const dateFormat: Intl.DateTimeFormatOptions = {
    day: 'numeric',
    month: 'short',
  };
  const formatDate = (timestamp: number) =>
    new Date(timestamp).toLocaleDateString(locale, dateFormat);

  daily.forEach((row) => {
    const season = seasonOfDate(row.date);
    if (!season || !allowed.has(season)) return;
    if (range === 'season') {
      const month = monthOfDate(row.date);
      if (month == null || (month > 4 && month < 10)) return;
    }
    const min = row.min;
    const max = row.max;
    const hasMin = min != null && Number.isFinite(min);
    const hasMax = max != null && Number.isFinite(max);
    if (!hasMin && !hasMax) return;

    let entry = bySeason.get(season);
    if (!entry) {
      entry = { season, min: null, max: null };
      bySeason.set(season, entry);
    }
    const date = formatDate(row.timestamp);
    if (hasMin && (entry.min == null || min < entry.min.value)) {
      entry.min = { value: min, date };
    }
    if (hasMax && (entry.max == null || max > entry.max.value)) {
      entry.max = { value: max, date };
    }
  });

  return seasonNames.flatMap((name) => {
    const entry = bySeason.get(name);
    return entry ? [entry] : [];
  });
}

/** `2024-05-26` → `5`; `null` when the date is malformed. */
function monthOfDate(date: string): number | null {
  const match = /^\d{4}-(\d{2})-\d{2}$/.exec(date);
  if (!match) return null;
  const month = Number(match[1]);
  return month >= 1 && month <= 12 ? month : null;
}

/** `2024-05-26` → `23-24`; the season starts in August. */
function seasonOfDate(date: string): string | null {
  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(date);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  const startYear = month >= 8 ? year : year - 1;
  return `${String(startYear % 100).padStart(2, '0')}-${String(
    (startYear + 1) % 100,
  ).padStart(2, '0')}`;
}
