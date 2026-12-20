import {
  DestroyRef,
  Injectable,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription, catchError, forkJoin, map, of, timeout } from 'rxjs';
import {
  DailyTemperature,
  Kpis,
  OverviewData,
  SeasonData,
  SeasonListItem,
  SeasonRecord,
} from '../models';
import { PelletApiService } from '../services/pellet-api.service';
import { I18nService } from '../services/i18n.service';
import {
  mergeDailyTemperatures,
  withFallbackOutdoorTemperatures,
} from './daily-temperatures';
import { formatNumber, formatSigned, localeOf } from '../shared/format';
import {
  Confidence,
  KG_PER_BAG,
  Num,
  TrendStatus,
  averageRecentConsumption,
  autonomyFrom,
  bagsOf,
  consumptionByTemperature,
  cumulative,
  cumulativeSlope,
  efficiencyByBucket,
  efficiencyDegradation,
  expectedBurnForecast,
  indoorOf,
  latestConsumptionBagsPerDay,
  normalise,
  outdoorOf,
  recommendedSetting,
  refill,
  rolling,
  seasonEfficiency,
  settingsEfficiency,
  stockBagsOf,
  tempFit,
  tempPoints,
  workOf,
} from './analytics';

export type DashboardView = 'climate' | 'season' | 'compare';

/** Fixed base temperature (°C) for every degree-day calculation. */
const BASE_TEMP = 15;

/**
 * Owns the dashboard's data loading and derived analytics so the tab
 * components stay focused on presentation. Provided by DashboardComponent, so
 * every tab shares one cache and one set of signals.
 */
@Injectable()
export class DashboardStore {
  private readonly api = inject(PelletApiService);
  private readonly destroyRef = inject(DestroyRef);
  readonly i18n = inject(I18nService);

  readonly KG_PER_BAG = KG_PER_BAG;
  readonly palette = [
    '#36c5d8',
    '#f5a64a',
    '#48c78e',
    '#5598f5',
    '#a78bfa',
    '#f16f6f',
    '#e5c454',
    '#67b7a5',
  ];

  // ---- raw state ----
  readonly sheets = signal<SeasonListItem[]>([]);
  readonly selectedSeason = signal('');
  readonly seasonData = signal<SeasonData | null>(null);
  readonly overviewData = signal<OverviewData | null>(null);
  readonly normalizedSeasons = signal<
    { name: string; records: SeasonRecord[] }[]
  >([]);
  readonly dailyTemperatures = signal<DailyTemperature[]>([]);
  readonly seasonLoading = signal(false);
  readonly overviewLoading = signal(false);
  readonly normalizedLoading = signal(false);
  readonly dailyTemperaturesLoading = signal(false);
  readonly seasonError = signal('');
  readonly overviewError = signal('');
  readonly normalizedError = signal('');
  readonly dailyTemperaturesError = signal('');
  readonly updatedAtTs = signal(0);
  readonly lastSuccessAt = signal(0);
  readonly now = signal(Date.now());
  readonly baseTemp = signal(BASE_TEMP);
  readonly refTemp = signal(5);
  readonly rollingDays = signal(7);
  readonly liveOutdoor = signal<number | null>(null);

  readonly refTempOptions = [0, 5, 10];
  readonly rollingPeriods = [7, 14, 30];

  private seasonsRequested = false;
  private normalizedRequested = false;
  private temperaturesRequested = false;
  private seasonSub?: Subscription;
  private overviewSub?: Subscription;
  private normalizedSub?: Subscription;
  private temperaturesSub?: Subscription;
  private compareSub?: Subscription;

  constructor() {
    const clock = setInterval(() => this.now.set(Date.now()), 30_000);
    this.destroyRef.onDestroy(() => clearInterval(clock));
  }

  // ---- derived data ----
  // Rows with neither ESP nor web outdoor temperature get the bundled
  // Open-Meteo daily mean as `webAvg`, so older seasons (e.g. 19-20) still
  // feed the temperature charts and degree-day analytics.
  readonly records = computed<SeasonRecord[]>(() =>
    withFallbackOutdoorTemperatures(
      this.seasonData()?.records ?? [],
      this.dailyTemperatures(),
    ),
  );
  readonly latest = computed(() => this.records().at(-1) ?? null);
  readonly kpis = computed<Partial<Kpis>>(() => this.seasonData()?.kpis ?? {});
  readonly currency = computed(() => this.seasonData()?.currency ?? '');
  readonly historyRows = computed(() => [...this.records()].reverse());
  readonly seasons = computed(() => this.overviewData()?.seasons ?? []);
  readonly seasonMessage = computed(
    () =>
      this.seasonError() ||
      (this.seasonData() && !this.records().length ? this.t('noDated') : ''),
  );
  readonly overviewMessage = computed(() => this.overviewError());
  readonly updatedAt = computed(() => {
    const timestamp = this.updatedAtTs();
    if (!timestamp) return '';
    return `${this.t('updated')} ${new Date(timestamp).toLocaleTimeString(
      this.locale(),
      { hour: '2-digit', minute: '2-digit' },
    )}`;
  });

