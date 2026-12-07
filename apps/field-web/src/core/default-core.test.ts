// The switches of the app's core (VITE_FIELD_GATEWAY, VITE_FIELD_LOCATION, VITE_FIELD_AUTH): only values that exist are accepted.
import { expect, test } from 'vitest';
import { selectAuth, selectGateway, selectLocationSource } from './default-core';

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

test('the sign-in defaults to the fixture user; keycloak selects Keycloak; typos fail loudly', () => {
  expect(selectAuth(undefined)).toBe('fixture');
  expect(selectAuth('')).toBe('fixture');
  expect(selectAuth(' keycloak ')).toBe('keycloak');
  expect(() => selectAuth('oidc')).toThrow(/VITE_FIELD_AUTH=oidc is not available/);
});
