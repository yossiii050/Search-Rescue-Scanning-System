// Frame-rate measurement of the C2 map (S1-12, NFR-106): drives a running C2 with scripted pan,
// zoom, rotate/tilt, and idle live playback, and reports frames per second and frame times.
// Method and how to run it on the reference workstation: docs/performance/c2-rendering.md.
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { chromium, type CDPSession, type Page } from 'playwright-core';

const { values: args } = parseArgs({
  options: {
    url: { type: 'string', default: 'http://127.0.0.1:5173' },
    fixture: { type: 'string', default: 'public/fixtures/demo.json' },
    'duration-s': { type: 'string', default: '12' },
    'warmup-s': { type: 'string', default: '8' },
    viewport: { type: 'string', default: '1920x1080' },
    headed: { type: 'boolean', default: false },
    channel: { type: 'string' },
    'chrome-path': { type: 'string' },
    'software-gl': { type: 'boolean', default: false },
    out: { type: 'string' },
    // S6U-15: the glass switch of the user menu (design §2.3) and the side panel with a selected participant.
    glass: { type: 'string', default: 'on' },
    panel: { type: 'boolean', default: false },
  },
});

const SCENARIO_MS = Number(args['duration-s']) * 1000;
const WARMUP_MS = Number(args['warmup-s']) * 1000;
const [width = 1920, height = 1080] = String(args.viewport).split('x').map(Number);
const REQUIRED_FPS = 30;
const TARGET_FPS = 60;

interface Fixture {
  snapshots: { operations: { incident: { incidentId: string }; participants: unknown[] } };
}
const fixture = JSON.parse(readFileSync(String(args.fixture), 'utf8')) as Fixture;
const incidentId = fixture.snapshots.operations.incident.incidentId;
const participantCount = fixture.snapshots.operations.participants.length;

