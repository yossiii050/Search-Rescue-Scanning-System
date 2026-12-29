import { readFileSync } from 'node:fs';
import type { FetchLike } from '@sar/api-client';
import {
  type AnyDownlinkMessage,
  type FieldGateway,
  GatewayError,
  LoopbackFieldGateway,
  NetworkError,
} from '../core';
import { checkDownlinkMessage, contractCheckedGateway } from './contracts';

/*
 * A mocked backend for the HTTP gateway tests (S8-12 AC 1): the endpoints of ICD-001 §2 to §4 and ICD-004 v0.7
 * §1.21 at the paths of the generated clients, over a `FieldGateway` (the loopback server model for the core suite,
 * or `examplesBackend`, the answers of contracts/examples), and a fake field hub (ICD-001 §4.4). Every request and
 * response crossing the wire, and every push, is validated against contracts/schemas (`issues`).
 *
 * It lives in src/test, not src/core/gateway: production code never imports test helpers (dependency-cruiser).
 */

interface MockRequest {
  method: string;
  path: string;
  query: Record<string, string>;
  authorization: string | undefined;
  body: unknown;
}

/** Structurally the core's `FieldHubConnection` (not part of the public API). */
interface FakeHubConnection {
  start(): Promise<void>;
  stop(): Promise<void>;
  invoke<T = unknown>(methodName: string, ...args: unknown[]): Promise<T>;
  on(methodName: string, handler: (...args: unknown[]) => void): void;
  off(methodName: string, handler: (...args: unknown[]) => void): void;
  onclose(callback: (error?: Error) => void): void;
  readonly connected: boolean;
  readonly subscriptions: ReadonlySet<string>;
}

export interface ContractMockServer {
  fetch: FetchLike;
  /** Structurally the core's `FieldHubConnectionFactory`. */
  hub: (getAccessToken: () => Promise<string | null>) => FakeHubConnection;
  readonly requests: MockRequest[];
  readonly hubs: FakeHubConnection[];
  /** Contract violations seen on the wire; a test expects none. */
  readonly issues: string[];
  /** Messages pushed on the field hub, by participation. */
  readonly pushed: { participationId: string; message: AnyDownlinkMessage }[];
  /** Pushes a message to the connections subscribed to the participation (the loopback pushes on its own). */
  push(participationId: string, message: AnyDownlinkMessage): void;
  /** Closes every hub connection as a network loss would. */
  dropHubs(): void;
  /** While set, the hub refuses new connections. */
  setHubAvailable(available: boolean): void;
  dispose(): void;
}

const CONTENT_JSON = { 'content-type': 'application/json' };

/** Only what the generated client reads; a real `Response` reads its body on timers the fake clock holds. */
function respond(status: number, body?: unknown, problem = false): Response {
  const text = body === undefined ? '' : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(
      problem ? { 'content-type': 'application/problem+json' } : body ? CONTENT_JSON : {},
    ),
    json: () => Promise.resolve(JSON.parse(text) as unknown),
    text: () => Promise.resolve(text),
  } as unknown as Response;
}

function problem(status: number, reasonCode: string, data?: Record<string, unknown>): Response {
  return respond(
    status,
    {
      type: `https://sar.local/problems/${reasonCode}`,
      status,
      reasonCode,
      ...(data && Object.keys(data).length > 0 ? { data } : {}),
    },
    true,
  );
}

const header = (init: RequestInit | undefined, name: string): string | undefined => {
  const headers = init?.headers;
  if (!headers) return undefined;
  return new Headers(headers as HeadersInit).get(name) ?? undefined;
};

export interface ContractMockServerOptions {
  /** The tokens the server accepts; default any non-empty bearer token. */
  acceptToken?: (token: string) => boolean;
}

