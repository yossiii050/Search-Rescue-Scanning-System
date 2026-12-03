// Option types, defaults, strict Time helpers, and CLI argument parsing/validation.

import type { LatLon } from '@sar/contracts';

export const STRICT_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export const DEMO_COUNT_MIN = 30;
export const DEMO_COUNT_MAX = 50;
export const DEMO_DURATION_MIN = 30;
export const DEMO_DURATION_MAX = 60;
export const LONG_RUN_DURATION_MIN = 120;

export const RELAXED_COUNT_MIN = 2;
export const RELAXED_COUNT_MAX = 500;
export const RELAXED_DURATION_MIN = 1;
export const RELAXED_DURATION_MAX = 1440;

export const RADIUS_MIN_M = 10;
export const RADIUS_MAX_M = 50_000;

export interface FixtureOptions {
  /** Number of simulated participants. */
  count: number;
  /** Simulation duration in minutes. */
  durationMin: number;
  /** Seed string for deterministic generation (NFR-1105). */
  seed: string;
  /** Primary reference point and search-area circle center (WGS 84). */
  center: LatLon;
  /** Search-area circle radius in meters. */
  radiusM: number;
  /** Fixed playback start time in strict UTC Time format. */
  startTime: string;
  /** Emit deterministic coverage snapshot, coverage.updated.v1, and coverage.gaps.v1 messages (S3-12). */
  withCoverage?: boolean;
  /** Convenience 2-hour (120 min) coverage run for performance checks (S3-12, S3-13 AC 5). */
  longRun?: boolean;
}

export interface ValidationMode {
  /**
   * When true (CLI default), enforces Sprint 1 demo bounds: count 30..50 and duration 30..60 min
   * (or up to 120 min when withCoverage or longRun is enabled).
   * When false (library/sample mode), allows smaller counts (>= 2) and durations (>= 1 min).
   */
  enforceDemoRange?: boolean;
}

export interface CliParseResult {
  options: FixtureOptions;
  outPath?: string;
  /** Named recorded scenario (`alerts`, S7-02); absent for the Sprint 1 movement fixture. */
  scenario?: 'alerts';
  help: boolean;
}

export const DEFAULT_OPTIONS: FixtureOptions = {
  count: 40,
  durationMin: 30,
  seed: '42',
  center: { lat: 31.01, lon: 34.95 },
  radiusM: 500,
  startTime: '2026-11-25T08:00:00.000Z',
};

/** Parse a strict ICD-002 Time string (UTC, exactly 3 fractional digits, Z) into epoch ms. */
export function parseStrictTimeMs(value: string): number {
  if (!STRICT_TIME_PATTERN.test(value)) {
    throw new Error(
      `Invalid --start-time "${value}": must be strict UTC RFC 3339 with 3 fractional digits (for example 2026-11-25T08:00:00.000Z).`,
    );
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== value) {
    throw new Error(`Invalid --start-time "${value}": not a valid calendar date-time.`);
  }
  return ms;
}

/** Format epoch milliseconds into strict ICD-002 Time form without locale or timezone dependence. */
export function formatStrictTime(epochMs: number): string {
  const formatted = new Date(Math.trunc(epochMs)).toISOString();
  if (!STRICT_TIME_PATTERN.test(formatted)) {
    throw new Error(`Formatted time "${formatted}" does not match strict Time format.`);
  }
  return formatted;
}

/** Parse a "lat,lon" coordinate string. */
export function parseCenter(value: string): LatLon {
  const parts = value.split(',');
  if (parts.length !== 2) {
    throw new Error(`Invalid --center "${value}": expected "lat,lon" (for example 31.01,34.95).`);
  }
  const latStr = parts[0]?.trim() ?? '';
  const lonStr = parts[1]?.trim() ?? '';
  if (latStr.length === 0 || lonStr.length === 0) {
    throw new Error(`Invalid --center "${value}": both lat and lon are required.`);
  }
  const lat = Number(latStr);
  const lon = Number(lonStr);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    throw new Error(`Invalid --center "${value}": lat and lon must be finite numbers.`);
  }
  return { lat, lon };
}

