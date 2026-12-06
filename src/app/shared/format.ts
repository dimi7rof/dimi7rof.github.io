export type NumberLike = number | null | undefined;

const numberFormatters = new Map<string, Intl.NumberFormat>();

function formatter(locale: string, digits: number): Intl.NumberFormat {
  const key = `${locale}:${digits}`;
  let format = numberFormatters.get(key);
  if (!format) {
    format = new Intl.NumberFormat(locale, {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
    numberFormatters.set(key, format);
  }
  return format;
}

/** Locale-aware fixed-point number, or an em dash for missing values. */
export function formatNumber(
  value: NumberLike,
  digits: number,
  locale: string,
): string {
  if (value === null || value === undefined) return '—';
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return '—';
  return formatter(locale, digits).format(parsed);
}

/** Same as formatNumber, but prepends `+` for positive values. */
export function formatSigned(
  value: NumberLike,
  digits: number,
  locale: string,
  suffix = '',
): string {
  if (value === null || value === undefined) return '—';
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return '—';
  return `${parsed > 0 ? '+' : ''}${formatter(locale, digits).format(parsed)}${suffix}`;
}

export function localeOf(language: string): string {
  return language === 'bg' ? 'bg-BG' : 'en-GB';
}
