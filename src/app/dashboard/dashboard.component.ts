import {
  Component,
  ElementRef,
  OnDestroy,
  OnInit,
  ViewChild,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { Chart, registerables } from 'chart.js';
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
import { LoadingComponent } from '../loading/loading.component';
import { RouterLink } from '@angular/router';
import { UserService } from '../services/user.service';
import { I18nService } from '../services/i18n.service';

Chart.register(...registerables);

type View = 'climate' | 'season' | 'compare' | 'history';
type Num = number | null | undefined;

const BGN_PER_EUR = 1.95583;
const KG_PER_BAG = 15; // same as bagWeightKg in the Apps Script
const MONTHS_BG = ['Окт', 'Ное', 'Дек', 'Яну', 'Фев', 'Мар', 'Апр'];
/** Rows with (base − outdoor) below this are skipped: the division explodes near the base temperature. */
const MIN_DEGREE_DELTA = 2;
/** Intervals shorter than this are drawn with a different marker (noisy data). */
const SHORT_INTERVAL_HOURS = 24;

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [LoadingComponent, ClimateComponent, LoadingComponent, RouterLink],
  templateUrl: './dashboard.component.html',
})
export class DashboardComponent implements OnInit, OnDestroy {
  private api = inject(PelletApiService);
  readonly i18n = inject(I18nService);

