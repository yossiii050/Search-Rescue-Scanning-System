// End-to-end coverage update latency measurement (S3-18, NFR-105):
// Opens the real C2 incident screen against the live stack with 50 simulated searchers,
// computes the server-clock offset per ICD-002 §2.1, matches each report's server receive
// timestamp (`receivedAt`, observed on `participant.positions.v1`) to the first
// `coverage.updated.v1` message whose upserted item `toTime` covers that report (with updated
// geometry and `stats.searchArea.coveredPct`), and measures time to the next animation frame
// (`requestAnimationFrame`) that renders the updated coverage layer and coverage % panel.
// Method and results: docs/performance/coverage-latency.md.
//
// A live C2 signs in through Keycloak: pass `--username` and set SAR_C2_PASSWORD (development realm users only).
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';

const { values: args } = parseArgs({
  options: {
    url: { type: 'string', default: 'http://localhost:5173' },
    'incident-id': { type: 'string' },
    'duration-s': { type: 'string', default: '180' },
    'warmup-s': { type: 'string', default: '25' },
    viewport: { type: 'string', default: '1920x1080' },
    headed: { type: 'boolean', default: false },
    channel: { type: 'string', default: 'chrome' },
    'chrome-path': { type: 'string' },
    'software-gl': { type: 'boolean', default: false },
    username: { type: 'string' },
    out: { type: 'string' },
  },
});

const DURATION_MS = Number(args['duration-s']) * 1000;
const WARMUP_MS = Number(args['warmup-s']) * 1000;
const REQUIRED_P95_MS = 5000;
const [width = 1920, height = 1080] = String(args.viewport).split('x').map(Number);

function resolveIncidentId(): string {
  if (args['incident-id']) return args['incident-id'];
  const statePath = new URL('../../../tools/demo/.last-run.json', import.meta.url);
  const last = JSON.parse(readFileSync(statePath, 'utf8')) as { incidentId?: string };
  if (!last.incidentId) {
    throw new Error('No --incident-id provided and tools/demo/.last-run.json has no incidentId.');
  }
  return last.incidentId;
}

interface CoverageLatencySample {
  participationId: string;
  deviceTimeMs: number;
  receivedAtMs: number;
  msgTimeMs: number;
  wsArrivalServerMs: number;
  displayedAtServerMs: number;
  receiveToEventMs: number;
  eventToWsMs: number;
  wsToRafMs: number;
  totalLatencyMs: number;
}

interface CoverageLatencyRecorderSnapshot {
  initialOffsetMs: number;
  finalOffsetMs: number;
  positionMessagesReceived: number;
  coverageMessagesReceived: number;
  gapsMessagesReceived: number;
  resyncCount: number;
  firstCoveredPct: number | null;
  lastCoveredPct: number | null;
  lastLowAccuracySharePct: number | null;
  samples: CoverageLatencySample[];
}

