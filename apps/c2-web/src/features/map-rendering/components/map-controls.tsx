import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMap } from 'react-map-gl/maplibre';
import { GlassPanel, Icon, Toolbar, ToolbarButton } from '../../../shared/ui';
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

  // The toggle shows the real tilt, which the user may also change with the mouse or the keyboard.
  useEffect(() => {
    if (!map) return;
    const sync = () => setTopDown(map.getPitch() < 1);
    sync();
    map.on('pitchend', sync);
    return () => void map.off('pitchend', sync);
  }, [map]);

  const toggleTilt = () => {
    if (!map) return;
    const next = !topDown;
    map.easeTo({ pitch: next ? 0 : INITIAL_TILT_DEG, duration: 600 });
    onTopDownChange?.(next);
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
          onClick={() => map?.easeTo({ bearing: 0, duration: 600 })}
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
