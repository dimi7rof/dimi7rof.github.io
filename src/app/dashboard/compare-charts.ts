import type { ElementRef } from '@angular/core';
import type { ChartStore } from '../shared/chart.utils';
import { destroyChart, upsertChart } from '../shared/chart.utils';
import {
  axisTitle,
  chartBase,
  cssVar,
  lineDataset,
} from '../shared/chart-theme';
import type { DailyTemperature, OverviewSeason, SeasonRecord } from '../models';
import {
  COMFORT_MAX,
  COMFORT_MIN,
  SEASON_ALIGN_YEAR,
  alignedTimestamp,
  indoorOf,
  intervalDays,
  linearFit,
  outdoorOf,
  toEur,
  type LinearFit,
} from './analytics';
import type { DashboardStore } from './dashboard.store';

const MONTHS_BG = ['Окт', 'Ное', 'Дек', 'Яну', 'Фев', 'Мар', 'Апр'];
const DEFAULT_MONTH_NAMES = ['Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar', 'Apr'];
/** Calendar months covered by the monthly comparison charts (Oct–Apr). */
const MONTH_SLOTS = [10, 11, 12, 1, 2, 3, 4];

/** Which value the monthly efficiency chart plots. */
export type EfficiencyMeasure = 'kg' | 'cost';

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

export interface CumulativeSeasonSeries {
  name: string;
  totalKg: number;
  points: {
    x: number;
    y: number;
    date: string;
    xLabel: string;
  }[];
}

export interface SeasonDegreeDays {
  season: string;
  /** Oct–Apr monthly totals; null when a month has no readings. */
  months: (number | null)[];
  /** Total degree-days across every day of the season with a reading. */
  total: number | null;
}

export interface MonthlyEfficiencySeason {
  season: string;
  values: (number | null)[];
}

export interface SeasonTemperatureScatter {
  name: string;
  points: { x: number; y: number; dateLabel: string }[];
  fit: LinearFit | null;
}

export interface MonthlyIndoorSeason {
  name: string;
  values: (number | null)[];
}

export interface WeatherEfficiencyRow {
  season: string;
  weatherKg: number;
  efficiencyKg: number;
  changeKg: number;
  currentHdd: number;
  previousHdd: number;
}

export interface CompareChartRefs {
  monthlyAverage?: ElementRef<HTMLCanvasElement>;
  monthlyTotal?: ElementRef<HTMLCanvasElement>;
  monthlyCost?: ElementRef<HTMLCanvasElement>;
  normalizedCompare?: ElementRef<HTMLCanvasElement>;
  outdoorCompare?: ElementRef<HTMLCanvasElement>;
  cumulativeCompare?: ElementRef<HTMLCanvasElement>;
  degreeDaysCompare?: ElementRef<HTMLCanvasElement>;
  monthlyEfficiency?: ElementRef<HTMLCanvasElement>;
  temperatureCompare?: ElementRef<HTMLCanvasElement>;
  indoorCompare?: ElementRef<HTMLCanvasElement>;
  weatherAttribution?: ElementRef<HTMLCanvasElement>;
}

