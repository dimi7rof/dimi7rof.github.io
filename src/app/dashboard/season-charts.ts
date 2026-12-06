import type { ElementRef } from '@angular/core';
import type { ChartStore } from '../shared/chart.utils';
import {
  destroyAllCharts,
  destroyChart,
  movingAverage,
  upsertChart,
} from '../shared/chart.utils';
import {
  axisTitle,
  chartBase,
  cssVar,
  lineDataset,
} from '../shared/chart-theme';
import {
  BGN_PER_EUR,
  SHORT_INTERVAL_HOURS,
  kgPerDegree,
  seasonNormalizedAverage,
} from './analytics';
import type { SeasonRecord } from '../models';
import type { DashboardStore } from './dashboard.store';

export interface SeasonChartRefs {
  consumption?: ElementRef<HTMLCanvasElement>;
  tempVsConsumption?: ElementRef<HTMLCanvasElement>;
  workVsConsumption?: ElementRef<HTMLCanvasElement>;
  costPerDegree?: ElementRef<HTMLCanvasElement>;
  normalized?: ElementRef<HTMLCanvasElement>;
  tempScatter?: ElementRef<HTMLCanvasElement>;
  cumulative?: ElementRef<HTMLCanvasElement>;
  rolling?: ElementRef<HTMLCanvasElement>;
}

/** Draws every chart on the season tab. Called from an afterRenderEffect. */
export function renderSeasonCharts(
  store: DashboardStore,
  charts: ChartStore,
  refs: SeasonChartRefs,
): void {
  const records = store.records();
  if (!records.length) {
    destroyAllCharts(charts);
    return;
  }

  const t = store.t;
  const base = chartBase(store.locale());
  const currency = store.currency();
  const labels = records.map((record) => record.dateLabel);
  const isNum = (value: number | null | undefined): value is number =>
    value !== null && value !== undefined && Number.isFinite(value);

  const upsert = (
    key: string,
    ref: ElementRef<HTMLCanvasElement> | undefined,
    config: any,
  ) => {
    if (!ref) {
      destroyChart(charts, key);
      return;
    }
    upsertChart(charts, key, ref.nativeElement, config);
  };

  // consumption (bags/day on the left axis; cost/day is shown in the tooltip)
  const bags = records.map((record) => store.bagsOf(record));
  const maxBags = Math.max(0.5, ...bags.filter(isNum));
  const step = [0.5, 1, 2, 5, 10, 20].find((size) => maxBags / size <= 6) ?? 50;
  const axisMax = Math.ceil(maxBags / step) * step;
  const moving = movingAverage(bags, 7);

  upsert('consumption', refs.consumption, {
    type: 'line',
    data: {
      labels,
      datasets: [
        lineDataset(t('bagsPerDay'), bags, cssVar('--orange'), true),
        {
          ...lineDataset(t('movingAverage7'), moving, cssVar('--green')),
          borderDash: [6, 4],
          borderWidth: 2,
          pointRadius: 0,
        },
      ],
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
                : `${store.fmt(context.parsed.y, 2)} ${t('bagsPerDay')} · ${store.fmt(records[context.dataIndex].costPerDay, 2)} ${currency}/${t('perDay')}`,
          },
        },
      },
      scales: {
        ...base.scales,
        y: {
          ...base.scales.y,
          min: 0,
          max: axisMax,
          ticks: { ...base.scales.y.ticks, stepSize: step },
          title: axisTitle(t('bagsPerDay')),
        },
      },
    },
  });

  // Temperature and bags use separate, data-driven axes.
  const tempValues = records
    .flatMap((record) => [record.espMin, record.espMax])
    .filter(isNum);
  const tempMin = tempValues.length
    ? Math.floor(Math.min(...tempValues) - 2)
    : -10;
  const tempMax = tempValues.length
    ? Math.ceil(Math.max(...tempValues) + 2)
    : 30;
  const bagValues = records.map((record) => store.bagsOf(record)).filter(isNum);
  const bagMax = bagValues.length ? Math.max(...bagValues) : 4;

  upsert('tempVsConsumption', refs.tempVsConsumption, {
    type: 'line',
    data: {
      labels,
      datasets: [
        lineDataset(
          t('avgPeakTemp'),
          records.map((record) => record.espAvg ?? record.webAvg ?? null),
          cssVar('--purple'),
        ),
        lineDataset(
          t('bagsPerDay'),
          records.map((record) => store.bagsOf(record)),
          cssVar('--orange'),
          true,
          'y1',
        ),
      ],
    },
    options: {
      ...base,
      scales: {
        ...base.scales,
        y: {
          ...base.scales.y,
          min: tempMin,
          max: tempMax,
          title: axisTitle(t('temperature')),
        },
        y1: {
          ...base.scales.y,
          position: 'right',
          min: 0,
          suggestedMax: Math.max(1, Math.ceil(bagMax)),
          grid: { drawOnChartArea: false },
          title: axisTitle(t('bagsPerDay')),
        },
      },
    },
  });

  // consumption vs work: (avg floor-1 + floor-2) / 2 − outdoor web avg vs daily cost in EUR
  const work = records.map((record) => store.workOf(record));
  const eurCostPerDay = records.map((record) => {
    const cost = record.costPerDay;
    if (cost == null) return null;
    return currency === 'BGN' ? cost / BGN_PER_EUR : cost;
  });

  upsert('workVsConsumption', refs.workVsConsumption, {
    type: 'line',
    data: {
      labels,
      datasets: [
        lineDataset(t('work'), work, cssVar('--cyan')),
        lineDataset(
          `EUR/${t('perDay')}`,
          eurCostPerDay,
          cssVar('--orange'),
          true,
          'y1',
        ),
      ],
    },
    options: {
      ...base,
      scales: {
        ...base.scales,
        y: {
          ...base.scales.y,
          beginAtZero: false,
          title: axisTitle(t('work')),
        },
        y1: {
          ...base.scales.y,
          position: 'right',
          min: 0,
          grid: { drawOnChartArea: false },
          title: axisTitle(`EUR/${t('perDay')}`),
        },
      },
    },
  });

  // kg per degree of heating: daily consumption ÷ work (indoor − outdoor °C)
  const perDegree = records.map((record, index) =>
    kgPerDegree(record, work[index]),
  );

  upsert('costPerDegree', refs.costPerDegree, {
    type: 'line',
    data: {
      labels,
      datasets: [
        lineDataset(t('perDegree'), perDegree, cssVar('--green'), true),
      ],
    },
    options: {
      ...base,
      plugins: {
        ...base.plugins,
        legend: { display: false },
        tooltip: {
          ...base.plugins.tooltip,
          callbacks: {
            label: (context: any) =>
              context.parsed.y == null
                ? ''
                : `${store.fmt(context.parsed.y, 2)} ${t('perDegree')} · ${store.fmt(records[context.dataIndex].kgPerDay, 1)} kg ÷ ${store.fmt(work[context.dataIndex], 1)} °C`,
          },
        },
      },
      scales: {
        ...base.scales,
        y: {
          ...base.scales.y,
          min: 0,
          title: axisTitle(t('perDegree')),
        },
      },
    },
  });

  renderNormalizedChart(store, charts, refs.normalized, records, base);
  renderTempScatterChart(store, charts, refs.tempScatter, base);
  renderCumulativeChart(store, charts, refs.cumulative, base);
  renderRollingChart(store, charts, refs.rolling, base);
}

