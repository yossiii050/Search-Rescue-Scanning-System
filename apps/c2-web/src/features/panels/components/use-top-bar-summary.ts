import { useMemo } from 'react';
import {
  selectCoverageItems,
  selectCoverageStats,
  selectCoverageStreamStatus,
  selectParticipantIds,
  selectParticipants,
  selectSubjectIds,
  selectSubjects,
  useIncidentSelector,
} from '../../incident-state';
import { deriveCoverageView, type CoverageView } from '../model/coverage-view';
import {
  allSubjectsResolved,
  countActiveSearchers,
  summarizeSubjects,
  type SubjectSummary,
} from '../model/top-bar-summary';

export interface TopBarSummary {
  readonly subject: SubjectSummary | undefined;
  readonly subjectsResolved: boolean;
  readonly coverage: CoverageView;
  readonly activeSearchers: number;
}

/** The at-a-glance figures of the top bar, all from the incident state (no other data source). */
export function useTopBarSummary(): TopBarSummary {
  const subjectIds = useIncidentSelector(selectSubjectIds);
  const subjects = useIncidentSelector(selectSubjects);
  const participantIds = useIncidentSelector(selectParticipantIds);
  const participants = useIncidentSelector(selectParticipants);
  const streamStatus = useIncidentSelector(selectCoverageStreamStatus);
  const items = useIncidentSelector(selectCoverageItems);
  const stats = useIncidentSelector(selectCoverageStats);
  return useMemo(
    () => ({
      subject: summarizeSubjects(subjectIds, subjects),
      subjectsResolved: allSubjectsResolved(subjectIds, subjects),
      coverage: deriveCoverageView(streamStatus, items, stats),
      activeSearchers: countActiveSearchers(participantIds, participants),
    }),
    [subjectIds, subjects, participantIds, participants, streamStatus, items, stats],
  );
}
