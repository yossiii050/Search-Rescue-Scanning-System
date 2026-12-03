import type { IconName } from '../../shared/ui';

/** The views of the side panel, in rail order (design §3.1). */
export const VIEW_IDS = [
  'overview',
  'searchers',
  'teams',
  'tasks',
  'alerts',
  'subjects',
  'log',
  'places',
  'layers',
] as const;

export type ViewId = (typeof VIEW_IDS)[number];

export const VIEW_ICONS: Record<ViewId, IconName> = {
  overview: 'overview',
  searchers: 'searchers',
  teams: 'teams',
  tasks: 'tasks',
  alerts: 'bell',
  subjects: 'subjects',
  log: 'log',
  places: 'places',
  layers: 'layers',
};

/**
 * The capability a view needs to be offered, when it has one of its own. The other views are open to
 * everyone who may see the incident (`c2.view`, checked by the route); their actions are gated inside.
 */
export const VIEW_CAPABILITY: Partial<Record<ViewId, string>> = {
  log: 'log.view',
};

export function isViewId(value: string | undefined): value is ViewId {
  return (VIEW_IDS as readonly string[]).includes(value ?? '');
}
