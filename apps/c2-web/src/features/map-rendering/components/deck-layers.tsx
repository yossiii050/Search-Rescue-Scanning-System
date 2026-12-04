import { MapboxOverlay } from '@deck.gl/mapbox';
import { useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useControl, useMap } from 'react-map-gl/maplibre';
import type { Layer } from '@deck.gl/core';
import type { Clock } from '../../../shared/lib/clock';
import { codeLabel } from '../../../shared/lib/code-label';
import { formatPercent } from '../../../shared/lib/format';
import { durationSeconds, prefersReducedMotion } from '../../../shared/ui';
import { readTokenNumber, readTokenRgba } from '../../../shared/styles/token-color';
import type {
  LayerDescriptor,
  ParticipantMarker,
  ParticipantRawTrackDescriptor,
} from '../../map-layers';
import {
  buildCoverageGapsLayers,
  buildCoverageGroupLayers,
  buildCriticalFindingsLayers,
  buildParticipantLayers,
  buildParticipantRawTrackLayers,
  buildPolygonDraftLayers,
  buildReferencePointLayers,
  buildSearchAreaLayers,
  buildSelectedTrailLayers,
  buildTailLayers,
  buildTasksLayers,
  type CoverageGroupLayers,
  distressPulseState,
  liftTrail,
  type PolygonDraftPreview,
  type TrailColors,
  trailColors,
} from '../model/deck-layers';
import { drawFraction, fadeOpacity, truncatePath } from '../model/trail-animation';
import { createIconAtlas, type IconAtlas } from '../model/icon-atlas';
import { pickedAlertTarget, pickedParticipantId, type AlertPickTarget } from '../model/picking';
import { createPositionAnimator } from '../model/position-animator';

/**
 * Draws the operational layers (deck.gl) on top of the base map, from engine-neutral descriptors.
 * Animation runs here in a render loop, outside React: a frame draws the interpolated positions
 * straight into the engine, with no React state per frame (conventions §5 rule 4, §8 rule 1).
 */
interface TrailState {
  id: string;
  since: number;
  source: readonly (readonly [number, number])[];
  lifted: [number, number, number][];
  terrain: number;
  colors: TrailColors;
  leavingSince: number | undefined;
}

/** A layer of the sequence, or the trail that is fading out (it is no longer in the descriptors). */
type Sequenced = LayerDescriptor | { readonly kind: 'leaving-trail' };

