import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Icon, IconButton, Popover } from '../../shared/ui';
import { RequireCapability, UserMenu } from '../auth';
import { LanguageSwitch } from './language-switch';
import styles from './incident-screen.module.css';

/**
 * The bottom group of the rail (design §3.1): language, account (user menu and the administration
 * link), and the way back to the incident list. Replaces the app header on the incident screen.
 */
export function RailAccountGroup() {
  const { t } = useTranslation();
  return (
    <div className={styles.railGroup}>
      <Popover
        label={t('app-shell:incident.rail.language')}
        trigger={
          <IconButton icon="language" size="large" label={t('app-shell:incident.rail.language')} />
        }
      >
        <LanguageSwitch />
      </Popover>
      <Popover
        label={t('app-shell:incident.rail.account')}
        trigger={
          <IconButton icon="user" size="large" label={t('app-shell:incident.rail.account')} />
        }
      >
        <div className={styles.accountMenu}>
          <UserMenu />
          <RequireCapability capability="users.view">
            <Link className={styles.accountLink} to="/admin/users">
              {t('administration:navLink')}
            </Link>
          </RequireCapability>
        </div>
      </Popover>
      <Link
        className={styles.railLink}
        to="/"
        aria-label={t('app-shell:incident.rail.back')}
        title={t('app-shell:incident.rail.back')}
      >
        <Icon name="back" size={24} mirrorInRtl />
      </Link>
    </div>
  );
}
