import { expect, test, type Page } from '@playwright/test';
import { devControl, fire, label, signIn, startScan, useLanguage } from './helpers';

/**
 * S9-05 / NFR-905: verify interactive touch targets on every field screen and the primitive
 * gallery are at least 48x48 CSS px on a 393x852 WebKit viewport.
 */

const MIN_TARGET_PX = 480; // S10-05 deliberate break (throwaway)

interface TargetMeasurement {
  description: string;
  width: number;
  height: number;
}

/**
 * Measures every visible app-owned interactive control on the current screen.
 * Native checkboxes/radios inside a <label> delegate touch activation to the <label>, so we
 * measure the label box. MapLibre's built-in attribution widget is third-party and excluded.
 */
async function measureInteractiveTargets(page: Page): Promise<TargetMeasurement[]> {
  return page.evaluate(() => {
    const selector = [
      'button',
      'a[href]',
      'select',
      'summary',
      'input:not([type="hidden"])',
      'textarea',
      '[role="button"]',
      '[role="link"]',
      '[role="checkbox"]',
      '[role="radio"]',
    ].join(', ');

    const seen = new Set<Element>();
    const results: Array<{ description: string; width: number; height: number }> = [];

    for (const raw of document.querySelectorAll(selector)) {
      // Skip MapLibre's internal attribution widget controls.
      if (raw.closest('.maplibregl-ctrl-attrib')) continue;

      // Skip controls inside a collapsed expansion area (height 0).
      const collapsed = raw.closest('[data-expanded="false"]');
      if (collapsed && collapsed.getBoundingClientRect().height < 1) continue;

      // Native checkbox/radio inside a <label> uses the <label> as the touch target.
      let target: Element = raw;
      if (
        raw instanceof HTMLInputElement &&
        (raw.type === 'checkbox' || raw.type === 'radio') &&
        raw.closest('label')
      ) {
        target = raw.closest('label')!;
      }

      if (seen.has(target)) continue;
      seen.add(target);

      const style = window.getComputedStyle(target);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
        continue;
      }

      const rect = target.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;

      const text =
        (target.getAttribute('aria-label') ?? target.textContent ?? '').trim().slice(0, 40) ||
        target.tagName.toLowerCase();

      results.push({
        description: `<${target.tagName.toLowerCase()}> "${text}"`,
        width: Math.round(rect.width * 10) / 10,
        height: Math.round(rect.height * 10) / 10,
      });
    }

    return results;
  });
}

async function assertTouchTargets(page: Page, screenName: string): Promise<void> {
  await page.waitForTimeout(250);
  const targets = await measureInteractiveTargets(page);
  expect(targets.length, `expected interactive targets on ${screenName}`).toBeGreaterThan(0);

  const violations = targets
    .filter((t) => t.width < MIN_TARGET_PX || t.height < MIN_TARGET_PX)
    .map((t) => `${t.description}: ${t.width}x${t.height}px (< ${MIN_TARGET_PX}px)`);

  expect(violations, `touch target violations on ${screenName}`).toEqual([]);
}

