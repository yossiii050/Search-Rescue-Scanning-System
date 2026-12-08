/** Shared bits of the messages feature (S8-26). */

/** HH:MM for toast and takeover times. */
export function formatClock(iso: string, locale: string): string {
  return new Date(iso).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
}
