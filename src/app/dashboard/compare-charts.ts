import type { ElementRef } from '@angular/core';
import type { ChartStore } from '../shared/chart.utils';
import { destroyChart, upsertChart } from '../shared/chart.utils';
import { chartBase, cssVar, lineDataset } from '../shared/chart-theme';
import { toEur } from './analytics';
import type { DashboardStore } from './dashboard.store';

const MONTHS_BG = ['Окт', 'Ное', 'Дек', 'Яну', 'Фев', 'Мар', 'Апр'];

export interface CompareChartRefs {
  monthlyAverage?: ElementRef<HTMLCanvasElement>;
  monthlyTotal?: ElementRef<HTMLCanvasElement>;
  monthlyCost?: ElementRef<HTMLCanvasElement>;
  normalizedCompare?: ElementRef<HTMLCanvasElement>;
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

  renderNormalizedComparison(store, charts, refs.normalizedCompare, base);
}

function renderNormalizedComparison(
  store: DashboardStore,
  charts: ChartStore,
  ref: ElementRef<HTMLCanvasElement> | undefined,
  base: any,
): void {
  const seasons = store.normalizedSeasons();
  if (!seasons.length || !ref) {
    destroyChart(charts, 'normalizedCompare');
    return;
  }

  const palette = store.palette;
  const balance = store.baseTemp();
  const reference = store.refTemp();
  const datasets = seasons
    .map((season, index) => ({
      label: season.name,
      data: season.records
        .map((record) => {
          const normalized = store.normalise(record, balance, reference);
          return normalized
            ? { x: record.timestamp, y: normalized.normalized }
            : null;
        })
        .filter((point): point is { x: number; y: number } => point !== null),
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
      scales: {
        ...base.scales,
        x: {
          ...base.scales.x,
          type: 'time',
          offset: false,
          time: { tooltipFormat: 'dd.MM.yyyy' },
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
