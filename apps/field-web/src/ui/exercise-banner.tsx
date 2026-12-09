import type { ReactNode } from 'react';
import { FIELD_FLAGS } from '../core';
import styles from './exercise-banner.module.css';

/**
 * Exercise strip (S8-20): renders nothing unless FIELD_FLAGS.showExerciseMarking is true.
 * Sprint 8 ships with the flag off (OQ-095) — no exercise marking anywhere.
 */
export function ExerciseBanner({ children }: { children: ReactNode }) {
  if (!FIELD_FLAGS.showExerciseMarking) return null;
  return <div className={styles.banner}>{children}</div>;
}