export function renderCompareCharts(
  store: DashboardStore,
  charts: ChartStore,
  refs: CompareChartRefs,
  outdoorView: OutdoorView,
  efficiencyMeasure: EfficiencyMeasure = 'kg',
): void {
  const data = store.overviewData();
  if (!data) {
    destroyChart(charts, 'monthlyAverage');
    destroyChart(charts, 'monthlyTotal');
    destroyChart(charts, 'monthlyCost');
  } else {
    const base = chartBase(store.locale());
    const palette = store.palette;
    const labels = monthLabels(store);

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
                    : `${context.dataset.label}: ${store.fmt(context.parsed.y, 1)} kg/${store.t('perDay')}`,
              },
            },
          },
          scales: {
            ...base.scales,
            y: {
              ...base.scales.y,
              min: 0,
            },
          },
        },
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
                    : `${context.dataset.label}: ${store.fmt(context.parsed.y, 0)} kg`,
              },
            },
          },
          scales: {
            ...base.scales,
            y: {
              ...base.scales.y,
              min: 0,
            },
          },
        },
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
            },
          },
        },
      });
    } else {
      destroyChart(charts, 'monthlyCost');
    }
  }

  renderNormalizedComparison(store, charts, refs.normalizedCompare);
  renderOutdoorComparison(store, charts, refs.outdoorCompare, outdoorView);
  renderCumulativeComparison(store, charts, refs.cumulativeCompare);
  renderDegreeDaysComparison(store, charts, refs.degreeDaysCompare);
  renderMonthlyEfficiency(
    store,
    charts,
    refs.monthlyEfficiency,
    efficiencyMeasure,
  );
  renderTemperatureComparison(store, charts, refs.temperatureCompare);
  renderIndoorComparison(store, charts, refs.indoorCompare);
  renderWeatherAttribution(store, charts, refs.weatherAttribution);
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

function renderCumulativeComparison(
  store: DashboardStore,
  charts: ChartStore,
  ref: ElementRef<HTMLCanvasElement> | undefined,
): void {
  const series = cumulativeBySeason(store.normalizedSeasons(), store.locale());
  if (!series.length || !ref) {
    destroyChart(charts, 'cumulativeCompare');
    return;
  }

  const base = chartBase(store.locale());
  const palette = store.palette;
  const datasets = series.map((entry, index) => {
    const color = palette[index % palette.length];
    return {
      label: entry.name,
      data: entry.points,
      borderColor: color,
      backgroundColor: `${color}20`,
      borderWidth: 1.8,
      pointRadius: 0,
      pointHoverRadius: 4.5,
      tension: 0.2,
      spanGaps: true,
      fill: false,
    };
  });

  upsertChart(charts, 'cumulativeCompare', ref.nativeElement, {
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
          // Seasons live in different years; all lines share one Aug–Jul axis.
          time: { unit: 'month', displayFormats: { month: 'MMM' } },
        },
        y: {
          ...base.scales.y,
          min: 0,
        },
      },
      plugins: {
        ...base.plugins,
        tooltip: {
          ...base.plugins.tooltip,
          callbacks: {
            title: (items: any[]) => items[0]?.raw?.date ?? '',
            label: (context: any) =>
              context.parsed.y == null
                ? ''
                : `${context.dataset.label}: ${store.fmt(context.parsed.y, 0)} kg`,
          },
        },
      },
    },
  });
}

function renderDegreeDaysComparison(
  store: DashboardStore,
  charts: ChartStore,
  ref: ElementRef<HTMLCanvasElement> | undefined,
): void {
  const rows = seasonalDegreeDays(
    store.dailyTemperatures(),
    compareSeasonNames(store),
    store.baseTemp(),
  );
  const palette = store.palette;
  const datasets = rows.flatMap((row, index) => {
    if (!row.months.some((value) => value != null)) return [];
    return [
      {
        label: row.season,
        data: row.months,
        backgroundColor: `${palette[index % palette.length]}bb`,
        borderRadius: 4,
        maxBarThickness: 22,
      },
    ];
  });
  if (!datasets.length || !ref) {
    destroyChart(charts, 'degreeDaysCompare');
    return;
  }

  const base = chartBase(store.locale());
  const unit = store.t('degreeDayUnit');
  upsertChart(charts, 'degreeDaysCompare', ref.nativeElement, {
    type: 'bar',
    data: { labels: monthLabels(store), datasets },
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
                : `${context.dataset.label}: ${store.fmt(context.parsed.y, 0)} ${unit}`,
          },
        },
      },
      scales: {
        ...base.scales,
        y: {
          ...base.scales.y,
        },
      },
    },
  });
}

