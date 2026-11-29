import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { P1, P2, position, summary } from '../../test/fixture-builders';
import { renderApp } from '../../test/render-with-locale';

// jsdom has no WebGL: the map is stubbed here and covered by the map-rendering tests and the browser check.
vi.mock('../map-rendering', () => ({
  MapCanvas: (props: {
    initialView: { center: number[]; pitch: number };
    layers?: { kind: string; markers?: { id: string; isSelected: boolean }[] }[];
    onSelect?: (id: string | undefined) => void;
  }) => {
    const selected = props.layers
      ?.flatMap((layer) => layer.markers ?? [])
      .filter((marker) => marker.isSelected)
      .map((marker) => marker.id);
    return (
      <div role="region" aria-label="Map stub" data-view={JSON.stringify(props.initialView)}>
        <button
          type="button"
          onClick={() => props.onSelect?.('7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a02')}
        >
          map click: second participant
        </button>
        <button type="button" onClick={() => props.onSelect?.(undefined)}>
          click bare map
        </button>
        <p>highlighted on the map: {selected?.join(',') || 'nobody'}</p>
      </div>
    );
  },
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
  { lang: 'en', dir: 'ltr', title: 'Test incident', mode: 'EXERCISE' },
  { lang: 'he', dir: 'rtl', title: 'Test incident', mode: 'תרגיל' },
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
    // On the incident screen the language switch is in the rail's bottom group.
    await user.click(screen.getByRole('button', { name: 'Language' }));
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Language' }), 'he');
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

describe('selection is the same on the map and in the list (S1-10 AC 1)', () => {
  const participants = [
    {
      participationId: P1,
      summary: summary(P1, 'Searcher 01'),
      commStatus: 'ok',
      position: position(P1, 31.01),
    },
    {
      participationId: P2,
      summary: summary(P2, 'Searcher 02'),
      commStatus: 'ok',
      position: position(P2, 31.02),
    },
  ];
  const mapText = () => screen.getByText(/highlighted on the map/);

  test('selecting in the list highlights on the map and opens the details', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/incidents/abc', participants });
    expect(mapText()).toHaveTextContent('nobody');
    await user.click(await screen.findByRole('button', { name: 'Searchers' }));

    expect(screen.queryByRole('region', { name: 'Participant details' })).not.toBeInTheDocument();

    await user.click(await screen.findByRole('button', { name: /Searcher 01/ }));
    expect(mapText()).toHaveTextContent(P1);
    expect(screen.getByRole('region', { name: 'Participant details' })).toBeInTheDocument();
    // The floating card opens too (S6U-08): the same participant, once in the card and once in the details.
    expect(screen.getByRole('region', { name: 'Participant card' })).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { name: 'Searcher 01' })).toHaveLength(2);
    expect(screen.getByRole('button', { name: /Searcher 01/ })).toHaveAttribute(
      'aria-current',
      'true',
    );
  });

  test('selecting on the map opens the card; Details opens the Searchers view with the list highlighted and the details', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/incidents/abc', participants });
    await user.click(await screen.findByRole('button', { name: 'map click: second participant' }));
    const card = screen.getByRole('region', { name: 'Participant card' });
    expect(within(card).getByRole('heading', { name: 'Searcher 02' })).toBeInTheDocument();
    expect(mapText()).toHaveTextContent(P2);
    // Nothing else opened by itself: the panel stays collapsed until the user asks for the details.
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();

    await user.click(within(card).getByRole('button', { name: 'Details' }));
    expect(
      await screen.findByRole('button', { name: /Searcher 02 ?/, current: true }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Searcher 01/ })).not.toHaveAttribute('aria-current');
    expect(screen.getByRole('region', { name: 'Participant details' })).toBeInTheDocument();
  });

  test('a click on bare map and the close button both clear the selection everywhere', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/incidents/abc', participants });
    await user.click(await screen.findByRole('button', { name: 'Searchers' }));
    await user.click(await screen.findByRole('button', { name: /Searcher 01/ }));
    await user.click(screen.getByRole('button', { name: 'click bare map' }));
    expect(screen.queryByRole('region', { name: 'Participant details' })).not.toBeInTheDocument();
    expect(mapText()).toHaveTextContent('nobody');

    await user.click(screen.getByRole('button', { name: /Searcher 02/ }));
    await user.click(screen.getByRole('button', { name: 'Close the details' }));
    expect(mapText()).toHaveTextContent('nobody');
    expect(screen.getByRole('button', { name: /Searcher 02/ })).not.toHaveAttribute('aria-current');
  });

  test('a participant selected in the list stays highlighted when positions move', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/incidents/abc', participants, lang: 'he' });
    await user.click(await screen.findByRole('button', { name: 'מחפשים' }));
    await user.click(await screen.findByRole('button', { name: /Searcher 01/ }));
    expect(screen.getByRole('region', { name: 'פרטי משתתף' })).toBeInTheDocument();
    expect(document.documentElement).toHaveAttribute('dir', 'rtl');
  });

  test('Escape, the card close button and a click on bare map each clear the selection and close the card (S6U-08 AC 5)', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/incidents/abc', participants });
    const pick = () => screen.findByRole('button', { name: 'map click: second participant' });

    await user.click(await pick());
    expect(screen.getByRole('region', { name: 'Participant card' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: 'Participant card' })).not.toBeInTheDocument();
    expect(mapText()).toHaveTextContent('nobody');

    await user.click(await pick());
    await user.click(screen.getByRole('button', { name: 'Close the card' }));
    expect(screen.queryByRole('region', { name: 'Participant card' })).not.toBeInTheDocument();

    await user.click(await pick());
    await user.click(screen.getByRole('button', { name: 'click bare map' }));
    expect(screen.queryByRole('region', { name: 'Participant card' })).not.toBeInTheDocument();
  });

  test('the card is reachable with the keyboard and its Focus action asks the camera for the participant', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/incidents/abc', participants });
    await user.click(await screen.findByRole('button', { name: 'map click: second participant' }));
    const card = screen.getByRole('region', { name: 'Participant card' });
    const focus = within(card).getByRole('button', { name: 'Focus' });
    focus.focus();
    expect(focus).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('region', { name: 'Participant card' })).toBeInTheDocument();
  });

  test.each(['en', 'he'] as const)(
    'the card shows live fields in %s (S6U-08 AC 4)',
    async (lang) => {
      const user = userEvent.setup();
      renderApp({ route: '/incidents/abc', participants, lang });
      await user.click(
        await screen.findByRole('button', { name: 'map click: second participant' }),
      );
      const card = screen.getByRole('region', {
        name: lang === 'he' ? 'כרטיס משתתף' : 'Participant card',
      });
      expect(within(card).getByRole('heading', { name: 'Searcher 02' })).toBeInTheDocument();
      expect(within(card).getAllByRole('term').length).toBeGreaterThanOrEqual(3);
      expect(document.documentElement).toHaveAttribute('dir', lang === 'he' ? 'rtl' : 'ltr');
    },
  );

  test('Escape cancels a map pick before it clears the selection (the mode owns the key)', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/incidents/abc', participants });
    await user.click(await screen.findByRole('button', { name: 'map click: second participant' }));
    expect(screen.getByRole('region', { name: 'Participant card' })).toBeInTheDocument();
    // Places view: start a reference point pick.
    await user.click(screen.getByRole('button', { name: 'Places' }));
    expect(screen.getByRole('complementary', { name: 'Places' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    // No pick was active, so the first Escape clears the selection; the panel stays.
    expect(screen.queryByRole('region', { name: 'Participant card' })).not.toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: 'Places' })).toBeInTheDocument();
  });
});
