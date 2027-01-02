import type {
  FieldSubject,
  InvitableList,
  InvitableParticipant,
  JoinRequestItem,
  RosterMember,
} from './gateway/field-gateway';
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
  OwnCoverageArea,
  SearchAreaShape,
} from './gateway/field-gateway';
import type { LocationPermission, WakeLockState } from './platform/device';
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

/**
 * `expired`: the session ended without a sign-out (`401` that a refresh cannot fix, `session.revoked`). Show
 * `fieldCodeKey('reasonCode', reasonCode)` and offer `signIn()`; device data (buffer, outbox) stays. `user` is the
 * last signed-in user: commands that queue on the phone (critical actions, pause, resume, start scan, check-out)
 * keep working (FR-806 AC 2); `refreshIncidents` and `join` need `signIn()` first.
 *
 * `signed-out` with a `reasonCode`: coming back from the identity provider did not sign in (for example
 * `auth.user-blocked`, `network.unavailable`); show it next to the sign-in button. A failed `signIn()` command
 * returns its reason code instead.
 */
export type SessionSnapshot =
  | { readonly status: 'signed-out'; readonly reasonCode?: string }
  | { readonly status: 'signing-in' }
  | { readonly status: 'signed-in'; readonly user: SessionUser }
  | { readonly status: 'expired'; readonly reasonCode: string; readonly user: SessionUser };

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
  /** The incident's mode at check-out, so the summary stays marked (FR-217). */
  readonly incidentMode: string | undefined;
  readonly participationId: string;
  /**
   * `request-cancelled` when the participation was still waiting for approval or a team (FR-317 AC 1);
   * `ended-by-command` for a release or an incident closure (FR-318 AC 1, FR-214 AC 2), and `request-closed` when
   * that happened to a request that was still waiting.
   */
  readonly kind: 'checked-out' | 'request-cancelled' | 'ended-by-command' | 'request-closed';
  readonly taskOutcome: TaskOutcome | null;
  readonly requestedAt: string;
  readonly confirmedAt: string;
  readonly scanningMs: number;
  readonly distanceM: number;
  /** Reports still on the phone: 0 means "All data sent". */
  readonly unsentReports: number;
}

/**
 * provisional: OQ-065. The §1.21 `FieldParticipationView` as the device holds it: `incident.mode` is undefined only
 * between the join answer and the first view read (the core never guesses a mode).
 */
export type ParticipationView = Omit<FieldParticipationView, 'incident'> & {
  readonly incident: Omit<FieldParticipationView['incident'], 'mode'> & {
    readonly mode: string | undefined;
  };
};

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
      readonly view: ParticipationView;
      readonly checkOut: CheckOutState;
      readonly disconnect: DisconnectInfo | null;
    }
  | { readonly phase: 'checked-out'; readonly summary: CheckOutSummary };

// ---- collection -------------------------------------------------------------------------------------------------

/** The downlink `config` (ICD-001 §4.1): the only source of the intervals and thresholds (§5). */
export interface FieldConfig {
  readonly configVersion: number;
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
  /**
   * Accuracy is worse than `config.lowAccuracyThresholdM` (the "GPS settling" indicator; no filtering, OQ-063).
   * False while there is no config.
   */
  readonly settling: boolean;
  readonly lastFixAt: string | null;
  /**
   * Scanning time before `scanningSince`. Show the live time with `liveScanningMs(collection, core.now())`; never
   * compute it with the screen's own clock.
   */
  readonly scanningMs: number;
  readonly scanningSince: string | null;
  /** Distance walked along the collected track, meters. */
  readonly distanceM: number;
  readonly hiddenTime: HiddenTimeNotice | null;
  /**
   * The participation's downlink `config`, or null until the first downlink brings one. No location is collected
   * while it is null (ICD-001 §5: intervals are never hard-coded).
   */
  readonly config: FieldConfig | null;
}

// ---- readiness --------------------------------------------------------------------------------------------------

/** What the readiness check reads (field-web-direction.md §5, FR-304 adapted by ADR-0026, OQ-064). */
export interface ReadinessSnapshot {
  /** `granted` once a fix arrived; `denied` also when the location source reported it. */
  readonly locationPermission: LocationPermission;
  /** A fix arrived since the location source started. */
  readonly positionFix: boolean;
  /** Accuracy of the last fix, meters (the live "GPS settling" value). */
  readonly accuracyM: number | null;
  readonly wakeLock: WakeLockState;
  /** The app runs from the Home Screen (installed). */
  readonly standalone: boolean;
  /** The two-tone test sound played after a tap (`enableSound()`), so alerts can sound (OQ-067). */
  readonly soundEnabled: boolean;
  /** Battery percent, or null when the platform does not tell (iOS): show "not available", never a value. */
  readonly batteryLevel: number | null;
  /** The blocking "keep the app open" acknowledgement of OQ-064 (`acknowledgeKeepOpen()`). */
  readonly appKeepOpenAcknowledged: boolean;
  /**
   * Device clock minus server clock in whole seconds while it differs by more than 30 s (positive: the phone is
   * ahead); null within 30 s or before a server answer (S9-07, OQ-158). Not null shows the clock warning.
   */
  readonly clockSkewSec: number | null;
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
  /**
   * Texts of the event, oldest first: the text given to `sendPriority` (`sent` with the event), then every text
   * added after sending, each its own `priority-event-details` event (FR-806 AC 3). Empty when none.
   */
  readonly details: readonly PriorityDetails[];
  /** From `priority-event-resolved` (FR-808): the strip of an SOS clears. */
  readonly resolution: { readonly cause: string; readonly at: string } | null;
  /** A `false-alarm-cancel` sent for this event (FR-807). */
  readonly cancellation: {
    readonly eventId: string;
    readonly delivery: PriorityDelivery;
    readonly requestedAt: string;
  } | null;
}

