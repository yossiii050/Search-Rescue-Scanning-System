import { screen } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import { renderApp } from '../test/render-app';
import { SCREENS } from './screens';

const TITLES = {
  he: {
    signIn: 'כניסה',
    incidents: 'אירועים',
    join: 'בקשת הצטרפות',
    waiting: 'ממתין לאישור',
    readiness: 'בדיקת מוכנות',
    field: 'בשטח',
    criticalMessage: 'הודעה קריטית',
    disconnected: 'נותקת מהאירוע',
    checkedOut: 'יצאת מהאירוע',
  },
  en: {
    signIn: 'Sign in',
    incidents: 'Incidents',
    join: 'Request to join',
    waiting: 'Waiting for approval',
    readiness: 'Readiness check',
    field: 'In the field',
    criticalMessage: 'Critical message',
    disconnected: 'Disconnected from the incident',
    checkedOut: 'Checked out',
  },
} as const;

describe('the routes of every screen of field-web-direction.md section 3', () => {
  test('there is one screen per row of the screen table', () => {
    expect(SCREENS.map((s) => s.id)).toEqual([
      'signIn',
      'incidents',
      'join',
      'waiting',
      'readiness',
      'field',
      'criticalMessage',
      'disconnected',
      'checkedOut',
    ]);
  });

  describe.each(['he', 'en'] as const)('in %s', (lang) => {
    test.each(SCREENS)('$path shows the title of $id', ({ id, path }) => {
      renderApp({ lang, route: path.replace(':incidentId', 'abc') });
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(TITLES[lang][id]);
    });
  });

  test('the root opens the sign-in screen', () => {
    renderApp({ route: '/' });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(TITLES.he.signIn);
  });

  test('an unknown route goes to the sign-in screen', () => {
    renderApp({ route: '/no/such/screen' });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(TITLES.he.signIn);
  });
});
