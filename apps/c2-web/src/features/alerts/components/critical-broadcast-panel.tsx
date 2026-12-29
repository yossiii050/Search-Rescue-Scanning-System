import type { Broadcast } from '@sar/contracts';
import { type FormEvent, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { codeLabel } from '../../../shared/lib/code-label';
import { formatCount, formatDateTime } from '../../../shared/lib/format';
import { Icon } from '../../../shared/ui';
import { useHasCapability } from '../../auth';
import {
  selectBroadcastList,
  selectIncident,
  selectParticipants,
  selectTeamIds,
  selectTeams,
  useIncidentSelector,
} from '../../incident-state';
import { useAlertCommands } from '../hooks/use-alert-commands';
import styles from './critical-broadcast-panel.module.css';

const BROADCAST_TEMPLATE_CODES = [
  'search-ended-return',
  'stop-and-hold-position',
  'return-to-assembly-point',
] as const;

const MAX_BROADCAST_LEN = 500;

const templateLabelOf = (t: ReturnType<typeof useTranslation>['t'], code: string) =>
  codeLabel(t, 'broadcastTemplates', code);

const statusLabelOf = (t: ReturnType<typeof useTranslation>['t'], status: string) =>
  codeLabel(t, 'status', status);

function statusChipClass(status: string): string {
  if (status === 'acknowledged') return `${styles.chip} ${styles.chipAcknowledged}`;
  if (status === 'delivered') return `${styles.chip} ${styles.chipDelivered}`;
  return `${styles.chip} ${styles.chipPending}`;
}

/**
 * Critical broadcast composer (all or one team, template or free text, confirmation step) and live
 * per-recipient status list (FR-811, FR-509 AC 3, S7-25).
 */
export function CriticalBroadcastPanel() {
  const { t, i18n } = useTranslation();
  const incident = useIncidentSelector(selectIncident);
  const teams = useIncidentSelector(selectTeams);
  const teamIds = useIncidentSelector(selectTeamIds);
  const participants = useIncidentSelector(selectParticipants);
  const broadcasts = useIncidentSelector(selectBroadcastList);

  const scopeMode =
    incident?.mode === 'exercise' ? 'exercise' : incident?.mode === 'real' ? 'real' : undefined;
  const canSend = useHasCapability('broadcast.critical.send', scopeMode);
  const isOpen = incident !== undefined && incident.state !== 'closed';

  const { submitting, errorMessage, clearError, sendBroadcast } = useAlertCommands();

  const [scopeKind, setScopeKind] = useState<'all' | 'team'>('all');
  const [teamId, setTeamId] = useState<string>('');
  const [templateCode, setTemplateCode] = useState<string>('');
  const [text, setText] = useState<string>('');
  const [confirming, setConfirming] = useState(false);
  const [validationError, setValidationError] = useState<string | undefined>(undefined);

  const scopeId = useId();
  const teamSelectId = useId();
  const templateId = useId();
  const textId = useId();

  const handleTemplateChange = (code: string) => {
    setTemplateCode(code);
    setValidationError(undefined);
    clearError();
    if (code.length > 0) {
      setText(codeLabel(t, 'broadcastTemplates', code));
    }
  };

  const handleTextChange = (next: string) => {
    setText(next);
    setValidationError(undefined);
    clearError();
    if (templateCode && next !== codeLabel(t, 'broadcastTemplates', templateCode)) {
      setTemplateCode('');
    }
  };

  const handleReview = (event: FormEvent) => {
    event.preventDefault();
    clearError();
    if (scopeKind === 'team' && !teamId) {
      setValidationError(t('alerts:broadcast.teamRequired'));
      return;
    }
    const trimmed = text.trim();
    if (trimmed.length === 0 || trimmed.length > MAX_BROADCAST_LEN) {
      setValidationError(t('alerts:broadcast.textRequired'));
      return;
    }
    setValidationError(undefined);
    setConfirming(true);
  };

  const handleConfirmSend = async () => {
    if (!incident) return;
    const trimmed = text.trim();
    const sent = await sendBroadcast(incident.incidentId, {
      scope: scopeKind === 'team' ? { kind: 'team', teamId } : { kind: 'all' },
      ...(templateCode ? { templateCode } : {}),
      text: trimmed,
      requestId: crypto.randomUUID(),
    });
    if (sent) {
      setConfirming(false);
      setTemplateCode('');
      setText('');
      setScopeKind('all');
      setTeamId('');
    }
  };

  const displayBroadcastText = (broadcast: Broadcast): string => {
    if (broadcast.templateCode && broadcast.text === broadcast.templateCode) {
      return codeLabel(t, 'broadcastTemplates', broadcast.templateCode);
    }
    return broadcast.text;
  };

  const displayError = validationError ?? errorMessage;

  return (
    <section className={styles.section} aria-label={t('alerts:broadcast.heading')}>
      <h3 className={styles.heading}>
        <Icon name="broadcast" size={16} />
        <span>{t('alerts:broadcast.heading')}</span>
      </h3>

      {canSend && isOpen ? (
        confirming ? (
          <div className={styles.confirmBox}>
            <p className={styles.confirmTitle}>{t('alerts:broadcast.confirmTitle')}</p>
            <div>
              {scopeKind === 'team' ? (
                <bdi>{teams[teamId]?.name ?? teamId}</bdi>
              ) : (
                t('alerts:broadcast.scopeAll')
              )}
            </div>
            <div>
              <bdi>{text.trim()}</bdi>
            </div>
            {displayError ? (
              <p className={styles.error} role="alert">
                {displayError}
              </p>
            ) : null}
            <div className={styles.row}>
              <button
                type="button"
                className={`${styles.button} ${styles.primary}`}
                disabled={submitting}
                aria-busy={submitting}
                onClick={() => {
                  void handleConfirmSend();
                }}
              >
                {submitting ? t('alerts:broadcast.sending') : t('alerts:broadcast.confirmSend')}
              </button>
              <button
                type="button"
                className={styles.button}
                disabled={submitting}
                onClick={() => setConfirming(false)}
              >
                {t('alerts:broadcast.back')}
              </button>
            </div>
          </div>
        ) : (
          <form className={styles.form} onSubmit={handleReview} noValidate>
            <div className={styles.field}>
              <label htmlFor={scopeId} className={styles.label}>
                {t('alerts:broadcast.scopeLabel')}
              </label>
              <select
                id={scopeId}
                className={styles.select}
                value={scopeKind}
                onChange={(event) => setScopeKind(event.target.value === 'team' ? 'team' : 'all')}
              >
                <option value="all">{t('alerts:broadcast.scopeAll')}</option>
                <option value="team">{t('alerts:broadcast.scopeTeam')}</option>
              </select>
            </div>

            {scopeKind === 'team' ? (
              <div className={styles.field}>
                <label htmlFor={teamSelectId} className={styles.label}>
                  {t('alerts:broadcast.teamLabel')}
                </label>
                <select
                  id={teamSelectId}
                  className={styles.select}
                  value={teamId}
                  onChange={(event) => setTeamId(event.target.value)}
                >
                  <option value="">{t('alerts:broadcast.teamRequired')}</option>
                  {teamIds.map((id) => (
                    <option key={id} value={id}>
                      {teams[id]?.name ?? id}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            <div className={styles.field}>
              <label htmlFor={templateId} className={styles.label}>
                {t('alerts:broadcast.templateLabel')}
              </label>
              <select
                id={templateId}
                className={styles.select}
                value={templateCode}
                onChange={(event) => handleTemplateChange(event.target.value)}
              >
                <option value="">{t('alerts:broadcast.templateFreeText')}</option>
                {BROADCAST_TEMPLATE_CODES.map((code) => (
                  <option key={code} value={code}>
                    {templateLabelOf(t, code)}
                  </option>
                ))}
              </select>
            </div>

            <div className={styles.field}>
              <label htmlFor={textId} className={styles.label}>
                {t('alerts:broadcast.textLabel')}
              </label>
              <textarea
                id={textId}
                className={styles.textarea}
                value={text}
                placeholder={t('alerts:broadcast.textPlaceholder')}
                onChange={(event) => handleTextChange(event.target.value)}
              />
            </div>

            {displayError ? (
              <p className={styles.error} role="alert">
                {displayError}
              </p>
            ) : null}

            <div className={styles.row}>
              <button type="submit" className={`${styles.button} ${styles.primary}`}>
                {t('alerts:broadcast.review')}
              </button>
            </div>
          </form>
        )
      ) : null}

      <h4 className={styles.heading}>{t('alerts:broadcast.historyHeading')}</h4>
      {broadcasts.length === 0 ? (
        <p className={styles.empty}>{t('alerts:broadcast.historyEmpty')}</p>
      ) : (
        <ul className={styles.list}>
          {broadcasts.map((broadcast) => {
            const acked = broadcast.recipients.filter((r) => r.status === 'acknowledged').length;
            const scopeLabel =
              broadcast.scope.kind === 'team' && broadcast.scope.teamId
                ? (teams[broadcast.scope.teamId]?.name ?? broadcast.scope.teamId)
                : t('alerts:broadcast.scopeAll');
            return (
              <li key={broadcast.broadcastId} className={styles.card}>
                <div className={styles.cardHeader}>
                  <span>
                    <bdi>{scopeLabel}</bdi>
                  </span>
                  <span>{formatDateTime(broadcast.createdAt, i18n.language)}</span>
                </div>
                <p className={styles.cardText}>
                  <bdi>{displayBroadcastText(broadcast)}</bdi>
                </p>
                <div className={styles.cardHeader}>
                  <span>
                    {t('alerts:broadcast.recipientsSummary', {
                      acked: formatCount(acked, i18n.language),
                      total: formatCount(broadcast.recipients.length, i18n.language),
                    })}
                  </span>
                </div>
                <ul className={styles.recipients}>
                  {broadcast.recipients.map((recipient) => {
                    const name =
                      participants[recipient.participationId]?.summary?.displayName ??
                      recipient.participationId;
                    return (
                      <li key={recipient.messageId} className={styles.recipientRow}>
                        <bdi>{name}</bdi>
                        <span className={statusChipClass(recipient.status)}>
                          {statusLabelOf(t, recipient.status)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