export interface PriorityDetails {
  readonly text: string;
  readonly delivery: DetailsDelivery;
  readonly addedAt: string;
  /** The `priority-event-details` event carrying a text added after sending. */
  readonly eventId?: string;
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
  /** `alert`: a new or changed Team Leader alert copy (S9-12); `code` is its alert type. */
  readonly kind: 'field-notification' | 'priority-event-resolved' | 'alert' | 'unknown';
  readonly type: string;
  /**
   * `field-notification` code, the resolution cause of `priority-event-resolved`, or the alert type of `alert`
   * (show `fieldCodeKey('alertType', code)`).
   */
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
  /** Diagnostics only: the last purge-type message. Screens read `participation` (`view.fieldDataAvailable`, `disconnect`). */
  readonly purge: { readonly type: string; readonly at: string; readonly seq: number } | null;
  readonly lastProcessedSeq: number;
}

// ---- team alerts ------------------------------------------------------------------------------------------------

/**
 * The latest Team Leader copy of one alert (downlink `alert`, ICD-001 §4.2, ADR-0025 rule 13): a later copy of the
 * same `alertId` replaces the earlier one. Codes are open catalogs: show them with `fieldCodeKey('alertType' |
 * 'alertLevel' | 'alertState', code)`. The copy carries no member name (OQ-175): show "Team member".
 */
export interface TeamAlertCopy {
  readonly alertId: string;
  /** `sos`, `subject-found`, `critical-finding`, `lost-contact`, `battery-critical`, or a newer type. */
  readonly type: string;
  /** `critical`, `warning`, `info`, or a newer level. */
  readonly level: string;
  /** `open` or `resolved` (a newer state counts as open, so it is never hidden). */
  readonly state: string;
  /** False when `state` is `resolved`. */
  readonly isOpen: boolean;
  /** C2 acknowledged the alert ("C2 acknowledged"). */
  readonly isAcknowledged: boolean;
  /** The team member the alert concerns, or null. */
  readonly concernsParticipationId: string | null;
  /** Where the alert was raised (WGS 84 `[lon, lat]`), or null. Personal data. */
  readonly position: { readonly lonLat: LonLat; readonly accuracyM: number | null } | null;
  readonly raisedAt: string;
  /** `createdAt` of the downlink message that brought this copy. */
  readonly updatedAt: string;
  /** `recipientSeq` of that message: a copy only replaces one with a lower sequence. */
  readonly recipientSeq: number;
}

/**
 * The Team Leader alert copies of the current participation. Cleared by every purge-type downlink message, by the
 * check-out confirmation, and by a new participation, on the phone's storage too (FR-1008, FR-1012).
 */
export interface TeamAlertsSnapshot {
  /** Every copy: open ones first, then resolved ones; newest `raisedAt` first within each. */
  readonly items: readonly TeamAlertCopy[];
  /** Open copies only (the "Needs attention" list), same order. */
  readonly open: readonly TeamAlertCopy[];
  /** Open copies with level `critical` (the red strip on the field screen), same order. */
  readonly openCritical: readonly TeamAlertCopy[];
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
  /**
   * The collected track, split where collection stopped (pause, hidden page): no line across a gap. An append
   * replaces only the last segment; earlier segments keep their identity.
   */
  readonly ownTrack: readonly (readonly LonLat[])[];
  /** Increases on every change of `ownTrack` (never decreases): update the map source only when it changes. */
  readonly trackVersion: number;
  /**
   * The own coverage as the server last sent it (FR-613), always an estimate (FR-610). Empty before the first answer and
   * after a disconnect, a removal, or a check-out. Kept in memory only.
   */
  readonly ownCoverage: readonly OwnCoverageArea[];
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
  /** From the downlink `config`; null before it (no position is then marked low accuracy). */
  readonly lowAccuracyThresholdM: number | null;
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
  /** Team Leader alert copies (S9-12); show them only when `isTeamLeader(participation)` is true. */
  readonly teamAlerts: ReadableStore<TeamAlertsSnapshot>;
  readonly mapData: ReadableStore<MapDataSnapshot>;
  readonly readiness: ReadableStore<ReadinessSnapshot>;
}

