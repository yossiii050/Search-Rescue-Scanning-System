/** Motion tokens read from the CSS custom properties (tokens.css is the single source, design §5). */
// Fallbacks (jsdom has no stylesheet) must equal the values in shared/styles/tokens.css.
const FALLBACK_MS: Record<string, number> = {
  '--duration-fast': 150,
  '--duration-base': 220,
  '--duration-slow': 360,
  '--duration-camera': 1200,
};

export function durationSeconds(token: keyof typeof FALLBACK_MS | string): number {
  const raw = globalThis.getComputedStyle(document.documentElement).getPropertyValue(token).trim();
  const ms = raw.endsWith('ms') ? Number.parseFloat(raw) : Number.NaN;
  return (Number.isFinite(ms) ? ms : (FALLBACK_MS[token] ?? 220)) / 1000;
}

/** `--ease-out`, the easing of everything that enters. */
export const EASE_OUT: [number, number, number, number] = [0.2, 0.8, 0.2, 1];

/** The OS asks for less motion: fades and flights jump to their end state (design §5). */
export function prefersReducedMotion(): boolean {
  return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}