  readonly currentStockBags = computed(() => this.stockBagsOf(this.kpis()));
  readonly stockPeak = computed(() => {
    const values = this.records()
      .map((record) => record.stockBags)
      .filter(
        (value): value is number =>
          typeof value === 'number' && Number.isFinite(value),
      );
    return values.length ? Math.max(...values) : null;
  });
  readonly stockLevel = computed(() => {
    const stock = this.currentStockBags();
    const peak = this.stockPeak();
    if (stock === null || peak === null || peak <= 0) return null;
    return Math.min(100, Math.max(0, (stock / peak) * 100));
  });

  /** One point per day that has both an outdoor temperature and a consumption value. */
  readonly tempPoints = computed(() => tempPoints(this.records()));

  /** Least-squares fit of consumption against outdoor temperature. */
  readonly tempFit = computed(() => tempFit(this.records()));

  readonly cumulative = computed(() =>
    cumulative(this.records(), this.baseTemp()),
  );
  readonly cumulativeSlope = computed(() => cumulativeSlope(this.cumulative()));
  readonly rolling = computed(() =>
    rolling(this.records(), this.baseTemp(), this.rollingDays()),
  );
  readonly rollingValue = computed(() => this.rolling().at(-1)?.y ?? null);

  /** Live outdoor temperature, falling back to the newest season row. */
  readonly currentOutdoorTemp = computed<number | null>(() => {
    const live = this.liveOutdoor();
    if (live != null && Number.isFinite(live)) return live;
    const latest = this.latest();
    return latest ? this.outdoorOf(latest) : null;
  });

  readonly settingsEfficiency = computed(() =>
    settingsEfficiency(this.records(), this.baseTemp()),
  );
  readonly recommendedSetting = computed(() =>
    recommendedSetting(
      this.records(),
      this.currentOutdoorTemp(),
      this.baseTemp(),
    ),
  );
  readonly efficiencyDegradation = computed(() =>
    efficiencyDegradation(this.records(), this.baseTemp()),
  );
  readonly efficiencySummary = computed(() =>
    seasonEfficiency(this.records(), this.baseTemp(), this.refTemp()),
  );
  readonly bucketEfficiency = computed(() =>
    efficiencyByBucket(this.records(), this.baseTemp()),
  );
  readonly temperatureConsumption = computed(() =>
    consumptionByTemperature(this.records()),
  );
  readonly refill = computed(() => refill(this.records()));

  /**
   * Bags burned since the last refill: latest consumption rescaled to the
   * degree-days accumulated since the refill (daily outdoor temperatures, or
   * the current outdoor temperature as fallback); falls back to the last 3
   * refills' rate.
   */
  readonly burnForecast = computed(() =>
    expectedBurnForecast(this.records(), this.now(), {
      outdoor: this.currentOutdoorTemp(),
      daily: this.dailyTemperatures(),
    }),
  );

  /** Autonomy (days left) from stock ÷ consumption rate; bags-based. */
  readonly autonomyLastRecorded = computed<number | null>(() => {
    const k = this.kpis();
    const latest = this.latest();
    const rate =
      (latest ? this.bagsOf(latest) : null) ??
      (k.latestKgPerDay != null ? k.latestKgPerDay / this.KG_PER_BAG : null);
    return this.autonomyFrom(this.stockBagsOf(k), rate);
  });

  readonly autonomySeasonAverage = computed<number | null>(() => {
    const k = this.kpis();
    const rate =
      k.averageBagsPerDay ??
      (k.averageKgPerDay != null ? k.averageKgPerDay / this.KG_PER_BAG : null);
    return this.autonomyFrom(this.stockBagsOf(k), rate);
  });

  /** Autonomy (days left) from stock ÷ consumption rate over the last 7 days. */
  readonly autonomyLast7 = computed<number | null>(() =>
    this.autonomyFrom(
      this.stockBagsOf(this.kpis()),
      this.averageLast7Consumption(),
    ),
  );

