import type { Problem } from '@sar/contracts';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface ApiClientConfig {
  /** Base URL of the edge gateway (e.g. `http://localhost:5000` or `/`). */
  baseUrl: string;
  /** Optional custom fetch implementation (for tests). Defaults to `globalThis.fetch`. */
  fetch?: FetchLike;
  /** Optional bearer token provider (ADR-0007). */
  getAccessToken?: () => string | undefined | Promise<string | undefined>;
  /**
   * Called after the server accepts a request that can change state (any method but GET), so a UI can confirm it. Give it
   * only to a client whose non-GET requests are all commands of the user: an automatic request would be confirmed too.
   */
  onStateChanged?: () => void;
}

export interface RequestOptions {
  signal?: AbortSignal;
}

/**
 * HTTP error thrown by generated API clients when the server returns a non-2xx status.
 * Parses RFC 9457 Problem Details (`application/problem+json`, ADR-0004 rule 7) when present.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly problem: Problem | undefined;
  readonly reasonCode: string | undefined;

  constructor(status: number, problem?: Problem) {
    const reasonCode = problem?.reasonCode;
    super(reasonCode ? `API error ${status}: ${reasonCode}` : `API error ${status}`);
    this.name = 'ApiError';
    this.status = status;
    this.problem = problem;
    this.reasonCode = reasonCode;
  }
}

export function buildUrl(
  baseUrl: string,
  path: string,
  query?: Readonly<Record<string, string | number | boolean | readonly string[] | undefined>>,
): string {
  const trimmedBase = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  let url = `${trimmedBase}${normalizedPath}`;
  if (query) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined) continue;
      // A repeatable parameter is sent once per value (`name=a&name=b`).
      if (Array.isArray(value)) for (const item of value) params.append(key, String(item));
      else params.set(key, String(value));
    }
    const qs = params.toString();
    if (qs.length > 0) url += `?${qs}`;
  }
  return url;
}

export async function requestJson<TResponse>(
  config: ApiClientConfig,
  method: string,
  path: string,
  options: {
    query?: Readonly<Record<string, string | number | boolean | readonly string[] | undefined>>;
    body?: unknown;
    signal?: AbortSignal;
    expectNoContent?: boolean;
  } = {},
): Promise<TResponse> {
  const fetchFn: FetchLike = config.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const headers: Record<string, string> = {
    Accept: 'application/json, application/problem+json',
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (config.getAccessToken) {
    const token = await config.getAccessToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  const init: RequestInit = {
    method,
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    ...(options.signal !== undefined ? { signal: options.signal } : {}),
  };

  const response = await fetchFn(buildUrl(config.baseUrl, path, options.query), init);
  if (!response.ok) {
    const problem = await tryParseProblem(response);
    throw new ApiError(response.status, problem);
  }
  if (method !== 'GET') config.onStateChanged?.();
  if (options.expectNoContent || response.status === 204) {
    return undefined as TResponse;
  }
  return (await response.json()) as TResponse;
}

export async function requestBinaryUpload<TResponse>(
  config: ApiClientConfig,
  method: string,
  path: string,
  body: Blob,
  contentType: string,
  options: { signal?: AbortSignal } = {},
): Promise<TResponse> {
  const fetchFn: FetchLike = config.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const headers: Record<string, string> = {
    Accept: 'application/json, application/problem+json',
    'Content-Type': contentType,
  };
  if (config.getAccessToken) {
    const token = await config.getAccessToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  const init: RequestInit = {
    method,
    headers,
    body,
    ...(options.signal !== undefined ? { signal: options.signal } : {}),
  };
  const response = await fetchFn(buildUrl(config.baseUrl, path), init);
  if (!response.ok) {
    const problem = await tryParseProblem(response);
    throw new ApiError(response.status, problem);
  }
  config.onStateChanged?.();
  return (await response.json()) as TResponse;
}

export async function requestBinaryDownload(
  config: ApiClientConfig,
  method: string,
  path: string,
  accept: string,
  options: { signal?: AbortSignal } = {},
): Promise<Blob> {
  const fetchFn: FetchLike = config.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const headers: Record<string, string> = {
    Accept: `${accept}, application/problem+json`,
  };
  if (config.getAccessToken) {
    const token = await config.getAccessToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  const init: RequestInit = {
    method,
    headers,
    ...(options.signal !== undefined ? { signal: options.signal } : {}),
  };
  const response = await fetchFn(buildUrl(config.baseUrl, path), init);
  if (!response.ok) {
    const problem = await tryParseProblem(response);
    throw new ApiError(response.status, problem);
  }
  return response.blob();
}

async function tryParseProblem(response: Response): Promise<Problem | undefined> {
  try {
    const parsed: unknown = await response.json();
    if (
      parsed !== null &&
      typeof parsed === 'object' &&
      'type' in parsed &&
      'status' in parsed &&
      'reasonCode' in parsed &&
      typeof (parsed as { type: unknown }).type === 'string' &&
      typeof (parsed as { status: unknown }).status === 'number' &&
      typeof (parsed as { reasonCode: unknown }).reasonCode === 'string'
    ) {
      return parsed as Problem;
    }
  } catch {
    // Non-JSON error body; callers still get HTTP status in ApiError.
  }
  return undefined;
}