declare global {
  interface Window {
    __coverageLatencyRecorder?: {
      reset(): void;
      read(): CoverageLatencyRecorderSnapshot;
    };
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const percentile = (sorted: readonly number[], p: number): number =>
  sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? 0;

interface Distribution {
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  minMs: number;
  meanMs: number;
}

function summarizeSeries(values: readonly number[]): Distribution {
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const round = (v: number) => Math.round(v);
  return {
    p50Ms: round(percentile(sorted, 50)),
    p95Ms: round(percentile(sorted, 95)),
    p99Ms: round(percentile(sorted, 99)),
    maxMs: round(sorted.at(-1) ?? 0),
    minMs: round(sorted[0] ?? 0),
    meanMs: sorted.length > 0 ? Number((sum / sorted.length).toFixed(1)) : 0,
  };
}

async function main(): Promise<void> {
  const incidentId = resolveIncidentId();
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
    await page.addInitScript(() => {
      const samples: CoverageLatencySample[] = [];
      let initialOffsetMs = 0;
      let offsetMs = 0;
      let positionMessagesReceived = 0;
      let coverageMessagesReceived = 0;
      let gapsMessagesReceived = 0;
      let resyncCount = 0;
      let firstCoveredPct: number | null = null;
      let lastCoveredPct: number | null = null;
      let lastLowAccuracySharePct: number | null = null;
      let recording = false;

      // Per-participation pending reports observed on participant.positions.v1, waiting to be
      // reflected in a coverage.updated.v1 message.
      const pendingReports = new Map<string, { deviceTimeMs: number; receivedAtMs: number }[]>();
      // Latest toTime already covered per participation, to avoid double-matching old reports.
      const lastCoveredToTime = new Map<string, number>();

      const pendingDisplay: {
        participationId: string;
        deviceTimeMs: number;
        receivedAtMs: number;
        msgTimeMs: number;
        wsArrivalServerMs: number;
      }[] = [];
      let rafScheduled = false;

      const scheduleDisplay = () => {
        if (rafScheduled || pendingDisplay.length === 0) return;
        rafScheduled = true;
        requestAnimationFrame(() => {
          rafScheduled = false;
          const serverNow = Date.now() + offsetMs;
          const batch = pendingDisplay.splice(0, pendingDisplay.length);
          for (const info of batch) {
            samples.push({
              participationId: info.participationId,
              deviceTimeMs: info.deviceTimeMs,
              receivedAtMs: info.receivedAtMs,
              msgTimeMs: info.msgTimeMs,
              wsArrivalServerMs: info.wsArrivalServerMs,
              displayedAtServerMs: serverNow,
              receiveToEventMs: Math.max(0, info.msgTimeMs - info.receivedAtMs),
              eventToWsMs: Math.max(0, info.wsArrivalServerMs - info.msgTimeMs),
              wsToRafMs: Math.max(0, serverNow - info.wsArrivalServerMs),
              totalLatencyMs: Math.max(0, serverNow - info.receivedAtMs),
            });
          }
        });
      };

      const OrigWebSocket = window.WebSocket;
      const RECORD_SEPARATOR = '\u001e';
      const WrappedWebSocket = function (
        this: WebSocket,
        url: string | URL,
        protocols?: string | string[],
      ) {
        const ws =
          protocols === undefined ? new OrigWebSocket(url) : new OrigWebSocket(url, protocols);
        const pendingCalls = new Map<string, number>();
        const origSend = ws.send.bind(ws);
        ws.send = (data: string | ArrayBufferLike | Blob | ArrayBufferView) => {
          if (typeof data === 'string') {
            for (const frame of data.split(RECORD_SEPARATOR)) {
              if (!frame) continue;
              try {
                const msg = JSON.parse(frame) as {
                  type?: number;
                  target?: string;
                  invocationId?: string;
                };
                if (
                  msg.type === 1 &&
                  msg.target === 'subscribeIncident' &&
                  typeof msg.invocationId === 'string'
                ) {
                  pendingCalls.set(msg.invocationId, Date.now());
                }
              } catch {
                // ignore non-JSON frames
              }
            }
          }
          origSend(data);
        };

        ws.addEventListener('message', (event: MessageEvent) => {
          if (typeof event.data !== 'string') return;
          const now = Date.now();
          for (const frame of event.data.split(RECORD_SEPARATOR)) {
            if (!frame) continue;
            try {
              const msg = JSON.parse(frame) as {
                type?: number;
                invocationId?: string;
                result?: { serverTime?: string };
                target?: string;
                arguments?: unknown[];
              };
              if (
                msg.type === 3 &&
                typeof msg.invocationId === 'string' &&
                pendingCalls.has(msg.invocationId)
              ) {
                const tStart = pendingCalls.get(msg.invocationId) ?? now;
                pendingCalls.delete(msg.invocationId);
                const serverTime = msg.result?.serverTime;
                if (typeof serverTime === 'string') {
                  const serverMs = Date.parse(serverTime);
                  if (!Number.isNaN(serverMs)) {
                    offsetMs = Math.round(serverMs - (tStart + now) / 2);
                    initialOffsetMs = offsetMs;
                  }
                }
              } else if (
                msg.type === 1 &&
                msg.target === 'onMessage' &&
                Array.isArray(msg.arguments)
              ) {
                const live = msg.arguments[0] as {
                  type?: string;
                  time?: string;
                  data?: {
                    items?: {
                      participationId?: string;
                      deviceTime?: string;
                      receivedAt?: string;
                    }[];
                    upserted?: {
                      participationId?: string;
                      toTime?: string;
                    }[];
                    stats?: {
                      searchArea?: {
                        coveredPct?: number;
                        lowAccuracySharePct?: number;
                      };
                    };
                  };
                };

                if (live && typeof live.time === 'string') {
                  const msgMs = Date.parse(live.time);
                  if (!Number.isNaN(msgMs) && msgMs > now + offsetMs) {
                    offsetMs = Math.round(msgMs - now);
                  }
                }

                if (live?.type === 'stream.resync-required.v1') {
                  if (recording) resyncCount += 1;
                } else if (live?.type === 'coverage.gaps.v1') {
                  if (recording) gapsMessagesReceived += 1;
                } else if (
                  live?.type === 'participant.positions.v1' &&
                  Array.isArray(live.data?.items)
                ) {
                  if (recording) positionMessagesReceived += 1;
                  for (const item of live.data.items) {
                    if (
                      typeof item.participationId !== 'string' ||
                      typeof item.deviceTime !== 'string' ||
                      typeof item.receivedAt !== 'string'
                    ) {
                      continue;
                    }
                    const devMs = Date.parse(item.deviceTime);
                    const recMs = Date.parse(item.receivedAt);
                    if (Number.isNaN(devMs) || Number.isNaN(recMs)) continue;
                    const alreadyCovered = lastCoveredToTime.get(item.participationId);
                    if (alreadyCovered !== undefined && devMs <= alreadyCovered) continue;
                    let list = pendingReports.get(item.participationId);
                    if (!list) {
                      list = [];
                      pendingReports.set(item.participationId, list);
                    }
                    if (!list.some((r) => r.deviceTimeMs === devMs)) {
                      list.push({ deviceTimeMs: devMs, receivedAtMs: recMs });
                      if (list.length > 64) list.shift();
                    }
                  }
                } else if (
                  live?.type === 'coverage.updated.v1' &&
                  Array.isArray(live.data?.upserted)
                ) {
                  if (recording) coverageMessagesReceived += 1;
                  const coveredPct = live.data.stats?.searchArea?.coveredPct;
                  const lowAccPct = live.data.stats?.searchArea?.lowAccuracySharePct;
                  if (recording && typeof coveredPct === 'number') {
                    if (firstCoveredPct === null) firstCoveredPct = coveredPct;
                    lastCoveredPct = coveredPct;
                  }
                  if (recording && typeof lowAccPct === 'number') {
                    lastLowAccuracySharePct = lowAccPct;
                  }

                  const msgTimeMs = typeof live.time === 'string' ? Date.parse(live.time) : now;
                  const wsArrivalServerMs = now + offsetMs;

                  // Take the highest toTime per participation in this coverage message.
                  const maxToTimeByParticipation = new Map<string, number>();
                  for (const item of live.data.upserted) {
                    if (typeof item.participationId !== 'string' || typeof item.toTime !== 'string')
                      continue;
                    const toMs = Date.parse(item.toTime);
                    if (Number.isNaN(toMs)) continue;
                    const prev = maxToTimeByParticipation.get(item.participationId);
                    if (prev === undefined || toMs > prev) {
                      maxToTimeByParticipation.set(item.participationId, toMs);
                    }
                  }

                  for (const [participationId, toMs] of maxToTimeByParticipation) {
                    const prevCovered = lastCoveredToTime.get(participationId);
                    if (prevCovered === undefined || toMs > prevCovered) {
                      lastCoveredToTime.set(participationId, toMs);
                    }
                    const list = pendingReports.get(participationId);
                    if (!list || list.length === 0) continue;
                    const remaining: { deviceTimeMs: number; receivedAtMs: number }[] = [];
                    for (const report of list) {
                      if (report.deviceTimeMs <= toMs) {
                        if (recording) {
                          pendingDisplay.push({
                            participationId,
                            deviceTimeMs: report.deviceTimeMs,
                            receivedAtMs: report.receivedAtMs,
                            msgTimeMs: Number.isNaN(msgTimeMs) ? report.receivedAtMs : msgTimeMs,
                            wsArrivalServerMs,
                          });
                        }
                      } else {
                        remaining.push(report);
                      }
                    }
                    if (remaining.length > 0) pendingReports.set(participationId, remaining);
                    else pendingReports.delete(participationId);
                  }

                  if (recording) scheduleDisplay();
                }
              }
            } catch {
              // ignore malformed frame
            }
          }
        });
        return ws;
      } as unknown as typeof WebSocket;

      WrappedWebSocket.prototype = OrigWebSocket.prototype;
      Object.assign(WrappedWebSocket, OrigWebSocket);
      window.WebSocket = WrappedWebSocket;

      window.__coverageLatencyRecorder = {
        reset() {
          samples.length = 0;
          positionMessagesReceived = 0;
          coverageMessagesReceived = 0;
          gapsMessagesReceived = 0;
          resyncCount = 0;
          firstCoveredPct = null;
          lastCoveredPct = null;
          lastLowAccuracySharePct = null;
          pendingReports.clear();
          pendingDisplay.length = 0;
          recording = true;
        },
        read() {
          recording = false;
          return {
            initialOffsetMs,
            finalOffsetMs: offsetMs,
            positionMessagesReceived,
            coverageMessagesReceived,
            gapsMessagesReceived,
            resyncCount,
            firstCoveredPct,
            lastCoveredPct,
            lastLowAccuracySharePct,
            samples: [...samples],
          };
        },
      };
    });

    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));

    await page.goto(`${args.url}/incidents/${incidentId}`, { waitUntil: 'load' });
    if (args.username) {
      const password = process.env.SAR_C2_PASSWORD;
      if (!password) throw new Error('--username needs the password in SAR_C2_PASSWORD.');
      await page.locator('#username').fill(args.username);
      await page.locator('#password').fill(password);
      await page.locator('#kc-login').click();
    }
    await page.locator('canvas').first().waitFor({ timeout: 60_000 });
    await sleep(WARMUP_MS);

    await page.evaluate(() => window.__coverageLatencyRecorder?.reset());
    await sleep(DURATION_MS);

    const snapshot = await page.evaluate(() => window.__coverageLatencyRecorder?.read());
    if (!snapshot) throw new Error('Coverage latency recorder was not initialized in page.');

    const domCoverageSummary = await page.evaluate(() => {
      const dds = [...document.querySelectorAll('dl dd')].map((el) => el.textContent?.trim() ?? '');
      return dds.filter(Boolean);
    });

    const environment = await page.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      const info = gl?.getExtension('WEBGL_debug_renderer_info');
      return {
        browser: navigator.userAgent,
        gpu: gl && info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : 'unknown',
        devicePixelRatio: window.devicePixelRatio,
        canvases: document.querySelectorAll('canvas').length,
      };
    });

    const uniqueParticipants = new Set(snapshot.samples.map((s) => s.participationId)).size;
    const totalLatency = summarizeSeries(snapshot.samples.map((s) => s.totalLatencyMs));
    const receiveToEvent = summarizeSeries(snapshot.samples.map((s) => s.receiveToEventMs));
    const eventToWebSocket = summarizeSeries(snapshot.samples.map((s) => s.eventToWsMs));
    const webSocketToAnimationFrame = summarizeSeries(snapshot.samples.map((s) => s.wsToRafMs));

    const report = {
      measuredAt: new Date().toISOString(),
      url: String(args.url),
      incidentId,
      warmupSeconds: WARMUP_MS / 1000,
      measurementSeconds: DURATION_MS / 1000,
      viewport: `${width}x${height}`,
      environment,
      serverClockOffset: {
        initialOffsetMs: snapshot.initialOffsetMs,
        finalOffsetMs: snapshot.finalOffsetMs,
      },
      sampleCount: snapshot.samples.length,
      positionMessagesReceived: snapshot.positionMessagesReceived,
      coverageMessagesReceived: snapshot.coverageMessagesReceived,
      gapsMessagesReceived: snapshot.gapsMessagesReceived,
      uniqueParticipantsObserved: uniqueParticipants,
      coveragePctRange: {
        first: snapshot.firstCoveredPct,
        last: snapshot.lastCoveredPct,
        lastLowAccuracySharePct: snapshot.lastLowAccuracySharePct,
      },
      domCoverageSummary,
      resyncCount: snapshot.resyncCount,
      pageErrors,
      requiredP95Ms: REQUIRED_P95_MS,
      passNfr105: totalLatency.p95Ms <= REQUIRED_P95_MS && snapshot.samples.length > 0,
      latency: {
        totalReceiveToDisplay: totalLatency,
        breakdown: {
          receiveToCoverageEvent: receiveToEvent,
          coverageEventToWebSocket: eventToWebSocket,
          webSocketToAnimationFrame,
        },
      },
    };

    const json = JSON.stringify(report, null, 2);
    if (args.out) writeFileSync(args.out, `${json}\n`);
    else console.log(json);

    console.error(
      [
        `Coverage latency | ${snapshot.samples.length} matched reports (${snapshot.coverageMessagesReceived} coverage.updated, ${uniqueParticipants} participants, ${DURATION_MS / 1000}s)`,
        `  Coverage %: ${snapshot.firstCoveredPct?.toFixed(2) ?? 'n/a'}% -> ${snapshot.lastCoveredPct?.toFixed(2) ?? 'n/a'}% (DOM: ${domCoverageSummary.join(', ') || 'none'})`,
        `  Total (receivedAt -> C2 rAF):  p50 ${String(totalLatency.p50Ms).padStart(4)} ms  p95 ${String(totalLatency.p95Ms).padStart(4)} ms  p99 ${String(totalLatency.p99Ms).padStart(4)} ms  max ${String(totalLatency.maxMs).padStart(4)} ms  [${report.passNfr105 ? 'PASS (p95 <= 5000 ms)' : 'FAIL'}]`,
        `  1. Receive -> Coverage event:  p50 ${String(receiveToEvent.p50Ms).padStart(4)} ms  p95 ${String(receiveToEvent.p95Ms).padStart(4)} ms  max ${String(receiveToEvent.maxMs).padStart(4)} ms`,
        `  2. Coverage event -> WS:       p50 ${String(eventToWebSocket.p50Ms).padStart(4)} ms  p95 ${String(eventToWebSocket.p95Ms).padStart(4)} ms  max ${String(eventToWebSocket.maxMs).padStart(4)} ms`,
        `  3. WebSocket -> rAF display:   p50 ${String(webSocketToAnimationFrame.p50Ms).padStart(4)} ms  p95 ${String(webSocketToAnimationFrame.p95Ms).padStart(4)} ms  max ${String(webSocketToAnimationFrame.maxMs).padStart(4)} ms`,
      ].join('\n'),
    );
  } finally {
    await browser.close();
  }
}

await main();
