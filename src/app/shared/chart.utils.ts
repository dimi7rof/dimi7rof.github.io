import { Chart, Plugin } from 'chart.js';
import './chart-register';

export type ChartStore = Record<string, Chart | undefined>;
export type ChartFormat = 'csv' | 'png';

const zoomControllers = new WeakMap<Chart, AbortController>();
const resizeObservers = new WeakMap<Chart, ResizeObserver>();

let crosshairRegistered = false;

/** Vertical crosshair at the hovered index. */
const crosshair: Plugin = {
  id: 'crosshair',
  afterDatasetsDraw(chart: any) {
    const active = chart.getActiveElements?.() ?? [];
    if (!active.length) return;
    const x = active[0].element.x;
    const { top, bottom } = chart.chartArea;
    const ctx = chart.ctx;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x, bottom);
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.stroke();
    ctx.restore();
  },
};

function ensurePlugins(): void {
  if (crosshairRegistered) return;
  Chart.register(crosshair);
  crosshairRegistered = true;
}

/** How long a chart tooltip / hint stays visible before it auto-hides. */
const TOOLTIP_AUTO_HIDE_MS = 4000;
/** Window after a touch in which synthetic mouse events must not re-show hints. */
const RECENT_TOUCH_MS = 500;

const tooltipTimers = new WeakMap<Chart, ReturnType<typeof setTimeout>>();
const lastTouchEnd = new WeakMap<Chart, number>();

function clearTooltipTimer(chart: Chart): void {
  const timer = tooltipTimers.get(chart);
  if (timer !== undefined) {
    clearTimeout(timer);
    tooltipTimers.delete(chart);
  }
}

/** Hide any active tooltip, crosshair and hovered points on a chart. */
function hideChartHints(chart: Chart): void {
  clearTooltipTimer(chart);
  const tooltip = (chart as any).tooltip;
  const active = chart.getActiveElements?.() ?? [];
  const tooltipActive = tooltip?.getActiveElements?.() ?? [];
  if (!active.length && !tooltipActive.length && (tooltip?.opacity ?? 0) === 0)
    return;
  chart.setActiveElements([]);
  tooltip?.setActiveElements?.([], { x: 0, y: 0 });
  chart.update('none');
}

function scheduleTooltipHide(chart: Chart): void {
  clearTooltipTimer(chart);
  tooltipTimers.set(
    chart,
    setTimeout(() => hideChartHints(chart), TOOLTIP_AUTO_HIDE_MS),
  );
}

/** Hide touch hints after a timeout or when the touch ends. */
function attachTooltipAutoHide(
  chart: Chart,
  controller: AbortController,
): void {
  const canvas = chart.canvas;
  const signal = controller.signal;

  const onTouchActivity = () => scheduleTooltipHide(chart);
  const onTouchEnd = () => {
    lastTouchEnd.set(chart, Date.now());
    hideChartHints(chart);
  };
  // Browsers fire synthetic mouse events after a touch; don't let them re-show hints.
  const onSyntheticMouse = () => {
    if (Date.now() - (lastTouchEnd.get(chart) ?? 0) < RECENT_TOUCH_MS)
      hideChartHints(chart);
  };
  const onMouseLeave = () => hideChartHints(chart);

  canvas.addEventListener('touchstart', onTouchActivity, { signal });
  canvas.addEventListener('touchmove', onTouchActivity, { signal });
  canvas.addEventListener('touchend', onTouchEnd, { signal });
  canvas.addEventListener('touchcancel', onTouchEnd, { signal });
  canvas.addEventListener('mousemove', onSyntheticMouse, { signal });
  canvas.addEventListener('click', onSyntheticMouse, { signal });
  canvas.addEventListener('mouseleave', onMouseLeave, { signal });
}

