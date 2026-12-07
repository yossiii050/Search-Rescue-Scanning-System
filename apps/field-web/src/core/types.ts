import type {
  CollectionMode,
  CollectionState,
  CriticalActionType,
  DetailsDelivery,
  LocationStatus,
  PriorityDelivery,
  PriorityEventType,
  TaskOutcome,
} from './codes';
import type {
  FieldIncident,
  FieldParticipationView,
  GeoPolygon,
  LonLat,
  SearchAreaShape,
} from './gateway/field-gateway';
import type { ReadableStore } from './store';

/*
 * Snapshot types of the public stores (core/README.md is the reference). Every snapshot is immutable and replaced
 * on change. Times are RFC 3339 UTC strings; positions are WGS 84 `[lon, lat]`; codes are looked up in the
 * `field-codes` namespace (core/codes.ts).
 */

// ---- session ----------------------------------------------------------------------------------------------------

export interface SessionUser {
  readonly userId: string;
  readonly displayName: string;
  /** ADR-0013 capabilities, for example `scan.operate`, `reports.critical.send`. Gate the UI on these. */
  readonly capabilities: readonly string[];
}

export type SessionSnapshot =
  | { readonly status: 'signed-out' }
  | { readonly status: 'signing-in' }
  | { readonly status: 'signed-in'; readonly user: SessionUser };

// ---- incidents --------------------------------------------------------------------------------------------------

export interface IncidentsSnapshot {
  readonly status: 'idle' | 'loading' | 'ready' | 'error';
  /** The last list received (kept while reloading or after an error). provisional: OQ-065 */
  readonly items: readonly FieldIncident[];
  readonly reasonCode: string | null;
  readonly loadedAt: string | null;
}

// ---- participation ----------------------------------------------------------------------------------------------

export type CheckOutState =
  | { readonly status: 'none' }
  | {
      readonly status: 'pending';
      readonly eventId: string;
      readonly requestedAt: string;
      readonly taskOutcome: TaskOutcome | null;
      /** The check-out event got its `202` (it is still pending until `check-out-confirmed`, FR-317 AC 4). */
      readonly delivered: boolean;
    };

export interface DisconnectInfo {
  readonly type: 'incident-disconnect' | 'participation-removed' | 'user-blocked';
  readonly at: string;
}

export interface CheckOutSummary {
  readonly incidentId: string;
  readonly participationId: string;
  /** `request-cancelled` when the participation was still waiting for approval or a team (FR-317 AC 1). */
  readonly kind: 'checked-out' | 'request-cancelled';
  readonly taskOutcome: TaskOutcome | null;
  readonly requestedAt: string;
  readonly confirmedAt: string;
  readonly scanningMs: number;
  readonly distanceM: number;
  /** Reports still on the phone: 0 means "All data sent". */
  readonly unsentReports: number;
}

/** provisional: OQ-065. The view of ICD-004 v0.7 §1.21 plus the device's own progress. */
export type ParticipationSnapshot =
  | {
      readonly phase: 'browsing';
      readonly selectedIncidentId: string | null;
      /** Set by `acceptDataNotice()` for the selected incident (FR-303). */
      readonly dataNoticeAcceptedAt: string | null;
      readonly joinError: { readonly incidentId: string; readonly reasonCode: string } | null;
    }
  | { readonly phase: 'requesting'; readonly incidentId: string }
  | {
      readonly phase: 'participating';
      /** `view.participation.state` is the FR-307 state; `view.fieldDataAvailable` false after a purge. */
      readonly view: FieldParticipationView;
      readonly checkOut: CheckOutState;
      readonly disconnect: DisconnectInfo | null;
    }
  | { readonly phase: 'checked-out'; readonly summary: CheckOutSummary };

// ---- collection -------------------------------------------------------------------------------------------------

export interface FieldConfig {
  readonly configVersion: number | null;
  readonly samplingIntervalSec: number;
  readonly uploadIntervalSec: number;
  readonly lowAccuracyThresholdM: number;
  readonly lowBatteryPct: number;
  readonly criticalBatteryPct: number;
}

export interface HiddenTimeNotice {
  /** How long collection was interrupted while the page was hidden (ADR-0026 rule 7). */
  readonly hiddenMs: number;
  readonly hiddenAt: string;
  readonly visibleAt: string;
}

