/** WCAG 2.x contrast ratio between two sRGB colors (NFR-904: at least 4.5:1 for text). */

export function parseHex(hex: string): [number, number, number] {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m?.[1]) throw new Error(`not a hex color: ${hex}`);
  const full = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
  return [0, 2, 4].map((i) => Number.parseInt(full.slice(i, i + 2), 16)) as [
    number,
    number,
    number,
  ];
}

function luminance([r, g, b]: [number, number, number]): number {
  const channel = (v: number): number => {
    const s = v / 255;
    return s <= 0.039_28 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrastRatio(foreground: string, background: string): number {
  const a = luminance(parseHex(foreground));
  const b = luminance(parseHex(background));
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** Custom properties with hex values from a tokens file: `--name: #rrggbb;`. */
export function readHexTokens(css: string): Map<string, string> {
  const tokens = new Map<string, string>();
  for (const m of css.matchAll(/(--[a-z0-9-]+)\s*:\s*(#[0-9a-f]{3,6})\s*;/gi)) {
    if (m[1] && m[2]) tokens.set(m[1], m[2]);
  }
  return tokens;
}

/** Translucent custom properties: `rgb(r g b / a%)` (or the legacy `rgba(r, g, b, a)`), design §2.2. */
function readRgbaTokens(css: string): Map<string, [number, number, number, number]> {
  const tokens = new Map<string, [number, number, number, number]>();
  const modern =
    /(--[a-z0-9-]+)\s*:\s*rgb\(\s*(\d+)\s+(\d+)\s+(\d+)\s*\/\s*([\d.]+)(%?)\s*\)\s*;/gi;
  for (const m of css.matchAll(modern)) {
    if (m[1]) tokens.set(m[1], [Number(m[2]), Number(m[3]), Number(m[4]), alpha(m[5], m[6])]);
  }
  const legacy =
    /(--[a-z0-9-]+)\s*:\s*rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)\s*;/gi;
  for (const m of css.matchAll(legacy)) {
    if (m[1]) tokens.set(m[1], [Number(m[2]), Number(m[3]), Number(m[4]), alpha(m[5], '')]);
  }
  return tokens;
}

function alpha(value: string | undefined, percent: string | undefined): number {
  return percent ? Number(value) / 100 : Number(value);
}

const toHex = (channels: readonly number[]): string =>
  `#${channels
    .slice(0, 3)
    .map((c) => Math.round(c).toString(16).padStart(2, '0'))
    .join('')}`;

/** The color seen when a translucent color lies over an opaque one. */
export function compositeOver(
  [r, g, b, a]: readonly [number, number, number, number],
  under: string,
): string {
  const [ur, ug, ub] = parseHex(under);
  return toHex([r * a + ur * (1 - a), g * a + ug * (1 - a), b * a + ub * (1 - a)]);
}

export interface ContrastPair {
  text: string;
  /** An opaque hex token or a translucent rgba token (then `over` is required). */
  background: string;
  /** Opaque tokens the background is laid over: the darkest and the lightest map color. */
  over?: readonly string[];
}

/** @returns problems for pairs below the minimum ratio or with unknown tokens */
export function checkContrast(
  css: string,
  pairs: readonly ContrastPair[],
  minimum = 4.5,
): string[] {
  const tokens = readHexTokens(css);
  const translucent = readRgbaTokens(css);
  const problems: string[] = [];
  for (const { text, background, over } of pairs) {
    const fg = tokens.get(text);
    const solid = tokens.get(background);
    const glass = translucent.get(background);
    if (!fg || (!solid && !glass)) {
      problems.push(`unknown token in pair ${text} on ${background}`);
      continue;
    }
    // A translucent background is measured over every listed map color.
    const backgrounds: [string, string][] = [];
    if (solid) backgrounds.push([background, solid]);
    else if (glass) {
      if (!over || over.length === 0) {
        problems.push(`translucent ${background} needs "over" map colors`);
        continue;
      }
      for (const name of over) {
        const under = tokens.get(name);
        if (under) backgrounds.push([`${background} over ${name}`, compositeOver(glass, under)]);
        else problems.push(`unknown token ${name} in pair ${text} on ${background}`);
      }
    }
    for (const [label, bg] of backgrounds) {
      const ratio = contrastRatio(fg, bg);
      if (ratio < minimum) {
        problems.push(
          `${text} (${fg}) on ${label} (${bg}): ${ratio.toFixed(2)}:1 is below ${minimum}:1`,
        );
      }
    }
  }
  return problems;
}
