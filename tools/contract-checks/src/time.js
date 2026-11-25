// Reference implementation of the time rule (OQ-007, docs/icd/README.md "Time"):
// lenient on input, strict on output. Any RFC 3339 date-time (any fractional precision, any offset)
// is accepted from clients; the server normalizes to UTC and truncates to milliseconds.
// Server tests should use the same expectations as test/time.test.js.

const RFC3339 = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:\d{2})$/i;

/** @returns {string} strict `Time` value: UTC, exactly three fractional digits, `Z` */
export function normalizeTime(input) {
  const m = RFC3339.exec(input);
  if (!m) throw new Error(`not an RFC 3339 date-time: ${input}`);
  const [, y, mo, d, h, mi, s, frac = '', zone] = m;
  const millis = Number((frac + '000').slice(0, 3));
  const offsetMinutes =
    zone.toUpperCase() === 'Z'
      ? 0
      : (zone[0] === '-' ? -1 : 1) * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(4, 6)));
  const utc = Date.UTC(
    Number(y),
    Number(mo) - 1,
    Number(d),
    Number(h),
    Number(mi),
    Number(s),
    millis,
  );
  return new Date(utc - offsetMinutes * 60_000).toISOString();
}
