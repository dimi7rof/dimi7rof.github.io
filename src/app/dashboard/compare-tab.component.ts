import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  OnInit,
  afterRenderEffect,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import {
  ChartFormat,
  ChartStore,
  destroyAllCharts,
  exportChartCsv,
  exportChartPng,
} from '../shared/chart.utils';
import { ChartActionsComponent } from '../shared/chart-actions.component';
import { ChartVisibilityButtonComponent } from '../shared/chart-visibility-button.component';
import { createChartVisibility } from '../shared/chart-visibility';
import { SkeletonComponent } from '../shared/skeleton.component';
import { DashboardStore } from './dashboard.store';
import { seasonEfficiency, toEur } from './analytics';
import { withFallbackOutdoorTemperatures } from './daily-temperatures';
import {
  EfficiencyMeasure,
  OutdoorMeasure,
  OutdoorRange,
  consumptionByTemperature,
  cumulativeBySeason,
  monthlyEfficiency,
  monthlyIndoorBySeason,
  outdoorSeasonExtremes,
  renderCompareCharts,
  seasonalDegreeDays,
  weatherEfficiencyAttribution,
} from './compare-charts';

/** Numeric summary columns that carry a change against the older season. */
type SummaryMetric =
  | 'days'
  | 'totalKg'
  | 'totalBags'
  | 'averageKgPerDay'
  | 'totalCostEur'
  | 'pricePerBagEur'
  | 'costPerDayEur'
  | 'kgPerDegreeDay'
  | 'degreeDays'
  | 'normalisedKgPerDay'
  | 'outdoorAvg'
  | 'indoorAvg';

const SUMMARY_METRICS: readonly SummaryMetric[] = [
  'days',
  'totalKg',
  'totalBags',
  'averageKgPerDay',
  'totalCostEur',
  'pricePerBagEur',
  'costPerDayEur',
  'kgPerDegreeDay',
  'degreeDays',
  'normalisedKgPerDay',
  'outdoorAvg',
  'indoorAvg',
];

/** Columns where a drop is an improvement, used for the delta colour. */
const LOWER_IS_BETTER: ReadonlySet<SummaryMetric> = new Set([
  'totalKg',
  'totalBags',
  'averageKgPerDay',
  'totalCostEur',
  'pricePerBagEur',
  'costPerDayEur',
  'kgPerDegreeDay',
  'normalisedKgPerDay',
]);

/** One row of the cross-season summary table. */
interface SeasonSummaryRow {
  name: string;
  start: string | null;
  end: string | null;
  days: number | null;
  totalKg: number | null;
  totalBags: number | null;
  averageKgPerDay: number | null;
  totalCostEur: number | null;
  pricePerBagEur: number | null;
  costPerDayEur: number | null;
  kgPerDegreeDay: number | null;
  degreeDays: number | null;
  normalisedKgPerDay: number | null;
  outdoorAvg: number | null;
  indoorAvg: number | null;
  comfortOk: boolean | null;
  /** Percent change against the next (older) season, keyed by metric. */
  deltas: Partial<Record<SummaryMetric, number | null>>;
}

/** Percent change from the older season, or null when either side is missing. */
function percentChange(
  current: number | null,
  previous: number | null | undefined,
): number | null {
  if (current == null || previous == null || previous === 0) return null;
  return ((current - previous) / previous) * 100;
}

const COMPARE_CHART_KEYS = [
  'monthlyAverage',
  'monthlyTotal',
  'monthlyCost',
  'normalizedCompare',
  'outdoorCompare',
  'cumulativeCompare',
  'degreeDaysCompare',
  'monthlyEfficiency',
  'temperatureCompare',
  'indoorCompare',
  'weatherAttribution',
] as const;

type CompareChartKey = (typeof COMPARE_CHART_KEYS)[number];

