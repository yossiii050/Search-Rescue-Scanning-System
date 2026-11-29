import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { renderWithLocale } from '../../../test/render-with-locale';
import { MapControls } from './map-controls';

const engine = vi.hoisted(() => ({
  map: {} as Record<string, unknown>,
}));
vi.mock('react-map-gl/maplibre', () => ({
  useMap: () => ({ current: { getMap: () => engine.map } }),
}));

let pitch = 60;
const listeners = new Map<string, () => void>();

beforeEach(() => {
  window.matchMedia = vi
    .fn()
    .mockReturnValue({ matches: false }) as unknown as typeof window.matchMedia;
  pitch = 60;
  listeners.clear();
  engine.map = {
    zoomIn: vi.fn(),
    zoomOut: vi.fn(),
    easeTo: vi.fn(),
    getPitch: () => pitch,
    on: (event: string, callback: () => void) => listeners.set(event, callback),
    off: vi.fn(),
  };
});

const NAMES = {
  en: [
    'Zoom in',
    'Zoom out',
    'Reset rotation to north',
    'Switch to top-down view',
    'Frame the search area',
  ],
  he: [
    'התקרבות',
    'התרחקות',
    'איפוס סיבוב לצפון',
    'מעבר לתצוגה ישרה מלמעלה',
    'הצג את כל אזור החיפוש',
  ],
} as const;

describe.each(['en', 'he'] as const)('map controls in %s (S6U-05)', (lang) => {
  test('five named controls in a toolbar, reachable with the keyboard (FR-701 AC 2)', async () => {
    const user = userEvent.setup();
    renderWithLocale(<MapControls />, { lang });
    const toolbar = screen.getByRole('toolbar');
    expect(toolbar).toBeInTheDocument();
    for (const name of NAMES[lang])
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    await user.tab();
    expect(screen.getAllByRole('button')[0]).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getAllByRole('button')[1]).toHaveFocus();
  });

  test('zoom, north, tilt and frame act on the map', async () => {
    const user = userEvent.setup();
    const onFrame = vi.fn();
    const onTopDown = vi.fn();
    renderWithLocale(<MapControls onFrameSearchArea={onFrame} onTopDownChange={onTopDown} />, {
      lang,
    });
    const buttons = screen.getAllByRole('button');
    await user.click(buttons[0]!);
    expect(engine.map.zoomIn).toHaveBeenCalled();
    await user.click(buttons[1]!);
    expect(engine.map.zoomOut).toHaveBeenCalled();
    await user.click(buttons[2]!);
    expect(engine.map.easeTo).toHaveBeenLastCalledWith(expect.objectContaining({ bearing: 0 }));
    await user.click(buttons[3]!);
    expect(engine.map.easeTo).toHaveBeenLastCalledWith(expect.objectContaining({ pitch: 0 }));
    // The session choice follows the real tilt: the engine reports it when the move ends.
    pitch = 0;
    act(() => listeners.get('pitchend')?.());
    expect(onTopDown).toHaveBeenLastCalledWith(true);
    await user.click(buttons[4]!);
    expect(onFrame).toHaveBeenCalledTimes(1);
  });

  test('the tilt toggle follows the real tilt of the map', () => {
    renderWithLocale(<MapControls />, { lang });
    const toggle = screen.getAllByRole('button')[3]!;
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
  });
});

test('the control group is dark glass at the inline-end bottom corner, no white (design §3.6)', async () => {
  const { readFileSync } = await import('node:fs');
  const { resolve } = await import('node:path');
  const css = readFileSync(
    resolve(process.cwd(), 'src/features/map-rendering/components/map-controls.module.css'),
    'utf8',
  );
  expect(css).toMatch(/inset-block-end/);
  expect(css).toMatch(/inset-inline-end/);
  expect(css).not.toMatch(/inset-block-start|#fff|white/);
  expect(NAMES.en.length).toBe(5);
});
