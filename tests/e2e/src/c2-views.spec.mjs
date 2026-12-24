// Browser checks of the C2 incident screen navigation (Sprint 6-UI, S6U-14): the icon rail opens and
// collapses the side panel, a participant selection opens the floating card and Escape clears it, and the
// language switch mirrors the rail. Runs on the offline fixture setup: no backend, no Keycloak.
//
// Needs the C2 dev server in mock mode and a generated fixture:
//   npx sar-fixture-gen --out apps/c2-web/public/fixtures/demo.json
//   VITE_FEED=mock VITE_MOCK_FIXTURE_URL=/fixtures/demo.json VITE_MAP_VECTOR_TILEJSON=... \
//     VITE_MAP_TERRAIN_TILEJSON=... VITE_MAP_GLYPHS=... npm run dev -w @sar/c2-web
// Run: `npm run e2e:c2-views -w @sar/e2e`. E2E_CHROMIUM_PATH selects a Chromium binary.
// Not covered here: the dimming of the other markers and the glowing trail are map drawing (checked by
// their unit tests in map-rendering and by the runbook's screenshots).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { chromium } from 'playwright-core';

const C2 = process.env.SAR_C2_URL ?? 'http://localhost:5173';
const FIXTURE = new URL('../../../apps/c2-web/public/fixtures/demo.json', import.meta.url);

const incidentPath = () => {
  let fixture;
  try {
    fixture = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  } catch {
    throw new Error(
      'Missing apps/c2-web/public/fixtures/demo.json: run `npx sar-fixture-gen --out apps/c2-web/public/fixtures/demo.json`',
    );
  }
  return `/incidents/${fixture.snapshots.operations.incident.incidentId}`;
};

describe('C2 incident screen navigation (S6U-14, fixture setup)', { timeout: 300_000 }, () => {
  let browser;
  let page;
  const pageErrors = [];

  before(async () => {
    browser = await chromium.launch({
      executablePath: process.env.E2E_CHROMIUM_PATH || undefined,
      args: ['--no-sandbox'],
    });
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto(`${C2}${incidentPath()}`);
    await page.getByRole('button', { name: 'Searchers', exact: true }).waitFor();
  });

  after(async () => {
    await browser?.close();
  });

  const rail = (name) => page.getByRole('button', { name, exact: true });
  const panel = () => page.locator('aside');

  it('opens a view from the rail, switches views, and collapses on the active item', async () => {
    assert.equal(await panel().count(), 0, 'the panel starts closed');

    await rail('Searchers').click();
    await panel().waitFor();
    assert.equal(await panel().getAttribute('aria-label'), 'Searchers');

    await rail('Teams').click();
    await page.waitForFunction(
      () => document.querySelector('aside')?.getAttribute('aria-label') === 'Teams',
    );

    await rail('Teams').click();
    await panel().waitFor({ state: 'detached' });
  });

  it('selects a participant: the card opens; Escape clears the selection, then Escape closes the panel', async () => {
    await rail('Searchers').click();
    await panel().waitFor();

    await page.getByRole('button', { name: /^Sim-01 / }).click();
    await page.locator('[data-floating-card]').waitFor();

    await page.keyboard.press('Escape');
    await page.locator('[data-floating-card]').waitFor({ state: 'detached' });
    await panel().waitFor(); // the panel stays open after the selection is cleared

    await page.keyboard.press('Escape');
    await panel().waitFor({ state: 'detached' });
  });

  it('the language switch mirrors the rail to the inline-start edge', async () => {
    // On the incident screen the language choice is a popover of the rail's account group (no header).
    const chooseLanguage = async (code) => {
      await page.getByRole('button', { name: /^(Language|שפה)$/ }).click();
      await page.locator('select:visible').selectOption(code);
      await page.keyboard.press('Escape');
    };
    // The rail labels follow the language: the overview item is "Overview" or "מבט על".
    const railX = async () =>
      (await page.getByRole('button', { name: /^(Overview|סקירה)$/ }).boundingBox()).x;

    assert.equal(await page.locator('html').getAttribute('dir'), 'ltr');
    const enX = await railX();
    assert.ok(enX < 720, `rail on the left in English (x=${enX})`);

    await chooseLanguage('he');
    await page.waitForFunction(() => document.documentElement.dir === 'rtl');
    const heX = await railX();
    assert.ok(heX > 720, `rail on the right in Hebrew (x=${heX})`);

    await chooseLanguage('en');
    await page.waitForFunction(() => document.documentElement.dir === 'ltr');
  });

  it('renders without page errors', () => {
    assert.deepEqual(pageErrors, []);
  });
});
