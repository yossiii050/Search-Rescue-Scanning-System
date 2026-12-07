// Dev-only primitive gallery (S8-20): every primitive in every state, for design review by eye.
// English literals are fine here (the i18n lint rule is off for src/app/dev/**).
import { useState } from 'react';
import {
  BottomSheet,
  Button,
  Card,
  Checkbox,
  Checklist,
  ExerciseBanner,
  Figure,
  FullScreenMessage,
  HoldToConfirm,
  IconAlertTriangle,
  IconBattery3,
  IconBroadcast,
  IconCurrentLocation,
  IconGps,
  IconMapPin,
  IconUsers,
  IconWifi,
  LifebuoyMark,
  Spinner,
  StatusChip,
  Toast,
} from '../../ui';
import { GallerySection } from './gallery-section';
import styles from './gallery.module.css';

const SWATCHES = [
  'color-ink',
  'color-bg',
  'color-surface',
  'color-surface-raised',
  'color-text',
  'color-text-muted',
  'color-accent',
  'status-ok',
  'status-warn',
  'status-critical',
  'color-sos',
  'color-brand',
];

/** The /__gallery route (dev builds only). */
export function GalleryScreen() {
  const [sheetExpanded, setSheetExpanded] = useState(false);
  const [showSheet, setShowSheet] = useState(false);
  const [takeover, setTakeover] = useState(false);
  const [held, setHeld] = useState(0);

  return (
    <div className={styles.gallery}>
      <h1 className={styles.title}>Primitive gallery</h1>

      <GallerySection title="Tokens">
        <div className={styles.swatches}>
          {SWATCHES.map((name) => (
            <span key={name} className={styles.swatch}>
              <span
                className={styles.swatchColor}
                style={{ background: `var(--${name})` }}
                aria-hidden="true"
              />
              {name}
            </span>
          ))}
        </div>
      </GallerySection>

      <GallerySection title="Mark">
        <div className={styles.row}>
          <LifebuoyMark label="Lifeline" />
          <LifebuoyMark size={32} />
        </div>
      </GallerySection>

      <GallerySection title="Buttons">
        <Button variant="primary" icon={IconBroadcast}>
          Primary action
        </Button>
        <Button>Secondary</Button>
        <Button variant="danger">Danger</Button>
        <Button variant="danger-ghost">Danger ghost</Button>
        <Button variant="quiet">Quiet</Button>
        <Button variant="primary" disabled>
          Disabled primary
        </Button>
      </GallerySection>

      <GallerySection title="Figures">
        <div className={styles.row}>
          <Figure label="Scanning" value="01:42:08" />
          <Figure label="Coverage" value="68" unit="%" />
          <Figure label="Speed" value="4.2" unit="km/h" size="small" />
        </div>
      </GallerySection>

      <GallerySection title="Status chips">
        <div className={styles.row}>
          <StatusChip label="GPS" value="Good" tone="ok" icon={IconGps} live />
          <StatusChip label="Link" value="Degraded" tone="warn" icon={IconWifi} />
          <StatusChip label="Battery" value="12%" tone="critical" icon={IconBattery3} />
          <StatusChip label="Team" value="4 active" icon={IconUsers} />
        </div>
      </GallerySection>

      <GallerySection title="Card">
        <Card>
          <StatusChip label="Sector" value="B-12 north slope" icon={IconMapPin} />
        </Card>
        <Card flush>
          <Checklist
            items={[
              {
                id: 'gps',
                kind: 'blocking',
                state: 'pass',
                icon: IconGps,
                name: 'Location',
                description: 'Accuracy 8 m',
                stateLabel: 'passed',
              },
              {
                id: 'battery',
                kind: 'warning',
                state: 'fail',
                icon: IconBattery3,
                name: 'Battery',
                description: 'Charge above 30% recommended',
                badge: '22%',
                stateLabel: 'failed',
              },
              {
                id: 'link',
                kind: 'blocking',
                state: 'checking',
                icon: IconWifi,
                name: 'Server link',
                stateLabel: 'checking',
              },
            ]}
          />
        </Card>
      </GallerySection>

      <GallerySection title="Toast">
        <Toast icon={IconCurrentLocation}>Position shared with command.</Toast>
        <Toast tone="warn" icon={IconAlertTriangle} dismissLabel="Dismiss" onDismiss={() => {}}>
          Connection is degraded; queueing updates.
        </Toast>
        <Toast tone="critical" icon={IconAlertTriangle}>
          Upload failed. Retrying.
        </Toast>
      </GallerySection>

      <GallerySection title="Hold to confirm">
        <HoldToConfirm
          label={`Send SOS${held ? ` (sent ${held})` : ''}`}
          hint="Press and hold for 1.5 seconds"
          confirmLabel="Confirm SOS"
          cancelLabel="Cancel"
          icon={IconBroadcast}
          onConfirm={() => setHeld((n) => n + 1)}
        />
      </GallerySection>

      <GallerySection title="Exercise banner (flag off: renders nothing)">
        <ExerciseBanner>Exercise</ExerciseBanner>
      </GallerySection>

      <GallerySection title="Checkbox and spinner">
        <Checkbox label="I have read and agree" />
        <Spinner />
      </GallerySection>

      <GallerySection title="Takeover">
        <Button variant="danger-ghost" onClick={() => setTakeover(true)}>
          Open critical takeover
        </Button>
      </GallerySection>

      <GallerySection title="Bottom sheet (fixed at viewport bottom)">
        <Button onClick={() => setShowSheet((v) => !v)}>
          {showSheet ? 'Hide bottom sheet' : 'Show bottom sheet'}
        </Button>
      </GallerySection>

      {showSheet ? (
        <BottomSheet
          expanded={sheetExpanded}
          onExpandedChange={setSheetExpanded}
          toggleLabel="Toggle details"
          expandedContent={<Figure label="Covered" value="1.8" unit="km" size="small" />}
        >
          <div className={styles.row}>
            <Figure label="Scanning" value="00:12:45" size="small" />
            <StatusChip label="GPS" value="Good" tone="ok" icon={IconGps} live />
          </div>
        </BottomSheet>
      ) : null}

      {takeover ? (
        <FullScreenMessage
          title="Evacuate sector now"
          countLabel="1 / 2"
          metaLabel="Received 14:32"
          ackLabel="Acknowledge"
          onAcknowledge={() => setTakeover(false)}
        >
          Flash flood warning for your sector. Move to the assembly point immediately.
        </FullScreenMessage>
      ) : null}
    </div>
  );
}
