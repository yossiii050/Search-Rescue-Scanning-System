import type { OperationsApiClient, SubjectVaultApiClient } from '@sar/api-client';
import { screen } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import { createStore } from 'zustand/vanilla';
import { NowProvider } from '../../shared/lib/use-now';
import { renderWithLocale } from '../../test/render-with-locale';
import { createStaticAuthStore } from '../../test/static-auth-store';
import { incidentSummary } from '../../test/static-incident-store';
import { AuthProvider } from '../auth';
import { CommandsProvider } from '../commands';
import { EventLogPanel } from '../event-log';
import { IncidentStoreProvider, type IncidentState, type IncidentStore } from '../incident-state';
import { IncidentDetailsPanel, IncidentLifecyclePanel, ReferencePointsPanel } from '../incidents';
import { SubjectsPanel } from '../panels';
import { TasksPanel } from '../tasks';
import { TeamsPanel } from '../teams';

describe('Closed incident read-only enforcement across all panels (S5-18 AC 2, FR-214 AC 1)', () => {
  test('every edit, add, resolve, end-search, close, and log-write action is hidden on a closed incident', async () => {
    const closedIncident = {
      ...incidentSummary('inc-closed', 'exercise'),
      state: 'closed',
      version: 9,
    };
    const idle = { status: 'idle', lastSeq: undefined } as const;
    const state: IncidentState = {
      incident: closedIncident,
      participants: {},
      participantIds: [],
      referencePoints: {
        'rp-1': {
          referencePointId: 'rp-1',
          incidentId: 'inc-closed',
          type: 'ipp',
          location: { lat: 31.01, lon: 34.95 },
          isPrimary: true,
          version: 1,
        },
      },
      referencePointIds: ['rp-1'],
      subjects: {
        'sub-1': {
          subjectId: 'sub-1',
          incidentId: 'inc-closed',
          displayLabel: 'Hiker A',
          hasPhoto: false,
          version: 1,
        },
      },
      subjectIds: ['sub-1'],
      teams: {
        'team-1': {
          teamId: 'team-1',
          incidentId: 'inc-closed',
          name: 'Alpha',
          supervisionMode: 'team-leader',
          invitations: [],
          createdAt: '2026-11-28T08:00:00.000Z',
          version: 1,
        },
      },
      teamIds: ['team-1'],
      tasks: {
        'task-1': {
          taskId: 'task-1',
          incidentId: 'inc-closed',
          name: 'Sector North',
          type: 'area-scan',
          sweepWidthM: 25,
          state: 'created',
          extendsBeyondSearchArea: false,
          assignments: [],
          createdAt: '2026-11-28T08:10:00.000Z',
          createdBy: 'op-1',
          version: 1,
        },
      },
      taskIds: ['task-1'],
      alerts: {},
      alertIds: [],
      liveInfoAlerts: [],
      broadcasts: {},
      broadcastIds: [],
      alertsSummaryHintCount: 0,
      liveLogEntries: [],
      operationsSnapshotCount: 1,
      coverage: undefined,
      streams: { telemetry: idle, operations: idle, coverage: idle },
    };
    const incidentStore: IncidentStore = {
      store: createStore<IncidentState>(() => state),
      start: () => undefined,
      stop: () => undefined,
      resync: () => undefined,
    };

    const ops = {
      getCatalogs: vi.fn().mockResolvedValue({
        incidentTypes: ['adult'],
        sensitivityLevels: ['standard'],
        referencePointTypes: ['ipp'],
        referencePointConfidences: ['high'],
        subjectOutcomes: ['found-alive'],
        incidentOutcomes: ['subject-found'],
        logEntryTypes: ['manual-entry'],
        searchArea: { defaultRadiusM: 1000, minRadiusM: 100, maxRadiusM: 50000 },
      }),
      getLog: vi.fn().mockResolvedValue({
        items: [
          {
            entryId: 'log-1',
            incidentId: 'inc-closed',
            logSeq: 1,
            serverTime: '2026-11-27T08:00:00Z',
            actor: 'Commander Dana',
            type: 'manual-entry',
            refs: [],
            data: {},
            text: 'Final log entry',
          },
        ],
      }),
    } as unknown as OperationsApiClient;

    const vault = {
      getSensitiveFields: vi.fn(),
      putSensitiveFields: vi.fn(),
    } as unknown as SubjectVaultApiClient;

    // Even a user holding EVERY write capability gets zero edit actions on a closed incident.
    const allCaps = [
      'incidents.edit',
      'incidents.searcharea.edit',
      'incidents.refpoints.manage',
      'subjects.manage',
      'subjects.resolve',
      'subjects.sensitive.view',
      'subjects.sensitive.edit',
      'log.view',
      'log.write',
      'incidents.endsearch',
      'accountability.view',
      'incidents.close',
      'incidents.close.override',
      'teams.manage',
      'teams.invite',
      'tasks.manage',
    ];

    renderWithLocale(
      <AuthProvider authStore={createStaticAuthStore(allCaps)}>
        <CommandsProvider operations={ops} subjectVault={vault}>
          <IncidentStoreProvider incidentStore={incidentStore}>
            <IncidentLifecyclePanel />
            <IncidentDetailsPanel />
            <ReferencePointsPanel />
            <SubjectsPanel />
            <TeamsPanel />
            <NowProvider>
              <TasksPanel />
            </NowProvider>
            <EventLogPanel />
          </IncidentStoreProvider>
        </CommandsProvider>
      </AuthProvider>,
      { lang: 'en' },
    );

    expect(await screen.findByText('Final log entry')).toBeInTheDocument();
    expect(screen.getByText('This incident is closed and read-only.')).toBeInTheDocument();

    for (const label of [
      'End search',
      'Close incident',
      'Edit details',
      'Edit search area',
      'Add point',
      'Edit',
      'Add subject',
      'Resolve',
      'Add entry',
      'Correct',
      'New team',
      'Rename',
      'Appoint leader',
      'Invite',
      'New area task',
      'Edit task',
    ]) {
      expect(screen.queryByRole('button', { name: label })).not.toBeInTheDocument();
    }
  });
});