  constructor(private userService: UserService) {
    this.userService.getUserIp().subscribe((ipData) => {
      this.userService.getLocation(ipData.ip).subscribe((loc) => {
        const userData = {
          ip: ipData.ip,
          os: this.userService.getOperatingSystem(),
          browser: this.userService.getBrowserInfo(),
          city: loc.city,
          country: loc.country,
          org: loc.org,
          page: 'dashboard',
        };

        this.userService.sendUserData(userData).subscribe({
          next: () => console.debug(userData.ip),
          error: () => console.error('Error'),
        });
      });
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
  loading = signal(false);
  error = signal('');
  updatedAt = signal('');
  private charts: Record<string, Chart | undefined> = {};
  private seasonsRequested = false;
  baseTemp = signal(18); // heating balance point, °C
  refTemp = signal(5); // "typical" outdoor temperature to normalize to, °C
  readonly baseTempOptions = [15, 16, 18, 20]; // all must stay above every refTempOptions value
  readonly refTempOptions = [0, 5, 10];

  // ---- derived ----
  records = computed<SeasonRecord[]>(() => this.seasonData()?.records ?? []);
  latest = computed(() => this.records().at(-1) ?? null);
  kpis = computed<Partial<Kpis>>(() => this.seasonData()?.kpis ?? {});
  currency = computed(() => this.seasonData()?.currency ?? '');
  historyRows = computed(() => [...this.records()].reverse());
  seasons = computed(() => this.overviewData()?.seasons ?? []);
  message = computed(
    () =>
      this.error() ||
      (this.seasonData() && !this.records().length ? this.t('noDated') : ''),
  );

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
    const k = this.kpis();
    const t = (x: string) => this.t(x);
    const cur = k.currency || '—';
    const perDay = `${cur}/${t('perDay')}`;
    const rf = this.refill();
    const untilFoot = (() => {
      if (!rf || rf.nextTs === null) {
        return t('noRefill');
      }

      const remainingMs = rf.nextTs - Date.now();

      const refillMessage =
        remainingMs >= 0 ? t('refillIn') : t('refillOverdue');

      const timeUntilRefill = refillMessage.replace(
        '{n}',
        this.fmtSpan(remainingMs),
      );

      const averageGap = t('refillAvgGap').replace(
        '{n}',
        String(Math.round(rf.avgGapH!)),
      );

      return `${timeUntilRefill} · ${averageGap}`;
    })();
    const lastRefill = Date.now() - (rf?.latest.timestamp ?? 0);
    return [
      {
        label: t('latestRefill'),
        value: rf ? this.fmtDay(rf.latest.timestamp) : '—',
        foot: rf
          ? `${this.fmtTime(rf.latest.timestamp)} · ${this.fmt(rf.latest.bags, 0, ` ${t('bags')}`)} · ${this.fmtHours(lastRefill)}`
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
        foot: `${t('latest')}: ${this.fmt(k.latestKgPerDay! / KG_PER_BAG, 1, ` ${t('bagsPerDay')}`)}`,
        accent: 'accent-cyan',
        icon: '↗',
      },
      {
        label: t('dailyHeatingCost'),
        value: this.fmt(k.latestCostPerDay, 2, ` ${perDay}`),
        foot: `${t('seasonAverage')}: ${this.fmt(k.averageCostPerDay, 2, ` ${perDay}`)}`,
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

  /** Прогнозна дата на свършване: днес + estimatedDaysRemaining */
  runOutDate = computed(() =>
    this.runOutDateFromDays(this.kpis().estimatedDaysRemaining ?? null),
  );

  /** Autonomy (days left) from stock ÷ consumption rate; bags-based. */
  autonomyLastRecorded = computed<number | null>(() => {
    const k = this.kpis();
    const latest = this.latest();
    const rate =
      (latest ? this.bagsOf(latest) : null) ??
      (k.latestKgPerDay != null ? k.latestKgPerDay / KG_PER_BAG : null);
    return this.autonomyFrom(this.stockBagsOf(k), rate);
  });

  autonomySeasonAverage = computed<number | null>(() => {
    const k = this.kpis();
    const rate =
      k.averageBagsPerDay ??
      (k.averageKgPerDay != null ? k.averageKgPerDay / KG_PER_BAG : null);
    return this.autonomyFrom(this.stockBagsOf(k), rate);
  });

  /** Consumption (bags/day) from the latest recorded day. */
  latestConsumptionBagsPerDay = computed<number | null>(() => {
    const k = this.kpis();
    const latest = this.latest() ?? k.latest ?? null;
    return (
      (latest ? this.bagsOf(latest) : null) ??
      (k.latestKgPerDay != null ? k.latestKgPerDay / KG_PER_BAG : null)
    );
  });

  /** Average consumption (bags/day) over the last 3 dated records. */
  averageLast3Consumption = computed<number | null>(() => {
    const recent = this.records()
      .slice(-3)
      .map((r) => this.bagsOf(r))
      .filter((v): v is number => v != null && Number.isFinite(v));
    return recent.length
      ? recent.reduce((a, b) => a + b, 0) / recent.length
      : null;
  });

  runOutDateLastRecorded = computed(() =>
    this.runOutDateFromDays(this.autonomyLastRecorded()),
  );
  runOutDateSeasonAverage = computed(() =>
    this.runOutDateFromDays(this.autonomySeasonAverage()),
  );

  private stockBagsOf(k: Partial<Kpis>): number | null {
    return k.stockBags ?? (k.stockKg != null ? k.stockKg / KG_PER_BAG : null);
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

  refreshing = computed(() =>
    this.view() === 'climate' ? !!this.climate()?.refreshing() : this.loading(),
  );

  /** Reloads the data of the tab that is currently open. */
  refresh() {
    switch (this.view()) {
      case 'climate':
        this.climate()?.refresh();
        break;
      case 'compare':
        this.loadOverview();
        break;
      default:
        if (this.selectedSeason()) this.loadSeason(this.selectedSeason());
        else this.loadSeasons();
    }
  }

  // ---- lifecycle ----
  ngOnInit(): void {
    document.title = this.t('appTitle');
    // The climate tab (default) loads itself; heating data loads the first time its tabs are opened.
  }

  private loadSeasons(): void {
    this.seasonsRequested = true;
    this.loading.set(true);
    this.sheets.set(this.getSheets());

    const seasons = this.sheets();

    if (!seasons.length) {
      this.seasonsRequested = false;
      return this.fail(this.t('noSeasonTabs'));
    }

    this.loadSeason(seasons[0].name);
  }

  ngOnDestroy(): void {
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
    r.bagsPerDay ?? (r.kgPerDay == null ? null : r.kgPerDay / KG_PER_BAG);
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
  onSeasonChange(e: Event) {
    this.loadSeason((e.target as HTMLSelectElement).value);
  }
  onBaseTempChange(e: Event) {
    this.baseTemp.set(Number((e.target as HTMLSelectElement).value));
    this.renderNormalizedChart();
  }

  onRefTempChange(e: Event) {
    this.refTemp.set(Number((e.target as HTMLSelectElement).value));
    this.renderNormalizedChart();
  }

  onLangChange(e: Event) {
    this.i18n.set((e.target as HTMLSelectElement).value as Lang);
    if (this.view() === 'season' && this.seasonData())
      this.renderSeasonCharts();
    if (this.view() === 'compare' && this.overviewData())
      this.renderComparisonCharts();
  }

  switchView(view: View) {
    this.view.set(view);
    if ((view === 'season' || view === 'history') && !this.seasonsRequested)
      this.loadSeasons();
    // The canvas must be visible before Chart.js measures it, so wait for the class change.
    if (view === 'season' && this.seasonData())
      setTimeout(() => this.renderSeasonCharts());
    if (view === 'compare') {
      if (this.overviewData()) setTimeout(() => this.renderComparisonCharts());
      else this.loadOverview();
    }
  }

  private loadSeason(name: string) {
    this.selectedSeason.set(name);
    this.loading.set(true);
    this.error.set('');
    this.api.season(name).subscribe({
      next: (data) => {
        this.loading.set(false);
        if (!data || data.error)
          return this.fail(data?.error || this.t('serverNoData'));
        this.seasonData.set(data);
        this.updatedAt.set(
          `${this.t('updated')} ${new Date().toLocaleTimeString(
            this.i18n.lang() === 'bg' ? 'bg-BG' : 'en-GB',
            { hour: '2-digit', minute: '2-digit' },
          )}`,
        );
        if (this.view() === 'season') this.renderSeasonCharts();
      },
      error: (e) => this.fail(e),
    });
  }

  private loadOverview() {
    this.loading.set(true);
    this.api.overview().subscribe({
      next: (data) => {
        this.loading.set(false);
        if (!data || data.error)
          return this.fail(data?.error || this.t('comparisonError'));
        this.overviewData.set(data);
        if (this.view() === 'compare')
          setTimeout(() => this.renderComparisonCharts());
      },
      error: (e) => this.fail(e),
    });
  }

  private fail(e: unknown) {
    this.loading.set(false);
    this.error.set(
      typeof e === 'string' ? e : (e as Error)?.message || String(e),
    );
  }

  // ---- charts ----
  private css = (name: string) =>
    getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  private destroyCharts(keys: string[] = Object.keys(this.charts)) {
    keys.forEach((k) => {
      this.charts[k]?.destroy();
      delete this.charts[k];
    });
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
    this.destroyCharts([
      'consumption',
      'temperature',
      'tempVsConsumption',
      'workVsConsumption',
      'costPerDegree',
    ]);
    const records = this.records();
    const t = (x: string) => this.t(x);
    const labels = records.map((r) => r.dateLabel);
    const base = this.chartBase();
    const css = this.css;

    // consumption (bags/day on the left axis, cost/day on the right; no second line, cost per day replaces kg/day)
    const bags = records.map(this.bagsOf);
    const costPerDay = records.map((r) => r.costPerDay);
    const cur = this.currency();
    const maxBags = Math.max(
      0.5,
      ...bags.filter((v): v is number => v !== null),
    );
    const step = [0.5, 1, 2, 5, 10, 20].find((s) => maxBags / s <= 6) ?? 50;
    const axisMax = Math.ceil(maxBags / step) * step;
    // no cost series is drawn on the right axis, so its max must come from the data
    const maxCostPerDay = Math.max(
      0,
      ...costPerDay.filter((v): v is number => v != null && Number.isFinite(v)),
    );
    const axisTitle = (text: string) => ({
      display: true,
      text,
      color: css('--muted'),
      font: { size: 9 },
    });
    this.charts['consumption'] = new Chart(this.consumptionRef.nativeElement, {
      type: 'line',
      data: {
        labels,
        datasets: [this.line(t('bagsPerDay'), bags, css('--orange'), true)],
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
          y1: {
            ...base.scales.y,
            position: 'right',
            min: 0,
            max: maxCostPerDay > 0 ? maxCostPerDay : undefined,
            grid: { drawOnChartArea: false },
            title: axisTitle(`${cur}/${t('perDay')}`),
          },
        },
      },
    });

    this.charts['tempVsConsumption'] = new Chart(
      this.tempVsConsumptionRef.nativeElement,
      {
        type: 'line',
        data: {
          labels,
          datasets: [
            this.line(
              t('min'),
              records.map((r) => r.espMin),
              css('--blue'),
            ),
            this.line(
              t('max'),
              records.map((r) => r.espMax),
              css('--orange'),
            ),
            this.line(
              t('bagsPerDay'),
              records.map((r) => r.bagsPerDay),
              css('--purple'),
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
              min: -30,
              max: 30,
              ticks: { ...base.scales.y.ticks, stepSize: step },
              title: axisTitle(t('temperature')),
            },
            y1: {
              ...base.scales.y,
              position: 'right',
              min: 0,
              max: 4,
              ticks: { ...base.scales.y.ticks, stepSize: step * KG_PER_BAG },
              grid: { drawOnChartArea: false },
              title: axisTitle(t('bagsPerDay')),
            },
          },
        },
      },
    );

    // consumption vs work: (avg floor-1 + floor-2) / 2 − outdoor web avg vs consumed bags/day
    // floor temps come from per-day f1Max/f2Max; outside = webAvg; days missing any input are skipped
    const work = records.map((r) => this.workOf(r));
    const workBags = records.map((r) => this.bagsOf(r));
    this.charts['workVsConsumption'] = new Chart(
      this.workVsConsumptionRef.nativeElement,
      {
        type: 'line',
        data: {
          labels,
          datasets: [
            this.line(t('work'), work, css('--cyan')),
            this.line(t('bagsPerDay'), workBags, css('--orange'), true, 'y1'),
          ],
        },
        options: {
          ...base,
          scales: {
            ...base.scales,
            y: {
              ...base.scales.y,
              title: axisTitle(t('work')),
            },
            y1: {
              ...base.scales.y,
              position: 'right',
              min: 0,
              grid: { drawOnChartArea: false },
              title: axisTitle(t('bagsPerDay')),
            },
          },
        },
      },
    );

    // cost per degree of heating: daily cost in EUR ÷ work (indoor − outdoor °C)
    const eurCostPerDay = records.map((r) => {
      const c = r.costPerDay;
      if (c == null) return null;
      return cur === 'BGN' ? c / BGN_PER_EUR : c;
    });
    const costPerDegree = records.map((r, i) => {
      const degrees = work[i];
      const cost = eurCostPerDay[i];
      return degrees == null || cost == null || degrees <= 0
        ? null
        : cost / degrees;
    });
    this.charts['costPerDegree'] = new Chart(
      this.costPerDegreeRef.nativeElement,
      {
        type: 'line',
        data: {
          labels,
          datasets: [
            this.line(t('perDegree'), costPerDegree, css('--green'), true),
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
                    : `${this.fmt(c.parsed.y, 2)} ${t('perDegree')} · ${this.fmt(eurCostPerDay[c.dataIndex], 2)} EUR ÷ ${this.fmt(work[c.dataIndex], 1)} °C`,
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
      },
    );
    this.renderNormalizedChart();
  }

  private renderNormalizedChart() {
    this.destroyCharts(['normalized']);
    const records = this.records();
    if (!records.length) return;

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

    this.charts['normalized'] = new Chart(this.normalizedRef.nativeElement, {
      type: 'line',
      data: { labels, datasets: [normalizedDataset, rawDataset, avgDataset] },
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

  private renderComparisonCharts() {
    this.destroyCharts(['monthlyAverage', 'monthlyTotal', 'monthlyCost']);
    const data = this.overviewData();
    if (!data) return;
    const labels = this.i18n.lang() === 'bg' ? MONTHS_BG : data.monthNames;
    const base = this.chartBase();
    const P = this.palette;

    this.charts['monthlyAverage'] = new Chart(
      this.monthlyAvgRef.nativeElement,
      {
        type: 'line',
        data: {
          labels,
          datasets: data.seasons.map((s, i) =>
            this.line(
              s.name,
              s.months.map((m) => m.averageKgPerDay ?? 0),
              P[i % P.length],
            ),
          ),
        },
        options: base,
      },
    );

    this.charts['monthlyTotal'] = new Chart(
      this.monthlyTotalRef.nativeElement,
      {
        type: 'bar',
        data: {
          labels,
          datasets: data.seasons.map((s, i) => ({
            label: s.name,
            data: s.months.map((m) => m.recordedKg ?? 0),
            backgroundColor: `${P[i % P.length]}bb`,
            borderRadius: 4,
            maxBarThickness: 22,
          })),
        },
        options: base,
      },
    );
    // Разход по месеци, всичко в EUR (лева се превръщат); сезони без данни за цена се пропускат
    const toEur = (v: number | null, cur: string) =>
      v === null
        ? null
        : Math.round((cur === 'BGN' ? v / BGN_PER_EUR : v) * 100) / 100;
    const costSeasons = data.seasons
      .map((s, i) => ({ s, i }))
      .filter(({ s }) => s.months.some((m) => m.recordedCost != null));
    this.charts['monthlyCost'] = new Chart(this.monthlyCostRef.nativeElement, {
      type: 'bar',
      data: {
        labels,
        datasets: costSeasons.map(({ s, i }) => ({
          label: s.name,
          currency: s.currency,
          data: s.months.map((m) => toEur(m.recordedCost ?? null, s.currency)),
          original: s.months.map((m) => m.recordedCost ?? null),
          backgroundColor: `${P[i % P.length]}bb`,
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
