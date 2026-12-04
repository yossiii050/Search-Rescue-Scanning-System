import { ApiError, type OperationsApiClient, type SubjectVaultApiClient } from '@sar/api-client';
import type { IncidentSummary, Subject } from '@sar/contracts';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createStore } from 'zustand/vanilla';
import { createManualClock } from '../../../test/manual-clock';
import { renderWithLocale } from '../../../test/render-with-locale';
import { createStaticAuthStore } from '../../../test/static-auth-store';
import { incidentSummary } from '../../../test/static-incident-store';
import { AuthProvider } from '../../auth';
import { CommandsProvider } from '../../commands';
import {
  IncidentStoreProvider,
  type IncidentState,
  type IncidentStore,
} from '../../incident-state';
import { SubjectsPanel } from './subjects-panel';

const SUB_1: Subject = {
  subjectId: 'sub-1',
  incidentId: 'inc-1',
  displayLabel: 'Hiker Alpha',
  firstName: 'Noam',
  description: 'Blue jacket',
  hasPhoto: true,
  photoVersion: 1,
  version: 2,
};

const SUB_2_RESOLVED: Subject = {
  subjectId: 'sub-2',
  incidentId: 'inc-1',
  displayLabel: 'Hiker Beta',
  hasPhoto: false,
  resolution: {
    outcome: 'found-alive',
    resolvedAt: '2026-11-27T09:00:00.000Z',
    resolvedBy: 'Commander Dana',
  },
  version: 3,
};

function makeStore(
  subjects: Subject[],
  incident: IncidentSummary = incidentSummary('inc-1', 'exercise'),
  resync: () => void = vi.fn(),
): IncidentStore {
  const idle = { status: 'idle', lastSeq: undefined } as const;
  const state: IncidentState = {
    incident,
    participants: {},
    participantIds: [],
    referencePoints: {},
    referencePointIds: [],
    subjects: Object.fromEntries(subjects.map((s) => [s.subjectId, s])),
    subjectIds: subjects.map((s) => s.subjectId),
    teams: {},
    teamIds: [],
    tasks: {},
    taskIds: [],
    alerts: {},
    alertIds: [],
    liveInfoAlerts: [],
    broadcasts: {},
    broadcastIds: [],
    alertsSummaryHintCount: 0,
    liveLogEntries: [],
    operationsSnapshotCount: 0,
    coverage: undefined,
    openedAt: undefined,
    streams: { telemetry: idle, operations: idle, coverage: idle },
  };
  return {
    store: createStore<IncidentState>(() => state),
    start: () => undefined,
    stop: () => undefined,
    resync,
  };
}

function renderPanel({
  subjects = [SUB_1, SUB_2_RESOLVED],
  incident = incidentSummary('inc-1', 'exercise'),
  capabilities = [
    'subjects.manage',
    'subjects.resolve',
    'subjects.sensitive.view',
    'subjects.sensitive.edit',
  ],
  operations = {} as Partial<OperationsApiClient>,
  subjectVault = {} as Partial<SubjectVaultApiClient>,
  onPromptEndSearch,
  lang = 'en',
}: {
  subjects?: Subject[];
  incident?: IncidentSummary;
  capabilities?: string[];
  operations?: Partial<OperationsApiClient>;
  subjectVault?: Partial<SubjectVaultApiClient>;
  onPromptEndSearch?: () => void;
  lang?: string;
} = {}) {
  const clock = createManualClock();
  const incidentStore = makeStore(subjects, incident);
  const ops = {
    getCatalogs: vi.fn().mockResolvedValue({
      incidentTypes: ['adult'],
      sensitivityLevels: ['standard'],
      referencePointTypes: ['ipp'],
      referencePointConfidences: ['high'],
      subjectOutcomes: ['found-alive', 'found-injured', 'other'],
      incidentOutcomes: ['subject-found'],
      logEntryTypes: [],
      searchArea: { defaultRadiusM: 1000, minRadiusM: 100, maxRadiusM: 50000 },
    }),
    getSubjectPhoto: vi.fn().mockResolvedValue(new Blob(['img'], { type: 'image/png' })),
    addSubject: vi.fn().mockResolvedValue(SUB_1),
    editSubject: vi.fn().mockResolvedValue(SUB_1),
    resolveSubject: vi.fn().mockResolvedValue(SUB_2_RESOLVED),
    putSubjectPhoto: vi.fn().mockResolvedValue(SUB_1),
    deleteSubjectPhoto: vi.fn().mockResolvedValue(SUB_1),
    ...operations,
  } as unknown as OperationsApiClient;

  const vault = {
    getSensitiveFields: vi.fn().mockResolvedValue({
      subjectId: 'sub-1',
      incidentId: 'inc-1',
      sensitiveBackground: 'Requires daily insulin',
      contacts: [{ name: 'Eli', relation: 'Father', phone: '+972501112233' }],
      version: 1,
    }),
    putSensitiveFields: vi.fn().mockResolvedValue({
      subjectId: 'sub-1',
      incidentId: 'inc-1',
      version: 2,
    }),
    ...subjectVault,
  } as unknown as SubjectVaultApiClient;

  return {
    ops,
    vault,
    clock,
    incidentStore,
    ...renderWithLocale(
      <AuthProvider authStore={createStaticAuthStore(capabilities)}>
        <CommandsProvider operations={ops} subjectVault={vault} clock={clock}>
          <IncidentStoreProvider incidentStore={incidentStore}>
            <SubjectsPanel onPromptEndSearch={onPromptEndSearch} />
          </IncidentStoreProvider>
        </CommandsProvider>
      </AuthProvider>,
      { lang },
    ),
  };
}

