import type { EditTaskRequest, IncidentTask } from '@sar/contracts';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { GeoJsonPolygon } from '../../../shared/lib/polygon-geometry';
import { useUiActions, useUiState } from '../../../shared/ui-state/ui-state';
import { useCatalogs, useOperationsClient } from '../../commands';
import { useIncidentResync } from '../../incident-state';
import {
  DEFAULT_SWEEP_WIDTH_LIMITS,
  formatTaskCommandError,
  isValidTaskName,
  parseOptionalSweepWidth,
  polygonFromTaskGeometry,
  polygonVertexCount,
  toContractPolygonGeometry,
} from '../model/task-validation';
import styles from './tasks.module.css';

interface TaskEditFormProps {
  readonly task: IncidentTask;
  readonly onSaved: (task: IncidentTask) => void;
  readonly onCancel: () => void;
}

/**
 * Re-task form for editing a task's name, area polygon, sweep width, or instructions
 * with optimistic concurrency (`expectedVersion`, FR-410, FR-709).
 */
export function TaskEditForm({ task, onSaved, onCancel }: TaskEditFormProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const operations = useOperationsClient();
  const resync = useIncidentResync();
  const catalogs = useCatalogs();
  const limits = catalogs.taskSweepWidthM ?? DEFAULT_SWEEP_WIDTH_LIMITS;
  const uiActions = useUiActions();
  const polygonDraw = useUiState((state) => state.polygonDraw);
  const polygonResult = useUiState((state) => state.polygonResult);

  const editPurpose = `edit-task:${task.taskId}`;
  const initialPolygon = polygonFromTaskGeometry(task.geometry);

  const [name, setName] = useState(task.name);
  const [sweepWidthRaw, setSweepWidthRaw] = useState(String(task.sweepWidthM));
  const [instructions, setInstructions] = useState(task.instructions ?? '');
  const [savedPolygon, setSavedPolygon] = useState<GeoJsonPolygon | undefined>(undefined);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);

  const nameId = useId();
  const sweepWidthId = useId();
  const instructionsId = useId();

  const drawnPolygon = polygonResult?.purpose === editPurpose ? polygonResult.polygon : undefined;
  const updatedPolygon = drawnPolygon ?? savedPolygon;

  useEffect(() => {
    return () => {
      uiActions.cancelPolygonDraw();
      uiActions.clearPolygonResult();
    };
  }, [uiActions]);

  const isDrawing = polygonDraw?.purpose === editPurpose;
  const vertices = updatedPolygon ? polygonVertexCount(updatedPolygon) : 0;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(undefined);

    if (!operations) return;

    if (!isValidTaskName(name)) {
      setErrorMessage(t('tasks:create.nameRequired'));
      return;
    }

    const parsedSweep = parseOptionalSweepWidth(sweepWidthRaw, limits);
    if (!parsedSweep.ok || parsedSweep.value === undefined) {
      setErrorMessage(
        t('tasks:create.sweepWidthOutOfRange', { min: limits.minM, max: limits.maxM }),
      );
      return;
    }

    const body: EditTaskRequest = {
      expectedVersion: task.version,
    };
    const trimmedName = name.trim();
    if (trimmedName !== task.name) {
      body.name = trimmedName;
    }
    if (parsedSweep.value !== task.sweepWidthM) {
      body.sweepWidthM = parsedSweep.value;
    }
    const trimmedInstructions = instructions.trim();
    const existingInstructions = (task.instructions ?? '').trim();
    if (trimmedInstructions !== existingInstructions) {
      body.instructions = trimmedInstructions;
    }
    if (updatedPolygon) {
      const contractGeometry = toContractPolygonGeometry(updatedPolygon);
      if (contractGeometry) {
        body.geometry = contractGeometry;
      }
    }

    // ICD-004 §1.16: PATCH requires at least one field besides expectedVersion; close cleanly if unchanged.
    if (
      body.name === undefined &&
      body.sweepWidthM === undefined &&
      body.instructions === undefined &&
      body.geometry === undefined
    ) {
      onCancel();
      return;
    }

    setSubmitting(true);
    try {
      const updated = await operations.editTask(task.taskId, body);
      uiActions.clearPolygonResult();
      onSaved(updated);
    } catch (error) {
      const formatted = formatTaskCommandError(error, t, language);
      setErrorMessage(formatted.message);
      if (formatted.isConflict) {
        resync('operations');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className={styles.formBox} onSubmit={(event) => void handleSubmit(event)} noValidate>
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
              if (updatedPolygon) setSavedPolygon(updatedPolygon);
              setErrorMessage(undefined);
              uiActions.startPolygonDraw({
                purpose: editPurpose,
                ...(updatedPolygon
                  ? { initialPolygon: updatedPolygon }
                  : initialPolygon
                    ? { initialPolygon }
                    : {}),
              });
            }}
          >
            {t('tasks:details.editAreaButton')}
          </button>
        </div>
        {isDrawing ? (
          <p className={styles.hint} role="status">
            {t('tasks:create.drawingActive')}
          </p>
        ) : updatedPolygon ? (
          <p className={styles.hint} role="status">
            {t('tasks:details.areaUpdated', { vertices })}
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
          {submitting ? t('tasks:details.saving') : t('tasks:details.save')}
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
          {t('tasks:details.cancel')}
        </button>
      </div>
    </form>
  );
}
