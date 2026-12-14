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
import { SkeletonComponent } from '../shared/skeleton.component';
import { DashboardStore } from './dashboard.store';
import {
  OutdoorMeasure,
  OutdoorRange,
  renderCompareCharts,
} from './compare-charts';

@Component({
  selector: 'app-compare-tab',
  standalone: true,
  imports: [ChartActionsComponent, SkeletonComponent],
  templateUrl: './compare-tab.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CompareTabComponent implements OnInit {
  readonly store = inject(DashboardStore);
  private readonly destroyRef = inject(DestroyRef);
  private readonly charts: ChartStore = {};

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

  constructor() {
    afterRenderEffect(() => {
      renderCompareCharts(
        this.store,
        this.charts,
        {
          monthlyAverage: this.monthlyAverageChart(),
          monthlyTotal: this.monthlyTotalChart(),
          monthlyCost: this.monthlyCostChart(),
          normalizedCompare: this.normalizedCompareChart(),
          outdoorCompare: this.outdoorCompareChart(),
        },
        { range: this.outdoorRange(), measure: this.outdoorMeasure() },
      );
    });
    this.destroyRef.onDestroy(() => destroyAllCharts(this.charts));
  }

  readonly overviewSummary = computed(() => {
    const names = this.store.seasons().map((season) => season.name);
    return `${this.store.t('seasonComparison')}: ${names.join(', ')}`;
  });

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

  ngOnInit(): void {
    this.store.ensureOverview();
    this.store.ensureNormalizedComparison();
    this.store.ensureDailyTemperatures();
  }

  exportChart(key: string, format: ChartFormat): void {
    const chart = this.charts[key];
    if (!chart) return;
    if (format === 'csv') exportChartCsv(chart, `heating-${key}`);
    else exportChartPng(chart, `heating-${key}`);
  }
}
