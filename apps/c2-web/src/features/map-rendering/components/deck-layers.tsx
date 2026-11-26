import { MapboxOverlay } from '@deck.gl/mapbox';
import { useEffect, useMemo, useRef } from 'react';
import { useControl, useMap } from 'react-map-gl/maplibre';
import type { Layer } from '@deck.gl/core';
import type { Clock } from '../../../shared/lib/clock';
import { readTokenRgba } from '../../../shared/styles/token-color';
import type {
  LayerDescriptor,
  ParticipantMarker,
  ParticipantRawTrackDescriptor,
} from '../../map-layers';
import {
  buildParticipantLayers,
  buildParticipantRawTrackLayers,
  buildReferencePointLayers,
  buildSearchAreaLayers,
} from '../model/deck-layers';
import { createIconAtlas, type IconAtlas } from '../model/icon-atlas';
import { pickedParticipantId } from '../model/picking';
import { createPositionAnimator } from '../model/position-animator';

/**
 * Draws the operational layers (deck.gl) on top of the base map, from engine-neutral descriptors.
 * Animation runs here in a render loop, outside React: a frame draws the interpolated positions
 * straight into the engine, with no React state per frame (conventions §5 rule 4, §8 rule 1).
 */
export function DeckLayers({
  layers,
  clock,
  onSelect,
}: {
  layers: readonly LayerDescriptor[];
  clock: Clock;
  /** Called with the participant a click picked, or `undefined` for a click on bare map. */
  onSelect?: ((participationId: string | undefined) => void) | undefined;
}) {
  const overlay = useControl<MapboxOverlay>(
    () => new MapboxOverlay({ interleaved: false, layers: [] }),
  );
  const map = useMap().current?.getMap();
  const animator = useMemo(() => createPositionAnimator(), []);
  const atlas = useRef<IconAtlas | undefined>(undefined);
  const frame = useRef<number | undefined>(undefined);
  const latest = useRef(layers);
  const onSelectRef = useRef(onSelect);
  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);
  useEffect(() => {
    overlay.setProps({
      onClick: (info) => {
        onSelectRef.current?.(pickedParticipantId(info));
      },
    });
  }, [overlay]);
  const terrain = useRef(0); // counts the times the map settled: the terrain may have changed
  const stillLayers = useRef(
    new Map<string, { descriptor: LayerDescriptor; terrain: number; layers: Layer[] }>(),
  );
  const rawTrackCache = useRef(
    new Map<string, { track: ParticipantRawTrackDescriptor; terrain: number; layers: Layer[] }>(),
  );

  useEffect(() => {
    latest.current = layers;
    const markers: ParticipantMarker[] = layers.flatMap((layer) =>
      layer.kind === 'participants' ? layer.markers : [],
    );
    // Switching the participants layer off and on starts the markers where they are, without a glide.
    animator.update(markers, clock.now());

    const draw = () => {
      frame.current = undefined;
      const { positions, animating } = animator.positionsAt(clock.now());
      const needsAtlas = latest.current.some(
        (layer) =>
          layer.kind === 'participants' ||
          layer.kind === 'reference-points' ||
          layer.kind === 'raw-tracks',
      );
      const iconAtlas = needsAtlas ? (atlas.current ??= createIconAtlas()) : undefined;
      const elevation = (lon: number, lat: number) => map?.queryTerrainElevation([lon, lat]) ?? 0;
      const area = { color: readTokenRgba, elevation };
      // Layers that do not move are built again only when their descriptor changes or the terrain
      // settles, so deck.gl does not rebuild them on every animation frame.
      const still = (layer: LayerDescriptor, build: () => Layer[]): Layer[] => {
        const cached = stillLayers.current.get(layer.id);
        if (cached && cached.descriptor === layer && cached.terrain === terrain.current) {
          return cached.layers;
        }
        const layers = build();
        stillLayers.current.set(layer.id, { descriptor: layer, terrain: terrain.current, layers });
        return layers;
      };
      overlay.setProps({
        layers: latest.current.flatMap((layer) => {
          switch (layer.kind) {
            case 'search-area':
              return still(layer, () => buildSearchAreaLayers(layer, area));
            case 'raw-tracks': {
              if (!iconAtlas) return [];
              const seen = new Set<string>();
              const built = layer.tracks.flatMap((track) => {
                seen.add(track.participationId);
                const cached = rawTrackCache.current.get(track.participationId);
                if (cached && cached.track === track && cached.terrain === terrain.current) {
                  return cached.layers;
                }
                const next = buildParticipantRawTrackLayers(track, { ...area, atlas: iconAtlas });
                rawTrackCache.current.set(track.participationId, {
                  track,
                  terrain: terrain.current,
                  layers: next,
                });
                return next;
              });
              for (const id of rawTrackCache.current.keys()) {
                if (!seen.has(id)) rawTrackCache.current.delete(id);
              }
              return built;
            }
            case 'reference-points':
              return iconAtlas
                ? still(layer, () =>
                    buildReferencePointLayers(layer, { ...area, atlas: iconAtlas }),
                  )
                : [];
            case 'participants':
              return iconAtlas
                ? buildParticipantLayers({
                    descriptor: layer,
                    positions,
                    ...area,
                    atlas: iconAtlas,
                  })
                : [];
          }
        }),
      });
      if (animating) frame.current = requestAnimationFrame(draw);
    };
    // Terrain tiles arrive after the markers: when the map settles, draw again at the right heights.
    const redraw = () => {
      terrain.current += 1;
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
