import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { GlassPanel, Icon } from '../../shared/ui';
import { useUiActions, useUiState } from '../../shared/ui-state/ui-state';
import styles from './chat-dock.module.css';

/**
 * The reserved chat dock (design §3.5): a glass window at the inline-end side under the top bar, 320 × 360,
 * collapsible to its 40 px header. It has no data and no send control yet (team chat is FR-817, Early).
 */
export function ChatDock() {
  const { t } = useTranslation();
  const { setChatExpanded } = useUiActions();
  const expanded = useUiState((state) => state.chatExpanded);
  const bodyId = useId();
  return (
    <GlassPanel
      chromeEdge="end"
      role="region"
      className={expanded ? styles.dock : `${styles.dock} ${styles.collapsed}`}
      aria-label={t('app-shell:chat.title')}
    >
      <div className={styles.header}>
        <span className={styles.title}>{t('app-shell:chat.title')}</span>
        <button
          type="button"
          className={styles.toggle}
          aria-expanded={expanded}
          aria-controls={expanded ? bodyId : undefined}
          aria-label={expanded ? t('app-shell:chat.collapse') : t('app-shell:chat.expand')}
          onClick={() => setChatExpanded(!expanded)}
        >
          <Icon name={expanded ? 'chevron-up' : 'chevron-down'} size={18} />
        </button>
      </div>
      {expanded ? (
        <div id={bodyId} className={styles.body}>
          <p className={styles.empty}>{t('app-shell:chat.empty')}</p>
        </div>
      ) : null}
    </GlassPanel>
  );
}
