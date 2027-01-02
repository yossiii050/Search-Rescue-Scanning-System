import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fieldCodeKey, type PriorityEventView } from '../../core';
import { useCore } from '../../core/react';
import { Button, Icon, IconCheck } from '../../ui';
import styles from './critical-actions.module.css';
import { formatTime } from './shared';

/** One open event inside the panel: delivery state, add details, cancel as false alarm. */
export function EventStatus({ event }: { event: PriorityEventView }) {
  const { t, i18n } = useTranslation();
  const core = useCore();
  const [text, setText] = useState('');
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [addFailed, setAddFailed] = useState(false);
  const [cancelFailed, setCancelFailed] = useState(false);

  const delivery =
    event.delivery === 'delivered' && event.deliveredAt
      ? t('field-ui:critical.delivered', { time: formatTime(event.deliveredAt, i18n.language) })
      : event.delivery === 'failed'
        ? t('field-ui:critical.failed')
        : t('field-ui:critical.sending');

  const addDetails = () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const result = core.addPriorityText(event.eventId, trimmed);
    setAddFailed(!result.ok);
    if (result.ok) setText('');
  };

  const cancelAsFalseAlarm = async () => {
    const result = await core.cancelAsFalseAlarm(event.eventId);
    setCancelFailed(!result.ok);
  };

  const inputId = `critical-details-${event.eventId}`;
  return (
    <section className={styles.event} aria-label={t(fieldCodeKey('priorityEventType', event.type))}>
      <header className={styles.eventHead}>
        <span className={styles.eventName}>{t(fieldCodeKey('priorityEventType', event.type))}</span>
        <span
          className={event.delivery === 'delivered' ? styles.eventDelivered : styles.eventPending}
          role="status"
        >
          {event.delivery === 'delivered' ? <Icon icon={IconCheck} size={16} /> : null}
          {delivery}
        </span>
      </header>

      {event.details.length > 0 ? (
        <ul className={styles.detailsList}>
          {event.details.map((detail) => (
            <li key={detail.addedAt + detail.text} className={styles.detailItem}>
              <span>{detail.text}</span>
              {detail.delivery === 'sent' ? null : (
                <span className={styles.heldNote}>
                  {t(
                    detail.delivery === 'held'
                      ? 'field-ui:critical.heldNote'
                      : 'field-ui:critical.sending',
                  )}
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : null}

      <div className={styles.addRow}>
        <label className={styles.addLabel} htmlFor={inputId}>
          {t('field-ui:critical.addDetails')}
        </label>
        <textarea
          id={inputId}
          className={styles.addInput}
          rows={2}
          maxLength={2000}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        {addFailed ? (
          <p className={styles.errorNote} role="alert">
            {t('field-ui:critical.addFailed')}
          </p>
        ) : null}
        <Button variant="secondary" onClick={addDetails} disabled={text.trim() === ''}>
          {t('field-ui:critical.addButton')}
        </Button>
      </div>

      {event.cancellation ? (
        <p className={styles.cancelNote} role="status">
          {t('field-ui:critical.falseAlarmPending')}
        </p>
      ) : confirmingCancel ? (
        <div className={styles.cancelRow}>
          <Button variant="danger" onClick={() => void cancelAsFalseAlarm()}>
            {t('field-ui:critical.falseAlarmConfirm')}
          </Button>
          <Button variant="quiet" onClick={() => setConfirmingCancel(false)}>
            {t('field-ui:critical.falseAlarmKeep')}
          </Button>
        </div>
      ) : (
        <Button variant="danger-ghost" onClick={() => setConfirmingCancel(true)}>
          {t('field-ui:critical.falseAlarm')}
        </Button>
      )}
      {cancelFailed ? (
        <p className={styles.errorNote} role="alert">
          {t('field-ui:critical.cancelFailed')}
        </p>
      ) : null}
    </section>
  );
}
