/** The origin the app is served from (`https://host:port`); empty outside a browser (Node tests). */
export function pageOrigin(): string {
  return typeof window === 'undefined' ? '' : window.location.origin;
}
