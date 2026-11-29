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
