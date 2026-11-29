import type { MarkerShape, RoleCode } from '../../map-layers';
import { ROLE_GLYPHS } from '../../../shared/ui';

const CELL = 64;
const SHAPES: readonly MarkerShape[] = ['dot', 'ring', 'cross', 'diamond', 'square', 'triangle'];
/** Role badges (the same glyph paths as the DOM badges) and the "+" of a participant with more roles. */
type BadgeIcon = `badge-${RoleCode}` | 'badge-more';
const BADGES: readonly BadgeIcon[] = [
  'badge-commander',
  'badge-leader',
  'badge-medic',
  'badge-armed',
  'badge-more',
];
const GLYPH_GRID = 24;

export interface IconAtlas {
  /** The sprite sheet as a data URL, which is what the renderer loads. */
  url: string;
  mapping: Record<
    MarkerShape | BadgeIcon,
    { x: number; y: number; width: number; height: number; mask: true }
  >;
}

/**
 * The marker shapes as a white-on-transparent sprite sheet, tinted per marker by the renderer: a
 * filled dot, a hollow ring, a ring with a cross, a diamond, a square, and a triangle. Drawn at
 * runtime, so there are no image assets and no extra requests.
 */
export function createIconAtlas(): IconAtlas {
  const canvas = document.createElement('canvas');
  canvas.width = CELL * (SHAPES.length + BADGES.length);
  canvas.height = CELL;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('A 2D canvas is needed to draw the marker shapes');
  context.strokeStyle = 'white';
  context.fillStyle = 'white';
  context.lineCap = 'round';
  const mapping = {} as IconAtlas['mapping'];
  SHAPES.forEach((shape, index) => {
    const cx = index * CELL + CELL / 2;
    const cy = CELL / 2;
    mapping[shape] = { x: index * CELL, y: 0, width: CELL, height: CELL, mask: true };
    context.beginPath();
    if (shape === 'diamond') {
      context.moveTo(cx, cy - 26);
      context.lineTo(cx + 26, cy);
      context.lineTo(cx, cy + 26);
      context.lineTo(cx - 26, cy);
      context.closePath();
      context.fill();
      return;
    }
    if (shape === 'square') {
      context.lineWidth = 8;
      context.strokeRect(cx - 20, cy - 20, 40, 40);
      return;
    }
    if (shape === 'triangle') {
      context.moveTo(cx, cy - 24);
      context.lineTo(cx + 24, cy + 20);
      context.lineTo(cx - 24, cy + 20);
      context.closePath();
      context.fill();
      return;
    }
    if (shape === 'dot') {
      context.arc(cx, cy, 20, 0, Math.PI * 2);
      context.fill();
      return;
    }
    context.lineWidth = 8;
    context.arc(cx, cy, 24, 0, Math.PI * 2);
    context.stroke();
    if (shape === 'cross') {
      context.beginPath();
      context.moveTo(cx - 11, cy - 11);
      context.lineTo(cx + 11, cy + 11);
      context.moveTo(cx + 11, cy - 11);
      context.lineTo(cx - 11, cy + 11);
      context.stroke();
    }
  });
  BADGES.forEach((badge, index) => {
    const column = SHAPES.length + index;
    mapping[badge] = { x: column * CELL, y: 0, width: CELL, height: CELL, mask: true };
    context.save();
    context.translate(column * CELL, 0);
    context.scale(CELL / GLYPH_GRID, CELL / GLYPH_GRID);
    context.lineWidth = 1.75;
    context.lineJoin = 'round';
    context.lineCap = 'round';
    if (badge === 'badge-more') {
      // A plus: more roles than fit next to the marker.
      context.beginPath();
      context.moveTo(12, 5);
      context.lineTo(12, 19);
      context.moveTo(5, 12);
      context.lineTo(19, 12);
      context.stroke();
    } else {
      const role = badge.slice('badge-'.length) as RoleCode;
      for (const d of ROLE_GLYPHS[role].paths) context.stroke(new Path2D(d));
    }
    context.restore();
  });
  return { url: canvas.toDataURL('image/png'), mapping };
}
