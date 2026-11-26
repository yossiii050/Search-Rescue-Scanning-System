import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  validateOperationsSnapshot,
  validateTelemetrySnapshot,
  type OperationsSnapshot,
  type TracksResponse,
  type TelemetrySnapshot,
} from '@sar/contracts';
import { ApiError, createApiClient, type FetchLike } from '../index.js';

const here = dirname(fileURLToPath(import.meta.url));
const examplesDir = join(here, '..', '..', '..', '..', 'contracts', 'examples');

function loadExample<T>(name: string): T {
  return JSON.parse(readFileSync(join(examplesDir, name), 'utf8')) as T;
}

const INCIDENT_ID = '11111111-1111-4111-8111-111111111111';

describe('@sar/api-client generated snapshot clients', () => {
  it('loads the telemetry snapshot from the OpenAPI path and attaches bearer auth', async () => {
    const expected = loadExample<TelemetrySnapshot>('c2.TelemetrySnapshot.example.json');
    assert.equal(validateTelemetrySnapshot(expected).ok, true);

    const seen: { url: string; method: string | undefined; auth: string | null }[] = [];
    const fakeFetch: FetchLike = async (url, init) => {
      const headers = new Headers(init?.headers);
      seen.push({ url, method: init?.method, auth: headers.get('Authorization') });
      return new Response(JSON.stringify(expected), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const client = createApiClient({
      baseUrl: 'https://edge.local/',
      fetch: fakeFetch,
      getAccessToken: () => 'dev-token',
    });
    const result = await client.telemetry.getTelemetrySnapshot(INCIDENT_ID);

    assert.deepEqual(result, expected);
    assert.deepEqual(seen, [
      {
        url: `https://edge.local/v1/c2/incidents/${INCIDENT_ID}/telemetry-snapshot`,
        method: 'GET',
        auth: 'Bearer dev-token',
      },
    ]);
  });

  it('loads the operations snapshot from the OpenAPI path', async () => {
    const expected = loadExample<OperationsSnapshot>('c2.OperationsSnapshot.example.json');
    assert.equal(validateOperationsSnapshot(expected).ok, true);

    const seen: string[] = [];
    const fakeFetch: FetchLike = async (url) => {
      seen.push(url);
      return new Response(JSON.stringify(expected), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const client = createApiClient({ baseUrl: 'https://edge.local', fetch: fakeFetch });
    const result = await client.operations.getOperationsSnapshot(INCIDENT_ID);

    assert.deepEqual(result, expected);
    assert.deepEqual(seen, [
      `https://edge.local/v1/c2/incidents/${INCIDENT_ID}/operations-snapshot`,
    ]);
  });

  it('parses RFC 9457 Problem Details on 503 stream.unavailable for coverage snapshot', async () => {
    const fakeFetch: FetchLike = async () =>
      new Response(
        JSON.stringify({
          type: 'about:blank',
          status: 503,
          reasonCode: 'stream.unavailable',
        }),
        {
          status: 503,
          headers: { 'Content-Type': 'application/problem+json' },
        },
      );

    const client = createApiClient({ baseUrl: 'https://edge.local', fetch: fakeFetch });
    await assert.rejects(
      () => client.coverage.getCoverageSnapshot(INCIDENT_ID),
      (error: unknown) => {
        assert.ok(error instanceof ApiError);
        assert.equal(error.status, 503);
        assert.equal(error.reasonCode, 'stream.unavailable');
        assert.equal(error.problem?.type, 'about:blank');
        return true;
      },
    );
  });

  it('throws ApiError with HTTP status when error response is not Problem Details JSON', async () => {
    const fakeFetch: FetchLike = async () => new Response('Bad Gateway', { status: 502 });
    const client = createApiClient({ baseUrl: 'https://edge.local', fetch: fakeFetch });

    await assert.rejects(
      () => client.telemetry.getTelemetrySnapshot(INCIDENT_ID),
      (error: unknown) => {
        assert.ok(error instanceof ApiError);
        assert.equal(error.status, 502);
        assert.equal(error.reasonCode, undefined);
        return true;
      },
    );
  });

  it('sends a repeatable query parameter once per value and returns the tracks (ICD-002 4.2)', async () => {
    const expected = loadExample<TracksResponse>('c2.TracksResponse.example.json');
    const urls: string[] = [];
    const fakeFetch: FetchLike = async (url) => {
      urls.push(url);
      return new Response(JSON.stringify(expected), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };
    const client = createApiClient({ baseUrl: 'https://edge.local', fetch: fakeFetch });

    const result = await client.coverage.getTracks(INCIDENT_ID, {
      participationId: ['a', 'b'],
      fromTime: '2026-11-25T08:00:00.000Z',
    });

    assert.deepEqual(result, expected);
    assert.equal(
      urls[0],
      `https://edge.local/v1/c2/incidents/${INCIDENT_ID}/tracks?participationId=a&participationId=b&fromTime=2026-11-25T08%3A00%3A00.000Z`,
    );
  });
});
