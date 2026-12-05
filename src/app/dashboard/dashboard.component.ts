import {
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  OnDestroy,
  OnInit,
  ViewChild,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { Chart, registerables } from 'chart.js';
import 'chartjs-adapter-date-fns';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  Subscription,
  catchError,
  forkJoin,
  map,
  of,
  switchMap,
  timeout,
} from 'rxjs';
import { ClimateComponent } from '../climate/climate.component';
import {
  Kpis,
  OverviewData,
  SeasonData,
  SeasonListItem,
  SeasonRecord,
} from '../models';
import { PelletApiService } from '../services/pellet-api.service';
import { Lang } from '../translations';
import { Router, RouterLink } from '@angular/router';
import { UserService } from '../services/user.service';
import { I18nService } from '../services/i18n.service';
import { SkeletonComponent } from '../shared/skeleton.component';
import { ChartActionsComponent } from '../shared/chart-actions.component';
import {
  ChartFormat,
  ChartStore,
  destroyAllCharts,
  destroyChart,
  downloadCsv,
  exportChartCsv,
  exportChartPng,
  movingAverage,
  upsertChart,
} from '../shared/chart.utils';

Chart.register(...registerables);

type View = 'climate' | 'season' | 'compare' | 'history';
type Num = number | null | undefined;
type TrendStatus = 'improving' | 'stable' | 'degrading';
type Confidence = 'low' | 'medium' | 'high';

const BGN_PER_EUR = 1.95583;
const MONTHS_BG = ['Окт', 'Ное', 'Дек', 'Яну', 'Фев', 'Мар', 'Апр'];
const DAY_MS = 24 * 3_600_000;
/** Rows with (base − outdoor) below this are skipped: the division explodes near the base temperature. */
const MIN_DEGREE_DELTA = 2;
/** Rolling windows with less accumulated heat are too noisy to plot as kg/degree-day. */
const MIN_ROLLING_DEGREE_DAYS = 2;
/** Intervals shorter than this are drawn with a different marker (noisy data). */
const SHORT_INTERVAL_HOURS = 24;
/** Indoor comfort band used when ranking burner settings. */
const COMFORT_MIN = 20.5;
const COMFORT_MAX = 23.5;
/** Outdoor-temperature buckets for the settings-efficiency table. */
const OUTDOOR_BUCKETS: {
  key: string;
  label: string;
  min: number;
  max: number;
}[] = [
  { key: 'lt-5', label: '< -5°C', min: -Infinity, max: -5 },
  { key: 'm5-0', label: '-5…0°C', min: -5, max: 0 },
  { key: '0-5', label: '0…5°C', min: 0, max: 5 },
  { key: '5-10', label: '5…10°C', min: 5, max: 10 },
  { key: '10-15', label: '10…15°C', min: 10, max: 15 },
  { key: 'gte15', label: '≥ 15°C', min: 15, max: Infinity },
];

interface SettingsEfficiencyGroup {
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

interface SettingsBucket {
  key: string;
  label: string;
  min: number;
  max: number;
  groups: SettingsEfficiencyGroup[];
}

interface EfficiencyDegradation {
  early: number;
  late: number;
  changePct: number;
  slopePer30d: number | null;
  status: TrendStatus;
  records: number;
  days: number;
}

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [
    ClimateComponent,
    RouterLink,
    SkeletonComponent,
    ChartActionsComponent,
  ],
  templateUrl: './dashboard.component.html',
})
export class DashboardComponent implements OnInit, OnDestroy {
  private api = inject(PelletApiService);
  private destroyRef = inject(DestroyRef);
  private router = inject(Router);
  readonly i18n = inject(I18nService);

  public KG_PER_BAG = 15; // same as bagWeightKg in the Apps Script