/** Validate normalized fixture options and throw a descriptive Error on invalid values. */
export function validateOptions(
  options: FixtureOptions,
  mode: ValidationMode = {},
): FixtureOptions {
  const enforceDemoRange = mode.enforceDemoRange ?? true;
  const longRun = Boolean(options.longRun);
  const withCoverage = Boolean(options.withCoverage) || longRun;
  const effectiveDurationMin =
    longRun && options.durationMin === DEFAULT_OPTIONS.durationMin
      ? LONG_RUN_DURATION_MIN
      : options.durationMin;

  const minCount = enforceDemoRange ? DEMO_COUNT_MIN : RELAXED_COUNT_MIN;
  const maxCount = enforceDemoRange ? DEMO_COUNT_MAX : RELAXED_COUNT_MAX;
  const minDuration = enforceDemoRange ? DEMO_DURATION_MIN : RELAXED_DURATION_MIN;
  const maxDuration = enforceDemoRange
    ? withCoverage
      ? LONG_RUN_DURATION_MIN
      : DEMO_DURATION_MAX
    : RELAXED_DURATION_MAX;

  if (!Number.isInteger(options.count) || options.count < minCount || options.count > maxCount) {
    throw new Error(
      `Invalid --count ${String(options.count)}: must be an integer between ${minCount} and ${maxCount}.`,
    );
  }

  if (
    !Number.isInteger(effectiveDurationMin) ||
    effectiveDurationMin < minDuration ||
    effectiveDurationMin > maxDuration
  ) {
    throw new Error(
      `Invalid --duration-min ${String(effectiveDurationMin)}: must be an integer between ${minDuration} and ${maxDuration}.`,
    );
  }

  if (typeof options.seed !== 'string' || options.seed.length === 0) {
    throw new Error('Invalid --seed: must be a non-empty string.');
  }

  if (!Number.isFinite(options.center.lat) || options.center.lat < -90 || options.center.lat > 90) {
    throw new Error(
      `Invalid --center latitude ${String(options.center.lat)}: must be between -90 and 90.`,
    );
  }

  if (
    !Number.isFinite(options.center.lon) ||
    options.center.lon < -180 ||
    options.center.lon > 180
  ) {
    throw new Error(
      `Invalid --center longitude ${String(options.center.lon)}: must be between -180 and 180.`,
    );
  }

  if (
    !Number.isFinite(options.radiusM) ||
    options.radiusM < RADIUS_MIN_M ||
    options.radiusM > RADIUS_MAX_M
  ) {
    throw new Error(
      `Invalid --radius-m ${String(options.radiusM)}: must be a finite number between ${RADIUS_MIN_M} and ${RADIUS_MAX_M}.`,
    );
  }

  parseStrictTimeMs(options.startTime);

  return {
    count: options.count,
    durationMin: effectiveDurationMin,
    seed: options.seed,
    center: { lat: options.center.lat, lon: options.center.lon },
    radiusM: options.radiusM,
    startTime: options.startTime,
    ...(withCoverage ? { withCoverage: true } : {}),
    ...(longRun ? { longRun: true } : {}),
  };
}

function parseIntegerOption(flag: string, raw: string): number {
  if (!/^-?\d+$/.test(raw.trim())) {
    throw new Error(`Invalid ${flag} "${raw}": must be an integer.`);
  }
  return Number(raw.trim());
}

