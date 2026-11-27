/**
 * The only place that formats numbers, durations and coordinates (conventions §6 rule 9): `Intl` with
 * the active language, metric units. Times arrive in UTC and are shown in the local zone by callers.
 */

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "5 seconds ago" in the given language, in the largest whole unit; a clock that runs behind shows "now" as 0 seconds. */
export function formatAgo(elapsedMs: number, language: string): string {
  const formatter = new Intl.RelativeTimeFormat(language, { numeric: 'always', style: 'short' });
  const elapsed = Math.max(0, elapsedMs);
  if (elapsed < MINUTE) return formatter.format(-Math.floor(elapsed / SECOND), 'second');
  if (elapsed < HOUR) return formatter.format(-Math.floor(elapsed / MINUTE), 'minute');
  if (elapsed < DAY) return formatter.format(-Math.floor(elapsed / HOUR), 'hour');
  return formatter.format(-Math.floor(elapsed / DAY), 'day');
}

/** A percentage given as 0-100, for example battery level (0 decimals) or coverage % (1 decimal). */
export function formatPercent(percent: number, language: string, fractionDigits = 0): string {
  return new Intl.NumberFormat(language, {
    style: 'percent',
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(percent / 100);
}

/** A length in metres. */
export function formatMetres(metres: number, language: string): string {
  return new Intl.NumberFormat(language, {
    style: 'unit',
    unit: 'meter',
    unitDisplay: 'short',
    maximumFractionDigits: 0,
  }).format(metres);
}

/** WGS 84 coordinates in a fixed order and notation, shown left to right in every language. */
export function formatCoordinates(lat: number, lon: number): string {
  return `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
}

/** Formats a UTC RFC 3339 timestamp in the user's local time zone (NFR-1003, conventions §6 rule 9). */
export function formatDateTime(isoUtc: string, language: string): string {
  const date = new Date(isoUtc);
  if (Number.isNaN(date.getTime())) return isoUtc;
  return new Intl.DateTimeFormat(language, {
    dateStyle: 'short',
    timeStyle: 'medium',
  }).format(date);
}
