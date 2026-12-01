import type { CoverageStats } from '@sar/contracts';

type CoverageNotice = 'unavailable' | 'failed' | 'loading' | 'empty';

/**
 * What the coverage figure shows (FR-605 AC 2, FR-610): a clear neutral notice when coverage is
 * unavailable, loading, failed, or has no items yet; otherwise the estimated percentage.
 * The Overview panel and the top bar both use this, so their figures cannot differ.
 */
export type CoverageView =
  | { readonly kind: 'notice'; readonly notice: CoverageNotice }
  | { readonly kind: 'value'; readonly coveredPct: number; readonly lowAccuracySharePct: number };

export function deriveCoverageView(
  streamStatus: string,
  items: Readonly<Record<string, unknown>> | undefined,
  stats: CoverageStats | undefined,
): CoverageView {
  if (streamStatus === 'unavailable') return { kind: 'notice', notice: 'unavailable' };
  if (streamStatus === 'failed') return { kind: 'notice', notice: 'failed' };
  if (streamStatus === 'idle' || streamStatus === 'loading' || !stats || !items)
    return { kind: 'notice', notice: 'loading' };
  if (Object.keys(items).length === 0) return { kind: 'notice', notice: 'empty' };
  return {
    kind: 'value',
    coveredPct: stats.searchArea.coveredPct,
    lowAccuracySharePct: stats.searchArea.lowAccuracySharePct,
  };
}
