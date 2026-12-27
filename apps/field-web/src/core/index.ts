/**
 * Public API of the device core (ADR-0026 rule 12): the only file (with `core/react.ts`, the hooks) that features,
 * ui, map, and the app shell may import from `src/core`. The architecture tests enforce it
 * (docs/conventions/field-web.md). Reference: `src/core/README.md`.
 *
 * Screens use `core` (the app's instance) and the hooks; they never call the gateway or the storage. Everything
 * marked provisional follows ICD-004 v0.7 §1.21 and is replaced by generated types in S8-09/S8-12 without changing
 * the store shapes.
 */

// The app's core instance and the factories (tests, desk demos, S8-12 gateway switch).
export type {
  FieldSubject,
  InvitableList,
  InvitableParticipant,
  JoinRequestItem,
  RosterMember,
} from './gateway/field-gateway';
export type { SubjectCard, SubjectsView } from './types';
export { mayHoldSubjects } from './subjects';
export { mayAnswerAssignment, mayReportOutcome } from './assignment';
export { core } from './default-core';
export { createCore, type CreateCoreOptions } from './create-core';
export { createLoopbackCore, type LoopbackCoreOptions } from './loopback-core';

// Store and snapshot types.
export type { ReadableStore } from './store';
export type {
  CheckOutState,
  CheckOutSummary,
  CollectionSnapshot,
  CommandResult,
  DevControls,
  DevSnapshot,
  DisconnectInfo,
  DownlinkSnapshot,
  FieldConfig,
  FieldCore,
  FieldStores,
  HiddenTimeNotice,
  IncidentsSnapshot,
  LinkSnapshot,
  MapDataSnapshot,
  OutboxSnapshot,
  OwnPosition,
  ParticipationSnapshot,
  ParticipationView,
  PriorityDetails,
  PriorityEventView,
  ReadinessSnapshot,
  SendPriorityResult,
  SessionSnapshot,
  SessionUser,
  TakeoverMessage,
  TeamAlertCopy,
  TeamAlertsSnapshot,
  ToastMessage,
} from './types';

// Derived values and product switches.
export {
  COMPASS_POINTS,
  compassPoint,
  isTeamLeader,
  liveScanningMs,
  teamAlertAgeMs,
  teamAlertPlace,
  type CompassPoint,
  type TeamAlertPlace,
} from './selectors';

// Codes shown by the field (looked up in `field-codes`).
export {
  ALERT_LEVELS,
  ALERT_STATES,
  ALERT_TYPES,
  BROADCAST_TEMPLATE_CODES,
  COLLECTION_MODES,
  COLLECTION_STATES,
  CRITICAL_ACTION_TYPES,
  FIELD_CODE_CATALOG,
  fieldCodeKey,
  PARTICIPATION_STATES,
  PRIORITY_EVENT_TYPES,
  TASK_OUTCOMES,
  type CollectionMode,
  type CollectionState,
  type CriticalActionType,
  type DetailsDelivery,
  type FieldCodeGroup,
  type LocationStatus,
  type ParticipationState,
  type PriorityDelivery,
  type PriorityEventType,
  type TaskOutcome,
} from './codes';

// The gateway port and its provisional §1.21 types.
export {
  GatewayError,
  NetworkError,
  type AnyDownlinkMessage,
  type ChangeStateRequest,
  type FieldBatchResult,
  type FieldDownlink,
  type FieldGateway,
  type FieldIncident,
  type FieldParticipationView,
  type GeoPolygon,
  type JoinRequest,
  type LonLat,
  type Participation,
  type SearchAreaShape,
} from './gateway/field-gateway';
export { LoopbackFieldGateway, type LoopbackState } from './gateway/loopback-gateway';

// The clock skew warning (S9-07, OQ-158): the monitor a caller may pass to the factories.
export {
  createClockSkewMonitor,
  type ClockSkewMonitor,
  type ClockSkewSnapshot,
} from './clock-skew';

// The field fixture and the platform adapters a caller may pass to the factories.
export {
  FixtureError,
  parseFieldFixture,
  type FieldFixture,
  type FixtureEvent,
} from './fixture/field-fixture';
export { demoFixture, teamLeaderFixture } from './fixture/demo-fixture';
export { createScaledClock, systemClock, type Clock, type ScaledClock } from './platform/clock';
export { createSettableSignal, type BooleanSignal, type SettableSignal } from './platform/signals';
export {
  createMemoryDevice,
  type DeviceAdapters,
  type LocationPermission,
  type MemoryDevice,
  type ValueSignal,
  type WakeLockState,
} from './platform/device';
export { createMemoryStorage, type KeyValueStorage } from './platform/storage';
