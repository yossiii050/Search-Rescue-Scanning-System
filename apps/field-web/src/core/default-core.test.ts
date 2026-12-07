// The gateway switch of the app's core (VITE_FIELD_GATEWAY): only gateways that exist are accepted.
import { expect, test } from 'vitest';
import { selectGateway } from './default-core';

test('unset or empty selects the loopback', () => {
  expect(selectGateway(undefined)).toBe('loopback');
  expect(selectGateway('')).toBe('loopback');
  expect(selectGateway(' loopback ')).toBe('loopback');
});

test('http before S8-12 and typos fail loudly instead of falling back', () => {
  expect(() => selectGateway('http')).toThrow(/VITE_FIELD_GATEWAY=http is not available/);
  expect(() => selectGateway('loopbak')).toThrow(/VITE_FIELD_GATEWAY=loopbak/);
});