export function contractMockServer(
  backend: FieldGateway,
  options: ContractMockServerOptions = {},
): ContractMockServer {
  const checked = contractCheckedGateway(backend);
  const server = checked.gateway;
  const requests: MockRequest[] = [];
  const hubs: FakeHubConnection[] = [];
  const pushed: ContractMockServer['pushed'] = [];
  const issues = checked.issues;
  const acceptToken = options.acceptToken ?? ((token: string) => token.length > 0);
  let hubAvailable = true;

  const authorized = (authorization: string | undefined) =>
    authorization?.startsWith('Bearer ') === true && acceptToken(authorization.slice(7));

  async function route(method: string, path: string, query: Record<string, string>, body: unknown) {
    const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
    const at = (pattern: string) => {
      const segments = pattern.split('/').filter(Boolean);
      if (segments.length !== parts.length) return null;
      const params: string[] = [];
      for (const [i, segment] of segments.entries()) {
        if (segment === '*') params.push(parts[i]!);
        else if (segment !== parts[i]) return null;
      }
      return params;
    };
    let params: string[] | null;
    if (method === 'POST' && at('/v1/telemetry/batches'))
      return respond(200, await server.uploadBatch(body as never));
    if (method === 'POST' && at('/v1/telemetry/priority-events'))
      return respond(200, await server.sendPriorityEvent(body as never));
    if (method === 'GET' && at('/v1/telemetry/downlink')) {
      if (!query['participationId']) return problem(400, 'request.invalid');
      const after = query['afterSeq'] === undefined ? undefined : Number(query['afterSeq']);
      return respond(200, await server.pullDownlink(query['participationId'], after));
    }
    if (method === 'POST' && at('/v1/telemetry/downlink/ack')) {
      await server.ackDownlink(body as never);
      return respond(204);
    }
    if (method === 'GET' && at('/v1/field/incidents'))
      return respond(200, await server.listIncidents());
    if (method === 'POST' && (params = at('/v1/incidents/*/participations')))
      return respond(201, await server.requestJoin(params[0]!, body as never));
    if (method === 'GET' && (params = at('/v1/field/participations/*/coverage')))
      return respond(200, { ...(await server.getOwnCoverage(params[0]!)), isEstimate: true });
    if (method === 'GET' && (params = at('/v1/field/participations/*')))
      return respond(200, await server.getParticipation(params[0]!));
    if (method === 'POST' && (params = at('/v1/participations/*/state')))
      return respond(200, await server.changeState(params[0]!, body as never));
    return problem(404, 'route.not-found');
  }

  const fetch: FetchLike = async (input, init) => {
    const url = new URL(input, 'http://field.test');
    const method = (init?.method ?? 'GET').toUpperCase();
    const authorization = header(init, 'authorization');
    const raw = init?.body;
    const body: unknown = typeof raw === 'string' && raw.length > 0 ? JSON.parse(raw) : undefined;
    const query = Object.fromEntries(url.searchParams);
    requests.push({ method, path: url.pathname, query, authorization, body });
    // The token check answers before the API, without a Problem body (as the edge's JWT middleware does).
    if (!authorized(authorization)) return respond(401);
    try {
      return await route(method, url.pathname, query, body);
    } catch (error) {
      if (error instanceof GatewayError)
        return problem(error.status, error.reasonCode, { ...error.details });
      if (error instanceof NetworkError) throw new TypeError('fetch failed');
      throw error;
    }
  };

  function push(participationId: string, message: AnyDownlinkMessage): void {
    issues.push(...checkDownlinkMessage(message));
    pushed.push({ participationId, message });
    for (const hub of hubs) {
      if (!hub.connected || !hub.subscriptions.has(participationId)) continue;
      // A socket delivers after the server's write returns.
      void Promise.resolve().then(() => (hub as FakeHub).deliver(participationId, message));
    }
  }

  class FakeHub implements FakeHubConnection {
    connected = false;
    readonly subscriptions = new Set<string>();
    private readonly handlers = new Map<string, Set<(...args: unknown[]) => void>>();
    private readonly closeCallbacks: ((error?: Error) => void)[] = [];

    constructor(private readonly getAccessToken: () => Promise<string | null>) {}

    async start(): Promise<void> {
      if (!hubAvailable) throw new Error('hub unavailable');
      const token = await this.getAccessToken();
      if (!token || !acceptToken(token)) throw new Error('401 Unauthorized');
      this.connected = true;
    }

    stop(): Promise<void> {
      this.close();
      return Promise.resolve();
    }

    invoke<T>(methodName: string, ...args: unknown[]): Promise<T> {
      if (!this.connected) return Promise.reject(new Error('not connected'));
      const [participationId] = args;
      if (typeof participationId !== 'string')
        return Promise.reject(new Error('participationId required'));
      if (methodName === 'subscribeParticipation') {
        this.subscriptions.add(participationId);
        return Promise.resolve({ serverTime: new Date().toISOString() } as T);
      }
      if (methodName === 'unsubscribeParticipation') {
        this.subscriptions.delete(participationId);
        return Promise.resolve(undefined as T);
      }
      return Promise.reject(new Error(`unknown hub method ${methodName}`));
    }

    on(methodName: string, handler: (...args: unknown[]) => void): void {
      const set = this.handlers.get(methodName) ?? new Set();
      set.add(handler);
      this.handlers.set(methodName, set);
    }

    off(methodName: string, handler: (...args: unknown[]) => void): void {
      this.handlers.get(methodName)?.delete(handler);
    }

    onclose(callback: (error?: Error) => void): void {
      this.closeCallbacks.push(callback);
    }

    deliver(participationId: string, message: AnyDownlinkMessage): void {
      if (!this.connected) return;
      for (const handler of this.handlers.get('onDownlink') ?? [])
        handler(participationId, structuredClone(message));
    }

    close(error?: Error): void {
      if (!this.connected) return;
      this.connected = false;
      this.subscriptions.clear();
      for (const callback of this.closeCallbacks) callback(error);
    }
  }

  const unsubscribers: (() => void)[] = [];
  if (backend instanceof LoopbackFieldGateway) {
    unsubscribers.push(backend.onEnqueued(push));
    // The loopback's network switch takes the hub down with the API.
    let networkAvailable = backend.state.getSnapshot().networkAvailable;
    unsubscribers.push(
      backend.state.subscribe(() => {
        const next = backend.state.getSnapshot().networkAvailable;
        if (next === networkAvailable) return;
        networkAvailable = next;
        hubAvailable = next;
        if (!next) for (const hub of hubs) (hub as FakeHub).close(new Error('connection lost'));
      }),
    );
  }

  return {
    fetch,
    hub: (getAccessToken) => {
      const hub = new FakeHub(getAccessToken);
      hubs.push(hub);
      return hub;
    },
    requests,
    hubs,
    issues,
    pushed,
    push,
    dropHubs() {
      for (const hub of hubs) (hub as FakeHub).close(new Error('connection lost'));
    },
    setHubAvailable(available) {
      hubAvailable = available;
    },
    dispose() {
      for (const unsubscribe of unsubscribers) unsubscribe();
      for (const hub of hubs) (hub as FakeHub).close();
    },
  };
}

