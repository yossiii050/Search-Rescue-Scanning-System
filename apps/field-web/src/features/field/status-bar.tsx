import { useTranslation } from 'react-i18next';
import { fieldCodeKey } from '../../core';
import { useCollection, useLink, useReadiness } from '../../core/react';
import {
  IconBattery3,
  IconCheck,
  IconClockHour4,
  IconGps,
  IconPlayerPauseFilled,
  IconRadar2,
  IconWifiOff,
  StatusChip,
  type IconGlyph,
  type StatusTone,
} from '../../ui';
import styles from './status-bar.module.css';

const COLLECTION_TONE: Record<string, StatusTone> = {
  scanning: 'ok',
  paused: 'neutral',
  'not-collecting': 'neutral',
  safety: 'warn',
};

const COLLECTION_ICON: Record<string, IconGlyph | undefined> = {
  scanning: IconRadar2,
  paused: IconPlayerPauseFilled,
  safety: IconGps,
};

/**
 * The glass instrument bar of `field-web-direction.md` §4.2, always visible over the map:
 * collection state (FR-515 AC 4), GPS accuracy, link (FR-505 AC 1), and battery when the
 * browser exposes it (hidden on iOS, never a fake value), and the clock warning while the phone
 * clock is more than 30 s off the server (S9-07, OQ-158).
 */
export function FieldStatusBar() {
  const { t } = useTranslation();
  const collection = useCollection();
  const link = useLink();
  const readiness = useReadiness();

  const accuracy =
    collection.accuracyM === null
      ? null
      : t('field-ui:field.gps.value', { m: Math.round(collection.accuracyM) });
  const gpsValue =
    accuracy === null
      ? t('field-ui:field.gps.none')
      : collection.settling
        ? `${accuracy} · ${t('field-ui:field.gps.settling')}`
        : accuracy;

  const saving = !link.online && link.bufferedCount > 0;
  const lowBattery =
    readiness.batteryLevel !== null &&
    collection.config !== null &&
    readiness.batteryLevel <= collection.config.lowBatteryPct;

  return (
    <div className={styles.bar}>
      <div className={styles.row} data-status-row>
        <StatusChip
          className={
            collection.state === 'scanning' ? `${styles.chip} ${styles.scanning}` : styles.chip
          }
          label={t('field-ui:field.chips.collection')}
          value={t(fieldCodeKey('collectionState', collection.state))}
          tone={COLLECTION_TONE[collection.state] ?? 'neutral'}
          icon={COLLECTION_ICON[collection.state]}
        />
        <StatusChip
          className={styles.chip}
          label={t('field-ui:field.chips.gps')}
          value={gpsValue}
          tone={collection.accuracyM === null || collection.settling ? 'warn' : 'neutral'}
          icon={IconGps}
        />
        <StatusChip
          className={styles.chip}
          label={t('field-ui:field.chips.link')}
          value={
            saving
              ? t('field-ui:field.link.saving', { count: link.bufferedCount })
              : t('field-ui:field.link.sent')
          }
          tone={saving ? 'warn' : 'ok'}
          icon={saving ? IconWifiOff : IconCheck}
        />
        {readiness.batteryLevel !== null ? (
          <StatusChip
            className={styles.chip}
            label={t('field-ui:field.chips.battery')}
            value={
              lowBattery
                ? `${Math.round(readiness.batteryLevel)}% · ${t('field-ui:field.battery.low')}`
                : `${Math.round(readiness.batteryLevel)}%`
            }
            tone={lowBattery ? 'warn' : 'neutral'}
            icon={IconBattery3}
          />
        ) : null}
      </div>
      {readiness.clockSkewSec !== null ? (
        <StatusChip
          className={styles.clock}
          label={t('field-ui:field.chips.clock')}
          value={
            readiness.clockSkewSec > 0
              ? t('field-ui:readiness.clock.ahead', { s: readiness.clockSkewSec })
              : t('field-ui:readiness.clock.behind', { s: -readiness.clockSkewSec })
          }
          tone="warn"
          icon={IconClockHour4}
        />
      ) : null}
    </div>
  );
}
