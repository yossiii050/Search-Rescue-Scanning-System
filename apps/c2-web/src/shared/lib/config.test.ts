import { describe, expect, test } from 'vitest';
import { readConfig } from './config';

describe('readConfig', () => {
  test('reads the incident mode from VITE_INCIDENT_MODE', () => {
    expect(readConfig({ VITE_INCIDENT_MODE: 'real' }).incidentMode).toBe('real');
    expect(readConfig({ VITE_INCIDENT_MODE: 'exercise' }).incidentMode).toBe('exercise');
  });

  test('a missing or invalid mode is a configuration error, never a silent default', () => {
    expect(() => readConfig({})).toThrow('VITE_INCIDENT_MODE must be');
    expect(() => readConfig({ VITE_INCIDENT_MODE: 'surprise' })).toThrow('got "surprise"');
    expect(() => readConfig({ VITE_INCIDENT_MODE: '' })).toThrow('VITE_INCIDENT_MODE must be');
  });
});
