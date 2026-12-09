/** Instrument figure formats shared by the field and check-out screens (baseline B hero). */

/** `1:24:36` (hours without a leading zero, like the baseline B hero figure). */
export function formatScanTime(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const two = (value: number) => String(value).padStart(2, '0');
  return `${hours}:${two(minutes)}:${two(seconds)}`;
}

/** Meters under a kilometer, then kilometers with two decimals (`3.82 km`). */
export function formatDistance(meters: number): { value: string; unit: string } {
  if (meters < 1000) return { value: String(Math.round(meters)), unit: 'm' };
  return { value: (meters / 1000).toFixed(2), unit: 'km' };
}
