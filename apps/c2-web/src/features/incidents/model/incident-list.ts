import type { IncidentListItem } from '@sar/contracts';
import type { TFunction } from 'i18next';
import { describeCommandError } from '../../commands';

export type IncidentStateFilter = 'all' | 'open' | 'closed';

/**
 * Filters incidents by state (`all`, `open`, `closed`) and orders newest `openedAt` first (FR-216, ICD-004 §1.8).
 */
export function filterAndSortIncidents(
  items: readonly IncidentListItem[],
  filter: IncidentStateFilter,
): IncidentListItem[] {
  const filtered =
    filter === 'all' ? [...items] : items.filter((item) => item.incident.state === filter);
  return filtered.sort((a, b) => Date.parse(b.openedAt) - Date.parse(a.openedAt));
}

export interface OpenIncidentFormValues {
  name: string;
  lat: string;
  lon: string;
  type: string;
  sensitivity: string;
}

export interface OpenIncidentFieldErrors {
  name?: string;
  location?: string;
  form?: string;
}

export interface ParsedOpenIncidentInput {
  name: string;
  lat: number;
  lon: number;
  type: string;
  sensitivity: string;
}

export function validateOpenIncidentForm(
  values: OpenIncidentFormValues,
  t: TFunction,
): { ok: true; data: ParsedOpenIncidentInput } | { ok: false; errors: OpenIncidentFieldErrors } {
  const errors: OpenIncidentFieldErrors = {};
  const trimmedName = values.name.trim();
  if (trimmedName.length === 0) {
    errors.name = t('incidents:new.errors.nameRequired');
  } else if (trimmedName.length > 200) {
    errors.name = t('incidents:new.errors.nameTooLong');
  }

  const latTrimmed = values.lat.trim();
  const lonTrimmed = values.lon.trim();
  const latNum = latTrimmed.length > 0 ? Number(latTrimmed) : Number.NaN;
  const lonNum = lonTrimmed.length > 0 ? Number(lonTrimmed) : Number.NaN;
  if (
    !Number.isFinite(latNum) ||
    !Number.isFinite(lonNum) ||
    latNum < -90 ||
    latNum > 90 ||
    lonNum < -180 ||
    lonNum > 180
  ) {
    errors.location = t('incidents:new.errors.locationRequired');
  }

  if (errors.name || errors.location) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    data: {
      name: trimmedName,
      lat: latNum,
      lon: lonNum,
      type: values.type,
      sensitivity: values.sensitivity,
    },
  };
}

/**
 * Maps an API error from `POST /v1/incidents` to field/form errors using backend reason codes (FR-201 AC 2).
 */
export function mapOpenIncidentApiError(
  error: unknown,
  values: OpenIncidentFormValues,
  t: TFunction,
  language: string,
): OpenIncidentFieldErrors {
  const info = describeCommandError(error, t, language);
  if (info.field === 'name') {
    return { name: info.message };
  }
  if (
    info.field === 'primaryReferencePoint' ||
    info.field === 'lat' ||
    info.field === 'lon' ||
    info.field === 'location'
  ) {
    return { location: info.message };
  }
  if (info.reasonCode === 'request.schema-invalid') {
    const errors: OpenIncidentFieldErrors = {};
    if (values.name.trim().length === 0) {
      errors.name = info.message;
    }
    if (values.lat.trim().length === 0 || values.lon.trim().length === 0) {
      errors.location = info.message;
    }
    if (errors.name || errors.location) return errors;
  }
  return { form: info.message };
}
