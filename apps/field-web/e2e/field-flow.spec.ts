import { expect, test } from '@playwright/test';
import {
  devControl,
  fire,
  joinIncident,
  label,
  signIn,
  spa,
  startScan,
  toField,
  useLanguage,
} from './helpers';

/**
 * S8-27 field E2E (sprint-08.md §5, demo steps 3 to 13) on WebKit with the iPhone profile,
 * against the loopback fixture. Sign-in is the fixture button (the demo's Keycloak step is
 * mocked per the task text). Hebrew is the app default; the LTR mirror has its own spec.
 */

test.describe('field flow (demo steps 3-13)', () => {
  test('step 3: sign-in, and the language switch mirrors the layout', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('button', { name: label('he', 'signIn.action') })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.locator('html')).toHaveAttribute('lang', 'he');
    // The product name stays "קו חיים" / "Lifeline" (OQ-090).
    await expect(page.getByText(label('he', 'appName'))).toBeVisible();

    await page.getByRole('combobox', { name: label('he', 'language.label') }).selectOption('en');
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await expect(page.getByRole('button', { name: label('en', 'signIn.action') })).toBeVisible();

    await page.getByRole('combobox', { name: label('en', 'language.label') }).selectOption('he');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  });

  test('step 4: the incident list shows the two fixture incidents, no EXERCISE strip', async ({
    page,
  }) => {
    await signIn(page, 'he');
    await expect(page.getByText('Exercise – Ben Shemen forest')).toBeVisible();
    await expect(page.getByText('Missing hiker – Nahal Kziv')).toBeVisible();
    await expect(page.getByText(label('he', 'incidents.notAccepting'))).toBeVisible();
    // FR-217: the incident list carries no tag of one incident.
    await expect(page.getByText(label('he', 'exercise.banner'))).toHaveCount(0);
  });

  test('steps 5-7: data notice, readiness, scanning with live figures', async ({ page }) => {
    await toField(page, 'he');

    // Step 7: start the scan (through the scan readiness check); the status bar shows scanning and sent.
    await startScan(page, 'he');
    // FR-217: the Exercise tag stays on the field screen.
    await expect(page.getByRole('note')).toBeVisible();
    await expect(page.getByText(label('he', 'field-codes:collectionState.scanning'))).toBeVisible();
    await expect(page.getByText(label('he', 'field.link.sent'))).toBeVisible();

    // The assignment from the fixture (join +2 s) shows in the bottom sheet.
    await page.getByRole('button', { name: label('he', 'field.sheetToggle') }).click();
    await expect(page.getByText('North grove, lane sweep').first()).toBeVisible();
    await expect(page.getByText('Team 3').first()).toBeVisible();

    // The scan-time figure ticks away from 0:00:00.
    await expect(page.getByText(/^0:00:(0[1-9]|[1-5]\d)$/)).toBeVisible({ timeout: 20_000 });
  });

  // FR-103 AC 2, on the screen where a participant is (#421): the refusal is in view, not below the sheet.
  test('sign out from the field sheet asks to check out first', async ({ page }) => {
    await toField(page, 'he');
    await page.getByRole('button', { name: label('he', 'field.sheetToggle') }).click();
    await page.getByRole('button', { name: label('he', 'signIn.signOut') }).click();
    await expect(
      page.getByText(label('he', 'field-codes:reasonCode.session.check-out-first')),
    ).toBeInViewport({ ratio: 1 });
  });

  test('step 8: network loss shows the local-save counter, recovery drains it', async ({
    page,
  }) => {
    await toField(page, 'he');
    await startScan(page, 'he');

    await devControl(page, 'Lose network', '/field');
    await expect(page.getByText(/נשמר בטלפון · \d+/)).toBeVisible({ timeout: 20_000 });

    await devControl(page, 'Restore network', '/field');
    await expect(page.getByText(label('he', 'field.link.sent'))).toBeVisible({ timeout: 20_000 });
  });

  test('step 8b: a full reload starts the app cleanly (in-memory core)', async ({ page }) => {
    await toField(page, 'he');
    await page.reload();
    await expect(page.getByRole('button', { name: label('he', 'signIn.action') })).toBeVisible();
  });

  test('step 9: a hidden page pauses tracking and says so on return', async ({ page }) => {
    await toField(page, 'he');
    await startScan(page, 'he');

    await devControl(page, 'Clock 20×', '/field');
    await devControl(page, 'Hide the page for 30 s', '/field');
    // "האיסוף הושהה {{minutes}} דק׳ ..." (the fixture clock ran 30 s at 20x).
    await expect(page.getByText(/האיסוף הושהה/)).toBeVisible({ timeout: 20_000 });
  });

  test('step 10: SOS hold 1.5 s, delivery, details, then cancel as false alarm', async ({
    page,
  }) => {
    await toField(page, 'he');
    const hold = page.getByRole('button', { name: label('he', 'critical.sosLabel') });
    await expect(hold).toBeVisible();

    // A short tap must NOT send (FR-312): press ~200 ms and release, nothing is delivered.
    await hold.dispatchEvent('pointerdown', { pointerId: 1 });
    await page.waitForTimeout(200);
    await hold.dispatchEvent('pointerup', { pointerId: 1 });
    await expect(page.getByText(label('he', 'critical.sosTooShort'))).toBeVisible();
    await page.waitForTimeout(800);
    await expect(page.getByText(/נמסר/)).toHaveCount(0);

    // Press and hold for 1.5 s; the ring fills and the event is sent.
    await hold.dispatchEvent('pointerdown', { pointerId: 1 });
    await expect(page.getByText(label('he', 'critical.sosHolding'))).toBeVisible();
    await page.waitForTimeout(1700);
    await hold.dispatchEvent('pointerup', { pointerId: 1 });

    // Delivered via the fixture: the red strip says so, and opens the event status.
    const strip = page.getByText(/SOS נשלח · נמסר/);
    await expect(strip).toBeVisible({ timeout: 20_000 });
    await strip.click();
    const panel = page.getByRole('dialog', { name: label('he', 'critical.panelTitle') });
    await expect(panel).toBeVisible();
    await expect(panel.getByText(/נמסר/).first()).toBeVisible();

    // Closing the panel leaves the red strip on the field screen.
    await page.getByRole('button', { name: label('he', 'critical.close') }).click();
    await expect(page.getByText(/SOS נשלח · נמסר/)).toBeVisible({ timeout: 20_000 });

    // Cancel as false alarm; the strip clears after the fixture resolves the event.
    await page.getByRole('button', { name: label('he', 'critical.open') }).click();
    await page.getByRole('button', { name: label('he', 'critical.falseAlarm') }).click();
    await page.getByRole('button', { name: label('he', 'critical.falseAlarmConfirm') }).click();
    await expect(page.getByText(/SOS נשלח/)).toHaveCount(0, { timeout: 20_000 });
  });

  test('step 11: the critical broadcast takes over full screen until acknowledged', async ({
    page,
  }) => {
    await toField(page, 'he');
    await fire(page, 'critical-broadcast');

    const takeover = page.getByRole('alertdialog', {
      name: label('he', 'field-codes:downlinkType.critical-broadcast'),
    });
    await expect(takeover).toBeVisible();
    await expect(
      page.getByText(label('he', 'field-codes:broadcastTemplate.search-ended-return')),
    ).toBeVisible();

    // Escape does not close it (FR-811 AC 2).
    await page.keyboard.press('Escape');
    await expect(takeover).toBeVisible();

    await page.getByRole('button', { name: label('he', 'messages.ack') }).click();
    await expect(takeover).toHaveCount(0);
  });

  test('step 12: check-out with an outcome — pending, confirmed summary, purge', async ({
    page,
  }) => {
    await toField(page, 'he');
    await page.getByRole('button', { name: label('he', 'field.sheetToggle') }).click();
    await expect(page.getByText('North grove, lane sweep').first()).toBeVisible();

    await page.getByRole('button', { name: label('he', 'field.checkOut') }).click();
    await page
      .getByRole('radio', { name: label('he', 'field-codes:taskOutcome.partially-completed') })
      .check();
    await page.getByRole('button', { name: label('he', 'field.checkOutConfirm') }).click();

    // Pending until the fixture confirms (FR-317 AC 4), then the summary.
    await expect(page.getByText(label('he', 'field.checkOutPending'))).toBeVisible();
    await expect(page.getByRole('heading', { name: label('he', 'checkedOut.title') })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText(label('he', 'checkedOut.allDataSent'))).toBeVisible();
    await expect(
      page.getByText(label('he', 'field-codes:taskOutcome.partially-completed')),
    ).toBeVisible();

    // The incident data is purged: the participation store holds no assignment or team.
    await spa(page, '/__dev');
    const participation = page.locator('details', { hasText: 'participation' }).first();
    await participation.locator('summary').click();
    await expect(participation.locator('pre')).not.toContainText('North grove');
    await spa(page, '/checked-out');

    await page.getByRole('button', { name: label('he', 'checkedOut.finish') }).click();
    await expect(page.getByText('Exercise – Ben Shemen forest')).toBeVisible();
  });

  test('step 13: participation-removed purges first and leaves only the general screen', async ({
    page,
  }) => {
    await toField(page, 'he');
    await page.getByRole('button', { name: label('he', 'field.sheetToggle') }).click();
    await expect(page.getByText('North grove, lane sweep').first()).toBeVisible();

    await fire(page, 'participation-removed', '/disconnected');
    await expect(
      page.getByRole('heading', {
        name: label('he', 'field-codes:downlinkType.participation-removed'),
      }),
    ).toBeVisible();
    await expect(page.getByText(label('he', 'disconnected.dataRemoved'))).toBeVisible();
    // No incident data anywhere (FR-1008 AC 3 purge).
    await expect(page.getByText(/North grove/)).toHaveCount(0);
    await expect(page.getByText(/Team 3/)).toHaveCount(0);
    // Check-out and SOS stay available.
    await expect(page.getByRole('button', { name: label('he', 'field.checkOut') })).toBeVisible();
    await expect(
      page.getByRole('button', { name: label('he', 'critical.sosLabel') }),
    ).toBeVisible();
  });
});

test.describe('LTR mirror (English)', () => {
  test('the flow works mirrored in English', async ({ page }) => {
    await useLanguage(page, 'en');
    await signIn(page, 'en');
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await joinIncident(page, 'en');
    await expect(page.getByRole('button', { name: label('en', 'field.start') })).toBeVisible();
    await expect(
      page.getByRole('button', { name: label('en', 'critical.sosLabel') }),
    ).toBeVisible();
  });
});
