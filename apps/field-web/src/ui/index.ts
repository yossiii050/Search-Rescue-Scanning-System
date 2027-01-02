// Public surface of the design system (rule F7: screens import primitives and icons only from here).
// Everything visual lives in these primitives and in styles/tokens.css; screens never hard-code values.
export { BottomSheet } from './bottom-sheet';
export { Button, type ButtonVariant } from './button';
export { Card } from './card';
export { Checkbox } from './checkbox';
export { Checklist, type ChecklistItem, type ChecklistItemState } from './checklist';
export { ExerciseTag } from './exercise-tag';
export { Figure } from './figure';
export { formatDistance, formatScanTime } from './format';
export { FullScreenMessage } from './full-screen-message';
export { HoldToConfirm } from './hold-to-confirm';
export { Icon, type IconGlyph } from './icon';
export { LifebuoyMark } from './lifebuoy-mark';
export { PhoneLink } from './phone-link';
export { Spinner } from './spinner';
export { StatusChip, type StatusTone } from './status-chip';
export { Toast, type ToastTone } from './toast';

// Curated icon set: screens use these names, never @tabler/icons-react directly (rule F7).
export {
  Icon3dRotate,
  IconAlertTriangle,
  IconAlertTriangleFilled,
  IconApps,
  IconBattery3,
  IconBatteryOff,
  IconBroadcast,
  IconCheck,
  IconChevronDown,
  IconChevronUp,
  IconClockHour4,
  IconCurrentLocation,
  IconDeviceMobile,
  IconFlag,
  IconGps,
  IconLoader2,
  IconLogout,
  IconMapPin,
  IconMessage,
  IconPlayerPauseFilled,
  IconPlayerPlayFilled,
  IconRadar2,
  IconRefresh,
  IconUsers,
  IconVolume,
  IconWifi,
  IconWifiOff,
  IconX,
} from '@tabler/icons-react';
