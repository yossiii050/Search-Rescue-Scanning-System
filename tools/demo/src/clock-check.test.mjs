import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CLOCK_SKEW_LIMIT_MS,
  checkClocks,
  evaluateClocks,
  measureOffset,
  offsetFromDateHeader,
  skipRequested,
} from './clock-check.mjs';

const at = (iso) => Date.parse(iso);

test('the offset uses the middle of the Date second and of the request', () => {
  const sent = at('2026-12-09T10:00:00.000Z');
  const received = sent + 200;
  // Remote says 10:01:34 (94 s ahead): 94 000 + 500 - 100.
  assert.equal(offsetFromDateHeader('Wed, 09 Dec 2026 10:01:34 GMT', sent, received), 94_400);
  assert.equal(offsetFromDateHeader(undefined, sent, received), undefined);
  assert.equal(offsetFromDateHeader('not a date', sent, received), undefined);
});

test('a PC 94 s behind real time fails the check (OQ-158)', () => {
  const result = evaluateClocks({ stack: { offsetMs: 0 }, reference: { offsetMs: 94_000 } });
  assert.equal(result.ok, false);
  assert.match(result.problems.join(' '), /This PC is 94\.0 s behind real time/);
  assert.match(result.problems.join(' '), /stack \(Docker\) clock is 94\.0 s behind/);
});

test('a Docker clock behind a correct PC fails the check', () => {
  const result = evaluateClocks({ stack: { offsetMs: -45_000 }, reference: { offsetMs: 300 } });
  assert.equal(result.ok, false);
  assert.equal(result.problems.length, 1);
  assert.match(result.problems[0], /stack \(Docker\) clock is 45\.3 s behind real time/);
});

test('clocks inside the limit pass', () => {
  const result = evaluateClocks({
    stack: { offsetMs: 400 },
    reference: { offsetMs: CLOCK_SKEW_LIMIT_MS - 1 },
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.problems, []);
});

test('without the reference only the stack against this PC is judged, with a note', () => {
  const unreachable = { error: 'ENOTFOUND' };
  const ok = evaluateClocks({ stack: { offsetMs: 2_000 }, reference: unreachable });
  assert.equal(ok.ok, true);
  assert.match(ok.notes.join(' '), /Real time was not checked \(ENOTFOUND\)/);
  const bad = evaluateClocks({ stack: { offsetMs: 40_000 }, reference: unreachable });
  assert.equal(bad.ok, false);
});

test('an unreachable stack fails the check', () => {
  const result = evaluateClocks({ stack: { error: 'ECONNREFUSED' }, reference: { offsetMs: 0 } });
  assert.equal(result.ok, false);
  assert.match(result.problems[0], /ECONNREFUSED/);
});

const fakeFetch = (dates) => async (url) => ({
  status: 200,
  headers: new Headers(dates[url] ? { date: dates[url] } : {}),
  body: null,
});

test('measureOffset reads the Date header and reports a missing one', async () => {
  const now = () => at('2026-12-09T10:00:00.000Z');
  const ok = await measureOffset('https://ref', {
    fetchImpl: fakeFetch({ 'https://ref': 'Wed, 09 Dec 2026 10:00:00 GMT' }),
    now,
  });
  assert.equal(ok.offsetMs, 500);
  const missing = await measureOffset('https://none', { fetchImpl: fakeFetch({}), now });
  assert.deepEqual(missing, { error: 'no Date header' });
  const failed = await measureOffset('https://x', {
    fetchImpl: async () => {
      throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    },
  });
  assert.deepEqual(failed, { error: 'ECONNREFUSED' });
});

test('checkClocks throws with the sync commands when a clock is off, and can be skipped', async () => {
  const nowDate = new Date(Date.now() + 120_000).toUTCString(); // reference two minutes ahead of this PC
  const fetchImpl = async (url) => ({
    status: 200,
    headers: new Headers({
      date: url.startsWith('http://edge') ? new Date().toUTCString() : nowDate,
    }),
    body: null,
  });
  await assert.rejects(
    checkClocks({ edgeUrl: 'http://edge', env: {}, fetchImpl, log: () => {} }),
    /w32tm \/resync/,
  );
  const skipped = await checkClocks({
    edgeUrl: 'http://edge',
    env: { SAR_SKIP_CLOCK_CHECK: '1' },
    fetchImpl,
    log: () => {},
  });
  assert.equal(skipped.skipped, true);
  const inSync = await checkClocks({
    edgeUrl: 'http://edge',
    env: { SAR_TIME_REFERENCE_URL: 'none' },
    fetchImpl,
    log: () => {},
  });
  assert.equal(inSync.ok, true);
});

test('only a 2xx answer counts: a captive portal redirect or a proxy error is not a clock', async () => {
  const now = () => at('2026-12-09T10:00:00.000Z');
  const answer = (status) => async () => ({
    status,
    headers: new Headers({ date: 'Wed, 09 Dec 2026 11:00:00 GMT' }),
    body: null,
  });
  for (const status of [302, 407, 503]) {
    assert.deepEqual(await measureOffset('https://ref', { fetchImpl: answer(status), now }), {
      error: 'answer ' + status + ', not 2xx',
    });
  }
  const ok = await measureOffset('https://ref', { fetchImpl: answer(204), now });
  assert.equal(ok.offsetMs, 3_600_500);
});

test('SAR_SKIP_CLOCK_CHECK accepts 1 or true in any case, nothing else', () => {
  for (const value of ['1', 'true', 'TRUE', 'True', ' true '])
    assert.equal(skipRequested(value), true);
  for (const value of [undefined, '', '0', 'false', 'yes', 'no']) {
    assert.equal(skipRequested(value), false);
  }
});