/** Developer controls (loopback gateway only; the panel at `/__dev` in dev builds). */
export interface DevControls {
  readonly state: ReadableStore<DevSnapshot>;
  readonly events: readonly { readonly id: string; readonly trigger: string }[];
  /** Runs a fixture event now on the active participation; false when there is none. */
  trigger(eventId: string): boolean;
  /** Simulates network loss (demo step 8). */
  setNetworkLost(lost: boolean): void;
  /** A Casual user asks to join the team of the signed-in leader. */
  addJoinRequest(displayName: string): void;
  /** Rejects the own pending join request. */
  rejectJoin(): void;
  /** A team invites the own participation; `leader` is who the member sees after accepting. */
  invite(teamName: string, leader?: { readonly name: string; readonly phone?: string }): void;
  /** Sets who the leader of the led team may invite. */
  setInvitable(participants: readonly InvitableParticipant[]): void;
  /** Sets what the roster of the led team returns. */
  setRoster(members: readonly RosterMember[]): void;
  /** Who the loopback search is for (developer control and tests). */
  setSubjects(subjects: readonly FieldSubject[]): void;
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

export type SubjectCard = FieldSubject & { readonly photo?: Blob };

export interface SubjectsView {
  readonly items: readonly SubjectCard[];
  /** The list could not be read again and may be out of date. */
  readonly stale: boolean;
}

export interface FieldCore {
  readonly stores: FieldStores;
  /** Resolves when the device state was read from storage. Commands wait for it themselves. */
  readonly ready: Promise<void>;
  /** Present with the loopback gateway only. */
  readonly dev: DevControls | null;

  /**
   * The core's clock in milliseconds since the epoch (runs faster under the developer clock). Use it for every
   * time a screen shows (scanning time, "x s ago"); never `Date.now()`.
   */
  now(): number;

  /** `register: true` opens the account registration page (Keycloak, S8-06); the fixture user signs in either way. */
  signIn(options?: { register?: boolean }): Promise<CommandResult>;
  signOut(): Promise<CommandResult>;
  refreshIncidents(): Promise<CommandResult>;
  selectIncident(incidentId: string | null): void;
  acceptDataNotice(): CommandResult;
  join(options?: { batteryPct?: number }): Promise<CommandResult>;
  cancelJoin(): Promise<CommandResult>;
  /** Starts the location source (readiness check); S8-03 asks the browser for permission here. */
  enableLocation(): Promise<CommandResult>;
  /** The blocking "keep the app open" acknowledgement of the readiness check (OQ-064). */
  acknowledgeKeepOpen(): CommandResult;
  /** Plays the two-tone test sound from a tap (unlocks audio on iOS); `readiness.soundEnabled` on success. */
  enableSound(): Promise<CommandResult>;
  /** Accepts or rejects the offered assignment (FR-404); only while `mayAnswerAssignment` holds. */
  respondToAssignment(accept: boolean, reason?: string): Promise<CommandResult>;
  /**
   * Who the search is for, as far as this participant may see (FR-209, FR-1001): the newest answer, or what was
   * read before when the server cannot be reached. Held in memory only and gone with the incident data (FR-1009).
   */
  getSubjects(): Promise<SubjectsView | undefined>;
  /** Reports the outcome of an accepted assignment (FR-408): own, the led team's, or a member's. */
  reportOutcome(
    target: { readonly assignmentId: string; readonly taskVersion: number },
    outcome: TaskOutcome,
    reason?: string,
  ): Promise<CommandResult>;
  /** The pending Casual join requests of the led team (FR-316 AC 2); `undefined` when they cannot be read. */
  listJoinRequests(): Promise<readonly JoinRequestItem[] | undefined>;
  /** Participants without a team whom the leader may invite (FR-310); `undefined` when they cannot be read. */
  listInvitable(): Promise<InvitableList | undefined>;
  inviteToTeam(participationId: string, teamVersion: number): Promise<CommandResult>;
  /** The members of the led team (FR-316); `undefined` when they cannot be read. */
  getRoster(): Promise<readonly RosterMember[] | undefined>;
  /** Puts a member on the team's accepted task or leaves them off (FR-405). */
  distributeTask(memberParticipationId: string, onTask: boolean): Promise<CommandResult>;
  decideJoinRequest(request: JoinRequestItem, approve: boolean): Promise<CommandResult>;
  /** Accepts or declines a pending team invitation (FR-310). */
  respondToInvitation(invitationId: string, accept: boolean): Promise<CommandResult>;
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
  /** Leaves a finished participation: after a check-out, or a declined join request (FR-305 AC 5). */
  finishCheckOut(): void;
  /** Stops timers and listeners (tests, hot reload). */
  dispose(): void;
}
