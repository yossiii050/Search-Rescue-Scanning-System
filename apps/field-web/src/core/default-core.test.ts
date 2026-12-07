// The switches of the app's core (VITE_FIELD_GATEWAY, VITE_FIELD_LOCATION): only values that exist are accepted.
import { expect, test } from 'vitest';
import { selectGateway, selectLocationSource } from './default-core';

test('unset or empty selects the loopback', () => {
  expect(selectGateway(undefined)).toBe('loopback');
  expect(selectGateway('')).toBe('loopback');
  expect(selectGateway(' loopback ')).toBe('loopback');
});

test('http before S8-12 and typos fail loudly instead of falling back', () => {
  expect(() => selectGateway('http')).toThrow(/VITE_FIELD_GATEWAY=http is not available/);
  expect(() => selectGateway('loopbak')).toThrow(/VITE_FIELD_GATEWAY=loopbak/);
});

test('the location source defaults to the replay track; gnss selects the browser; typos fail loudly', () => {
  expect(selectLocationSource(undefined)).toBe('replay');
  expect(selectLocationSource(' ')).toBe('replay');
  expect(selectLocationSource('gnss')).toBe('gnss');
  expect(() => selectLocationSource('gps')).toThrow(/VITE_FIELD_LOCATION=gps is not available/);
});
