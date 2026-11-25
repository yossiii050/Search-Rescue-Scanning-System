import { beforeEach, describe, expect, test, vi } from 'vitest';

const engine = vi.hoisted(() => ({
  status: 'unavailable',
  setRTLTextPlugin: vi.fn((): Promise<void> => Promise.resolve()),
}));
vi.mock('maplibre-gl', () => ({
  getRTLTextPluginStatus: () => engine.status,
  setRTLTextPlugin: engine.setRTLTextPlugin,
}));

beforeEach(() => {
  vi.resetModules();
  engine.setRTLTextPlugin.mockClear();
  engine.status = 'unavailable';
});

async function load() {
  return (await import('./engine-setup')).prepareEngine;
}

describe('prepareEngine', () => {
  test('registers the RTL text plugin, once', async () => {
    const prepareEngine = await load();
    prepareEngine();
    prepareEngine();
    expect(engine.setRTLTextPlugin).toHaveBeenCalledTimes(1);
    expect(engine.setRTLTextPlugin).toHaveBeenCalledWith('/rtl-text-plugin.js', true);
  });

  test('does not register the plugin again when it is already there', async () => {
    engine.status = 'loaded';
    (await load())();
    expect(engine.setRTLTextPlugin).not.toHaveBeenCalled();
  });

  test('a plugin that fails to load is reported, not swallowed', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    engine.setRTLTextPlugin.mockRejectedValueOnce(new Error('404'));
    (await load())();
    await vi.waitFor(() => expect(error).toHaveBeenCalled());
    error.mockRestore();
  });
});
