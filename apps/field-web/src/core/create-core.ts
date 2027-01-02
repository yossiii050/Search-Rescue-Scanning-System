import type {
  FieldSubject,
  InvitableParticipant,
  JoinRequestItem,
  RosterMember,
} from './gateway/field-gateway';
import { mayAnswerAssignment } from './assignment';
import type { DownlinkConfig, PriorityEvent } from '@sar/contracts';
import { type ClockSkewMonitor, createClockSkewMonitor } from './clock-skew';
import type { CollectionMode, CollectionState, CriticalActionType, TaskOutcome } from './codes';
import { CRITICAL_ACTION_TYPES } from './codes';
import { DownlinkProcessor } from './engine/downlink';
import { PriorityOutbox } from './engine/outbox';
import { backoffMs } from './engine/retry';
import { Uplink } from './engine/uplink';
import {
  type FieldGateway,
  type FieldIncident,
  GatewayError,
  isBlockedCode,
  type LonLat,
  reasonCodeOf,
} from './gateway/field-gateway';
import type { DownlinkPush } from './gateway/field-hub';
import { LoopbackFieldGateway } from './gateway/loopback-gateway';
import { distanceM } from './geo';
import { mayHoldSubjects } from './subjects';
import { newUuid } from './ids';
import type { LocationSample } from './location/location-feed';
import type { LocationProvider } from './location/location-provider';
import {
  FixtureSessionProvider,
  type SessionOutcome,
  type SessionProvider,
} from './session/session-provider';
import {
  type Clock,
  type ScaledClock,
  type TimerHandle,
  systemClock,
  toIso,
} from './platform/clock';
import { createMemoryDevice, type DeviceAdapters } from './platform/device';
import { type BooleanSignal, createSettableSignal } from './platform/signals';
import { createPlatformStorage } from './platform/indexeddb-storage';
import type { KeyValueStorage } from './platform/storage';
import { createStore, readOnly } from './store';
import type {
  CollectionSnapshot,
  CommandResult,
  DevControls,
  DevSnapshot,
  FieldConfig,
  FieldCore,
  IncidentsSnapshot,
  LinkSnapshot,
  MapDataSnapshot,
  ParticipationSnapshot,
  ParticipationView,
  ReadinessSnapshot,
  SendPriorityResult,
  SessionSnapshot,
  SessionUser,
  SubjectCard,
  SubjectsView,
} from './types';

/*
 * The device core (ADR-0026 rules 3, 5, 12): stores, commands, and the loops behind them. Plain TypeScript; every
 * browser API comes through an adapter (clock, storage, location feed, online and visibility signals). The README
 * next to this file is the reference of the public behavior.
 */

export interface CreateCoreOptions {
  gateway: FieldGateway;
  clock?: Clock;
  storage?: KeyValueStorage;
  /** The location source (`LocationProvider`, ADR-0011 §3); without it no fixes arrive. */
  location?: LocationProvider;
  online?: BooleanSignal;
  visibility?: BooleanSignal;
  /** Permission, wake lock, display mode, battery, sound (readiness). Default: in-memory fakes (tests). */
  device?: DeviceAdapters;
  /** The fixture user that `signIn()` signs in when no `session` provider is given (loopback, tests). */
  user?: SessionUser;
  /** The sign-in (S8-06): Keycloak with `/v1/me` (`OidcSessionProvider`); default the fixture `user`. */
  session?: SessionProvider;
  /** The field hub (ICD-001 §4.4): a push wakes a downlink pull for the current participation. */
  downlinkPush?: DownlinkPush;
  /**
   * The clock skew seen in the server answers (S9-07, OQ-158): the readiness check and the status bar show it. Fed by
   * the HTTP gateway and the hub (`serverTime`) and by the `fetch` the composition root wraps (`Date`); default: one
   * that is never fed (loopback, tests), so no warning.
   */
  clockSkew?: ClockSkewMonitor;
  appVersion?: string;
  newId?: () => string;
  random?: () => number;
}

/**
 * Technical pull interval while the participation has no downlink `config` yet (right after the join, before the
 * first answer). It only schedules the next pull; nothing is sampled or uploaded without a `config` (ICD-001 §5).
 */
const PULL_BEFORE_CONFIG_MS = 5000;
/** How old the view may grow while participating: a new leader or a team's offer sends members nothing. */
const VIEW_REFRESH_MS = 30_000;
/** How often the own coverage is read while connected (FR-613, ICD-002 §4.3). */
const COVERAGE_REFRESH_MS = 15_000;
/** How long `ready` waits for the session restore when cached device state has an owner (OQ-136). */
const SESSION_WAIT_MS = 15_000;
const OWNER_KEY = 'core.cache.owner';
const BATTERY_ALERT_KEY = 'core.batteryAlert';

const ok: CommandResult = { ok: true };
const fail = (reasonCode: string): { ok: false; reasonCode: string } => ({ ok: false, reasonCode });

const SYNC_RETRY_BASE_MS = 2000;
const PRIORITY_POSITION_MAX_AGE_MS = 60_000;
const NO_CHECK_OUT = { status: 'none' } as const;
const ENDED_REASONS = new Set([
  'participation.ended',
  'participation.not-found',
  'participation.not-owned',
]);

type Browsing = Extract<ParticipationSnapshot, { phase: 'browsing' }>;
const browsing = (): Browsing => ({
  phase: 'browsing',
  selectedIncidentId: null,
  dataNoticeAcceptedAt: null,
  joinError: null,
});

const CONFIG_KEYS = [
  'samplingIntervalSec',
  'uploadIntervalSec',
  'lowAccuracyThresholdM',
  'lowBatteryPct',
  'criticalBatteryPct',
] as const;

/**
 * A downlink `config` over the previous one (the schema makes each field optional). A config that is still
 * incomplete afterwards is not used: the previous one (or none) stays, so nothing runs on a guessed value.
 */
function mergeConfig(
  previous: FieldConfig | null,
  config: DownlinkConfig,
  configVersion: number,
): FieldConfig | null {
  const merged = { ...previous, ...config, configVersion };
  return CONFIG_KEYS.every((key) => typeof merged[key] === 'number')
    ? (merged as FieldConfig)
    : previous;
}