function renderNormalizedChart(
  store: DashboardStore,
  charts: ChartStore,
  ref: ElementRef<HTMLCanvasElement> | undefined,
  records: SeasonRecord[],
  base: any,
): void {
  if (!ref) {
    destroyChart(charts, 'normalized');
    return;
  }

  const t = store.t;
  const balance = store.baseTemp();
  const reference = store.refTemp();
  const labels = records.map((record) => record.dateLabel);
  const rows = records.map((record) =>
    store.normalise(record, balance, reference),
  );
  const normalized = rows.map((row) => row?.normalized ?? null);
  const raw = records.map((record) => record.kgPerDay);
  const seasonAvg = seasonNormalizedAverage(records, balance, reference);
  const short = records.map(
    (record) => (record.hours ?? 0) < SHORT_INTERVAL_HOURS,
  );

  const normalizedDataset = {
    ...lineDataset(
      `${t('normalized')} @ ${reference}°C`,
      normalized,
      cssVar('--cyan'),
      true,
    ),
    borderWidth: 2,
    pointRadius: 3,
    pointStyle: short.map((isShort) => (isShort ? 'rectRot' : 'circle')),
  };
  const rawDataset = {
    ...lineDataset(t('rawKgDay'), raw, cssVar('--orange')),
    borderDash: [5, 4],
    pointRadius: 0,
  };
  const avgDataset = {
    ...lineDataset(
      t('seasonAverage'),
      records.map(() => seasonAvg),
      cssVar('--green'),
    ),
    borderDash: [2, 4],
    pointRadius: 0,
  };
  const movingDataset = {
    ...lineDataset(
      t('movingAverage7'),
      movingAverage(normalized, 7),
      cssVar('--purple'),
    ),
    borderDash: [6, 4],
    pointRadius: 0,
    fill: false,
  };

  upsertChart(charts, 'normalized', ref.nativeElement, {
    type: 'line',
    data: {
      labels,
      datasets: [normalizedDataset, rawDataset, avgDataset, movingDataset],
    },
    options: {
      ...base,
      plugins: {
        ...base.plugins,
        tooltip: {
          ...base.plugins.tooltip,
          callbacks: {
            label: (context: any) => {
              if (context.parsed.y == null) return '';
              const row = rows[context.dataIndex];
              if (context.datasetIndex === 0 && row) {
                return `${context.dataset.label}: ${store.fmt(context.parsed.y, 1)} kg/${t('perDay')} · ${store.fmt(row.kgPerDegreeDay, 2)} kg/°C·${t('perDay')} · ${store.fmt(row.temp, 1)} °C`;
              }
              return `${context.dataset.label}: ${store.fmt(context.parsed.y, 1)} kg/${t('perDay')}`;
            },
            afterBody: (items: any[]) => {
              const record = records[items[0].dataIndex];
              const lines = [
                `${t('thBurner')}: ${store.burner(record)} · ${t('targetTemp')} ${record.targetTemp ?? '—'}°C · ${t('correction')} ${record.correction ?? '—'}`,
              ];
              if (short[items[0].dataIndex]) lines.push(t('shortInterval'));
              return lines;
            },
          },
        },
      },
      scales: {
        ...base.scales,
        y: {
          ...base.scales.y,
          min: 0,
          title: axisTitle(`kg/${t('perDay')}`),
        },
      },
    },
  });
}

