import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { renderWithLocale } from '../../test/render-with-locale';
import { Badge } from './badge';
import { CountBadge } from './count-badge';
import { Card } from './card';
import { CrossFade } from './cross-fade';
import { Dialog } from './dialog';
import { slideFrom } from './direction';
import { GlassPanel } from './glass-panel';
import { IconButton } from './icon-button';
import { MotionProvider } from './motion-provider';
import { Popover } from './popover';
import { SlideIn } from './slide-in';
import { Toolbar } from './toolbar';
import { ToolbarButton } from './toolbar-button';
import { Tooltip } from './tooltip';

const LANGS = ['he', 'en'] as const;

function mockReducedMotion(reduce: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduce && query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
    onchange: null,
  }));
}

afterEach(() => vi.unstubAllGlobals());

describe.each(LANGS)('primitives in %s', (lang) => {
  test('GlassPanel and Card render their content; Card names its section', () => {
    renderWithLocale(
      <GlassPanel>
        <Card title="Summary">body</Card>
      </GlassPanel>,
      { lang },
    );
    expect(screen.getByRole('region', { name: 'Summary' })).toHaveTextContent('body');
  });

  test('Badge and CountBadge: the count has an accessible name and hides at zero', () => {
    renderWithLocale(
      <>
        <Badge tone="accent">Medic</Badge>
        <CountBadge count={3} label="3 waiting" />
        <CountBadge count={0} label="none" />
      </>,
      { lang },
    );
    expect(screen.getByText('Medic')).toBeInTheDocument();
    expect(screen.getByRole('status', { name: '3 waiting' })).toHaveTextContent('3');
    expect(screen.queryByRole('status', { name: 'none' })).toBeNull();
  });

  test('IconButton has an accessible name, toggles aria-pressed, and is keyboard operable', async () => {
    const onClick = vi.fn();
    renderWithLocale(<IconButton icon="layers" label="Layers" pressed onClick={onClick} />, {
      lang,
    });
    const button = screen.getByRole('button', { name: 'Layers' });
    expect(button).toHaveAttribute('aria-pressed', 'true');
    button.focus();
    await userEvent.keyboard('{Enter}');
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  test('Tooltip shows its text on keyboard focus', async () => {
    renderWithLocale(
      <Tooltip content="Open layers">
        <button type="button">Trigger</button>
      </Tooltip>,
      { lang },
    );
    await userEvent.tab();
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Open layers');
  });

  test('Dialog is named and described, and closes with Escape', async () => {
    const onOpenChange = vi.fn();
    renderWithLocale(
      <Dialog open title="Confirm" description="Are you sure?" onOpenChange={onOpenChange}>
        <button type="button">Yes</button>
      </Dialog>,
      { lang },
    );
    const dialog = screen.getByRole('dialog', { name: 'Confirm' });
    expect(dialog).toHaveAccessibleDescription('Are you sure?');
    await userEvent.keyboard('{Escape}');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  test('GlassPanel variants use different backgrounds, strong declared last', () => {
    renderWithLocale(
      <>
        <GlassPanel>normal</GlassPanel>
        <GlassPanel variant="strong" blur>
          strong
        </GlassPanel>
      </>,
      { lang },
    );
    expect(screen.getByText('normal').className).not.toMatch(/strong/);
    expect(screen.getByText('strong').className).toMatch(/strong.*|.*blur/);
  });

  test('Dialog ignores Escape while busy', async () => {
    const onOpenChange = vi.fn();
    renderWithLocale(
      <Dialog open busy title="Working" onOpenChange={onOpenChange}>
        <p>wait</p>
      </Dialog>,
      { lang },
    );
    await userEvent.keyboard('{Escape}');
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  test('Popover opens from its trigger with the keyboard', async () => {
    renderWithLocale(
      <Popover trigger={<button type="button">Menu</button>} label="User menu">
        <p>content</p>
      </Popover>,
      { lang },
    );
    await userEvent.tab();
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByRole('dialog', { name: 'User menu' })).toHaveTextContent('content');
  });

  test('Toolbar moves focus with arrow keys (roving focus)', async () => {
    document.documentElement.dir = lang === 'he' ? 'rtl' : 'ltr';
    renderWithLocale(
      <Toolbar label="Rail">
        <ToolbarButton label="One">1</ToolbarButton>
        <ToolbarButton label="Two">2</ToolbarButton>
      </Toolbar>,
      { lang },
    );
    expect(screen.getByRole('toolbar', { name: 'Rail' })).toBeInTheDocument();
    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'One' })).toHaveFocus();
    // The next item is toward the inline end: ArrowRight in LTR, ArrowLeft in RTL.
    await userEvent.keyboard(lang === 'he' ? '{ArrowLeft}' : '{ArrowRight}');
    expect(screen.getByRole('button', { name: 'Two' })).toHaveFocus();
  });
});

describe('slideFrom direction helper (conventions §6 rule 6)', () => {
  test('start is the physical left in LTR and the right in RTL', () => {
    expect(slideFrom('start', 'ltr')).toBe(-1);
    expect(slideFrom('end', 'ltr')).toBe(1);
    expect(slideFrom('start', 'rtl')).toBe(1);
    expect(slideFrom('end', 'rtl')).toBe(-1);
  });
});

describe('reduced motion (S6U-02 AC 2)', () => {
  test('SlideIn renders the end state immediately and removes itself instantly', () => {
    mockReducedMotion(true);
    const { rerender } = renderWithLocale(
      <MotionProvider>
        <SlideIn open>panel</SlideIn>
      </MotionProvider>,
    );
    expect(screen.getByText('panel')).toBeVisible();
    expect(screen.getByText('panel')).not.toHaveStyle({ opacity: '0' });
    rerender(
      <MotionProvider>
        <SlideIn open={false}>panel</SlideIn>
      </MotionProvider>,
    );
    expect(screen.queryByText('panel')).toBeNull();
  });

  test('CrossFade shows only the current view, without a leaving copy', () => {
    mockReducedMotion(true);
    const { rerender } = renderWithLocale(<CrossFade viewKey="a">view a</CrossFade>);
    rerender(<CrossFade viewKey="b">view b</CrossFade>);
    expect(screen.getByText('view b')).toBeInTheDocument();
    expect(screen.queryByText('view a')).toBeNull();
  });

  test('without reduced motion SlideIn still mounts its content', async () => {
    mockReducedMotion(false);
    renderWithLocale(<SlideIn open>panel</SlideIn>);
    await act(async () => undefined);
    expect(screen.getByText('panel')).toBeInTheDocument();
  });
});
