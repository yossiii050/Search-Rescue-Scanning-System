// Browser layout check of the C2 incident screen (Sprint 6-UI, S6U-03 follow-up). jsdom has no layout, so
// overlaps can only be found in a browser: this spec opens the layout harness (the real incident screen and
// map with a stub incident list, `apps/c2-web/layout-harness.html`) in Hebrew/RTL and English/LTR, at two
// window sizes, with the side panel closed and open, and asserts that the floating elements are visible,
// inside the window, and do not intersect each other.
//
// Needs the C2 dev server: `npm run dev -w @sar/c2-web` (SAR_C2_URL, default http://localhost:5173).
// Run: `npm run e2e:c2-layout -w @sar/e2e`. E2E_CHROMIUM_PATH selects a Chromium binary.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { chromium } from 'playwright-core';

const C2 = process.env.SAR_C2_URL ?? 'http://localhost:5173';
const NAMES = {
  en: {
    health: 'Connection status',
    searchers: 'Searchers',
    language: 'Language',
    account: 'Account',
    back: 'Back to incidents',
    bar: 'Incident status',
    controls: 'Map controls',
    views: 'Views',
  },
  he: {
    health: 'מצב חיבור',
    searchers: 'מחפשים',
    language: 'שפה',
    account: 'חשבון',
    back: 'חזרה לרשימת האירועים',
    bar: 'מצב האירוע',
    controls: 'בקרי מפה',
    views: 'תצוגות',
  },
};

const intersects = (a, b) =>
  a.x < b.x + b.width - 0.5 &&
  b.x < a.x + a.width - 0.5 &&
  a.y < b.y + b.height - 0.5 &&
  b.y < a.y + a.height - 0.5;