function renderTempScatterChart(
  store: DashboardStore,
  charts: ChartStore,
  ref: ElementRef<HTMLCanvasElement> | undefined,
  base: any,
): void {
  const points = store.tempPoints();
  if (!points.length || !ref) {
    destroyChart(charts, 'tempScatter');
    return;
  }

  const t = store.t;
  const fit = store.tempFit();
  const datasets: any[] = [
    {
      label: t('bagsPerDay'),
      data: points.map((point) => ({ x: point.x, y: point.y })),
      backgroundColor: `${cssVar('--orange')}cc`,
      borderColor: cssVar('--orange'),
      pointRadius: 4,
      pointHoverRadius: 6,
    },
  ];

  if (fit) {
    const xs = points.map((point) => point.x);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    datasets.push({
      type: 'line',
      label: t('trendLine'),
      data: [
        { x: minX, y: fit.slope * minX + fit.intercept },
        { x: maxX, y: fit.slope * maxX + fit.intercept },
      ],
      borderColor: cssVar('--cyan'),
      backgroundColor: cssVar('--cyan'),
      borderWidth: 2,
      borderDash: [6, 4],
      pointRadius: 0,
      pointHoverRadius: 0,
      fill: false,
    });
  }

  upsertChart(charts, 'tempScatter', ref.nativeElement, {
    type: 'scatter',
    data: { datasets },
    options: {
      ...base,
      interaction: { mode: 'nearest', intersect: true },
      plugins: {
        ...base.plugins,
        tooltip: {
          ...base.plugins.tooltip,
          callbacks: {
            title: (items: any[]) => {
              const item = items[0];
              if (!item) return '';
              if (item.datasetIndex !== 0) return t('trendLine');
              return points[item.dataIndex]?.record.dateLabel ?? '';
            },
            label: (context: any) =>
              context.datasetIndex === 0
                ? `${store.fmt(context.parsed.y, 2)} ${t('bagsPerDay')} @ ${store.fmt(context.parsed.x, 1)} °C`
                : `${t('trendLine')}: ${store.fmt(context.parsed.x, 1)} °C → ${store.fmt(context.parsed.y, 2)} ${t('bagsPerDay')}`,
            afterLabel: (context: any) => {
              if (context.datasetIndex !== 0) return '';
              const record = points[context.dataIndex]?.record;
              return record
                ? `${store.fmt(record.kgPerDay, 1)} kg/${t('perDay')}`
                : '';
            },
          },
        },
      },
      scales: {
        x: {
          type: 'linear',
          title: axisTitle(t('outsideTemperature')),
          grid: { display: false },
          ticks: {
            color: cssVar('--muted'),
            font: { size: 9 },
            callback: (value: any) => `${value}°`,
          },
          border: { color: cssVar('--border') },
        },
        y: {
          ...base.scales.y,
          min: 0,
          title: axisTitle(t('bagsPerDay')),
          ticks: { ...base.scales.y.ticks },
        },
      },
    },
  });
}

