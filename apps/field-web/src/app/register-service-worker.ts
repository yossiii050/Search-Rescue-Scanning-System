/** The service worker file (public/sw.js); the build writes the app version into it. */
const SERVICE_WORKER_URL = '/sw.js';

/** Asks a worker which app version it runs (the `GET_VERSION` message of public/sw.js). */
export function requestWorkerVersion(worker: ServiceWorker, timeoutMs = 2000): Promise<string> {
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => reject(new Error('service worker did not answer')), timeoutMs);
    channel.port1.onmessage = (event: MessageEvent<{ type?: string; version?: string }>) => {
      clearTimeout(timer);
      if (event.data.type === 'VERSION' && typeof event.data.version === 'string') {
        resolve(event.data.version);
      } else reject(new Error('unexpected service worker answer'));
    };
    worker.postMessage({ type: 'GET_VERSION' }, [channel.port2]);
  });
}

/**
 * Registers the service worker (production builds only: the dev server must never be cached). When the
 * active worker runs another version than this page, or when the page comes back to the foreground, the
 * browser is asked to check for a new worker (spike lesson: the phone must not keep an old app).
 */
export async function registerServiceWorker(
  appVersion: string,
  options: { production?: boolean } = {},
): Promise<ServiceWorkerRegistration | undefined> {
  const production = options.production ?? import.meta.env.PROD;
  if (!production || !('serviceWorker' in navigator)) return undefined;
  try {
    const registration = await navigator.serviceWorker.register(SERVICE_WORKER_URL);
    const active = (await navigator.serviceWorker.ready).active;
    if (active) {
      const running = await requestWorkerVersion(active).catch(() => undefined);
      if (running !== undefined && running !== appVersion) void registration.update();
    }
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void registration.update();
    });
    return registration;
  } catch {
    return undefined; // the app works without the worker; it is just not installable or offline-capable
  }
}
