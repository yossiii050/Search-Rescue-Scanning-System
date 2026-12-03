import { describe, expect, it } from 'vitest';
import * as alertsApi from '.';

describe('alerts public index', () => {
  it('exposes alert commands, summary hook, and label helpers', () => {
    expect(typeof alertsApi.useAlertCommands).toBe('function');
    expect(typeof alertsApi.useAlertsSummary).toBe('function');
    expect(typeof alertsApi.getAlertTypeLabel).toBe('function');
    expect(typeof alertsApi.selectOtherIncidentsSummary).toBe('function');
    expect(alertsApi.ALERTS_SUMMARY_MIN_INTERVAL_MS).toBe(1_000);
  });
});
