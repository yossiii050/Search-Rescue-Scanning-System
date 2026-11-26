// End-to-end location display latency measurement (S2-21, NFR-101, ICD2-OP-1):
// Opens the real C2 incident screen against the live stack with 50 simulated searchers,
// computes the server-clock offset per ICD-002 §2.1, and measures the time from each
// position's server receive timestamp (`receivedAt`) to the animation frame (`requestAnimationFrame`)
// that draws the update on the C2 map.
// Method and results: docs/performance/c2-latency.md.
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';

const { values: args } = parseArgs({
  options: {
    url: { type: 'string', default: 'http://localhost:5173' },
    'incident-id': { type: 'string' },
    'duration-s': { type: 'string', default: '180' },
    'warmup-s': { type: 'string', default: '25' },
    'batch-window-ms': { type: 'string', default: '500' },
    viewport: { type: 'string', default: '1920x1080' },
    headed: { type: 'boolean', default: false },
    channel: { type: 'string', default: 'chrome' },
    'chrome-path': { type: 'string' },
    'software-gl': { type: 'boolean', default: false },
    out: { type: 'string' },
  },
});

const DURATION_MS = Number(args['duration-s']) * 1000;
const WARMUP_MS = Number(args['warmup-s']) * 1000;
const BATCH_WINDOW_MS = Number(args['batch-window-ms']);
const REQUIRED_P95_MS = 2000;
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

interface LatencySample {
  participationId: string;
  receivedAtMs: number;
  deviceTimeMs: number;
  msgTimeMs: number;
  wsArrivalServerMs: number;
  displayedAtServerMs: number;
  receiveToMsgMs: number;
  msgToWsMs: number;
  wsToRafMs: number;
  totalLatencyMs: number;
}

interface LatencyRecorderSnapshot {
  initialOffsetMs: number;
  finalOffsetMs: number;
  messagesReceived: number;
  resyncCount: number;
  samples: LatencySample[];
}

