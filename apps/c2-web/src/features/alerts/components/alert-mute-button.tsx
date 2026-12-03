import { useTranslation } from 'react-i18next';
import { Icon } from '../../../shared/ui';
import { toggleAlertMuted, useAlertSoundState } from '../model/alert-sound';
import styles from './alert-sound-controls.module.css';

/** Top-bar mute switch for Critical alert sound (ui-direction.md §3.3 item 7, §3.9). */
export function AlertMuteButton() {
  const { t } = useTranslation();
  const { muted } = useAlertSoundState();
  const label = muted ? t('alerts:sound.unmute') : t('alerts:sound.mute');

  return (
    <button
      type="button"
      className={styles.muteButton}
      aria-label={label}
      title={label}
      aria-pressed={muted}
      onClick={toggleAlertMuted}
    >
      <Icon name={muted ? 'volume-off' : 'volume'} size={18} />
    </button>
  );
}
