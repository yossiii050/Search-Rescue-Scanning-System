import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, expect } from 'vitest';
import { takeMissingKeys } from './missing-keys';

afterEach(() => {
  // A text missing in the active language shows as a raw key (for example `card.details`): fail the test.
  expect(takeMissingKeys(), 'keys without a translation in the rendered language').toEqual([]);

  // Some test files run in the node environment (no DOM): nothing to reset there.
  if (typeof document === 'undefined') return;
  cleanup();
  globalThis.localStorage.clear();
  document.documentElement.lang = 'en';
  document.documentElement.dir = 'ltr';
});
