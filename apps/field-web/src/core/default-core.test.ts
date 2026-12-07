// The gateway switch of the app's core (VITE_FIELD_GATEWAY): only gateways that exist are accepted.
import { expect, test } from 'vitest';
import { selectGateway } from './default-core';

test('unset or empty selects the loopback', () => {
  expect(selectGateway(undefined)).toBe('loopback');
  expect(selectGateway('')).toBe('loopback');
  expect(selectGateway(' loopback ')).toBe('loopback');
});

test('http selects the HTTP gateway (S8-12)', () => {
  expect(selectGateway('http')).toBe('http');
  expect(selectGateway(' http ')).toBe('http');
});

test('typos fail loudly instead of falling back', () => {
  expect(() => selectGateway('loopbak')).toThrow(/VITE_FIELD_GATEWAY=loopbak is not available/);
  expect(() => selectGateway('https')).toThrow(/VITE_FIELD_GATEWAY=https/);
});
