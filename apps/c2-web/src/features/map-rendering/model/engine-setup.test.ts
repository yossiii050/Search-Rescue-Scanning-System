import { beforeEach, describe, expect, test, vi } from 'vitest';

const engine = vi.hoisted(() => ({
  status: 'unavailable',
  setWorkerUrl: vi.fn(),
  setRTLTextPlugin: vi.fn((): Promise<void> => Promise.resolve()),
}));
vi.mock('maplibre-gl', () => ({
  getRTLTextPluginStatus: () => engine.status,
  setWorkerUrl: engine.setWorkerUrl,
  setRTLTextPlugin: engine.setRTLTextPlugin,
}));

beforeEach(() => {
  vi.resetModules();
  engine.setWorkerUrl.mockClear();
  engine.setRTLTextPlugin.mockClear();
  engine.status = 'unavailable';
});

async function load() {
  return (await import('./engine-setup')).prepareEngine;
}

describe('prepareEngine', () => {
  test('gives the engine its worker and the RTL text plugin, once', async () => {
    const prepareEngine = await load();
    prepareEngine();
    prepareEngine();
    expect(engine.setWorkerUrl).toHaveBeenCalledTimes(1);
    expect(engine.setWorkerUrl).toHaveBeenCalledWith(expect.any(String));
    expect(engine.setRTLTextPlugin).toHaveBeenCalledTimes(1);
    expect(engine.setRTLTextPlugin).toHaveBeenCalledWith(expect.any(String), true);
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
