import { expect, test } from '@playwright/test';
import { joinIncident, signIn, startScan, useLanguage } from './helpers';

/** S14-05: the status strip is one row at 393 px, in both languages, before and while scanning. */
for (const lang of ['he', 'en'] as const) {
  test(`the status chips share one row (${lang})`, async ({ page }) => {
    await useLanguage(page, lang);
    await signIn(page, lang);
    await joinIncident(page, lang);

    const tops = () =>
      page.evaluate(() => {
        const chips = [...document.querySelectorAll('[data-status-row] > *')];
        return {
          count: chips.length,
          rows: new Set(chips.map((chip) => Math.round(chip.getBoundingClientRect().top / 8))).size,
          overflow: chips.some((chip) => chip.scrollWidth > chip.clientWidth + 1),
        };
      });

    await expect.poll(tops).toEqual({ count: 4, rows: 1, overflow: false });
    await startScan(page, lang);
    await expect.poll(tops).toEqual({ count: 4, rows: 1, overflow: false });
  });
}