@Component({
  selector: 'app-compare-tab',
  standalone: true,
  imports: [
    ChartActionsComponent,
    ChartVisibilityButtonComponent,
    SkeletonComponent,
  ],
  templateUrl: './compare-tab.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CompareTabComponent implements OnInit {
  readonly store = inject(DashboardStore);
  private readonly destroyRef = inject(DestroyRef);
  private readonly charts: ChartStore = {};
  private readonly visibility = createChartVisibility(
    'compare',
    COMPARE_CHART_KEYS,
  );
  /** Per-chart hide state; persisted in localStorage. */
  readonly hide = this.visibility.signals;

  readonly monthlyAverageChart = viewChild<ElementRef<HTMLCanvasElement>>(
    'monthlyAverageChart',
  );
  readonly monthlyTotalChart =
    viewChild<ElementRef<HTMLCanvasElement>>('monthlyTotalChart');
  readonly monthlyCostChart =
    viewChild<ElementRef<HTMLCanvasElement>>('monthlyCostChart');
  readonly normalizedCompareChart = viewChild<ElementRef<HTMLCanvasElement>>(
    'normalizedCompareChart',
  );
  readonly outdoorCompareChart = viewChild<ElementRef<HTMLCanvasElement>>(
    'outdoorCompareChart',
  );
  readonly cumulativeCompareChart = viewChild<ElementRef<HTMLCanvasElement>>(
    'cumulativeCompareChart',
  );
  readonly degreeDaysCompareChart = viewChild<ElementRef<HTMLCanvasElement>>(
    'degreeDaysCompareChart',
  );
  readonly monthlyEfficiencyChart = viewChild<ElementRef<HTMLCanvasElement>>(
    'monthlyEfficiencyChart',
  );
  readonly temperatureCompareChart = viewChild<ElementRef<HTMLCanvasElement>>(
    'temperatureCompareChart',
  );
  readonly indoorCompareChart =
    viewChild<ElementRef<HTMLCanvasElement>>('indoorCompareChart');
  readonly weatherAttributionChart = viewChild<ElementRef<HTMLCanvasElement>>(
    'weatherAttributionChart',
  );

  /** Outdoor chart range; the heating season (Oct–Apr) is the default view. */
  readonly outdoorRange = signal<OutdoorRange>('season');

  /** Which daily reading to plot; the average is the default line. */
  readonly outdoorMeasure = signal<OutdoorMeasure>('avg');

  readonly outdoorMeasures: { value: OutdoorMeasure; label: string }[] = [
    { value: 'min', label: 'outdoorMeasureMin' },
    { value: 'max', label: 'outdoorMeasureMax' },
    { value: 'avg', label: 'outdoorMeasureAvg' },
  ];

  setOutdoorRange(range: OutdoorRange): void {
    this.outdoorRange.set(range);
  }

  setOutdoorMeasure(measure: OutdoorMeasure): void {
    this.outdoorMeasure.set(measure);
  }

  /** Whether the monthly efficiency chart plots kg or EUR per degree-day. */
  readonly efficiencyMeasure = signal<EfficiencyMeasure>('kg');

  readonly efficiencyMeasures: { value: EfficiencyMeasure; label: string }[] = [
    { value: 'kg', label: 'thKgPerDegreeDay' },
    { value: 'cost', label: 'efficiencyCostOption' },
  ];

  setEfficiencyMeasure(measure: EfficiencyMeasure): void {
    this.efficiencyMeasure.set(measure);
  }

  constructor() {
    afterRenderEffect(() => {
      // Track visibility so showing a chart redraws it after the layout settles.
      this.visibility.track();
      renderCompareCharts(
        this.store,
        this.charts,
        {
          monthlyAverage: this.monthlyAverageChart(),
          monthlyTotal: this.monthlyTotalChart(),
          monthlyCost: this.monthlyCostChart(),
          normalizedCompare: this.normalizedCompareChart(),
          outdoorCompare: this.outdoorCompareChart(),
          cumulativeCompare: this.cumulativeCompareChart(),
          degreeDaysCompare: this.degreeDaysCompareChart(),
          monthlyEfficiency: this.monthlyEfficiencyChart(),
          temperatureCompare: this.temperatureCompareChart(),
          indoorCompare: this.indoorCompareChart(),
          weatherAttribution: this.weatherAttributionChart(),
        },
        { range: this.outdoorRange(), measure: this.outdoorMeasure() },
        this.efficiencyMeasure(),
      );
    });
    this.destroyRef.onDestroy(() => destroyAllCharts(this.charts));
  }

  readonly overviewSummary = computed(() => {
    const names = this.store.seasons().map((season) => season.name);
    return `${this.store.t('seasonComparison')}: ${names.join(', ')}`;
  });

  /**
   * Builds the season summary table from the overview metadata plus the season
   * rows already loaded for the comparison charts, so no extra request is made.
   * Rows follow the newest-first order of the overview.
   */
  readonly summaryRows = computed<SeasonSummaryRow[]>(() => {
    const base = this.store.baseTemp();
    const reference = this.store.refTemp();
    const overview = new Map(
      this.store.seasons().map((season) => [season.name, season]),
    );
    const recordsByName = new Map(
      this.store
        .normalizedSeasons()
        .map((season) => [season.name, season.records]),
    );
    const names = this.store.seasons().length
      ? this.store.seasons().map((season) => season.name)
      : this.store.normalizedSeasons().map((season) => season.name);
    const degreeDaysByName = new Map(
      seasonalDegreeDays(
        this.store.dailyTemperatures(),
        names,
        base,
      ).map((row) => [row.season, row.total]),
    );

    const daily = this.store.dailyTemperatures();
    const rows = names.map((name): SeasonSummaryRow => {
      const meta = overview.get(name);
      const records = recordsByName.get(name) ?? [];
      const weatherRecords = withFallbackOutdoorTemperatures(records, daily);
      const stats = weatherRecords.length
        ? seasonEfficiency(weatherRecords, base, reference)
        : null;
      const currency = meta?.currency ?? '';
      const totalKg = meta ? meta.totalKg : (stats?.kg ?? null);
      const totalBags =
        meta?.totalBags ??
        (totalKg == null ? null : totalKg / this.store.KG_PER_BAG);
      // Prefer the backend's derived total (includes opening refills); fall back
      // to the record aggregation for older backend responses.
      const totalCost = meta?.totalCost ?? stats?.cost ?? null;
      return {
        name,
        start: records.length ? records[0].dateLabel : null,
        end: records.length ? records[records.length - 1].dateLabel : null,
        days: stats?.days ?? null,
        totalKg,
        totalBags,
        averageKgPerDay: meta?.averageKgPerDay ?? stats?.kgPerDay ?? null,
        totalCostEur: toEur(totalCost, currency),
        pricePerBagEur: toEur(meta?.pricePerBag ?? null, currency),
        costPerDayEur: toEur(stats?.costPerDay ?? null, currency),
        kgPerDegreeDay: stats?.kgPerDegreeDay ?? null,
        degreeDays: degreeDaysByName.get(name) ?? stats?.degreeDays ?? null,
        normalisedKgPerDay: stats?.normalisedKgPerDay ?? null,
        outdoorAvg: stats?.outdoorAvg ?? null,
        indoorAvg: stats?.indoorAvg ?? null,
        comfortOk: stats?.comfortOk ?? null,
        deltas: {},
      };
    });

    // Newest-first rows mean the next row is the older season to compare against.
    return rows.map((row, index) => {
      const older = rows[index + 1];
      if (!older) return row;
      const deltas: Partial<Record<SummaryMetric, number | null>> = {};
      for (const metric of SUMMARY_METRICS) {
        deltas[metric] = percentChange(row[metric], older[metric]);
      }
      return { ...row, deltas };
    });
  });

  /** Absolute percent change, so the arrow alone carries the direction. */
  deltaMagnitude(value: number | null | undefined): number | null {
    return value == null ? null : Math.abs(value);
  }

  /** Colour a delta only when it moved enough and a drop is an improvement. */
  deltaTone(
    metric: SummaryMetric,
    value: number | null | undefined,
  ): 'good' | 'bad' | null {
    if (value == null || Math.abs(value) <= 0.05) return null;
    if (!LOWER_IS_BETTER.has(metric)) return null;
    return value < 0 ? 'good' : 'bad';
  }

  readonly normalizedSummary = computed(() => {
    const seasons = this.store.normalizedSeasons();
    if (!seasons.length) return this.store.t('normalizedNoData');
    return `${this.store.t('normalizedComparison')}: ${seasons
      .map((season) => season.name)
      .join(', ')}`;
  });

  readonly outdoorSummary = computed(() => {
    const seasons = this.store.seasons();
    if (!seasons.length) return this.store.t('normalizedNoData');
    return `${this.store.t('outdoorComparison')}: ${seasons
      .map((season) => season.name)
      .join(', ')}`;
  });

  readonly cumulativeSummary = computed(() => {
    const series = cumulativeBySeason(
      this.store.normalizedSeasons(),
      this.store.locale(),
    );
    if (!series.length) return this.store.t('noChartData');
    return `${this.store.t('cumulativeCompareTitle')}: ${series
      .map((entry) => `${entry.name} ${this.store.fmt(entry.totalKg, 0)} kg`)
      .join('; ')}`;
  });

  readonly degreeDaysSummary = computed(() => {
    const rows = seasonalDegreeDays(
      this.store.dailyTemperatures(),
      this.compareSeasonNames(),
      this.store.baseTemp(),
    ).flatMap((row) => {
      const months = row.months.filter(
        (value): value is number =>
          value != null && Number.isFinite(value),
      );
      return months.length
        ? [
            {
              season: row.season,
              total: months.reduce((sum, value) => sum + value, 0),
            },
          ]
        : [];
    });
    if (!rows.length) return this.store.t('noChartData');
    return `${this.store.t('degreeDaysTitle')}: ${rows
      .map(
        (row) =>
          `${row.season} ${this.store.fmt(row.total, 0)} ${this.store.t('degreeDayUnit')}`,
      )
      .join('; ')}`;
  });

  readonly monthlyEfficiencySummary = computed(() => {
    const overview = this.store.overviewData();
    if (!overview?.seasons.length) return this.store.t('noChartData');
    const degreeDays = seasonalDegreeDays(
      this.store.dailyTemperatures(),
      overview.seasons.map((season) => season.name),
      this.store.baseTemp(),
    );
    const measure = this.efficiencyMeasure();
    const series = monthlyEfficiency(overview.seasons, degreeDays, measure);
    const unit =
      measure === 'kg'
        ? this.store.t('thKgPerDegreeDay')
        : this.store.t('efficiencyCostUnit');
    const parts = series.flatMap((entry) => {
      const average = this.mean(entry.values);
      return average == null
        ? []
        : [`${entry.season} ${this.store.fmt(average, 2)} ${unit}`];
    });
    return parts.length
      ? `${this.store.t('efficiencyMonthTitle')}: ${parts.join('; ')}`
      : this.store.t('noChartData');
  });

  readonly temperatureCompareSummary = computed(() => {
    const series = consumptionByTemperature(this.store.normalizedSeasons());
    if (!series.length) return this.store.t('noChartData');
    return `${this.store.t('temperatureCompareTitle')}: ${series
      .map((entry) =>
        entry.fit
          ? `${entry.name} ${this.store.fmt(entry.fit.slope, 2)} ${this.store.t('kgPerDegree')}`
          : `${entry.name} ${entry.points.length} ${this.store.t('readings')}`,
      )
      .join('; ')}`;
  });

  readonly indoorSummary = computed(() => {
    const series = monthlyIndoorBySeason(this.store.normalizedSeasons());
    const parts = series.flatMap((entry) => {
      const average = this.mean(entry.values);
      return average == null
        ? []
        : [`${entry.name} ${this.store.fmt(average, 1)} °C`];
    });
    return parts.length
      ? `${this.store.t('indoorCompareTitle')}: ${parts.join('; ')}`
      : this.store.t('noChartData');
  });

  readonly attributionSummary = computed(() => {
    const overview = this.store.overviewData();
    if (!overview?.seasons.length) return this.store.t('noChartData');
    const degreeDays = seasonalDegreeDays(
      this.store.dailyTemperatures(),
      overview.seasons.map((season) => season.name),
      this.store.baseTemp(),
    );
    const rows = weatherEfficiencyAttribution(overview.seasons, degreeDays);
    if (!rows.length) return this.store.t('noChartData');
    return `${this.store.t('attributionTitle')}: ${rows
      .map(
        (row) =>
          `${row.season} ${this.store.t('weatherEffect')} ${this.store.signed(row.weatherKg, 0, ' kg')}, ${this.store.t('efficiencyEffect')} ${this.store.signed(row.efficiencyKg, 0, ' kg')}`,
      )
      .join('; ')}`;
  });

  readonly outdoorExtremes = computed(() => {
    const names = this.compareSeasonNames();
    const palette = this.store.palette;
    return outdoorSeasonExtremes(
      this.store.dailyTemperatures(),
      names,
      this.outdoorRange(),
      this.store.locale(),
    ).map((entry) => ({
      ...entry,
      color: palette[Math.max(0, names.indexOf(entry.season)) % palette.length],
    }));
  });

  /** Newest-first season names shared by the comparison charts. */
  private compareSeasonNames(): string[] {
    const seasons = this.store.seasons();
    return seasons.length
      ? seasons.map((season) => season.name)
      : this.store.normalizedSeasons().map((season) => season.name);
  }

  private mean(values: (number | null)[]): number | null {
    const valid = values.filter(
      (value): value is number => value != null && Number.isFinite(value),
    );
    if (!valid.length) return null;
    return valid.reduce((sum, value) => sum + value, 0) / valid.length;
  }

  ngOnInit(): void {
    this.store.ensureOverview();
    this.store.ensureNormalizedComparison();
    this.store.ensureDailyTemperatures();
  }

  toggleChart(key: CompareChartKey): void {
    this.visibility.toggle(key);
  }

  exportChart(key: string, format: ChartFormat): void {
    const chart = this.charts[key];
    if (!chart) return;
    if (format === 'csv') exportChartCsv(chart, `heating-${key}`);
    else exportChartPng(chart, `heating-${key}`);
  }
}
