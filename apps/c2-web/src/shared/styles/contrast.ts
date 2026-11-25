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

export interface ContrastPair {
  text: string;
  background: string;
}

/** @returns problems for pairs below the minimum ratio or with unknown tokens */
export function checkContrast(
  css: string,
  pairs: readonly ContrastPair[],
  minimum = 4.5,
): string[] {
  const tokens = readHexTokens(css);
  const problems: string[] = [];
  for (const { text, background } of pairs) {
    const fg = tokens.get(text);
    const bg = tokens.get(background);
    if (!fg || !bg) {
      problems.push(`unknown token in pair ${text} on ${background}`);
      continue;
    }
    const ratio = contrastRatio(fg, bg);
    if (ratio < minimum) {
      problems.push(
        `${text} (${fg}) on ${background} (${bg}): ${ratio.toFixed(2)}:1 is below ${minimum}:1`,
      );
    }
  }
  return problems;
}