export function createCore(options: CreateCoreOptions): FieldCore {
  const gateway = options.gateway;
  const clock = options.clock ?? systemClock;
  const storage = options.storage ?? createPlatformStorage();
  const newId = options.newId ?? newUuid;
  const random = options.random ?? Math.random;
  const online = options.online ?? createSettableSignal(true);
  const visibility = options.visibility ?? createSettableSignal(true);
  const device = options.device ?? createMemoryDevice();
  const devHidden = createSettableSignal(false);
  const nowIso = () => toIso(clock.now());

  // ---- stores -------------------------------------------------------------------------------------------------

  const session = createStore<SessionSnapshot>({ status: 'signed-out' });
  const sessionProvider: SessionProvider =
    options.session ?? new FixtureSessionProvider(options.user);
  const incidents = createStore<IncidentsSnapshot>({
    status: 'idle',
    items: [],
    reasonCode: null,
    loadedAt: null,
  });
  const participation = createStore<ParticipationSnapshot>(browsing());
  const collection = createStore<CollectionSnapshot>({
    state: 'not-collecting',
    mode: null,
    location: 'off',
    accuracyM: null,
    settling: false,
    lastFixAt: null,
    scanningMs: 0,
    scanningSince: null,
    distanceM: 0,
    hiddenTime: null,
    config: null,
  });
  const link = createStore<LinkSnapshot>({
    online: online.get(),
    bufferedCount: 0,
    lastUploadAt: null,
    sending: false,
    lastErrorReasonCode: null,
  });
  /** An empty map; the track version moves on when the track is cleared (it never goes back). */
  const emptyMap = (previous?: MapDataSnapshot): MapDataSnapshot => ({
    ownPosition: null,
    ownTrack: [],
    trackVersion: previous ? previous.trackVersion + (previous.ownTrack.length > 0 ? 1 : 0) : 0,
    taskArea: null,
    searchArea: null,
    ownCoverage: [],
    lowAccuracyThresholdM: collection.getSnapshot().config?.lowAccuracyThresholdM ?? null,
  });
  const mapData = createStore<MapDataSnapshot>(emptyMap());
  let keepOpenAcknowledged = false;
  let soundEnabled = false;
  let batteryAlerted: string | null = null;
  let batteryAlertLoaded = false;
  const clockSkew = options.clockSkew ?? createClockSkewMonitor(systemClock);
  const readinessNow = (): ReadinessSnapshot => {
    const c = collection.getSnapshot();
    return {
      locationPermission:
        c.location === 'denied'
          ? 'denied'
          : c.location === 'ok'
            ? 'granted'
            : device.locationPermission.get(),
      positionFix: c.location === 'ok' && c.lastFixAt !== null,
      accuracyM: c.accuracyM,
      wakeLock: device.wakeLock.get(),
      standalone: device.standalone.get(),
      soundEnabled,
      batteryLevel: device.battery.get(),
      appKeepOpenAcknowledged: keepOpenAcknowledged,
      clockSkewSec: clockSkew.state.getSnapshot().skewSec,
    };
  };
  const readiness = createStore<ReadinessSnapshot>(readinessNow());
  const refreshReadiness = () => {
    const next = readinessNow();
    const previous = readiness.getSnapshot();
    const keys = Object.keys(next) as (keyof ReadinessSnapshot)[];
    if (keys.some((key) => !Object.is(next[key], previous[key]))) readiness.set(next);
  };

  // ---- device state that is not a store ----------------------------------------------------------------------

  let reached = true;
  let lastSample: LocationSample | null = null;
  let lastReportAt = Number.NEGATIVE_INFINITY;
  let startNewSegment = true;
  let hiddenAt: number | null = null;
  let locationOn = false;
  let syncTimer: TimerHandle | undefined;
  let syncAttempt = 0;
  let syncing = false;
  let refreshView = false;
  let pendingJoin: { incidentId: string; requestId: string } | null = null;
  let collectionForbiddenFor: string | null = null;
  let disposed = false;
  let cacheReady = false;
  let cacheRestorePending = false;
  let cacheSubscriptionsInstalled = false;
  let cachedIncidents: IncidentsSnapshot | null = null;
  let cachedParticipation: ParticipationSnapshot | null = null;
  let cacheWrites: Promise<void> = Promise.resolve();

  function persistCache(): Promise<void> {
    if (!cacheReady) return Promise.resolve();
    const values = [
      { key: 'core.cache.incidents', value: incidents.getSnapshot() },
      { key: 'core.cache.participation', value: participation.getSnapshot() },
      {
        key: 'core.cache.collectionPolicy',
        value: {
          mode: collection.getSnapshot().mode,
          config: collection.getSnapshot().config,
        },
      },
    ];
    const write = cacheWrites.catch(() => undefined).then(() => storage.setMany(values));
    cacheWrites = write;
    return write;
  }

  function restoreCachedIncidentData(): void {
    if (!cacheRestorePending) return;
    cacheRestorePending = false;
    const p = participation.getSnapshot();
    if (downlink.store.getSnapshot().fieldDataAvailable && p.phase === 'participating') {
      if (cachedParticipation?.phase === 'participating' && p.view.fieldDataAvailable) {
        participation.set({ ...p, view: cachedParticipation.view });
        if (cachedParticipation.view.fieldDataAvailable && cachedIncidents)
          incidents.set(cachedIncidents);
        else if (cachedIncidents)
          incidents.set({
            ...cachedIncidents,
            items: cachedIncidents.items.filter(
              (incident) => incident.incidentId !== p.view.incident.incidentId,
            ),
          });
      }
    } else if (p.phase === 'participating') {
      if (cachedIncidents)
        incidents.set({
          ...cachedIncidents,
          items: cachedIncidents.items.filter(
            (incident) => incident.incidentId !== p.view.incident.incidentId,
          ),
        });
    }
    cacheReady = true;
    installCachePersistence();
    void persistCache().catch(() => undefined);
  }

  function installCachePersistence(): void {
    if (cacheSubscriptionsInstalled) return;
    cacheSubscriptionsInstalled = true;
    let policyMode = collection.getSnapshot().mode;
    let policyConfig = collection.getSnapshot().config;
    unsubscribers.push(
      incidents.subscribe(() => void persistCache().catch(() => undefined)),
      participation.subscribe(() => void persistCache().catch(() => undefined)),
      collection.subscribe(() => {
        const snapshot = collection.getSnapshot();
        if (snapshot.mode !== policyMode || snapshot.config !== policyConfig) {
          policyMode = snapshot.mode;
          policyConfig = snapshot.config;
          void persistCache().catch(() => undefined);
        }
      }),
    );
  }

  const updateLink = () =>
    link.set({
      online: reached && online.get(),
      bufferedCount: uplink.count,
      lastUploadAt: uplink.lastUploadAt,
      sending: uplink.sending,
      lastErrorReasonCode: link.getSnapshot().lastErrorReasonCode,
    });
  // A 401 renews the token once (one renew at a time); a failed renew, or another 401 after a renew and before
  // any accepted call, ends the session (device data stays, FR-806).
  let renewing = false;
  let renewedSinceAccepted = false;
  const onReachability = (wasReached: boolean, reasonCode: string | null) => {
    reached = wasReached;
    if (isBlockedCode(reasonCode)) void purgeRefusedData(reasonCode);
    if (reasonCode !== 'auth.unauthenticated') {
      if (wasReached) renewedSinceAccepted = false;
    } else if (session.getSnapshot().status === 'signed-in' && !renewing) {
      if (!sessionProvider.renew || renewedSinceAccepted) expire(reasonCode);
      else {
        renewing = true;
        renewedSinceAccepted = true;
        void sessionProvider
          .renew()
          .catch(() => false)
          .then((renewed) => {
            renewing = false;
            if (!renewed) expire(reasonCode);
          });
      }
    }
    link.set({
      ...link.getSnapshot(),
      online: reached && online.get(),
      lastErrorReasonCode: reasonCode,
    });
  };

  const uplink = new Uplink({
    gateway,
    clock,
    storage,
    newId,
    appVersion: options.appVersion ?? 'dev',
    onResult: async (result, participationId) => {
      // A late upload of an ended participation is answered with that participation's downlink, not this one's.
      if (current()?.view.participation.participationId !== participationId) return;
      await downlink.process(result.downlink);
      restoreCachedIncidentData();
    },
    onForbidden: (participationId, reasonCode) => {
      const p = current();
      if (p?.view.participation.participationId === participationId) {
        collectionForbiddenFor = participationId;
        stopLocation();
        collection.set({ ...collection.getSnapshot(), mode: 'stop' });
        updateCollection();
        void purgeRefusedData(reasonCode);
      }
      refreshView = true;
      void downlink.pull().catch(() => undefined);
    },
    onReachability,
    onChange: updateLink,
  });

  const outbox = new PriorityOutbox({
    gateway,
    clock,
    storage,
    random,
    flushRoutine: async () => (await uplink.flush()) !== 'retry',
    onFailed: async (event, reasonCode) => {
      // OQ-094: a check-out of a participation the server already ended cannot be confirmed by it; end locally.
      if (event.type === 'check-out' && ENDED_REASONS.has(reasonCode))
        await checkOutConfirmed(event.eventId, nowIso());
    },
    onDelivered: async (event) => {
      const p = participation.getSnapshot();
      if (
        event.type === 'check-out' &&
        p.phase === 'participating' &&
        p.checkOut.status === 'pending' &&
        p.checkOut.eventId === event.eventId
      )
        participation.set({ ...p, checkOut: { ...p.checkOut, delivered: true } });
      await persistCache();
      // A sent event is a good moment to look at the downlink (resolution, confirmation).
      scheduleSync(1000);
    },
    onReachability,
  });

  const downlink = new DownlinkProcessor({
    gateway,
    clock,
    storage,
    handlers: {
      onCollection: applyCollection,
      onPurge: async (type, at) => purgeIncidentData(type, at),
      onCheckOutConfirmed: checkOutConfirmed,
      onResolved: (eventId, cause, at) => outbox.resolve(eventId, cause, at),
      onFieldNotification: () => {
        refreshView = true;
        scheduleSync(0);
      },
    },
  });

  // Device state belongs to the user who wrote it. A Keycloak sign-in reloads the page, so another user signing in on
  // the same phone must not take over the cached participation or send its queue with their token (OQ-136).
  let resolveSessionOutcome: (outcome: SessionOutcome | null) => void = () => undefined;
  const sessionOutcome = new Promise<SessionOutcome | null>((resolve) => {
    resolveSessionOutcome = resolve;
  });
  let ownerChecked = false;
  let recordedOwner: string | null = null;
  // Set when the session restore outlasted the wait: a late different user does not take over the owner, so the
  // next start still finds the mismatch and clears the state.
  let ownerKept = false;
  function recordOwner(): void {
    const userId = user()?.userId;
    if (!ownerChecked || !userId || userId === recordedOwner) return;
    if (ownerKept && recordedOwner !== null) return;
    recordedOwner = userId;
    void storage.set(OWNER_KEY, userId).catch(() => undefined);
  }
  async function dropOtherUsersState(): Promise<void> {
    const owner = (await storage.get<string>(OWNER_KEY)) ?? null;
    recordedOwner = owner;
    if (owner !== null) {
      let timer: unknown;
      const timedOut = Symbol('timed-out');
      const outcome = await Promise.race([
        sessionOutcome,
        new Promise<typeof timedOut>((resolve) => {
          timer = clock.setTimeout(() => resolve(timedOut), SESSION_WAIT_MS);
        }),
      ]);
      clock.clearTimeout(timer);
      if (outcome === timedOut) ownerKept = true;
      else if (
        (outcome?.kind === 'signed-in' || outcome?.kind === 'expired') &&
        outcome.user.userId !== owner
      ) {
        // The device identity (`device.*`) stays: its sequence numbers must keep rising.
        const keys = (await storage.keys()).filter((key) => !key.startsWith('device.'));
        await storage.deleteMany(keys);
        recordedOwner = null;
      }
    }
    ownerChecked = true;
    recordOwner();
  }

  const ready = (async () => {
    await dropOtherUsersState();
    await uplink.init();
    await outbox.init();
    const [savedIncidents, savedParticipation, savedPolicy] = await Promise.all([
      storage.get<IncidentsSnapshot>('core.cache.incidents'),
      storage.get<ParticipationSnapshot>('core.cache.participation'),
      storage.get<{ mode: CollectionMode | null; config: FieldConfig | null }>(
        'core.cache.collectionPolicy',
      ),
    ]);
    batteryAlerted = (await storage.get<string>(BATTERY_ALERT_KEY)) ?? null;
    batteryAlertLoaded = true;
    cachedIncidents = savedIncidents ?? null;
    cachedParticipation = savedParticipation ?? null;
    if (savedPolicy)
      collection.set({
        ...collection.getSnapshot(),
        mode: savedPolicy.mode,
        config: savedPolicy.config,
      });

    if (savedParticipation?.phase === 'participating') {
      const { view, ...progress } = savedParticipation;
      participation.set({
        ...progress,
        phase: 'participating',
        view: {
          participation: view.participation,
          incident: {
            incidentId: view.incident.incidentId,
            mode: view.incident.mode,
          },
          fieldDataAvailable: true,
        },
      });
      updateCollection();
      await downlink.restore(view.participation.participationId);
      const downlinkState = downlink.store.getSnapshot();
      if (!downlinkState.fieldDataAvailable)
        await purgeIncidentData(
          downlinkState.purge?.type ?? 'purge-incident-data',
          downlinkState.purge?.at ?? nowIso(),
        );
      cacheRestorePending = true;
      try {
        await downlink.pull(); // ICD-001 §4.2 rule 3: purge before restoring cached incident details.
        await downlink.sendAck();
        restoreCachedIncidentData();
        const active = current();
        if (active?.view.fieldDataAvailable) {
          try {
            await readView(active.view.participation.participationId);
          } catch (error) {
            refreshView = true;
            onReachability(error instanceof GatewayError, reasonCodeOf(error));
          }
        }
      } catch (error) {
        onReachability(error instanceof GatewayError, reasonCodeOf(error));
      }
      installCachePersistence();
      const restored = current();
      if (restored) {
        if (restored.view.participation.state !== 'removed') startLocation();
        scheduleSync(syncIntervalMs());
      }
    } else {
      if (savedIncidents) incidents.set(savedIncidents);
      if (savedParticipation) participation.set(savedParticipation);
      cacheReady = true;
      installCachePersistence();
      await persistCache();
    }
    await outbox.run();
    drainReports();
    updateLink();
  })();

  // ---- helpers ------------------------------------------------------------------------------------------------

  function current() {
    const p = participation.getSnapshot();
    return p.phase === 'participating' ? p : null;
  }
  // An expired session keeps its user for the commands that queue on the phone (FR-806 AC 2); server reads
  // (`refreshIncidents`, `join`) need a live session.
  // Signing in again from `expired` keeps that user for those commands until there is an outcome.
  let userWhileSigningIn: SessionUser | null = null;
  const user = () => {
    const s = session.getSnapshot();
    if (s.status === 'signing-in') return userWhileSigningIn;
    return s.status === 'signed-in' || s.status === 'expired' ? s.user : null;
  };
  const signedIn = () => session.getSnapshot().status === 'signed-in';
  function expire(reasonCode: string): void {
    const s = session.getSnapshot();
    if (s.status === 'signed-in') session.set({ status: 'expired', reasonCode, user: s.user });
    purgeWhenBlocked(reasonCode);
  }
  /** A session ended by a block takes the incident data with it, once the cache is read (FR-1009). */
  function purgeWhenBlocked(reasonCode: string): void {
    if (isBlockedCode(reasonCode)) void ready.then(() => purgeRefusedData(reasonCode));
  }
  /** Applies a sign-in outcome; `otherwise` for none or a failure. Returns the failure's reason code. */
  function applySession(outcome: SessionOutcome, otherwise: SessionSnapshot): string | null {
    if (outcome.kind === 'signed-in') session.set({ status: 'signed-in', user: outcome.user });
    else if (outcome.kind === 'expired')
      session.set({ status: 'expired', reasonCode: outcome.reasonCode, user: outcome.user });
    else if (outcome.kind !== 'redirected') session.set(otherwise);
    return outcome.kind === 'failed' ? outcome.reasonCode : null;
  }
  const unsubscribeSession = sessionProvider.subscribe((event) => {
    const s = session.getSnapshot();
    if (event.type === 'ended') expire(event.reasonCode);
    else if (s.status === 'signed-in' || s.status === 'expired')
      session.set({ ...s, user: event.user });
  });
  let restoring = false;
  if (sessionProvider.restore) {
    restoring = true;
    session.set({ status: 'signing-in' });
    void sessionProvider
      .restore()
      .catch((): SessionOutcome => ({ kind: 'none' }))
      .then((outcome) => {
        resolveSessionOutcome(outcome);
        restoring = false;
        if (disposed) return;
        const reasonCode = applySession(outcome, { status: 'signed-out' });
        if (reasonCode) {
          session.set({ status: 'signed-out', reasonCode });
          purgeWhenBlocked(reasonCode);
        }
      });
  } else resolveSessionOutcome(null);
  const can = (capability: string) => user()?.capabilities.includes(capability) ?? false;

  /** Bumped by a refusal's purge, so that a view answer already on its way cannot bring the data back. */
  let purgeEpoch = 0;
  async function readView(id: string): Promise<void> {
    const epoch = purgeEpoch;
    const view = await gateway.getParticipation(id);
    if (epoch === purgeEpoch) setView(view);
  }

  function setView(view: ParticipationView): void {
    const p = current();
    if (!p) return;
    const shown = current()?.view.participation;
    if (
      shown?.participationId === view.participation.participationId &&
      view.participation.version < shown.version
    )
      return;
    const fieldDataAvailable =
      view.fieldDataAvailable && downlink.store.getSnapshot().fieldDataAvailable;
    const next: ParticipationView = fieldDataAvailable
      ? view
      : {
          participation: view.participation,
          incident: { incidentId: view.incident.incidentId, mode: view.incident.mode },
          fieldDataAvailable: false,
        };
    // The server sends no purge message for a removal, a release, or a closure: the view is how the phone learns of it.
    if (!mayHoldSubjects(next)) forgetSubjects();
    // The server answers a blocked user with a refusal, so a view means the user is unblocked: the disconnected screen goes.
    const unblocked = p.disconnect?.type === 'user-blocked';
    participation.set({ ...p, view: next, ...(unblocked ? { disconnect: null } : {}) });
    const stateBefore = p.view.participation.state;
    const map = mapData.getSnapshot();
    mapData.set({
      ...map,
      ownCoverage: fieldDataAvailable ? map.ownCoverage : [],
      taskArea: next.assignment
        ? {
            taskId: next.assignment.taskId,
            taskName: next.assignment.taskName,
            geometry: next.assignment.geometry,
            sweepWidthM: next.assignment.sweepWidthM,
          }
        : null,
      searchArea: next.incident.searchArea
        ? { geometry: next.incident.searchArea, shape: next.incident.searchAreaShape ?? null }
        : null,
    });
    if (unblocked && !['checked-out', 'removed', 'rejected'].includes(next.participation.state)) {
      collectionForbiddenFor = null;
      startLocation();
    }
    updateCollection();
    endedByServer(next.participation.state, stateBefore);
  }

  /**
   * FR-515: collect only while Scanning with downlink mode `scanning`, or under safety tracking, never after
   * check-out, and never before a downlink brought the mode and the `config` (ICD-001 §5).
   */
  function collectionState(): CollectionState {
    const p = current();
    if (!p || p.checkOut.status !== 'none') return 'not-collecting';
    const state = p.view.participation.state;
    if (['checked-out', 'removed', 'rejected'].includes(state)) return 'not-collecting';
    const { mode, config } = collection.getSnapshot();
    if (mode === 'safety' && config) return 'safety';
    if (state === 'scanning') return mode === 'scanning' && config ? 'scanning' : 'not-collecting';
    if (state === 'paused') return 'paused';
    return 'not-collecting';
  }
  const isCollecting = (state: CollectionState) => state === 'scanning' || state === 'safety';

  function updateCollection(): void {
    const snapshot = collection.getSnapshot();
    const state = collectionState();
    if (state === snapshot.state) return;
    const now = clock.now();
    let { scanningMs, scanningSince } = snapshot;
    if (state === 'scanning' && scanningSince === null) scanningSince = toIso(now);
    if (state !== 'scanning' && scanningSince !== null) {
      scanningMs += now - Date.parse(scanningSince);
      scanningSince = null;
    }
    if (!isCollecting(state)) startNewSegment = true;
    collection.set({ ...snapshot, state, scanningMs, scanningSince });
    if (locationOn) options.location?.setCollecting(isCollecting(state)); // wake lock while collecting
  }

  function applyCollection(
    mode: CollectionMode,
    configVersion: number,
    config: DownlinkConfig | undefined,
  ): void {
    const snapshot = collection.getSnapshot();
    const active = current();
    const effectiveMode =
      active && collectionForbiddenFor === active.view.participation.participationId
        ? 'stop'
        : mode;
    const nextConfig = config
      ? mergeConfig(snapshot.config, config, configVersion)
      : snapshot.config;
    const settling =
      nextConfig !== null &&
      snapshot.accuracyM !== null &&
      snapshot.accuracyM > nextConfig.lowAccuracyThresholdM;
    collection.set({ ...snapshot, mode: effectiveMode, config: nextConfig, settling });
    if (nextConfig) {
      const map = mapData.getSnapshot();
      const threshold = nextConfig.lowAccuracyThresholdM;
      if (map.lowAccuracyThresholdM !== threshold)
        mapData.set({
          ...map,
          lowAccuracyThresholdM: threshold,
          ownPosition: map.ownPosition
            ? { ...map.ownPosition, lowAccuracy: map.ownPosition.accuracyM > threshold }
            : null,
        });
    }
    updateCollection();
  }

  async function onSample(sample: LocationSample): Promise<void> {
    if (disposed || isHidden()) return; // a hidden page records nothing (ADR-0026 rule 7)
    lastSample = sample;
    const snapshot = collection.getSnapshot();
    const threshold = snapshot.config?.lowAccuracyThresholdM ?? null;
    const lowAccuracy = threshold !== null && sample.accuracyM > threshold;
    const at = toIso(sample.deviceTime);
    collection.set({
      ...snapshot,
      location: 'ok',
      accuracyM: sample.accuracyM,
      settling: lowAccuracy,
      lastFixAt: at,
    });
    const lonLat: LonLat = [sample.lon, sample.lat];
    let map = mapData.getSnapshot();
    map = {
      ...map,
      ownPosition: {
        lonLat,
        accuracyM: sample.accuracyM,
        headingDeg: sample.headingDeg ?? null,
        lowAccuracy,
        at,
      },
    };
    const p = current();
    const state = collection.getSnapshot().state;
    const config = snapshot.config;
    if (
      p &&
      config &&
      isCollecting(state) &&
      sample.deviceTime - lastReportAt >= config.samplingIntervalSec * 1000
    ) {
      const previousReportAt = lastReportAt;
      lastReportAt = sample.deviceTime;
      try {
        // FR-510: the battery goes with the report where the platform tells it; never a guessed value.
        const batteryPct = device.battery.get();
        const isCharging = device.charging.get();
        await uplink.add(p.view.participation.participationId, sample, {
          ...(batteryPct === null ? {} : { batteryPct }),
          ...(isCharging === null ? {} : { isCharging }),
        });
      } catch {
        if (lastReportAt === sample.deviceTime) lastReportAt = previousReportAt;
        onReachability(false, 'storage.unavailable');
        mapData.set({ ...mapData.getSnapshot(), ownPosition: map.ownPosition });
        return;
      }
      // The map may have changed while the report was being stored: only the position and the track are this sample's.
      map = { ...mapData.getSnapshot(), ownPosition: map.ownPosition };
      if (current()?.view.participation.participationId !== p.view.participation.participationId) {
        mapData.set(map);
        return;
      }
      const track = map.ownTrack;
      const segment = startNewSegment ? [] : (track.at(-1) ?? []);
      const previous = segment.at(-1);
      if (previous)
        collection.set({
          ...collection.getSnapshot(),
          distanceM: collection.getSnapshot().distanceM + distanceM(previous, lonLat),
        });
      const nextSegment = [...segment, lonLat];
      map = {
        ...map,
        ownTrack: startNewSegment ? [...track, nextSegment] : [...track.slice(0, -1), nextSegment],
        trackVersion: map.trackVersion + 1,
      };
      startNewSegment = false;
    }
    mapData.set(map);
  }

  const isHidden = () => !visibility.get() || devHidden.get();

  function onVisibility(): void {
    const now = clock.now();
    if (isHidden()) {
      if (hiddenAt === null && isCollecting(collection.getSnapshot().state)) hiddenAt = now;
      startNewSegment = true;
      return;
    }
    if (hiddenAt !== null) {
      collection.set({
        ...collection.getSnapshot(),
        hiddenTime: { hiddenMs: now - hiddenAt, hiddenAt: toIso(hiddenAt), visibleAt: toIso(now) },
      });
      hiddenAt = null;
    }
    // Back in the foreground: look at the downlink at once (ICD-001 §4.2 rule 3).
    if (current()) scheduleSync(0);
  }

  function startLocation(): void {
    if (locationOn || !options.location) return;
    locationOn = true;
    options.location.start({
      onSample: (sample) => void onSample(sample).catch(() => undefined),
      onStatus: (status) => collection.set({ ...collection.getSnapshot(), location: status }),
    });
    options.location.setCollecting(isCollecting(collection.getSnapshot().state));
  }

  function stopLocation(): void {
    if (!locationOn) return;
    locationOn = false;
    options.location?.stop();
    collection.set({ ...collection.getSnapshot(), location: 'off' });
  }

  /**
   * Purge of cached incident data (FR-1008, FR-1009, FR-1012): the view, the map, and the incident's entry in the
   * incident list; own unsent reports stay in the buffer.
   */
  async function purgeIncidentData(type: string, at: string): Promise<void> {
    forgetSubjects();
    // FR-319: a removed participant collects nothing more, however the removal was learned (message or view).
    const removed = type === 'participation-removed';
    const p = current();
    if (p && removed) {
      collectionForbiddenFor = p.view.participation.participationId;
      stopLocation();
      collection.set({ ...collection.getSnapshot(), mode: 'stop' });
    }
    if (p) {
      const incidentId = p.view.incident.incidentId;
      const list = incidents.getSnapshot();
      if (list.items.some((i) => i.incidentId === incidentId))
        incidents.set({ ...list, items: list.items.filter((i) => i.incidentId !== incidentId) });
      participation.set({
        ...p,
        // A check-out that was waiting will never be confirmed for a removed participant: the notice shows, and
        // checking out from it ends locally.
        ...(removed ? { checkOut: { status: 'none' as const } } : {}),
        view: {
          participation: p.view.participation,
          incident: { incidentId: p.view.incident.incidentId, mode: p.view.incident.mode },
          fieldDataAvailable: false,
        },
        disconnect:
          type === 'purge-incident-data'
            ? p.disconnect
            : {
                type: type as 'incident-disconnect' | 'participation-removed' | 'user-blocked',
                at,
              },
      });
    }
    const map = mapData.getSnapshot();
    mapData.set({ ...emptyMap(map), ownPosition: map.ownPosition });
    refreshView = true;
    updateCollection();
    await persistCache();
  }

  /**
   * A `403` on upload, downlink, or the view (FR-1009, #453): the refusal is the purge signal. A block also empties the
   * incident list and the message copies. Own unsent reports stay in the buffer.
   */
  async function purgeRefusedData(reasonCode: string | null): Promise<void> {
    const blocked = isBlockedCode(reasonCode);
    forgetOwnCoverage();
    forgetSubjects();
    // The cache is not restored any more, and what is left is written over it.
    cacheRestorePending = false;
    cacheReady = true;
    installCachePersistence();
    purgeEpoch += 1;
    const p = current();
    if (blocked) {
      if (p) {
        // FR-113 AC 4: collection stops, also when the block ends the session and no upload is refused.
        collectionForbiddenFor = p.view.participation.participationId;
        stopLocation();
        collection.set({ ...collection.getSnapshot(), mode: 'stop' });
        updateCollection();
      }
      if (incidents.getSnapshot().items.length > 0)
        incidents.set({ status: 'idle', items: [], reasonCode: null, loadedAt: null });
      await downlink.dropCopies();
    }
    if (!p) return persistCache();
    if (blocked && p.disconnect?.type === 'user-blocked') {
      refreshView = true; // read the view again: the first one the server answers means unblocked
      return;
    }
    await purgeIncidentData(blocked ? 'user-blocked' : 'purge-incident-data', nowIso());
  }

  /**
   * A release or a closure ends the participation as `checked-out` (FR-318 AC 1, FR-214 AC 2) and a removal as
   * `removed` (FR-319 AC 1). A release and a closure send no message (OQ-214): the view is the signal. A removal also sends
   * `participation-removed`; whichever arrives first cleans up.
   */
  function endedByServer(state: string, stateBefore: string): void {
    const p = current();
    if (!p) return;
    if (state === 'checked-out') {
      void finishParticipation(p, nowIso(), stateBefore);
    } else if (state === 'removed' && !p.disconnect) {
      void purgeIncidentData('participation-removed', nowIso());
    }
  }

  async function checkOutConfirmed(eventId: string | null, at: string): Promise<void> {
    const p = current();
    if (!p || p.checkOut.status !== 'pending') return;
    if (eventId !== null && eventId !== p.checkOut.eventId) return;
    await finishParticipation(p, at, p.view.participation.state);
  }

  async function finishParticipation(
    p: Extract<ParticipationSnapshot, { phase: 'participating' }>,
    at: string,
    stateBefore: string,
  ): Promise<void> {
    const c = collection.getSnapshot();
    const scanningMs =
      c.scanningMs + (c.scanningSince ? clock.now() - Date.parse(c.scanningSince) : 0);
    const wasRequest = ['pending-approval', 'awaiting-team'].includes(stateBefore);
    const asked = p.checkOut.status === 'pending';
    participation.set({
      phase: 'checked-out',
      summary: {
        incidentId: p.view.incident.incidentId,
        incidentMode: p.view.incident.mode,
        participationId: p.view.participation.participationId,
        // Without a check-out of one's own it was a release or a closure: the summary says so (FR-318 AC 1).
        kind: asked
          ? wasRequest
            ? 'request-cancelled'
            : 'checked-out'
          : wasRequest
            ? 'request-closed'
            : 'ended-by-command',
        taskOutcome: p.checkOut.status === 'pending' ? p.checkOut.taskOutcome : null,
        requestedAt: p.checkOut.status === 'pending' ? p.checkOut.requestedAt : at,
        confirmedAt: at,
        scanningMs,
        distanceM: c.distanceM,
        unsentReports: uplink.count,
      },
    });
    await endParticipation();
  }

  /** After the confirmed check-out: no collection (FR-317 AC 5) and no cached incident data (FR-1009). */
  async function endParticipation(): Promise<void> {
    forgetSubjects();
    stopSync();
    stopLocation();
    // FR-1012, S9-12 AC 5: no Team Leader alert copy stays, in memory or stored, on either check-out path.
    await downlink.endTeamAlerts();
    await outbox.clearDelivered();
    lastReportAt = Number.NEGATIVE_INFINITY;
    startNewSegment = true;
    collection.set({
      ...collection.getSnapshot(),
      state: 'not-collecting',
      mode: null,
      config: null,
      scanningMs: 0,
      scanningSince: null,
      distanceM: 0,
      hiddenTime: null,
      accuracyM: null,
      settling: false,
    });
    incidents.set({ status: 'idle', items: [], reasonCode: null, loadedAt: null });
    mapData.set(emptyMap(mapData.getSnapshot()));
    await persistCache();
    drainReports();
  }

  /**
   * Reports still buffered when the participation ended are owed to the server: it accepts those from before the
   * end (FR-214 AC 3, FR-516). While participating the sync loop uploads them.
   */
  function drainReports(): void {
    if (disposed || current() || drainTimer !== undefined || uplink.count === 0) return;
    void uplink
      .flush()
      .catch(() => 'retry' as const)
      .then((outcome) => {
        if (outcome !== 'retry') {
          drainAttempt = 0;
          return;
        }
        drainAttempt += 1;
        if (disposed || drainTimer !== undefined) return;
        drainTimer = clock.setTimeout(
          () => {
            drainTimer = undefined;
            drainReports();
          },
          backoffMs(drainAttempt, SYNC_RETRY_BASE_MS, random),
        );
      });
  }

  // ---- sync loop: upload or pull every uploadIntervalSec ------------------------------------------------------

  function scheduleSync(ms: number): void {
    if (disposed || !current()) return;
    if (syncTimer !== undefined) clock.clearTimeout(syncTimer);
    syncTimer = clock.setTimeout(() => {
      syncTimer = undefined;
      void sync();
    }, ms);
  }

  /** `uploadIntervalSec` of the downlink config; before the first config only a technical pull interval. */
  function syncIntervalMs(): number {
    const config = collection.getSnapshot().config;
    return config ? config.uploadIntervalSec * 1000 : PULL_BEFORE_CONFIG_MS;
  }

  function stopSync(): void {
    if (syncTimer !== undefined) clock.clearTimeout(syncTimer);
    syncTimer = undefined;
  }

  let viewReadAt = Number.NEGATIVE_INFINITY;
  let drainTimer: unknown;
  let drainAttempt = 0;

  let coverageReadAt = Number.NEGATIVE_INFINITY;
  let coverageReading = false;
  let coverageEpoch = 0;

  /** Takes the coverage off the device; an answer already on its way is dropped. */
  function forgetOwnCoverage(): void {
    coverageEpoch += 1;
    const map = mapData.getSnapshot();
    if (map.ownCoverage.length > 0) mapData.set({ ...map, ownCoverage: [] });
  }

  /**
   * FR-613: the searcher's own coverage, read while connected, beside the sync so that a slow answer never delays an
   * upload. A failed read keeps the last answer; a refusal (disconnect, end of the participation) takes it away.
   */
  async function readOwnCoverage(): Promise<void> {
    const p = current();
    if (!p || coverageReading || !p.view.fieldDataAvailable) return;
    if (p.view.participation.state === 'pending-approval') return;
    if (clock.now() - coverageReadAt < COVERAGE_REFRESH_MS) return;
    const id = p.view.participation.participationId;
    coverageReadAt = clock.now();
    coverageReading = true;
    const epoch = coverageEpoch;
    let items: MapDataSnapshot['ownCoverage'];
    try {
      items = (await gateway.getOwnCoverage(id)).items;
    } catch (error) {
      if (!(error instanceof GatewayError) || (error.status !== 403 && error.status !== 422))
        return;
      items = [];
    } finally {
      coverageReading = false;
    }
    if (epoch !== coverageEpoch) return;
    const after = current();
    // The participation may have ended or lost its field data while the answer was on its way (FR-1009).
    if (!after?.view.fieldDataAvailable || after.view.participation.participationId !== id) return;
    const map = mapData.getSnapshot();
    if (items.length === 0 && map.ownCoverage.length === 0) return;
    mapData.set({ ...map, ownCoverage: items });
  }

  async function sync(): Promise<void> {
    const p = current();
    if (!p || syncing) return;
    syncing = true;
    let success = true;
    try {
      if (uplink.count > 0) success = (await uplink.flush()) !== 'retry';
      else {
        await downlink.pull();
        restoreCachedIncidentData();
        onReachability(true, null);
      }
      restoreCachedIncidentData();
      await downlink.sendAck();
      const state = current()?.view.participation.state;
      // An answer by the Team Leader sends members no notification, so an open offer is re-read (FR-404).
      const offerOpen = current()?.view.assignment?.state === 'offered';
      const viewIsOld = clock.now() - viewReadAt >= VIEW_REFRESH_MS;
      if (
        refreshView ||
        offerOpen ||
        viewIsOld ||
        state === 'pending-approval' ||
        state === 'awaiting-team'
      ) {
        refreshView = false;
        viewReadAt = clock.now();
        const id = current()?.view.participation.participationId;
        if (id) await readView(id);
      }
    } catch (error) {
      success = false;
      // A refused read (blocked or access revoked) takes the incident data with it (FR-1009).
      if (error instanceof GatewayError && error.status === 403)
        await purgeRefusedData(reasonCodeOf(error));
      onReachability(error instanceof GatewayError, reasonCodeOf(error));
    } finally {
      syncing = false;
    }
    if (success) void readOwnCoverage();
    syncAttempt = success ? 0 : syncAttempt + 1;
    const interval = syncIntervalMs();
    scheduleSync(
      success ? interval : Math.max(interval, backoffMs(syncAttempt, SYNC_RETRY_BASE_MS, random)),
    );
  }

  // ---- commands -----------------------------------------------------------------------------------------------

  async function changeState(
    targetState: 'joined' | 'scanning' | 'paused',
  ): Promise<CommandResult> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const p = current();
      if (!p) return fail('command.not-allowed');
      const id = p.view.participation.participationId;
      try {
        const next = await gateway.changeState(id, {
          targetState,
          expectedVersion: p.view.participation.version,
        });
        onReachability(true, null);
        const latest = current();
        if (latest) setView({ ...latest.view, participation: next });
        await persistCache();
        return ok;
      } catch (error) {
        onReachability(error instanceof GatewayError, reasonCodeOf(error));
        if (error instanceof GatewayError && error.status === 409 && attempt === 0) {
          try {
            await readView(id);
            continue;
          } catch {
            return fail(reasonCodeOf(error));
          }
        }
        return fail(reasonCodeOf(error));
      }
    }
    return fail('concurrency.version-conflict');
  }

  async function respondToAssignment(accept: boolean, reason?: string): Promise<CommandResult> {
    const p = current();
    const assignment = p?.view.assignment;
    if (!p || !assignment || !mayAnswerAssignment(p.view) || assignment.taskVersion === undefined)
      return fail('command.not-allowed');
    const id = p.view.participation.participationId;
    try {
      await gateway.respondToAssignment(assignment.assignmentId, {
        accept,
        expectedVersion: assignment.taskVersion,
        ...(reason?.trim() ? { reason: reason.trim() } : {}),
      });
      onReachability(true, null);
    } catch (error) {
      onReachability(error instanceof GatewayError, reasonCodeOf(error));
      // A conflict means the task changed: show what it is now, so that the answer is given to that.
      if (error instanceof GatewayError && (error.status === 409 || error.status === 422)) {
        try {
          await readView(id);
        } catch {
          // The next view read brings it.
        }
      }
      return fail(reasonCodeOf(error));
    }

    // The answer is in: a failed re-read does not turn it into a failure, the next sync brings the view.
    try {
      await readView(id);
      await persistCache();
    } catch (error) {
      refreshView = true;
      onReachability(error instanceof GatewayError, reasonCodeOf(error));
    }
    return ok;
  }

  function ledParticipationId(): string | undefined {
    const view = current()?.view;
    return view?.team?.isLeader ? view.participation.participationId : undefined;
  }

  // FR-209, FR-1009: subject data is held in memory only, and goes with the incident data.
  let subjects: { participationId: string; items: readonly SubjectCard[] } | undefined;
  let subjectsEpoch = 0;
  function forgetSubjects(): void {
    subjects = undefined;
    subjectsEpoch += 1;
  }

  async function subjectCard(
    subject: FieldSubject,
    held: SubjectCard | undefined,
  ): Promise<SubjectCard> {
    if (!subject.hasPhoto) return subject;
    if (held?.photo && held.photoVersion === subject.photoVersion)
      return { ...subject, photo: held.photo };
    try {
      return { ...subject, photo: await gateway.getSubjectPhoto(subject.subjectId) };
    } catch {
      return subject; // The details are worth showing without the photo; it is asked for again next time.
    }
  }

  async function getSubjects(): Promise<SubjectsView | undefined> {
    const p = current();
    if (!p || !mayHoldSubjects(p.view)) return undefined;
    const id = p.view.participation.participationId;
    const epoch = subjectsEpoch;
    const held = subjects?.participationId === id ? subjects.items : undefined;
    try {
      const { items } = await gateway.listSubjects(p.view.incident.incidentId);
      const cards = await Promise.all(
        items.map((item) =>
          subjectCard(
            item,
            held?.find((card) => card.subjectId === item.subjectId),
          ),
        ),
      );
      if (epoch !== subjectsEpoch) return undefined; // A purge or check-out while reading wins.
      subjects = { participationId: id, items: cards };
      onReachability(true, null);
      return { items: cards, stale: false };
    } catch (error) {
      onReachability(error instanceof GatewayError, reasonCodeOf(error));
      // A refusal means the data is no longer this person's to see; a lost network does not.
      if (error instanceof GatewayError && [401, 403, 404].includes(error.status)) {
        forgetSubjects();
        return undefined;
      }
      return epoch === subjectsEpoch && held ? { items: held, stale: true } : undefined;
    }
  }

  /** FR-408: the assignee, or the Team Leader for the team or a member, reports how an accepted task ended. */
  async function reportOutcome(
    target: { readonly assignmentId: string; readonly taskVersion: number },
    outcome: TaskOutcome,
    reason?: string,
  ): Promise<CommandResult> {
    const p = current();
    if (!p) return fail('command.not-allowed');
    if (!can('tasks.respond')) return fail('command.capability-missing');
    const trimmed = reason?.trim();
    if (outcome !== 'completed' && !trimmed) return fail('assignment.outcome-reason-required');
    const id = p.view.participation.participationId;
    let result: CommandResult = ok;
    try {
      await gateway.reportOutcome(target.assignmentId, {
        outcome,
        expectedVersion: target.taskVersion,
        ...(trimmed ? { reason: trimmed } : {}),
      });
      onReachability(true, null);
    } catch (error) {
      onReachability(error instanceof GatewayError, reasonCodeOf(error));
      result = fail(reasonCodeOf(error));
    }
    // Also after a conflict: the next report is made on the task as it is now.
    try {
      await readView(id);
      await persistCache();
    } catch {
      refreshView = true;
    }
    return result;
  }

  /** FR-310: accept or decline a team invitation; the view is read again, so the team (or its absence) shows. */
  async function respondToInvitation(
    invitationId: string,
    accept: boolean,
  ): Promise<CommandResult> {
    const p = current();
    const invitation = p?.view.invitations?.find((i) => i.invitationId === invitationId);
    if (!p || !invitation) return fail('command.not-allowed');
    const id = p.view.participation.participationId;
    let result: CommandResult = ok;
    try {
      await gateway.respondToInvitation(invitationId, {
        accept,
        expectedVersion: invitation.teamVersion,
      });
      onReachability(true, null);
    } catch (error) {
      onReachability(error instanceof GatewayError, reasonCodeOf(error));
      result = fail(reasonCodeOf(error));
    }
    // Also after a conflict: the next answer is given to the team as it is now.
    try {
      await readView(id);
      await persistCache();
    } catch {
      refreshView = true;
    }
    return result;
  }

  async function listJoinRequests() {
    const id = ledParticipationId();
    if (!id) return undefined;
    try {
      const list = await gateway.listJoinRequests(id);
      onReachability(true, null);
      return list.items;
    } catch (error) {
      onReachability(error instanceof GatewayError, reasonCodeOf(error));
      return undefined;
    }
  }

  async function listInvitable() {
    const id = ledParticipationId();
    if (!id) return undefined;
    try {
      const list = await gateway.listInvitable(id);
      onReachability(true, null);
      return list;
    } catch (error) {
      onReachability(error instanceof GatewayError, reasonCodeOf(error));
      return undefined;
    }
  }

  async function inviteToTeam(invitee: string, teamVersion: number): Promise<CommandResult> {
    const id = ledParticipationId();
    if (!id) return fail('command.not-allowed');
    try {
      await gateway.inviteToTeam(id, { participationId: invitee, expectedVersion: teamVersion });
      onReachability(true, null);
      return ok;
    } catch (error) {
      onReachability(error instanceof GatewayError, reasonCodeOf(error));
      return fail(reasonCodeOf(error));
    }
  }

  async function getRoster() {
    const id = ledParticipationId();
    if (!id) return undefined;
    try {
      const roster = await gateway.getRoster(id);
      onReachability(true, null);
      return roster.items;
    } catch (error) {
      onReachability(error instanceof GatewayError, reasonCodeOf(error));
      return undefined;
    }
  }

  async function decideJoinRequest(
    request: JoinRequestItem,
    approve: boolean,
  ): Promise<CommandResult> {
    const id = ledParticipationId();
    if (!id) return fail('command.not-allowed');
    try {
      await gateway.decideJoinRequest(id, request.participationId, {
        approve,
        expectedVersion: request.version,
      });
      onReachability(true, null);
      return ok;
    } catch (error) {
      onReachability(error instanceof GatewayError, reasonCodeOf(error));
      return fail(reasonCodeOf(error));
    }
  }

  async function distributeTask(
    memberParticipationId: string,
    onTask: boolean,
  ): Promise<CommandResult> {
    const id = ledParticipationId();
    const assignment = current()?.view.assignment;
    if (!id || assignment?.state !== 'accepted' || assignment.taskVersion === undefined)
      return fail('command.not-allowed');
    let result: CommandResult = ok;
    try {
      await gateway.distributeTask(id, {
        assignmentId: assignment.assignmentId,
        participationId: memberParticipationId,
        onTask,
        expectedVersion: assignment.taskVersion,
      });
      onReachability(true, null);
    } catch (error) {
      onReachability(error instanceof GatewayError, reasonCodeOf(error));
      result = fail(reasonCodeOf(error));
    }
    // The task version moved, or was already newer: the next choice is made on what it is now.
    try {
      await readView(id);
    } catch {
      refreshView = true;
    }
    return result;
  }

  function priorityBase(type: PriorityEvent['type']) {
    const p = current()!;
    const now = clock.now();
    const fresh =
      lastSample && now - lastSample.deviceTime <= PRIORITY_POSITION_MAX_AGE_MS ? lastSample : null;
    return {
      eventId: newId(),
      participationId: p.view.participation.participationId,
      sourceId: uplink.sourceId,
      sourceType: 'phone',
      deviceTime: toIso(now),
      type,
      ...(fresh
        ? {
            position: {
              lat: fresh.lat,
              lon: fresh.lon,
              horizontalAccuracyM: Math.max(fresh.accuracyM, 0.1),
            },
          }
        : {}),
    };
  }

  /**
   * FR-510 AC 2: one `battery-critical` event when the level reaches the participation's critical threshold,
   * armed again once it is above it or the phone charges (the rule by which `telemetry` clears it, FR-511 AC 3). The participation it was sent for is kept, so a reload does not repeat it.
   */
  function checkBattery(): void {
    const p = current();
    const threshold = collection.getSnapshot().config?.criticalBatteryPct;
    const level = device.battery.get();
    if (!batteryAlertLoaded || !p || threshold === undefined || level === null) return;
    const id = p.view.participation.participationId;
    if (level > threshold || device.charging.get() === true) {
      if (batteryAlerted === null) return;
      batteryAlerted = null;
      void storage.set(BATTERY_ALERT_KEY, null).catch(() => undefined);
      return;
    }
    if (
      batteryAlerted === id ||
      ['pending-approval', 'checked-out', 'rejected'].includes(p.view.participation.state) ||
      !can('reports.critical.send')
    )
      return;
    batteryAlerted = id;
    void storage.set(BATTERY_ALERT_KEY, id).catch(() => undefined);
    const event = { ...priorityBase('battery-critical'), batteryPct: level } as PriorityEvent;
    void outbox.submit(event).catch(() => undefined);
  }

  /**
   * ICD-004 §1.21 `myParticipation`: the caller already has a non-terminal participation (the app restarted, or
   * the phone was reloaded). Resume it instead of leaving the user stuck behind `participation.already-active`.
   */
  async function resumeFromIncidents(items: readonly FieldIncident[]): Promise<void> {
    if (participation.getSnapshot().phase !== 'browsing') return;
    const mine = items.find((item) => item.myParticipation);
    if (!mine?.myParticipation) return;
    const { participationId } = mine.myParticipation;
    try {
      const view = await gateway.getParticipation(participationId);
      if (participation.getSnapshot().phase !== 'browsing') return;
      await downlink.reset(participationId);
      participation.set({
        phase: 'participating',
        view: {
          participation: view.participation,
          incident: { incidentId: mine.incidentId, mode: mine.mode },
          fieldDataAvailable: true,
        },
        checkOut: NO_CHECK_OUT,
        disconnect: null,
      });
      try {
        await downlink.pull();
        setView(view);
      } catch (error) {
        refreshView = true;
        onReachability(error instanceof GatewayError, reasonCodeOf(error));
      }
      startLocation();
      scheduleSync(syncIntervalMs());
    } catch (error) {
      onReachability(error instanceof GatewayError, reasonCodeOf(error));
    }
  }

  async function requestCheckOut(taskOutcome: TaskOutcome | undefined): Promise<CommandResult> {
    await ready;
    const p = current();
    if (!p || p.checkOut.status !== 'none') return fail('command.not-allowed');
    if (['checked-out', 'rejected'].includes(p.view.participation.state))
      return fail('command.not-allowed');
    const event = {
      ...priorityBase('check-out'),
      type: 'check-out',
      ...(taskOutcome ? { payload: { taskOutcome } } : {}),
    } as PriorityEvent;
    participation.set({
      ...p,
      checkOut: {
        status: 'pending',
        eventId: event.eventId,
        requestedAt: event.deviceTime,
        taskOutcome: taskOutcome ?? null,
        delivered: false,
      },
    });
    await persistCache();
    updateCollection(); // stops collection at once (FR-317)
    await outbox.submit(event, { flushFirst: true });
    const removed = current();
    if (removed?.view.participation.state === 'removed')
      await finishParticipation(removed, nowIso(), 'removed');
    return ok;
  }

  const core: FieldCore = {
    stores: {
      session: readOnly(session),
      incidents: readOnly(incidents),
      participation: readOnly(participation),
      collection: readOnly(collection),
      link: readOnly(link),
      outbox: readOnly(outbox.store),
      downlink: readOnly(downlink.store),
      teamAlerts: readOnly(downlink.teamAlertsStore),
      mapData: readOnly(mapData),
      readiness: readOnly(readiness),
    },
    ready,
    dev: null,

    now: () => clock.now(),

    // `register` opens the Keycloak registration page; the fixture user signs in either way.
    async signIn(signInOptions = {}) {
      if (restoring) return fail('command.not-allowed');
      // A pending redirect is no lock: back from the sign-in page (back/forward cache) the user can try again.
      const now = session.getSnapshot();
      const before: SessionSnapshot =
        now.status !== 'signing-in'
          ? now
          : userWhileSigningIn
            ? { status: 'expired', reasonCode: 'auth.unauthenticated', user: userWhileSigningIn }
            : { status: 'signed-out' };
      userWhileSigningIn = before.status === 'expired' ? before.user : null;
      session.set({ status: 'signing-in' });
      const outcome = await sessionProvider
        .signIn({ register: signInOptions.register ?? false })
        .catch((): SessionOutcome => ({ kind: 'failed', reasonCode: 'unknown' }));
      // `redirected` (with Keycloak the promise may never settle): `signing-in` until the page leaves.
      if (outcome.kind === 'redirected') return ok;
      userWhileSigningIn = null;
      const reasonCode = applySession(outcome, before);
      return reasonCode ? fail(reasonCode) : ok;
    },

    async signOut() {
      await ready;
      // FR-103 AC 2: no sign-out while participating, nor while a join is on its way; the UI asks to check out first.
      if (current() || participation.getSnapshot().phase === 'requesting')
        return fail('session.check-out-first');
      // A shared phone: nothing keeps tracking for the user who left.
      stopLocation();
      mapData.set(emptyMap(mapData.getSnapshot()));
      session.set({ status: 'signed-out' });
      participation.set(browsing());
      incidents.set({ status: 'idle', items: [], reasonCode: null, loadedAt: null });
      await persistCache();
      // Keycloak: also ends the identity provider's session, which may leave the page and come back.
      await sessionProvider.signOut();
      return ok;
    },

    async refreshIncidents() {
      await ready;
      if (!signedIn()) return fail('command.not-allowed');
      if (cacheRestorePending) {
        try {
          await downlink.pull();
          restoreCachedIncidentData();
        } catch (error) {
          onReachability(error instanceof GatewayError, reasonCodeOf(error));
          return fail(reasonCodeOf(error));
        }
      }
      incidents.set({ ...incidents.getSnapshot(), status: 'loading', reasonCode: null });
      try {
        const { items } = await gateway.listIncidents();
        onReachability(true, null);
        incidents.set({ status: 'ready', items, reasonCode: null, loadedAt: nowIso() });
        await resumeFromIncidents(items);
        await persistCache();
        return ok;
      } catch (error) {
        onReachability(error instanceof GatewayError, reasonCodeOf(error));
        incidents.set({
          ...incidents.getSnapshot(),
          status: 'error',
          reasonCode: reasonCodeOf(error),
        });
        await persistCache();
        return fail(reasonCodeOf(error));
      }
    },

    selectIncident(incidentId) {
      const p = participation.getSnapshot();
      if (p.phase !== 'browsing') return;
      participation.set({ ...browsing(), selectedIncidentId: incidentId });
    },

    acceptDataNotice() {
      const p = participation.getSnapshot();
      if (p.phase !== 'browsing' || !p.selectedIncidentId) return fail('command.not-allowed');
      participation.set({ ...p, dataNoticeAcceptedAt: nowIso() });
      return ok;
    },

    async join(joinOptions = {}) {
      await ready;
      const p = participation.getSnapshot();
      if (!signedIn() || p.phase !== 'browsing' || !p.selectedIncidentId)
        return fail('command.not-allowed');
      if (!can('incidents.join')) return fail('command.capability-missing');
      if (!p.dataNoticeAcceptedAt) return fail('join.data-notice-required');
      const incident = incidents
        .getSnapshot()
        .items.find((i) => i.incidentId === p.selectedIncidentId);
      if (incident && !incident.acceptingJoins) return fail('incident.not-accepting-joins');
      const incidentId = p.selectedIncidentId;
      // Battery at join only when known (FR-302); never a guessed value.
      const batteryPct = joinOptions.batteryPct ?? device.battery.get();
      // The same requestId on a retry of the same request: a repeat returns the original result (§1.21).
      if (pendingJoin?.incidentId !== incidentId) pendingJoin = { incidentId, requestId: newId() };
      participation.set({ phase: 'requesting', incidentId });
      try {
        const joined = await gateway.requestJoin(incidentId, {
          requestId: pendingJoin.requestId,
          dataNoticeAcceptedAt: p.dataNoticeAcceptedAt,
          ...(batteryPct === null ? {} : { batteryPctAtJoin: batteryPct }),
        });
        pendingJoin = null;
        collectionForbiddenFor = null;
        onReachability(true, null);
        await downlink.reset(joined.participationId);
        participation.set({
          phase: 'participating',
          view: {
            participation: joined,
            // The mode comes from the incident list or the view; never guessed (undefined until the view).
            incident: { incidentId, mode: incident?.mode },
            fieldDataAvailable: true,
          },
          checkOut: NO_CHECK_OUT,
          disconnect: null,
        });
        // ICD-001 §4.2 rule 3: the downlink first, then the incident data.
        try {
          await downlink.pull();
          await readView(joined.participationId);
        } catch (error) {
          refreshView = true;
          onReachability(error instanceof GatewayError, reasonCodeOf(error));
        }
        startLocation();
        scheduleSync(syncIntervalMs());
        await persistCache();
        return ok;
      } catch (error) {
        onReachability(error instanceof GatewayError, reasonCodeOf(error));
        if (error instanceof GatewayError) pendingJoin = null;
        participation.set({
          ...browsing(),
          selectedIncidentId: incidentId,
          dataNoticeAcceptedAt: p.dataNoticeAcceptedAt,
          joinError: { incidentId, reasonCode: reasonCodeOf(error) },
        });
        if (reasonCodeOf(error) === 'participation.already-active') void core.refreshIncidents();
        return fail(reasonCodeOf(error));
      }
    },

    async cancelJoin() {
      const p = current();
      if (!p || !['pending-approval', 'awaiting-team'].includes(p.view.participation.state))
        return fail('command.not-allowed');
      // ICD-004 §1.21 rule 5: cancelling a pending request is the check-out priority event.
      return requestCheckOut(undefined);
    },

    async enableLocation() {
      await ready;
      if (!options.location) return fail('command.not-allowed');
      // After a denial or a missing source, a new request (the user may have changed the setting).
      if (['denied', 'unavailable'].includes(collection.getSnapshot().location)) stopLocation();
      startLocation();
      return ok;
    },

    acknowledgeKeepOpen() {
      keepOpenAcknowledged = true;
      refreshReadiness();
      return ok;
    },

    async enableSound() {
      const played = await device.playTestTone().catch(() => false);
      soundEnabled = soundEnabled || played;
      refreshReadiness();
      return played ? ok : fail('sound.unavailable');
    },

    respondToAssignment,
    getSubjects,
    reportOutcome,
    respondToInvitation,
    listJoinRequests,
    listInvitable,
    inviteToTeam,
    getRoster,
    distributeTask,
    decideJoinRequest,
    async startScan() {
      await ready;
      const p = current();
      if (!p || p.view.participation.state !== 'joined' || p.checkOut.status !== 'none')
        return fail('command.not-allowed');
      if (!can('scan.operate')) return fail('command.capability-missing');
      startLocation();
      const result = await changeState('scanning');
      if (result.ok) scheduleSync(0);
      return result;
    },

    async pause() {
      await ready;
      const p = current();
      if (!p || p.view.participation.state !== 'scanning') return fail('command.not-allowed');
      return changeState('paused');
    },

    async resume() {
      await ready;
      const p = current();
      if (!p || p.view.participation.state !== 'paused' || p.checkOut.status !== 'none')
        return fail('command.not-allowed');
      if (!can('scan.operate')) return fail('command.capability-missing');
      return changeState('scanning');
    },

    async sendPriority(type: CriticalActionType, sendOptions = {}): Promise<SendPriorityResult> {
      await ready;
      const p = current();
      // FR-806 AC 2: from Awaiting team until check-out, also when paused and after a disconnect.
      if (
        !p ||
        !(CRITICAL_ACTION_TYPES as readonly string[]).includes(type) ||
        ['pending-approval', 'checked-out', 'rejected'].includes(p.view.participation.state)
      )
        return fail('command.not-allowed');
      if (!can('reports.critical.send')) return fail('command.capability-missing');
      const text = sendOptions.text?.trim();
      const event = {
        ...priorityBase(type),
        ...(text ? { payload: { text } } : {}),
      } as PriorityEvent;
      await outbox.submit(event);
      return { ok: true, eventId: event.eventId };
    },

    addPriorityText(eventId, text) {
      const p = current();
      const view = outbox.view(eventId);
      if (
        !p ||
        !view ||
        !(CRITICAL_ACTION_TYPES as readonly string[]).includes(view.type) ||
        !text.trim() ||
        ['checked-out', 'rejected'].includes(p.view.participation.state)
      )
        return fail('command.not-allowed');
      if (!can('reports.critical.send')) return fail('command.capability-missing');
      // Queued like every priority event: sent now, or when the phone is back online (FR-806 AC 2, 3).
      void outbox
        .submit({
          ...priorityBase('priority-event-details'),
          type: 'priority-event-details',
          payload: { detailsForEventId: eventId, text: text.trim() },
        } as PriorityEvent)
        .catch(() => undefined);
      return ok;
    },

    async cancelAsFalseAlarm(eventId) {
      await ready;
      const p = current();
      const view = outbox.view(eventId);
      if (
        !p ||
        !view ||
        !(CRITICAL_ACTION_TYPES as readonly string[]).includes(view.type) ||
        view.cancellation ||
        view.resolution
      )
        return fail('command.not-allowed');
      await outbox.submit({
        ...priorityBase('false-alarm-cancel'),
        type: 'false-alarm-cancel',
        payload: { cancelsEventId: eventId },
      } as PriorityEvent);
      return ok;
    },

    async acknowledge(messageId) {
      return (await downlink.acknowledge(messageId)) ? ok : fail('command.not-allowed');
    },

    dismissToast: (id) => downlink.dismissToast(id),

    dismissHiddenTimeNotice() {
      collection.set({ ...collection.getSnapshot(), hiddenTime: null });
    },

    checkOut: (taskOutcome) => requestCheckOut(taskOutcome),

    finishCheckOut() {
      const snapshot = participation.getSnapshot();
      // A declined request has nothing to check out of: it is only dismissed (FR-305 AC 5).
      const declined =
        snapshot.phase === 'participating' && snapshot.view.participation.state === 'rejected';
      if (snapshot.phase === 'checked-out' || declined) participation.set(browsing());
      // Location started with the join request; without a participation nothing may keep collecting.
      if (declined) void endParticipation();
    },

    dispose() {
      disposed = true;
      stopSync();
      if (drainTimer !== undefined) clock.clearTimeout(drainTimer);
      stopLocation();
      outbox.dispose();
      downlink.dispose();
      for (const unsubscribe of unsubscribers) unsubscribe();
      unsubscribeSession();
    },
  };

  const unsubscribers = [
    online.subscribe(() => {
      updateLink();
      if (!online.get()) return;
      if (current()) {
        scheduleSync(0);
        void outbox.run();
      } else drainReports();
    }),
    visibility.subscribe(onVisibility),
    devHidden.subscribe(onVisibility),
    collection.subscribe(refreshReadiness),
    session.subscribe(recordOwner),
    device.locationPermission.subscribe(refreshReadiness),
    device.wakeLock.subscribe(refreshReadiness),
    device.standalone.subscribe(refreshReadiness),
    device.battery.subscribe(refreshReadiness),
    device.battery.subscribe(checkBattery),
    device.charging.subscribe(checkBattery),
    collection.subscribe(checkBattery), // the threshold arrives with the downlink
    clockSkew.state.subscribe(refreshReadiness),
  ];

  const push = options.downlinkPush;
  if (push) {
    const follow = () =>
      push.follow(current()?.view.participation.participationId ?? null, downlink);
    follow();
    unsubscribers.push(participation.subscribe(follow), () => push.follow(null, downlink));
  }

  if (gateway instanceof LoopbackFieldGateway) return { ...core, dev: devControls(gateway) };
  return core;

  function devControls(loopback: LoopbackFieldGateway): DevControls {
    const scaled = 'setSpeed' in clock ? (clock as ScaledClock) : null;
    const dev = createStore<DevSnapshot>(devSnapshot());
    function devSnapshot(): DevSnapshot {
      const server = loopback.state.getSnapshot();
      return {
        networkLost: !server.networkAvailable,
        clockSpeed: scaled?.speed ?? 1,
        hidden: devHidden.get(),
        fired: server.fired,
        serverAcceptedReports: server.acceptedReports,
        serverQueuedMessages: server.queuedMessages,
      };
    }
    const refresh = () => dev.set(devSnapshot());
    unsubscribers.push(loopback.state.subscribe(refresh), devHidden.subscribe(refresh));
    return {
      state: readOnly(dev),
      events: loopback.fixtureEvents.map((e) => ({
        id: e.id,
        trigger:
          e.trigger.on === 'manual'
            ? 'manual'
            : e.trigger.on === 'priority-event'
              ? `${e.trigger.eventType} +${e.trigger.delayMs} ms`
              : `${e.trigger.on} +${e.trigger.delayMs} ms`,
      })),
      trigger(eventId) {
        const fired = loopback.trigger(eventId);
        if (fired) scheduleSync(0);
        return fired;
      },
      setInvitable(participants: readonly InvitableParticipant[]) {
        loopback.setInvitable(participants);
      },
      setSubjects(list: readonly FieldSubject[]) {
        loopback.setSubjects(list);
      },
      setRoster(members: readonly RosterMember[]) {
        loopback.setRoster(members);
      },
      rejectJoin() {
        loopback.rejectJoin();
      },
      addJoinRequest(displayName) {
        loopback.addJoinRequest(displayName);
      },
      invite(teamName, leader) {
        loopback.invite(teamName, leader);
        scheduleSync(0);
      },
      setNetworkLost(lost) {
        loopback.setNetworkAvailable(!lost);
        if (lost) return;
        if (current()) {
          scheduleSync(0);
          void outbox.run();
        } else drainReports();
      },
      setClockSpeed(speed) {
        scaled?.setSpeed(speed);
        refresh();
      },
      simulateHidden(ms) {
        devHidden.set(true);
        clock.setTimeout(() => devHidden.set(false), ms);
      },
      setJoinAnswer: (answer) => loopback.setJoinAnswer(answer),
    };
  }
}
