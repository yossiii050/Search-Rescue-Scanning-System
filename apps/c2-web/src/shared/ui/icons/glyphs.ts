/**
 * Project glyphs that the Tabler set does not have (design §2.5). Drawn on the 24 px grid for a
 * 1.5 px stroke. The path data is plain strings so the map icon atlas can render the same shapes.
 */
export interface Glyph {
  readonly paths: readonly string[];
}

export const PISTOL_GLYPH: Glyph = {
  paths: ['M3 7h17v4h-7l-1.2 1.6V19a1 1 0 0 1-1 1H8.2a1 1 0 0 1-1-1v-6.4L5.5 11H3z'],
};

/** Incident Commander: two small stars (prepared, not shown until OQ-042 is resolved). */
export const DOUBLE_STAR_GLYPH: Glyph = {
  paths: [
    'M12 2L13.22 5.52L16.95 5.59L13.98 7.84L15.06 11.41L12 9.28L8.94 11.41L10.02 7.84L7.05 5.59L10.78 5.52Z',
    'M12 11.8L13.22 15.32L16.95 15.39L13.98 17.64L15.06 21.21L12 19.08L8.94 21.21L10.02 17.64L7.05 15.39L10.78 15.32Z',
  ],
};