export interface CollectionSnapshot {
  /** FR-515 AC 4: what the status chip shows. */
  readonly state: CollectionState;
  /** `Downlink.collection.mode` of the last downlink, or null before the first one. */
  readonly mode: CollectionMode | null;
  readonly location: LocationStatus;
  readonly accuracyM: number | null;
  /** Accuracy is worse than `config.lowAccuracyThresholdM` (the "GPS settling" indicator; no filtering, OQ-063). */
  readonly settling: boolean;
  readonly lastFixAt: string | null;
  /** Scanning time before `scanningSince`; live time = scanningMs + (now − scanningSince). */
  readonly scanningMs: number;
  readonly scanningSince: string | null;
  /** Distance walked along the collected track, meters. */
  readonly distanceM: number;
  readonly hiddenTime: HiddenTimeNotice | null;
  readonly config: FieldConfig;
}

// ---- link -------------------------------------------------------------------------------------------------------

export interface LinkSnapshot {
  /** The last request reached the server and the browser reports a network. */
  readonly online: boolean;
  /** Routine reports saved on the phone and not yet accepted by the server ("Saving locally · N", FR-505 AC 1). */
  readonly bufferedCount: number;
  readonly lastUploadAt: string | null;
  readonly sending: boolean;
  readonly lastErrorReasonCode: string | null;
}

// ---- outbox -----------------------------------------------------------------------------------------------------

export interface PriorityEventView {
  readonly eventId: string;
  readonly type: PriorityEventType;
  readonly createdAt: string;
  /** FR-508 AC 3: `delivered` once the server answered `202`. */
  readonly delivery: PriorityDelivery;
  readonly deliveredAt: string | null;
  readonly failedReasonCode: string | null;
  /** Text sent with the event, or added after sending (`held` on the phone, OQ-091). */
  readonly details: { readonly text: string; readonly delivery: DetailsDelivery } | null;
  /** From `priority-event-resolved` (FR-808): the strip of an SOS clears. */
  readonly resolution: { readonly cause: string; readonly at: string } | null;
  /** A `false-alarm-cancel` sent for this event (FR-807). */
  readonly cancellation: {
    readonly eventId: string;
    readonly delivery: PriorityDelivery;
    readonly requestedAt: string;
  } | null;
}

export interface OutboxSnapshot {
  /** Every priority event of the current participation, oldest first (cancellations appear on their target). */
  readonly events: readonly PriorityEventView[];
}

// ---- downlink ---------------------------------------------------------------------------------------------------

export interface TakeoverMessage {
  readonly messageId: string;
  readonly recipientSeq: number;
  /** `unknown`: a `requiresAck` message of a type this client does not know, shown generically (OQ-061). */
  readonly kind: 'critical-broadcast' | 'unknown';
  readonly type: string;
  readonly createdAt: string;
  readonly receivedAt: string;
  /** Show `field-codes:broadcastTemplate.<code>` when known, else `text` (ICD-001 §4.2). */
  readonly templateCode: string | null;
  readonly text: string | null;
}

export interface ToastMessage {
  readonly id: string;
  readonly kind: 'field-notification' | 'priority-event-resolved' | 'unknown';
  readonly type: string;
  /** `field-notification` code, or the resolution cause of `priority-event-resolved`. */
  readonly code: string | null;
  /** For `priority-event-resolved`: the resolved event's type. */
  readonly eventType: string | null;
  readonly createdAt: string;
  readonly expiresAt: string;
}

export interface DownlinkSnapshot {
  /** Full-screen messages waiting for the user's Acknowledge, in `recipientSeq` order ("1 of 2"). */
  readonly takeover: readonly TakeoverMessage[];
  /** Toasts to show now: at most 2, 5 s each, none while a takeover is open (field-web-direction §4.6). */
  readonly toasts: readonly ToastMessage[];
  readonly queuedToasts: number;
  /** False after `incident-disconnect`, `participation-removed`, `user-blocked`, `purge-incident-data`. */
  readonly fieldDataAvailable: boolean;
  readonly purge: { readonly type: string; readonly at: string } | null;
  readonly lastProcessedSeq: number;
}

// ---- map data ---------------------------------------------------------------------------------------------------

