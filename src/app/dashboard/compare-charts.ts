import type { ElementRef } from '@angular/core';
import type { ChartStore } from '../shared/chart.utils';
import { destroyChart, upsertChart } from '../shared/chart.utils';
import { chartBase, cssVar, lineDataset } from '../shared/chart-theme';
import { alignedTimestamp, toEur } from './analytics';
import type { DashboardStore } from './dashboard.store';

const MONTHS_BG = ['Окт', 'Ное', 'Дек', 'Яну', 'Фев', 'Мар', 'Апр'];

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
  renderOutdoorComparison(store, charts, refs.outdoorCompare);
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
 */
function renderOutdoorComparison(
  store: DashboardStore,
  charts: ChartStore,
  ref: ElementRef<HTMLCanvasElement> | undefined,
): void {
  const seasons = store.normalizedSeasons();
  if (!seasons.length || !ref) {
    destroyChart(charts, 'outdoorCompare');
    return;
  }

  // Fresh base: the time axis must not inherit the category scale options
  // Chart.js resolved for the monthly charts above.
  const base = chartBase(store.locale());
  const palette = store.palette;
  const locale = store.locale();
  const datasets = seasons
    .map((season, index) => ({
      label: season.name,
      data: season.records.flatMap((record) => {
        const temperature = store.outdoorOf(record);
        if (temperature == null) return [];
        // Seasons live in different years; project every row onto the same
        // August–July axis so the lines overlap instead of advancing by year.
        const x = alignedTimestamp(record);
        return [
          {
            x,
            y: temperature,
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
    // Seasons with no outdoor readings would only add empty legend rows.
    .filter((dataset) => dataset.data.length > 0);

  if (!datasets.length) {
    destroyChart(charts, 'outdoorCompare');
    return;
  }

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
            label: (context: any) =>
              context.parsed.y == null
                ? ''
                : `${context.dataset.label}: ${store.fmt(context.parsed.y, 1)} °C`,
          },
        },
      },
    },
  });
}
