import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test } from 'vitest';
import { IncidentStoreProvider } from '../../incident-state';
import { createStaticIncidentStore } from '../../../test/static-incident-store';
import { renderWithLocale } from '../../../test/render-with-locale';
import { createUiStore, UiStateProvider } from '../../../shared/ui-state/ui-state';
import { LayerLegend } from './layer-legend';

function setupLegend(lang = 'en') {
  const uiStore = createUiStore();
  renderWithLocale(
    <IncidentStoreProvider incidentStore={createStaticIncidentStore('exercise', 'x')}>
      <UiStateProvider uiStore={uiStore}>
        <LayerLegend />
      </UiStateProvider>
    </IncidentStoreProvider>,
    { lang },
  );
  return uiStore;
}

describe.each([
  {
    lang: 'en',
    title: 'Map layers',
    layers: ['Search area', 'Coverage', 'Reference points', 'Participants'],
    estimate: 'estimate',
    gaps: 'Uncovered part of the search area',
    lost: 'Lost contact',
  },
  {
    lang: 'he',
    title: 'שכבות מפה',
    layers: ['אזור חיפוש', 'כיסוי', 'נקודות ייחוס', 'משתתפים'],
    estimate: 'הערכה',
    gaps: 'החלק שטרם כוסה באזור החיפוש',
    lost: 'איבוד קשר',
  },
])('layer legend in $lang', ({ lang, title, layers, lost, estimate, gaps }) => {
  test('has one named checkbox per layer, all on by default', () => {
    setupLegend(lang);
    expect(screen.getByRole('group', { name: title })).toBeInTheDocument();
    for (const name of layers) {
      expect(screen.getByRole('checkbox', { name: new RegExp(`^${name}`) })).toBeChecked();
    }
  });

  test('coverage is on, the gaps layer is off, and both are marked as estimates (S3-13 AC 3, 4)', () => {
    setupLegend(lang);
    expect(screen.getByRole('checkbox', { name: new RegExp(`^${gaps}`) })).not.toBeChecked();
    expect(screen.getAllByText(new RegExp(estimate)).length).toBeGreaterThanOrEqual(2);
  });

  test('shows the symbols of each layer that is on, including No comms and Lost contact', () => {
    setupLegend(lang);
    expect(screen.getByText(lost)).toBeInTheDocument();
    expect(screen.getAllByRole('listitem').length).toBeGreaterThan(8);
  });
});

describe('layer toggles (S1-09 AC 1 and 2)', () => {
  test('each checkbox switches its own layer and no other', async () => {
    const user = userEvent.setup();
    const uiStore = setupLegend();
    await user.click(screen.getByRole('checkbox', { name: 'Reference points' }));
    expect(uiStore.store.getState().layerVisibility).toEqual({ 'reference-points': false });
    expect(screen.getByRole('checkbox', { name: 'Reference points' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Participants' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Search area' })).toBeChecked();

    await user.click(screen.getByRole('checkbox', { name: 'Participants' }));
    expect(uiStore.store.getState().layerVisibility).toEqual({
      'reference-points': false,
      participants: false,
    });
    await user.click(screen.getByRole('checkbox', { name: 'Reference points' }));
    expect(screen.getByRole('checkbox', { name: 'Reference points' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Participants' })).not.toBeChecked();
  });

  test('a layer that is off shows no symbols, a layer that is on shows its own', async () => {
    const user = userEvent.setup();
    setupLegend();
    expect(screen.getByText('Primary reference point')).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Reference points' }));
    expect(screen.queryByText('Primary reference point')).not.toBeInTheDocument();
    expect(screen.getByText('Search area boundary')).toBeInTheDocument();
    expect(screen.getByText('No comms')).toBeInTheDocument();
  });

  test('works with the keyboard alone', async () => {
    const user = userEvent.setup();
    const uiStore = setupLegend();
    await user.tab();
    expect(screen.getByRole('checkbox', { name: 'Search area' })).toHaveFocus();
    await user.keyboard(' ');
    expect(uiStore.store.getState().layerVisibility).toEqual({ 'search-area': false });
  });

  test('swatches are decorative: the meaning is in the text', () => {
    setupLegend();
    expect(screen.queryAllByRole('img')).toHaveLength(0);
    expect(screen.getByText('Lost contact')).toBeInTheDocument();
  });
});

describe.each([
  {
    lang: 'en',
    dir: 'ltr',
    toggle: 'Raw tracks',
    symbols: [
      'Used report',
      'Low-accuracy report',
      'Excluded: poor accuracy',
      'Excluded: impossible jump',
      'Outside collection window',
      'Coverage segment',
      'Gap segment',
      'Over-foot-speed segment',
    ],
  },
  {
    lang: 'he',
    dir: 'rtl',
    toggle: 'מסלולים גולמיים',
    symbols: [
      'דיווח בשימוש',
      'דיווח בדיוק נמוך',
      'הוחרג: דיוק נמוך מדי',
      'הוחרג: קפיצה בלתי סבירה',
      'מחוץ לחלון האיסוף',
      'מקטע כיסוי',
      'מקטע פער',
      'מקטע מהירות מעל הליכה',
    ],
  },
])('raw-tracks legend entry in $lang ($dir) (S3-15)', ({ lang, dir, toggle, symbols }) => {
  test('is OFF by default and shows all point-status and segment-kind symbols when turned ON', async () => {
    const user = userEvent.setup();
    setupLegend(lang);
    expect(document.documentElement).toHaveAttribute('dir', dir);

    const checkbox = screen.getByRole('checkbox', { name: toggle });
    expect(checkbox).not.toBeChecked();
    for (const label of symbols) {
      expect(screen.queryByText(label)).not.toBeInTheDocument();
    }

    await user.click(checkbox);
    expect(checkbox).toBeChecked();
    for (const label of symbols) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
  });
});
