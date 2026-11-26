import { act, screen, within } from '@testing-library/react';
import type { CoverageItem, CoverageSnapshot } from '@sar/contracts';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { createControllableFeed, flush } from '../../../test/controllable-feed';
import { baseFixture, INCIDENT_ID, P1 } from '../../../test/fixture-builders';
import { renderWithLocale } from '../../../test/render-with-locale';
import { createIncidentStore, IncidentStoreProvider } from '../../incident-state';
import { CoverageSummary } from './coverage-summary';

const ITEM_1 = 'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e01';
const ITEM_2 = 'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e02';

function coverageItem(itemId: string, quality: 'normal' | 'low-accuracy' = 'normal'): CoverageItem {
  return {
    itemId,
    participationId: P1,
    sourceType: 'simulator',
    type: 'area',
    depth: 'thorough',
    quality,
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [34.95, 31.01],
          [34.951, 31.01],
          [34.951, 31.011],
          [34.95, 31.011],
          [34.95, 31.01],
        ],
      ],
    },
    fromTime: '2026-11-25T08:00:00.000Z',
    toTime: '2026-11-25T08:05:00.000Z',
    sweepWidthM: 20,
  };
}

/** Definition value paired with a term label inside the coverage summary region. */
function definitionFor(region: HTMLElement, label: string): HTMLElement | undefined {
  const terms = within(region).getAllByRole('term');
  const definitions = within(region).getAllByRole('definition');
  return definitions[terms.findIndex((term) => term.textContent === label)];
}

function renderWithFeed(options: {
  lang?: 'en' | 'he';
  serveCoverage?: boolean;
  coverageSnapshot?: CoverageSnapshot | Error;
}) {
  const fixture = baseFixture();
  const serveCoverage = options.serveCoverage ?? true;
  const feed = createControllableFeed({
    info: {
      incidentId: INCIDENT_ID,
      streams: serveCoverage
        ? ['telemetry', 'operations', 'coverage']
        : ['telemetry', 'operations'],
    },
    respond: (stream) => {
      if (stream === 'telemetry') return { stream, snapshot: fixture.snapshots.telemetry };
      if (stream === 'operations') return { stream, snapshot: fixture.snapshots.operations };
      if (options.coverageSnapshot instanceof Error) return options.coverageSnapshot;
      if (options.coverageSnapshot) return { stream, snapshot: options.coverageSnapshot };
      return undefined;
    },
  });
  const incidentStore = createIncidentStore(feed);
  const view = renderWithLocale(
    <IncidentStoreProvider incidentStore={incidentStore}>
      <CoverageSummary />
    </IncidentStoreProvider>,
    { lang: options.lang ?? 'en' },
  );
  return { ...view, feed, incidentStore };
}

