import { MapboxOverlay } from '@deck.gl/mapbox';
import { useEffect, useMemo, useRef } from 'react';
import { useControl } from 'react-map-gl/maplibre';
import type { Clock } from '../../../shared/lib/clock';
import { readTokenRgba } from '../../../shared/styles/token-color';
import type { LayerDescriptor, ParticipantMarker } from '../../map-layers';
import { buildParticipantLayers } from '../model/deck-layers';
import { createIconAtlas, type IconAtlas } from '../model/icon-atlas';
import { createPositionAnimator } from '../model/position-animator';

/**
 * Draws the operational layers (deck.gl) on top of the base map, from engine-neutral descriptors.
 * Animation runs here in a render loop, outside React: a frame draws the interpolated positions
 * straight into the engine, with no React state per frame (conventions §5 rule 4, §8 rule 1).
 */
export function DeckLayers({
  layers,
  clock,
}: {
  layers: readonly LayerDescriptor[];
  clock: Clock;
}) {
  const overlay = useControl<MapboxOverlay>(
    () => new MapboxOverlay({ interleaved: false, layers: [] }),
  );
  const animator = useMemo(() => createPositionAnimator(), []);
  const atlas = useRef<IconAtlas | undefined>(undefined);
  const frame = useRef<number | undefined>(undefined);
  const latest = useRef(layers);

  useEffect(() => {
    latest.current = layers;
    const markers: ParticipantMarker[] = layers.flatMap((layer) =>
      layer.kind === 'participants' ? layer.markers : [],
    );
    animator.update(markers, clock.now());

    const draw = () => {
      frame.current = undefined;
      const { positions, animating } = animator.positionsAt(clock.now());
      const hasParticipants = latest.current.some((layer) => layer.kind === 'participants');
      if (hasParticipants) atlas.current ??= createIconAtlas();
      overlay.setProps({
        layers: latest.current.flatMap((layer) =>
          layer.kind === 'participants'
            ? buildParticipantLayers({
                descriptor: layer,
                positions,
                color: readTokenRgba,
                atlas: atlas.current as IconAtlas,
              })
            : [],
        ),
      });
      if (animating) frame.current = requestAnimationFrame(draw);
    };
    // The update shows within the next frame: the animation was registered synchronously above.
    if (frame.current === undefined) frame.current = requestAnimationFrame(draw);
  }, [layers, animator, clock, overlay]);

  useEffect(
    () => () => {
      if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    },
    [],
  );
  return null;
}