function renderMonthlyEfficiency(
  store: DashboardStore,
  charts: ChartStore,
  ref: ElementRef<HTMLCanvasElement> | undefined,
  measure: EfficiencyMeasure,
): void {
  const overview = store.overviewData();
  const daily = store.dailyTemperatures();
  if (!overview?.seasons.length || !daily.length || !ref) {
    destroyChart(charts, 'monthlyEfficiency');
    return;
  }

  const degreeDays = seasonalDegreeDays(
    daily,
    overview.seasons.map((season) => season.name),
    store.baseTemp(),
  );
  const series = monthlyEfficiency(overview.seasons, degreeDays, measure);
  const palette = store.palette;
  const datasets = series.flatMap((entry, index) => {
    if (!entry.values.some((value) => value != null)) return [];
    return [
      {
        ...lineDataset(
          entry.season,
          entry.values,
          palette[index % palette.length],
        ),
        spanGaps: false,
      },
    ];
  });
  if (!datasets.length) {
    destroyChart(charts, 'monthlyEfficiency');
    return;
  }

  const base = chartBase(store.locale());
  const unit =
    measure === 'kg'
      ? store.t('thKgPerDegreeDay')
      : store.t('efficiencyCostUnit');
  upsertChart(charts, 'monthlyEfficiency', ref.nativeElement, {
    type: 'line',
    data: { labels: monthLabels(store), datasets },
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
                : `${context.dataset.label}: ${store.fmt(context.parsed.y, 2)} ${unit}`,
          },
        },
      },
      scales: {
        ...base.scales,
        y: {
          ...base.scales.y,
          min: 0,
        },
      },
    },
  });
}

function renderTemperatureComparison(
  store: DashboardStore,
  charts: ChartStore,
  ref: ElementRef<HTMLCanvasElement> | undefined,
): void {
  const series = consumptionByTemperature(store.normalizedSeasons());
  if (!series.length || !ref) {
    destroyChart(charts, 'temperatureCompare');
    return;
  }

  const base = chartBase(store.locale());
  const palette = store.palette;
  const datasets: any[] = [];
  series.forEach((entry, index) => {
    const color = palette[index % palette.length];
    datasets.push({
      type: 'scatter',
      label: entry.name,
      seasonKey: entry.name,
      data: entry.points,
      backgroundColor: `${color}99`,
      borderColor: color,
      pointRadius: 2.5,
      pointHoverRadius: 5,
      order: 2,
    });
    if (!entry.fit) return;
    const xs = entry.points.map((point) => point.x);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    datasets.push({
      type: 'line',
      label: entry.name,
      seasonKey: entry.name,
      isFit: true,
      fit: entry.fit,
      data: [
        { x: minX, y: entry.fit.slope * minX + entry.fit.intercept },
        { x: maxX, y: entry.fit.slope * maxX + entry.fit.intercept },
      ],
      borderColor: color,
      backgroundColor: color,
      borderWidth: 2,
      borderDash: [6, 4],
      pointRadius: 0,
      pointHoverRadius: 0,
      fill: false,
      order: 1,
    });
  });
  if (!datasets.length) {
    destroyChart(charts, 'temperatureCompare');
    return;
  }

  upsertChart(charts, 'temperatureCompare', ref.nativeElement, {
    type: 'scatter',
    data: { datasets },
    options: {
      ...base,
      interaction: { mode: 'nearest', intersect: true },
      plugins: {
        ...base.plugins,
        legend: {
          ...base.plugins.legend,
          labels: {
            ...base.plugins.legend.labels,
            // Each season has a point cloud and a companion fit line; only
            // show the point-cloud entry and toggle both together on click.
            filter: (item: any, chartData: any) =>
              !(chartData.datasets[item.datasetIndex] as any)?.isFit,
          },
          onClick: (_event: any, item: any, legend: any) => {
            const chart = legend.chart;
            const dataset = chart.data.datasets[item.datasetIndex];
            if (!dataset) return;
            const visible = chart.isDatasetVisible(item.datasetIndex);
            chart.data.datasets.forEach((entry: any, index: number) => {
              if (entry.seasonKey === dataset.seasonKey) {
                chart.setDatasetVisibility(index, !visible);
              }
            });
            chart.update();
          },
        },
        tooltip: {
          ...base.plugins.tooltip,
          callbacks: {
            title: (items: any[]) => {
              const first = items[0];
              if (!first) return '';
              const dataset = first.dataset as any;
              if (dataset?.isFit) {
                return `${dataset.label} · ${store.t('trendLine')}`;
              }
              return first.raw?.dateLabel ?? dataset?.label ?? '';
            },
            label: (context: any) => {
              if (context.parsed.y == null || context.parsed.x == null)
                return '';
              const dataset = context.dataset as any;
              const value = `${dataset.label}: ${store.fmt(context.parsed.y, 2)} ${store.t('kgPerDay')} @ ${store.fmt(context.parsed.x, 1)} °C`;
              if (!dataset.isFit) return value;
              const r2 =
                dataset.fit?.r2 != null
                  ? ` · R² ${store.fmt(dataset.fit.r2, 2)}`
                  : '';
              return `${value}${r2}`;
            },
          },
        },
      },
      scales: {
        x: {
          type: 'linear',
          title: axisTitle(store.t('outsideTemperature')),
          grid: { display: false },
          ticks: {
            color: cssVar('--muted'),
            font: { size: 9 },
            callback: (value: any) => `${value}°C`,
          },
          border: { color: cssVar('--border') },
        },
        y: {
          ...base.scales.y,
          min: 0,
          ticks: { ...base.scales.y.ticks },
        },
      },
    },
  });
}

