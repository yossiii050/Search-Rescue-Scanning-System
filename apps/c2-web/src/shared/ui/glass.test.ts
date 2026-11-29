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
