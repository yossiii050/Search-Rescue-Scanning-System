import { screen } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import { renderWithLocale } from '../../test/render-with-locale';
import { ROLE_GLYPHS } from './icons/glyphs';
import { ICON_NAMES, Icon } from './icon';

describe('Icon', () => {
  test('is hidden from assistive technology without a label and named with one', () => {
    renderWithLocale(<Icon name="medic" />);
    expect(screen.queryByRole('img')).toBeNull();
    renderWithLocale(<Icon name="medic" label="Medic" />);
    expect(screen.getByRole('img', { name: 'Medic' })).toBeInTheDocument();
  });

  test.each(['he', 'en'])('draws every name in %s, including the project glyphs', (lang) => {
    for (const name of ICON_NAMES) {
      const { unmount } = renderWithLocale(<Icon name={name} label={name} />, { lang });
      expect(screen.getByRole('img', { name })).toBeInTheDocument();
      unmount();
    }
    expect(ICON_NAMES).toEqual(expect.arrayContaining(['armed', 'commander', 'medic', 'leader']));
  });

  test('project glyphs use the 24 px grid and 1.5 px stroke', () => {
    renderWithLocale(<Icon name="armed" size={32} label="Armed" />);
    const svg = screen.getByRole('img', { name: 'Armed' });
    expect(svg).toHaveAttribute('viewBox', '0 0 24 24');
    expect(svg).toHaveAttribute('stroke-width', '1.5');
    expect(svg).toHaveAttribute('width', '32');
  });

  test('a direction glyph can mirror in RTL', () => {
    renderWithLocale(<Icon name="back" label="Back" mirrorInRtl />, { lang: 'he' });
    expect(screen.getByRole('img', { name: 'Back' })).toHaveClass(/mirror/);
    renderWithLocale(<Icon name="close" label="Close" />, { lang: 'he' });
    expect(screen.getByRole('img', { name: 'Close' })).not.toHaveClass(/mirror/);
  });

  test('start and end chevrons mirror in RTL without a flag', () => {
    renderWithLocale(<Icon name="chevron-start" label="Start" />, { lang: 'he' });
    expect(screen.getByRole('img', { name: 'Start' })).toHaveClass(/mirror/);
  });
});

describe('role glyphs are one source for the DOM and the map atlas (S6U-07)', () => {
  test.each(['medic', 'armed', 'leader', 'commander'] as const)(
    '%s draws the shared glyph paths',
    (role) => {
      renderWithLocale(<Icon name={role} label={role} />);
      const svg = screen.getByRole('img', { name: role });
      for (const d of ROLE_GLYPHS[role].paths) expect(svg.outerHTML).toContain(`d="${d}"`);
    },
  );
});
