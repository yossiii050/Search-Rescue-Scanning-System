import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { useLanguage, type Lang } from './helpers';

/**
 * S9-05 gallery screenshots: renders /__gallery in Hebrew (RTL) and English (LTR) at
 * 393x852 (WebKit, deviceScaleFactor 2) and writes them under docs/design/screenshots/s9/.
 */

const SHOTS_DIR = path.join(
  import.meta.dirname,
  '..',
  '..',
  '..',
  'docs',
  'design',
  'screenshots',
  's9',
);

test.use({
  viewport: { width: 393, height: 852 },
  deviceScaleFactor: 2,
});

for (const lang of ['he', 'en'] as const) {
  test(`gallery screenshot (${lang}, 393x852 @2x)`, async ({ page }) => {
    fs.mkdirSync(SHOTS_DIR, { recursive: true });
    await useLanguage(page, lang);

    await page.goto('/__gallery');
    await page.getByRole('heading', { name: 'Primitive gallery', level: 1 }).waitFor();
    await expect(page.locator('html')).toHaveAttribute('lang', lang);
    await expect(page.locator('html')).toHaveAttribute('dir', lang === 'he' ? 'rtl' : 'ltr');

    await page.waitForTimeout(300);
    await page.screenshot({
      path: path.join(SHOTS_DIR, `gallery.${lang as Lang}.png`),
      fullPage: true,
    });
  });
}