test.describe('touch target audit >= 48x48 px (NFR-905, 393x852 WebKit)', () => {
  test('every field screen meets the 48x48 px minimum in Hebrew (RTL)', async ({ page }) => {
    test.setTimeout(180_000);
    await useLanguage(page, 'he');

    // 01 sign-in
    await page.goto('/');
    await page.getByRole('button', { name: label('he', 'signIn.action') }).waitFor();
    await assertTouchTargets(page, '01-sign-in');

    // 02 incidents
    await signIn(page, 'he');
    await assertTouchTargets(page, '02-incidents');

    // Arm pending-approval before entering readiness
    await devControl(page, 'Next join: pending-approval', '/incidents');

    // 03 join
    await page.getByRole('button', { name: /Ben Shemen/ }).click();
    await page.getByRole('checkbox', { name: label('he', 'join.noticeAccept') }).waitFor();
    await assertTouchTargets(page, '03-join');

    // 04 readiness
    await page.getByRole('checkbox', { name: label('he', 'join.noticeAccept') }).check();
    await page.getByRole('button', { name: label('he', 'join.request') }).click();
    await page.getByRole('button', { name: label('he', 'readiness.location.enable') }).waitFor();
    await assertTouchTargets(page, '04-readiness-initial');

    await page.getByRole('button', { name: label('he', 'readiness.location.enable') }).click();
    await page.getByRole('button', { name: label('he', 'readiness.sound.enable') }).click();
    await page.getByRole('button', { name: label('he', 'readiness.keepOpen.ack') }).click();
    await expect(
      page.getByRole('button', { name: label('he', 'readiness.continueJoin') }),
    ).toBeEnabled({ timeout: 20_000 });
    await assertTouchTargets(page, '04-readiness-ready');

    // 05 waiting
    await page.getByRole('button', { name: label('he', 'readiness.continueJoin') }).click();
    await page.getByText(label('he', 'waiting.pendingBody')).waitFor();
    await assertTouchTargets(page, '05-waiting');

    // Approve join -> field screen
    await fire(page, 'approve-join', '/waiting');
    await page
      .getByRole('button', { name: label('he', 'field.start') })
      .waitFor({ timeout: 20_000 });

    // 06 field (collapsed + expanded)
    await startScan(page, 'he');
    await assertTouchTargets(page, '06a-field-collapsed');

    await page.getByRole('button', { name: label('he', 'field.sheetToggle') }).click();
    await page.getByText('North grove, lane sweep').first().waitFor({ timeout: 20_000 });
    await assertTouchTargets(page, '06-field-expanded');

    // 07 critical actions panel + active SOS strip
    const sosHold = page.getByRole('button', { name: label('he', 'critical.sosLabel') });
    await sosHold.dispatchEvent('pointerdown', { pointerId: 1 });
    await page.waitForTimeout(1700);
    await sosHold.dispatchEvent('pointerup', { pointerId: 1 });
    await page.getByText(/SOS נשלח · נמסר/).waitFor({ timeout: 20_000 });
    await assertTouchTargets(page, '06b-field-with-sos-strip');

    await page.getByRole('button', { name: label('he', 'critical.open') }).click();
    await page.getByRole('dialog', { name: label('he', 'critical.panelTitle') }).waitFor();
    await assertTouchTargets(page, '07-critical-actions');
    await page.getByRole('button', { name: label('he', 'critical.close') }).click();

    // 08 critical message takeover
    await fire(page, 'critical-broadcast');
    await page
      .getByRole('alertdialog', {
        name: label('he', 'field-codes:downlinkType.critical-broadcast'),
      })
      .waitFor();
    await assertTouchTargets(page, '08-critical-message');
    await page.getByRole('button', { name: label('he', 'messages.ack') }).click();

    // 09 disconnected
    await fire(page, 'incident-disconnect', '/disconnected');
    await page.getByText(label('he', 'disconnected.safetyNote')).waitFor();
    await assertTouchTargets(page, '09-disconnected');

    // 10 checked out
    await page.getByRole('button', { name: label('he', 'field.checkOut') }).click();
    await page.getByRole('button', { name: label('he', 'field.checkOutConfirm') }).click();
    await page
      .getByRole('heading', { name: label('he', 'checkedOut.title') })
      .waitFor({ timeout: 20_000 });
    await assertTouchTargets(page, '10-checked-out');
  });

  for (const lang of ['he', 'en'] as const) {
    test(`component gallery interactive targets meet 48x48 px (${lang})`, async ({ page }) => {
      await useLanguage(page, lang);
      await page.goto('/__gallery');
      await page.getByRole('heading', { name: 'Primitive gallery', level: 1 }).waitFor();
      await assertTouchTargets(page, `gallery-${lang}`);
    });
  }
});
