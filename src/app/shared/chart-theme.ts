import type { NumberLike } from './format';

export function cssVar(name: string): string {
  return getComputedStyle(document.documentElement)
    .getPropertyValue(name)
    .trim();
}

export function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/** Shared Chart.js options used by the dashboard line/bar charts. */
export function chartBase(locale: string): any {
  return {
    responsive: true,
    maintainAspectRatio: false,
    locale,
    animation: prefersReducedMotion() ? (false as const) : undefined,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: {
        position: 'bottom',
        labels: {
          color: cssVar('--muted'),
          usePointStyle: true,
          pointStyle: 'circle',
          boxWidth: 7,
          boxHeight: 7,
          padding: 18,
          font: { size: 10, weight: 600 },
        },
      },
      tooltip: {
        backgroundColor: '#08121c',
        borderColor: cssVar('--border'),
        borderWidth: 1,
        cornerRadius: 10,
        caretSize: 5,
        caretPadding: 6,
        boxPadding: 5,
        padding: 12,
        titleColor: '#fff',
        titleFont: { size: 11, weight: 700 },
        titleMarginBottom: 6,
        bodyColor: '#dce6ef',
        bodyFont: { size: 11 },
        bodySpacing: 5,
        displayColors: true,
        boxWidth: 7,
        boxHeight: 7,
      },
    },
    scales: {
      x: {
        grid: { display: false },
        ticks: {
          color: cssVar('--muted'),
          maxRotation: 0,
          autoSkip: true,
          maxTicksLimit: 8,
          font: { size: 10 },
          padding: 6,
        },
        border: { color: cssVar('--border') },
        offset: true,
      },
      y: {
        beginAtZero: true,
        grid: { color: '#26374766' },
        ticks: { color: cssVar('--muted'), font: { size: 10 }, padding: 6 },
        border: { display: false },
      },
    },
  };
}

export function axisTitle(text: string): any {
  return {
    display: true,
    text,
    color: cssVar('--muted'),
    font: { size: 10 },
  };
}

export function lineDataset(
  label: string,
  data: NumberLike[],
  color: string,
  fill = false,
  yAxisID = 'y',
): any {
  return {
    label,
    data,
    borderColor: color,
    backgroundColor: fill ? `${color}20` : color,
    borderWidth: 1.6,
    pointRadius: 0,
    pointHoverRadius: 4.5,
    pointHoverBorderWidth: 0,
    tension: 0.32,
    fill,
    yAxisID,
    spanGaps: true,
  };
}
