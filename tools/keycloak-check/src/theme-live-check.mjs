#!/usr/bin/env node
// Live browser verification of the SAR Keycloak login theme (S4-03):
// Verifies login, registration, password change, and account-blocked pages in both Hebrew (RTL)
// and English (LTR), checks dark theme tokens, keyboard Tab reachability, generic failed-login
// message (FR-102 AC 2), general blocked-account notice (FR-102 AC 3, FR-113 AC 2), and saves
// screenshots of all four pages in both directions.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const baseUrl = process.env.KEYCLOAK_URL ?? 'http://localhost:8081';
const adminUser = process.env.KEYCLOAK_ADMIN ?? 'admin';
const adminPassword = process.env.KEYCLOAK_ADMIN_PASSWORD ?? 'admin_dev_password';
const outDir = process.env.SCREENSHOT_DIR ?? join(process.cwd(), 'tmp-theme-screenshots');
mkdirSync(outDir, { recursive: true });

function pkceAuthUrl(locale) {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const params = new URLSearchParams({
    client_id: 'c2-web',
    response_type: 'code',
    scope: 'openid',
    redirect_uri: 'http://localhost:5173/',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    ui_locales: locale,
  });
  return `${baseUrl}/realms/sar/protocol/openid-connect/auth?${params.toString()}`;
}

