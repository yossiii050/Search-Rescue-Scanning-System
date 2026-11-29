/**
 * Project glyphs that the Tabler set does not have (design §2.5). Drawn on the 24 px grid for a
 * 1.5 px stroke. The path data is plain strings so the map icon atlas can render the same shapes.
 */
export interface Glyph {
  readonly paths: readonly string[];
}

const PISTOL_GLYPH: Glyph = {
  paths: ['M3 7h17v4h-7l-1.2 1.6V19a1 1 0 0 1-1 1H8.2a1 1 0 0 1-1-1v-6.4L5.5 11H3z'],
};

/** Incident Commander: two small stars (prepared, not shown until OQ-042 is resolved). */
const DOUBLE_STAR_GLYPH: Glyph = {
  paths: [
    'M12 2L13.22 5.52L16.95 5.59L13.98 7.84L15.06 11.41L12 9.28L8.94 11.41L10.02 7.84L7.05 5.59L10.78 5.52Z',
    'M12 11.8L13.22 15.32L16.95 15.39L13.98 17.64L15.06 21.21L12 19.08L8.94 21.21L10.02 17.64L7.05 15.39L10.78 15.32Z',
  ],
};

/** Ambulance (Tabler, MIT): the medic badge. A project copy so the map atlas draws the same shape as the DOM icon. */
const MEDIC_GLYPH: Glyph = {
  paths: [
    'M5 17a2 2 0 1 0 4 0a2 2 0 1 0 -4 0',
    'M15 17a2 2 0 1 0 4 0a2 2 0 1 0 -4 0',
    'M5 17h-2v-11a1 1 0 0 1 1 -1h9v12m-4 0h6m4 0h2v-6h-8m0 -5h5l3 5',
    'M6 10h4m-2 -2v4',
  ],
};

/** Single star: the Team Leader badge. */
const LEADER_GLYPH: Glyph = {
  paths: [
    'M12 3L14.12 9.09L20.56 9.22L15.42 13.11L17.29 19.28L12 15.6L6.71 19.28L8.58 13.11L3.44 9.22L9.88 9.09Z',
  ],
};

/** The role glyphs by role, shared by the DOM badges and the map atlas (design §4.3). */
export const ROLE_GLYPHS = {
  medic: MEDIC_GLYPH,
  armed: PISTOL_GLYPH,
  leader: LEADER_GLYPH,
  commander: DOUBLE_STAR_GLYPH,
} as const;
