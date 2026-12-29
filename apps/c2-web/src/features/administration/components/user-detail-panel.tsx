import type { QualificationTag, User } from '@sar/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { codeLabel } from '../../../shared/lib/code-label';
import { RequireCapability } from '../../auth';
import { describeApiError, GLOBAL_ROLE_CODES, type ActionErrorInfo } from '../model/constants';
import { useIdentityClient } from './administration-context';
import styles from './administration.module.css';
import { ConfirmationDialog } from './confirmation-dialog';

export interface UserDetailPanelProps {
  user: User;
  catalog: readonly QualificationTag[];
  onUserUpdated: (updated: User) => void;
  onReloadUser: (userId: string) => Promise<void>;
}

/**
 * User detail and management panel (S4-14):
 * - Displays status, phone, trust level, current incident ("—" until Sprint 6), roles, qualifications (FR-114 AC 2).
 * - Gates every administrative action by its capability (FR-108, FR-110, FR-113, FR-117, AC 2).
 * - Requires confirmation naming the user before blocking or resetting credentials (AC 3).
 * - Translates backend reason codes (including `roles.last-admin` and 409 conflicts, AC 4, ADR-0015).
 */
export function UserDetailPanel({
  user,
  catalog,
  onUserUpdated,
  onReloadUser,
}: UserDetailPanelProps) {
  const { t } = useTranslation();
  const client = useIdentityClient();

  const [selectedRoles, setSelectedRoles] = useState<string[]>(user.globalRoles);
  const [selectedQualifications, setSelectedQualifications] = useState<string[]>(
    user.qualifications.map((q) => q.code),
  );
  const [tempPassword, setTempPassword] = useState('');
  const [busy, setBusy] = useState(false);
  // The command on its way, so that only its button shows it.
  const [running, setRunning] = useState<'roles' | 'qualifications' | 'block' | 'reset'>();
  const [notice, setNotice] = useState<string | null>(null);
  const [errorInfo, setErrorInfo] = useState<ActionErrorInfo | null>(null);
  const [confirmKind, setConfirmKind] = useState<'block' | 'reset' | null>(null);

  const toggleItem = (list: string[], code: string): string[] =>
    list.includes(code) ? list.filter((c) => c !== code) : [...list, code];

  const runMutation = async (kind: NonNullable<typeof running>, fn: () => Promise<void>) => {
    if (!client) return;
    setRunning(kind);
    setBusy(true);
    setErrorInfo(null);
    setNotice(null);
    try {
      await fn();
    } catch (error) {
      setErrorInfo(describeApiError(error, t));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveRoles = () => {
    void runMutation('roles', async () => {
      if (!client) return;
      const updated = await client.replaceUserRoles(user.userId, {
        roles: selectedRoles,
        expectedVersion: user.version,
      });
      onUserUpdated(updated);
      setNotice(t('administration:detail.rolesSaved'));
    });
  };

  const handleSaveQualifications = () => {
    void runMutation('qualifications', async () => {
      if (!client) return;
      const updated = await client.replaceUserQualifications(user.userId, {
        codes: selectedQualifications,
        expectedVersion: user.version,
      });
      onUserUpdated(updated);
      setNotice(t('administration:detail.qualificationsSaved'));
    });
  };

  const handleConfirmBlock = () => {
    setConfirmKind(null);
    void runMutation('block', async () => {
      if (!client) return;
      const updated = await client.blockUser(user.userId, { expectedVersion: user.version });
      onUserUpdated(updated);
      setNotice(t('administration:detail.blockedNotice'));
    });
  };

  const handleUnblock = () => {
    void runMutation('block', async () => {
      if (!client) return;
      const updated = await client.unblockUser(user.userId, { expectedVersion: user.version });
      onUserUpdated(updated);
      setNotice(t('administration:detail.unblockedNotice'));
    });
  };

  const handleConfirmReset = () => {
    setConfirmKind(null);
    void runMutation('reset', async () => {
      if (!client) return;
      await client.resetUserCredentials(user.userId, {
        temporaryPassword: tempPassword,
        expectedVersion: user.version,
      });
      setTempPassword('');
      setNotice(t('administration:detail.resetDone'));
    });
  };

  const statusText = codeLabel(t, 'status', user.status);
  const trustLevelText = codeLabel(t, 'trustLevel', user.trustLevel);
  const roleEntries = GLOBAL_ROLE_CODES.map((roleCode) => ({
    code: roleCode,
    label: codeLabel(t, 'roles', roleCode),
  }));

  // Merge catalog tags with any user-held tags not in catalog so existing assignments stay visible.
  const allTags: QualificationTag[] = [...catalog];
  for (const held of user.qualifications) {
    if (!allTags.some((tag) => tag.code === held.code)) {
      allTags.push({ code: held.code, sensitive: held.sensitive });
    }
  }
  const tagEntries = allTags.map((tag) => ({
    ...tag,
    label: codeLabel(t, 'qualificationCodes', tag.code),
  }));

  return (
    <section className={styles.panel} aria-labelledby="user-detail-name">
      <div className={styles.rowHeader}>
        <h2 id="user-detail-name" className={styles.sectionTitle}>
          <bdi>{user.displayName}</bdi>
        </h2>
        <span className={user.status === 'blocked' ? styles.badgeBlocked : styles.badge}>
          {statusText}
        </span>
      </div>

      {errorInfo ? (
        <div className={styles.alertError} role="alert">
          <span>{errorInfo.message}</span>
          {errorInfo.isConflict ? (
            <button
              type="button"
              className={styles.secondaryButton}
              disabled={busy}
              onClick={() => {
                void onReloadUser(user.userId);
              }}
            >
              {t('administration:detail.reload')}
            </button>
          ) : null}
        </div>
      ) : null}

      {notice ? (
        <div className={styles.alertSuccess} role="status">
          {notice}
        </div>
      ) : null}

      <dl className={styles.meta}>
        <dt>{t('administration:detail.status')}</dt>
        <dd>{statusText}</dd>
        <dt>{t('administration:detail.phone')}</dt>
        <dd dir="ltr">{user.phone}</dd>
        <dt>{t('administration:detail.trustLevel')}</dt>
        <dd>{trustLevelText}</dd>
        <dt>{t('administration:detail.currentIncident')}</dt>
        <dd>{t('administration:detail.noIncident')}</dd>
      </dl>

      <RequireCapability capability="users.roles.manage">
        <div className={styles.section}>
          <h3 className={styles.sectionTitle}>{t('administration:detail.rolesTitle')}</h3>
          <div className={styles.checkboxList}>
            {roleEntries.map((role) => (
              <label key={role.code} className={styles.checkboxLabel}>
                <input
                  type="checkbox"
                  checked={selectedRoles.includes(role.code)}
                  disabled={busy}
                  onChange={() => setSelectedRoles((prev) => toggleItem(prev, role.code))}
                />
                <span>{role.label}</span>
              </label>
            ))}
          </div>
          <button
            type="button"
            className={styles.primaryButton}
            disabled={busy}
            aria-busy={busy && running === 'roles'}
            onClick={handleSaveRoles}
          >
            {t('administration:detail.saveRoles')}
          </button>
        </div>
      </RequireCapability>

      <RequireCapability capability="users.qualifications.manage">
        <div className={styles.section}>
          <h3 className={styles.sectionTitle}>{t('administration:detail.qualificationsTitle')}</h3>
          <div className={styles.checkboxList}>
            {tagEntries.map((tag) => (
              <label key={tag.code} className={styles.checkboxLabel}>
                <input
                  type="checkbox"
                  checked={selectedQualifications.includes(tag.code)}
                  disabled={busy}
                  onChange={() => setSelectedQualifications((prev) => toggleItem(prev, tag.code))}
                />
                <span>{tag.label}</span>
                {tag.sensitive ? (
                  <span className={styles.badgeSensitive}>
                    {t('administration:detail.sensitiveBadge')}
                  </span>
                ) : null}
              </label>
            ))}
          </div>
          <button
            type="button"
            className={styles.primaryButton}
            disabled={busy}
            aria-busy={busy && running === 'qualifications'}
            onClick={handleSaveQualifications}
          >
            {t('administration:detail.saveQualifications')}
          </button>
        </div>
      </RequireCapability>

      <RequireCapability capability="users.block">
        <div className={styles.section}>
          <h3 className={styles.sectionTitle}>{t('administration:detail.accountActionsTitle')}</h3>
          <div className={styles.actions}>
            {user.status === 'blocked' ? (
              <button
                type="button"
                className={styles.primaryButton}
                disabled={busy}
                aria-busy={busy && running === 'block'}
                onClick={handleUnblock}
              >
                {t('administration:detail.unblock')}
              </button>
            ) : (
              <button
                type="button"
                className={styles.dangerButton}
                disabled={busy}
                aria-busy={busy && running === 'block'}
                onClick={() => setConfirmKind('block')}
              >
                {t('administration:detail.block')}
              </button>
            )}
          </div>
        </div>
      </RequireCapability>

      <RequireCapability capability="users.credentials.reset">
        <div className={styles.section}>
          <h3 className={styles.sectionTitle}>{t('administration:detail.resetTitle')}</h3>
          <div className={styles.actions}>
            <label htmlFor="admin-temp-password" className={styles.muted}>
              {t('administration:detail.temporaryPasswordLabel')}
            </label>
            <input
              id="admin-temp-password"
              type="password"
              className={styles.input}
              value={tempPassword}
              placeholder={t('administration:detail.temporaryPasswordPlaceholder')}
              disabled={busy}
              onChange={(e) => setTempPassword(e.target.value)}
            />
            <button
              type="button"
              className={styles.dangerButton}
              disabled={busy || tempPassword.length < 8}
              aria-busy={busy && running === 'reset'}
              onClick={() => setConfirmKind('reset')}
            >
              {t('administration:detail.resetButton')}
            </button>
          </div>
        </div>
      </RequireCapability>

      {confirmKind === 'block' ? (
        <ConfirmationDialog
          title={t('administration:confirm.blockTitle', { name: user.displayName })}
          body={t('administration:confirm.blockBody', { name: user.displayName })}
          confirmLabel={t('administration:confirm.blockAction')}
          busy={busy}
          onConfirm={handleConfirmBlock}
          onCancel={() => setConfirmKind(null)}
        />
      ) : null}

      {confirmKind === 'reset' ? (
        <ConfirmationDialog
          title={t('administration:confirm.resetTitle', { name: user.displayName })}
          body={t('administration:confirm.resetBody', { name: user.displayName })}
          confirmLabel={t('administration:confirm.resetAction')}
          busy={busy}
          onConfirm={handleConfirmReset}
          onCancel={() => setConfirmKind(null)}
        />
      ) : null}
    </section>
  );
}
