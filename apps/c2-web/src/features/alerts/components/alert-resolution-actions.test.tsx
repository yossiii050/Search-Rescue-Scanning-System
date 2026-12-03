import { ApiError, type OperationsApiClient } from '@sar/api-client';
import type { Alert } from '@sar/contracts';
import { defaultLanguage, namespaces, resources } from '@sar/i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it, vi } from 'vitest';
import { createUiStore, UiStateProvider } from '../../../shared/ui-state/ui-state';
import { flush } from '../../../test/controllable-feed';
import { createStaticAuthStore } from '../../../test/static-auth-store';
import { createStaticIncidentStore } from '../../../test/static-incident-store';
import { AuthProvider } from '../../auth';
import { CommandsProvider } from '../../commands';
import { IncidentStoreProvider } from '../../incident-state';
import { AlertResolutionActions } from './alert-resolution-actions';

const INCIDENT_ID = '11111111-1111-4111-8111-111111111111';

function createTestI18n(lang: string) {
  const instance = i18next.createInstance();
  void instance.init({
    resources,
    lng: lang,
    fallbackLng: defaultLanguage,
    ns: [...namespaces],
    defaultNS: 'common',
    initAsync: false,
    interpolation: { escapeValue: false },
  });
  return instance;
}

function makeAlert(type: 'sos' | 'subject-found' | 'critical-finding'): Alert {
  return {
    alertId: `alert-${type}`,
    incidentId: INCIDENT_ID,
    type,
    level: 'critical',
    state: 'open',
    raisedAt: '2026-12-03T10:00:00.000Z',
    data: {},
    version: 2,
  };
}

function renderActions(options: {
  alert: Alert;
  capabilities: string[];
  operations?: Partial<OperationsApiClient>;
  onResync?: (stream: string) => void;
}) {
  const authStore = createStaticAuthStore(options.capabilities);
  const baseStore = createStaticIncidentStore('exercise', INCIDENT_ID);
  const incidentStore = {
    ...baseStore,
    resync: options.onResync ?? vi.fn(),
  };
  const uiStore = createUiStore();
  const i18n = createTestI18n('en');

  const view = render(
    <I18nextProvider i18n={i18n}>
      <AuthProvider authStore={authStore}>
        <IncidentStoreProvider incidentStore={incidentStore}>
          <UiStateProvider uiStore={uiStore}>
            <CommandsProvider operations={(options.operations ?? {}) as OperationsApiClient}>
              <AlertResolutionActions alert={options.alert} />
            </CommandsProvider>
          </UiStateProvider>
        </IncidentStoreProvider>
      </AuthProvider>
    </I18nextProvider>,
  );

  return { ...view, uiStore };
}

describe('AlertResolutionActions (S7-23, FR-808, FR-809, FR-810)', () => {
  it('AC 1 (SOS): gates Resolve SOS behind sos.resolve capability', () => {
    const { unmount } = renderActions({
      alert: makeAlert('sos'),
      capabilities: ['c2.view', 'alerts.acknowledge'],
    });
    expect(screen.queryByRole('button', { name: 'Resolve SOS' })).not.toBeInTheDocument();
    unmount();

    renderActions({
      alert: makeAlert('sos'),
      capabilities: ['c2.view', 'sos.resolve'],
    });
    expect(screen.getByRole('button', { name: 'Resolve SOS' })).toBeInTheDocument();
  });

  it('AC 1 (Subject found): gates Verify / Reject behind reports.verify capability', () => {
    const { unmount } = renderActions({
      alert: makeAlert('subject-found'),
      capabilities: ['c2.view', 'alerts.subjectfound.receive'],
    });
    expect(screen.queryByRole('button', { name: 'Verify' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument();
    unmount();

    renderActions({
      alert: makeAlert('subject-found'),
      capabilities: ['c2.view', 'reports.verify'],
    });
    expect(screen.getByRole('button', { name: 'Verify' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reject' })).toBeInTheDocument();
  });

  it('AC 1 (Critical finding): gates Mark handled behind alerts.acknowledge capability', () => {
    const { unmount } = renderActions({
      alert: makeAlert('critical-finding'),
      capabilities: ['c2.view'],
    });
    expect(screen.queryByRole('button', { name: 'Mark handled' })).not.toBeInTheDocument();
    unmount();

    renderActions({
      alert: makeAlert('critical-finding'),
      capabilities: ['c2.view', 'alerts.acknowledge'],
    });
    expect(screen.getByRole('button', { name: 'Mark handled' })).toBeInTheDocument();
  });

  it('AC 2: validates required note on Resolve SOS before calling API', async () => {
    const resolveSos = vi.fn().mockResolvedValue({
      ...makeAlert('sos'),
      state: 'resolved',
      version: 3,
    });
    renderActions({
      alert: makeAlert('sos'),
      capabilities: ['c2.view', 'sos.resolve'],
      operations: { resolveSos },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Resolve SOS' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm resolution' }));

    expect(resolveSos).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('resolution note');

    fireEvent.change(screen.getByLabelText('Resolution note (required)'), {
      target: { value: 'Searcher reached and safe' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm resolution' }));
    await act(async () => {
      await flush();
    });

    expect(resolveSos).toHaveBeenCalledWith('alert-sos', {
      note: 'Searcher reached and safe',
      expectedVersion: 2,
    });
  });

  it('AC 2: validates required reason on Reject Subject found and opens Subjects prompt after Verify', async () => {
    const verifySubjectFound = vi.fn().mockResolvedValue({
      ...makeAlert('subject-found'),
      state: 'resolved',
      version: 3,
    });

    const { uiStore } = renderActions({
      alert: makeAlert('subject-found'),
      capabilities: ['c2.view', 'reports.verify'],
      operations: { verifySubjectFound },
    });

    // Reject with empty reason -> blocked
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm rejection' }));
    expect(verifySubjectFound).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('rejection reason');

    // Cancel and click Verify -> calls API and shows prompt to open Subjects
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }));
    await act(async () => {
      await flush();
    });

    expect(verifySubjectFound).toHaveBeenCalledWith('alert-subject-found', {
      decision: 'verified',
      expectedVersion: 2,
    });
    expect(screen.getByRole('status')).toHaveTextContent('Open Subjects');

    fireEvent.click(screen.getByRole('button', { name: 'Open subjects' }));
    expect(uiStore.store.getState().activeView).toBe('subjects');
    expect(uiStore.store.getState().panelOpen).toBe(true);
  });

  it('AC 3: handles 409 version conflict with standard conflict notice and operations resync', async () => {
    const onResync = vi.fn();
    const handleAlert = vi.fn().mockRejectedValue(
      new ApiError(409, {
        type: 'about:blank',
        status: 409,
        reasonCode: 'concurrency.version-conflict',
        data: { currentVersion: 3, changedBy: 'Cmdr Dana', changedAt: '2026-12-03T10:02:00.000Z' },
      }),
    );

    renderActions({
      alert: makeAlert('critical-finding'),
      capabilities: ['c2.view', 'alerts.acknowledge'],
      operations: { handleAlert },
      onResync,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Mark handled' }));
    await act(async () => {
      await flush();
    });

    expect(screen.getByRole('alert')).toHaveTextContent('Cmdr Dana');
    expect(onResync).toHaveBeenCalledWith('operations');
  });
});
