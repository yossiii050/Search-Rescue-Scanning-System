// Clock check before a live field demo (S9-08, OQ-157, OQ-158, sprint-09 D4). The phone takes its time from the network;
// the stack stamps "now" with the clock of the Docker host. Telemetry rejects a report more than 60 s ahead of the server
// (`report.future-time`, ICD-001 §5), so a demo PC behind real time silently drops every position. This compares three
// clocks: this PC, the stack (the `Date` header of the edge gateway), and a reference on the internet (its `Date` header).

/** The D4 threshold: the field app warns above 30 s, so the demo PC must be well inside it. */
export const CLOCK_SKEW_LIMIT_MS = 30_000;

/** Default reference: any HTTPS endpoint whose `Date` header is kept on true time. `none` turns it off. */
export const DEFAULT_TIME_REFERENCE_URL = 'https://www.google.com/generate_204';

/**
 * The offset of a remote clock against this PC, in ms (positive: the remote clock is ahead). An HTTP `Date` is truncated
 * to whole seconds, so the remote time is taken as the middle of that second and compared with the middle of the request.
 */
export function offsetFromDateHeader(dateHeader, sentAtMs, receivedAtMs) {
  const remoteMs = Date.parse(dateHeader ?? '');
  if (Number.isNaN(remoteMs)) return undefined;
  return remoteMs + 500 - (sentAtMs + receivedAtMs) / 2;
}

/** Reads the `Date` header of `url` and returns the offset against this PC, or `{ error }`. */
export async function measureOffset(url, { fetchImpl = fetch, now = Date.now } = {}) {
  try {
    const sentAt = now();
    const response = await fetchImpl(url, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(5_000),
    });
    const receivedAt = now();
    await response.body?.cancel?.();
    // Only a 2xx answer comes from the server asked: a captive portal or proxy (a redirect, 407, 5xx) has its own clock.
    if (!(response.status >= 200 && response.status < 300)) {
      return { error: 'answer ' + response.status + ', not 2xx' };
    }
    const offsetMs = offsetFromDateHeader(response.headers.get('date'), sentAt, receivedAt);
    if (offsetMs === undefined) return { error: 'no Date header' };
    // A slow answer blurs the reading; one second is far below the 30 s limit.
    return { offsetMs, roundTripMs: receivedAt - sentAt };
  } catch (error) {
    return { error: error?.cause?.code ?? error?.name ?? String(error) };
  }
}

/**
 * Judges the readings. `stack` and `reference` are `{ offsetMs }` against this PC or `{ error }`. Returns the problems
 * (each a sentence) and the notes; any problem means the demo would lose reports.
 */
export function evaluateClocks({ stack, reference, limitMs = CLOCK_SKEW_LIMIT_MS }) {
  const problems = [];
  const notes = [];
  const seconds = (ms) => (ms / 1000).toFixed(1) + ' s';
  const direction = (ms) => (ms > 0 ? 'behind' : 'ahead of');

  if (stack?.offsetMs === undefined) {
    problems.push('The stack clock could not be read (' + (stack?.error ?? 'no answer') + ').');
  }
  if (reference?.offsetMs !== undefined) {
    const pcSkew = reference.offsetMs; // positive: this PC is behind the reference
    notes.push('This PC is ' + seconds(Math.abs(pcSkew)) + ' ' + direction(pcSkew) + ' real time.');
    if (Math.abs(pcSkew) > limitMs) {
      problems.push(
        'This PC is ' +
          seconds(Math.abs(pcSkew)) +
          ' ' +
          direction(pcSkew) +
          ' real time (limit ' +
          seconds(limitMs) +
          ').',
      );
    }
    if (stack?.offsetMs !== undefined) {
      const stackSkew = reference.offsetMs - stack.offsetMs; // positive: the stack is behind the reference
      notes.push(
        'The stack is ' + seconds(Math.abs(stackSkew)) + ' ' + direction(stackSkew) + ' real time.',
      );
      if (Math.abs(stackSkew) > limitMs) {
        problems.push(
          'The stack (Docker) clock is ' +
            seconds(Math.abs(stackSkew)) +
            ' ' +
            direction(stackSkew) +
            ' real time (limit ' +
            seconds(limitMs) +
            ').',
        );
      }
    }
  } else {
    notes.push(
      'Real time was not checked (' +
        (reference?.error ?? 'no reference') +
        '): compare this PC with https://time.is by eye.',
    );
    if (stack?.offsetMs !== undefined && Math.abs(stack.offsetMs) > limitMs) {
      problems.push(
        'The stack (Docker) clock differs from this PC by ' +
          seconds(Math.abs(stack.offsetMs)) +
          ' (limit ' +
          seconds(limitMs) +
          ').',
      );
    }
  }
  return { ok: problems.length === 0, problems, notes };
}

export const CLOCK_FIX_HINT = [
  'Sync the clock, then run the command again (docs/runbooks/field-web-demo.md, "Before anything else"):',
  '  Windows (administrator PowerShell): w32tm /resync /force   (if it fails: net start w32time, then again)',
  '  macOS: sudo sntp -sS time.apple.com      Linux: sudo chronyc makestep (or timedatectl set-ntp true)',
  '  Docker clock behind after sleep (Windows): wsl --shutdown, then start Docker Desktop and the stack again',
  'SAR_SKIP_CLOCK_CHECK=1 (or true) skips this check (the phone reports are then likely rejected as report.future-time).',
].join('\n');

/** `SAR_SKIP_CLOCK_CHECK`: `1` or `true` in any case skips the check; anything else keeps it. */
export const skipRequested = (value) =>
  ['1', 'true'].includes(
    String(value ?? '')
      .trim()
      .toLowerCase(),
  );

/** Measures and judges the clocks. Throws with the fix when they are too far apart. */
export async function checkClocks({
  edgeUrl,
  env = process.env,
  fetchImpl = fetch,
  log = console.log,
} = {}) {
  if (skipRequested(env.SAR_SKIP_CLOCK_CHECK)) {
    log('Clock check skipped (SAR_SKIP_CLOCK_CHECK=' + env.SAR_SKIP_CLOCK_CHECK + ').');
    return { ok: true, skipped: true, problems: [], notes: [] };
  }
  const referenceUrl = env.SAR_TIME_REFERENCE_URL || DEFAULT_TIME_REFERENCE_URL;
  const stack = await measureOffset(edgeUrl + '/auth/realms/sar', { fetchImpl });
  const reference =
    referenceUrl === 'none'
      ? { error: 'SAR_TIME_REFERENCE_URL=none' }
      : await measureOffset(referenceUrl, { fetchImpl });
  const result = evaluateClocks({ stack, reference });
  for (const note of result.notes) log('Clock: ' + note);
  if (!result.ok) {
    throw new Error(
      ['Clock check failed:', ...result.problems.map((p) => '  ' + p), CLOCK_FIX_HINT].join('\n'),
    );
  }
  return result;
}