function parseNumberOption(flag: string, raw: string): number {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new Error(`Invalid ${flag}: value cannot be empty.`);
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Invalid ${flag} "${raw}": must be a finite number.`);
  }
  return parsed;
}

/** Parse and validate CLI arguments (excluding node and script path). */
export function parseCliArgs(argv: string[]): CliParseResult {
  const options: FixtureOptions = {
    count: DEFAULT_OPTIONS.count,
    durationMin: DEFAULT_OPTIONS.durationMin,
    seed: DEFAULT_OPTIONS.seed,
    center: { ...DEFAULT_OPTIONS.center },
    radiusM: DEFAULT_OPTIONS.radiusM,
    startTime: DEFAULT_OPTIONS.startTime,
  };
  let outPath: string | undefined;
  let scenario: 'alerts' | undefined;
  let durationExplicit = false;

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i] ?? '';
    if (token === '--help' || token === '-h') {
      return { options, outPath, help: true };
    }
    if (token === '--with-coverage') {
      options.withCoverage = true;
      continue;
    }
    if (token === '--long-run') {
      options.longRun = true;
      options.withCoverage = true;
      continue;
    }
    if (!token.startsWith('--')) {
      throw new Error(`Unexpected positional argument "${token}". Use --help for usage.`);
    }

    const eqIdx = token.indexOf('=');
    let flag: string;
    let value: string;
    if (eqIdx !== -1) {
      flag = token.slice(0, eqIdx);
      value = token.slice(eqIdx + 1);
    } else {
      flag = token;
      const next = argv[i + 1];
      if (next === undefined) {
        throw new Error(`Missing value for option ${flag}.`);
      }
      value = next;
      i++;
    }

    switch (flag) {
      case '--count':
        options.count = parseIntegerOption(flag, value);
        break;
      case '--duration-min':
        options.durationMin = parseIntegerOption(flag, value);
        durationExplicit = true;
        break;
      case '--seed':
        options.seed = value;
        break;
      case '--center':
        options.center = parseCenter(value);
        break;
      case '--radius-m':
        options.radiusM = parseNumberOption(flag, value);
        break;
      case '--start-time':
        options.startTime = value;
        break;
      case '--scenario':
        if (value !== 'alerts') {
          throw new Error(`Invalid --scenario "${value}": the only scenario is "alerts".`);
        }
        scenario = value;
        break;
      case '--out':
        if (value.trim().length === 0) {
          throw new Error('Invalid --out: file path cannot be empty.');
        }
        outPath = value;
        break;
      default:
        throw new Error(`Unknown option "${flag}". Use --help for usage.`);
    }
  }

  if (options.longRun && !durationExplicit) {
    options.durationMin = LONG_RUN_DURATION_MIN;
  }

  return {
    options: validateOptions(options, { enforceDemoRange: true }),
    outPath,
    ...(scenario ? { scenario } : {}),
    help: false,
  };
}

export const CLI_USAGE = [
  'Usage: sar-fixture-gen [options]',
  '',
  'Generate a deterministic, contract-valid MockFixture (ICD-002).',
  '',
  'Options:',
  `  --count <n>          Number of simulated participants (${DEMO_COUNT_MIN}..${DEMO_COUNT_MAX}, default: ${DEFAULT_OPTIONS.count})`,
  `  --duration-min <n>   Simulation duration in minutes (${DEMO_DURATION_MIN}..${DEMO_DURATION_MAX}, or up to ${LONG_RUN_DURATION_MIN} with --with-coverage, default: ${DEFAULT_OPTIONS.durationMin})`,
  `  --seed <string>      Deterministic PRNG seed (default: ${DEFAULT_OPTIONS.seed})`,
  `  --center <lat,lon>   Search-area center in WGS 84 (default: ${DEFAULT_OPTIONS.center.lat},${DEFAULT_OPTIONS.center.lon})`,
  `  --radius-m <n>       Search-area circle radius in meters (${RADIUS_MIN_M}..${RADIUS_MAX_M}, default: ${DEFAULT_OPTIONS.radiusM})`,
  `  --start-time <iso>   Strict UTC start time (default: ${DEFAULT_OPTIONS.startTime})`,
  '  --with-coverage      Emit coverage snapshot, coverage.updated.v1, and coverage.gaps.v1 messages (S3-12)',
  `  --long-run           Emit a 2-hour (${LONG_RUN_DURATION_MIN} min) run with coverage for performance checks`,
  '  --scenario alerts    Sprint 7 alerts scenario (4 participants, 2 min; only --seed and --start-time apply, S7-02)',
  '  --out <file>         Output file path (default: stdout)',
  '  -h, --help           Show this help text',
].join('\n');
