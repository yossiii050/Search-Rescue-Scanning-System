import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { BROADCAST_TEMPLATE_CODES, fieldCodeKey, type TakeoverMessage } from '../../core';
import { useCore, useDownlink, useReadiness } from '../../core/react';
import { FullScreenMessage } from '../../ui';
import { ExerciseMarking } from '../exercise';
import { formatClock } from './shared';

/** The message body: the known template's text, the raw text, or the generic unknown text (OQ-061). */
function takeoverBody(message: TakeoverMessage, t: (key: string) => string): string {
  if (message.kind === 'critical-broadcast') {
    if (
      message.templateCode &&
      (BROADCAST_TEMPLATE_CODES as readonly string[]).includes(message.templateCode)
    ) {
      return t(fieldCodeKey('broadcastTemplate', message.templateCode));
    }
    if (message.text) return message.text;
  }
  return t('field-ui:messages.unknownBody');
}

/**
 * Critical message takeover (S8-26, FR-811 AC 2): shows the first waiting `requiresAck` message
 * full screen until the user acknowledges it; queued messages show "1 / 2". Mounted once in the
 * app frame, so a takeover covers every screen. Escape and back do not close it (the primitive
 * swallows Escape; the message is not tied to the route).
 */
export function TakeoverHost() {
  const { t, i18n } = useTranslation();
  const core = useCore();
  const downlink = useDownlink();
  const soundEnabled = useReadiness().soundEnabled;

  const current = downlink.takeover[0] ?? null;
  const messageId = current?.messageId ?? null;

  // Two-tone alert per message once sound was enabled (direction §4.5). The core has no
  // dedicated alert-sound command yet, so this replays the readiness test tone (OQ-102).
  // No vibration: iOS Safari does not support the Vibration API.
  useEffect(() => {
    if (!messageId || !soundEnabled) return;
    void core.enableSound();
  }, [messageId, soundEnabled, core]);

  if (!current) return null;
  const title = t(
    fieldCodeKey('downlinkType', current.kind === 'critical-broadcast' ? current.type : 'unknown'),
  );
  return (
    <FullScreenMessage
      title={title}
      tag={<ExerciseMarking />}
      countLabel={
        downlink.takeover.length > 1
          ? t('field-ui:messages.queue', { index: 1, total: downlink.takeover.length })
          : undefined
      }
      metaLabel={t('field-ui:messages.receivedAt', {
        time: formatClock(current.receivedAt, i18n.language),
      })}
      ackLabel={t('field-ui:messages.ack')}
      onAcknowledge={() => void core.acknowledge(current.messageId)}
    >
      {takeoverBody(current, t)}
    </FullScreenMessage>
  );
}
