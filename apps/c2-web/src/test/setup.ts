import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(() => {
  // Some test files run in the node environment (no DOM): nothing to reset there.
  if (typeof document === 'undefined') return;
  cleanup();
  globalThis.localStorage.clear();
  document.documentElement.lang = 'en';
  document.documentElement.dir = 'ltr';
});
