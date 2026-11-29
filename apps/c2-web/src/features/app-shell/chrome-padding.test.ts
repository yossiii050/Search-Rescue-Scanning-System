import { describe, expect, test } from 'vitest';
import { paddingFromChrome, type ChromeItem } from './chrome-padding';

const map = { left: 0, top: 0, right: 1000, bottom: 800 };
const rail: ChromeItem = { edge: 'start', left: 12, top: 12, right: 68, bottom: 788 };
const panel: ChromeItem = { edge: 'start', left: 80, top: 68, right: 440, bottom: 750 };
const bar: ChromeItem = { edge: 'top', left: 80, top: 12, right: 940, bottom: 60 };

describe('paddingFromChrome (S6U-05)', () => {
  test('collapsed panel: the rail and the top bar are counted', () => {
    expect(paddingFromChrome(map, [rail, bar], 'ltr')).toEqual({
      top: 60,
      bottom: 0,
      left: 68,
      right: 0,
    });
  });

  test('open panel: the panel widens the start side', () => {
    expect(paddingFromChrome(map, [rail, panel, bar], 'ltr').left).toBe(440);
  });

  test('start is the right side in RTL, end the left (mirrored layout)', () => {
    const railRtl: ChromeItem = { edge: 'start', left: 932, top: 12, right: 988, bottom: 788 };
    const panelRtl: ChromeItem = { edge: 'start', left: 560, top: 68, right: 920, bottom: 750 };
    const dock: ChromeItem = { edge: 'end', left: 12, top: 70, right: 320, bottom: 300 };
    expect(paddingFromChrome(map, [railRtl, panelRtl, dock], 'rtl')).toEqual({
      top: 0,
      bottom: 0,
      right: 440,
      left: 320,
    });
  });

  test('never negative, and nothing on an edge means no padding', () => {
    expect(paddingFromChrome(map, [], 'ltr')).toEqual({ top: 0, bottom: 0, left: 0, right: 0 });
  });
});

describe('readChromePadding from the DOM (the rail counts when the panel is collapsed)', () => {
  test('the marked rail and top bar are read; a hidden element is ignored', async () => {
    const { readChromePadding } = await import('./chrome-padding');
    const root = document.createElement('div');
    const rect = (el: HTMLElement, r: Partial<DOMRect>) =>
      (el.getBoundingClientRect = () =>
        ({ width: 1, height: 1, left: 0, top: 0, right: 1, bottom: 1, ...r }) as DOMRect);
    rect(root, { left: 0, top: 0, right: 1000, bottom: 800, width: 1000, height: 800 });
    const make = (edge: string, r: Partial<DOMRect>) => {
      const el = document.createElement('div');
      el.dataset.chromeEdge = edge;
      rect(el, r);
      root.append(el);
    };
    make('start', { left: 12, top: 12, right: 68, bottom: 788, width: 56, height: 776 });
    make('top', { left: 80, top: 12, right: 900, bottom: 60, width: 820, height: 48 });
    make('start', { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }); // not shown
    expect(readChromePadding(root, 'ltr')).toEqual({ top: 60, bottom: 0, left: 68, right: 0 });
    expect(readChromePadding(root, 'rtl')).toMatchObject({ right: 1000 - 12 });
  });
});
