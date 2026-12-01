/** Glass effects switch (design §2.3): `data-glass="off"` on the app root turns blur off. */
export type GlassMode = 'on' | 'off';

export function applyGlass(root: HTMLElement, mode: GlassMode): void {
  if (mode === 'off') root.dataset.glass = 'off';
  else delete root.dataset.glass;
}

/** The OS setting wins as the initial value; the user menu (S6U-13) can change it. */
export function initialGlass(
  matchMedia: (query: string) => { matches: boolean } | undefined = (q) =>
    typeof globalThis.matchMedia === 'function' ? globalThis.matchMedia(q) : undefined,
): GlassMode {
  return matchMedia('(prefers-reduced-transparency: reduce)')?.matches ? 'off' : 'on';
}

/**
 * The glass mode of this session (design §2.3). The OS setting is the start value; the user menu switch
 * changes it for the session only (it is not stored, by design: a reload starts from the OS setting).
 */
let current: GlassMode | undefined;
const listeners = new Set<() => void>();

export function getGlassMode(): GlassMode {
  current ??= initialGlass();
  return current;
}

export function setGlassMode(mode: GlassMode): void {
  if (current === mode) return;
  current = mode;
  applyGlass(document.documentElement, mode);
  for (const listener of listeners) listener();
}

/** Applies the start value to the document once (called at app start). */
export function startGlass(): void {
  applyGlass(document.documentElement, getGlassMode());
}

export function subscribeGlass(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