function dataBounds(chart: Chart): { min: number; max: number } | null {
  const scale: any = chart.scales['x'];
  if (!scale) return null;

  if (scale.type === 'time') {
    let min = Infinity;
    let max = -Infinity;
    chart.data.datasets.forEach((dataset) => {
      (dataset.data as any[]).forEach((point) => {
        const x = typeof point === 'object' && point ? point.x : null;
        if (typeof x === 'number' && Number.isFinite(x)) {
          min = Math.min(min, x);
          max = Math.max(max, x);
        }
      });
    });
    return Number.isFinite(min) && Number.isFinite(max) && max > min
      ? { min, max }
      : null;
  }

  const labels = chart.data.labels;
  if (!labels || labels.length < 2) return null;
  return { min: 0, max: labels.length - 1 };
}

/** Wheel zoom on the x axis + double-click reset. */
function attachZoom(chart: Chart): void {
  if (zoomControllers.has(chart)) return;
  const canvas = chart.canvas;
  const controller = new AbortController();
  zoomControllers.set(chart, controller);

  canvas.addEventListener(
    'wheel',
    (event: WheelEvent) => {
      const bounds = dataBounds(chart);
      if (!bounds) return;
      const rect = canvas.getBoundingClientRect();
      if (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      )
        return;

      const scale: any = chart.scales['x'];
      const min = Number(scale.min);
      const max = Number(scale.max);
      if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return;

      event.preventDefault();
      const ratio = Math.min(
        1,
        Math.max(0, (event.clientX - rect.left) / rect.width),
      );
      const anchor = min + (max - min) * ratio;
      const factor = event.deltaY > 0 ? 1.25 : 0.8;

      let nextMin = anchor - (anchor - min) * factor;
      let nextMax = anchor + (max - anchor) * factor;

      const full = bounds.max - bounds.min;
      if (nextMax - nextMin >= full) {
        nextMin = bounds.min;
        nextMax = bounds.max;
      } else {
        nextMin = Math.max(bounds.min, nextMin);
        nextMax = Math.min(bounds.max, nextMax);
      }
      if (nextMax - nextMin < full * 0.02) return;

      const scales: any = chart.options.scales;
      scales.x = { ...scales.x, min: nextMin, max: nextMax };
      chart.update('none');
    },
    { passive: false, signal: controller.signal },
  );

  canvas.addEventListener(
    'dblclick',
    () => {
      const scales: any = chart.options.scales;
      if (!scales?.x) return;
      const next = { ...scales.x };
      delete next.min;
      delete next.max;
      scales.x = next;
      chart.update();
    },
    { signal: controller.signal },
  );

  attachTooltipAutoHide(chart, controller);
}

/**
 * Re-measure the chart whenever its container changes size. Chart.js can miss
 * this on mobile (address bar, rotation, un-hiding a display:none wrapper),
 * leaving the canvas stuck at a stale size.
 */
function observeContainer(chart: Chart): void {
  const container = chart.canvas.parentElement;
  if (!container || typeof ResizeObserver === 'undefined') return;
  const observer = new ResizeObserver(() => {
    if (container.clientWidth > 0 && container.clientHeight > 0) chart.resize();
  });
  observer.observe(container);
  resizeObservers.set(chart, observer);
}

/**
 * Create a chart or update an existing one on the same canvas.
 * Reusing instances avoids the destroy/recreate flicker on every refresh.
 */
export function upsertChart(
  store: ChartStore,
  key: string,
  canvas: HTMLCanvasElement,
  config: any,
): Chart {
  ensurePlugins();
  const existing = store[key];
  if (existing && existing.canvas === canvas) {
    existing.data = config.data;
    existing.options = config.options;
    // Re-measure: the canvas may have been created or last sized while hidden.
    existing.resize();
    existing.update('none');
    return existing;
  }
  if (existing) destroyChart(store, key);

  const chart = new Chart(canvas, config);
  store[key] = chart;
  attachZoom(chart);
  observeContainer(chart);
  return chart;
}

export function destroyChart(store: ChartStore, key: string): void {
  const chart = store[key];
  if (!chart) return;
  zoomControllers.get(chart)?.abort();
  zoomControllers.delete(chart);
  resizeObservers.get(chart)?.disconnect();
  resizeObservers.delete(chart);
  clearTooltipTimer(chart);
  lastTouchEnd.delete(chart);
  chart.destroy();
  delete store[key];
}

