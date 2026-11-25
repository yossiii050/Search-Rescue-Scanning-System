// Reference implementation of the time rule (OQ-007, docs/icd/README.md "Time"):
// lenient on input, strict on output. Any RFC 3339 date-time (any fractional precision, any offset)
// is accepted from clients; the server normalizes to UTC and truncates to milliseconds.
// Invalid values (month 13, 30 February, hour 25, offset +99:99, ...) are rejected, never rolled over.
// Exception: second 60 (leap second) is accepted and mapped like POSIX time, to the next minute.
// Server tests should use the same expectations as test/time.test.js.

const RFC3339 = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:\d{2})$/i;

const isLeapYear = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const daysInMonth = (y, m) =>
  [31, isLeapYear(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];

/** @returns {string} strict `Time` value: UTC, exactly three fractional digits, `Z` */
export function normalizeTime(input) {
  const m = RFC3339.exec(input);
  if (!m) throw new Error(`not an RFC 3339 date-time: ${input}`);
  const [, y, mo, d, h, mi, s, frac = '', zone] = m.map((part, i) =>
    i >= 1 && i <= 6 ? Number(part) : part,
  );
  if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo) || h > 23 || mi > 59 || s > 60) {
    throw new Error(`date-time field out of range: ${input}`);
  }
  let offsetMinutes = 0;
  if (zone.toUpperCase() !== 'Z') {
    const oh = Number(zone.slice(1, 3));
    const om = Number(zone.slice(4, 6));
    if (oh > 23 || om > 59) throw new Error(`offset out of range: ${input}`);
    offsetMinutes = (zone[0] === '-' ? -1 : 1) * (oh * 60 + om);
  }
  const millis = Number((frac + '000').slice(0, 3));
  // setUTCFullYear avoids Date.UTC mapping years 0..99 to 1900..1999.
  const date = new Date(0);
  date.setUTCFullYear(y, mo - 1, d);
  date.setUTCHours(h, mi, s, millis);
  return new Date(date.getTime() - offsetMinutes * 60_000).toISOString();
}
