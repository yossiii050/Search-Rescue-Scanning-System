import path from 'node:path';
import { test, type Page } from '@playwright/test';
import { fire, label, signIn, joinIncident, startScan, useLanguage, type Lang } from './helpers';

/**
 * Sprint 14 before and after screenshots (S14-01, S14-06) of the main field screens, Hebrew and English, 393x852.
 * `SHOTS_PHASE` is `before` or `after`. It runs in Chromium, so both phases must use the same browser.
 */
test.use({ browserName: 'chromium' });
// A tool for producing the pictures, not a check: it runs only when a phase is asked for (CI has no Chromium).
test.skip(!process.env.SHOTS_PHASE, 'set SHOTS_PHASE to take the screenshots');

const DIR = path.join(
  import.meta.dirname,
  '..',
  '..',
  '..',
  'docs',
  'design',
  'screenshots',
  's14',
  process.env.SHOTS_PHASE === 'after' ? 'after' : 'before',
);

async function shot(page: Page, lang: Lang, name: string): Promise<void> {
  await page.waitForTimeout(600); // let transitions settle
  await page.screenshot({ path: path.join(DIR, `field-${name}.${lang}.png`) });
}

for (const lang of ['he', 'en'] as const) {
  test(`main field screens (${lang})`, async ({ page }) => {
    await useLanguage(page, lang);
    await signIn(page, lang);
    await shot(page, lang, '1-incidents');
    await joinIncident(page, lang);
    await shot(page, lang, '2-joined');
    await startScan(page, lang);
    await page.waitForTimeout(1500);
    await shot(page, lang, '3-scanning');
    await fire(page, 'critical-broadcast');
    await page
      .getByRole('alertdialog', {
        name: label(lang, 'field-codes:downlinkType.critical-broadcast'),
      })
      .waitFor();
    await shot(page, lang, '4-critical-message');
  });
}
