import {
  IconAlertOctagon,
  IconAlertTriangle,
  IconArrowBackUp,
  IconBell,
  IconBellRinging,
  IconBroadcast,
  IconCheck,
  IconChevronDown,
  IconCircleMinus,
  IconChevronLeft,
  IconChevronRight,
  IconChevronUp,
  IconClipboardList,
  IconClockHour4,
  IconCompass,
  IconDiamond,
  IconDrone,
  IconFocusCentered,
  IconInfoCircle,
  IconLanguage,
  IconLayoutDashboard,
  IconListCheck,
  IconMapPin,
  IconMessageCircle,
  IconMinus,
  IconPerspective,
  IconPlus,
  IconStack2,
  IconUser,
  IconUserCheck,
  IconUserSearch,
  IconUsers,
  IconUsersGroup,
  IconVolume,
  IconVolumeOff,
  IconX,
  type Icon as TablerIcon,
} from '@tabler/icons-react';
import type { ReactElement } from 'react';
import { ROLE_GLYPHS, type Glyph } from './icons/glyphs';
import styles from './icon.module.css';

const TABLER = {
  overview: IconLayoutDashboard,
  searchers: IconUsers,
  teams: IconUsersGroup,
  tasks: IconListCheck,
  subjects: IconUserSearch,
  log: IconClipboardList,
  places: IconMapPin,
  layers: IconStack2,
  language: IconLanguage,
  user: IconUser,
  back: IconArrowBackUp,
  close: IconX,
  'chevron-start': IconChevronLeft,
  'chevron-end': IconChevronRight,
  'chevron-up': IconChevronUp,
  'chevron-down': IconChevronDown,
  compass: IconCompass,
  tilt: IconPerspective,
  frame: IconFocusCentered,
  plus: IconPlus,
  minus: IconMinus,
  chat: IconMessageCircle,
  drone: IconDrone,
  bell: IconBell,
  'bell-ringing': IconBellRinging,
  volume: IconVolume,
  'volume-off': IconVolumeOff,
  'alert-octagon': IconAlertOctagon,
  'alert-triangle': IconAlertTriangle,
  'info-circle': IconInfoCircle,
  broadcast: IconBroadcast,
  check: IconCheck,
  diamond: IconDiamond,
  'user-check': IconUserCheck,
  clock: IconClockHour4,
  ended: IconCircleMinus,
} as const satisfies Record<string, TablerIcon>;

const PROJECT: Record<string, Glyph> = ROLE_GLYPHS;

export type IconName = keyof typeof TABLER | keyof typeof PROJECT;

export const ICON_NAMES: readonly IconName[] = [
  ...Object.keys(TABLER),
  ...Object.keys(PROJECT),
] as IconName[];

export interface IconProps {
  name: IconName;
  /** Pixels; default 20. */
  size?: number;
  /** Accessible name (already translated). Without it the icon is decorative. */
  label?: string;
  /** Mirror in RTL for glyphs that carry direction (conventions §6 rule 7). */
  mirrorInRtl?: boolean;
}

/** The only way features draw an icon; keeps the icon library inside shared/ui (conventions §7). */
export function Icon({ name, size = 20, label, mirrorInRtl = false }: IconProps): ReactElement {
  const mirror = mirrorInRtl || name === 'chevron-start' || name === 'chevron-end';
  const className = mirror ? `${styles.icon} ${styles.mirror}` : styles.icon;
  const a11y = label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true };
  const glyph = PROJECT[name];
  if (glyph) {
    return (
      <svg
        className={className}
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        {...a11y}
      >
        {glyph.paths.map((d) => (
          <path key={d} d={d} />
        ))}
      </svg>
    );
  }
  const Component = TABLER[name as keyof typeof TABLER];
  return <Component className={className} size={size} stroke={1.5} {...a11y} />;
}
