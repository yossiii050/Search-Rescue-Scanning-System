import { MapboxOverlay } from '@deck.gl/mapbox';
import { useEffect, useMemo, useRef } from 'react';
import { useControl, useMap } from 'react-map-gl/maplibre';
import type { Clock } from '../../../shared/lib/clock';
import { readTokenRgba } from '../../../shared/styles/token-color';
import type { LayerDescriptor, ParticipantMarker } from '../../map-layers';
import {
  buildParticipantLayers,
  buildReferencePointLayers,
  buildSearchAreaLayers,
} from '../model/deck-layers';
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
  const map = useMap().current?.getMap();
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
      const needsAtlas = latest.current.some(
        (layer) => layer.kind === 'participants' || layer.kind === 'reference-points',
      );
      if (needsAtlas) atlas.current ??= createIconAtlas();
      const elevation = (lon: number, lat: number) => map?.queryTerrainElevation([lon, lat]) ?? 0;
      const area = { color: readTokenRgba, atlas: atlas.current as IconAtlas, elevation };
      overlay.setProps({
        layers: latest.current.flatMap((layer) => {
          switch (layer.kind) {
            case 'search-area':
              return buildSearchAreaLayers(layer, area);
            case 'reference-points':
              return buildReferencePointLayers(layer, area);
            case 'participants':
              return buildParticipantLayers({ descriptor: layer, positions, ...area });
          }
        }),
      });
      if (animating) frame.current = requestAnimationFrame(draw);
    };
    // Terrain tiles arrive after the markers: when the map settles, draw again at the right heights.
    const redraw = () => {
      if (frame.current === undefined) frame.current = requestAnimationFrame(draw);
    };
    map?.on('idle', redraw);
    // The update shows within the next frame: the animation was registered synchronously above.
    if (frame.current === undefined) frame.current = requestAnimationFrame(draw);
    return () => {
      map?.off('idle', redraw);
    };
  }, [layers, animator, clock, overlay, map]);

  useEffect(
    () => () => {
      if (frame.current !== undefined) cancelAnimationFrame(frame.current);
      frame.current = undefined; // a remount (Strict Mode) must be able to schedule again
    },
    [],
  );
  return null;
}