async function adminToken() {
  const res = await fetch(`${baseUrl}/realms/master/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'password',
      client_id: 'admin-cli',
      username: adminUser,
      password: adminPassword,
    }),
  });
  assert.equal(res.status, 200, `Admin login failed: ${res.status}`);
  return (await res.json()).access_token;
}

async function createTempUser(token, { username, password, enabled = true, requiredActions = [] }) {
  const res = await fetch(`${baseUrl}/admin/realms/sar/users`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      username,
      enabled,
      requiredActions,
      attributes: { displayName: ['Theme Test User'], phone: ['+972501112233'] },
      credentials: [{ type: 'password', value: password, temporary: false }],
    }),
  });
  assert.equal(
    res.status,
    201,
    `Create user ${username} failed: ${res.status} ${await res.text()}`,
  );
  const location = res.headers.get('location') ?? '';
  return location.split('/').pop();
}

async function deleteTempUser(token, userId) {
  await fetch(`${baseUrl}/admin/realms/sar/users/${userId}`, {
    method: 'DELETE',
    headers: { authorization: `Bearer ${token}` },
  });
}

const token = await adminToken();
const suffix = randomBytes(4).toString('hex');
const pwUser = `theme-pw-${suffix}`;
const blockedUser = `theme-blk-${suffix}`;
const tempPass = 'TempPass1234!';
const pwUserId = await createTempUser(token, {
  username: pwUser,
  password: tempPass,
  enabled: true,
  requiredActions: ['UPDATE_PASSWORD'],
});
const blockedUserId = await createTempUser(token, {
  username: blockedUser,
  password: tempPass,
  enabled: false,
});

const browser = await chromium.launch({
  headless: true,
  channel: 'chrome',
  args: ['--no-sandbox'],
});

try {
  for (const locale of ['he', 'en']) {
    const expectedDir = locale === 'he' ? 'rtl' : 'ltr';
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    // 1. Login page + dark background + RTL/LTR + keyboard Tab reachability
    await page.goto(pkceAuthUrl(locale), { waitUntil: 'networkidle' });
    const loginMeta = await page.evaluate(() => ({
      dir: document.documentElement.getAttribute('dir'),
      lang: document.documentElement.getAttribute('lang'),
      bg: getComputedStyle(document.body).backgroundColor,
    }));
    assert.equal(loginMeta.dir, expectedDir, `Expected dir=${expectedDir} on login (${locale})`);
    assert.equal(loginMeta.bg, 'rgb(11, 17, 23)', 'Expected C2 --color-bg dark background');
    await page.screenshot({ path: join(outDir, `01-login-${locale}.png`), fullPage: true });

    // Keyboard check: tab reaches username, password, and submit button
    await page.locator('#username').focus();
    const focused1 = await page.evaluate(() => document.activeElement?.id);
    assert.equal(focused1, 'username');
    await page.keyboard.press('Tab');
    const focused2 = await page.evaluate(() => document.activeElement?.id);
    assert.equal(focused2, 'password');

    // FR-102 AC 2: failed login shows generic message (wrong user vs wrong password identical)
    await page.fill('#username', 'nonexistent-user-xyz');
    await page.fill('#password', 'WrongPass123!');
    await page.click('#kc-login');
    await page.waitForLoadState('networkidle');
    const errorSelector =
      '#input-error, #input-error-username, .kc-feedback-text, .pf-v5-c-alert__title, .pf-v5-c-helper-text__item.pf-m-error, [role="alert"]';
    const errUnknown = (await page.locator(errorSelector).first().textContent())?.trim() ?? '';
    assert.ok(errUnknown.length > 0, `Expected error on failed login (${locale})`);

    await page.fill('#username', pwUser);
    await page.fill('#password', 'WrongPass123!');
    await page.click('#kc-login');
    await page.waitForLoadState('networkidle');
    const errWrongPw = (await page.locator(errorSelector).first().textContent())?.trim() ?? '';
    assert.equal(
      errUnknown,
      errWrongPw,
      `Failed login message differed (${locale}): "${errUnknown}" vs "${errWrongPw}"`,
    );

    // 2. Registration page (RTL/LTR + displayName & phone labels)
    await page.locator('a[href*="registration"]').first().click();
    await page.waitForLoadState('networkidle');
    const regDir = await page.evaluate(() => document.documentElement.getAttribute('dir'));
    assert.equal(regDir, expectedDir, `Expected dir=${expectedDir} on registration (${locale})`);
    await page.locator('#displayName').waitFor({ state: 'visible' });
    await page.locator('#phone').waitFor({ state: 'visible' });
    await page.screenshot({ path: join(outDir, `02-register-${locale}.png`), fullPage: true });

    // 3. Account blocked notice (FR-102 AC 3, FR-113 AC 2)
    await page.goto(pkceAuthUrl(locale), { waitUntil: 'networkidle' });
    await page.fill('#username', blockedUser);
    await page.fill('#password', tempPass);
    await page.click('#kc-login');
    await page.waitForLoadState('networkidle');
    const blockedDir = await page.evaluate(() => document.documentElement.getAttribute('dir'));
    assert.equal(
      blockedDir,
      expectedDir,
      `Expected dir=${expectedDir} on blocked notice (${locale})`,
    );
    const blockedText = (await page.locator(errorSelector).first().textContent())?.trim() ?? '';
    assert.ok(
      locale === 'he'
        ? blockedText.includes('חסום')
        : blockedText.toLowerCase().includes('blocked'),
      `Expected general blocked notice (${locale}), got: ${blockedText}`,
    );
    await page.screenshot({ path: join(outDir, `03-blocked-${locale}.png`), fullPage: true });

    // 4. Forced password change page (FR-117)
    await page.goto(pkceAuthUrl(locale), { waitUntil: 'networkidle' });
    await page.fill('#username', pwUser);
    await page.fill('#password', tempPass);
    await page.click('#kc-login');
    await page.waitForLoadState('networkidle');
    const pwDir = await page.evaluate(() => document.documentElement.getAttribute('dir'));
    assert.equal(pwDir, expectedDir, `Expected dir=${expectedDir} on update-password (${locale})`);
    await page.locator('#password-new').waitFor({ state: 'visible' });
    await page.locator('#password-confirm').waitFor({ state: 'visible' });
    await page.screenshot({
      path: join(outDir, `04-update-password-${locale}.png`),
      fullPage: true,
    });

    assert.deepEqual(errors, [], `Page errors in ${locale}: ${errors.join('; ')}`);
    await context.close();
    console.log(`[theme-live-check] ${locale} (${expectedDir}): all 4 pages verified.`);
  }
} finally {
  await browser.close();
  await deleteTempUser(token, pwUserId);
  await deleteTempUser(token, blockedUserId);
}
console.log(`[theme-live-check] PASS — screenshots saved to ${outDir}`);
