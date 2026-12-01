import { MotionConfig } from 'motion/react';
import type { ReactNode } from 'react';

/** `MotionConfig reducedMotion="user"`: every Motion animation obeys the OS setting (conventions §7 rule 6). */
export function MotionProvider({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}
