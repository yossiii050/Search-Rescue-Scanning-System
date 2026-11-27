import assert from 'node:assert/strict';
import test from 'node:test';
import { createClientCredentialsProvider } from './client.mjs';

test('caches tokens and refreshes proactively across 30 minutes (6 lifetimes, S4-12 AC 1)', async () => {
  let clockMs = Date.parse('2026-11-27T12:00:00Z');
  let issued = 0;
  const expiries = new Map();

  const provider = createClientCredentialsProvider({
    tokenUrl: 'http://auth.test/realms/sar/protocol/openid-connect/token',
    clientId: 'simulator',
    clientSecret: 'test-secret',
    refreshAheadSec: 30,
    now: () => clockMs,
    fetchImpl: async () => {
      issued += 1;
      const token = `demo-token-${issued}`;
      expiries.set(token, clockMs + 300_000);
      return new Response(JSON.stringify({ access_token: token, expires_in: 300 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });

  // 36 calls spaced 50 s apart = 30 minutes (6 × 5-minute token lifetimes).
  for (let i = 0; i < 36; i += 1) {
    const token = await provider.getToken();
    assert.ok(clockMs < expiries.get(token), `token ${token} must not be expired at step ${i}`);
    clockMs += 50_000;
  }

  assert.ok(issued >= 6 && issued <= 8, `expected 6..8 token refreshes, got ${issued}`);
});

test('refuses to fetch when clientSecret is empty (S4-12 AC 2)', async () => {
  const provider = createClientCredentialsProvider({
    tokenUrl: 'http://auth.test/realms/sar/protocol/openid-connect/token',
    clientId: 'simulator',
    clientSecret: '',
  });

  await assert.rejects(() => provider.getToken(), /SIMULATOR_CLIENT_SECRET/);
});

test('invalidate forces a fresh token on next call', async () => {
  let issued = 0;
  const provider = createClientCredentialsProvider({
    tokenUrl: 'http://auth.test/realms/sar/protocol/openid-connect/token',
    clientId: 'simulator',
    clientSecret: 'test-secret',
    fetchImpl: async () => {
      issued += 1;
      return new Response(JSON.stringify({ access_token: `tok-${issued}`, expires_in: 300 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });

  const first = await provider.getToken();
  assert.equal(first, 'tok-1');
  assert.equal(await provider.getToken(), 'tok-1');
  provider.invalidate(first);
  assert.equal(await provider.getToken(), 'tok-2');
});
