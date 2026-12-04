import { useTranslation } from 'react-i18next';
import { Icon } from '../../../shared/ui';
import { unlockAlertAudio, useAlertSoundState } from '../model/alert-sound';
import styles from './alert-sound-controls.module.css';

/**
 * Shown in the top bar until the user has interacted with the page to unlock Web Audio
 * (ui-direction.md §3.9). Hidden once unlocked or while muted.
 */
export function SoundEnableChip() {
  const { t } = useTranslation();
  const { muted, unlocked } = useAlertSoundState();

  if (muted || unlocked) return null;

  return (
    <button type="button" className={styles.enableChip} onClick={unlockAlertAudio}>
      <Icon name="volume-off" size={16} />
      <span>{t('alerts:sound.enableChip')}</span>
    </button>
  );
}
