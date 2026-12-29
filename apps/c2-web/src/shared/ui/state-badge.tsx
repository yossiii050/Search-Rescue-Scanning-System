import { Icon, type IconName } from './icon';
import styles from './badge.module.css';

/** The five status tones (S14-01, ui-direction §2.4). A tone is a colour and an icon, always beside the state's name. */
type StateTone = 'working' | 'waiting' | 'warning' | 'critical' | 'ended';

const TONE_OF: Readonly<Record<string, StateTone>> = {
  open: 'working',
  scanning: 'working',
  accepted: 'working',
  'in-progress': 'working',
  'pending-approval': 'waiting',
  'awaiting-team': 'waiting',
  joined: 'waiting',
  paused: 'waiting',
  waiting: 'waiting',
  created: 'waiting',
  assigned: 'waiting',
  offered: 'waiting',
  reported: 'waiting',
  suspended: 'warning',
  'checked-out': 'ended',
  removed: 'ended',
  rejected: 'ended',
  ended: 'ended',
  resolved: 'ended',
  closed: 'ended',
};

const TONE_CLASS = {
  working: styles.toneWorking,
  waiting: styles.toneWaiting,
  warning: styles.toneWarning,
  critical: styles.toneCritical,
  ended: styles.toneEnded,
} as const satisfies Record<StateTone, string | undefined>;

const TONE_ICON = {
  working: 'broadcast',
  waiting: 'clock',
  warning: 'alert-triangle',
  critical: 'alert-octagon',
  ended: 'ended',
} as const satisfies Record<StateTone, IconName>;

export interface StateBadgeProps {
  /** The state code of the participant, task, assignment, or incident. */
  code: string;
  /** Its translated name. */
  label: string;
}

/** A state as a badge: the same colour and icon wherever that state appears. An unknown code stays neutral. */
export function StateBadge({ code, label }: StateBadgeProps) {
  const tone = TONE_OF[code];
  if (tone === undefined)
    return <span className={`${styles.badge} ${styles.neutral}`}>{label}</span>;
  return (
    <span className={`${styles.badge} ${styles.state} ${TONE_CLASS[tone]}`} data-tone={tone}>
      <Icon name={TONE_ICON[tone]} size={14} />
      {label}
    </span>
  );
}
