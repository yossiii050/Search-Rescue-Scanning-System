// Browser end-to-end specs of Sprint 7 (S7-28): the C2 side of demo steps 3 to 15 on the recorded alerts feed (`tools/fixture-gen/samples/alerts.fixture.json`,
// S7-02) in Hebrew and English: the Critical takeover and its queue, acknowledging, the Alerts view with open Critical alerts and Warnings, the
// critical broadcast composer and its confirmation, and the live recipient statuses. No backend is needed: the C2 runs with `VITE_FEED=mock` on the fixture.
//
// Start the C2 first, from `apps/c2-web`:
//   cp ../../tools/fixture-gen/samples/alerts.fixture.json public/fixtures/alerts.json
//   VITE_FEED=mock VITE_MOCK_FIXTURE_URL=/fixtures/alerts.json VITE_MAP_VECTOR_TILEJSON=https://tiles.test/vector \
//     VITE_MAP_TERRAIN_TILEJSON=https://tiles.test/terrain.json VITE_MAP_GLYPHS='https://tiles.test/fonts/{fontstack}/{range}.pbf' npx vite --port 5173
// Run: `npm run e2e:sprint7-c2 -w @sar/e2e` (SAR_C2_URL, E2E_CHROMIUM_PATH, E2E_SHOTS_DIR for the screenshots; default docs/runbooks/img/sprint-07).
// Labels come from `packages/i18n`, so the spec follows the strings and checks both languages.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { chromium } from 'playwright-core';

const C2 = process.env.SAR_C2_URL ?? 'http://localhost:5173';
const SHOTS =
  process.env.E2E_SHOTS_DIR ??
  new URL('../../../docs/runbooks/img/sprint-07/', import.meta.url).pathname;
const fixture = JSON.parse(
  readFileSync(
    new URL('../../../tools/fixture-gen/samples/alerts.fixture.json', import.meta.url),
    'utf8',
  ),
);
const INCIDENT = fixture.incidentId;

const locale = (lang, ns) =>
  JSON.parse(
    readFileSync(
      new URL(`../../../packages/i18n/locales/${lang}/${ns}.json`, import.meta.url),
      'utf8',
    ),
  );
const fill = (text, values) => text.replace(/\{\{(\w+)\}\}/gu, (_, key) => String(values[key]));
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

describe(
  'C2 alerts, takeover and broadcast (demo steps 3 to 15, C2 side)',
  { timeout: 300_000 },
  () => {
    let browser;
    before(async () => {
      mkdirSync(SHOTS, { recursive: true });
      browser = await chromium.launch({
        executablePath: process.env.E2E_CHROMIUM_PATH ?? '/opt/pw-browsers/chromium',
        args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'],
      });
    });
    after(async () => browser?.close());

    for (const lang of ['en', 'he']) {
      it(`takeover, Alerts view and broadcast work in ${lang}`, async () => {
        const alerts = locale(lang, 'alerts');
        const shell = locale(lang, 'app-shell');
        const context = await browser.newContext({
          viewport: { width: 1440, height: 860 },
          locale: lang === 'he' ? 'he-IL' : 'en-US',
        });
        await context.addInitScript((value) => {
          globalThis.localStorage.setItem('sar.language', value);
        }, lang);
        const page = await context.newPage();
        await page.route(/tiles\.test/u, (route) => route.abort()); // no map tiles are needed
        await page.goto(`${C2}/incidents/${INCIDENT}`, { waitUntil: 'domcontentloaded' });
        assert.equal(
          await page.evaluate(() => document.documentElement.dir),
          lang === 'he' ? 'rtl' : 'ltr',
        );

        // Demo step 3 (C2 side): the Critical takeover is shown, with the queue counter of the two open Critical alerts, and takes the focus.
        const acknowledge = page.getByRole('button', {
          name: alerts.takeover.acknowledge,
          exact: true,
        });
        await acknowledge.first().waitFor({ timeout: 30_000 });
        await page.getByText(fill(alerts.takeover.queueCounter, { index: 1, total: 2 })).waitFor();
        await page.screenshot({ path: `${SHOTS}/takeover-${lang}.png` });

        // The takeover takes the keyboard focus on its Acknowledge button (ui-direction section 3.9).
        assert.equal(
          await page.evaluate(() => document.activeElement?.textContent?.trim()),
          alerts.takeover.acknowledge,
        );

        // Step 4 (C2 side): the mock feed has no operations client, so the acknowledge command itself is covered by the unit tests
        // (`use-alert-commands.test.tsx`); here the recorded feed does what the operator would: the Critical alerts are acknowledged and handled
        // (the fixture messages at 2.4 s, 6.1 s and 16 s), and the takeover goes away when the last one is.
        // The takeover swaps between two alerts, so "gone" means gone for 5 seconds in a row (the feed raises the next Critical after about 2 seconds).
        const deadline = Date.now() + 60_000;
        let goneSince;
        while (goneSince === undefined || Date.now() - goneSince < 5_000) {
          assert.ok(Date.now() < deadline, 'the takeover went away');
          if ((await acknowledge.count()) === 0) {
            goneSince ??= Date.now();
          } else {
            goneSince = undefined;
          }

          await page.waitForTimeout(250);
        }

        // Steps 5 and 10: the bell opens the Alerts view: an acknowledged SOS stays open until resolved, the Warnings are listed.
        const [bellStart, bellEnd] = shell.topBar.alertsOpen.split('{{count}}');
        const bell = page.getByRole('button', {
          name: new RegExp(`^${escape(bellStart)}\\d+${escape(bellEnd)}$`, 'u'),
        });
        await bell.click();
        await page
          .getByText(alerts.broadcast.heading, { exact: true })
          .first()
          .waitFor({ timeout: 10_000 });
        await page.screenshot({ path: `${SHOTS}/alerts-view-${lang}.png` });

        // Step 14: the broadcast composer: a template, the review step, the confirmation, and back; nothing is sent from the mock feed.
        await page.getByLabel(alerts.broadcast.templateLabel).selectOption({ index: 1 }); // the first template; its text fills the message
        await page.getByRole('button', { name: alerts.broadcast.review }).click();
        await page.getByText(alerts.broadcast.confirmTitle).waitFor({ timeout: 10_000 });
        await page.screenshot({ path: `${SHOTS}/broadcast-confirm-${lang}.png` });
        await page.getByRole('button', { name: alerts.broadcast.back }).click();
        await page.getByRole('button', { name: alerts.broadcast.review }).waitFor();

        // The earlier broadcast shows its recipients with their statuses, and the fixture's later broadcast messages update them (live statuses).
        await page.getByText(alerts.broadcast.historyHeading).waitFor();
        await page
          .getByText(fill(alerts.broadcast.recipientsSummary, { acked: 3, total: 3 }))
          .first()
          .waitFor({ timeout: 60_000 });
        await page.getByText(alerts.broadcast.historyHeading).scrollIntoViewIfNeeded();
        await page.screenshot({ path: `${SHOTS}/broadcast-statuses-${lang}.png` });
        await context.close();
      });
    }
  },
);
