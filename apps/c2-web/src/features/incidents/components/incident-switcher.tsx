import type { IncidentListItem } from '@sar/contracts';
import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { codeLabel } from '../../../shared/lib/code-label';
import { useOperationsClient } from '../../commands';
import { selectIncident, useIncidentSelector } from '../../incident-state';
import { filterAndSortIncidents } from '../model/incident-list';
import styles from './incidents.module.css';

/**
 * Allows a C2 user viewing an incident to switch directly to another incident (FR-710, without
 * the Sprint 7 cross-incident alert indicator).
 */
export interface IncidentSwitcherProps {
  /** Name of the open incident. It is shown once: as the title, or, with several incidents, as the selected option. */
  name: string;
  headingClassName?: string | undefined;
  selectClassName?: string | undefined;
}

export function IncidentSwitcher({
  name,
  headingClassName,
  selectClassName,
}: IncidentSwitcherProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const operations = useOperationsClient();
  const current = useIncidentSelector(selectIncident);
  const selectId = useId();
  const [items, setItems] = useState<IncidentListItem[]>([]);

  useEffect(() => {
    if (!operations) return;
    const controller = new AbortController();
    operations
      .listIncidents(undefined, { signal: controller.signal })
      .then((page) => {
        if (!controller.signal.aborted) {
          setItems(filterAndSortIncidents(page.items, 'all'));
        }
      })
      .catch(() => {
        // Switching stays hidden if the list cannot be fetched.
      });
    return () => {
      controller.abort();
    };
  }, [operations, current?.incidentId]);

  const incidentIdTooltip = current?.incidentId;
  if (!operations || items.length < 2 || !current) {
    // One incident (or no list): the name is the title; the id is only a tooltip.
    return (
      <h1 className={headingClassName} title={incidentIdTooltip}>
        <bdi>{name}</bdi>
      </h1>
    );
  }

  const options = items.map((item) => ({
    id: item.incident.incidentId,
    label: `${item.incident.name} (${codeLabel(t, 'state', item.incident.state)})`,
  }));

  return (
    <div className={styles.switcher}>
      {/* The visible name is the selected option below; the heading stays for assistive technology. */}
      <h1 className={styles.visuallyHidden}>
        <bdi>{name}</bdi>
      </h1>
      <label htmlFor={selectId} className={styles.visuallyHidden}>
        {t('incidents:switcher.label')}
      </label>
      <select
        id={selectId}
        title={current.incidentId}
        className={selectClassName ? `${styles.select} ${selectClassName}` : styles.select}
        value={current.incidentId}
        onChange={(event) => {
          const nextId = event.target.value;
          if (nextId && nextId !== current.incidentId) {
            void navigate(`/incidents/${encodeURIComponent(nextId)}`);
          }
        }}
      >
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}
