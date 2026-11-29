/**
 * The one helper that turns a design token into a color string for code that cannot use CSS, such
 * as map style layers (conventions §5 rule 8). Colors are defined only in `tokens.css`.
 */
export function readTokenColor(token: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
  if (value === '') throw new Error(`Design token ${token} is not defined`);
  return value;
}

export type Rgba = [red: number, green: number, blue: number, alpha: number];

/** Parses `#rgb`, `#rrggbb`, `#rrggbbaa`, and `rgb()`/`rgba()` into 0-255 channels (alpha 0-255). */
export function parseCssColor(value: string): Rgba {
  const text = value.trim();
  const hex = /^#([0-9a-f]{3,8})$/i.exec(text)?.[1];
  if (hex && (hex.length === 3 || hex.length === 6 || hex.length === 8)) {
    const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
    const channel = (i: number) => Number.parseInt(full.slice(i * 2, i * 2 + 2), 16);
    return [channel(0), channel(1), channel(2), full.length === 8 ? channel(3) : 255];
  }
  const functional =
    /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i.exec(text);
  if (functional) {
    const [, r = '0', g = '0', b = '0', a] = functional;
    const alpha =
      a === undefined ? 1 : a.endsWith('%') ? Number.parseFloat(a) / 100 : Number.parseFloat(a);
    return [Number(r), Number(g), Number(b), Math.round(alpha * 255)];
  }
  throw new Error(`Cannot read the color ${JSON.stringify(value)}`);
}

/** A design token as numeric RGBA, for renderers that cannot use CSS colors (deck.gl, conventions §5 rule 8). */
export function readTokenRgba(token: string): Rgba {
  return parseCssColor(readTokenColor(token));
}

/** A plain number token (for example `--dim-unselected: 0.6`). */
export function readTokenNumber(token: string): number {
  const value = Number.parseFloat(readTokenColor(token));
  if (Number.isNaN(value)) throw new Error(`Design token ${token} is not a number`);
  return value;
}
