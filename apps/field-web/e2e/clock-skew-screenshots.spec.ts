import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { devControl, label, signIn, startScan, useLanguage } from './helpers';

/**
 * S9-07b screenshots for the S9-07 clock-skew warning (393x852, WebKit, deviceScaleFactor 2,
 * Hebrew and English) saved under docs/design/screenshots/s9/.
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
  test(`clock-skew screenshots (${lang})`, async ({ page }) => {
    test.setTimeout(180_000);
    fs.mkdirSync(SHOTS_DIR, { recursive: true });
    await useLanguage(page, lang);

    // Sign in and turn on the developer panel's simulated +2 min clock skew.
    await signIn(page, lang);
    await devControl(page, 'Simulate clock skew (+2 min)', '/incidents');

    // Open the accepting incident, accept the notice, and enter the readiness check.
    await page.getByRole('button', { name: /Ben Shemen/ }).click();
    await page.getByRole('checkbox', { name: label(lang, 'join.noticeAccept') }).check();
    await page.getByRole('button', { name: label(lang, 'join.request') }).click();

    // Pass the blocking items so the readiness screen is ready to proceed with only warnings.
    await page.getByRole('button', { name: label(lang, 'readiness.location.enable') }).click();
    await page.getByRole('button', { name: label(lang, 'readiness.sound.enable') }).click();
    await page.getByRole('button', { name: label(lang, 'readiness.keepOpen.ack') }).click();
    await expect(
      page.getByRole('button', { name: label(lang, 'readiness.continueJoin') }),
    ).toBeEnabled({ timeout: 20_000 });

    const clockHeading = page.getByText(label(lang, 'readiness.clock.name'), { exact: true });
    await expect(clockHeading).toBeVisible();
    await page.waitForTimeout(350);
    await page.screenshot({
      path: path.join(SHOTS_DIR, `clock-skew-readiness.${lang}.png`),
      fullPage: true,
    });

    // Join and start scanning so the field screen status bar shows the Clock chip.
    await page.getByRole('button', { name: label(lang, 'readiness.continueJoin') }).click();
    await page
      .getByRole('button', { name: label(lang, 'field.start'), exact: true })
      .waitFor({ timeout: 20_000 });
    await startScan(page, lang);
    await page.waitForTimeout(1500);

    // Dismiss any transient fixture toast (e.g. "team changed") so the status bar is unobstructed.
    const dismissButtons = page.getByRole('button', { name: label(lang, 'messages.toastDismiss') });
    while ((await dismissButtons.count()) > 0) {
      await dismissButtons.first().click();
    }

    const clockChip = page.getByText(label(lang, 'field.chips.clock'), { exact: true });
    await expect(clockChip).toBeVisible();
    const skewValue = page.getByText(label(lang, 'readiness.clock.ahead').replace('{{s}}', '120'), {
      exact: true,
    });
    await expect(skewValue).toBeVisible();
    const valueBox = await skewValue.boundingBox();
    expect(valueBox).not.toBeNull();
    expect(valueBox!.x).toBeGreaterThanOrEqual(0);
    expect(valueBox!.x + valueBox!.width).toBeLessThanOrEqual(393);
    await page.screenshot({
      path: path.join(SHOTS_DIR, `clock-skew-statusbar.${lang}.png`),
    });
  });
}
