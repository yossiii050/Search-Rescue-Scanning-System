import { describe, expect, test } from 'vitest';
import { applyGlass, initialGlass } from './glass';

describe('glass mode (design §2.3)', () => {
  test('applyGlass sets and clears data-glass on the root', () => {
    const root = document.createElement('div');
    applyGlass(root, 'off');
    expect(root.dataset.glass).toBe('off');
    applyGlass(root, 'on');
    expect(root.dataset.glass).toBeUndefined();
  });

  test('reduced transparency starts with glass off', () => {
    expect(initialGlass(() => ({ matches: true }))).toBe('off');
    expect(initialGlass(() => ({ matches: false }))).toBe('on');
  });
});

describe('the session glass mode (S6U-13 AC 3)', () => {
  test('setGlassMode sets data-glass on the document root and notifies subscribers', async () => {
    const { setGlassMode, getGlassMode, subscribeGlass } = await import('./glass');
    const seen: string[] = [];
    const unsubscribe = subscribeGlass(() => seen.push(getGlassMode()));
    setGlassMode('off');
    expect(document.documentElement.dataset.glass).toBe('off');
    setGlassMode('on');
    expect(document.documentElement.dataset.glass).toBeUndefined();
    expect(seen).toEqual(['off', 'on']);
    unsubscribe();
    setGlassMode('off');
    expect(seen).toEqual(['off', 'on']);
    setGlassMode('on');
  });
});
