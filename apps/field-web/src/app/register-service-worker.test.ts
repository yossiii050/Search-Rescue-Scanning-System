import { afterEach, describe, expect, test, vi } from 'vitest';
import { registerServiceWorker, requestWorkerVersion } from './register-service-worker';

/** A worker that answers GET_VERSION on the reply port like public/sw.js. */
function fakeWorker(version: string | undefined): ServiceWorker {
  return {
    postMessage: (message: { type: string }, transfer: MessagePort[]) => {
      if (message.type === 'GET_VERSION' && version !== undefined) {
        transfer[0]?.postMessage({ type: 'VERSION', version });
      }
    },
  } as unknown as ServiceWorker;
}

function stubServiceWorker(worker: ServiceWorker | undefined) {
  const registration = { update: vi.fn(() => Promise.resolve()) };
  const register = vi.fn(() => Promise.resolve(registration));
  Object.defineProperty(globalThis.navigator, 'serviceWorker', {
    configurable: true,
    value: { register, ready: Promise.resolve({ active: worker }) },
  });
  return { register, registration };
}

afterEach(() => {
  Reflect.deleteProperty(globalThis.navigator, 'serviceWorker');
});

describe('requestWorkerVersion', () => {
  test('reads the version the worker reports', async () => {
    await expect(requestWorkerVersion(fakeWorker('1.2.3+abc'))).resolves.toBe('1.2.3+abc');
  });

  test('rejects when the worker does not answer', async () => {
    await expect(requestWorkerVersion(fakeWorker(undefined), 20)).rejects.toThrow('did not answer');
  });
});

describe('registerServiceWorker', () => {
  test('registers /sw.js in a production build', async () => {
    const { register } = stubServiceWorker(fakeWorker('1.0.0'));
    await registerServiceWorker('1.0.0', { production: true });
    expect(register).toHaveBeenCalledWith('/sw.js');
  });

  test('does not register in development', async () => {
    const { register } = stubServiceWorker(fakeWorker('1.0.0'));
    await expect(registerServiceWorker('1.0.0', { production: false })).resolves.toBeUndefined();
    expect(register).not.toHaveBeenCalled();
  });

  test('asks for an update when the running worker has another version', async () => {
    const { registration } = stubServiceWorker(fakeWorker('0.9.0'));
    await registerServiceWorker('1.0.0', { production: true });
    expect(registration.update).toHaveBeenCalledTimes(1);
  });

  test('does not ask for an update when the versions match', async () => {
    const { registration } = stubServiceWorker(fakeWorker('1.0.0'));
    await registerServiceWorker('1.0.0', { production: true });
    expect(registration.update).not.toHaveBeenCalled();
  });

  test('does nothing where service workers do not exist', async () => {
    await expect(registerServiceWorker('1.0.0', { production: true })).resolves.toBeUndefined();
  });

  test('a failing registration does not break the app', async () => {
    const { register } = stubServiceWorker(fakeWorker('1.0.0'));
    register.mockRejectedValueOnce(new Error('insecure context'));
    await expect(registerServiceWorker('1.0.0', { production: true })).resolves.toBeUndefined();
  });
});
