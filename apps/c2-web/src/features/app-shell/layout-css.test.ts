import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

const css = (name: string): string => readFileSync(new URL(name, import.meta.url), 'utf8');

// jsdom does not lay out CSS, so the stacking contract of the sticky header and banner is asserted on the source.
describe('sticky header and EXERCISE banner never overlap (FR-217, NFR-1001)', () => {
  test('the header has a fixed size token; the banner sticks to the top because the incident screen has no header', () => {
    expect(css('shell-layout.module.css')).toMatch(/block-size:\s*var\(--size-header\)/);
    expect(css('exercise-banner.module.css')).toMatch(/inset-block-start:\s*0/);
    expect(css('screens.module.css')).toMatch(/\.incidentFrame[^}]*block-size:\s*100vb/);
  });

  test('the banner is above the content and below alerts in the z-index scale', () => {
    const tokens = css('../../shared/styles/tokens.css');
    const z = (name: string): number =>
      Number(new RegExp(`--z-${name}:\\s*(\\d+)`).exec(tokens)?.[1]);
    expect(z('banner')).toBeGreaterThan(z('header'));
    expect(z('banner')).toBeLessThan(z('alerts'));
  });
});

// The inline-end stack (dock and drone window) must end above the map controls (S6U-12 AC 3).
describe('the inline-end stack never runs into the map controls (S6U-12 AC 3)', () => {
  test('the stack is capped by the controls group height; it scrolls instead of overlapping', () => {
    const screen = css('incident-screen.module.css');
    expect(screen).toMatch(/\.endStack\s*\{[^}]*max-block-size:\s*calc\(100% - 4\.25rem - 20rem\)/);
    expect(screen).toMatch(/\.endStack\s*\{[^}]*overflow-block:\s*auto/);
    expect(css('../map-rendering/components/map-controls.module.css')).toMatch(
      /inset-block-end:\s*5\.5rem/,
    );
  });

  test('the drone window is positioned so its close button stays on the window', () => {
    expect(css('drone-window.module.css')).toMatch(/\.window\s*\{[^}]*position:\s*relative/);
  });
});

// Page transitions (S6U-13 AC 1 and 2): a route change fades in with --duration-slow; reduced motion removes it.
describe('route transitions (S6U-13)', () => {
  test('the content fades in with the slow duration token, and reduced motion removes the animation', () => {
    const shell = css('shell-layout.module.css');
    expect(shell).toMatch(/\.routeFade\s*\{[^}]*animation:\s*route-fade var\(--duration-slow\)/);
    expect(shell).toMatch(
      /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.routeFade\s*\{\s*animation:\s*none;/,
    );
  });
});

// The end stack scrolls instead of squeezing its windows (the drone window and the dock keep their size).
describe('the inline-end stack keeps its windows at full size', () => {
  test('the drone window and the dock do not shrink in the column', () => {
    expect(css('drone-window.module.css')).toMatch(/\.window\s*\{[^}]*flex:\s*none/);
    expect(css('chat-dock.module.css')).toMatch(/\.dock\s*\{[^}]*flex:\s*none/);
    expect(css('incident-screen.module.css')).toMatch(/\.endStack\s*\{[^}]*inline-size:\s*420px/);
  });
});
