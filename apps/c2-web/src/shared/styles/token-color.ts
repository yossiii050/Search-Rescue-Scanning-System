/**
 * The one helper that turns a design token into a color string for code that cannot use CSS, such
 * as map style layers (conventions §5 rule 8). Colors are defined only in `tokens.css`.
 */
export function readTokenColor(token: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
  if (value === '') throw new Error(`Design token ${token} is not defined`);
  return value;
}
