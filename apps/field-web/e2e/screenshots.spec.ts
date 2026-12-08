import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { expect, test, type Page } from '@playwright/test';
import { devControl, fire, label, signIn, startScan, useLanguage, type Lang } from './helpers';

/**
 * S8-27 screenshots (every screen, Hebrew and English, 393x852) into
 * docs/design/screenshots/s8/, plus an axe accessibility scan of each state.
 * The axe source is the transitive `axe-core` bundle already in node_modules (OQ-103).
 */

const SHOTS_DIR = path.join(
  import.meta.dirname,
  '..',
  '..',
  '..',
  'docs',
  'design',
  'screenshots',
  's8',
);
const require_ = createRequire(import.meta.filename);
const AXE_SOURCE = fs.readFileSync(require_.resolve('axe-core/axe.min.js'), 'utf8');

const violationsByState: Record<string, string[]> = {};

async function axeScan(page: Page, state: string): Promise<void> {
  await page.evaluate(AXE_SOURCE);
  const result = (await page.evaluate(async () => {
    const axe = (
      window as unknown as { axe: { run: (ctx: unknown, opts: unknown) => Promise<unknown> } }
    ).axe;
    return axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa'] },
    });
  })) as { violations: { id: string; impact: string; nodes: { target: string[] }[] }[] };
  const states = result.violations.map(
    (v) => `${v.id} (${v.impact}) x${v.nodes.length}: ${v.nodes[0]?.target.join(' ')}`,
  );
  violationsByState[state] = states;
  // Assert per state so a violation is attributed to the screen that produced it.
  expect(states, `axe violations on ${state}`).toEqual([]);
}

async function shot(page: Page, lang: Lang, name: string, scan = true): Promise<void> {
  await page.waitForTimeout(350); // let transitions settle
  await page.screenshot({ path: path.join(SHOTS_DIR, `${name}.${lang}.png`) });
  if (scan) await axeScan(page, `${name}.${lang}`);
}

test.afterAll(() => {
  // Violations fail inside axeScan per state; this hook only writes the report.
  const report = Object.entries(violationsByState)
    .map(([state, violations]) =>
      violations.length === 0 ? `${state}: clean` : `${state}:\n  ${violations.join('\n  ')}`,
    )
    .join('\n');
  fs.writeFileSync(path.join(SHOTS_DIR, 'axe-report.txt'), `${report}\n`);
});

for (const lang of ['he', 'en'] as const) {
  test(`screenshots + axe (${lang})`, async ({ page }) => {
    test.setTimeout(300_000);
    await useLanguage(page, lang);

    // 01 sign-in
    await page.goto('/');
    await page.getByRole('button', { name: label(lang, 'signIn.action') }).waitFor();
    await shot(page, lang, '01-sign-in');

    // 02 incidents
    await signIn(page, lang);
    await shot(page, lang, '02-incidents');

    // Arm the fixture's pending-approval answer now; the readiness screen's local
    // checks reset if we leave it, so the dev panel visit happens here.
    await devControl(page, 'Next join: pending-approval', '/incidents');

    // 03 join (data notice)
    await page.getByRole('button', { name: /Ben Shemen/ }).click();
    await page.getByRole('checkbox', { name: label(lang, 'join.noticeAccept') }).waitFor();
    await shot(page, lang, '03-join');

    // 04 readiness (after the checks pass, before joining)
    await page.getByRole('checkbox', { name: label(lang, 'join.noticeAccept') }).check();
    await page.getByRole('button', { name: label(lang, 'join.request') }).click();
    await page.getByRole('button', { name: label(lang, 'readiness.location.enable') }).click();
    await page.getByRole('button', { name: label(lang, 'readiness.sound.enable') }).click();
    await page.getByRole('button', { name: label(lang, 'readiness.keepOpen.ack') }).click();
    await expect(
      page.getByRole('button', { name: label(lang, 'readiness.continueJoin') }),
    ).toBeEnabled({ timeout: 20_000 });
    await shot(page, lang, '04-readiness');

    // 05 waiting (pending approval), via the fixture's join answer armed above
    await page.getByRole('button', { name: label(lang, 'readiness.continueJoin') }).click();
    await page.getByText(label(lang, 'waiting.pendingBody')).waitFor();
    await shot(page, lang, '05-waiting');

    // join for real (approve the pending request through the fixture)
    await fire(page, 'approve-join', '/waiting');
    await page
      .getByRole('button', { name: label(lang, 'field.start') })
      .waitFor({ timeout: 20_000 });

    // 06 field, scanning with the assignment in the sheet
    await startScan(page, lang);
    await page.waitForTimeout(1500);
    await shot(page, lang, '06a-field-collapsed');
    await page.getByRole('button', { name: label(lang, 'field.sheetToggle') }).click();
    await page.getByText('North grove, lane sweep').first().waitFor({ timeout: 20_000 });
    await shot(page, lang, '06-field');

    // 07 critical actions panel
    await page.getByRole('button', { name: label(lang, 'critical.open') }).click();
    await page.getByRole('dialog', { name: label(lang, 'critical.panelTitle') }).waitFor();
    await shot(page, lang, '07-critical-actions');
    await page.getByRole('button', { name: label(lang, 'critical.close') }).click();

    // 08 critical message takeover
    await fire(page, 'critical-broadcast');
    await page
      .getByRole('alertdialog', {
        name: label(lang, 'field-codes:downlinkType.critical-broadcast'),
      })
      .waitFor();
    await shot(page, lang, '08-critical-message');
    await page.getByRole('button', { name: label(lang, 'messages.ack') }).click();

    // 09 disconnected (incident-wide disconnect: safety note)
    await fire(page, 'incident-disconnect', '/disconnected');
    await page.getByText(label(lang, 'disconnected.safetyNote')).waitFor();
    await shot(page, lang, '09-disconnected');

    // 10 checked out (summary)
    await page.getByRole('button', { name: label(lang, 'field.checkOut') }).click();
    await page.getByRole('button', { name: label(lang, 'field.checkOutConfirm') }).click();
    await page
      .getByRole('heading', { name: label(lang, 'checkedOut.title') })
      .waitFor({ timeout: 20_000 });
    await shot(page, lang, '10-checked-out');
  });
}