function renderCumulativeChart(
  store: DashboardStore,
  charts: ChartStore,
  ref: ElementRef<HTMLCanvasElement> | undefined,
  base: any,
): void {
  const points = store.cumulative();
  if (!points.length || !ref) {
    destroyChart(charts, 'cumulative');
    return;
  }

  const t = store.t;
  upsertChart(charts, 'cumulative', ref.nativeElement, {
    type: 'line',
    data: {
      datasets: [
        {
          label: t('cumulativeKg'),
          data: points.map((point) => ({ x: point.x, y: point.y })),
          borderColor: cssVar('--green'),
          backgroundColor: `${cssVar('--green')}20`,
          borderWidth: 2,
          pointRadius: 0,
          pointHoverRadius: 4,
          tension: 0.15,
          fill: true,
        },
      ],
    },
    options: {
      ...base,
      interaction: { mode: 'nearest', intersect: false },
      plugins: {
        ...base.plugins,
        legend: { display: false },
        tooltip: {
          ...base.plugins.tooltip,
          callbacks: {
            title: (items: any[]) =>
              points[items[0]?.dataIndex]?.record.dateLabel ?? '',
            label: (context: any) =>
              context.parsed.y == null
                ? ''
                : `${t('cumulativeKg')}: ${store.fmt(context.parsed.y, 0)} kg`,
            afterLabel: (context: any) => {
              const point = points[context.dataIndex];
              if (!point) return '';
              return `${store.fmt(point.x, 1)} ${t('degreeDays')} · ${store.fmt(point.kg, 1)} kg/${t('perDay')}`;
            },
          },
        },
      },
      scales: {
        x: {
          type: 'linear',
          title: axisTitle(t('degreeDays')),
          grid: { display: false },
          ticks: { color: cssVar('--muted'), font: { size: 9 } },
          border: { color: cssVar('--border') },
        },
        y: {
          ...base.scales.y,
          min: 0,
          title: axisTitle('kg'),
          ticks: { ...base.scales.y.ticks },
        },
      },
    },
  });
}

function renderRollingChart(
  store: DashboardStore,
  charts: ChartStore,
  ref: ElementRef<HTMLCanvasElement> | undefined,
  base: any,
): void {
  const points = store.rolling();
  if (!points.length || !ref) {
    destroyChart(charts, 'rolling');
    return;
  }

  const t = store.t;
  upsertChart(charts, 'rolling', ref.nativeElement, {
    type: 'line',
    data: {
      labels: points.map((point) => point.record.dateLabel),
      datasets: [
        {
          label: t('kgPerDegreeDay'),
          data: points.map((point) => point.y),
          borderColor: cssVar('--cyan'),
          backgroundColor: `${cssVar('--cyan')}20`,
          borderWidth: 2,
          pointRadius: 0,
          pointHoverRadius: 4,
          tension: 0.2,
          fill: true,
        },
      ],
    },
    options: {
      ...base,
      interaction: { mode: 'nearest', intersect: false },
      plugins: {
        ...base.plugins,
        legend: { display: false },
        tooltip: {
          ...base.plugins.tooltip,
          callbacks: {
            title: (items: any[]) => {
              const point = points[items[0]?.dataIndex];
              return point
                ? `${point.record.dateLabel} · ${store.rollingWindow(store.rollingDays())}`
                : '';
            },
            label: (context: any) =>
              context.parsed.y == null
                ? ''
                : `${t('kgPerDegreeDay')}: ${store.fmt(context.parsed.y, 2)}`,
            afterLabel: (context: any) => {
              const point = points[context.dataIndex];
              if (!point) return '';
              return `${store.fmt(point.kg, 1)} kg ÷ ${store.fmt(point.degreeDays, 1)} ${t('degreeDays')} · ${point.days} ${t('days')}`;
            },
          },
        },
      },
      scales: {
        x: {
          ...base.scales.x,
          title: axisTitle(t('thDate')),
          grid: { display: false },
        },
        y: {
          ...base.scales.y,
          min: 0,
          title: axisTitle(t('kgPerDegreeDay')),
          ticks: { ...base.scales.y.ticks },
        },
      },
    },
  });
}