function renderIndoorComparison(
  store: DashboardStore,
  charts: ChartStore,
  ref: ElementRef<HTMLCanvasElement> | undefined,
): void {
  const series = monthlyIndoorBySeason(store.normalizedSeasons());
  const palette = store.palette;
  const datasets = series.flatMap((entry, index) => {
    if (!entry.values.some((value) => value != null)) return [];
    return [
      {
        ...lineDataset(
          entry.name,
          entry.values,
          palette[index % palette.length],
        ),
        spanGaps: false,
      },
    ];
  });
  if (!datasets.length || !ref) {
    destroyChart(charts, 'indoorCompare');
    return;
  }

  const base = chartBase(store.locale());
  const labels = monthLabels(store);
  const comfortMin = {
    ...lineDataset(
      store.t('comfortMin'),
      labels.map(() => COMFORT_MIN),
      cssVar('--green'),
    ),
    borderDash: [4, 4],
    borderWidth: 1,
    pointRadius: 0,
    fill: false,
  };
  const comfortMax = {
    ...lineDataset(
      store.t('comfortMax'),
      labels.map(() => COMFORT_MAX),
      cssVar('--green'),
    ),
    borderDash: [4, 4],
    borderWidth: 1,
    pointRadius: 0,
    fill: '-1',
    backgroundColor: `${cssVar('--green')}12`,
  };

  upsertChart(charts, 'indoorCompare', ref.nativeElement, {
    type: 'line',
    data: { labels, datasets: [comfortMin, comfortMax, ...datasets] },
    options: {
      ...base,
      plugins: {
        ...base.plugins,
        legend: {
          ...base.plugins.legend,
          labels: {
            ...base.plugins.legend.labels,
            // The comfort edges are explained by the card subtitle.
            filter: (item: any) => (item.datasetIndex ?? 0) >= 2,
          },
        },
        tooltip: {
          ...base.plugins.tooltip,
          filter: (item: any) => (item.datasetIndex ?? 0) >= 2,
          callbacks: {
            label: (context: any) =>
              context.parsed.y == null
                ? ''
                : `${context.dataset.label}: ${store.fmt(context.parsed.y, 1)} °C`,
          },
        },
      },
      scales: {
        ...base.scales,
        y: {
          ...base.scales.y,
          beginAtZero: false,
        },
      },
    },
  });
}

