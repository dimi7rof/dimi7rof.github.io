import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  OnInit,
  afterRenderEffect,
  computed,
  inject,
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
import { HistoryTabComponent } from './history-tab.component';
import { renderSeasonCharts } from './season-charts';
import { Confidence, Num, kgPerDegree } from './analytics';

const SEASON_CHART_KEYS = [
  'consumption',
  'tempVsConsumption',
  'workVsConsumption',
  'costPerDegree',
  'normalized',
  'tempScatter',
  'cumulative',
  'rolling',
  'comfort',
  'bucketEfficiency',
  'temperatureConsumption',
] as const;

type SeasonChartKey = (typeof SEASON_CHART_KEYS)[number];

@Component({
  selector: 'app-season-tab',
  standalone: true,
  imports: [
    ChartActionsComponent,
    ChartVisibilityButtonComponent,
    SkeletonComponent,
    HistoryTabComponent,
  ],
  templateUrl: './season-tab.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SeasonTabComponent implements OnInit {
  readonly store = inject(DashboardStore);
  private readonly destroyRef = inject(DestroyRef);
  private readonly charts: ChartStore = {};
  private readonly visibility = createChartVisibility(
    'season',
    SEASON_CHART_KEYS,
  );
  /** Per-chart hide state; persisted in localStorage. */
  readonly hide = this.visibility.signals;

  readonly consumptionChart =
    viewChild<ElementRef<HTMLCanvasElement>>('consumptionChart');
  readonly tempVsConsumptionChart = viewChild<ElementRef<HTMLCanvasElement>>(
    'tempVsConsumptionChart',
  );
  readonly workVsConsumptionChart = viewChild<ElementRef<HTMLCanvasElement>>(
    'workVsConsumptionChart',
  );
  readonly costPerDegreeChart =
    viewChild<ElementRef<HTMLCanvasElement>>('costPerDegreeChart');
  readonly normalizedChart =
    viewChild<ElementRef<HTMLCanvasElement>>('normalizedChart');
  readonly tempScatterChart =
    viewChild<ElementRef<HTMLCanvasElement>>('tempScatterChart');
  readonly cumulativeChart =
    viewChild<ElementRef<HTMLCanvasElement>>('cumulativeChart');
  readonly rollingChart =
    viewChild<ElementRef<HTMLCanvasElement>>('rollingChart');
  readonly comfortChart =
    viewChild<ElementRef<HTMLCanvasElement>>('comfortChart');
  readonly bucketEfficiencyChart = viewChild<ElementRef<HTMLCanvasElement>>(
    'bucketEfficiencyChart',
  );
  readonly temperatureConsumptionChart =
    viewChild<ElementRef<HTMLCanvasElement>>('temperatureConsumptionChart');

  constructor() {
    afterRenderEffect(() => {
      // Track visibility so showing a chart redraws it after the layout settles.
      this.visibility.track();
      renderSeasonCharts(this.store, this.charts, {
        consumption: this.consumptionChart(),
        tempVsConsumption: this.tempVsConsumptionChart(),
        workVsConsumption: this.workVsConsumptionChart(),
        costPerDegree: this.costPerDegreeChart(),
        normalized: this.normalizedChart(),
        tempScatter: this.tempScatterChart(),
        cumulative: this.cumulativeChart(),
        rolling: this.rollingChart(),
        comfort: this.comfortChart(),
        bucketEfficiency: this.bucketEfficiencyChart(),
        temperatureConsumption: this.temperatureConsumptionChart(),
      });
    });
    this.destroyRef.onDestroy(() => destroyAllCharts(this.charts));
  }

  ngOnInit(): void {
    this.store.ensureSeasons();
    this.store.ensureDailyTemperatures();
  }

  /**
   * Hash routing owns the URL fragment, so in-page navigation must scroll
   * directly instead of using href="#...".
   */
  scrollToSection(id: string): void {
    const target = document.getElementById(id);
    if (!target) return;
    const reduceMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({
      behavior: reduceMotion ? 'auto' : 'smooth',
      block: 'start',
    });
    target.setAttribute('tabindex', '-1');
    target.focus({ preventScroll: true });
  }

  readonly kpiItems = computed(() => {
    this.store.now();
    const k = this.store.kpis();
    const t = (key: string) => this.store.t(key);
    const cur = k.currency || '—';
    const perDay = `${cur}/${t('perDay')}`;
    const refill = this.store.refill();
    const untilFoot = (() => {
      if (!refill) return t('noRefill');
      if (refill.nextTs === null || refill.avgGapH === null) {
        return t('notEnoughRefills');
      }

      const remainingMs = refill.nextTs - Date.now();
      const refillMessage =
        remainingMs >= 0 ? t('refillIn') : t('refillOverdue');
      const timeUntilRefill = refillMessage.replace(
        '{n}',
        this.store.fmtSpan(remainingMs),
      );
      const averageGap = t('refillAvgGap').replace(
        '{n}',
        String(Math.round(refill.avgGapH)),
      );
      return `${timeUntilRefill} · ${averageGap}`;
    })();
    const lastRefill = Date.now() - (refill?.latest.timestamp ?? 0);
    const forecast = this.store.burnForecast();
    const efficiency = this.store.efficiencySummary();
    const trend = this.store.efficiencyDegradation();
    const trendAccent =
      trend?.status === 'improving'
        ? 'accent-green'
        : trend?.status === 'degrading'
          ? 'accent-red'
          : 'accent-blue';
    const refills = this.store
      .records()
      .filter((record) => (record.bags ?? 0) > 0);
    const refillGaps = refills
      .slice(1)
      .filter(
        (record, index) => record.timestamp > refills[index].timestamp,
      ).length;
    const refillGapCount = Math.min(3, refillGaps);

    return [
      {
        label: t('latestRefill'),
        value: refill ? this.store.fmtDay(refill.latest.timestamp) : '—',
        foot: refill
          ? `${this.store.fmtTime(refill.latest.timestamp)} · ${this.store.fmt(refill.latest.bags, 1, ` ${t('bags')}`)} · ${this.store.fmtHours(lastRefill)}`
          : t('noRefill'),
        accent: 'accent-purple',
        icon: '↻',
      },
      {
        label: t('refillUntil'),
        value: refill?.nextTs
          ? `${this.store.fmtDay(refill.nextTs)} ${this.store.fmtTime(refill.nextTs)}`
          : '—',
        foot: untilFoot,
        accent: 'accent-red',
        icon: '◷',
      },
      {
        label: t('recordedPellets'),
        value: this.store.fmt(k.totalBags, 0, ` ${t('bags')}`),
        foot: this.store.fmt(k.totalKg, 0, ' kg'),
        accent: 'accent-orange',
        icon: '▤',
      },
      {
        label: t('averageConsumption'),
        value: this.store.fmt(k.averageBagsPerDay, 1, ` ${t('bagsPerDay')}`),
        foot: `${t('latest')}: ${
          k.latestKgPerDay == null
            ? '—'
            : this.store.fmt(
                k.latestKgPerDay / this.store.KG_PER_BAG,
                1,
                ` ${t('bagsPerDay')}`,
              )
        }`,
        accent: 'accent-cyan',
        icon: '↗',
      },
      {
        label: t('dailyHeatingCost'),
        value: this.store.fmt(k.averageCostPerDay, 2, ` ${perDay}`),
        foot: `${t('latest')}: ${this.store.fmt(k.latestCostPerDay, 2, ` ${perDay}`)}`,
        accent: 'accent-blue',
        icon: k.currency === 'BGN' ? 'лв' : '€',
      },
      {
        label: t('pelletStock'),
        value:
          k.stockBags == null
            ? '—'
            : this.store.fmt(k.stockBags, 0, ` ${t('bags')}`),
        foot:
          k.stockKg == null
            ? t('noStock')
            : this.store.fmt(k.stockKg, 0, ' kg'),
        accent: 'accent-green',
        icon: '◫',
      },
      {
        label: t('expectedBurned'),
        value:
          forecast.expectedBags == null
            ? '—'
            : this.store.fmt(forecast.expectedBags, 1, ` ${t('bags')}`),
        foot:
          forecast.expectedBags == null
            ? t('noRefill')
            : forecast.basis === 'temperature' &&
                forecast.indoor != null &&
                forecast.outdoor != null
              ? t('expectedBurnedTempFoot')
                  .replace('{in}', this.store.fmt(forecast.indoor, 1))
                  .replace('{out}', this.store.fmt(forecast.outdoor, 1))
              : t('expectedBurnedFoot').replace('{n}', String(refillGapCount)),
        accent: 'accent-orange',
        icon: '⌛',
      },
      {
        label: t('seasonEfficiencyKpi'),
        value: this.store.fmt(
          efficiency.kgPerDegreeDay,
          2,
          ` ${t('kgPerDegreeDay')}`,
        ),
        foot: `${t('baseTemp')}: ${this.store.baseTemp()}°C · ${this.store.fmt(efficiency.degreeDays, 0)} ${t('degreeDays')}`,
        accent: 'accent-cyan',
        icon: '⤓',
      },
      {
        label: t('avgBurnRate'),
        value: this.store.fmt(efficiency.kgPerHour, 2, ` ${t('kgPerHour')}`),
        foot: `${t('totalHours')}: ${this.store.fmt(efficiency.hours, 0, ` ${t('unitHour')}`)}`,
        accent: 'accent-orange',
        icon: '♨',
      },
      {
        label: t('efficiencyTrendKpi'),
        value: trend ? this.store.signed(trend.changePct, 1, '%') : '—',
        foot: trend
          ? `${this.store.trendLabel(trend.status)} · ${this.store.fmt(trend.days, 0)} ${t('days')}`
          : t('insufficientTrendData'),
        accent: trendAccent,
        icon: trend?.status === 'improving' ? '↘' : '↗',
      },
    ];
  });

  readonly cumulativePillHint = computed(() =>
    this.store
      .t('cumulativePillHint')
      .replace('{base}', String(this.store.baseTemp())),
  );
  readonly rollingPillHint = computed(() =>
    this.store
      .t('rollingPillHint')
      .replace('{n}', String(this.store.rollingDays()))
      .replace('{base}', String(this.store.baseTemp())),
  );

  readonly settings = computed(() => {
    const latest = this.store.latest();
    const t = (key: string) => this.store.t(key);
    const show = (value: unknown, unit: string) =>
      value === null || value === undefined || value === ''
        ? '—'
        : `${value}${unit}`;
    const pump =
      latest?.waterPump != null && String(latest.waterPump).trim() !== ''
        ? latest.waterPump
        : latest?.cleaner;
    return [
      { label: t('feed'), value: show(latest?.feed, 's') },
      { label: t('pause'), value: show(latest?.pause, 's') },
      { label: t('fan'), value: show(latest?.fan, '%') },
      { label: t('targetTemp'), value: show(latest?.targetTemp, '°C') },
      { label: t('correction'), value: show(latest?.correction, '') },
      { label: t('cleaner'), value: show(pump, '') },
    ];
  });

  readonly consumptionSummary = computed(() =>
    this.seriesSummary(
      'pelletConsumption',
      this.store.records().map((record) => this.store.bagsOf(record)),
      1,
      this.store.t('bagsPerDay'),
    ),
  );
  readonly tempSummary = computed(() =>
    this.seriesSummary(
      'temperatureVsConsumption',
      this.store.records().map((record) => this.store.bagsOf(record)),
      1,
      this.store.t('bagsPerDay'),
    ),
  );
  readonly workSummary = computed(() =>
    this.seriesSummary(
      'work',
      this.store.records().map((record) => this.store.workOf(record)),
      1,
      '°C',
    ),
  );
  readonly perDegreeSummary = computed(() =>
    this.seriesSummary(
      'costPerDegree',
      this.store
        .records()
        .map((record) => kgPerDegree(record, this.store.workOf(record))),
      1,
      this.store.t('perDegree'),
    ),
  );
  readonly normalizedSummary = computed(() => {
    const base = this.store.baseTemp();
    const reference = this.store.refTemp();
    return this.seriesSummary(
      'normConsumption',
      this.store
        .records()
        .map(
          (record) =>
            this.store.normalise(record, base, reference)?.normalized ?? null,
        ),
      1,
      this.store.t('kgPerDay'),
    );
  });
  readonly scatterSummary = computed(() =>
    this.seriesSummary(
      'tempScatter',
      this.store.tempPoints().map((point) => point.y),
      1,
      this.store.t('bagsPerDay'),
    ),
  );
  readonly cumulativeSummary = computed(() =>
    this.seriesSummary(
      'cumulativeTitle',
      this.store.cumulative().map((point) => point.y),
      0,
      'kg',
    ),
  );
  readonly rollingSummary = computed(() =>
    this.seriesSummary(
      'rollingTitle',
      this.store.rolling().map((point) => point.y),
      2,
      this.store.t('kgPerDegreeDay'),
    ),
  );
  readonly comfortSummary = computed(() =>
    this.seriesSummary(
      'indoorAverage',
      this.store.records().map((record) => this.store.indoorOf(record)),
      1,
      '°C',
    ),
  );
  readonly bucketSummary = computed(() =>
    this.seriesSummary(
      'efficiencyByBucketTitle',
      this.store.bucketEfficiency().map((bucket) => bucket.kgPerDegreeDay),
      2,
      this.store.t('kgPerDegreeDay'),
    ),
  );
  readonly temperatureConsumptionSummary = computed(() =>
    this.seriesSummary(
      'avgConsumptionByTempTitle',
      this.store
        .temperatureConsumption()
        .map((bucket) => bucket.bagsPerDay),
      1,
      this.store.t('bagsPerDay'),
    ),
  );

  readonly confidenceLabel = (confidence: Confidence) =>
    this.store.confidenceLabel(confidence);

  toggleChart(key: SeasonChartKey): void {
    this.visibility.toggle(key);
  }

  exportChart(key: string, format: ChartFormat): void {
    const chart = this.charts[key];
    if (!chart) return;
    if (format === 'csv') exportChartCsv(chart, `heating-${key}`);
    else exportChartPng(chart, `heating-${key}`);
  }

  private seriesSummary(
    labelKey: string,
    values: Num[],
    digits: number,
    unit: string,
  ): string {
    const valid = values.filter(
      (value): value is number =>
        value !== null && value !== undefined && Number.isFinite(Number(value)),
    );
    if (!valid.length) return this.store.t('noChartData');
    const average = valid.reduce((sum, value) => sum + value, 0) / valid.length;
    return this.store
      .t('chartSummary')
      .replace('{label}', this.store.t(labelKey))
      .replace('{n}', String(valid.length))
      .replace('{avg}', this.store.fmt(average, digits))
      .replace('{min}', this.store.fmt(Math.min(...valid), digits))
      .replace('{max}', this.store.fmt(Math.max(...valid), digits))
      .replace('{unit}', unit);
  }
}
