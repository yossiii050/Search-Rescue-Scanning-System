import { screen } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import { renderApp } from '../test/render-app';
import { SCREENS } from './screens';

const TITLES = {
  he: {
    readiness: 'בדיקת מוכנות',
    field: 'בשטח',
    criticalMessage: 'הודעה קריטית',
    disconnected: 'נותקת מהאירוע',
    checkedOut: 'יצאת מהאירוע',
  },
  en: {
    readiness: 'Readiness check',
    field: 'In the field',
    criticalMessage: 'Critical message',
    disconnected: 'Disconnected from the incident',
    checkedOut: 'Checked out',
  },
} as const;

type PlaceholderId = keyof typeof TITLES.he;

/** Screens still rendered by the placeholder; the built ones are tested with their feature. */
const PLACEHOLDERS = SCREENS.filter((s): s is (typeof SCREENS)[number] & { id: PlaceholderId } =>
  Object.hasOwn(TITLES.he, s.id),
);

/** Built onboarding screens: while signed out, each guards itself back to the sign-in screen. */
const ONBOARDING = SCREENS.filter((s) => !Object.hasOwn(TITLES.he, s.id));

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
    test.each(PLACEHOLDERS)('$path shows the title of $id', ({ id, path }) => {
      renderApp({ lang, route: path.replace(':incidentId', 'abc') });
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(TITLES[lang][id]);
    });
  });

  test.each(ONBOARDING)('$path shows the sign-in screen while signed out', ({ path }) => {
    renderApp({ route: path.replace(':incidentId', 'abc') });
    expect(screen.getByRole('main')).toHaveAttribute('data-screen', 'signIn');
  });

  test('the root opens the sign-in screen', () => {
    renderApp({ route: '/' });
    expect(screen.getByRole('main')).toHaveAttribute('data-screen', 'signIn');
  });

  test('an unknown route goes to the sign-in screen', () => {
    renderApp({ route: '/no/such/screen' });
    expect(screen.getByRole('main')).toHaveAttribute('data-screen', 'signIn');
  });
});
