#!/usr/bin/env node
// sar-fixture-gen: generate a deterministic, contract-valid Sprint 1 MockFixture (ICD-002).

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { generateAlertsFixture } from './alerts-scenario.js';
import { generateFixture, serializeFixture } from './generator.js';
import { CLI_USAGE, DEFAULT_OPTIONS, parseCliArgs } from './options.js';

let parsed;
try {
  parsed = parseCliArgs(process.argv.slice(2));
} catch (error) {
  console.error(`Error: ${(error as Error).message}`);
  console.error('');
  console.error(CLI_USAGE);
  process.exit(2);
}

if (parsed.help) {
  console.log(CLI_USAGE);
  process.exit(0);
}

const fixture =
  parsed.scenario === 'alerts'
    ? generateAlertsFixture({
        ...(parsed.options.seed === DEFAULT_OPTIONS.seed ? {} : { seed: parsed.options.seed }),
        startTime: parsed.options.startTime,
      })
    : generateFixture(parsed.options, { enforceDemoRange: true });
const json = serializeFixture(fixture);

if (parsed.outPath) {
  try {
    mkdirSync(dirname(parsed.outPath), { recursive: true });
    writeFileSync(parsed.outPath, json, 'utf8');
  } catch (error) {
    console.error(`Error writing "${parsed.outPath}": ${(error as Error).message}`);
    process.exit(1);
  }
} else {
  process.stdout.write(json);
}
