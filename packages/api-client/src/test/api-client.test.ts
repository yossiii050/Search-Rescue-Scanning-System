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

  it('calls subjectVault sensitive fields endpoint with bearer auth (ICD-006)', async () => {
    const subjectId = '44444444-4444-4444-8444-444444444444';
    const expected = {
      subjectId,
      incidentId: INCIDENT_ID,
      contacts: [],
      version: 0,
    };
    const seen: { url: string; auth: string | null }[] = [];
    const fakeFetch: FetchLike = async (url, init) => {
      seen.push({ url, auth: new Headers(init?.headers).get('Authorization') });
      return new Response(JSON.stringify(expected), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };
    const client = createApiClient({
      baseUrl: 'https://edge.local',
      fetch: fakeFetch,
      getAccessToken: () => 'vault-token',
    });

    const result = await client.subjectVault.getSensitiveFields(subjectId);
    assert.deepEqual(result, expected);
    assert.deepEqual(seen, [
      {
        url: `https://edge.local/v1/subjects/${subjectId}/sensitive`,
        auth: 'Bearer vault-token',
      },
    ]);
  });

  it('uploads and downloads binary subject photos via generated operations client (ADR-0022)', async () => {
    const subjectId = '44444444-4444-4444-8444-444444444444';
    const seen: {
      method: string | undefined;
      contentType: string | null;
      accept: string | null;
    }[] = [];
    const fakeFetch: FetchLike = async (_url, init) => {
      const headers = new Headers(init?.headers);
      seen.push({
        method: init?.method,
        contentType: headers.get('Content-Type'),
        accept: headers.get('Accept'),
      });
      if (init?.method === 'PUT') {
        return new Response(
          JSON.stringify({
            subjectId,
            incidentId: INCIDENT_ID,
            displayLabel: 'Unknown',
            hasPhoto: true,
            photoVersion: 1,
            version: 2,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(new Uint8Array([0xff, 0xd8, 0xff]), {
        status: 200,
        headers: { 'Content-Type': 'image/jpeg' },
      });
    };

    const client = createApiClient({ baseUrl: 'https://edge.local', fetch: fakeFetch });
    const uploaded = await client.operations.putSubjectPhoto(
      subjectId,
      new Blob([new Uint8Array([1, 2, 3])]),
      'image/png',
    );
    assert.equal(uploaded.hasPhoto, true);

    const downloaded = await client.operations.getSubjectPhoto(subjectId);
    assert.equal(downloaded.size, 3);
    assert.equal(seen[0]?.method, 'PUT');
    assert.equal(seen[0]?.contentType, 'image/png');
    assert.equal(seen[1]?.method, 'GET');
    assert.match(seen[1]?.accept ?? '', /image\/jpeg/);
  });
});

describe('@sar/api-client state-change notice', () => {
  async function count(method: 'read' | 'command', status: number): Promise<number> {
    let changed = 0;
    const client = createApiClient({
      baseUrl: '/',
      fetch: async () => new Response('{}', { status }),
      onStateChanged: () => (changed += 1),
    });
    const call =
      method === 'read'
        ? client.telemetry.getTelemetrySnapshot(INCIDENT_ID)
        : client.operations.approveParticipation(INCIDENT_ID, { expectedVersion: 1 });
    await call.catch(() => undefined);
    return changed;
  }

  it('reports an accepted command, and neither a read nor a refusal', async () => {
    assert.equal(await count('command', 200), 1);
    assert.equal(await count('read', 200), 0);
    assert.equal(await count('command', 409), 0);
  });
});
