#!/usr/bin/env node
// sar-validate-fixture <file...>: validate mock fixtures against the contracts (exit 1 on failure).

import { readFileSync } from 'node:fs';
import { formatIssues, validateFixture } from './validate.js';

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error('Usage: sar-validate-fixture <fixture.json> [more.json ...]');
  process.exit(2);
}

let failed = false;
for (const file of files) {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    failed = true;
    console.error(`INVALID ${file}\n  cannot read JSON: ${(error as Error).message}`);
    continue;
  }
  const result = validateFixture(data);
  if (result.ok) {
    console.log(`OK      ${file}`);
  } else {
    failed = true;
    console.error(`INVALID ${file}\n${formatIssues(result.issues)}`);
  }
}
process.exit(failed ? 1 : 0);
