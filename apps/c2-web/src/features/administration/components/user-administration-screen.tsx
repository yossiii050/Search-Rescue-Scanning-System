import type { QualificationTag, User } from '@sar/contracts';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { codeLabel } from '../../../shared/lib/code-label';
import { RequireCapability } from '../../auth';
import { describeApiError } from '../model/constants';
import { useIdentityClient } from './administration-context';
import styles from './administration.module.css';
import { AuditTrailPanel } from './audit-trail-panel';
import { QualificationCatalogPanel } from './qualification-catalog-panel';
import { UserDetailPanel } from './user-detail-panel';

type AdminTab = 'users' | 'catalog' | 'audit';

/**
 * Administration screen (S4-14, S4-15):
 * - Users tab: searchable user list by partial name or phone with status filter and detail panel (FR-114).
 * - Qualification catalog tab: add tags with sensitive flag, updating the assignment picker live (FR-109 AC 2).
 * - Audit trail tab: filterable by actor, target, and time with old/new values (FR-115).
 */
export function UserAdministrationScreen() {
  const { t } = useTranslation();
  const client = useIdentityClient();

  const [activeTab, setActiveTab] = useState<AdminTab>('users');
  const [queryInput, setQueryInput] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [users, setUsers] = useState<User[]>([]);
  const [nextCursor, setNextCursor] = useState<string | undefined>(undefined);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<QualificationTag[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadUsers = useCallback(
    async (query: string, status: string, cursor?: string) => {
      if (!client) return;
      setLoading(true);
      setErrorMessage(null);
      try {
        const page = await client.searchUsers({
          ...(query.trim() !== '' ? { query: query.trim() } : {}),
          ...(status !== '' ? { status } : {}),
          ...(cursor ? { cursor } : {}),
        });
        setUsers((prev) => (cursor ? [...prev, ...page.items] : page.items));
        setNextCursor(page.nextCursor);
      } catch (error) {
        setErrorMessage(describeApiError(error, t).message);
      } finally {
        setLoading(false);
      }
    },
    [client, t],
  );

  useEffect(() => {
    if (!client) return;
    let cancelled = false;
    void client
      .searchUsers()
      .then((page) => {
        if (cancelled) return;
        setUsers(page.items);
        setNextCursor(page.nextCursor);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setErrorMessage(describeApiError(error, t).message);
      });
    void client
      .getQualificationCatalog()
      .then((res) => {
        if (!cancelled) setCatalog(res.tags);
      })
      .catch(() => {
        // catalog optional if service unavailable
      });
    return () => {
      cancelled = true;
    };
  }, [client, t]);

  const handleSearch = (event: FormEvent) => {
    event.preventDefault();
    void loadUsers(queryInput, statusFilter);
  };

  const handleUserUpdated = (updated: User) => {
    setUsers((prev) => prev.map((u) => (u.userId === updated.userId ? updated : u)));
  };

  const handleReloadUser = async (userId: string) => {
    if (!client) return;
    try {
      const fresh = await client.getUser(userId);
      handleUserUpdated(fresh);
    } catch (error) {
      setErrorMessage(describeApiError(error, t).message);
    }
  };

  if (!client) {
    return (
      <section className={styles.page}>
        <h1 className={styles.heading}>{t('administration:title')}</h1>
        <p className={styles.muted}>{t('administration:list.unavailable')}</p>
      </section>
    );
  }

  const activeLabel = codeLabel(t, 'status', 'active');
  const blockedLabel = codeLabel(t, 'status', 'blocked');
  const userRows = users.map((user) => ({
    user,
    statusLabel: codeLabel(t, 'status', user.status),
    summaryLabel:
      user.globalRoles.map((r) => codeLabel(t, 'roles', r)).join(', ') ||
      codeLabel(t, 'trustLevel', user.trustLevel),
  }));
  const selectedUser = users.find((u) => u.userId === selectedUserId) ?? null;

  return (
    <section className={styles.page} aria-labelledby="user-admin-heading">
      <h1 id="user-admin-heading" className={styles.heading}>
        {t('administration:title')}
      </h1>

      <div className={styles.tabBar} role="tablist" aria-label={t('administration:title')}>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'users'}
          className={`${styles.tabButton} ${activeTab === 'users' ? styles.tabButtonActive : ''}`}
          onClick={() => setActiveTab('users')}
        >
          {t('administration:tabs.users')}
        </button>
        <RequireCapability capability="qualifications.catalog.manage">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'catalog'}
            className={`${styles.tabButton} ${activeTab === 'catalog' ? styles.tabButtonActive : ''}`}
            onClick={() => setActiveTab('catalog')}
          >
            {t('administration:tabs.catalog')}
          </button>
        </RequireCapability>
        <RequireCapability capability="audit.view">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'audit'}
            className={`${styles.tabButton} ${activeTab === 'audit' ? styles.tabButtonActive : ''}`}
            onClick={() => setActiveTab('audit')}
          >
            {t('administration:tabs.audit')}
          </button>
        </RequireCapability>
      </div>

      {activeTab === 'catalog' ? (
        <QualificationCatalogPanel catalog={catalog} onCatalogUpdated={setCatalog} />
      ) : activeTab === 'audit' ? (
        <AuditTrailPanel />
      ) : (
        <>
          <form className={styles.searchBar} onSubmit={handleSearch}>
            <input
              type="search"
              className={styles.input}
              aria-label={t('administration:search.label')}
              placeholder={t('administration:search.placeholder')}
              value={queryInput}
              onChange={(e) => setQueryInput(e.target.value)}
            />
            <select
              className={styles.select}
              aria-label={t('administration:search.statusLabel')}
              value={statusFilter}
              onChange={(e) => {
                const nextStatus = e.target.value;
                setStatusFilter(nextStatus);
                void loadUsers(queryInput, nextStatus);
              }}
            >
              <option value="">{t('administration:search.statusAll')}</option>
              <option value="active">{activeLabel}</option>
              <option value="blocked">{blockedLabel}</option>
            </select>
            <button
              type="submit"
              className={styles.primaryButton}
              aria-busy={loading}
              disabled={loading}
            >
              {t('administration:search.submit')}
            </button>
          </form>

          {errorMessage ? (
            <div className={styles.alertError} role="alert">
              {errorMessage}
            </div>
          ) : null}

          <div className={styles.grid}>
            <div className={styles.panel}>
              {loading && users.length === 0 ? (
                <p className={styles.muted} role="status">
                  {t('administration:list.loading')}
                </p>
              ) : users.length === 0 ? (
                <p className={styles.muted} role="status">
                  {t('administration:list.empty')}
                </p>
              ) : (
                <ul className={styles.list}>
                  {userRows.map(({ user, statusLabel, summaryLabel }) => (
                    <li key={user.userId}>
                      <button
                        type="button"
                        className={`${styles.userRow} ${
                          user.userId === selectedUserId ? styles.userRowSelected : ''
                        }`}
                        aria-pressed={user.userId === selectedUserId}
                        onClick={() => setSelectedUserId(user.userId)}
                      >
                        <div className={styles.rowHeader}>
                          <strong>
                            <bdi>{user.displayName}</bdi>
                          </strong>
                          <span
                            className={
                              user.status === 'blocked' ? styles.badgeBlocked : styles.badge
                            }
                          >
                            {statusLabel}
                          </span>
                        </div>
                        <span className={styles.muted} dir="ltr">
                          {user.phone}
                        </span>
                        <span className={styles.muted}>{summaryLabel}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              {nextCursor ? (
                <div className={styles.actions}>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    disabled={loading}
                    onClick={() => {
                      void loadUsers(queryInput, statusFilter, nextCursor);
                    }}
                  >
                    {t('administration:list.loadMore')}
                  </button>
                </div>
              ) : null}
            </div>

            <div>
              {selectedUser ? (
                <UserDetailPanel
                  key={`${selectedUser.userId}:${selectedUser.version}`}
                  user={selectedUser}
                  catalog={catalog}
                  onUserUpdated={handleUserUpdated}
                  onReloadUser={handleReloadUser}
                />
              ) : (
                <div className={styles.panel}>
                  <p className={styles.muted}>{t('administration:list.selectPrompt')}</p>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