describe('C2 incident screen layout', { timeout: 300_000 }, () => {
  let browser;
  before(async () => {
    browser = await chromium.launch({
      executablePath: process.env.E2E_CHROMIUM_PATH ?? '/opt/pw-browsers/chromium',
      args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'],
    });
  });
  after(async () => browser?.close());

  for (const lang of ['he', 'en']) {
    for (const size of [
      { width: 1440, height: 860 },
      { width: 1024, height: 700 },
      { width: 768, height: 640 },
    ]) {
      for (const panel of [false, true]) {
        it(`nothing overlaps: ${lang}, ${size.width}x${size.height}, panel ${panel ? 'open' : 'closed'}`, async () => {
          const context = await browser.newContext({ viewport: size });
          const page = await context.newPage();
          await page.goto(`${C2}/layout-harness.html?lang=${lang}&long=1`);
          const title = page.getByRole('heading', { level: 1 });
          await title.waitFor();
          const health = page.getByRole('group', { name: NAMES[lang].health });
          const switcher = page.getByRole('combobox').first();
          await switcher.waitFor();
          if (panel) {
            await page.getByRole('button', { name: NAMES[lang].searchers, exact: true }).click();
            await page.getByRole('complementary').waitFor();
            await page.waitForTimeout(500); // the slide-in settles
          }
          const controls = page.getByRole('toolbar', { name: NAMES[lang].controls });
          const figure = (name) => page.locator(`[data-figure="${name}"]`);
          const bar = page.getByRole('group', { name: NAMES[lang].bar });
          const box = async (locator, label) => {
            await locator.first().waitFor();
            assert.ok(await locator.first().isVisible(), `${label} is visible`);
            const b = await locator.first().boundingBox();
            assert.ok(b && b.width > 0 && b.height > 0, `${label} has a size`);
            assert.ok(
              b.x >= 0 &&
                b.y >= 0 &&
                b.x + b.width <= size.width + 0.5 &&
                b.y + b.height <= size.height + 0.5,
              `${label} is inside the window: ${JSON.stringify(b)}`,
            );
            return b;
          };
          const boxes = {
            rail: await box(page.getByRole('toolbar', { name: NAMES[lang].views }), 'rail'),
            health: await box(health, 'stream health'),
            switcher: await box(switcher, 'incident switcher'),
            subject: await box(figure('subject'), 'subject button'),
            elapsed: await box(figure('elapsed'), 'elapsed time'),
            coverage: await box(figure('coverage'), 'coverage figure'),
            searchers: await box(figure('searchers'), 'searchers count'),
            zoom: await box(controls, 'map controls'),
            language: await box(
              page.getByRole('button', { name: NAMES[lang].language, exact: true }),
              'language button',
            ),
            account: await box(
              page.getByRole('button', { name: NAMES[lang].account, exact: true }),
              'account button',
            ),
            back: await box(page.getByRole('link', { name: NAMES[lang].back }), 'back link'),
            banner: await box(page.getByRole('note'), 'EXERCISE banner'),
            notices: await box(page.locator('[class*="notices"] summary'), 'map notices'),
            attribution: await box(
              page.locator('.maplibregl-ctrl-attrib').first(),
              'map attribution',
            ),
          };
          if (panel) boxes.panel = await box(page.getByRole('complementary'), 'side panel');
          const names = Object.keys(boxes);
          for (let i = 0; i < names.length; i += 1)
            for (let j = i + 1; j < names.length; j += 1) {
              const a = names[i];
              const b = names[j];
              assert.ok(
                !intersects(boxes[a], boxes[b]),
                `${a} and ${b} overlap: ${JSON.stringify([boxes[a], boxes[b]])}`,
              );
            }
          // The map controls: a dark glass group at the inline-end bottom corner (design §3.6).
          const c = boxes.zoom;
          assert.ok(c.y > size.height / 2, 'the map controls are in the lower half');
          assert.ok(
            lang === 'he' ? c.x + c.width / 2 < size.width / 2 : c.x + c.width / 2 > size.width / 2,
            'the map controls are on the inline-end side',
          );
          const group = await controls.evaluate((el) => {
            const bg = getComputedStyle(el.parentElement ?? el).backgroundColor;
            return bg;
          });
          const [r, g, b] = group.match(/\d+(\.\d+)?/g).map(Number);
          assert.ok((r + g + b) / 3 < 80, `the map controls are dark glass, not white: ${group}`);
          // Nothing of the bar is clipped by it: every child lies inside the bar box.
          const barBox = await bar.boundingBox();
          for (const name of [
            'switcher',
            'subject',
            'elapsed',
            'coverage',
            'searchers',
            'health',
          ]) {
            const b = boxes[name];
            assert.ok(
              b.x >= barBox.x - 0.5 && b.x + b.width <= barBox.x + barBox.width + 0.5,
              `${name} lies inside the top bar: ${JSON.stringify([b, barBox])}`,
            );
          }
          // Two different values do not move the neighbours: the widest values of each figure
          // (up to 99:59:59 and 100.0 %) keep the x position of the figure after it.
          const xOf = async (name) => (await figure(name).boundingBox()).x;
          const before = [await xOf('elapsed'), await xOf('coverage'), await xOf('searchers')];
          await figure('elapsed').evaluate((el) => (el.textContent = '99:59:59'));
          await figure('coverage').evaluate((el) => (el.textContent = '100.0%'));
          const after = [await xOf('elapsed'), await xOf('coverage'), await xOf('searchers')];
          assert.deepEqual(after, before, 'changing the figures does not shift the layout');
          // Live figures use tabular digits, so a changing value does not move its neighbours.
          const tabular = await figure('elapsed').evaluate(
            (el) => getComputedStyle(el).fontVariantNumeric,
          );
          assert.match(tabular, /tabular-nums/, 'the elapsed time uses tabular digits');
          // The incident name is shown once: the heading is visually hidden while the switcher shows it.
          const headingBox = await title.boundingBox();
          assert.ok(
            headingBox && headingBox.width <= 2,
            'the heading is visually hidden (name shown once)',
          );
          // The legal map notices, opened on purpose: shown in full, on top, inside the window.
          await page.locator('[class*="notices"] summary').click();
          const open = page.locator('[class*="notices"]');
          const ob = await box(open, 'opened map notices');
          const onTop = await page.evaluate(
            ({ x, y }) => {
              const hit = document.elementFromPoint(x, y);
              return Boolean(hit?.closest('[class*="notices"]'));
            },
            { x: ob.x + ob.width / 2, y: ob.y + ob.height / 2 },
          );
          assert.ok(onTop, 'the opened notices are on top of the side panel and the map');
          for (const other of ['zoom', 'switcher', 'health', 'rail'])
            assert.ok(!intersects(ob, boxes[other]), `opened notices overlap ${other}`);
          await context.close();
        });
      }
    }
  }
});
