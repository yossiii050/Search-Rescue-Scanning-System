import type { LogEntry } from '@sar/contracts';

export interface LogFilters {
  readonly types: readonly string[];
  readonly actor: string;
  readonly from: string;
  readonly to: string;
}

export const EMPTY_LOG_FILTERS: LogFilters = {
  types: [],
  actor: '',
  from: '',
  to: '',
};

/**
 * Checks whether a live `log.entry-added.v1` entry matches the currently active filters (FR-905).
 */
function matchesLogFilters(entry: LogEntry, filters: LogFilters): boolean {
  if (filters.types.length > 0 && !filters.types.includes(entry.type)) {
    return false;
  }
  const actorQuery = filters.actor.trim().toLowerCase();
  if (actorQuery.length > 0 && !entry.actor.toLowerCase().includes(actorQuery)) {
    return false;
  }
  if (filters.from) {
    const fromMs = Date.parse(filters.from);
    const entryMs = Date.parse(entry.serverTime);
    if (!Number.isNaN(fromMs) && !Number.isNaN(entryMs) && entryMs < fromMs) {
      return false;
    }
  }
  if (filters.to) {
    const toMs = Date.parse(filters.to);
    const entryMs = Date.parse(entry.serverTime);
    if (!Number.isNaN(toMs) && !Number.isNaN(entryMs) && entryMs > toMs) {
      return false;
    }
  }
  return true;
}

/**
 * Merges paged REST entries with live SignalR entries matching the active filters, deduplicating
 * by `entryId` and sorting newest-first (`logSeq` descending).
 */
export function mergeLogEntries(
  loaded: readonly LogEntry[],
  live: readonly LogEntry[],
  filters: LogFilters,
): LogEntry[] {
  const byId = new Map<string, LogEntry>();
  for (const entry of loaded) {
    byId.set(entry.entryId, entry);
  }
  for (const entry of live) {
    if (matchesLogFilters(entry, filters) && !byId.has(entry.entryId)) {
      byId.set(entry.entryId, entry);
    }
  }
  return [...byId.values()].sort((a, b) => b.logSeq - a.logSeq);
}
