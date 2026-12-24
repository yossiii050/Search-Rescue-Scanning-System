import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { fieldCodeKey, type ToastMessage } from '../../core';
import { useCore, useDownlink, useIsTeamLeader } from '../../core/react';
import {
  IconAlertTriangle,
  IconCheck,
  IconMessage,
  Toast,
  type IconGlyph,
  type ToastTone,
} from '../../ui';
import styles from './messages.module.css';

function toastText(toast: ToastMessage, t: TFunction): string {
  switch (toast.kind) {
    case 'field-notification':
      return t(fieldCodeKey('fieldNotification', toast.code ?? 'unknown'));
    case 'priority-event-resolved':
      return t('field-ui:messages.resolved', {
        event: toast.eventType
          ? t(fieldCodeKey('priorityEventType', toast.eventType))
          : t(fieldCodeKey('downlinkType', 'priority-event-resolved')),
        cause: t(fieldCodeKey('resolutionCause', toast.code ?? 'unknown')),
      });
    case 'alert':
      return t('field-ui:team.alerts.toast', {
        type: t(fieldCodeKey('alertType', toast.code ?? 'unknown')),
      });
    default:
      return t(fieldCodeKey('downlinkType', 'unknown'));
  }
}

const TOAST_TONE: Record<ToastMessage['kind'], ToastTone> = {
  'field-notification': 'neutral',
  'priority-event-resolved': 'neutral',
  alert: 'critical',
  unknown: 'neutral',
};

const TOAST_ICON: Record<ToastMessage['kind'], IconGlyph> = {
  'field-notification': IconMessage,
  'priority-event-resolved': IconCheck,
  alert: IconAlertTriangle,
  unknown: IconMessage,
};

/**
 * Toasts (S8-26, direction §4.6; S9-12 Team Leader alert copies): field notifications,
 * resolved events, and alert copies, at most 2 for 5 s each (the core enforces both and
 * never shows one over a takeover). Mounted once in the app frame.
 */
export function ToastHost() {
  const { t } = useTranslation();
  const core = useCore();
  const downlink = useDownlink();
  const isLeader = useIsTeamLeader();
  const visible = downlink.toasts.filter((toast) => toast.kind !== 'alert' || isLeader);
  if (visible.length === 0) return null;
  return (
    <div className={styles.toasts}>
      {visible.map((toast) => (
        <Toast
          key={toast.id}
          tone={TOAST_TONE[toast.kind]}
          icon={TOAST_ICON[toast.kind]}
          dismissLabel={t('field-ui:messages.toastDismiss')}
          onDismiss={() => core.dismissToast(toast.id)}
        >
          {toastText(toast, t)}
        </Toast>
      ))}
    </div>
  );
}
