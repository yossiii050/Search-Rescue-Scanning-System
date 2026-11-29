import { act, screen } from '@testing-library/react';
import { Profiler } from 'react';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { P1, summary } from '../../test/fixture-builders';
import { renderPanels } from '../../test/render-panels';
import { participantTarget } from '../../shared/ui-state/ui-state';
import { FloatingParticipantCard, type AnchorPoint } from './floating-card';

const participants = [{ participationId: P1, summary: summary(P1, 'Searcher 01') }];
const padding = () => ({ top: 60, bottom: 0, left: 70, right: 0 });

function setup() {
  let handler: (point: AnchorPoint) => void = () => undefined;
  let commits = 0;
  const view = renderPanels(
    <Profiler id="card" onRender={() => (commits += 1)}>
      <FloatingParticipantCard
        registerAnchor={(h) => {
          handler = h;
        }}
        getChromePadding={padding}
      />
    </Profiler>,
    { participants },
  );
  return { ...view, anchor: (p: AnchorPoint) => handler(p), commits: () => commits };
}

// jsdom has no layout: the map area is 1000 x 800 for the placement arithmetic.
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get: () => 1000,
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get: () => 800,
  });
});
afterEach(() => {
  Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
  Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight');
});

describe('FloatingParticipantCard (S6U-08)', () => {
  test('is not there without a selection', () => {
    setup();
    expect(screen.queryByRole('region', { name: 'Participant card' })).toBeNull();
  });

  test('follows the marker by moving its own element, with no React render per frame (conventions §8 rule 1)', () => {
    const { uiStore, anchor, commits } = setup();
    act(() => uiStore.actions.select(participantTarget(P1)));
    const card = screen.getByRole('region', { name: 'Participant card' });
    // The wrapper that is positioned by script: a style contract, so it is read from the DOM.
    // eslint-disable-next-line testing-library/no-node-access
    const root = card.closest('[data-floating-card]') as HTMLElement;
    act(() => anchor({ x: 400, y: 300 }));
    expect(root.style.visibility).toBe('visible');
    const first = root.style.transform;
    expect(first).toMatch(/translate\(/);
    const before = commits();
    for (let i = 0; i < 60; i += 1) anchor({ x: 400 + i, y: 300 + i });
    expect(root.style.transform).not.toBe(first);
    expect(commits()).toBe(before);
  });

  test('hides when the marker is under the panel or off the screen (nothing to attach to)', () => {
    const { uiStore, anchor } = setup();
    act(() => uiStore.actions.select(participantTarget(P1)));
    const card = screen.getByRole('region', { name: 'Participant card' });
    // eslint-disable-next-line testing-library/no-node-access
    const root = card.closest('[data-floating-card]') as HTMLElement;
    act(() => anchor({ x: 400, y: 300 }));
    expect(root.style.visibility).toBe('visible');
    act(() => anchor({ x: 30, y: 300 })); // under the side panel (padding left 70)
    expect(root.style.visibility).toBe('hidden');
    act(() => anchor({ x: 4000, y: 300 }));
    expect(root.style.visibility).toBe('hidden');
  });

  test('hides when the marker has no position (nothing to attach to)', () => {
    const { uiStore, anchor } = setup();
    act(() => uiStore.actions.select(participantTarget(P1)));
    const card = screen.getByRole('region', { name: 'Participant card' });
    // eslint-disable-next-line testing-library/no-node-access
    const root = card.closest('[data-floating-card]') as HTMLElement;
    act(() => anchor({ x: 10, y: 10 }));
    act(() => anchor(undefined));
    expect(root.style.visibility).toBe('hidden');
  });
});

test('the card is hidden by its stylesheet until the map reports where the marker is, and uses motion tokens', async () => {
  const { readFileSync } = await import('node:fs');
  const { resolve } = await import('node:path');
  const css = readFileSync(
    resolve(process.cwd(), 'src/features/app-shell/floating-card.module.css'),
    'utf8',
  );
  expect(css).toMatch(/visibility:\s*hidden/);
  expect(css).toMatch(/var\(--duration-base\)/);
  expect(css).toMatch(/var\(--ease-out\)/);
});