describe('SubjectsPanel (S5-16 AC 1–4)', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'URL',
      Object.assign(URL, {
        createObjectURL: vi.fn(() => 'blob:subject-photo-1'),
        revokeObjectURL: vi.fn(),
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test('lists all subjects with photo and resolution status (FR-705 AC 1)', async () => {
    const { ops } = renderPanel();
    expect(screen.getByText('Hiker Alpha')).toBeInTheDocument();
    expect(screen.getByText('Hiker Beta')).toBeInTheDocument();
    expect(screen.getByText('Unresolved')).toBeInTheDocument();
    expect(screen.getByText('Found alive')).toBeInTheDocument();

    const img = await screen.findByAltText('Photo of Hiker Alpha');
    expect(img).toHaveAttribute('src', 'blob:subject-photo-1');
    expect(ops.getSubjectPhoto).toHaveBeenCalledWith('sub-1', expect.any(Object));
  });

  test('shows fictional-data notice when adding a subject and supports resolving with other text', async () => {
    const user = userEvent.setup();
    const { ops } = renderPanel();

    await user.click(screen.getByRole('button', { name: 'Add subject' }));
    expect(screen.getByRole('note')).toHaveTextContent(/fictional data only/i);
    await user.type(screen.getByLabelText('Display label'), 'Unknown');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(ops.addSubject).toHaveBeenCalledWith(
      'inc-1',
      expect.objectContaining({ displayLabel: 'Unknown', requestId: expect.any(String) }),
    );

    await user.click(screen.getByRole('button', { name: 'Resolve' }));
    await user.selectOptions(screen.getByLabelText('Outcome'), 'other');
    await user.click(screen.getByRole('button', { name: 'Confirm resolution' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/Outcome details are required/);

    await user.type(screen.getByLabelText('Outcome details'), 'Returned home safely');
    await user.click(screen.getByRole('button', { name: 'Confirm resolution' }));
    expect(ops.resolveSubject).toHaveBeenCalledWith('sub-1', {
      outcome: 'other',
      outcomeText: 'Returned home safely',
      expectedVersion: 2,
    });
  });

  test('makes ZERO vault requests when user lacks subjects.sensitive.view (S5-16 AC 2)', () => {
    const { vault } = renderPanel({ capabilities: ['subjects.manage', 'subjects.resolve'] });
    expect(
      screen.queryByRole('button', { name: 'Show sensitive details' }),
    ).not.toBeInTheDocument();
    expect(vault.getSensitiveFields).not.toHaveBeenCalled();
  });

  test('sensitive fields are fetched only on demand, never stored in incident store, and discarded on close (S5-16 AC 3)', async () => {
    const user = userEvent.setup();
    const { vault, incidentStore } = renderPanel();

    // No request until explicitly clicked.
    expect(vault.getSensitiveFields).not.toHaveBeenCalled();

    const showButtons = screen.getAllByRole('button', { name: 'Show sensitive details' });
    await user.click(showButtons[0]!);

    expect(await screen.findByText('Requires daily insulin')).toBeInTheDocument();
    expect(screen.getByText('Eli')).toBeInTheDocument();
    expect(vault.getSensitiveFields).toHaveBeenCalledTimes(1);

    // Incident store never contains sensitive background text.
    expect(JSON.stringify(incidentStore.store.getState())).not.toContain('Requires daily insulin');

    // Hiding unmounts the sensitive section and clears its local state.
    const hideButtons = screen.getAllByRole('button', { name: 'Hide sensitive details' });
    await user.click(hideButtons[0]!);
    expect(screen.queryByText('Requires daily insulin')).not.toBeInTheDocument();

    // Reopening fetches fresh data from vault (proving nothing was cached in a store).
    await user.click(screen.getAllByRole('button', { name: 'Show sensitive details' })[0]!);
    await waitFor(() => expect(vault.getSensitiveFields).toHaveBeenCalledTimes(2));
  });

  test('retries PUT /sensitive once on 404 subject.not-found (ADR-0022 rule 5)', async () => {
    const user = userEvent.setup();
    const notFound = new ApiError(404, {
      type: 'about:blank',
      status: 404,
      reasonCode: 'subject.not-found',
    });
    const putSensitiveFields = vi
      .fn()
      .mockRejectedValueOnce(notFound)
      .mockResolvedValueOnce({ subjectId: 'sub-1', incidentId: 'inc-1', version: 2 });

    const { clock } = renderPanel({
      subjectVault: { putSensitiveFields },
    });

    await user.click(screen.getAllByRole('button', { name: 'Show sensitive details' })[0]!);
    await screen.findByText('Requires daily insulin');
    await user.click(screen.getByRole('button', { name: 'Edit sensitive details' }));
    const savePromise = user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(putSensitiveFields).toHaveBeenCalledTimes(1));
    clock.advance(300);
    await savePromise;
    await waitFor(() => expect(putSensitiveFields).toHaveBeenCalledTimes(2));
  });

  test('prompts to end search when all subjects are resolved without ending automatically (FR-210 AC 3)', async () => {
    const user = userEvent.setup();
    const onPromptEndSearch = vi.fn();
    renderPanel({ subjects: [SUB_2_RESOLVED], onPromptEndSearch });
    expect(screen.getByText(/All subjects are resolved/)).toBeInTheDocument();
    expect(onPromptEndSearch).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'End search' }));
    expect(onPromptEndSearch).toHaveBeenCalledTimes(1);
  });

  test('renders in Hebrew RTL (S5-16 AC 4)', () => {
    renderPanel({ lang: 'he' });
    expect(screen.getByRole('heading', { name: 'נעדרים' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'הוספת נעדר' })).toBeInTheDocument();
    expect(screen.getByText('טרם אותר')).toBeInTheDocument();
  });
});