/** What the page records: the time between consecutive animation frames. */
interface PageRecorder {
  start(): void;
  stop(): number[];
}
declare global {
  interface Window {
    __frameRecorder?: PageRecorder;
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function installRecorder(page: Page): Promise<void> {
  await page.addInitScript(() => {
    let frames: number[] = [];
    let last = 0;
    let running = false;
    const tick = (now: number) => {
      if (running) {
        if (last > 0) frames.push(now - last);
        last = now;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    window.__frameRecorder = {
      start() {
        frames = [];
        last = 0;
        running = true;
      },
      stop() {
        running = false;
        return frames;
      },
    };
  });
}

type Metrics = Record<string, number>;
async function metrics(cdp: CDPSession): Promise<Metrics> {
  const { metrics: list } = await cdp.send('Performance.getMetrics');
  return Object.fromEntries(list.map((m) => [m.name, m.value]));
}

type Driver = (page: Page, until: number) => Promise<void>;
const now = () => performance.now();

const centerX = width / 2;
const centerY = height / 2;

/** Drags the map in a circle: pan with the left button, rotate and tilt with the right one. */
const drag =
  (button: 'left' | 'right', radius: number): Driver =>
  async (page, until) => {
    await page.mouse.move(centerX, centerY);
    await page.mouse.down({ button });
    for (let step = 0; now() < until; step++) {
      const angle = step / 20;
      await page.mouse.move(centerX + Math.cos(angle) * radius, centerY + Math.sin(angle) * radius);
    }
    await page.mouse.up({ button });
  };

/** Zooms in and out around the center with the wheel. */
const zoom: Driver = async (page, until) => {
  await page.mouse.move(centerX, centerY);
  for (let step = 0; now() < until; step++) {
    await page.mouse.wheel(0, Math.floor(step / 30) % 2 === 0 ? -60 : 60);
    await sleep(16);
  }
};

const idle: Driver = async (_page, until) => {
  await sleep(Math.max(0, until - now()));
};

const SCENARIOS: readonly { name: string; description: string; drive: Driver }[] = [
  { name: 'live-idle', description: 'live playback only, camera still', drive: idle },
  { name: 'pan', description: 'drag the map in circles (left button)', drive: drag('left', 250) },
  { name: 'zoom', description: 'wheel in and out around the center', drive: zoom },
  {
    name: 'rotate-tilt',
    description: 'rotate and tilt (right button) while playback runs',
    drive: drag('right', 150),
  },
];

interface Result {
  scenario: string;
  description: string;
  frames: number;
  seconds: number;
  fpsAverage: number;
  /** Frame rate of the slowest 1 % of frames. */
  fps1PercentLow: number;
  frameMsP50: number;
  frameMsP95: number;
  frameMsMax: number;
  framesOver33ms: number;
  mainThreadMsPerFrame: number;
  scriptMsPerFrame: number;
  passRequired: boolean;
  passTarget: boolean;
}

const percentile = (sorted: readonly number[], p: number): number =>
  sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? 0;

function summarize(
  scenario: { name: string; description: string },
  frameMs: readonly number[],
  before: Metrics,
  after: Metrics,
): Result {
  const sorted = [...frameMs].sort((a, b) => a - b);
  const totalMs = frameMs.reduce((sum, ms) => sum + ms, 0);
  const frames = frameMs.length;
  const delta = (name: string) => ((after[name] ?? 0) - (before[name] ?? 0)) * 1000;
  const fpsAverage = totalMs > 0 ? (frames / totalMs) * 1000 : 0;
  const p99 = percentile(sorted, 99);
  const round = (value: number, digits = 1) => Number(value.toFixed(digits));
  return {
    scenario: scenario.name,
    description: scenario.description,
    frames,
    seconds: round(totalMs / 1000),
    fpsAverage: round(fpsAverage),
    fps1PercentLow: p99 > 0 ? round(1000 / p99) : 0,
    frameMsP50: round(percentile(sorted, 50)),
    frameMsP95: round(percentile(sorted, 95)),
    frameMsMax: round(sorted.at(-1) ?? 0),
    framesOver33ms: sorted.filter((ms) => ms > 1000 / REQUIRED_FPS + 0.5).length,
    mainThreadMsPerFrame: round(frames > 0 ? delta('TaskDuration') / frames : 0, 2),
    scriptMsPerFrame: round(frames > 0 ? delta('ScriptDuration') / frames : 0, 2),
    passRequired: fpsAverage >= REQUIRED_FPS,
    passTarget: fpsAverage >= TARGET_FPS,
  };
}

async function main(): Promise<void> {
  const browser = await chromium.launch({
    headless: !args.headed,
    ...(args.channel ? { channel: args.channel } : {}),
    ...(args['chrome-path'] ? { executablePath: args['chrome-path'] } : {}),
    args: args['software-gl']
      ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox']
      : ['--ignore-gpu-blocklist', '--enable-gpu-rasterization'],
  });
  try {
    const page = await browser.newPage({ viewport: { width, height } });
    await installRecorder(page);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));

    await page.goto(`${args.url}/incidents/${incidentId}`, { waitUntil: 'load' });
    await page.locator('canvas').first().waitFor({ timeout: 60_000 });
    // Playback, tiles, and the first frames settle before anything is measured.
    await sleep(WARMUP_MS);

    if (args.glass === 'off')
      await page.evaluate(() => (document.documentElement.dataset.glass = 'off'));
    if (args.panel) {
      // The Searchers view open and the first participant selected: the card, the dimming, and the trail.
      await page.getByRole('button', { name: 'Searchers', exact: true }).click();
      await page.getByRole('button', { name: /^Sim-01 / }).click();
      await sleep(2000);
    }

    const environment = await page.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      const info = gl?.getExtension('WEBGL_debug_renderer_info');
      return {
        browser: navigator.userAgent,
        gpu: gl && info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : 'unknown',
        devicePixelRatio: window.devicePixelRatio,
        canvases: document.querySelectorAll('canvas').length,
        glass: document.documentElement.dataset.glass ?? 'on',
        panelOpen: document.querySelector('aside') !== null,
      };
    });

    const results: Result[] = [];
    for (const scenario of SCENARIOS) {
      await page.evaluate(() => window.__frameRecorder?.start());
      const before = await metrics(cdp);
      await scenario.drive(page, now() + SCENARIO_MS);
      const after = await metrics(cdp);
      const frameMs = await page.evaluate(() => window.__frameRecorder?.stop() ?? []);
      results.push(summarize(scenario, frameMs, before, after));
      await sleep(1000);
    }

    const report = {
      measuredAt: new Date().toISOString(),
      url: String(args.url),
      participants: participantCount,
      viewport: `${width}x${height}`,
      scenarioSeconds: SCENARIO_MS / 1000,
      environment,
      pageErrors: errors,
      results,
    };
    const json = JSON.stringify(report, null, 2);
    if (args.out) writeFileSync(args.out, `${json}\n`);
    else console.log(json);
    console.error(table(results));
  } finally {
    await browser.close();
  }
}

function table(results: readonly Result[]): string {
  const rows = results.map(
    (r) =>
      `${r.scenario.padEnd(12)} avg ${String(r.fpsAverage).padStart(5)} fps  1%low ${String(r.fps1PercentLow).padStart(5)}  p95 ${String(r.frameMsP95).padStart(6)} ms  main ${String(r.mainThreadMsPerFrame).padStart(6)} ms/frame  ${r.passRequired ? (r.passTarget ? 'target' : 'required') : 'BELOW 30'}`,
  );
  return rows.join('\n');
}

await main();
