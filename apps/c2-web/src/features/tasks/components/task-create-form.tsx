import type { IncidentTask } from '@sar/contracts';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { codeLabel } from '../../../shared/lib/code-label';
import type { GeoJsonPolygon } from '../../../shared/lib/polygon-geometry';
import { useUiActions, useUiState } from '../../../shared/ui-state/ui-state';
import { useCatalogs, useOperationsClient } from '../../commands';
import {
  DEFAULT_SWEEP_WIDTH_LIMITS,
  formatTaskCommandError,
  isValidTaskName,
  parseOptionalSweepWidth,
  polygonVertexCount,
  TASK_TYPE_AREA_SCAN,
  toContractPolygonGeometry,
} from '../model/task-validation';
import styles from './tasks.module.css';

const CREATE_PURPOSE = 'create-task';

interface TaskCreateFormProps {
  readonly incidentId: string;
  readonly onCreated: (task: IncidentTask) => void;
  readonly onCancel: () => void;
}

/**
 * Create an Area Scan task using the S6-20 map polygon drawing tool (FR-401, FR-402 AC 1).
 */
export function TaskCreateForm({ incidentId, onCreated, onCancel }: TaskCreateFormProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const operations = useOperationsClient();
  const catalogs = useCatalogs();
  const limits = catalogs.taskSweepWidthM ?? DEFAULT_SWEEP_WIDTH_LIMITS;
  const uiActions = useUiActions();
  const polygonDraw = useUiState((state) => state.polygonDraw);
  const polygonResult = useUiState((state) => state.polygonResult);

  const [name, setName] = useState('');
  const [sweepWidthRaw, setSweepWidthRaw] = useState('');
  const [instructions, setInstructions] = useState('');
  const [savedPolygon, setSavedPolygon] = useState<GeoJsonPolygon | undefined>(undefined);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);

  const typeId = useId();
  const nameId = useId();
  const sweepWidthId = useId();
  const instructionsId = useId();

  // Derive the confirmed polygon directly from S6-20 ui-state; savedPolygon preserves it across a cancelled redraw.
  const drawnPolygon =
    polygonResult?.purpose === CREATE_PURPOSE ? polygonResult.polygon : undefined;
  const polygon = drawnPolygon ?? savedPolygon;

  // Cancel active draw mode and clear result if this form unmounts.
  useEffect(() => {
    return () => {
      uiActions.cancelPolygonDraw();
      uiActions.clearPolygonResult();
    };
  }, [uiActions]);

  const isDrawing = polygonDraw?.purpose === CREATE_PURPOSE;
  // FR-402 AC 1: only Area scan is offered in Sprint 6.
  const areaScanLabel = codeLabel(t, 'taskTypes', TASK_TYPE_AREA_SCAN);
  const vertices = polygon ? polygonVertexCount(polygon) : 0;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(undefined);

    if (!operations) return;

    if (!isValidTaskName(name)) {
      setErrorMessage(t('tasks:create.nameRequired'));
      return;
    }
    const contractGeometry = polygon ? toContractPolygonGeometry(polygon) : undefined;
    if (!contractGeometry) {
      setErrorMessage(t('tasks:create.areaMissing'));
      return;
    }
    const parsedSweep = parseOptionalSweepWidth(sweepWidthRaw, limits);
    if (!parsedSweep.ok) {
      setErrorMessage(
        t('tasks:create.sweepWidthOutOfRange', { min: limits.minM, max: limits.maxM }),
      );
      return;
    }

    setSubmitting(true);
    try {
      const trimmedInstructions = instructions.trim();
      const created = await operations.createTask(incidentId, {
        name: name.trim(),
        type: TASK_TYPE_AREA_SCAN,
        geometry: contractGeometry,
        ...(parsedSweep.value !== undefined ? { sweepWidthM: parsedSweep.value } : {}),
        ...(trimmedInstructions.length > 0 ? { instructions: trimmedInstructions } : {}),
        requestId: crypto.randomUUID(),
      });
      uiActions.clearPolygonResult();
      onCreated(created);
    } catch (error) {
      setErrorMessage(formatTaskCommandError(error, t, language).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className={styles.formBox} onSubmit={(event) => void handleSubmit(event)} noValidate>
      <h3 className={styles.formTitle}>{t('tasks:create.title')}</h3>

      <div className={styles.field}>
        <label className={styles.label} htmlFor={typeId}>
          {t('tasks:create.typeLabel')}
        </label>
        <select
          id={typeId}
          className={styles.select}
          value={TASK_TYPE_AREA_SCAN}
          onChange={() => undefined}
        >
          <option value={TASK_TYPE_AREA_SCAN}>{areaScanLabel}</option>
        </select>
      </div>

      <div className={styles.field}>
        <label className={styles.label} htmlFor={nameId}>
          {t('tasks:create.nameLabel')}
        </label>
        <input
          id={nameId}
          className={styles.input}
          type="text"
          maxLength={100}
          value={name}
          onChange={(event) => setName(event.target.value)}
          disabled={submitting}
        />
      </div>

      <div className={styles.field}>
        <div className={styles.actionsRow}>
          <button
            type="button"
            className={styles.secondaryButton}
            disabled={submitting}
            onClick={() => {
              if (polygon) setSavedPolygon(polygon);
              setErrorMessage(undefined);
              uiActions.startPolygonDraw({
                purpose: CREATE_PURPOSE,
                ...(polygon ? { initialPolygon: polygon } : {}),
              });
            }}
          >
            {polygon ? t('tasks:create.redrawButton') : t('tasks:create.drawButton')}
          </button>
        </div>
        {isDrawing ? (
          <p className={styles.hint} role="status">
            {t('tasks:create.drawingActive')}
          </p>
        ) : polygon ? (
          <p className={styles.hint} role="status">
            {t('tasks:create.areaReady', { vertices })}
          </p>
        ) : null}
      </div>

      <div className={styles.field}>
        <label className={styles.label} htmlFor={sweepWidthId}>
          {t('tasks:create.sweepWidthLabel')}
        </label>
        <input
          id={sweepWidthId}
          className={styles.input}
          type="number"
          min={limits.minM}
          max={limits.maxM}
          step="any"
          value={sweepWidthRaw}
          onChange={(event) => setSweepWidthRaw(event.target.value)}
          disabled={submitting}
        />
        <p className={styles.hint}>
          {t('tasks:create.sweepWidthHint', { min: limits.minM, max: limits.maxM })}
        </p>
      </div>

      <div className={styles.field}>
        <label className={styles.label} htmlFor={instructionsId}>
          {t('tasks:create.instructionsLabel')}
        </label>
        <textarea
          id={instructionsId}
          className={styles.textarea}
          maxLength={2000}
          value={instructions}
          onChange={(event) => setInstructions(event.target.value)}
          disabled={submitting}
        />
      </div>

      {errorMessage ? (
        <div className={styles.alertError} role="alert">
          {errorMessage}
        </div>
      ) : null}

      <div className={styles.actionsRow}>
        <button
          type="submit"
          className={styles.primaryButton}
          aria-busy={submitting}
          disabled={submitting}
        >
          {submitting ? t('tasks:create.submitting') : t('tasks:create.submit')}
        </button>
        <button
          type="button"
          className={styles.secondaryButton}
          disabled={submitting}
          onClick={() => {
            uiActions.cancelPolygonDraw();
            onCancel();
          }}
        >
          {t('tasks:create.cancel')}
        </button>
      </div>
    </form>
  );
}
