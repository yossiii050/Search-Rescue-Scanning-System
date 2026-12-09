import { useEffect, useState } from 'react';
import type { TFunction } from 'i18next';
import {
  compassPoint,
  teamAlertPlace,
  type FieldCore,
  type OwnPosition,
  type TeamAlertCopy,
} from '../../core';
import { IconAlertTriangle, IconAlertTriangleFilled, IconMessage, type IconGlyph } from '../../ui';

export type AlertLevelTone = 'critical' | 'warn' | 'neutral';

const LEVEL_RANK: Readonly<Record<string, number>> = {
  critical: 2,
  warning: 1,
};

/** A clock that follows `core.now()` (never `Date.now()`), ticking once a second. */
export function useCoreNow(core: FieldCore): number {
  const [now, setNow] = useState(() => core.now());
  useEffect(() => {
    const id = setInterval(() => setNow(core.now()), 1000);
    return () => clearInterval(id);
  }, [core]);
  return now;
}

/** Compact localized duration for alert age (`< 1 min` in seconds, `< 1 h` in minutes, else hours). */
function formatAlertDuration(ageMs: number, t: TFunction): string {
  const clamped = Math.max(0, ageMs);
  if (clamped < 60_000) {
    return t('field-ui:team.duration.seconds', { count: Math.floor(clamped / 1000) });
  }
  if (clamped < 3_600_000) {
    return t('field-ui:team.duration.minutes', { count: Math.floor(clamped / 60_000) });
  }
  return t('field-ui:team.duration.hours', { count: Math.floor(clamped / 3_600_000) });
}

/** Localized relative age (`2 min ago` / `לפני 2 דק׳`) from `teamAlertAgeMs(copy, core.now())`. */
export function formatAlertAgo(ageMs: number, t: TFunction): string {
  return t('field-ui:team.ago', { time: formatAlertDuration(ageMs, t) });
}

/** Distance and 8-point compass direction when both alert and own positions are known, else null. */
export function formatAlertPlace(
  copy: Pick<TeamAlertCopy, 'position'>,
  ownPosition: OwnPosition | null,
  t: TFunction,
): string | null {
  const place = teamAlertPlace(copy, ownPosition);
  if (!place) return null;
  const point = compassPoint(place.bearingDeg);
  const direction = t(`field-ui:team.direction.${point}`);
  return t('field-ui:team.place', {
    distance: Math.round(place.distanceM),
    direction,
  });
}

export function alertLevelTone(level: string): AlertLevelTone {
  if (level === 'critical') return 'critical';
  if (level === 'warning') return 'warn';
  return 'neutral';
}

export function alertLevelIcon(level: string): IconGlyph {
  if (level === 'critical') return IconAlertTriangleFilled;
  if (level === 'warning') return IconAlertTriangle;
  return IconMessage;
}

/**
 * One "Needs attention" row per `concernsParticipationId` with an open copy (spec §4.3).
 * When a member has multiple open copies, the highest severity (then newest `raisedAt`) wins.
 * Copies without `concernsParticipationId` keep their own row so no open alert is hidden.
 */
export function needsAttentionCopies(open: readonly TeamAlertCopy[]): readonly TeamAlertCopy[] {
  const byKey = new Map<string, TeamAlertCopy>();
  for (const copy of open) {
    const key = copy.concernsParticipationId
      ? `p:${copy.concernsParticipationId}`
      : `a:${copy.alertId}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, copy);
      continue;
    }
    const existingRank = LEVEL_RANK[existing.level] ?? 0;
    const candidateRank = LEVEL_RANK[copy.level] ?? 0;
    if (candidateRank > existingRank) {
      byKey.set(key, copy);
    }
  }
  return [...byKey.values()];
}
