import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Icon, Toolbar } from '../../shared/ui';
import { RailItem } from './rail-item';
import { VIEW_IDS, type ViewId } from './incident-views';
import styles from './incident-screen.module.css';

export interface IncidentRailProps {
  /** Registers the button of a view, so focus can return to it when the panel closes. */
  registerItem: (view: ViewId, element: HTMLButtonElement | null) => void;
}

/** The icon rail on the inline-start edge (design §3.1): one item per view, then the bottom group. */
export function IncidentRail({ registerItem }: IncidentRailProps) {
  const { t } = useTranslation();
  return (
    <div className={styles.railBody}>
      <Toolbar label={t('app-shell:incident.rail.label')} orientation="vertical">
        {VIEW_IDS.map((view) => (
          <RailItem key={view} view={view} registerItem={registerItem} />
        ))}
      </Toolbar>
      <Link
        className={styles.railLink}
        to="/"
        aria-label={t('app-shell:incident.rail.back')}
        title={t('app-shell:incident.rail.back')}
      >
        <Icon name="back" mirrorInRtl />
      </Link>
    </div>
  );
}
