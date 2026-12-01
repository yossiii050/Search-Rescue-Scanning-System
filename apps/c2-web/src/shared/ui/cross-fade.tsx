import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { ReactNode } from 'react';
import { EASE_OUT, durationSeconds } from './motion-tokens';

export interface CrossFadeProps {
  /** Changes when the view changes. */
  viewKey: string;
  children: ReactNode;
  className?: string;
}

/** Old view fades out while the new one fades in with 8 px travel (design §5). Instant under reduced motion. */
export function CrossFade({ viewKey, children, className }: CrossFadeProps) {
  const reduced = useReducedMotion();
  if (reduced) return <div className={className}>{children}</div>;
  return (
    <AnimatePresence mode="popLayout" initial={false}>
      <motion.div
        key={viewKey}
        className={className}
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0 }}
        transition={{ duration: durationSeconds('--duration-base'), ease: EASE_OUT }}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}