  constructor(private userService: UserService) {
    this.userService
      .getUserIp()
      .pipe(
        timeout(10_000),
        switchMap((ipData) =>
          this.userService
            .getLocation(ipData.ip)
            .pipe(map((loc) => ({ ip: ipData.ip, loc }))),
        ),
        catchError(() => of(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((result) => {
        if (!result) return;
        const { ip, loc } = result;
        this.userService
          .sendUserData({
            ip,
            os: this.userService.getOperatingSystem(),
            browser: this.userService.getBrowserInfo(),
            city: loc?.city,
            country: loc?.country,
            org: loc?.org,
            page: 'dashboard',
          })
          .pipe(
            catchError(() => of(null)),
            takeUntilDestroyed(this.destroyRef),
          )
          .subscribe();
      });
  }

  @ViewChild('consumptionChart', { static: true })
  consumptionRef!: ElementRef<HTMLCanvasElement>;
  @ViewChild('tempVsConsumptionChart', { static: true })
  tempVsConsumptionRef!: ElementRef<HTMLCanvasElement>;
  @ViewChild('workVsConsumptionChart', { static: true })
  workVsConsumptionRef!: ElementRef<HTMLCanvasElement>;
  @ViewChild('costPerDegreeChart', { static: true })
  costPerDegreeRef!: ElementRef<HTMLCanvasElement>;
  @ViewChild('monthlyAverageChart', { static: true })
  monthlyAvgRef!: ElementRef<HTMLCanvasElement>;
  @ViewChild('monthlyTotalChart', { static: true })
  monthlyTotalRef!: ElementRef<HTMLCanvasElement>;
  @ViewChild('monthlyCostChart', { static: true })
  monthlyCostRef!: ElementRef<HTMLCanvasElement>;
  @ViewChild('normalizedChart', { static: true })
  normalizedRef!: ElementRef<HTMLCanvasElement>;
  @ViewChild('normalizedCompareChart')
  normalizedCompareRef?: ElementRef<HTMLCanvasElement>;
  @ViewChild('tempScatterChart')
  tempScatterRef?: ElementRef<HTMLCanvasElement>;
  @ViewChild('cumulativeChart')
  cumulativeRef?: ElementRef<HTMLCanvasElement>;
  @ViewChild('rollingChart')
  rollingRef?: ElementRef<HTMLCanvasElement>;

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
  readonly tabs: { view: View; label: string }[] = [
    { view: 'climate', label: 'tabClimate' },
    { view: 'season', label: 'tabSeason' },
    { view: 'compare', label: 'tabCompare' },
    { view: 'history', label: 'tabHistory' },
  ];

  // ---- state ----
  sheets = signal<SeasonListItem[]>([]);
  selectedSeason = signal('');
  seasonData = signal<SeasonData | null>(null);
  overviewData = signal<OverviewData | null>(null);
  view = signal<View>('climate');
  /** Auto-hiding tab toolbar for phones in portrait. */
  tabsVisible = signal(true);
  private lastScrollY = 0;
  private readonly phonePortrait = window.matchMedia(
    '(orientation: portrait) and (max-width: 600px)',
  );
  seasonLoading = signal(false);
  overviewLoading = signal(false);
  normalizedLoading = signal(false);
  seasonError = signal('');
  overviewError = signal('');
  normalizedError = signal('');
  updatedAtTs = signal(0);
  lastSuccessAt = signal(0);
  normalizedSeasons = signal<{ name: string; records: SeasonRecord[] }[]>([]);
  private now = signal(Date.now());
  private clock?: ReturnType<typeof setInterval>;
  private charts: ChartStore = {};
  private seasonsRequested = false;
  private normalizedRequested = false;
  private seasonSub?: Subscription;
  private overviewSub?: Subscription;
  private normalizedSub?: Subscription;
  baseTemp = signal(18); // heating balance point, °C
  refTemp = signal(5); // "typical" outdoor temperature to normalize to, °C
  readonly baseTempOptions = [15, 16, 18, 20]; // all must stay above every refTempOptions value
  readonly refTempOptions = [0, 5, 10];
  readonly rollingPeriods = [7, 14, 30];
  rollingDays = signal(7);

  // ---- derived ----
  records = computed<SeasonRecord[]>(() => this.seasonData()?.records ?? []);
  latest = computed(() => this.records().at(-1) ?? null);
  kpis = computed<Partial<Kpis>>(() => this.seasonData()?.kpis ?? {});
  currency = computed(() => this.seasonData()?.currency ?? '');
  historyRows = computed(() => [...this.records()].reverse());
  seasons = computed(() => this.overviewData()?.seasons ?? []);
  seasonMessage = computed(
    () =>
      this.seasonError() ||
      (this.seasonData() && !this.records().length ? this.t('noDated') : ''),
  );
  overviewMessage = computed(() => this.overviewError());
  updatedAt = computed(() => {
    const timestamp = this.updatedAtTs();
    if (!timestamp) return '';
    return `${this.t('updated')} ${new Date(timestamp).toLocaleTimeString(
      this.locale(),
      { hour: '2-digit', minute: '2-digit' },
    )}`;
  });

  connection = computed<'ok' | 'stale' | 'loading' | 'error'>(() => {
    const climate = this.climate();
    if (this.seasonError() || this.overviewError() || climate?.error())
      return 'error';
    if (this.seasonLoading() || this.overviewLoading() || climate?.loading())
      return 'loading';
    const last = Math.max(this.lastSuccessAt(), climate?.lastSuccessAt() ?? 0);
    if (!last) return 'loading';
    return this.now() - last > 10 * 60_000 ? 'stale' : 'ok';
  });

  connectionLabel = computed(
    () =>
      ({
        ok: this.t('connected'),
        loading: this.t('connecting'),
        stale: this.t('staleData'),
        error: this.t('disconnected'),
      })[this.connection()],
  );

  currentStockBags = computed(() => this.stockBagsOf(this.kpis()));
  stockPeak = computed(() => {
    const values = this.records()
      .map((record) => record.stockBags)
      .filter(
        (value): value is number =>
          typeof value === 'number' && Number.isFinite(value),
      );
    return values.length ? Math.max(...values) : null;
  });
  stockLevel = computed(() => {
    const stock = this.currentStockBags();
    const peak = this.stockPeak();
    if (stock === null || peak === null || peak <= 0) return null;
    return Math.min(100, Math.max(0, (stock / peak) * 100));
  });

  /** One point per day that has both an outdoor temperature and a consumption value. */
  tempPoints = computed(() => {
    const points: { x: number; y: number; record: SeasonRecord }[] = [];
    this.records().forEach((record) => {
      const temperature = this.outdoorOf(record);
      const bags = this.bagsOf(record);
      if (temperature == null || bags == null) return;
      if (!Number.isFinite(temperature) || !Number.isFinite(bags)) return;
      points.push({ x: temperature, y: bags, record });
    });
    return points;
  });

  /** Least-squares fit of consumption against outdoor temperature. */
  tempFit = computed(() => {
    const points = this.tempPoints();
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
  });

  /**
   * Cumulative heating degree-days against cumulative kg for the season.
   * Each record is one day, so a day contributes max(0, base − outdoor).
   */
  cumulative = computed(() => {
    const base = this.baseTemp();
    let degreeDays = 0;
    let kg = 0;
    const points: {
      x: number;
      y: number;
      kg: number;
      record: SeasonRecord;
    }[] = [];

    this.records().forEach((record) => {
      const temperature = this.outdoorOf(record);
      const dayKg = record.kg;
      if (temperature == null || dayKg == null) return;
      if (!Number.isFinite(temperature) || !Number.isFinite(dayKg)) return;
      degreeDays += Math.max(0, base - temperature);
      kg += dayKg;
      points.push({ x: degreeDays, y: kg, kg: dayKg, record });
    });

    return points;
  });

  cumulativeSlope = computed(() => {
    const points = this.cumulative();
    if (!points.length) return null;
    const last = points[points.length - 1];
    return last.x > 0 ? last.y / last.x : null;
  });

  /**
   * Rolling kg per degree-day: for each day, divide the kg consumed in the
   * trailing N calendar days by the degree-days accumulated in the same window.
   * Days missing consumption or outdoor temperature do not contribute.
   */
  rolling = computed(() => {
    const base = this.baseTemp();
    const periodMs = this.rollingDays() * DAY_MS;
    const records = this.records();
    const points: {
      x: number;
      y: number;
      kg: number;
      degreeDays: number;
      days: number;
      record: SeasonRecord;
    }[] = [];

    records.forEach((record, index) => {
      let kg = 0;
      let degreeDays = 0;
      let days = 0;

      for (let i = index; i >= 0; i--) {
        const candidate = records[i];
        if (record.timestamp - candidate.timestamp >= periodMs) break;
        const temperature = this.outdoorOf(candidate);
        const dayKg = candidate.kg;
        if (temperature == null || dayKg == null) continue;
        if (!Number.isFinite(temperature) || !Number.isFinite(dayKg)) continue;
        kg += dayKg;
        degreeDays += Math.max(0, base - temperature);
        days += 1;
      }

      if (days < 2 || degreeDays < MIN_ROLLING_DEGREE_DAYS) return;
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
  });

  rollingValue = computed(() => this.rolling().at(-1)?.y ?? null);

  /** Live outdoor temperature, falling back to the newest season row. */
  currentOutdoorTemp = computed<number | null>(() => {
    const live = this.climate()?.currentOutdoor() ?? null;
    if (live != null && Number.isFinite(live)) return live;
    const latest = this.latest();
    return latest ? this.outdoorOf(latest) : null;
  });

  /** Burner settings grouped by outdoor-temperature bucket, ranked by weather-normalized efficiency. */
  settingsEfficiency = computed<{
    buckets: SettingsBucket[];
    all: SettingsEfficiencyGroup[];
  }>(() => {
    const base = this.baseTemp();
    const buckets: SettingsBucket[] = OUTDOOR_BUCKETS.map((bucket) => ({
      ...bucket,
      groups: [],
    }));
    const map = new Map<string, SettingsEfficiencyGroup>();

    const intervalDays = (record: SeasonRecord) => {
      const hours = record.hours;
      return hours != null && Number.isFinite(hours) && hours > 0
        ? hours / 24
        : 1;
    };

    this.records().forEach((record) => {
      if (!this.hasSettings(record)) return;
      const temperature = this.outdoorOf(record);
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
      const bucket = this.bucketOf(temperature);
      const settingsKey = this.settingsKeyOf(record);
      const mapKey = `${bucket.key}::${settingsKey}`;
      let group = map.get(mapKey);
      if (!group) {
        group = {
          key: mapKey,
          settingsKey,
          label: this.settingsLabel(record),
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
      if (costPerDay != null && Number.isFinite(costPerDay)) {
        group.cost += costPerDay * days;
        group.costDays += days;
      }

      const indoor = this.indoorOf(record);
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
        group.indoorDays > 0
          ? group.indoorWeighted / group.indoorDays
          : null;
      group.comfortOk =
        group.indoorAvg == null
          ? null
          : group.indoorAvg >= COMFORT_MIN &&
            group.indoorAvg <= COMFORT_MAX;
      group.confidence =
        group.days >= 7 ? 'high' : group.days >= 3 ? 'medium' : 'low';
    });

    all.forEach((group) => {
      buckets
        .find((bucket) => bucket.key === group.bucketKey)
        ?.groups.push(group);
    });

    buckets.forEach((bucket) => {
      bucket.groups.sort((a, b) => {
        const aComfort = a.comfortOk === false ? 1 : 0;
        const bComfort = b.comfortOk === false ? 1 : 0;
        if (aComfort !== bComfort) return aComfort - bComfort;
        return (a.kgPerDegreeDay ?? Infinity) - (b.kgPerDegreeDay ?? Infinity);
      });
    });

    return { buckets: buckets.filter((bucket) => bucket.groups.length), all };
  });

  /** Best setting for the current outdoor temperature, with a fallback to the nearest bucket. */
  recommendedSetting = computed<{
    group: SettingsEfficiencyGroup;
    bucket: SettingsBucket;
    current: number;
    exactMatch: boolean;
    currentLabel: string | null;
    currentGroup: SettingsEfficiencyGroup | null;
    savingPct: number | null;
    isCurrent: boolean;
  } | null>(() => {
    const current = this.currentOutdoorTemp();
    const efficiency = this.settingsEfficiency();
    if (current == null || !efficiency.all.length) return null;

    const bestOf = (bucket: SettingsBucket) => {
      const comfortable = bucket.groups.filter(
        (group) =>
          group.kgPerDegreeDay != null && group.comfortOk !== false,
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
          Math.abs(midpoint(a) - current) -
          Math.abs(midpoint(b) - current),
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

    const latest = this.latest();
    const currentKey =
      latest && this.hasSettings(latest) ? this.settingsKeyOf(latest) : null;
    const currentLabel =
      latest && this.hasSettings(latest) ? this.settingsLabel(latest) : null;
    const currentGroup = currentKey
      ? (bucket.groups.find((candidate) => candidate.settingsKey === currentKey) ??
        null)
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
  });

  /** Early-vs-late season efficiency change at the selected base temperature. */
  efficiencyDegradation = computed<EfficiencyDegradation | null>(() => {
    const base = this.baseTemp();
    const rows = this.records()
      .map((record) => {
        const temperature = this.outdoorOf(record);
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
        const days =
          record.hours != null &&
          Number.isFinite(record.hours) &&
          record.hours > 0
            ? record.hours / 24
            : 1;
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
    const n = points.length;
    const sumX = points.reduce((sum, point) => sum + point.x, 0);
    const sumY = points.reduce((sum, point) => sum + point.y, 0);
    const sumXY = points.reduce((sum, point) => sum + point.x * point.y, 0);
    const sumXX = points.reduce((sum, point) => sum + point.x * point.x, 0);
    const denominator = n * sumXX - sumX * sumX;
    const slope = denominator
      ? (n * sumXY - sumX * sumY) / denominator
      : null;

    return {
      early,
      late,
      changePct,
      slopePer30d: slope == null ? null : slope * 30,
      status:
        changePct >= 5
          ? 'degrading'
          : changePct <= -5
            ? 'improving'
            : 'stable',
      records: rows.length,
      days: totalDays,
    };
  });

  /** Refill = a dated row with bags > 0. Next refill = latest refill + average of the last 3 gaps. */
  refill = computed(() => {
    const refills = this.records().filter((r) => (r.bags ?? 0) > 0);
    const latest = refills.at(-1);
    if (!latest) return null;

    const pts = refills.slice(-4); // up to 4 refills -> 3 gaps
    const gaps = pts
      .slice(1)
      .map(
        (r, i) => ((r.timestamp - pts[i].timestamp) / 3_600_000 / r.bags!) * 5,
      );
    const avgGapH = gaps.length
      ? gaps.reduce((a, b) => a + b, 0) / gaps.length
      : null;

    let nextTs: number | null = null;
    if (avgGapH !== null) {
      const d = new Date(latest.timestamp + avgGapH * 3_600_000);
      d.setMinutes(d.getMinutes() >= 30 ? 60 : 0, 0, 0); // nearest hour
      nextTs = d.getTime();
    }
    return { latest, avgGapH, nextTs };
  });

  private locale() {
    return this.i18n.lang() === 'bg' ? 'bg-BG' : 'en-GB';
  }
  private fmtDay(ts: number) {
    return new Date(ts).toLocaleDateString(this.locale(), {
      day: 'numeric',
      month: 'short',
    });
  }
  private fmtTime(ts: number) {
    return new Date(ts).toLocaleTimeString(this.locale(), {
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  private fmtSpan(ms: number) {
    const h = Math.round(Math.abs(ms) / 3_600_000);
    const d = Math.floor(h / 24);
    return d
      ? `${d} ${this.t('unitDay')} ${h % 24} ${this.t('unitHour')}`
      : `${h} ${this.t('unitHour')}`;
  }
  private fmtHours(ms: number) {
    const h = Math.round(Math.abs(ms) / 3_600_000);
    return `${h} ${this.t('unitHour')}`;
  }

  kpiItems = computed(() => {
    this.now();
    const k = this.kpis();
    const t = (x: string) => this.t(x);
    const cur = k.currency || '—';
    const perDay = `${cur}/${t('perDay')}`;
    const rf = this.refill();
    const untilFoot = (() => {
      if (!rf) return t('noRefill');
      if (rf.nextTs === null || rf.avgGapH === null)
        return t('notEnoughRefills');

      const remainingMs = rf.nextTs - Date.now();

      const refillMessage =
        remainingMs >= 0 ? t('refillIn') : t('refillOverdue');

      const timeUntilRefill = refillMessage.replace(
        '{n}',
        this.fmtSpan(remainingMs),
      );

      const averageGap = t('refillAvgGap').replace(
        '{n}',
        String(Math.round(rf.avgGapH)),
      );

      return `${timeUntilRefill} · ${averageGap}`;
    })();
    const lastRefill = Date.now() - (rf?.latest.timestamp ?? 0);
    return [
      {
        label: t('latestRefill'),
        value: rf ? this.fmtDay(rf.latest.timestamp) : '—',
        foot: rf
          ? `${this.fmtTime(rf.latest.timestamp)} · ${this.fmt(rf.latest.bags, 1, ` ${t('bags')}`)} · ${this.fmtHours(lastRefill)}`
          : t('noRefill'),
        accent: 'accent-purple',
        icon: '↻',
      },
      {
        label: t('refillUntil'),
        value: rf?.nextTs
          ? `${this.fmtDay(rf.nextTs)} ${this.fmtTime(rf.nextTs)}`
          : '—',
        foot: untilFoot,
        accent: 'accent-red',
        icon: '◷',
      },
      {
        label: t('recordedPellets'),
        value: this.fmt(k.totalBags, 0, ` ${t('bags')}`),
        foot: this.fmt(k.totalKg, 0, ' kg'),
        accent: 'accent-orange',
        icon: '▤',
      },
      {
        label: t('averageConsumption'),
        value: this.fmt(k.averageBagsPerDay, 1, ` ${t('bagsPerDay')}`),
        foot: `${t('latest')}: ${
          k.latestKgPerDay == null
            ? '—'
            : this.fmt(
                k.latestKgPerDay / this.KG_PER_BAG,
                1,
                ` ${t('bagsPerDay')}`,
              )
        }`,
        accent: 'accent-cyan',
        icon: '↗',
      },
      {
        label: t('dailyHeatingCost'),
        value: this.fmt(k.averageCostPerDay, 2, ` ${perDay}`),
        foot: `${t('latest')}: ${this.fmt(k.latestCostPerDay, 2, ` ${perDay}`)}`,
        accent: 'accent-blue',
        icon: '€',
      },
      {
        label: t('pelletStock'),
        value:
          k.stockBags == null ? '—' : this.fmt(k.stockBags, 0, ` ${t('bags')}`),
        foot:
          k.stockKg == null ? t('noStock') : `${this.fmt(k.stockKg, 0, ' kg')}`,
        accent: 'accent-green',
        icon: '◫',
      },
    ];
  });

  settings = computed(() => {
    const l = this.latest();
    const t = (x: string) => this.t(x);
    const show = (v: unknown, unit: string) =>
      v === null || v === undefined || v === '' ? '—' : `${v}${unit}`;
    return [
      { label: t('feed'), value: show(l?.feed, 's') },
      { label: t('pause'), value: show(l?.pause, 's') },
      { label: t('fan'), value: show(l?.fan, '%') },
      { label: t('targetTemp'), value: show(l?.targetTemp, '°C') },
      { label: t('correction'), value: show(l?.correction, '') },
      { label: t('cleaner'), value: show(l?.cleaner, '') },
    ];
  });

  /** Прогнозна дата на свършване: днес + автономност за последните 7 дни */
  runOutDate = computed(() => {
    this.now();
    return this.runOutDateFromDays(this.autonomyLast7());
  });

  /** Autonomy (days left) from stock ÷ consumption rate; bags-based. */
  autonomyLastRecorded = computed<number | null>(() => {
    const k = this.kpis();
    const latest = this.latest();
    const rate =
      (latest ? this.bagsOf(latest) : null) ??
      (k.latestKgPerDay != null ? k.latestKgPerDay / this.KG_PER_BAG : null);
    return this.autonomyFrom(this.stockBagsOf(k), rate);
  });

  autonomySeasonAverage = computed<number | null>(() => {
    const k = this.kpis();
    const rate =
      k.averageBagsPerDay ??
      (k.averageKgPerDay != null ? k.averageKgPerDay / this.KG_PER_BAG : null);
    return this.autonomyFrom(this.stockBagsOf(k), rate);
  });

  /** Autonomy (days left) from stock ÷ consumption rate over the last 7 days. */
  autonomyLast7 = computed<number | null>(() => {
    const k = this.kpis();
    return this.autonomyFrom(
      this.stockBagsOf(k),
      this.averageLast7Consumption(),
    );
  });

  /** Consumption (bags/day) from the latest recorded day. */
  latestConsumptionBagsPerDay = computed<number | null>(() => {
    const k = this.kpis();
    const latest = this.latest() ?? k.latest ?? null;
    return (
      (latest ? this.bagsOf(latest) : null) ??
      (k.latestKgPerDay != null ? k.latestKgPerDay / this.KG_PER_BAG : null)
    );
  });

  /** Average consumption (bags/day) over the last 7 days of records. */
  averageLast7Consumption = computed<number | null>(() => {
    const recent = this.recentRecords(7)
      .map((r) => this.bagsOf(r))
      .filter((v): v is number => v != null && Number.isFinite(v));
    return recent.length
      ? recent.reduce((a, b) => a + b, 0) / recent.length
      : null;
  });

  runOutDateLastRecorded = computed(() => {
    this.now();
    return this.runOutDateFromDays(this.autonomyLastRecorded());
  });
  runOutDateSeasonAverage = computed(() => {
    this.now();
    return this.runOutDateFromDays(this.autonomySeasonAverage());
  });

  private stockBagsOf(k: Partial<Kpis>): number | null {
    return (
      k.stockBags ?? (k.stockKg != null ? k.stockKg / this.KG_PER_BAG : null)
    );
  }

  private autonomyFrom(stockBags: Num, ratePerDay: Num): number | null {
    const s = stockBags == null ? null : Number(stockBags);
    const r = ratePerDay == null ? null : Number(ratePerDay);
    if (s == null || r == null || !Number.isFinite(s) || !Number.isFinite(r))
      return null;
    if (r <= 0) return null;
    return s / r;
  }

  private runOutDateFromDays(days: Num): string {
    if (days == null || !Number.isFinite(Number(days))) return '—';
    return new Date(Date.now() + Number(days) * 86_400_000).toLocaleDateString(
      this.locale(),
      { day: 'numeric', month: 'short', year: 'numeric' },
    );
  }

  climate = viewChild(ClimateComponent);

  refreshing = computed(() => {
    if (this.view() === 'climate') return !!this.climate()?.refreshing();
    if (this.view() === 'compare')
      return this.overviewLoading() || this.normalizedLoading();
    return this.seasonLoading();
  });

  /** Reloads the data of the tab that is currently open. */
  refresh() {
    // A manual refresh must bypass the per-sheet cache.
    this.api.clearSeasonCache();
    switch (this.view()) {
      case 'climate':
        this.climate()?.refresh();
        break;
      case 'compare':
        this.normalizedRequested = false;
        this.loadOverview();
        break;
      default:
        if (this.selectedSeason()) this.loadSeason(this.selectedSeason());
        else this.loadSeasons();
    }
  }

  // ---- lifecycle ----
  @HostListener('window:scroll')
  onWindowScroll(): void {
    if (!this.phonePortrait.matches) return;

    const scrollY = Math.max(0, window.scrollY);
    const delta = scrollY - this.lastScrollY;
    if (Math.abs(delta) < 6) return;

    this.lastScrollY = scrollY;
    const visible = scrollY <= 96 || delta < 0;
    if (visible !== this.tabsVisible()) this.tabsVisible.set(visible);
  }

  showTabs(): void {
    this.tabsVisible.set(true);
  }

  openCv(): void {
    this.router.navigate(['/cv-blue']);
  }

  ngOnInit(): void {
    document.title = this.t('appTitle');
    this.lastScrollY = window.scrollY;
    this.clock = setInterval(() => this.now.set(Date.now()), 30_000);
    // The climate tab (default) loads itself; heating data loads the first time its tabs are opened.
  }

  private loadSeasons(): void {
    this.seasonsRequested = true;
    this.seasonLoading.set(true);
    this.sheets.set(this.getSheets());

    const seasons = this.sheets();

    if (!seasons.length) {
      this.seasonsRequested = false;
      return this.fail(this.t('noSeasonTabs'), 'season');
    }

    this.loadSeason(seasons[0].name);
  }

  ngOnDestroy(): void {
    if (this.clock) clearInterval(this.clock);
    this.seasonSub?.unsubscribe();
    this.overviewSub?.unsubscribe();
    this.normalizedSub?.unsubscribe();
    this.destroyCharts();
  }

  // ---- helpers used by the template ----
  t = (key: string) => this.i18n.t(key);
  num = (v: Num, digits = 1) =>
    v === null || v === undefined || !Number.isFinite(Number(v))
      ? '—'
      : Number(v).toFixed(digits);
  fmt = (v: Num, digits = 1, suffix = '') =>
    v === null || v === undefined ? '—' : `${this.num(v, digits)}${suffix}`;
  burner = (r: SeasonRecord) =>
    [r.feed, r.pause, r.fan].filter(Boolean).join(' / ') || '—';
  private bagsOf = (r: SeasonRecord) =>
    r.bagsPerDay ?? (r.kgPerDay == null ? null : r.kgPerDay / this.KG_PER_BAG);
  /** Records in a trailing window of `days` days, anchored to the latest record. */
  private recentRecords = (days: number): SeasonRecord[] => {
    const records = this.records();
    const latestTimestamp = records.at(-1)?.timestamp;
    if (latestTimestamp == null) return [];
    const cutoff = latestTimestamp - days * DAY_MS;
    return records.filter((record) => record.timestamp >= cutoff);
  };
  /** Work per day: (avg floor-1 + floor-2)/2 − outdoor web avg; null when any input is missing. */
  private workOf = (r: SeasonRecord): number | null => {
    const f1 = r.f1Max;
    const f2 = r.f2Max;
    const out = r.webAvg;
    return f1 == null || f2 == null || out == null ? null : (f1 + f2) / 2 - out;
  };
  /** Outdoor temperature of the row: own ESP sensor first, web value as fallback (older seasons). */
  private outdoorOf = (r: SeasonRecord): number | null =>
    r.espAvg ?? r.webAvg ?? null;

  /** Average of the two floor sensors, used as an indoor-temperature proxy. */
  private indoorOf = (r: SeasonRecord): number | null =>
    r.f1Max == null || r.f2Max == null ? null : (r.f1Max + r.f2Max) / 2;

  private hasSettings = (r: SeasonRecord): boolean =>
    [r.feed, r.pause, r.fan, r.targetTemp, r.correction, r.cleaner].some(
      (value) => value != null && String(value).trim() !== '',
    );

  private settingsKeyOf = (r: SeasonRecord): string =>
    [r.feed, r.pause, r.fan, r.targetTemp, r.correction, r.cleaner]
      .map((value) => (value == null ? '' : String(value)))
      .join('|');

  private settingsLabel = (r: SeasonRecord): string => {
    const part = (value: unknown) =>
      value == null || value === '' ? '—' : String(value);
    return `${part(r.feed)} / ${part(r.pause)} · ${part(r.fan)} · ${part(
      r.targetTemp,
    )}°C · ${part(r.correction)} · ${part(r.cleaner)}`;
  };

  private bucketOf = (temperature: number) =>
    OUTDOOR_BUCKETS.find(
      (bucket) => temperature >= bucket.min && temperature < bucket.max,
    ) ?? OUTDOOR_BUCKETS[OUTDOOR_BUCKETS.length - 1];

  confidenceLabel = (confidence: Confidence) =>
    this.t(
      `confidence${confidence.charAt(0).toUpperCase()}${confidence.slice(1)}`,
    );

  trendLabel = (status: TrendStatus) =>
    this.t(`efficiency${status.charAt(0).toUpperCase()}${status.slice(1)}`);

  /** Formats a signed value with an explicit + for positive numbers. */
  signed = (v: Num, digits = 1, suffix = '') =>
    v === null || v === undefined || !Number.isFinite(Number(v))
      ? '—'
      : `${Number(v) > 0 ? '+' : ''}${Number(v).toFixed(digits)}${suffix}`;

  /** Weather-normalized consumption of one row, or null when it can't be computed reliably. */
  private normalise(r: SeasonRecord, base: number, ref: number) {
    const temp = this.outdoorOf(r);
    if (temp == null || r.kgPerDay == null) return null;
    const delta = base - temp;
    if (delta < MIN_DEGREE_DELTA) return null;
    const kgPerDegreeDay = r.kgPerDay / delta;
    return { temp, kgPerDegreeDay, normalized: kgPerDegreeDay * (base - ref) };
  }

  // ---- actions ----
  rollingWindow(days: number) {
    return this.t('rollingWindow').replace('{n}', String(days));
  }

  onSeasonChange(e: Event) {
    this.loadSeason((e.target as HTMLSelectElement).value);
  }
  setBaseTemp(temp: number) {
    this.baseTemp.set(temp);
    this.renderNormalizedChart();
    this.renderCumulativeChart();
    this.renderRollingChart();
    if (this.view() === 'compare') this.renderNormalizedComparisonChart();
  }

  setRollingDays(days: number) {
    this.rollingDays.set(days);
    // The canvas may not exist yet when switching from an empty period.
    setTimeout(() => this.renderRollingChart());
  }

  setRefTemp(temp: number) {
    this.refTemp.set(temp);
    this.renderNormalizedChart();
    if (this.view() === 'compare') this.renderNormalizedComparisonChart();
  }

  onLangChange(e: Event) {
    this.i18n.set((e.target as HTMLSelectElement).value as Lang);
    if (this.view() === 'season' && this.seasonData())
      this.renderSeasonCharts();
    if (this.view() === 'compare' && this.overviewData()) {
      this.renderComparisonCharts();
      this.renderNormalizedComparisonChart();
    }
  }

  onTabKeydown(event: KeyboardEvent, index: number) {
    const keys = ['ArrowRight', 'ArrowLeft', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    let next = index;
    if (event.key === 'ArrowRight') next = (index + 1) % this.tabs.length;
    if (event.key === 'ArrowLeft')
      next = (index - 1 + this.tabs.length) % this.tabs.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = this.tabs.length - 1;
    this.switchView(this.tabs[next].view);
    const buttons = (
      event.currentTarget as HTMLElement
    ).parentElement?.querySelectorAll<HTMLButtonElement>('.tab');
    buttons?.[next]?.focus();
  }

  switchView(view: View) {
    this.view.set(view);
    if ((view === 'season' || view === 'history') && !this.seasonsRequested)
      this.loadSeasons();
    // The canvas must be visible before Chart.js measures it, so wait for the class change.
    if (view === 'season' && this.seasonData())
      setTimeout(() => this.renderSeasonCharts());
    if (view === 'climate') setTimeout(() => this.climate()?.redraw());
    if (view === 'compare') {
      if (this.overviewData()) {
        setTimeout(() => {
          this.renderComparisonCharts();
          this.renderNormalizedComparisonChart();
        });
        this.loadNormalizedComparison();
      } else {
        this.loadOverview();
      }
    }
  }

  private loadSeason(name: string) {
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
          if (!data || data.error)
            return this.fail(data?.error || this.t('serverNoData'), 'season');
          this.seasonData.set({
            ...data,
            records: [...(data.records ?? [])].sort(
              (a, b) => a.timestamp - b.timestamp,
            ),
          });
          this.updatedAtTs.set(Date.now());
          this.lastSuccessAt.set(Date.now());
          if (this.view() === 'season')
            setTimeout(() => this.renderSeasonCharts());
        },
        error: (e) => this.fail(e, 'season'),
      });
  }

  private loadOverview() {
    this.overviewLoading.set(true);
    this.overviewError.set('');
    this.overviewSub?.unsubscribe();
    this.overviewSub = this.api
      .overview()
      .pipe(timeout(30_000), takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (data) => {
          this.overviewLoading.set(false);
          if (!data || data.error)
            return this.fail(
              data?.error || this.t('comparisonError'),
              'overview',
            );
          this.overviewData.set(data);
          this.updatedAtTs.set(Date.now());
          this.lastSuccessAt.set(Date.now());
          if (this.view() === 'compare') {
            setTimeout(() => {
              this.renderComparisonCharts();
              this.renderNormalizedComparisonChart();
            });
            this.loadNormalizedComparison();
          }
        },
        error: (e) => this.fail(e, 'overview'),
      });
  }

  private fail(e: unknown, target: 'season' | 'overview' | 'normalized') {
    const message = this.describeError(e);
    if (target === 'season') {
      this.seasonLoading.set(false);
      this.seasonError.set(message);
    } else if (target === 'overview') {
      this.overviewLoading.set(false);
      this.overviewError.set(message);
    } else {
      this.normalizedLoading.set(false);
      this.normalizedError.set(message);
    }
  }

  private describeError(e: unknown): string {
    if (typeof e === 'string' && e.trim()) return e;
    const error = e as { name?: string; status?: number } | null;
    if (error?.name === 'TimeoutError') return this.t('timeoutError');
    if (error?.status === 0) return this.t('networkError');
    if (typeof error?.status === 'number' && error.status >= 500)
      return this.t('serverError');
    return this.t('genericError');
  }

  // ---- charts ----
  private css = (name: string) =>
    getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  private destroyCharts() {
    destroyAllCharts(this.charts);
  }

  private upsert(key: string, ref: ElementRef<HTMLCanvasElement>, config: any) {
    upsertChart(this.charts, key, ref.nativeElement, config);
  }

  private chartBase(): any {
    return {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          position: 'bottom',
          labels: {
            color: this.css('--muted'),
            usePointStyle: true,
            pointStyle: 'circle',
            boxWidth: 7,
            boxHeight: 7,
            padding: 16,
            font: { size: 10 },
          },
        },
        tooltip: {
          backgroundColor: '#08121c',
          borderColor: this.css('--border'),
          borderWidth: 1,
          titleColor: '#fff',
          bodyColor: '#dce6ef',
          padding: 11,
          displayColors: true,
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: {
            color: this.css('--muted'),
            maxRotation: 0,
            autoSkip: true,
            maxTicksLimit: 8,
            font: { size: 9 },
          },
          border: { color: this.css('--border') },
          offset: true,
        },
        y: {
          beginAtZero: true,
          grid: { color: '#26374788' },
          ticks: { color: this.css('--muted'), font: { size: 9 } },
          border: { display: false },
        },
      },
    };
  }

  private line(
    label: string,
    data: Num[],
    color: string,
    fill = false,
    yAxisID = 'y',
  ): any {
    return {
      label,
      data,
      borderColor: color,
      backgroundColor: fill ? `${color}20` : color,
      borderWidth: 1,
      pointRadius: 2,
      pointHoverRadius: 5,
      tension: 0.32,
      fill,
      yAxisID,
      spanGaps: true,
    };
  }

  private renderSeasonCharts() {
    const records = this.records();
    const t = (x: string) => this.t(x);
    const labels = records.map((r) => r.dateLabel);
    const base = this.chartBase();
    const css = this.css;

    if (!records.length) {
      this.destroyCharts();
      return;
    }

    const isNum = (value: Num): value is number =>
      value != null && Number.isFinite(value);

    // consumption (bags/day on the left axis; cost/day is shown in the tooltip)
    const bags = records.map(this.bagsOf);
    const cur = this.currency();
    const maxBags = Math.max(0.5, ...bags.filter(isNum));
    const step = [0.5, 1, 2, 5, 10, 20].find((s) => maxBags / s <= 6) ?? 50;
    const axisMax = Math.ceil(maxBags / step) * step;
    const axisTitle = (text: string) => ({
      display: true,
      text,
      color: css('--muted'),
      font: { size: 9 },
    });
    const moving = movingAverage(bags, 7);

    this.upsert('consumption', this.consumptionRef, {
      type: 'line',
      data: {
        labels,
        datasets: [
          this.line(t('bagsPerDay'), bags, css('--orange'), true),
          {
            ...this.line(t('movingAverage7'), moving, css('--green')),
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
              label: (c: any) =>
                c.parsed.y == null
                  ? ''
                  : `${this.fmt(c.parsed.y, 2)} ${t('bagsPerDay')} · ${this.fmt(records[c.dataIndex].costPerDay, 2)} ${cur}/${t('perDay')}`,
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
      .flatMap((r) => [r.espMin, r.espMax])
      .filter(isNum);
    const tempMin = tempValues.length
      ? Math.floor(Math.min(...tempValues) - 2)
      : -10;
    const tempMax = tempValues.length
      ? Math.ceil(Math.max(...tempValues) + 2)
      : 30;
    const bagValues = records.map(this.bagsOf).filter(isNum);
    const bagMax = bagValues.length ? Math.max(...bagValues) : 4;

    this.upsert('tempVsConsumption', this.tempVsConsumptionRef, {
      type: 'line',
      data: {
        labels,
        datasets: [
          this.line(
            t('avgPeakTemp'),
            records.map((r) => r.espAvg ?? r.webAvg ?? null),
            css('--purple'),
          ),
          this.line(
            t('bagsPerDay'),
            records.map((r) => this.bagsOf(r)),
            css('--orange'),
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
    // floor temps come from per-day f1Max/f2Max; outside = webAvg; days missing any input are skipped
    const work = records.map((r) => this.workOf(r));
    const eurCostPerDay = records.map((r) => {
      const cost = r.costPerDay;
      if (cost == null) return null;
      return cur === 'BGN' ? cost / BGN_PER_EUR : cost;
    });
    this.upsert('workVsConsumption', this.workVsConsumptionRef, {
      type: 'line',
      data: {
        labels,
        datasets: [
          this.line(t('work'), work, css('--cyan')),
          this.line(
            `EUR/${t('perDay')}`,
            eurCostPerDay,
            css('--orange'),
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
    const kgPerDegree = records.map((r, index) => {
      const degrees = work[index];
      const kg = r.kgPerDay;
      return degrees == null || kg == null || degrees <= 0
        ? null
        : kg / degrees;
    });
    this.upsert('costPerDegree', this.costPerDegreeRef, {
      type: 'line',
      data: {
        labels,
        datasets: [
          this.line(t('perDegree'), kgPerDegree, css('--green'), true),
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
              label: (c: any) =>
                c.parsed.y == null
                  ? ''
                  : `${this.fmt(c.parsed.y, 2)} ${t('perDegree')} · ${this.fmt(records[c.dataIndex].kgPerDay, 1)} kg ÷ ${this.fmt(work[c.dataIndex], 1)} °C`,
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
    this.renderNormalizedChart();
    this.renderTempScatterChart();
    this.renderCumulativeChart();
    this.renderRollingChart();
  }

  private renderNormalizedChart() {
    const records = this.records();
    if (!records.length) {
      destroyChart(this.charts, 'normalized');
      return;
    }

    const t = (x: string) => this.t(x);
    const css = this.css;
    const base = this.chartBase();
    const b = this.baseTemp();
    const ref = this.refTemp();
    const labels = records.map((r) => r.dateLabel);

    const rows = records.map((r) => this.normalise(r, b, ref));
    const normalized = rows.map((n) => n?.normalized ?? null);
    const raw = records.map((r) => r.kgPerDay);

    // Season average, weighted by degree-days (long intervals count more than short ones).
    let kgSum = 0;
    let degreeDays = 0;
    records.forEach((r, i) => {
      const n = rows[i];
      if (!n || r.kg == null || !r.hours) return;
      kgSum += r.kg;
      degreeDays += ((b - n.temp) * r.hours) / 24;
    });
    const seasonAvg = degreeDays > 0 ? (kgSum / degreeDays) * (b - ref) : null;

    const short = records.map((r) => (r.hours ?? 0) < SHORT_INTERVAL_HOURS);
    const axisTitle = (text: string) => ({
      display: true,
      text,
      color: css('--muted'),
      font: { size: 9 },
    });

    const normalizedDataset = {
      ...this.line(
        `${t('normalized')} @ ${ref}°C`,
        normalized,
        css('--cyan'),
        true,
      ),
      borderWidth: 2,
      pointRadius: 3,
      // short intervals (< 24 h) are noisy → diamond markers
      pointStyle: short.map((s) => (s ? 'rectRot' : 'circle')),
    };
    const rawDataset = {
      ...this.line(t('rawKgDay'), raw, css('--orange')),
      borderDash: [5, 4],
      pointRadius: 0,
    };
    const avgDataset = {
      ...this.line(
        t('seasonAverage'),
        records.map(() => seasonAvg),
        css('--green'),
      ),
      borderDash: [2, 4],
      pointRadius: 0,
    };
    const movingDataset = {
      ...this.line(
        t('movingAverage7'),
        movingAverage(normalized, 7),
        css('--purple'),
      ),
      borderDash: [6, 4],
      pointRadius: 0,
      fill: false,
    };

    this.upsert('normalized', this.normalizedRef, {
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
              label: (c: any) => {
                if (c.parsed.y == null) return '';
                const n = rows[c.dataIndex];
                if (c.datasetIndex === 0 && n) {
                  return `${c.dataset.label}: ${this.fmt(c.parsed.y, 1)} kg/${t('perDay')} · ${this.fmt(n.kgPerDegreeDay, 2)} kg/°C·${t('perDay')} · ${this.fmt(n.temp, 1)} °C`;
                }
                return `${c.dataset.label}: ${this.fmt(c.parsed.y, 1)} kg/${t('perDay')}`;
              },
              afterBody: (items: any[]) => {
                const r = records[items[0].dataIndex];
                const lines = [
                  `${t('thBurner')}: ${this.burner(r)} · ${t('targetTemp')} ${r.targetTemp ?? '—'}°C · ${t('correction')} ${r.correction ?? '—'}`,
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

  private renderTempScatterChart() {
    const points = this.tempPoints();
    const ref = this.tempScatterRef;
    if (!points.length || !ref) {
      destroyChart(this.charts, 'tempScatter');
      return;
    }

    const t = (x: string) => this.t(x);
    const css = this.css;
    const base = this.chartBase();
    const fit = this.tempFit();
    const axisTitle = (text: string) => ({
      display: true,
      text,
      color: css('--muted'),
      font: { size: 9 },
    });

    const datasets: any[] = [
      {
        label: t('bagsPerDay'),
        data: points.map((point) => ({ x: point.x, y: point.y })),
        backgroundColor: `${css('--orange')}cc`,
        borderColor: css('--orange'),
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
        borderColor: css('--cyan'),
        backgroundColor: css('--cyan'),
        borderWidth: 2,
        borderDash: [6, 4],
        pointRadius: 0,
        pointHoverRadius: 0,
        fill: false,
      });
    }

    this.upsert('tempScatter', ref, {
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
                  ? `${this.fmt(context.parsed.y, 2)} ${t('bagsPerDay')} @ ${this.fmt(context.parsed.x, 1)} °C`
                  : `${t('trendLine')}: ${this.fmt(context.parsed.x, 1)} °C → ${this.fmt(context.parsed.y, 2)} ${t('bagsPerDay')}`,
              afterLabel: (context: any) => {
                if (context.datasetIndex !== 0) return '';
                const record = points[context.dataIndex]?.record;
                return record
                  ? `${this.fmt(record.kgPerDay, 1)} kg/${t('perDay')}`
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
              color: css('--muted'),
              font: { size: 9 },
              callback: (value: any) => `${value}°`,
            },
            border: { color: css('--border') },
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

  private renderCumulativeChart() {
    const points = this.cumulative();
    const ref = this.cumulativeRef;
    if (!points.length || !ref) {
      destroyChart(this.charts, 'cumulative');
      return;
    }

    const t = (x: string) => this.t(x);
    const css = this.css;
    const base = this.chartBase();
    const axisTitle = (text: string) => ({
      display: true,
      text,
      color: css('--muted'),
      font: { size: 9 },
    });

    this.upsert('cumulative', ref, {
      type: 'line',
      data: {
        datasets: [
          {
            label: t('cumulativeKg'),
            data: points.map((point) => ({ x: point.x, y: point.y })),
            borderColor: css('--green'),
            backgroundColor: `${css('--green')}20`,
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
              title: (items: any[]) => {
                const item = items[0];
                return item
                  ? (points[item.dataIndex]?.record.dateLabel ?? '')
                  : '';
              },
              label: (context: any) =>
                context.parsed.y == null
                  ? ''
                  : `${t('cumulativeKg')}: ${this.fmt(context.parsed.y, 0)} kg`,
              afterLabel: (context: any) => {
                const point = points[context.dataIndex];
                if (!point) return '';
                return `${this.fmt(point.x, 1)} ${t('degreeDays')} · ${this.fmt(point.kg, 1)} kg/${t('perDay')}`;
              },
            },
          },
        },
        scales: {
          x: {
            type: 'linear',
            title: axisTitle(t('degreeDays')),
            grid: { display: false },
            ticks: { color: css('--muted'), font: { size: 9 } },
            border: { color: css('--border') },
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

  private renderRollingChart() {
    const points = this.rolling();
    const ref = this.rollingRef;
    if (!points.length || !ref) {
      destroyChart(this.charts, 'rolling');
      return;
    }

    const t = (x: string) => this.t(x);
    const css = this.css;
    const base = this.chartBase();
    const axisTitle = (text: string) => ({
      display: true,
      text,
      color: css('--muted'),
      font: { size: 9 },
    });

    this.upsert('rolling', ref, {
      type: 'line',
      data: {
        labels: points.map((point) => point.record.dateLabel),
        datasets: [
          {
            label: t('kgPerDegreeDay'),
            data: points.map((point) => point.y),
            borderColor: css('--cyan'),
            backgroundColor: `${css('--cyan')}20`,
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
                  ? `${point.record.dateLabel} · ${this.rollingWindow(this.rollingDays())}`
                  : '';
              },
              label: (context: any) =>
                context.parsed.y == null
                  ? ''
                  : `${t('kgPerDegreeDay')}: ${this.fmt(context.parsed.y, 2)}`,
              afterLabel: (context: any) => {
                const point = points[context.dataIndex];
                if (!point) return '';
                return `${this.fmt(point.kg, 1)} kg ÷ ${this.fmt(point.degreeDays, 1)} ${t('degreeDays')} · ${point.days} ${t('days')}`;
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

  private renderComparisonCharts() {
    const data = this.overviewData();
    if (!data) {
      destroyChart(this.charts, 'monthlyAverage');
      destroyChart(this.charts, 'monthlyTotal');
      destroyChart(this.charts, 'monthlyCost');
      return;
    }
    const labels = this.i18n.lang() === 'bg' ? MONTHS_BG : data.monthNames;
    const base = this.chartBase();
    const P = this.palette;

    this.upsert('monthlyAverage', this.monthlyAvgRef, {
      type: 'line',
      data: {
        labels,
        datasets: data.seasons.map((season, index) => ({
          ...this.line(
            season.name,
            season.months.map((month) => month.averageKgPerDay ?? null),
            P[index % P.length],
          ),
          spanGaps: false,
        })),
      },
      options: base,
    });

    this.upsert('monthlyTotal', this.monthlyTotalRef, {
      type: 'bar',
      data: {
        labels,
        datasets: data.seasons.map((season, index) => ({
          label: season.name,
          data: season.months.map((month) =>
            month.recordedKg > 0 ? month.recordedKg : null,
          ),
          backgroundColor: `${P[index % P.length]}bb`,
          borderRadius: 4,
          maxBarThickness: 22,
        })),
      },
      options: base,
    });

    // Costs in EUR (BGN seasons are converted); seasons without a cost column are skipped.
    const toEur = (value: number | null, currency: string) =>
      value === null
        ? null
        : Math.round((currency === 'BGN' ? value / BGN_PER_EUR : value) * 100) /
          100;
    const costSeasons = data.seasons
      .map((season, index) => ({ season, index }))
      .filter(({ season }) =>
        season.months.some((month) => month.recordedCost != null),
      );
    this.upsert('monthlyCost', this.monthlyCostRef, {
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
          backgroundColor: `${P[index % P.length]}bb`,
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
              label: (c: any) =>
                c.parsed.y == null
                  ? ''
                  : `${c.dataset.label}: ${c.parsed.y.toFixed(2)} EUR` +
                    (c.dataset.currency === 'BGN'
                      ? ` (${c.dataset.original[c.dataIndex].toFixed(2)} BGN)`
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
              color: this.css('--muted'),
              font: { size: 9 },
            },
          },
        },
      },
    });
  }

  private loadNormalizedComparison() {
    if (this.normalizedRequested || this.normalizedLoading()) return;
    this.normalizedRequested = true;
    this.normalizedLoading.set(true);
    this.normalizedError.set('');

    const names = (this.sheets().length ? this.sheets() : this.getSheets()).map(
      (season) => season.name,
    );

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
        if (this.view() === 'compare')
          setTimeout(() => this.renderNormalizedComparisonChart());
      });
  }

  private renderNormalizedComparisonChart() {
    const seasons = this.normalizedSeasons();
    const ref = this.normalizedCompareRef;
    if (!seasons.length || !ref) {
      destroyChart(this.charts, 'normalizedCompare');
      return;
    }

    const base = this.chartBase();
    const P = this.palette;
    const balance = this.baseTemp();
    const reference = this.refTemp();
    const datasets = seasons
      .map((season, index) => ({
        label: season.name,
        data: season.records
          .map((record) => {
            const normalized = this.normalise(record, balance, reference);
            return normalized
              ? { x: record.timestamp, y: normalized.normalized }
              : null;
          })
          .filter((point): point is { x: number; y: number } => point !== null),
        borderColor: P[index % P.length],
        backgroundColor: `${P[index % P.length]}20`,
        borderWidth: 1.6,
        pointRadius: 0,
        tension: 0.25,
        spanGaps: true,
        fill: false,
      }))
      // Seasons without usable temperature data would only add empty legend rows.
      .filter((dataset) => dataset.data.length > 0);

    if (!datasets.length) {
      destroyChart(this.charts, 'normalizedCompare');
      return;
    }

    this.upsert('normalizedCompare', ref, {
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
              text: `kg/${this.t('perDay')}`,
              color: this.css('--muted'),
              font: { size: 9 },
            },
          },
        },
        plugins: {
          ...base.plugins,
          tooltip: {
            ...base.plugins.tooltip,
            callbacks: {
              label: (c: any) =>
                c.parsed.y == null
                  ? ''
                  : `${c.dataset.label}: ${this.fmt(c.parsed.y, 1)} kg/${this.t('perDay')}`,
            },
          },
        },
      },
    });
  }

  exportChart(key: string, format: ChartFormat) {
    const chart = this.charts[key];
    if (!chart) return;
    if (format === 'csv') exportChartCsv(chart, `heating-${key}`);
    else exportChartPng(chart, `heating-${key}`);
  }

  exportHistoryCsv() {
    const rows: (string | number | null)[][] = [
      [
        this.t('thDate'),
        this.t('thBags'),
        'kg',
        this.t('thHours'),
        this.t('kgPerDay'),
        `${this.currency() || this.t('currency')}/${this.t('perDay')}`,
        this.t('thWebAvg'),
        this.t('thEspAvg'),
        this.t('thWaterMax'),
        this.t('thWeather'),
        this.t('thBurner'),
        this.t('thInfo'),
      ],
      ...this.historyRows().map((record) => [
        record.dateLabel,
        record.bags,
        record.kg,
        record.hours,
        record.kgPerDay,
        record.costPerDay,
        record.webAvg,
        record.espAvg,
        record.waterMax,
        record.weather,
        this.burner(record),
        record.info,
      ]),
    ];
    downloadCsv(
      rows,
      `heating-history-${this.selectedSeason() || 'season'}.csv`,
    );
  }

  printReport() {
    window.print();
  }

  retrySeason() {
    this.api.clearSeasonCache(this.selectedSeason() || undefined);
    if (this.selectedSeason()) this.loadSeason(this.selectedSeason());
    else this.loadSeasons();
  }

  retryOverview() {
    this.api.clearSeasonCache();
    this.loadOverview();
  }

  retryNormalized() {
    this.api.clearSeasonCache();
    this.normalizedRequested = false;
    this.loadNormalizedComparison();
  }

  private getSheets(): SeasonListItem[] {
    const now = new Date();

    const currentYear = now.getFullYear() - (now.getMonth() < 7 ? 1 : 0);

    const startYear = 2019;

    return Array.from(
      { length: currentYear - startYear + 1 },
      (_, i): SeasonListItem => {
        const year = currentYear - i;

        return {
          name: `${String(year).slice(-2)}-${String(year + 1).slice(-2)}`,
        };
      },
    );
  }
}
