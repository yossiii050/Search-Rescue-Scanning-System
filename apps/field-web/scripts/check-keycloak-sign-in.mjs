// Sign-in with Keycloak against a running Compose stack (S8-06 AC 1, the automated half; the iPhone half is manual):
// serves the app with `vite` on port 5174 (the `field-web` client's redirect URI; FIELD_PUBLIC_ORIGIN for another) with VITE_FIELD_AUTH=keycloak,
// opens it in WebKit with an iPhone-like viewport, registers a new account on the hosted registration page, comes
// back signed in with the display name from `GET /v1/me`, survives a reload, then signs in again in a fresh browser
// with the same account. The developer panel (/__dev) shows the session store and has the sign-in button.
//   docker compose -f deploy/compose/compose.yaml --profile services up -d --wait
//   npm run test:keycloak -w @sar/field-web        (EDGE_PUBLIC_ORIGIN: default http://localhost:5000)
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { devices, webkit } from 'playwright-core';
import { createServer } from 'vite';

const edge = (process.env.EDGE_PUBLIC_ORIGIN ?? 'http://localhost:5000').replace(/\/$/, '');
process.env.VITE_FIELD_AUTH = 'keycloak';
process.env.VITE_FIELD_OIDC_AUTHORITY = `${edge}/auth/realms/sar`;
process.env.VITE_FIELD_API_BASE_URL = edge;

const root = fileURLToPath(new URL('..', import.meta.url));
const iphone = { ...devices['iPhone 15'], viewport: { width: 393, height: 852 } };
// FIELD_PUBLIC_ORIGIN (default http://localhost:5174) must be a redirect URI of the field-web client.
const app = (process.env.FIELD_PUBLIC_ORIGIN ?? 'http://localhost:5174').replace(/\/$/, '');
const server = await createServer({
  root,
  server: { port: Number(new URL(app).port || 80), strictPort: true },
});
await server.listen();
const browser = await webkit.launch();

const unique = Date.now().toString(36);
const account = {
  username: `field-${unique}`,
  password: 'Correct-Horse-3',
  displayName: `Field ${unique}`,
};
const session = async (page) => {
  await page.goto(`${app}/__dev`);
  const pre = page.locator('details', { has: page.locator('summary', { hasText: /^session$/ }) });
  await pre.locator('summary').click();
  await assert.doesNotReject(() =>
    pre.locator('pre').filter({ hasNotText: '"signing-in"' }).waitFor({ timeout: 15_000 }),
  );
  return JSON.parse(await pre.locator('pre').innerText());
};
// Back in the app: the code is exchanged and /v1/me answered once the profile is kept (the app's own page, not /__dev).
const backSignedIn = async (page) => {
  await page.waitForURL((url) => url.origin === app && !url.searchParams.has('code'), {
    timeout: 20_000,
  });
  await page.waitForFunction(() => localStorage.getItem('sar.field.me') !== null, null, {
    timeout: 20_000,
  });
};
const signInButton = (page) => page.getByRole('button', { name: 'Sign in (fixture user)' });

try {
  const first = await browser.newContext(iphone);
  const page = await first.newPage();
  assert.equal((await session(page)).status, 'signed-out');

  await signInButton(page).click();
  await page.waitForURL(/\/auth\/realms\/sar\/protocol\/openid-connect\/auth/);
  await page.locator('a[href*="login-actions/registration"]').click();
  await page.locator('#username').fill(account.username);
  await page.locator('#password').fill(account.password);
  await page.locator('#password-confirm').fill(account.password);
  await page.locator('[name="displayName"]').fill(account.displayName);
  await page.locator('[name="phone"]').fill('+972501234569');
  await page.locator('[type="submit"]').click();
  await backSignedIn(page);
  console.log('ok   registered on the hosted page and came back to the app');

  const registered = await session(page);
  assert.equal(registered.status, 'signed-in', JSON.stringify(registered));
  assert.equal(registered.user.displayName, account.displayName);
  assert.ok(Array.isArray(registered.user.capabilities));
  console.log(`ok   signed in from /v1/me as ${registered.user.displayName}`);

  await page.reload();
  assert.equal((await session(page)).status, 'signed-in');
  console.log('ok   still signed in after a reload');
  await first.close();

  const second = await browser.newContext(iphone);
  const again = await second.newPage();
  assert.equal((await session(again)).status, 'signed-out');
  await signInButton(again).click();
  await again.waitForURL(/\/auth\/realms\/sar\/protocol\/openid-connect\/auth/);
  await again.locator('#username').fill(account.username);
  await again.locator('#password').fill(account.password);
  await again.locator('[type="submit"]').click();
  await backSignedIn(again);
  const signedIn = await session(again);
  assert.equal(signedIn.status, 'signed-in');
  assert.equal(signedIn.user.displayName, account.displayName);
  console.log('ok   signed in again with the same account in a fresh browser');
  await second.close();
} finally {
  await browser.close();
  await server.close();
}