export function DeckLayers({
  layers,
  clock,
  onSelect,
  onAlertClick,
  draftPolygon,
  onSelectedAnchor,
}: {
  layers: readonly LayerDescriptor[];
  clock: Clock;
  /** Called with the participant a click picked, or `undefined` for a click on bare map. */
  onSelect?: ((participationId: string | undefined) => void) | undefined;
  /** Called when the user clicks an In distress ring or Critical finding marker (S7-24). */
  onAlertClick?: ((target: AlertPickTarget) => void) | undefined;
  /** Optional in-progress polygon draft rendered above operational layers (S6-20). */
  draftPolygon?: PolygonDraftPreview | undefined;
  /** Receives the screen position of the selected participant (or `undefined`), on every frame and move; no React state (conventions §8 rule 1). */
  onSelectedAnchor?:
    | ((
        point: { x: number; y: number; others: readonly { x: number; y: number }[] } | undefined,
      ) => void)
    | undefined;
}) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const overlay = useControl<MapboxOverlay>(
    // A stencil buffer lets overlapping coverage polygons be drawn as one area (see `stencilOnce` in deck-layers).
    () =>
      new MapboxOverlay({
        interleaved: false,
        layers: [],
        deviceProps: { webgl: { stencil: true } },
      }),
  );
  const map = useMap().current?.getMap();
  const animator = useMemo(() => createPositionAnimator(), []);
  const atlas = useRef<IconAtlas | undefined>(undefined);
  const frame = useRef<number | undefined>(undefined);
  const latest = useRef(layers);
  const latestDraft = useRef(draftPolygon);
  const onSelectRef = useRef(onSelect);
  const onAlertClickRef = useRef(onAlertClick);
  const anchorRef = useRef(onSelectedAnchor);
  // The glowing trail: when it appeared, its lifted path and colors (rebuilt only when the data or the
  // terrain changes), and when it started to fade out after the selection ended.
  const trailState = useRef<TrailState | undefined>(undefined);
  const lastPositions = useRef<ReadonlyMap<string, readonly [number, number]>>(new Map());
  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);
  useEffect(() => {
    onAlertClickRef.current = onAlertClick;
  }, [onAlertClick]);
  useEffect(() => {
    anchorRef.current = onSelectedAnchor;
  }, [onSelectedAnchor]);
  useEffect(() => {
    overlay.setProps({
      onClick: (info) => {
        const alertTarget = pickedAlertTarget(info);
        if (alertTarget && onAlertClickRef.current) {
          onAlertClickRef.current(alertTarget);
          return;
        }
        onSelectRef.current?.(pickedParticipantId(info));
      },
    });
  }, [overlay]);
  const terrain = useRef(0); // counts the times the map settled: the terrain may have changed
  // What was built for a descriptor (or a coverage group), by key: valid while its source object and the terrain are the same.
  const stillLayers = useRef(
    new Map<string, { source: object; terrain: number; value: unknown }>(),
  );
  const rawTrackCache = useRef(
    new Map<string, { track: ParticipantRawTrackDescriptor; terrain: number; layers: Layer[] }>(),
  );

  useEffect(() => {
    latest.current = layers;
    latestDraft.current = draftPolygon;
    const markers: ParticipantMarker[] = layers.flatMap((layer) =>
      layer.kind === 'participants' ? layer.markers : [],
    );
    // Switching the participants layer off and on starts the markers where they are, without a glide.
    animator.update(markers, clock.now());

    // Where the selected participant is on screen now: handed to the floating card, which moves
    // itself without a React render. Called on every animation frame and on every camera move.
    const reportAnchor = () => {
      const cb = anchorRef.current;
      if (!cb || !map) return;
      const selected = latest.current
        .flatMap((layer) => (layer.kind === 'participants' ? layer.markers : []))
        .find((marker) => marker.isSelected);
      if (!selected) {
        cb(undefined);
        return;
      }
      const at = lastPositions.current.get(selected.id) ?? selected.position;
      const point = map.project([at[0], at[1]]);
      // The others, so the card can go where it hides fewer markers (cheap: a projection each).
      const others: { x: number; y: number }[] = [];
      for (const [id, position] of lastPositions.current) {
        if (id === selected.id) continue;
        const p = map.project([position[0], position[1]]);
        others.push({ x: p.x, y: p.y });
      }
      cb({ x: point.x, y: point.y, others });
    };
    const onMove = () => reportAnchor();
    map?.on('move', onMove);

    const draw = () => {
      frame.current = undefined;
      const { positions, animating } = animator.positionsAt(clock.now());
      lastPositions.current = positions;
      reportAnchor();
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
      const stillBy = <T,>(key: string, source: object, build: () => T): T => {
        const cached = stillLayers.current.get(key);
        if (cached && cached.source === source && cached.terrain === terrain.current) {
          return cached.value as T;
        }
        const value = build();
        stillLayers.current.set(key, { source, terrain: terrain.current, value });
        return value;
      };
      const still = (layer: LayerDescriptor, build: () => Layer[]): Layer[] =>
        stillBy(layer.id, layer, build);
      // Coverage is cached per participation: an update that touches a few participations rebuilds only theirs.
      const coverageKeys = new Set<string>();
      const coverage = (layer: Extract<LayerDescriptor, { kind: 'coverage' }>): Layer[] => {
        const built: CoverageGroupLayers[] = layer.groups.map((group) => {
          const key = `coverage:${group.id}`;
          coverageKeys.add(key);
          return stillBy(key, group, () => buildCoverageGroupLayers(layer, group, area));
        });
        // All normal coverage first, then low-accuracy coverage, which is drawn only where there is no normal coverage.
        return [...built.flatMap((b) => b.normal), ...built.flatMap((b) => b.lowAccuracy)];
      };
      let trailAnimating = false;
      // A selection that just ended keeps its trail for the fade-out: it sits where the live trail sits.
      const sequence: Sequenced[] = [...latest.current];
      if (trailState.current && !sequence.some((layer) => layer.kind === 'selected-trail')) {
        const at = sequence.findIndex(
          (layer) => layer.kind === 'reference-points' || layer.kind === 'participants',
        );
        sequence.splice(at < 0 ? sequence.length : at, 0, { kind: 'leaving-trail' });
      }
      const operationalLayers = sequence.flatMap((layer) => {
        switch (layer.kind) {
          case 'search-area':
            return still(layer, () => buildSearchAreaLayers(layer, area));
          case 'coverage-gaps':
            return still(layer, () => buildCoverageGapsLayers(layer, area));
          case 'coverage':
            return coverage(layer);
          case 'tasks':
            return stillBy(`${layer.id}:${language}`, layer, () =>
              buildTasksLayers(layer, {
                ...area,
                formatLabel: (task) =>
                  task.coveredPct !== undefined
                    ? `${task.name} · ${t('tasks:details.coverageValue', { value: formatPercent(task.coveredPct, language, 1) })}`
                    : task.name,
              }),
            );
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
          case 'leaving-trail': {
            const state = trailState.current;
            if (!state) return [];
            const now = clock.now();
            state.leavingSince ??= now;
            const opacity = fadeOpacity(
              now - state.leavingSince,
              durationSeconds('--duration-base') * 1000,
              prefersReducedMotion(),
            );
            if (opacity <= 0) {
              trailState.current = undefined;
              return [];
            }
            trailAnimating = true;
            return buildSelectedTrailLayers(state.lifted, state.colors, opacity);
          }
          case 'selected-trail': {
            const now = clock.now();
            let state = trailState.current;
            if (!state || state.id !== layer.participationId) {
              state = {
                id: layer.participationId,
                since: now,
                source: layer.path,
                lifted: liftTrail(layer.path, elevation),
                terrain: terrain.current,
                colors: trailColors(area.color),
                leavingSince: undefined,
              };
              trailState.current = state;
            } else if (state.source !== layer.path || state.terrain !== terrain.current) {
              state.source = layer.path;
              state.lifted = liftTrail(layer.path, elevation);
              state.terrain = terrain.current;
            }
            state.leavingSince = undefined;
            const fraction = drawFraction(now - state.since, prefersReducedMotion());
            if (fraction < 1) trailAnimating = true;
            return buildSelectedTrailLayers(truncatePath(state.lifted, fraction), state.colors);
          }
          case 'tails':
            return still(layer, () => buildTailLayers(layer, area));
          case 'reference-points':
            return iconAtlas
              ? stillBy(`${layer.id}:${language}`, layer, () =>
                  buildReferencePointLayers(layer, {
                    ...area,
                    atlas: iconAtlas,
                    typeLabel: (code) => codeLabel(t, 'type', code),
                  }),
                )
              : [];
          case 'participants': {
            const reduced = prefersReducedMotion();
            const hasDistress = layer.markers.some((m) => m.inDistress === true);
            if (hasDistress && !reduced) trailAnimating = true;
            return iconAtlas
              ? buildParticipantLayers({
                  descriptor: layer,
                  positions,
                  ...area,
                  atlas: iconAtlas,
                  dimOpacity: readTokenNumber('--dim-unselected'),
                  fadeMs: reduced ? 0 : durationSeconds('--duration-base') * 1000,
                  distressPulse: distressPulseState(clock.now(), reduced),
                })
              : [];
          }
          case 'critical-findings':
            return iconAtlas
              ? still(layer, () =>
                  buildCriticalFindingsLayers(layer, { ...area, atlas: iconAtlas }),
                )
              : [];
        }
      });
      const draftLayers = latestDraft.current
        ? buildPolygonDraftLayers(latestDraft.current, area)
        : [];
      overlay.setProps({
        layers: [...operationalLayers, ...draftLayers],
      });
      for (const key of stillLayers.current.keys()) {
        if (key.startsWith('coverage:') && !coverageKeys.has(key)) stillLayers.current.delete(key); // a participation that is gone
      }
      if (animating || trailAnimating) frame.current = requestAnimationFrame(draw);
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
      map?.off('move', onMove);
    };
  }, [layers, draftPolygon, animator, clock, overlay, map, t, language]);

  useEffect(
    () => () => {
      if (frame.current !== undefined) cancelAnimationFrame(frame.current);
      frame.current = undefined; // a remount (Strict Mode) must be able to schedule again
    },
    [],
  );
  return null;
}
