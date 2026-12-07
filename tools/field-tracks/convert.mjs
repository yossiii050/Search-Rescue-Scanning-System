#!/usr/bin/env node

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const columns = ['tMs', 'lat', 'lon', 'accM', 'speedMps', 'heading', 'altM'];

function fail(message) {
  throw new Error(message);
}

function safeName(value) {
  const normalized = value
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return normalized || 'track';
}

function extractSessions(report) {
  const sessions = report?.coverageLab;
  if (!sessions || typeof sessions !== 'object' || Array.isArray(sessions)) {
    fail('Input must be a spike report with an object-valued coverageLab field.');
  }
  return Object.entries(sessions).filter(([, value]) => value?.rawFixesSampled);
}

function rowToFix(row, index, sessionName) {
  if (Array.isArray(row)) {
    if (row.length < 4)
      fail(`Session "${sessionName}" row ${index + 1} has fewer than four columns.`);
    return {
      t: row[0],
      lat: row[1],
      lon: row[2],
      accuracyM: row[3],
      ...(row[4] == null ? {} : { speedMps: row[4] }),
      ...(row[5] == null ? {} : { headingDeg: row[5] }),
      ...(row[6] == null ? {} : { altitudeM: row[6] }),
    };
  }

  if (row && typeof row === 'object') {
    return {
      t: row.t ?? row.tMs,
      lat: row.lat,
      lon: row.lon,
      accuracyM: row.accuracyM ?? row.accM,
      ...(row.speedMps == null ? {} : { speedMps: row.speedMps }),
      ...(row.headingDeg == null && row.heading == null
        ? {}
        : { headingDeg: row.headingDeg ?? row.heading }),
      ...(row.altitudeM == null && row.altM == null
        ? {}
        : { altitudeM: row.altitudeM ?? row.altM }),
    };
  }

  fail(`Session "${sessionName}" row ${index + 1} is not a fix.`);
}

function validateFix(fix, sessionName, index) {
  const prefix = `Session "${sessionName}" fix ${index + 1}`;
  for (const key of ['t', 'lat', 'lon', 'accuracyM']) {
    if (typeof fix[key] !== 'number' || !Number.isFinite(fix[key])) {
      fail(`${prefix} must have a finite numeric ${key}.`);
    }
  }
  if (fix.t < 0) fail(`${prefix} has a negative timestamp.`);
  if (fix.lat < -90 || fix.lat > 90) fail(`${prefix} latitude is outside [-90, 90].`);
  if (fix.lon < -180 || fix.lon > 180) fail(`${prefix} longitude is outside [-180, 180].`);
  if (fix.accuracyM < 0) fail(`${prefix} has negative accuracy.`);
  for (const key of ['speedMps', 'headingDeg', 'altitudeM']) {
    if (fix[key] !== undefined && (typeof fix[key] !== 'number' || !Number.isFinite(fix[key]))) {
      fail(`${prefix} must have a finite numeric ${key}.`);
    }
  }
  if (fix.speedMps !== undefined && fix.speedMps < 0) fail(`${prefix} has negative speed.`);
  if (fix.headingDeg !== undefined && (fix.headingDeg < 0 || fix.headingDeg >= 360)) {
    fail(`${prefix} heading is outside [0, 360).`);
  }
}

export function convertSession(sessionName, session, source) {
  if (typeof source !== 'string' || source.length === 0) fail('Source must be a non-empty string.');
  const sampled = session?.rawFixesSampled;
  if (!Array.isArray(sampled?.rows))
    fail(`Session "${sessionName}" has no rawFixesSampled.rows array.`);
  const indices = sampled.columns ?? columns;
  const fixes = sampled.rows.map((row, index) => {
    let values = row;
    if (Array.isArray(row) && Array.isArray(indices)) {
      values = Object.fromEntries(indices.map((column, columnIndex) => [column, row[columnIndex]]));
    }
    return rowToFix(values, index, sessionName);
  });

  fixes.forEach((fix, index) => validateFix(fix, sessionName, index));
  fixes.sort((left, right) => left.t - right.t);

  const uniqueFixes = [];
  for (const fix of fixes) {
    const previous = uniqueFixes.at(-1);
    if (!previous || previous.t !== fix.t) {
      uniqueFixes.push(fix);
    } else if (fix.accuracyM < previous.accuracyM) {
      uniqueFixes[uniqueFixes.length - 1] = fix;
    }
  }
  if (uniqueFixes.length === 0) fail(`Session "${sessionName}" has no fixes.`);

  const startTime = uniqueFixes[0].t;
  return {
    formatVersion: 1,
    name: sessionName,
    source,
    fixes: uniqueFixes.map((fix) => ({ ...fix, t: fix.t - startTime })),
  };
}

export function convertReport(report, source) {
  const entries = extractSessions(report);
  if (entries.length === 0) fail('No coverageLab sessions with sampled fixes were found.');
  return entries.map(([name, session]) => ({
    fileName: `${safeName(name)}.json`,
    track: convertSession(name, session, source),
  }));
}

function parseArgs(args) {
  const options = { source: 'coverageLab' };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--out-dir' || arg === '--source') {
      const value = args[index + 1];
      if (!value) fail(`Missing value for ${arg}.`);
      options[arg === '--out-dir' ? 'outDir' : 'source'] = value;
      index += 1;
    } else if (arg.startsWith('-')) {
      fail(`Unknown option: ${arg}`);
    } else if (options.input) {
      fail('Only one input report may be supplied.');
    } else {
      options.input = arg;
    }
  }
  if (!options.input)
    fail(
      'Usage: node tools/field-tracks/convert.mjs <report.json> [--out-dir <dir>] [--source <name>]',
    );
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const inputPath = path.resolve(options.input);
  const outputDir = path.resolve(options.outDir ?? 'apps/field-web/fixtures/tracks');
  const report = JSON.parse(await readFile(inputPath, 'utf8'));
  const converted = convertReport(report, options.source);
  await mkdir(outputDir, { recursive: true });
  await Promise.all(
    converted.map(({ fileName, track }) =>
      writeFile(path.join(outputDir, fileName), `${JSON.stringify(track, null, 2)}\n`, 'utf8'),
    ),
  );
  console.log(`Wrote ${converted.length} track(s) to ${outputDir}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
