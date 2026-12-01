import { useEffect, useRef } from 'react';
import {
  selectedParticipantId,
  useUiActions,
  useUiState,
  participantTarget,
} from '../../shared/ui-state/ui-state';
import { documentDirection } from '../../shared/ui';
import { ParticipantCard } from '../panels';
import type { ChromePadding } from '../map-rendering';
import { isInside, placeCard } from './card-placement';
import styles from './floating-card.module.css';

export type AnchorPoint =
  | {
      x: number;
      y: number;
      /** Screen positions of the other markers, to place the card where it hides fewer. */ others?: readonly {
        x: number;
        y: number;
      }[];
    }
  | undefined;

export interface FloatingCardProps {
  /** Gives the map a function to call with the marker's screen position on every frame and move. */
  registerAnchor: (handler: (point: AnchorPoint) => void) => void;
  /** The chrome that covers the map now: the card stays in what is left. */
  getChromePadding: () => ChromePadding;
}

/**
 * The floating card of the selected participant (design §3.4): next to the marker, following it as it
 * moves, flipping near the edge of the visible map. It moves itself by writing to its own element, never
 * through React state, so a moving searcher causes no render per frame (conventions §8 rule 1).
 */
export function FloatingParticipantCard({ registerAnchor, getChromePadding }: FloatingCardProps) {
  const selectedId = useUiState((state) => selectedParticipantId(state.selection));
  const { select, focus, showView } = useUiActions();
  const node = useRef<HTMLDivElement | null>(null);
  const latestPadding = useRef(getChromePadding);
  useEffect(() => {
    latestPadding.current = getChromePadding;
  }, [getChromePadding]);

  useEffect(() => {
    registerAnchor((point) => {
      const el = node.current;
      const parent = el?.offsetParent ?? el?.parentElement;
      if (!el || !parent) return;
      if (!point) {
        el.style.visibility = 'hidden';
        return;
      }
      const width = parent.clientWidth;
      const height = parent.clientHeight;
      const padding = latestPadding.current();
      const dir = documentDirection();
      const card = { width: el.offsetWidth, height: el.offsetHeight };
      const visible = {
        left: padding.left,
        top: padding.top,
        right: width - padding.right,
        bottom: height - padding.bottom,
      };
      // A marker under the panel or off the screen has nothing to attach the card to.
      if (!isInside(point, visible)) {
        el.style.visibility = 'hidden';
        return;
      }
      const placed = placeCard(point, card, visible, dir, point.others);
      // The element is anchored at the inline start; its transform is relative to that origin.
      const originLeft = dir === 'rtl' ? width - card.width : 0;
      el.style.transform = `translate(${Math.round(placed.left - originLeft)}px, ${Math.round(placed.top)}px)`;
      el.dataset.side = placed.side;
      el.style.visibility = 'visible';
    });
    return () => registerAnchor(() => undefined);
  }, [registerAnchor]);

  if (!selectedId) return null;
  return (
    <div ref={node} className={styles.card} data-floating-card>
      <ParticipantCard
        onFocus={() => focus(participantTarget(selectedId))}
        onDetails={() => showView('searchers')}
        onClose={() => select(undefined)}
      />
    </div>
  );
}
