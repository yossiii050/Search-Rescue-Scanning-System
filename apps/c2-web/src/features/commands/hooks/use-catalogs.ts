import type { Catalogs } from '@sar/contracts';
import { useEffect, useState } from 'react';
import { useOperationsClient } from '../components/commands-context';

const DEFAULT_CATALOGS: Catalogs = {
  incidentTypes: ['adult', 'child', 'elderly-dementia', 'other'],
  sensitivityLevels: ['standard', 'sensitive'],
  referencePointTypes: ['ipp', 'pls', 'lkp', 'family-report', 'verified-finding', 'other'],
  referencePointConfidences: ['low', 'medium', 'high'],
  subjectOutcomes: ['found-alive', 'found-deceased', 'other'],
  incidentOutcomes: [
    'found-alive',
    'found-deceased',
    'stopped-without-finding',
    'false-alarm',
    'exercise',
    'other',
  ],
  logEntryTypes: [
    'incident-opened',
    'incident-details-changed',
    'search-area-changed',
    'coverage-settings-changed',
    'search-ended',
    'incident-closed',
    'incident-close-overridden',
    'reference-point-added',
    'reference-point-changed',
    'reference-point-moved',
    'subject-added',
    'subject-changed',
    'subject-photo-changed',
    'subject-photo-removed',
    'subject-sensitive-fields-changed',
    'subject-resolved',
    'participation-created',
    'participation-state-changed',
    'manual-entry',
    'correction',
    'participation-approved',
    'participation-released',
    'participation-rejected',
    'participation-removed',
    'participation-accounted-for',
    'participation-team-changed',
    'team-created',
    'team-changed',
    'team-leader-appointed',
    'team-leader-missing',
    'team-invitation-sent',
    'team-invitation-answered',
    'task-created',
    'task-changed',
    'task-assigned',
    'assignment-cancelled',
    'assignment-answered',
    'assignment-outcome-reported',
    'assignment-assignee-left',
    'assignment-distributed',
    'task-closed',
    'task-suspended',
  ],
  searchArea: {
    defaultRadiusM: 1000,
    minRadiusM: 50,
    maxRadiusM: 50000,
  },
  taskTypes: ['area-scan'],
  taskSweepWidthM: {
    minM: 2,
    maxM: 200,
  },
};

/**
 * Loads open catalog codes and search-area limits from `GET /v1/catalogs` (ICD-004 §1.8).
 * Falls back to the initial documented catalogs when the client is absent or unavailable.
 */
export function useCatalogs(): Catalogs {
  const operations = useOperationsClient();
  const [catalogs, setCatalogs] = useState<Catalogs>(DEFAULT_CATALOGS);

  useEffect(() => {
    if (!operations || typeof operations.getCatalogs !== 'function') return;
    const controller = new AbortController();
    operations
      .getCatalogs({ signal: controller.signal })
      .then((loaded) => {
        if (!controller.signal.aborted) setCatalogs(loaded);
      })
      .catch(() => {
        // Fallback catalogs stay active so UI remains usable if catalogs fail to load.
      });
    return () => {
      controller.abort();
    };
  }, [operations]);

  return catalogs;
}
