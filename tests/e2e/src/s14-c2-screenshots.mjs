// Sprint 14 before and after screenshots of the C2 (S14-01, S14-06), Hebrew and English, 1440x900, on the offline fixture setup of
// c2-views.spec.mjs. `SHOTS_PHASE` is `before` or `after`. Run: `node tests/e2e/src/s14-c2-screenshots.mjs`.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const C2 = process.env.SAR_C2_URL ?? 'http://localhost:5173';
const phase = process.env.SHOTS_PHASE === 'after' ? 'after' : 'before';
const out = (name) =>
  fileURLToPath(
    new URL(`../../../docs/design/screenshots/s14/${phase}/${name}.png`, import.meta.url),
  );
const fixture = JSON.parse(
  readFileSync(new URL('../../../apps/c2-web/public/fixtures/demo.json', import.meta.url), 'utf8'),
);
const incidentId = fixture.snapshots.operations.incident.incidentId;
const views = { en: ['Overview', 'Searchers', 'Alerts'], he: ['סקירה', 'מחפשים', 'התרעות'] };

const browser = await chromium.launch({
  executablePath: process.env.E2E_CHROMIUM_PATH || undefined,
  args: ['--no-sandbox'],
});
try {
  for (const lang of ['he', 'en']) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.goto(`${C2}/incidents/${incidentId}`);
    await page.getByRole('button', { name: /^(Overview|סקירה)$/ }).waitFor();
    const current = await page.locator('html').getAttribute('lang');
    if (current !== lang) {
      await page.getByRole('button', { name: /^(Language|שפה)$/ }).click();
      await page.locator('select:visible').selectOption(lang);
      await page.keyboard.press('Escape');
    }
    await page.waitForTimeout(3000); // the fixture plays
    for (const [index, name] of views[lang].entries()) {
      await page.getByRole('button', { name, exact: true }).click();
      await page.waitForTimeout(800);
      await page.screenshot({
        path: out(`c2-${index + 1}-${['overview', 'searchers', 'alerts'][index]}.${lang}`),
      });
    }
    await context.close();
  }
} finally {
  await browser.close();
}