function renderWeatherAttribution(
  store: DashboardStore,
  charts: ChartStore,
  ref: ElementRef<HTMLCanvasElement> | undefined,
): void {
  const overview = store.overviewData();
  const daily = store.dailyTemperatures();
  if (!overview?.seasons.length || !daily.length || !ref) {
    destroyChart(charts, 'weatherAttribution');
    return;
  }

  const degreeDays = seasonalDegreeDays(
    daily,
    overview.seasons.map((season) => season.name),
    store.baseTemp(),
  );
  const rows = weatherEfficiencyAttribution(overview.seasons, degreeDays);
  if (!rows.length) {
    destroyChart(charts, 'weatherAttribution');
    return;
  }

  const base = chartBase(store.locale());
  const efficiencyColors = rows.map((row) =>
    row.efficiencyKg > 0
      ? `${cssVar('--red')}cc`
      : row.efficiencyKg < 0
        ? `${cssVar('--green')}cc`
        : `${cssVar('--muted')}cc`,
  );
  upsertChart(charts, 'weatherAttribution', ref.nativeElement, {
    type: 'bar',
    data: {
      labels: rows.map((row) => row.season),
      datasets: [
        {
          label: store.t('weatherEffect'),
          data: rows.map((row) => row.weatherKg),
          backgroundColor: `${cssVar('--cyan')}bb`,
          borderRadius: 4,
          maxBarThickness: 28,
        },
        {
          label: store.t('efficiencyEffect'),
          data: rows.map((row) => row.efficiencyKg),
          backgroundColor: efficiencyColors,
          borderRadius: 4,
          maxBarThickness: 28,
        },
      ],
    },
    options: {
      ...base,
      plugins: {
        ...base.plugins,
        legend: {
          ...base.plugins.legend,
          labels: {
            ...base.plugins.legend.labels,
            generateLabels: () => {
              const fontColor = cssVar('--muted');
              return [
                {
                  text: store.t('weatherEffect'),
                  fillStyle: `${cssVar('--cyan')}bb`,
                  strokeStyle: `${cssVar('--cyan')}bb`,
                  pointStyle: 'circle',
                  fontColor,
                  hidden: false,
                  datasetIndex: 0,
                },
                {
                  text: store.t('efficiencyWorse'),
                  fillStyle: `${cssVar('--red')}cc`,
                  strokeStyle: `${cssVar('--red')}cc`,
                  pointStyle: 'circle',
                  fontColor,
                  hidden: false,
                  datasetIndex: 1,
                },
                {
                  text: store.t('efficiencyBetter'),
                  fillStyle: `${cssVar('--green')}cc`,
                  strokeStyle: `${cssVar('--green')}cc`,
                  pointStyle: 'circle',
                  fontColor,
                  hidden: false,
                  datasetIndex: 1,
                },
              ];
            },
          },
        },
        tooltip: {
          ...base.plugins.tooltip,
          callbacks: {
            title: (items: any[]) => {
              const index = items[0]?.dataIndex;
              return index == null ? '' : (rows[index]?.season ?? '');
            },
            label: (context: any) =>
              context.parsed.y == null
                ? ''
                : `${context.dataset.label}: ${store.signed(context.parsed.y, 0, ' kg')}`,
            afterLabel: (context: any) => {
              const row = rows[context.dataIndex];
              if (!row) return '';
              return [
                `${store.t('netChange')}: ${store.signed(row.changeKg, 0, ' kg')}`,
                `${store.t('degreeDays')}: ${store.fmt(row.previousHdd, 0)} → ${store.fmt(row.currentHdd, 0)} ${store.t('degreeDayUnit')}`,
              ].join(' · ');
            },
          },
        },
      },
      scales: {
        ...base.scales,
        x: {
          ...base.scales.x,
          stacked: true,
        },
        y: {
          ...base.scales.y,
          beginAtZero: true,
          stacked: true,
        },
      },
    },
  });
}

/** Oct–Apr labels, localized for the Bulgarian UI. */
function monthLabels(store: DashboardStore): string[] {
  if (store.i18n.lang() === 'bg') return MONTHS_BG;
  return store.overviewData()?.monthNames ?? DEFAULT_MONTH_NAMES;
}

