import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { expect, test, type Page } from '@playwright/test';
import { joinIncident, label, useLanguage, type Lang } from './helpers';

/**
 * S9-12 screenshots (AC 6): Team Leader screens in Hebrew and English, 393x852, WebKit,
 * deviceScaleFactor 2, saved under docs/design/screenshots/s9/, plus an axe WCAG 2A/2AA check
 * on every captured state.
 */

test.use({
  viewport: { width: 393, height: 852 },
  deviceScaleFactor: 2,
});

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
const require_ = createRequire(import.meta.filename);
const AXE_SOURCE = fs.readFileSync(require_.resolve('axe-core/axe.min.js'), 'utf8');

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
  const violations = result.violations.map(
    (v) => `${v.id} (${v.impact}) x${v.nodes.length}: ${v.nodes[0]?.target.join(' ')}`,
  );
  expect(violations, `axe violations on ${state}`).toEqual([]);
}

async function shot(page: Page, lang: Lang, name: string): Promise<void> {
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  await page.waitForTimeout(350);
  const outPath = path.join(SHOTS_DIR, `${name}.${lang}.png`);
  await page.screenshot({ path: outPath });
  const stat = fs.statSync(outPath);
  expect(stat.size, `${outPath} must be non-empty`).toBeGreaterThan(0);
  await axeScan(page, `${name}.${lang}`);
}

async function signInWithFixture(page: Page, lang: Lang, fixture: string): Promise<void> {
  await page.goto(`/?fixture=${fixture}`);
  await page.getByRole('button', { name: label(lang, 'signIn.action') }).click();
  await page.getByText(/Ben Shemen forest/).waitFor();
}

for (const lang of ['he', 'en'] as const) {
  test(`S9-12 Team Leader screenshots (${lang})`, async ({ page }) => {
    test.setTimeout(180_000);
    // Anchor wall clock to the Team Leader fixture timestamp so alert ages read "2 min ago", etc.
    await page.clock.install({ time: new Date('2026-12-09T09:00:00.000Z') });
    await useLanguage(page, lang);

    // 1. Team Leader with task and open SOS copy: Field strip, My team, Team alerts
    await signInWithFixture(page, lang, 'team-leader');
    await joinIncident(page, lang);

    // Wait for leader assignment (2 s) and alert copies (3-4 s) + next downlink pull.
    const strip = page.getByRole('button', { name: /SOS · / });
    await strip.waitFor({ timeout: 25_000 });

    // Dismiss any transient toast so the field screenshot shows the persistent red strip cleanly.
    const dismissButtons = page.getByRole('button', { name: label(lang, 'messages.toastDismiss') });
    while ((await dismissButtons.count()) > 0) {
      await dismissButtons.first().click();
    }

    // Field screen with persistent red strip and expanded bottom sheet offering "My team".
    await page.getByRole('button', { name: label(lang, 'field.sheetToggle') }).click();
    const myTeamButton = page.getByRole('button', { name: label(lang, 'team.entry') });
    await myTeamButton.waitFor({ timeout: 10_000 });
    await shot(page, lang, 's9-12-field-strip');

    // My team (with task and open SOS copy).
    await myTeamButton.click();
    await page.getByRole('heading', { level: 1, name: 'Team 3' }).waitFor();
    await page.getByText('North grove, lane sweep').waitFor();
    await shot(page, lang, 's9-12-my-team');

    // Team alerts (open SOS, C2-acknowledged critical finding, resolved battery critical).
    await page.getByRole('button', { name: label(lang, 'team.alerts.title') }).click();
    await page.getByRole('heading', { level: 1, name: label(lang, 'team.alerts.title') }).waitFor();
    await page.getByText(label(lang, 'team.alerts.acknowledgedByC2')).waitFor();
    await shot(page, lang, 's9-12-team-alerts');

    // 2. My team without a task (still with open SOS copy).
    await signInWithFixture(page, lang, 'team-leader-no-task');
    await joinIncident(page, lang);
    await page.getByRole('button', { name: /SOS · / }).waitFor({ timeout: 25_000 });
    while ((await dismissButtons.count()) > 0) {
      await dismissButtons.first().click();
    }
    await page.getByRole('button', { name: label(lang, 'field.sheetToggle') }).click();
    await page.getByRole('button', { name: label(lang, 'team.entry') }).click();
    await page.getByText(label(lang, 'team.assignment.none')).waitFor();
    while ((await dismissButtons.count()) > 0) {
      await dismissButtons.first().click();
    }
    await shot(page, lang, 's9-12-my-team-no-task');
  });
}