describe('CoverageSummary (S3-14, FR-605 AC 2, FR-608, FR-610 AC 1)', () => {
  test.each([
    {
      lang: 'en' as const,
      dir: 'ltr',
      title: 'Coverage summary',
      badge: 'Estimate',
      searchAreaLabel: 'Search area covered',
      lowAccuracyLabel: 'Low-accuracy share',
      estimateWord: '(estimate)',
    },
    {
      lang: 'he' as const,
      dir: 'rtl',
      title: 'סיכום כיסוי',
      badge: 'הערכה',
      searchAreaLabel: 'כיסוי אזור החיפוש',
      lowAccuracyLabel: 'חלק בדיוק נמוך',
      estimateWord: '(הערכה)',
    },
  ])(
    'shows live coverage % and low-accuracy share with estimate indication in $lang ($dir) (AC 1, AC 2, AC 3)',
    async ({ lang, dir, title, badge, searchAreaLabel, lowAccuracyLabel, estimateWord }) => {
      const { feed, incidentStore } = renderWithFeed({
        lang,
        coverageSnapshot: {
          asOfSeq: 1,
          items: [coverageItem(ITEM_1)],
          stats: {
            searchArea: { coveredPct: 12.5, lowAccuracySharePct: 3.1 },
            tasks: [],
            isEstimate: true,
          },
        },
      });

      await act(async () => {
        incidentStore.start();
        await flush();
      });

      expect(document.documentElement).toHaveAttribute('dir', dir);
      const region = screen.getByRole('region', { name: title });
      expect(within(region).getByRole('heading', { name: title })).toBeInTheDocument();
      expect(within(region).getByText(badge)).toBeInTheDocument();

      const coveredDef = definitionFor(region, searchAreaLabel);
      const lowAccDef = definitionFor(region, lowAccuracyLabel);
      expect(coveredDef).toHaveTextContent('12.5%');
      expect(coveredDef).toHaveTextContent(estimateWord);
      expect(lowAccDef).toHaveTextContent('3.1%');
      expect(lowAccDef).toHaveTextContent(estimateWord);

      // Live update via coverage.updated.v1 updates both percentages immediately (AC 1).
      act(() => {
        feed.emit({
          type: 'coverage.updated.v1',
          incidentId: INCIDENT_ID,
          stream: 'coverage',
          seq: 2,
          time: '2026-11-25T08:16:00.000Z',
          data: {
            upserted: [coverageItem(ITEM_2, 'low-accuracy')],
            removedItemIds: [],
            stats: {
              searchArea: { coveredPct: 28, lowAccuracySharePct: 9.4 },
              tasks: [],
              isEstimate: true,
            },
          },
        });
      });

      expect(definitionFor(region, searchAreaLabel)).toHaveTextContent('28.0%');
      expect(definitionFor(region, searchAreaLabel)).toHaveTextContent(estimateWord);
      expect(definitionFor(region, lowAccuracyLabel)).toHaveTextContent('9.4%');
      expect(definitionFor(region, lowAccuracyLabel)).toHaveTextContent(estimateWord);
    },
  );

  test.each([
    {
      lang: 'en' as const,
      title: 'Coverage summary',
      unavailable: 'Coverage is not available for this feed.',
      loading: 'Loading coverage…',
      failed: 'Coverage could not be loaded.',
      empty: 'No coverage recorded yet.',
    },
    {
      lang: 'he' as const,
      title: 'סיכום כיסוי',
      unavailable: 'נתוני כיסוי אינם זמינים בהזנה זו.',
      loading: 'טוען נתוני כיסוי…',
      failed: 'לא ניתן לטעון את נתוני הכיסוי.',
      empty: 'טרם נרשם כיסוי.',
    },
  ])(
    'shows clear neutral states with no numbers when unavailable, loading, failed, or empty in $lang',
    async ({ lang, title, unavailable, loading, failed, empty }) => {
      // 1. Unavailable stream (fixture without coverage, OQ-008)
      {
        const { incidentStore, unmount } = renderWithFeed({ lang, serveCoverage: false });
        await act(async () => {
          incidentStore.start();
          await flush();
        });
        const region = screen.getByRole('region', { name: title });
        expect(within(region).getByRole('status')).toHaveTextContent(unavailable);
        expect(region.textContent).not.toMatch(/%/);
        unmount();
      }

      // 2. Loading stream (snapshot pending)
      {
        const { incidentStore, unmount } = renderWithFeed({ lang, serveCoverage: true });
        await act(async () => {
          incidentStore.start();
          await flush();
        });
        const region = screen.getByRole('region', { name: title });
        expect(within(region).getByRole('status')).toHaveTextContent(loading);
        expect(region.textContent).not.toMatch(/%/);
        unmount();
      }

      // 3. Failed stream
      {
        const { incidentStore, unmount } = renderWithFeed({
          lang,
          serveCoverage: true,
          coverageSnapshot: new Error('503 service.unavailable'),
        });
        await act(async () => {
          incidentStore.start();
          await flush();
        });
        const region = screen.getByRole('region', { name: title });
        expect(within(region).getByRole('status')).toHaveTextContent(failed);
        expect(region.textContent).not.toMatch(/%/);
        unmount();
      }

      // 4. Empty coverage snapshot (zero items)
      {
        const { incidentStore, unmount } = renderWithFeed({
          lang,
          serveCoverage: true,
          coverageSnapshot: {
            asOfSeq: 0,
            items: [],
            stats: {
              searchArea: { coveredPct: 0, lowAccuracySharePct: 0 },
              tasks: [],
              isEstimate: true,
            },
          },
        });
        await act(async () => {
          incidentStore.start();
          await flush();
        });
        const region = screen.getByRole('region', { name: title });
        expect(within(region).getByRole('status')).toHaveTextContent(empty);
        expect(region.textContent).not.toMatch(/%/);
        unmount();
      }
    },
  );

  test('uses CSS logical properties only for RTL/LTR layout correctness (AC 3, conventions §6 rule 6)', () => {
    const css = readFileSync(resolve(__dirname, 'coverage-summary.module.css'), 'utf8');
    expect(css).not.toMatch(/\b(margin|padding|border)-(left|right)\b/);
    expect(css).not.toMatch(/\btext-align:\s*(left|right)\b/);
  });
});