  readonly latestConsumptionBagsPerDay = computed<number | null>(() =>
    latestConsumptionBagsPerDay(this.records(), this.kpis(), this.KG_PER_BAG),
  );

  readonly averageLast7Consumption = computed<number | null>(() =>
    averageRecentConsumption(this.records(), 7),
  );

  readonly runOutDate = computed(() => {
    this.now();
    return this.runOutDateFromDays(this.autonomyLast7());
  });
  readonly runOutDateLastRecorded = computed(() => {
    this.now();
    return this.runOutDateFromDays(this.autonomyLastRecorded());
  });
  readonly runOutDateSeasonAverage = computed(() => {
    this.now();
    return this.runOutDateFromDays(this.autonomySeasonAverage());
  });

  // ---- formatting / helpers used by templates and charts ----
  readonly t = (key: string) => this.i18n.t(key);

  locale(): string {
    return localeOf(this.i18n.lang());
  }

  num = (value: Num, digits = 1): string =>
    formatNumber(value, digits, this.locale());

  fmt = (value: Num, digits = 1, suffix = ''): string =>
    value === null || value === undefined
      ? '—'
      : `${this.num(value, digits)}${suffix}`;

  signed = (value: Num, digits = 1, suffix = ''): string =>
    formatSigned(value, digits, this.locale(), suffix);

  burner = (record: SeasonRecord): string =>
    [record.feed, record.pause, record.fan].filter(Boolean).join(' / ') || '—';

  bagsOf = (record: SeasonRecord): number | null => bagsOf(record);
  workOf = (record: SeasonRecord): number | null => workOf(record);
  indoorOf = (record: SeasonRecord): number | null => indoorOf(record);
  outdoorOf = (record: SeasonRecord): number | null => outdoorOf(record);
  normalise = (record: SeasonRecord, base: number, reference: number) =>
    normalise(record, base, reference);

  confidenceLabel(confidence: Confidence): string {
    return this.t(
      `confidence${confidence.charAt(0).toUpperCase()}${confidence.slice(1)}`,
    );
  }

  trendLabel(status: TrendStatus): string {
    return this.t(
      `efficiency${status.charAt(0).toUpperCase()}${status.slice(1)}`,
    );
  }

  rollingWindow(days: number): string {
    return this.t('rollingWindow').replace('{n}', String(days));
  }

  fmtDay(ts: number): string {
    return new Date(ts).toLocaleDateString(this.locale(), {
      day: 'numeric',
      month: 'short',
    });
  }

