import type { ReactNode } from 'react';
import { IconAlertTriangleFilled } from '@tabler/icons-react';
import { Icon } from './icon';
import styles from './exercise-tag.module.css';

/** The compact Exercise marking (FR-217, S10-10): warning color, icon and text, no way to dismiss it. */
export function ExerciseTag({ children }: { children: ReactNode }) {
  return (
    <div className={styles.tag} role="note">
      <Icon icon={IconAlertTriangleFilled} size={18} />
      {children}
    </div>
  );
}