// ---- the answers of contracts/examples ----------------------------------------------------------------------

const EXAMPLES = new URL('../../../../contracts/examples/', import.meta.url);

export function contractExample<T = unknown>(name: string): T {
  return JSON.parse(readFileSync(new URL(name, EXAMPLES), 'utf8')) as T;
}

/**
 * A backend that answers every operation with its example from contracts/examples (the mocked server of AC 1 for
 * the gateway's own tests). Requests are only recorded; the server validates them against the schemas.
 */
export function examplesBackend(): FieldGateway {
  return {
    uploadBatch: () => Promise.resolve(contractExample('location.BatchResult.ok.json')),
    sendPriorityEvent: () =>
      Promise.resolve(contractExample('location.PriorityEventResult.received.json')),
    pullDownlink: () => Promise.resolve(contractExample('downlink.Downlink.with-config.json')),
    ackDownlink: () => Promise.resolve(),
    listIncidents: () =>
      Promise.resolve({ items: [contractExample('operations.FieldIncident.example.json')] }),
    requestJoin: () => Promise.resolve(contractExample('operations.Participation.example.json')),
    getOwnCoverage: () =>
      Promise.resolve({
        items: contractExample<{ items: never[] }>('c2.OwnCoverage.example.json').items,
      }),
    getParticipation: () =>
      Promise.resolve(contractExample('operations.FieldParticipationView.example.json')),
    changeState: () => Promise.resolve(contractExample('operations.Participation.example.json')),
    respondToAssignment: () => Promise.resolve(),
    listSubjects: () => Promise.resolve({ items: [] }),
    getSubjectPhoto: () => Promise.resolve(new Blob()),
    reportOutcome: () => Promise.resolve(),
    respondToInvitation: () => Promise.resolve(),
    listInvitable: () =>
      Promise.resolve(contractExample('operations.FieldInvitableList.example.json')),
    inviteToTeam: () => Promise.resolve(),
    listJoinRequests: () =>
      Promise.resolve(contractExample('operations.FieldJoinRequestList.example.json')),
    decideJoinRequest: () => Promise.resolve(),
    distributeTask: () => Promise.resolve(),
    getRoster: () => Promise.resolve(contractExample('operations.FieldRoster.example.json')),
  };
}
