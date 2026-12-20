import {
  Component,
  DestroyRef,
  ElementRef,
  OnDestroy,
  OnInit,
  ViewChild,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import 'chartjs-adapter-date-fns';
import { Subscription, finalize, timeout } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { I18nService } from '../services/i18n.service';
import { ClimatePoint } from '../models';
import { ClimateStore } from './climate.store';
import { PelletApiService } from '../services/pellet-api.service';
import {
  HOT_CHANGE_MIN,
  HotPoint,
  WaterInterval,
  computeWaterIntervals,
} from './water-intervals';
import { SkeletonComponent } from '../shared/skeleton.component';
import { ChartActionsComponent } from '../shared/chart-actions.component';
import { formatNumber } from '../shared/format';
import {
  readStoredBoolean,
  readStoredNumber,
  writeStoredBoolean,
  writeStoredNumber,
} from '../shared/storage';
import {
  ChartFormat,
  ChartStore,
  destroyAllCharts,
  downloadCsv,
  exportChartCsv,
  exportChartPng,
  movingAverage,
  upsertChart,
} from '../shared/chart.utils';

type SensorKey =
  | 'floor0'
  | 'floor1'
  | 'floor2'
  | 'out'
  | 'hot'
  | 'cold'
  | 'humidity'
  | 'pressure';
interface Sensor {
  key: SensorKey;
  label: string;
  color: string;
  unit: string;
  dec: number;
}

/** `label` is a translation key. */
const SENSORS: Sensor[] = [
  { key: 'floor0', label: 'floor0', color: '#a3e635', unit: '°C', dec: 1 },
  { key: 'floor1', label: 'floor1', color: '#a78bfa', unit: '°C', dec: 1 },
  { key: 'floor2', label: 'floor2', color: '#fbbf24', unit: '°C', dec: 1 },
  { key: 'out', label: 'outside', color: '#e2e8f0', unit: '°C', dec: 1 },
  { key: 'hot', label: 'hotWater', color: '#fb7185', unit: '°C', dec: 1 },
  { key: 'cold', label: 'coldWater', color: '#38bdf8', unit: '°C', dec: 1 },
  { key: 'humidity', label: 'humidity', color: '#5eead4', unit: '%', dec: 0 },
  { key: 'pressure', label: 'pressure', color: '#e879f9', unit: 'hPa', dec: 0 },
];
const colorOf = (key: SensorKey) => SENSORS.find((s) => s.key === key)!.color;

const HOUR = 3_600_000;
/** Number of readings used by the moving average shown in the climate charts. */
const CHART_MA_WINDOW = 5;
/** localStorage key for the selected time period (hours). */
const HOURS_STORAGE_KEY = 'climateHours';
/** localStorage key for the selected minimum hot-water drop (degrees). */
const HOT_CHANGE_STORAGE_KEY = 'climateHotChangeMin';
/** Legacy key storing the old cold-water drop preference. */
const LEGACY_CHANGE_STORAGE_KEY = 'climateColdChangeMin';
/** localStorage key for the water-intervals table visibility. */
const WATER_INTERVALS_STORAGE_KEY = 'climateHideWaterIntervals';
/** localStorage key for the auto-renew toggle. */
const AUTO_RENEW_STORAGE_KEY = 'climateAutoRenew';
/** How often auto-renew reloads the climate readings while enabled. */
const AUTO_RENEW_INTERVAL_MS = 60_000;
/** localStorage key for the water chart visibility. */
const HIDE_WATER_STORAGE_KEY = 'climateHideWater';
/** localStorage key for the floors chart visibility. */
const HIDE_FLOORS_STORAGE_KEY = 'climateHideFloors';
/** localStorage key for the outside chart visibility. */
const HIDE_OUTSIDE_STORAGE_KEY = 'climateHideOutside';
/** localStorage key for the atmosphere chart visibility. */
const HIDE_ATMOSPHERE_STORAGE_KEY = 'climateHideAtmosphere';
/** Default selected time period (hours). */
const DEFAULT_HOURS = 24;
/** The sensors write a new record every 5 minutes and 20 seconds. */
const READING_INTERVAL_MS = 5 * 60_000 + 30_000;
/** Upper bound for the "new readings" badge, so a long outage stays readable. */
const MAX_NEW_READINGS = 99;

/** Coerce an API cell to a finite number, treating empty strings as missing. */
function num(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

@Component({
  selector: 'app-climate',
  imports: [SkeletonComponent, ChartActionsComponent],
  standalone: true,
  templateUrl: './climate.component.html',
})
export class ClimateComponent implements OnInit, OnDestroy {
  private api = inject(PelletApiService);
  private destroyRef = inject(DestroyRef);
  private store = inject(ClimateStore);
  /** Host element; its visibility tracks the dashboard tab, not the individual charts. */
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly i18n = inject(I18nService);

  @ViewChild('waterChart', { static: true })
  waterRef!: ElementRef<HTMLCanvasElement>;
  @ViewChild('floorChart', { static: true })
  floorRef!: ElementRef<HTMLCanvasElement>;
  @ViewChild('outChart', { static: true })
  outRef!: ElementRef<HTMLCanvasElement>;
  @ViewChild('atmChart', { static: true })
  atmRef!: ElementRef<HTMLCanvasElement>;

  readonly ranges = [3, 6, 12, 24, 48, 72];
  /** Minimum hot-water drop that counts as a cooling interval. */
  readonly hotChangeOptions = [4, 6, 8];
  readonly colors = {
    hot: colorOf('hot'),
    cold: colorOf('cold'),
    floor0: colorOf('floor0'),
    floor1: colorOf('floor1'),
    floor2: colorOf('floor2'),
    humidity: colorOf('humidity'),
    pressure: colorOf('pressure'),
  };

  /** Loaded readings; kept in `ClimateStore` so they survive navigation. */
  readonly points = this.store.points;
  hours = signal(this.restoreHours());
  hotChangeMin = signal(this.restoreHotChangeMin());

  /** Whether the water-intervals table is hidden. */
  readonly hideWaterIntervals = signal(this.restoreHideWaterIntervals());

  toggleWaterIntervals() {
    const hidden = !this.hideWaterIntervals();
    this.hideWaterIntervals.set(hidden);
    // Persist the visibility choice across sessions.
    writeStoredBoolean(WATER_INTERVALS_STORAGE_KEY, hidden);
  }

  /** Restore the last water-intervals visibility from localStorage; default shown. */
  private restoreHideWaterIntervals(): boolean {
    return readStoredBoolean(WATER_INTERVALS_STORAGE_KEY, false);
  }

  /** Whether the water chart is hidden. */
  readonly hideWater = signal(this.restoreHideWater());

  /** Whether the readings reload automatically. */
  readonly autoRenew = signal(this.restoreAutoRenew());

  toggleAutoRenew() {
    const enabled = !this.autoRenew();
    this.autoRenew.set(enabled);
    // Persist the auto-renew choice across sessions.
    writeStoredBoolean(AUTO_RENEW_STORAGE_KEY, enabled);
    this.syncAutoRenew();
    // Renew right away so turning it on catches up on pending readings.
    if (enabled) this.refresh();
  }

  /** Start or stop the auto-renew timer to match the toggle. */
  private syncAutoRenew() {
    if (this.autoRenewTimer) {
      clearInterval(this.autoRenewTimer);
      this.autoRenewTimer = undefined;
    }
    if (!this.autoRenew()) return;
    this.autoRenewTimer = setInterval(() => {
      // Nothing to renew while another dashboard tab is showing.
      if (!this.isVisible()) return;
      this.refresh();
    }, AUTO_RENEW_INTERVAL_MS);
  }

  /** Restore the last auto-renew choice from localStorage; default off. */
  private restoreAutoRenew(): boolean {
    return readStoredBoolean(AUTO_RENEW_STORAGE_KEY, false);
  }

  /** Whether the floors chart is hidden. */
  readonly hideFloors = signal(this.restoreHideFloors());

  /** Whether the outside chart is hidden. */
  readonly hideOutside = signal(this.restoreHideOutside());

  /** Whether the atmosphere chart is hidden. */
  readonly hideAtmosphere = signal(this.restoreHideAtmosphere());

  toggleWater() {
    const hidden = !this.hideWater();
    this.hideWater.set(hidden);
    // Persist the visibility choice across sessions.
    writeStoredBoolean(HIDE_WATER_STORAGE_KEY, hidden);
    this.scheduleRedraw();
  }

  toggleFloors() {
    const hidden = !this.hideFloors();
    this.hideFloors.set(hidden);
    // Persist the visibility choice across sessions.
    writeStoredBoolean(HIDE_FLOORS_STORAGE_KEY, hidden);
    this.scheduleRedraw();
  }

  toggleOutside() {
    const hidden = !this.hideOutside();
    this.hideOutside.set(hidden);
    // Persist the visibility choice across sessions.
    writeStoredBoolean(HIDE_OUTSIDE_STORAGE_KEY, hidden);
    this.scheduleRedraw();
  }

  toggleAtmosphere() {
    const hidden = !this.hideAtmosphere();
    this.hideAtmosphere.set(hidden);
    // Persist the visibility choice across sessions.
    writeStoredBoolean(HIDE_ATMOSPHERE_STORAGE_KEY, hidden);
    this.scheduleRedraw();
  }

  /** Repaint once the layout settled, so a shown canvas is measured again. */
  private scheduleRedraw() {
    setTimeout(() => this.redraw());
  }

  /** Restore the last water chart visibility from localStorage; default shown. */
  private restoreHideWater(): boolean {
    return readStoredBoolean(HIDE_WATER_STORAGE_KEY, false);
  }

  /** Restore the last floors chart visibility from localStorage; default shown. */
  private restoreHideFloors(): boolean {
    return readStoredBoolean(HIDE_FLOORS_STORAGE_KEY, false);
  }

  /** Restore the last outside chart visibility from localStorage; default shown. */
  private restoreHideOutside(): boolean {
    return readStoredBoolean(HIDE_OUTSIDE_STORAGE_KEY, false);
  }

  /** Restore the last atmosphere chart visibility from localStorage; default shown. */
  private restoreHideAtmosphere(): boolean {
    return readStoredBoolean(HIDE_ATMOSPHERE_STORAGE_KEY, false);
  }
  // With previously loaded data, start populated instead of showing the skeleton.
  loading = signal(!this.store.points().length);
  refreshing = signal(false);
  error = signal('');
  readonly lastSuccessAt = this.store.lastSuccessAt;
  private now = signal(Date.now());
  private charts: ChartStore = {};
  private timers: ReturnType<typeof setInterval>[] = [];
  private autoRenewTimer?: ReturnType<typeof setInterval>;
  private subscription?: Subscription;
  private requestId = 0;

  /** Points inside the selected range, measured back from now (not from the newest reading). */
  windowPoints = computed(() => {
    const all = this.points();
    if (!all.length) return [];
    const cutoff = Date.now() - this.hours() * HOUR;
    return all.filter((point) => point.t >= cutoff);
  });

  stale = computed(() => {
    const all = this.points();
    if (!all.length) return true;
    return this.now() - all[all.length - 1].t > HOUR;
  });

  /** Newest outdoor reading, used by the dashboard's burner recommendation. */
  currentOutdoor = computed<number | null>(() => {
    const all = this.points();
    for (let i = all.length - 1; i >= 0; i--) {
      const value = all[i].out;
      if (typeof value === 'number' && Number.isFinite(value)) return value;
    }
    return null;
  });

  stamp = computed(() => {
    const all = this.points();
    if (!all.length) return this.t('noReadings');
    const last = all[all.length - 1].t;
    return `${this.ago(this.now() - last)} (${new Date(last).toLocaleString(this.locale())})`;
  });

  /**
   * Records the sensors have written since the newest loaded reading.
   * They are produced at a fixed cadence, so the count is time-based.
   */
  newReadings = computed(() => {
    const all = this.points();
    if (!all.length) return 0;
    const elapsed = this.now() - all[all.length - 1].t;
    return Math.min(
      MAX_NEW_READINGS,
      Math.max(0, Math.floor(elapsed / READING_INTERVAL_MS)),
    );
  });

  /** Latest value comes from the newest reading; min/max from the selected range. */
  tiles = computed(() => {
    const all = this.points();
    const last = all.length ? all[all.length - 1] : null;
    const win = this.windowPoints();
    return SENSORS.map((sensor) => {
      const latest = last ? last[sensor.key] : null;
      const values = win
        .map((point) => point[sensor.key])
        .filter(
          (value): value is number =>
            typeof value === 'number' && Number.isFinite(value),
        );
      const min = values.length ? Math.min(...values) : null;
      const max = values.length ? Math.max(...values) : null;
      const format = (value: number | null) =>
        value === null ? '–' : formatNumber(value, sensor.dec, this.locale());
      let pos: number | null = null;
      if (latest !== null && min !== null && max !== null) {
        pos =
          max > min
            ? Math.min(1, Math.max(0, (latest - min) / (max - min)))
            : 0.5;
      }
      return {
        key: sensor.key,
        label: sensor.label,
        color: sensor.color,
        unit: sensor.unit,
        pos,
        latestText: latest === null ? null : format(latest),
        minText: format(min),
        maxText: format(max),
      };
    });
  });

  constructor() {
    // Redraws when the data, the range or the language changes (all read inside render()).
    effect(() => this.render());
  }

  ngOnInit(): void {
    this.load();
    this.timers.push(setInterval(() => this.now.set(Date.now()), 30_000));
    this.syncAutoRenew();
  }

  ngOnDestroy(): void {
    this.timers.forEach(clearInterval);
    if (this.autoRenewTimer) clearInterval(this.autoRenewTimer);
    this.subscription?.unsubscribe();
    this.destroyCharts();
  }

  t = (key: string) => this.i18n.t(key);
  setHours(hours: number) {
    this.hours.set(hours);
    // Persist the selected time period across sessions.
    writeStoredNumber(HOURS_STORAGE_KEY, hours);
    // The chart wrapper is display:none while the range has no readings, so the
    // canvas only becomes measurable after the DOM has updated.
    setTimeout(() => this.redraw());
  }

  /** Restore the last selected time period from localStorage; default 24h. */
  private restoreHours(): number {
    const saved = readStoredNumber(HOURS_STORAGE_KEY);
    return saved !== null && this.ranges.includes(saved)
      ? saved
      : DEFAULT_HOURS;
  }

  setHotChangeMin(value: number) {
    this.hotChangeMin.set(value);
    // Persist the selected minimum drop across sessions.
    writeStoredNumber(HOT_CHANGE_STORAGE_KEY, value);
  }

  /** Restore the last selected minimum drop from localStorage; default 6°C. */
  private restoreHotChangeMin(): number {
    const saved =
      readStoredNumber(HOT_CHANGE_STORAGE_KEY) ??
      readStoredNumber(LEGACY_CHANGE_STORAGE_KEY);
    return saved !== null && this.hotChangeOptions.includes(saved)
      ? saved
      : HOT_CHANGE_MIN;
  }
  rangeTitle(hours: number) {
    return this.t('lastHours').replace('{n}', String(hours));
  }
  refresh() {
    if (this.refreshing()) return;
    this.refreshing.set(true);
    this.load();
  }

  /** Called by the dashboard when the climate tab becomes visible again. */
  redraw() {
    this.render();
  }

  private locale() {
    return this.i18n.lang() === 'bg' ? 'bg-BG' : 'en-GB';
  }

  private ago(ms: number): string {
    const minutes = Math.round(ms / 60_000);
    if (minutes < 1) return this.t('agoNow');
    if (minutes < 60) return this.t('agoMin').replace('{n}', String(minutes));
    const hours = Math.floor(minutes / 60);
    return hours < 48
      ? this.t('agoHour').replace('{n}', String(hours))
      : this.t('agoDay').replace('{n}', String(Math.floor(hours / 24)));
  }

  private load() {
    const requestId = ++this.requestId;
    this.subscription?.unsubscribe();
    this.subscription = this.api
      .climate()
      .pipe(
        timeout(30_000),
        takeUntilDestroyed(this.destroyRef),
        finalize(() => {
          if (requestId !== this.requestId) return;
          this.loading.set(false);
          this.refreshing.set(false);
        }),
      )
      .subscribe({
        next: (res) => {
          if (requestId !== this.requestId) return;
          if (!res || res.error || !Array.isArray(res.rows)) {
            this.error.set(res?.error || this.t('serverNoData'));
            return;
          }
          this.error.set('');
          this.lastSuccessAt.set(Date.now());
          this.now.set(Date.now());
          this.points.set(
            res.rows
              .filter((row) => Array.isArray(row))
              .map((row) => ({
                t: new Date(row[0]).getTime(),
                floor0: num(row[1]),
                floor1: num(row[2]),
                floor2: num(row[3]),
                out: num(row[4]),
                hot: num(row[5]),
                cold: num(row[6]),
                pressure: num(row[7]),
                humidity: num(row[8]),
              }))
              .filter((point) => Number.isFinite(point.t))
              .sort((a, b) => a.t - b.t),
          );
          // The first render may run while the chart wrapper is still hidden.
          setTimeout(() => this.redraw());
        },
        error: (e) =>
          this.error.set(
            e?.name === 'TimeoutError'
              ? this.t('timeoutError')
              : this.t('genericError'),
          ),
      });
  }

  // ---- charts ----
  private css = (name: string) =>
    getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  private destroyCharts() {
    destroyAllCharts(this.charts);
  }

  private isVisible(): boolean {
    return this.host.nativeElement.offsetParent !== null;
  }

  /** Padded min/max so area charts don't start at zero. */
  private padded(
    points: ClimatePoint[],
    keys: SensorKey[],
  ): { min?: number; max?: number } {
    const values: number[] = [];
    points.forEach((point) =>
      keys.forEach((key) => {
        const value = point[key];
        if (typeof value === 'number' && Number.isFinite(value))
          values.push(value);
      }),
    );
    if (!values.length) return {};
    const low = Math.min(...values);
    const high = Math.max(...values);
    const pad = Math.max((high - low) * 0.15, 0.5);
    return { min: Math.floor(low - pad), max: Math.ceil(high + pad) };
  }

  private series(
    points: ClimatePoint[],
    key: SensorKey,
    fill: boolean,
    axis = 'y',
    smooth = false,
  ): any {
    const sensor = SENSORS.find((item) => item.key === key)!;
    const values = points.map((point) => point[key]);
    const data = smooth ? movingAverage(values, CHART_MA_WINDOW) : values;
    return {
      label: this.t(sensor.label),
      unit: sensor.unit,
      dec: sensor.dec,
      yAxisID: axis,
      data: points.map((point, index) => ({ x: point.t, y: data[index] })),
      borderColor: sensor.color,
      backgroundColor: fill ? `${sensor.color}1a` : sensor.color,
      fill: fill ? 'start' : false,
    };
  }

  private base(span: number): any {
    const narrow = document.documentElement.clientWidth < 520;
    const muted = this.css('--muted');
    const border = this.css('--border');
    const locale = this.locale();
    return {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: 'index', intersect: false },
      elements: {
        point: { radius: 0, hoverRadius: 4 },
        line: { tension: 0.35, borderWidth: 2.5 },
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: '#08121c',
          borderColor: border,
          borderWidth: 1,
          titleColor: '#fff',
          bodyColor: '#dce6ef',
          padding: 11,
          callbacks: {
            title: (items: any[]) =>
              items.length
                ? new Date(items[0].parsed.x).toLocaleString(locale, {
                    weekday: 'short',
                    day: 'numeric',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                  })
                : '',
            label: (context: any) =>
              context.parsed.y == null
                ? ''
                : `${context.dataset.label}: ${formatNumber(context.parsed.y, context.dataset.dec ?? 1, this.locale())} ${context.dataset.unit}`,
          },
        },
      },
      scales: {
        x: {
          type: 'time',
          time: {
            displayFormats: {
              minute: 'HH:mm',
              hour: span > 24 ? 'dd.MM HH:mm' : 'HH:mm',
              day: 'dd.MM',
            },
          },
          grid: { display: false },
          ticks: {
            color: muted,
            maxRotation: 0,
            autoSkip: true,
            maxTicksLimit: narrow ? 4 : 7,
            font: { size: 10 },
          },
          border: { color: border },
        },
        y: {
          grid: { color: '#26374788' },
          ticks: { color: muted, font: { size: 10 } },
          border: { display: false },
        },
      },
    };
  }

  private draw(
    key: string,
    ref: ElementRef<HTMLCanvasElement>,
    datasets: any[],
    options: any,
  ) {
    upsertChart(this.charts, key, ref.nativeElement, {
      type: 'line',
      data: { datasets },
      options,
    });
  }

  private render() {
    // Everything read here (points, range, language, visibility) is a dependency
    // of the effect.
    const points = this.windowPoints();
    this.i18n.lang();
    // Read the chart visibility up front, before any early return, so the effect
    // reacts to the eye buttons even while there is no data or the tab is hidden.
    const hidden = {
      water: this.hideWater(),
      floors: this.hideFloors(),
      outside: this.hideOutside(),
      atmosphere: this.hideAtmosphere(),
    };
    if (!points.length) {
      this.destroyCharts();
      return;
    }
    // The climate tab can be hidden while the dashboard shows another tab.
    // Chart.js measures 0×0 on a hidden canvas, so defer until the tab is visible.
    if (!this.isVisible()) {
      return;
    }

    const span = this.hours();
    const degrees = (value: any) => `${value}°`;

    // Hot / cold water
    let options = this.base(span);
    options.scales.y = {
      ...options.scales.y,
      ...this.padded(points, ['hot', 'cold']),
      ticks: { ...options.scales.y.ticks, callback: degrees },
    };
    const waterDatasets = [
      this.series(points, 'hot', true),
      this.series(points, 'cold', true),
    ];
    waterDatasets.forEach((dataset) => (dataset.hidden = hidden.water));
    this.draw('water', this.waterRef, waterDatasets, options);

    // Floors
    options = this.base(span);
    options.scales.y.ticks.callback = degrees;
    const floorDatasets = [
      this.series(points, 'floor0', false, 'y', true),
      this.series(points, 'floor1', false, 'y', true),
      this.series(points, 'floor2', false, 'y', true),
    ];
    floorDatasets.forEach((dataset) => (dataset.hidden = hidden.floors));
    this.draw('floors', this.floorRef, floorDatasets, options);

    // Outside
    options = this.base(span);
    options.scales.y = {
      ...options.scales.y,
      ...this.padded(points, ['out']),
      ticks: { ...options.scales.y.ticks, callback: degrees },
    };
    const outsideDatasets = [this.series(points, 'out', true, 'y', true)];
    outsideDatasets.forEach((dataset) => (dataset.hidden = hidden.outside));
    this.draw('outside', this.outRef, outsideDatasets, options);

    // Humidity (left, area) / pressure (right, line)
    options = this.base(span);
    options.scales.y = {
      ...options.scales.y,
      ...this.padded(points, ['humidity']),
      ticks: { ...options.scales.y.ticks, color: colorOf('humidity') },
    };
    options.scales.y1 = {
      position: 'right',
      grid: { drawOnChartArea: false },
      border: { display: false },
      ticks: { color: colorOf('pressure'), font: { size: 10 } },
    };
    const atmosphereDatasets = [
      this.series(points, 'humidity', true, 'y', true),
      this.series(points, 'pressure', false, 'y1', true),
    ];
    atmosphereDatasets.forEach(
      (dataset) => (dataset.hidden = hidden.atmosphere),
    );
    this.draw('atmosphere', this.atmRef, atmosphereDatasets, options);
  }

  exportChart(key: string, format: ChartFormat) {
    const chart = this.charts[key];
    if (!chart) return;
    if (format === 'csv') exportChartCsv(chart, `climate-${key}`);
    else exportChartPng(chart, `climate-${key}`);
  }

  exportIntervalsCsv() {
    const intervals = this.waterIntervals();
    if (!intervals.length) return;
    downloadCsv(
      [
        [
          this.t('thPeak'),
          this.t('thType'),
          this.t('thStart'),
          this.t('thEnd'),
          this.t('thInterval'),
          this.t('thColdWater'),
          this.t('thHotWater'),
        ],
        ...intervals.map((interval, index) => [
          index + 1,
          this.t(interval.type),
          new Date(interval.from.t).toISOString(),
          new Date(interval.to.t).toISOString(),
          this.formatInterval(interval.durationMs),
          this.formatTemps(interval.from.cold, interval.to.cold),
          this.formatTemps(interval.from.hot, interval.to.hot),
        ]),
      ],
      'water-intervals.csv',
    );
  }

  /**
   * Burning / cooling intervals from the hot-water trend. A cooling interval
   * is a continuous strictly falling hot-water run of at least the selected
   * minimum swing; every other part of the range is burning.
   */
  readonly waterIntervals = computed<WaterInterval[]>(() => {
    const points = this.windowPoints().filter(
      (point): point is HotPoint =>
        point.hot != null && Number.isFinite(point.hot),
    );
    return computeWaterIntervals(points, this.hotChangeMin());
  });

  formatIntervalDate(t: number): string {
    return new Date(t).toLocaleString(this.locale(), {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  formatTemps(from: number | null, to: number | null): string {
    const one = (value: number | null) =>
      value === null || !Number.isFinite(value)
        ? '–'
        : `${formatNumber(value, 1, this.locale())}°C`;
    return `${one(from)} → ${one(to)}`;
  }

  formatInterval(ms: number | null): string {
    if (ms === null) return '–';

    const totalMinutes = Math.floor(ms / 60_000);
    const days = Math.floor(totalMinutes / 1440);
    const hours = Math.floor((totalMinutes % 1440) / 60);
    const minutes = totalMinutes % 60;

    return (
      [
        days ? `${days}${this.t('dayShort')}` : '',
        hours ? `${hours}${this.t('hourShort')}` : '',
        minutes ? `${minutes}${this.t('minuteShort')}` : '',
      ]
        .filter(Boolean)
        .join(' ') || `0${this.t('minuteShort')}`
    );
  }
}