/** Newest-first season names shared by the comparison charts. */
function compareSeasonNames(store: DashboardStore): string[] {
  return store.seasons().length
    ? store.seasons().map((season) => season.name)
    : store.normalizedSeasons().map((season) => season.name);
}

/**
 * Running kg total per season, projected onto the shared August–July axis so
 * seasons can be compared at the same point in the year.
 */
export function cumulativeBySeason(
  seasons: readonly { name: string; records: SeasonRecord[] }[],
  locale: string,
): CumulativeSeasonSeries[] {
  const dateFormat: Intl.DateTimeFormatOptions = {
    day: 'numeric',
    month: 'short',
  };
  return seasons.flatMap((season) => {
    const ordered = [...season.records].sort(
      (a, b) => alignedTimestamp(a) - alignedTimestamp(b),
    );
    let totalKg = 0;
    const points: CumulativeSeasonSeries['points'] = [];
    ordered.forEach((record) => {
      const kg = finite(record.kg)
        ? record.kg
        : finite(record.kgPerDay)
          ? record.kgPerDay * intervalDays(record)
          : null;
      if (kg == null) return;
      totalKg += kg;
      const x = alignedTimestamp(record);
      points.push({
        x,
        y: totalKg,
        date: record.dateLabel,
        xLabel: new Date(x).toLocaleDateString(locale, dateFormat),
      });
    });
    return points.length ? [{ name: season.name, totalKg, points }] : [];
  });
}

/** Heating degree-days per season, monthly for Oct–Apr plus the full total. */
export function seasonalDegreeDays(
  daily: readonly DailyTemperature[],
  seasonNames: readonly string[],
  base: number,
): SeasonDegreeDays[] {
  const acc = new Map<
    string,
    { sums: number[]; counts: number[]; total: number; days: number }
  >();
  seasonNames.forEach((name) => {
    acc.set(name, {
      sums: MONTH_SLOTS.map(() => 0),
      counts: MONTH_SLOTS.map(() => 0),
      total: 0,
      days: 0,
    });
  });

  daily.forEach((row) => {
    const season = seasonOfDate(row.date);
    if (!season) return;
    const entry = acc.get(season);
    if (!entry) return;
    const avg = dailyAverage(row);
    if (avg == null) return;
    const hdd = Math.max(0, base - avg);
    entry.total += hdd;
    entry.days += 1;
    const month = monthOfDate(row.date);
    const slot = month == null ? -1 : MONTH_SLOTS.indexOf(month);
    if (slot >= 0) {
      entry.sums[slot] += hdd;
      entry.counts[slot] += 1;
    }
  });

  return seasonNames.map((name) => {
    const entry = acc.get(name);
    if (!entry) {
      return {
        season: name,
        months: MONTH_SLOTS.map(() => null),
        total: null,
      };
    }
    return {
      season: name,
      months: entry.sums.map((sum, index) =>
        entry.counts[index] ? sum : null,
      ),
      total: entry.days ? entry.total : null,
    };
  });
}

/** Recorded kg or EUR cost per heating degree-day for each month. */
export function monthlyEfficiency(
  overviewSeasons: readonly OverviewSeason[],
  degreeDays: readonly SeasonDegreeDays[],
  measure: EfficiencyMeasure,
): MonthlyEfficiencySeason[] {
  const hddBySeason = new Map(
    degreeDays.map((row) => [row.season, row.months]),
  );
  return overviewSeasons.map((season) => {
    const months = hddBySeason.get(season.name) ?? [];
    return {
      season: season.name,
      values: MONTH_SLOTS.map((_, index) => {
        const hdd = months[index];
        if (hdd == null || hdd <= 0) return null;
        const month = season.months[index];
        if (!month) return null;
        if (measure === 'kg') {
          return finite(month.recordedKg) && month.recordedKg > 0
            ? month.recordedKg / hdd
            : null;
        }
        const cost = toEur(month.recordedCost ?? null, season.currency);
        return finite(cost) ? cost / hdd : null;
      }),
    };
  });
}

