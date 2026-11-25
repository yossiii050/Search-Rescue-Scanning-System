import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { renderApp } from '../../test/render-with-locale';

// jsdom has no WebGL: the map is stubbed here and covered by the map-rendering tests and the browser check.
vi.mock('../map-rendering', () => ({
  MapCanvas: (props: { initialView: { center: number[]; pitch: number } }) => (
    <div role="region" aria-label="Map stub" data-view={JSON.stringify(props.initialView)} />
  ),
}));

describe('language switch (NFR-1001, S1-03 AC 1)', () => {
  test('flips language and layout direction at runtime, without reload', async () => {
    const user = userEvent.setup();
    // A node outside React: a page reload would remove it.
    const sentinel = document.body.appendChild(document.createElement('i'));
    renderApp({ lang: 'en' });

    expect(document.documentElement).toHaveAttribute('lang', 'en');
    expect(document.documentElement).toHaveAttribute('dir', 'ltr');
    expect(screen.getByRole('heading', { name: 'Incidents' })).toBeInTheDocument();

    await user.selectOptions(screen.getByRole('combobox', { name: 'Language' }), 'he');

    expect(document.documentElement).toHaveAttribute('lang', 'he');
    expect(document.documentElement).toHaveAttribute('dir', 'rtl');
    expect(screen.getByRole('heading', { name: 'אירועים' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'שפה' })).toBeInTheDocument();

    await user.selectOptions(screen.getByRole('combobox', { name: 'שפה' }), 'en');
    expect(document.documentElement).toHaveAttribute('dir', 'ltr');
    expect(screen.getByRole('heading', { name: 'Incidents' })).toBeInTheDocument();
    expect(document.body.contains(sentinel)).toBe(true);
  });

  test('the choice is remembered', async () => {
    const user = userEvent.setup();
    renderApp({ lang: 'en' });
    await user.selectOptions(screen.getByRole('combobox', { name: 'Language' }), 'he');
    expect(globalThis.localStorage.getItem('sar.language')).toBe('he');
  });

  test('the language list comes from the resources: every language is offered with its own name', () => {
    renderApp({ lang: 'en' });
    const options = within(screen.getByRole('combobox', { name: 'Language' })).getAllByRole(
      'option',
    );
    expect(options.map((o) => o.textContent)).toEqual(['English', 'עברית']);
  });
});

describe.each([
  { lang: 'en', dir: 'ltr', title: 'Incident abc', mode: 'EXERCISE' },
  { lang: 'he', dir: 'rtl', title: 'אירוע abc', mode: 'תרגיל' },
])('incident screen in $lang ($dir)', ({ lang, dir, title, mode }) => {
  test('renders with the right direction, translated text, and the banner', () => {
    renderApp({ lang, route: '/incidents/abc' });
    expect(document.documentElement).toHaveAttribute('dir', dir);
    expect(screen.getByRole('heading', { level: 1, name: title })).toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent(mode);
  });
});

describe('EXERCISE banner (FR-217, S1-03 AC 2)', () => {
  test('is shown on an incident screen of an exercise incident', () => {
    renderApp({ route: '/incidents/abc' });
    expect(screen.getByRole('note')).toHaveTextContent('EXERCISE');
  });

  test.each(['/', '/unknown/page'])(
    'is not shown on %s, which does not belong to an incident',
    (route) => {
      renderApp({ route });
      expect(screen.queryByRole('note')).not.toBeInTheDocument();
      expect(screen.queryByText('EXERCISE')).not.toBeInTheDocument();
    },
  );

  test('cannot be dismissed: no controls, and clicks or Escape do not hide it', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/incidents/abc' });
    const banner = screen.getByRole('note');
    expect(within(banner).queryByRole('button')).not.toBeInTheDocument();
    expect(within(banner).queryByRole('link')).not.toBeInTheDocument();

    await user.click(banner);
    await user.dblClick(banner);
    await user.keyboard('{Escape}');
    expect(screen.getByRole('note')).toBeInTheDocument();
  });

  test('stays when the language changes', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/incidents/abc' });
    await user.selectOptions(screen.getByRole('combobox', { name: 'Language' }), 'he');
    expect(screen.getByRole('note')).toHaveTextContent('תרגיל');
  });
});

describe('incident sub-routes and document title', () => {
  test('an unknown sub-route of an incident still belongs to the incident: banner, not-found screen', () => {
    renderApp({ route: '/incidents/abc/nowhere' });
    expect(screen.getByRole('note')).toHaveTextContent('EXERCISE');
    expect(screen.getByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });

  test('the document title follows the language', async () => {
    const user = userEvent.setup();
    renderApp({ lang: 'en' });
    expect(document.title).toBe('SAR Coverage C2');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Language' }), 'he');
    expect(document.title).toBe('מרכז שליטה: כיסוי חיפוש');
  });

  test('the skip link target can receive focus', () => {
    renderApp({ route: '/' });
    expect(screen.getByRole('main')).toHaveAttribute('tabindex', '-1');
  });
});

describe('shell basics', () => {
  test('has a skip link, a main landmark, and a link back to the list', () => {
    renderApp({ route: '/incidents/abc' });
    expect(screen.getByRole('link', { name: 'Skip to content' })).toHaveAttribute(
      'href',
      '#content',
    );
    expect(screen.getByRole('main')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Back to incidents' }).length).toBeGreaterThan(0);
  });

  test('an unknown route shows the not-found screen', () => {
    renderApp({ route: '/nope' });
    expect(screen.getByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });
});

describe('map of the incident (S1-07)', () => {
  test('the incident screen shows the map, first centered on the reference point of the incident', async () => {
    renderApp({ route: '/incidents/abc' });
    const map = await screen.findByRole('region', { name: 'Map stub' });
    const view = JSON.parse(map.getAttribute('data-view') ?? '{}');
    expect(view.center).toEqual([34.95, 31.01]);
    expect(view.pitch).toBeGreaterThan(0);
  });

  test('the map is not shown while the incident is not known', () => {
    renderApp({ route: '/incidents/abc', incident: 'loading' });
    expect(screen.queryByRole('region', { name: 'Map stub' })).not.toBeInTheDocument();
  });
});
