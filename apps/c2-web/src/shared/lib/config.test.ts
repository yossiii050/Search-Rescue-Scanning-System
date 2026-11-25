import { describe, expect, test } from 'vitest';
import { readConfig } from './config';

describe('readConfig', () => {
  test('defaults to an exercise incident', () => {
    expect(readConfig({}).incidentMode).toBe('exercise');
  });

  test('reads the incident mode from VITE_INCIDENT_MODE; anything but "real" is exercise', () => {
    expect(readConfig({ VITE_INCIDENT_MODE: 'real' }).incidentMode).toBe('real');
    expect(readConfig({ VITE_INCIDENT_MODE: 'exercise' }).incidentMode).toBe('exercise');
    expect(readConfig({ VITE_INCIDENT_MODE: 'surprise' }).incidentMode).toBe('exercise');
  });
});