  fmtTime(ts: number): string {
    return new Date(ts).toLocaleTimeString(this.locale(), {
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  fmtSpan(ms: number): string {
    const h = Math.round(Math.abs(ms) / 3_600_000);
    const d = Math.floor(h / 24);
    return d
      ? `${d} ${this.t('unitDay')} ${h % 24} ${this.t('unitHour')}`
      : `${h} ${this.t('unitHour')}`;
  }

  fmtHours(ms: number): string {
    const h = Math.round(Math.abs(ms) / 3_600_000);
    return `${h} ${this.t('unitHour')}`;
  }

  runOutDateFromDays(days: Num): string {
    if (days === null || days === undefined || !Number.isFinite(Number(days))) {
      return '—';
    }
    return new Date(Date.now() + Number(days) * 86_400_000).toLocaleDateString(
      this.locale(),
      { day: 'numeric', month: 'short', year: 'numeric' },
    );
  }

  setLiveOutdoor(value: number | null): void {
    this.liveOutdoor.set(value);
  }

  setRefTemp(temp: number): void {
    this.refTemp.set(temp);
  }

  setRollingDays(days: number): void {
    this.rollingDays.set(days);
  }

  // ---- loading ----
  ensureSeasons(): void {
    if (this.seasonsRequested) return;
    this.loadSeasons();
  }

  ensureOverview(): void {
    if (this.overviewData() || this.overviewLoading()) return;
    this.loadOverview();
  }

  ensureNormalizedComparison(): void {
    if (this.normalizedRequested || this.normalizedLoading()) return;
    this.loadNormalizedComparison();
  }

  ensureDailyTemperatures(): void {
    if (this.temperaturesRequested || this.dailyTemperaturesLoading()) return;
    this.loadDailyTemperatures();
  }

  /** Compare tab: one bundled request instead of overview + N seasons + temps. */
  ensureCompare(): void {
    if (this.overviewLoading() || this.normalizedLoading()) return;
    if (
      this.overviewData() &&
      this.normalizedSeasons().length &&
      this.dailyTemperatures().length
    ) {
      return;
    }
    this.loadCompare();
  }

  refresh(view: Exclude<DashboardView, 'climate'>): void {
    this.api.clearSeasonCache();
    if (view === 'compare') {
      this.normalizedRequested = false;
      this.temperaturesRequested = false;
      this.loadCompare();
      return;
    }
    if (this.selectedSeason()) this.loadSeason(this.selectedSeason());
    else this.loadSeasons();
  }

  retrySeason(): void {
    this.api.clearSeasonCache(this.selectedSeason() || undefined);
    if (this.selectedSeason()) this.loadSeason(this.selectedSeason());
    else this.loadSeasons();
  }

  retryOverview(): void {
    this.api.clearSeasonCache();
    this.loadOverview();
  }

  retryNormalized(): void {
    this.api.clearSeasonCache();
    this.normalizedRequested = false;
    this.loadNormalizedComparison();
  }

  retryDailyTemperatures(): void {
    this.temperaturesRequested = false;
    this.loadDailyTemperatures();
  }

  retryCompare(): void {
    this.api.clearSeasonCache();
    this.normalizedRequested = false;
    this.temperaturesRequested = false;
    this.loadCompare();
  }

  onSeasonChange(event: Event): void {
    this.loadSeason((event.target as HTMLSelectElement).value);
  }

  private loadSeasons(): void {
    this.seasonsRequested = true;
    this.seasonLoading.set(true);
    this.seasonError.set('');
    this.sheets.set(this.getSheets());

    const seasons = this.sheets();
    if (!seasons.length) {
      this.seasonsRequested = false;
      this.fail(this.t('noSeasonTabs'), 'season');
      return;
    }

    this.loadSeason(seasons[0].name);
  }

  private loadSeason(name: string): void {
    this.selectedSeason.set(name);
    this.seasonLoading.set(true);
    this.seasonError.set('');
    this.seasonSub?.unsubscribe();
    this.seasonSub = this.api
      .season(name)
      .pipe(timeout(30_000), takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (data) => {
          this.seasonLoading.set(false);
          if (!data || data.error) {
            return this.fail(data?.error || this.t('serverNoData'), 'season');
          }
          this.seasonData.set({
            ...data,
            records: [...(data.records ?? [])].sort(
              (a, b) => a.timestamp - b.timestamp,
            ),
          });
          this.updatedAtTs.set(Date.now());
          this.lastSuccessAt.set(Date.now());
        },
        error: (error) => this.fail(error, 'season'),
      });
  }

  private loadOverview(): void {
    this.overviewLoading.set(true);
    this.overviewError.set('');
    this.overviewSub?.unsubscribe();
    this.overviewSub = this.api
      .overview()
      .pipe(timeout(30_000), takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (data) => {
          this.overviewLoading.set(false);
          if (!data || data.error) {
            return this.fail(
              data?.error || this.t('comparisonError'),
              'overview',
            );
          }
          this.overviewData.set(data);
          this.updatedAtTs.set(Date.now());
          this.lastSuccessAt.set(Date.now());
        },
        error: (error) => this.fail(error, 'overview'),
      });
  }

  private loadNormalizedComparison(): void {
    if (this.normalizedRequested || this.normalizedLoading()) return;
    this.normalizedRequested = true;
    this.normalizedLoading.set(true);
    this.normalizedError.set('');

    const names = (this.sheets().length ? this.sheets() : this.getSheets()).map(
      (season) => season.name,
    );

    this.loadNormalizedFor(names);
  }

  private loadNormalizedFor(names: string[]): void {
    this.normalizedSub?.unsubscribe();
    this.normalizedSub = forkJoin(
      names.map((name) =>
        this.api.season(name).pipe(
          timeout(30_000),
          map((data) =>
            data && !data.error && Array.isArray(data.records)
              ? {
                  name,
                  records: [...data.records].sort(
                    (a, b) => a.timestamp - b.timestamp,
                  ),
                }
              : null,
          ),
          catchError(() => of(null)),
        ),
      ),
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((results) => {
        this.normalizedLoading.set(false);
        const valid = results.filter(
          (result): result is { name: string; records: SeasonRecord[] } =>
            !!result && result.records.length > 0,
        );
        if (!valid.length) {
          this.normalizedError.set(this.t('normalizedNoData'));
          return;
        }
        this.normalizedSeasons.set(valid);
      });
  }

  private loadCompare(): void {
    this.overviewLoading.set(true);
    this.normalizedLoading.set(true);
    this.dailyTemperaturesLoading.set(true);
    this.overviewError.set('');
    this.normalizedError.set('');
    this.dailyTemperaturesError.set('');
    this.compareSub?.unsubscribe();

    const api$ = this.api.compare().pipe(
      timeout(30_000),
      map((data) => ({ data })),
      catchError((error) => of({ error })),
    );
    const local$ = this.api
      .localTemperatures()
      .pipe(catchError(() => of([] as DailyTemperature[])));

    this.compareSub = forkJoin({ api: api$, local: local$ })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(({ api, local }) => {
        this.overviewLoading.set(false);
        this.normalizedLoading.set(false);
        this.dailyTemperaturesLoading.set(false);
        const data = 'data' in api ? api.data : null;
        const requestError = 'error' in api ? api.error : null;
        if (requestError || !data || data.error || !data.overview) {
          const message =
            requestError ?? data?.error ?? this.t('comparisonError');
          this.fail(message, 'overview');
          this.fail(message, 'normalized');
          this.fail(message, 'temperatures');
          return;
        }
        this.normalizedRequested = true;
        this.temperaturesRequested = true;
        this.overviewData.set(data.overview);
        this.normalizedSeasons.set(
          (data.seasons ?? []).filter((season) => season.records?.length > 0),
        );
        this.dailyTemperatures.set(
          mergeDailyTemperatures(data.temperatures ?? [], local),
        );
        this.updatedAtTs.set(Date.now());
        this.lastSuccessAt.set(Date.now());
      });
  }

  private loadDailyTemperatures(): void {
    if (this.dailyTemperaturesLoading()) return;
    this.temperaturesRequested = true;
    this.dailyTemperaturesLoading.set(true);
    this.dailyTemperaturesError.set('');
    this.temperaturesSub?.unsubscribe();
    // The API is authoritative; the bundled CSV fills dates it lacks (older
    // seasons or unavailable sheet rows) and also covers a total API failure.
    const api$ = this.api.temperatures().pipe(
      timeout(30_000),
      map((data) => ({ data })),
      catchError((error) => of({ error })),
    );
    const local$ = this.api.localTemperatures().pipe(
      catchError(() => of([] as DailyTemperature[])),
    );
    this.temperaturesSub = forkJoin({ api: api$, local: local$ })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(({ api, local }) => {
        this.dailyTemperaturesLoading.set(false);
        const data = 'data' in api ? api.data : null;
        const requestError = 'error' in api ? api.error : null;
        if (
          requestError ||
          !data ||
          data.error ||
          !Array.isArray(data.temperatures)
        ) {
          if (local.length) {
            this.dailyTemperatures.set(local);
            this.dailyTemperaturesError.set('');
            return;
          }
          return this.fail(
            requestError ?? data?.error ?? this.t('serverNoData'),
            'temperatures',
          );
        }
        this.dailyTemperatures.set(
          mergeDailyTemperatures(data.temperatures, local),
        );
      });
  }

  private fail(
    error: unknown,
    target: 'season' | 'overview' | 'normalized' | 'temperatures',
  ): void {
    const message = this.describeError(error);
    if (target === 'season') {
      this.seasonLoading.set(false);
      this.seasonError.set(message);
    } else if (target === 'overview') {
      this.overviewLoading.set(false);
      this.overviewError.set(message);
    } else if (target === 'temperatures') {
      this.dailyTemperaturesLoading.set(false);
      this.dailyTemperaturesError.set(message);
    } else {
      this.normalizedLoading.set(false);
      this.normalizedError.set(message);
    }
  }

  private describeError(error: unknown): string {
    if (typeof error === 'string' && error.trim()) return error;
    const typed = error as { name?: string; status?: number } | null;
    if (typed?.name === 'TimeoutError') return this.t('timeoutError');
    if (typed?.status === 0) return this.t('networkError');
    if (typeof typed?.status === 'number' && typed.status >= 500) {
      return this.t('serverError');
    }
    return this.t('genericError');
  }

  private stockBagsOf(kpis: Partial<Kpis>): number | null {
    return stockBagsOf(kpis, this.KG_PER_BAG);
  }

  private autonomyFrom(stock: Num, rate: Num): number | null {
    return autonomyFrom(stock, rate);
  }

  /** Season tabs are derived from October–September years; no extra request. */
  private getSheets(): SeasonListItem[] {
    const now = new Date();
    const currentYear = now.getFullYear() - (now.getMonth() < 7 ? 1 : 0);
    const startYear = 2019;

    return Array.from(
      { length: currentYear - startYear + 1 },
      (_, index): SeasonListItem => {
        const year = currentYear - index;
        return {
          name: `${String(year).slice(-2)}-${String(year + 1).slice(-2)}`,
        };
      },
    );
  }
}