export function destroyAllCharts(store: ChartStore): void {
  Object.keys(store).forEach((key) => destroyChart(store, key));
}

/** Simple trailing average that ignores null/NaN values. */
export function movingAverage(
  values: (number | null | undefined)[],
  window = 7,
): (number | null)[] {
  const out: (number | null)[] = [];
  const queue: number[] = [];
  for (const value of values) {
    if (value != null && Number.isFinite(value)) queue.push(value);
    while (queue.length > window) queue.shift();
    out.push(
      queue.length ? queue.reduce((sum, item) => sum + item, 0) / queue.length : null,
    );
  }
  return out;
}

function safeName(name: string): string {
  return name.replace(/[^a-z0-9-_]+/gi, '-').replace(/^-+|-+$/g, '') || 'chart';
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadCsv(
  rows: (string | number | null | undefined)[][],
  filename: string,
): void {
  const escape = (value: string | number | null | undefined) => {
    const text = value == null ? '' : String(value);
    return /[",\n;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const csv = rows.map((row) => row.map(escape).join(',')).join('\r\n');
  downloadBlob(new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' }), filename);
}

export function exportChartCsv(chart: Chart, name: string): void {
  const datasets = chart.data.datasets;
  const first = (datasets[0]?.data ?? []) as any[];
  const pointsAreObjects = first.some(
    (point) => typeof point === 'object' && point !== null,
  );

  if (pointsAreObjects) {
    // Time series can have different lengths per dataset (e.g. cross-season),
    // so align them by timestamp instead of by array index.
    const lookup = datasets.map((dataset) => {
      const map = new Map<number, number | null>();
      (dataset.data as any[]).forEach((point) => {
        if (point && typeof point === 'object') {
          const x = Number(point.x);
          if (Number.isFinite(x)) map.set(x, point.y ?? null);
        }
      });
      return map;
    });
    const stamps = [
      ...new Set(lookup.flatMap((map) => [...map.keys()])),
    ].sort((a, b) => a - b);

    // Charts that project dates onto a shared axis (e.g. the cross-season
    // comparison) provide a human-readable x label; prefer it to the raw x.
    const labels = new Map<number, string>();
    datasets.forEach((dataset) => {
      (dataset.data as any[]).forEach((point) => {
        if (!point || typeof point !== 'object') return;
        const x = Number(point.x);
        if (!Number.isFinite(x) || labels.has(x)) return;
        if (typeof point.xLabel === 'string') labels.set(x, point.xLabel);
      });
    });

    const rows: (string | number | null)[][] = [
      [
        labels.size ? 'date' : 'time',
        ...datasets.map((dataset) => dataset.label ?? ''),
      ],
      ...stamps.map((stamp) => [
        labels.get(stamp) ?? new Date(stamp).toISOString(),
        ...lookup.map((map) => map.get(stamp) ?? ''),
      ]),
    ];
    downloadCsv(rows, `${safeName(name)}.csv`);
    return;
  }

  const rows: (string | number | null | undefined)[][] = [
    ['label', ...datasets.map((dataset) => dataset.label ?? '')],
    ...(chart.data.labels ?? []).map((label, index) => [
      label as string,
      ...datasets.map((dataset) => {
        const value = (dataset.data as any[])[index];
        if (value == null) return '';
        return typeof value === 'object' ? (value.y ?? '') : value;
      }),
    ]),
  ];

  downloadCsv(rows, `${safeName(name)}.csv`);
}

export function exportChartPng(chart: Chart, name: string): void {
  const source = chart.canvas;
  const out = document.createElement('canvas');
  out.width = source.width;
  out.height = source.height;
  const ctx = out.getContext('2d');
  if (!ctx) return;
  ctx.fillStyle = '#0b1118';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(source, 0, 0);
  out.toBlob((blob) => {
    if (blob) downloadBlob(blob, `${safeName(name)}.png`);
  }, 'image/png');
}