/** Daily kg/day against outdoor temperature with a least-squares fit. */
export function consumptionByTemperature(
  seasons: readonly { name: string; records: SeasonRecord[] }[],
): SeasonTemperatureScatter[] {
  return seasons.flatMap((season) => {
    const points: SeasonTemperatureScatter['points'] = [];
    season.records.forEach((record) => {
      const temperature = outdoorOf(record);
      const rate = record.kgPerDay;
      if (!finite(temperature) || !finite(rate)) return;
      points.push({
        x: temperature,
        y: rate,
        dateLabel: record.dateLabel,
      });
    });
    return points.length
      ? [{ name: season.name, points, fit: linearFit(points) }]
      : [];
  });
}

/** Monthly average indoor temperature (floor-sensor proxy) per season. */
export function monthlyIndoorBySeason(
  seasons: readonly { name: string; records: SeasonRecord[] }[],
): MonthlyIndoorSeason[] {
  return seasons.map((season) => {
    const sums = MONTH_SLOTS.map(() => 0);
    const counts = MONTH_SLOTS.map(() => 0);
    season.records.forEach((record) => {
      const indoor = indoorOf(record);
      if (!finite(indoor)) return;
      const month = monthOfRecord(record);
      if (month == null) return;
      const slot = MONTH_SLOTS.indexOf(month);
      if (slot < 0) return;
      sums[slot] += indoor;
      counts[slot] += 1;
    });
    return {
      name: season.name,
      values: sums.map((sum, index) =>
        counts[index] ? sum / counts[index] : null,
      ),
    };
  });
}

/**
 * Split the consumption change vs the previous season into an efficiency
 * effect (efficiency change over the smaller season's degree-days) and a
 * weather effect (the remainder, so the two sum to the actual change).
 * Weighting by min degree-days avoids extrapolating a short season's rate
 * across a full one. Overview seasons are expected newest-first.
 */
export function weatherEfficiencyAttribution(
  overviewSeasons: readonly OverviewSeason[],
  degreeDays: readonly SeasonDegreeDays[],
): WeatherEfficiencyRow[] {
  const hddBySeason = new Map(degreeDays.map((row) => [row.season, row.total]));
  const rows: WeatherEfficiencyRow[] = [];
  for (let index = 0; index < overviewSeasons.length - 1; index += 1) {
    const current = overviewSeasons[index];
    const previous = overviewSeasons[index + 1];
    const currentHdd = hddBySeason.get(current.name);
    const previousHdd = hddBySeason.get(previous.name);
    const currentKg = current.totalKg;
    const previousKg = previous.totalKg;
    if (
      !finite(currentHdd) ||
      !finite(previousHdd) ||
      !finite(currentKg) ||
      !finite(previousKg) ||
      currentHdd <= 0 ||
      previousHdd <= 0
    ) {
      continue;
    }
    const currentEfficiency = currentKg / currentHdd;
    const previousEfficiency = previousKg / previousHdd;
    const sharedHdd = Math.min(currentHdd, previousHdd);
    const changeKg = currentKg - previousKg;
    const efficiencyKg = (currentEfficiency - previousEfficiency) * sharedHdd;
    rows.push({
      season: current.name,
      weatherKg: changeKg - efficiencyKg,
      efficiencyKg,
      changeKg,
      currentHdd,
      previousHdd,
    });
  }
  return rows;
}

function dailyAverage(row: DailyTemperature): number | null {
  if (finite(row.avg)) return row.avg;
  if (finite(row.min) && finite(row.max)) return (row.min + row.max) / 2;
  return null;
}

function monthOfRecord(
  record: Pick<SeasonRecord, 'date' | 'timestamp'>,
): number | null {
  const parsed = monthOfDate(record.date);
  if (parsed != null) return parsed;
  const date = new Date(record.timestamp);
  if (Number.isNaN(date.getTime())) return null;
  return date.getMonth() + 1;
}

function finite(value: number | null | undefined): value is number {
  return value !== null && value !== undefined && Number.isFinite(value);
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
