import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { ReactNode } from 'react';
import { EASE_OUT, durationSeconds } from './motion-tokens';
import { slideFrom, type Side } from './direction';

export interface SlideInProps {
  open: boolean;
  /** The inline edge it enters from and leaves to. */
  from?: Side;
  children: ReactNode;
  className?: string;
}

/** Enter and leave from an inline edge: 16 px travel plus fade (design §5). Instant under reduced motion. */
export function SlideIn({ open, from = 'start', children, className }: SlideInProps) {
  const reduced = useReducedMotion();
  if (reduced) return open ? <div className={className}>{children}</div> : null;
  const x = 16 * slideFrom(from);
  return (
    <AnimatePresence initial={false}>
      {open ? (
        <motion.div
          className={className}
          initial={{ opacity: 0, x }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x }}
          transition={{ duration: durationSeconds('--duration-base'), ease: EASE_OUT }}
        >
          {children}
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