declare global {
  interface Window {
    __latencyRecorder?: {
      reset(): void;
      read(): LatencyRecorderSnapshot;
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
      const samples: LatencySample[] = [];
      let initialOffsetMs = 0;
      let offsetMs = 0;
      let messagesReceived = 0;
      let resyncCount = 0;
      const latestDeviceTime = new Map<string, number>();
      const pending = new Map<
        string,
        {
          receivedAtMs: number;
          deviceTimeMs: number;
          msgTimeMs: number;
          wsArrivalServerMs: number;
        }
      >();
      let rafScheduled = false;

      const scheduleDisplay = () => {
        if (rafScheduled || pending.size === 0) return;
        rafScheduled = true;
        requestAnimationFrame(() => {
          rafScheduled = false;
          const serverNow = Date.now() + offsetMs;
          const batch = [...pending.entries()];
          pending.clear();
          for (const [id, info] of batch) {
            samples.push({
              participationId: id,
              ...info,
              displayedAtServerMs: serverNow,
              receiveToMsgMs: Math.max(0, info.msgTimeMs - info.receivedAtMs),
              msgToWsMs: Math.max(0, info.wsArrivalServerMs - info.msgTimeMs),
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
                  };
                };
                if (live && typeof live.time === 'string') {
                  const msgMs = Date.parse(live.time);
                  if (!Number.isNaN(msgMs) && msgMs > now + offsetMs) {
                    offsetMs = Math.round(msgMs - now);
                  }
                }
                if (live?.type === 'stream.resync-required.v1') {
                  resyncCount += 1;
                } else if (
                  live?.type === 'participant.positions.v1' &&
                  Array.isArray(live.data?.items)
                ) {
                  messagesReceived += 1;
                  const msgTimeMs = typeof live.time === 'string' ? Date.parse(live.time) : now;
                  const wsArrivalServerMs = now + offsetMs;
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
                    const prev = latestDeviceTime.get(item.participationId);
                    if (prev === undefined || devMs >= prev) {
                      latestDeviceTime.set(item.participationId, devMs);
                      pending.set(item.participationId, {
                        receivedAtMs: recMs,
                        deviceTimeMs: devMs,
                        msgTimeMs: Number.isNaN(msgTimeMs) ? recMs : msgTimeMs,
                        wsArrivalServerMs,
                      });
                    }
                  }
                  scheduleDisplay();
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

      window.__latencyRecorder = {
        reset() {
          samples.length = 0;
          messagesReceived = 0;
          resyncCount = 0;
          pending.clear();
        },
        read() {
          return {
            initialOffsetMs,
            finalOffsetMs: offsetMs,
            messagesReceived,
            resyncCount,
            samples: [...samples],
          };
        },
      };
    });

    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));

    await page.goto(`${args.url}/incidents/${incidentId}`, { waitUntil: 'load' });
    await page.locator('canvas').first().waitFor({ timeout: 60_000 });
    await sleep(WARMUP_MS);

    await page.evaluate(() => window.__latencyRecorder?.reset());
    await sleep(DURATION_MS);

    const snapshot = await page.evaluate(() => window.__latencyRecorder?.read());
    if (!snapshot) throw new Error('Latency recorder was not initialized in page.');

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
    const receiveToGatewayMessage = summarizeSeries(snapshot.samples.map((s) => s.receiveToMsgMs));
    const gatewayMessageToWebSocket = summarizeSeries(snapshot.samples.map((s) => s.msgToWsMs));
    const webSocketToAnimationFrame = summarizeSeries(snapshot.samples.map((s) => s.wsToRafMs));

    const report = {
      measuredAt: new Date().toISOString(),
      url: String(args.url),
      incidentId,
      positionBatchWindowMs: BATCH_WINDOW_MS,
      warmupSeconds: WARMUP_MS / 1000,
      measurementSeconds: DURATION_MS / 1000,
      viewport: `${width}x${height}`,
      environment,
      serverClockOffset: {
        initialOffsetMs: snapshot.initialOffsetMs,
        finalOffsetMs: snapshot.finalOffsetMs,
      },
      sampleCount: snapshot.samples.length,
      positionMessagesReceived: snapshot.messagesReceived,
      uniqueParticipantsObserved: uniqueParticipants,
      resyncCount: snapshot.resyncCount,
      pageErrors,
      requiredP95Ms: REQUIRED_P95_MS,
      passNfr101: totalLatency.p95Ms <= REQUIRED_P95_MS && snapshot.samples.length > 0,
      latency: {
        totalReceiveToDisplay: totalLatency,
        breakdown: {
          receiveToGatewayMessage,
          gatewayMessageToWebSocket,
          webSocketToAnimationFrame,
        },
      },
    };

    const json = JSON.stringify(report, null, 2);
    if (args.out) writeFileSync(args.out, `${json}\n`);
    else console.log(json);

    console.error(
      [
        `Batch window ${BATCH_WINDOW_MS} ms | ${snapshot.samples.length} samples (${snapshot.messagesReceived} batches, ${uniqueParticipants} participants, ${DURATION_MS / 1000}s)`,
        `  Total (receivedAt -> C2 rAF):  p50 ${String(totalLatency.p50Ms).padStart(4)} ms  p95 ${String(totalLatency.p95Ms).padStart(4)} ms  p99 ${String(totalLatency.p99Ms).padStart(4)} ms  max ${String(totalLatency.maxMs).padStart(4)} ms  [${report.passNfr101 ? 'PASS (p95 <= 2000 ms)' : 'FAIL'}]`,
        `  1. Receive -> Gateway msg:     p50 ${String(receiveToGatewayMessage.p50Ms).padStart(4)} ms  p95 ${String(receiveToGatewayMessage.p95Ms).padStart(4)} ms  max ${String(receiveToGatewayMessage.maxMs).padStart(4)} ms`,
        `  2. Gateway msg -> WebSocket:   p50 ${String(gatewayMessageToWebSocket.p50Ms).padStart(4)} ms  p95 ${String(gatewayMessageToWebSocket.p95Ms).padStart(4)} ms  max ${String(gatewayMessageToWebSocket.maxMs).padStart(4)} ms`,
        `  3. WebSocket -> rAF display:   p50 ${String(webSocketToAnimationFrame.p50Ms).padStart(4)} ms  p95 ${String(webSocketToAnimationFrame.p95Ms).padStart(4)} ms  max ${String(webSocketToAnimationFrame.maxMs).padStart(4)} ms`,
      ].join('\n'),
    );
  } finally {
    await browser.close();
  }
}

await main();
