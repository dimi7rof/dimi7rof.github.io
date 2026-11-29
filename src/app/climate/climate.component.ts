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
import { Chart, registerables } from 'chart.js';
import 'chartjs-adapter-date-fns';
import { Subscription, finalize, timeout } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { I18nService } from '../services/i18n.service';
import { ClimatePoint } from '../models';
import { PelletApiService } from '../services/pellet-api.service';
import { SkeletonComponent } from '../shared/skeleton.component';
import { ChartActionsComponent } from '../shared/chart-actions.component';
import {
  ChartFormat,
  ChartStore,
  destroyAllCharts,
  downloadCsv,
  exportChartCsv,
  exportChartPng,
  upsertChart,
} from '../shared/chart.utils';

Chart.register(...registerables);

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
const PEAK_MIN = 45;
const PEAK_DROP = 7;
const PEAK_RESET = 45;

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
  readonly sensors = SENSORS;
  readonly colors = {
    hot: colorOf('hot'),
    cold: colorOf('cold'),
    floor0: colorOf('floor0'),
    floor1: colorOf('floor1'),
    floor2: colorOf('floor2'),
    humidity: colorOf('humidity'),
    pressure: colorOf('pressure'),
  };

  points = signal<ClimatePoint[]>([]);
  hours = signal(24);
  loading = signal(true);
  refreshing = signal(false);
  error = signal('');
  lastSuccessAt = signal(0);
  private now = signal(Date.now());
  private charts: ChartStore = {};
  private timers: ReturnType<typeof setInterval>[] = [];
  private subscription?: Subscription;
  private requestId = 0;
  private pendingRender = false;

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

  stamp = computed(() => {
    const all = this.points();
    if (!all.length) return this.t('noReadings');
    const last = all[all.length - 1].t;
    return `${this.t('updated')} ${this.ago(this.now() - last)} (${new Date(last).toLocaleString(this.locale())})`;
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
        value === null ? '–' : value.toFixed(sensor.dec);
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
  }

  ngOnDestroy(): void {
    this.timers.forEach(clearInterval);
    this.subscription?.unsubscribe();
    this.destroyCharts();
  }

  t = (key: string) => this.i18n.t(key);
  setHours(hours: number) {
    this.hours.set(hours);
    // The chart wrapper is display:none while the range has no readings, so the
    // canvas only becomes measurable after the DOM has updated.
    setTimeout(() => this.redraw());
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
    this.pendingRender = false;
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
    const element = this.waterRef?.nativeElement;
    return !!element && element.offsetParent !== null;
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
  ): any {
    const sensor = SENSORS.find((item) => item.key === key)!;
    return {
      label: this.t(sensor.label),
      unit: sensor.unit,
      dec: sensor.dec,
      yAxisID: axis,
      data: points.map((point) => ({ x: point.t, y: point[key] })),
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
                : `${context.dataset.label}: ${context.parsed.y.toFixed(context.dataset.dec ?? 1)} ${context.dataset.unit}`,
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
    // Everything read here (points, range, language) is a dependency of the effect.
    const points = this.windowPoints();
    this.i18n.lang();
    if (!points.length) {
      this.destroyCharts();
      return;
    }
    // The climate tab can be hidden while the dashboard shows another tab.
    // Chart.js measures 0×0 on a hidden canvas, so defer until the tab is visible.
    if (!this.isVisible()) {
      this.pendingRender = true;
      return;
    }
    this.pendingRender = false;

    const span = this.hours();
    const degrees = (value: any) => `${value}°`;

    // Hot / cold water
    let options = this.base(span);
    options.scales.y = {
      ...options.scales.y,
      ...this.padded(points, ['hot', 'cold']),
      ticks: { ...options.scales.y.ticks, callback: degrees },
    };
    this.draw(
      'water',
      this.waterRef,
      [this.series(points, 'hot', true), this.series(points, 'cold', true)],
      options,
    );

    // Floors
    options = this.base(span);
    options.scales.y.ticks.callback = degrees;
    this.draw(
      'floors',
      this.floorRef,
      [
        this.series(points, 'floor0', false),
        this.series(points, 'floor1', false),
        this.series(points, 'floor2', false),
      ],
      options,
    );

    // Outside
    options = this.base(span);
    options.scales.y = {
      ...options.scales.y,
      ...this.padded(points, ['out']),
      ticks: { ...options.scales.y.ticks, callback: degrees },
    };
    this.draw('outside', this.outRef, [this.series(points, 'out', true)], options);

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
    this.draw(
      'atmosphere',
      this.atmRef,
      [
        this.series(points, 'humidity', true),
        this.series(points, 'pressure', false, 'y1'),
      ],
      options,
    );
  }

  exportChart(key: string, format: ChartFormat) {
    const chart = this.charts[key];
    if (!chart) return;
    if (format === 'csv') exportChartCsv(chart, `climate-${key}`);
    else exportChartPng(chart, `climate-${key}`);
  }

  exportPeaksCsv() {
    const peaks = this.hotWaterPeaks();
    if (!peaks.length) return;
    downloadCsv(
      [
        [
          this.t('thPeak'),
          this.t('thDate'),
          this.t('thTemperature'),
          this.t('thInterval'),
        ],
        ...peaks.map((peak, index) => [
          index + 1,
          new Date(peak.t).toISOString(),
          peak.temperature.toFixed(1),
          this.formatInterval(peak.intervalMs),
        ]),
      ],
      'heating-peaks.csv',
    );
  }

  readonly hotWaterPeaks = computed(() => {
    const points = this.windowPoints();

    const peaks: {
      t: number;
      temperature: number;
      intervalMs: number | null;
    }[] = [];

    // A gap larger than a few sampling intervals means the sensor was offline;
    // don't let a missing stretch confirm a peak.
    const intervals = points
      .slice(1)
      .map((point, index) => point.t - points[index].t)
      .filter((value) => value > 0)
      .sort((a, b) => a - b);
    const median = intervals.length
      ? intervals[Math.floor(intervals.length / 2)]
      : 5 * 60_000;
    const maxGap = Math.max(median * 3, 15 * 60_000);

    let candidate: { t: number; temperature: number } | null = null;
    let previousTemperature: number | null = null;
    let lastTimestamp: number | null = null;
    let waitingForLow = false;

    for (const point of points) {
      const temperature = point.hot;

      if (temperature === null) {
        previousTemperature = null;
        continue;
      }

      if (lastTimestamp !== null && point.t - lastTimestamp > maxGap) {
        candidate = null;
        previousTemperature = null;
        waitingForLow = false;
      }
      lastTimestamp = point.t;

      // After a confirmed peak, wait for the cycle to cool down before
      // accepting another candidate. Otherwise every reading during the
      // cooldown above 45 °C becomes a fake peak.
      if (waitingForLow) {
        if (temperature <= PEAK_RESET) waitingForLow = false;
        previousTemperature = temperature;
        continue;
      }

      if (candidate === null) {
        if (temperature > PEAK_MIN) {
          candidate = { t: point.t, temperature };
        }
        previousTemperature = temperature;
        continue;
      }

      // A new higher temperature becomes the peak candidate.
      if (temperature > candidate.temperature) {
        candidate = { t: point.t, temperature };
      }

      // Confirm only after a drop of at least 7 °C from the candidate.
      if (
        previousTemperature !== null &&
        temperature < previousTemperature &&
        temperature <= candidate.temperature - PEAK_DROP
      ) {
        const previousPeak = peaks.at(-1);
        peaks.push({
          ...candidate,
          intervalMs: previousPeak ? candidate.t - previousPeak.t : null,
        });
        candidate = null;
        waitingForLow = true;
      }

      previousTemperature = temperature;
    }

    return peaks;
  });

  readonly averagePeakInterval = computed(() => {
    const peaks = this.hotWaterPeaks();
    const points = this.windowPoints();

    if (peaks.length < 2) return null;

    const intervals: number[] = [];

    for (let index = 1; index < peaks.length; index++) {
      const previous = peaks[index - 1];
      const current = peaks[index];

      // Check whether hot water dropped below 30°C between these two peaks.
      const droppedBelow30 = points.some(
        (point) =>
          point.t > previous.t &&
          point.t < current.t &&
          point.hot !== null &&
          point.hot < 30,
      );

      if (!droppedBelow30) {
        intervals.push(current.t - previous.t);
      }
    }

    if (!intervals.length) return null;

    return intervals.reduce((sum, ms) => sum + ms, 0) / intervals.length;
  });

  readonly peakStats = computed(() => {
    const peaks = this.hotWaterPeaks();
    if (!peaks.length) return null;
    const intervals = peaks
      .map((peak) => peak.intervalMs)
      .filter((value): value is number => value !== null);
    return {
      count: peaks.length,
      average: this.averagePeakInterval(),
      longest: intervals.length ? Math.max(...intervals) : null,
      shortest: intervals.length ? Math.min(...intervals) : null,
      last: peaks[peaks.length - 1],
      averageTemperature:
        peaks.reduce((sum, peak) => sum + peak.temperature, 0) / peaks.length,
    };
  });

  formatPeakDate(t: number): string {
    return new Date(t).toLocaleString(this.locale());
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
