/**
 * The screens of docs/design/field-web-direction.md §3, with their routes. The ids are also the keys
 * under `field-ui:screens.<id>`. The UI lane replaces each placeholder with its feature; the table stays.
 */
export const SCREENS = [
  { id: 'signIn', path: '/sign-in' },
  { id: 'incidents', path: '/incidents' },
  { id: 'join', path: '/incidents/:incidentId/join' },
  { id: 'waiting', path: '/waiting' },
  { id: 'readiness', path: '/readiness' },
  { id: 'field', path: '/field' },
  { id: 'criticalMessage', path: '/critical-message' },
  { id: 'disconnected', path: '/disconnected' },
  { id: 'checkedOut', path: '/checked-out' },
] as const;

export type ScreenId = (typeof SCREENS)[number]['id'];

/** Where "/" goes: the first screen of the flow (the session guard comes with the core session). */
export const HOME_PATH = '/sign-in';
