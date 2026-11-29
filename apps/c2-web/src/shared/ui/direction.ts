export type Side = 'start' | 'end';

/** The reading direction of the document (set by the language switch, conventions §6 rule 5). */
export function documentDirection(): 'ltr' | 'rtl' {
  return document.documentElement.dir === 'rtl' ? 'rtl' : 'ltr';
}

/**
 * Horizontal offset sign for something that enters from the inline `side`: -1 is the physical left.
 * Slide animations use this helper, never a physical direction (conventions §6 rule 6).
 */
export function slideFrom(side: Side, dir: 'ltr' | 'rtl' = documentDirection()): -1 | 1 {
  const startIsLeft = dir === 'ltr';
  return (side === 'start') === startIsLeft ? -1 : 1;
}
