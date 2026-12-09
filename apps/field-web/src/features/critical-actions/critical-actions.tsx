import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CRITICAL_ACTION_TYPES, fieldCodeKey, type CriticalActionType } from '../../core';
import { useCore, useOutbox, useParticipation } from '../../core/react';
import { Button, HoldToConfirm, IconFlag, IconX } from '../../ui';
import { SosButton } from './sos-button';
import styles from './critical-actions.module.css';
import { EventStatus } from './event-status';
import { criticalAllowed, openEvents } from './shared';

/** The SOS strip asks the panel to open (the panel holds the event status and the false-alarm cancel). */
export const OPEN_CRITICAL_PANEL_EVENT = 'field:open-critical-panel';

/**
 * The critical actions (S8-25, FR-806/FR-807/FR-508 AC 3): SOS is its own round hold-to-send button
 * (NFR-903: one interaction, always on screen), separate from "Report a finding", which opens a panel
 * with the finding reports (hold-to-send) and the status of open events. Renders nothing when the
 * state does not allow critical actions, so hosts can mount it unconditionally.
 */
export function CriticalActions({ className }: { className?: string }) {
  const { t } = useTranslation();
  const core = useCore();
  const participation = useParticipation();
  const outbox = useOutbox();
  const [open, setOpen] = useState(false);
  const [sendFailed, setSendFailed] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const findingRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const openPanel = () => setOpen(true);
    window.addEventListener(OPEN_CRITICAL_PANEL_EVENT, openPanel);
    return () => window.removeEventListener(OPEN_CRITICAL_PANEL_EVENT, openPanel);
  }, []);

  // A modal dialog: initial focus inside, Tab trapped, Escape closes,
  // focus restored to the SOS launcher on close.
  useEffect(() => {
    if (!open) return undefined;
    const panel = panelRef.current;
    const launcher = findingRef.current;
    panel?.focus();
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false);
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = panelRef.current?.querySelectorAll<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      );
      if (!focusable || focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      if (
        event.shiftKey &&
        (document.activeElement === first || document.activeElement === panel)
      ) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    panel?.addEventListener('keydown', onKeyDown);
    return () => {
      panel?.removeEventListener('keydown', onKeyDown);
      launcher?.focus();
    };
  }, [open]);

  if (!criticalAllowed(participation)) return null;
  const active = openEvents(outbox.events);

  const send = async (type: CriticalActionType) => {
    const result = await core.sendPriority(type);
    setSendFailed(!result.ok);
  };

  return (
    <>
      <SosButton className={className} onSend={() => void send('sos')} />
      <button
        ref={findingRef}
        type="button"
        className={[styles.findingButton, className].filter(Boolean).join(' ')}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <IconFlag aria-hidden="true" />
        {t('field-ui:critical.open')}
      </button>

      {open ? (
        <div className={styles.overlay}>
          <div
            ref={panelRef}
            tabIndex={-1}
            className={styles.panel}
            role="dialog"
            aria-modal="true"
            aria-label={t('field-ui:critical.panelTitle')}
          >
            <header className={styles.panelHead}>
              <h2 className={styles.panelTitle}>{t('field-ui:critical.panelTitle')}</h2>
              <Button variant="quiet" icon={IconX} onClick={() => setOpen(false)}>
                {t('field-ui:critical.close')}
              </Button>
            </header>

            <div className={styles.actions}>
              {CRITICAL_ACTION_TYPES.filter((type) => type !== 'sos').map((type) => (
                <HoldToConfirm
                  key={type}
                  label={t(fieldCodeKey('priorityEventType', type))}
                  hint={t('field-ui:critical.holdHint')}
                  confirmLabel={t('field-ui:critical.confirmSend')}
                  cancelLabel={t('field-ui:critical.confirmCancel')}
                  onConfirm={() => void send(type)}
                />
              ))}
            </div>
            {sendFailed ? (
              <p className={styles.errorNote} role="alert">
                {t('field-ui:critical.sendFailed')}
              </p>
            ) : null}

            {active.length > 0 ? (
              <div className={styles.events}>
                {active.map((event) => (
                  <EventStatus key={event.eventId} event={event} />
                ))}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}
