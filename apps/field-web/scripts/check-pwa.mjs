// Installability check of the built app (S8-01 AC 3): serves dist/ with `vite preview`, opens it in WebKit with
// an iPhone-like viewport (393 x 852), reads the served manifest, and asserts a registered, activated service
// worker that reports its version, versions its cache, and serves the app offline: after a reload, and cold (offline
// right after the first visit, with no reload, so only the install precache can serve the hashed assets).
//   npm run test:pwa -w @sar/field-web        (builds first; WebKit must be installed for playwright-core)
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { devices, webkit } from 'playwright-core';
import { preview } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
if (!existsSync(`${root}dist/index.html`)) {
  throw new Error('dist/ is missing: run `npm run build -w @sar/field-web` first');
}

const iphone = { ...devices['iPhone 15'], viewport: { width: 393, height: 852 } };
const server = await preview({ root, preview: { port: 0, host: '127.0.0.1' } });
const origin = server.resolvedUrls?.local[0]?.replace(/\/$/, '');
assert.ok(origin, 'the preview server did not report a URL');
const browser = await webkit.launch();
const results = [];
let serverClosed = false;
const check = (name, fn) =>
  fn().then(
    () => results.push(`ok   ${name}`),
    (error) => {
      results.push(`FAIL ${name}: ${error.message}`);
      process.exitCode = 1;
    },
  );

try {
  const context = await browser.newContext(iphone);
  const page = await context.newPage();
  await page.goto(origin, { waitUntil: 'load' });
  await page.getByRole('heading', { level: 1 }).waitFor();

  await check('page is Hebrew, right to left, with the iPhone install tags', async () => {
    const info = await page.evaluate(() => ({
      lang: document.documentElement.lang,
      dir: document.documentElement.dir,
      capable: document.querySelector('meta[name="apple-mobile-web-app-capable"]')?.content,
      statusBar: document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')
        ?.content,
      viewport: document.querySelector('meta[name="viewport"]')?.content,
      themeColor: document.querySelector('meta[name="theme-color"]')?.content,
      touchIcon: document.querySelector('link[rel="apple-touch-icon"]')?.href,
      manifest: document.querySelector('link[rel="manifest"]')?.href,
    }));
    assert.equal(info.lang, 'he');
    assert.equal(info.dir, 'rtl');
    assert.equal(info.capable, 'yes');
    assert.ok(info.statusBar);
    assert.match(info.viewport, /viewport-fit=cover/);
    assert.equal(info.themeColor, '#0b1117');
    assert.equal(info.manifest, `${origin}/manifest.webmanifest`);
    assert.equal(info.touchIcon, `${origin}/icons/apple-touch-icon.png`);
  });

  await check('the manifest is served and complete', async () => {
    const response = await page.request.get(`${origin}/manifest.webmanifest`);
    assert.equal(response.status(), 200);
    const manifest = await response.json();
    assert.equal(manifest.display, 'standalone');
    assert.equal(manifest.orientation, 'portrait');
    assert.ok(manifest.name && manifest.short_name);
    assert.equal(manifest.theme_color, '#0b1117');
    const sizes = manifest.icons.map((icon) => icon.sizes);
    for (const size of ['192x192', '512x512', '180x180']) assert.ok(sizes.includes(size), size);
    for (const icon of manifest.icons) {
      const served = await page.request.get(`${origin}${icon.src}`);
      assert.equal(served.status(), 200, icon.src);
      assert.equal(served.headers()['content-type'], 'image/png', icon.src);
    }
  });

  let version = '';
  await check('a service worker is registered and activated', async () => {
    const worker = await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      const registrations = await navigator.serviceWorker.getRegistrations();
      return {
        count: registrations.length,
        scope: registration.scope,
        scriptURL: registration.active?.scriptURL,
        state: registration.active?.state,
      };
    });
    assert.equal(worker.count, 1);
    assert.equal(worker.scope, `${origin}/`);
    assert.equal(worker.scriptURL, `${origin}/sw.js`);
    assert.equal(worker.state, 'activated');
  });

  await check('the worker reports the app version and names its cache by it', async () => {
    const answer = await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      const reply = await new Promise((resolve) => {
        const channel = new MessageChannel();
        channel.port1.onmessage = (event) => resolve(event.data);
        registration.active.postMessage({ type: 'GET_VERSION' }, [channel.port2]);
      });
      return { reply, caches: await caches.keys() };
    });
    assert.equal(answer.reply.type, 'VERSION');
    version = answer.reply.version;
    assert.match(version, /^\d+\.\d+\.\d+/, 'the build replaced the version token');
    assert.ok(!version.includes('__APP_VERSION__'));
    assert.deepEqual(answer.caches, [`sar-field-${version}`]);
  });

  await check(
    'a cold start offline right after the first visit works (install precache)',
    async () => {
      // Its own server and browser context: a fresh install, and the main server stays up for the next check.
      const coldServer = await preview({ root, preview: { port: 0, host: '127.0.0.1' } });
      const coldOrigin = coldServer.resolvedUrls?.local[0]?.replace(/\/$/, '');
      const coldContext = await browser.newContext(iphone);
      try {
        const coldPage = await coldContext.newPage();
        await coldPage.goto(coldOrigin, { waitUntil: 'load' });
        await coldPage.evaluate(async () => {
          const registration = await navigator.serviceWorker.ready;
          if (registration.active?.state !== 'activated')
            await new Promise((resolve) =>
              registration.active?.addEventListener('statechange', resolve, { once: true }),
            );
        });
        const cached = await coldPage.evaluate(async () => {
          const keys = await caches.keys();
          const cache = await caches.open(keys[0]);
          return (await cache.keys()).map((request) => new URL(request.url).pathname);
        });
        assert.ok(
          cached.some((path) => /^\/assets\/.+\.js$/.test(path)),
          `the hashed JS is precached: ${cached.join(', ')}`,
        );
        await coldServer.close();
        await coldPage.goto(`${coldOrigin}/field`, { waitUntil: 'load' });
        await coldPage.getByRole('heading', { level: 1 }).waitFor({ timeout: 10_000 });
      } finally {
        await coldContext.close();
        await coldServer.close().catch(() => undefined);
      }
    },
  );

  await check('the app is served again from the cache while offline', async () => {
    await page.reload({ waitUntil: 'load' }); // the worker now controls the page
    await page.evaluate(() => navigator.serviceWorker.ready);
    // The server goes away (context.setOffline is unreliable with service workers in WebKit).
    await server.close();
    serverClosed = true;
    await page.goto(`${origin}/field`, { waitUntil: 'load' });
    await page.getByRole('heading', { level: 1 }).waitFor({ timeout: 10_000 });
  });
} finally {
  console.log(results.join('\n'));
  await browser.close();
  if (!serverClosed) await server.close();
}
if (process.exitCode) console.error('PWA check failed.');
else console.log(`PWA check passed (${results.length} checks, ${origin}).`);
