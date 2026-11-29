/** Glass effects switch (design §2.3): `data-glass="off"` on the app root turns blur off. */
export type GlassMode = 'on' | 'off';

export function applyGlass(root: HTMLElement, mode: GlassMode): void {
  if (mode === 'off') root.dataset.glass = 'off';
  else delete root.dataset.glass;
}

/** The OS setting wins as the initial value; the user menu (S6U-13) can change it. */
export function initialGlass(
  matchMedia: (query: string) => { matches: boolean } = (q) => globalThis.matchMedia(q),
): GlassMode {
  return matchMedia('(prefers-reduced-transparency: reduce)').matches ? 'off' : 'on';
}
