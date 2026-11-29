import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMap } from 'react-map-gl/maplibre';
import { durationSeconds, GlassPanel, Icon, Toolbar, ToolbarButton } from '../../../shared/ui';
import { INITIAL_TILT_DEG } from '../model/map-view';
import styles from './map-controls.module.css';

export interface MapControlsProps {
  /** Asks for the whole search area to be framed (the camera request goes through the UI state). */
  onFrameSearchArea?: (() => void) | undefined;
  /** Called when the user switches between the tilted and the top-down view; lasts for the session. */
  onTopDownChange?: ((topDown: boolean) => void) | undefined;
}

/**
 * Zoom, rotate-to-north, top-down toggle and "frame the search area" as a dark glass group at the
 * inline-end bottom corner (design §3.6). A toolbar: arrow keys move between the controls.
 */
export function MapControls({ onFrameSearchArea, onTopDownChange }: MapControlsProps) {
  const { t } = useTranslation();
  const map = useMap().current?.getMap();
  const [topDown, setTopDown] = useState(false);

  // One short move of the controls (tilt, north): the base duration, none under reduced motion.
  const moveMs = () =>
    globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches
      ? 0
      : durationSeconds('--duration-slow') * 1000;

  // The toggle shows the real tilt, which the user may also change with the mouse or the keyboard;
  // the session choice follows the real tilt, so a focus never flattens a view the user tilted.
  useEffect(() => {
    if (!map) return;
    const sync = () => {
      const flat = map.getPitch() < 1;
      setTopDown(flat);
      onTopDownChange?.(flat);
    };
    sync();
    map.on('pitchend', sync);
    return () => void map.off('pitchend', sync);
  }, [map, onTopDownChange]);

  const toggleTilt = () => {
    if (!map) return;
    map.easeTo({ pitch: topDown ? INITIAL_TILT_DEG : 0, duration: moveMs() });
  };

  return (
    <GlassPanel blur className={styles.group}>
      <Toolbar label={t('map-rendering:controls.label')} orientation="vertical">
        <ToolbarButton
          compact
          tooltipSide="start"
          label={t('map-rendering:controls.zoomIn')}
          onClick={() => map?.zoomIn()}
        >
          <Icon name="plus" size={22} />
        </ToolbarButton>
        <ToolbarButton
          compact
          tooltipSide="start"
          label={t('map-rendering:controls.zoomOut')}
          onClick={() => map?.zoomOut()}
        >
          <Icon name="minus" size={22} />
        </ToolbarButton>
        <ToolbarButton
          compact
          tooltipSide="start"
          label={t('map-rendering:controls.resetBearing')}
          onClick={() => map?.easeTo({ bearing: 0, duration: moveMs() })}
        >
          <Icon name="compass" size={22} />
        </ToolbarButton>
        <ToolbarButton
          compact
          tooltipSide="start"
          pressed={topDown}
          label={
            topDown
              ? t('map-rendering:controls.tiltTilted')
              : t('map-rendering:controls.tiltTopDown')
          }
          onClick={toggleTilt}
        >
          <Icon name="tilt" size={22} />
        </ToolbarButton>
        <ToolbarButton
          compact
          tooltipSide="start"
          label={t('map-rendering:controls.frameArea')}
          onClick={onFrameSearchArea}
        >
          <Icon name="frame" size={22} />
        </ToolbarButton>
      </Toolbar>
    </GlassPanel>
  );
}
