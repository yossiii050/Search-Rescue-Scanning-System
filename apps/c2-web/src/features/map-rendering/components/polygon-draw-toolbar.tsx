import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import type { PolygonValidationResult } from '../../../shared/lib/polygon-geometry';
import styles from './polygon-draw-toolbar.module.css';

export interface PolygonDrawToolbarProps {
  isEditing: boolean;
  vertexCount: number;
  closed: boolean;
  validation: PolygonValidationResult;
  onUndo: () => void;
  onClose: () => void;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Floating accessible controls for polygon draw/edit mode: status, inline validation error,
 * undo, close, confirm, cancel, and keyboard Escape cancellation (S6-20).
 */
export function PolygonDrawToolbar({
  isEditing,
  vertexCount,
  closed,
  validation,
  onUndo,
  onClose,
  onConfirm,
  onCancel,
}: PolygonDrawToolbarProps) {
  const { t } = useTranslation();

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onCancel]);

  const primaryIssue = validation.issues[0];
  const errorMessage =
    vertexCount >= 3 && !validation.valid
      ? primaryIssue === 'self-intersection'
        ? t('map-rendering:draw.error.selfIntersection')
        : primaryIssue === 'zero-area'
          ? t('map-rendering:draw.error.zeroArea')
          : t('map-rendering:draw.error.tooFewVertices')
      : undefined;

  return (
    <div
      role="toolbar"
      aria-label={t('map-rendering:draw.toolbarLabel')}
      className={styles.toolbar}
    >
      <div className={styles.header}>
        <span className={styles.instructions}>
          {isEditing
            ? t('map-rendering:draw.instructionsEdit')
            : t('map-rendering:draw.instructionsDraw')}
        </span>
        <span className={styles.count}>
          {t('map-rendering:draw.vertexCount', { count: vertexCount })}
        </span>
      </div>
      {errorMessage ? (
        <p role="alert" className={styles.error}>
          {errorMessage}
        </p>
      ) : vertexCount > 0 && vertexCount < 3 ? (
        <p className={styles.hint}>{t('map-rendering:draw.error.tooFewVertices')}</p>
      ) : null}
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.button}
          disabled={vertexCount === 0}
          onClick={onUndo}
        >
          {t('map-rendering:draw.undo')}
        </button>
        {!closed ? (
          <button
            type="button"
            className={styles.button}
            disabled={vertexCount < 3}
            onClick={onClose}
          >
            {t('map-rendering:draw.close')}
          </button>
        ) : null}
        <button
          type="button"
          className={styles.buttonPrimary}
          disabled={!validation.valid}
          onClick={onConfirm}
        >
          {t('map-rendering:draw.confirm')}
        </button>
        <button type="button" className={styles.button} onClick={onCancel}>
          {t('map-rendering:draw.cancel')}
        </button>
      </div>
    </div>
  );
}
