import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test } from 'vitest';
import { renderPanels } from '../../../test/render-panels';
import { SearchAreaFocus } from './search-area-focus';

describe('search area focus action (FR-711)', () => {
  test('asks the map to frame the search area, every time it is pressed', async () => {
    const { uiStore } = renderPanels(<SearchAreaFocus />);
    await userEvent.click(screen.getByRole('button', { name: 'Focus on the search area' }));
    expect(uiStore.store.getState().cameraRequest).toEqual({ target: 'search-area', id: 1 });
    await userEvent.click(screen.getByRole('button', { name: 'Focus on the search area' }));
    expect(uiStore.store.getState().cameraRequest).toEqual({ target: 'search-area', id: 2 });
  });

  test('is labelled in Hebrew', () => {
    renderPanels(<SearchAreaFocus />, { lang: 'he' });
    expect(screen.getByRole('button', { name: 'מקד על אזור החיפוש' })).toBeInTheDocument();
  });
});