export interface OwnPosition {
  readonly lonLat: LonLat;
  readonly accuracyM: number;
  readonly headingDeg: number | null;
  /** Accuracy worse than the low-accuracy threshold: draw the circle amber (FR-512). */
  readonly lowAccuracy: boolean;
  readonly at: string;
}

export interface MapDataSnapshot {
  readonly ownPosition: OwnPosition | null;
  /** The collected track, split where collection stopped (pause, hidden page): no line across a gap. */
  readonly ownTrack: readonly (readonly LonLat[])[];
  readonly taskArea: {
    readonly taskId: string;
    readonly taskName: string;
    readonly geometry: GeoPolygon;
    readonly sweepWidthM: number;
  } | null;
  readonly searchArea: {
    readonly geometry: GeoPolygon;
    readonly shape: SearchAreaShape | null;
  } | null;
  readonly lowAccuracyThresholdM: number;
}

// ---- commands ---------------------------------------------------------------------------------------------------

/** Result of a command: a rejection carries a `field-codes:reasonCode.*` code; it never throws. */
export type CommandResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reasonCode: string };

export type SendPriorityResult =
  | { readonly ok: true; readonly eventId: string }
  | { readonly ok: false; readonly reasonCode: string };

export interface FieldStores {
  readonly session: ReadableStore<SessionSnapshot>;
  readonly incidents: ReadableStore<IncidentsSnapshot>;
  readonly participation: ReadableStore<ParticipationSnapshot>;
  readonly collection: ReadableStore<CollectionSnapshot>;
  readonly link: ReadableStore<LinkSnapshot>;
  readonly outbox: ReadableStore<OutboxSnapshot>;
  readonly downlink: ReadableStore<DownlinkSnapshot>;
  readonly mapData: ReadableStore<MapDataSnapshot>;
}

/** Developer controls (loopback gateway only; the panel at `/__dev` in dev builds). */
export interface DevControls {
  readonly state: ReadableStore<DevSnapshot>;
  readonly events: readonly { readonly id: string; readonly trigger: string }[];
  /** Runs a fixture event now on the active participation; false when there is none. */
  trigger(eventId: string): boolean;
  /** Simulates network loss (demo step 8). */
  setNetworkLost(lost: boolean): void;
  /** Runs the core clock faster (1 = real time). */
  setClockSpeed(speed: number): void;
  /** Simulates the page being hidden for `ms` (demo step 9). */
  simulateHidden(ms: number): void;
  /** The answer to the next join request (default from the fixture), to show the Waiting screen. */
  setJoinAnswer(answer: 'joined' | 'pending-approval' | 'awaiting-team'): void;
}

export interface DevSnapshot {
  readonly networkLost: boolean;
  readonly clockSpeed: number;
  readonly hidden: boolean;
  readonly fired: Readonly<Record<string, number>>;
  readonly serverAcceptedReports: number;
  readonly serverQueuedMessages: number;
}

export interface FieldCore {
  readonly stores: FieldStores;
  /** Resolves when the device state was read from storage. Commands wait for it themselves. */
  readonly ready: Promise<void>;
  /** Present with the loopback gateway only. */
  readonly dev: DevControls | null;

  signIn(): Promise<CommandResult>;
  signOut(): Promise<CommandResult>;
  refreshIncidents(): Promise<CommandResult>;
  selectIncident(incidentId: string | null): void;
  acceptDataNotice(): CommandResult;
  join(options?: { batteryPct?: number }): Promise<CommandResult>;
  cancelJoin(): Promise<CommandResult>;
  enableLocation(): CommandResult;
  startScan(): Promise<CommandResult>;
  pause(): Promise<CommandResult>;
  resume(): Promise<CommandResult>;
  sendPriority(type: CriticalActionType, options?: { text?: string }): Promise<SendPriorityResult>;
  addPriorityText(eventId: string, text: string): CommandResult;
  cancelAsFalseAlarm(eventId: string): Promise<CommandResult>;
  acknowledge(messageId: string): Promise<CommandResult>;
  dismissToast(id: string): void;
  dismissHiddenTimeNotice(): void;
  checkOut(taskOutcome?: TaskOutcome): Promise<CommandResult>;
  finishCheckOut(): void;
  /** Stops timers and listeners (tests, hot reload). */
  dispose(): void;
}
