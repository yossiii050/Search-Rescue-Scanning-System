#!/usr/bin/env node
// Demo steps 2 to 11 of Sprint 6 at the API level (S6-11). Needs the stack of `docker compose --profile full up`. Exits non-zero with the reason when a step fails.
import { runSprint6 } from './sprint6-lib.mjs';

const result = await runSprint6((step, message) =>
  console.log(`[sprint6-demo] step ${step}: ${message}`),
);
console.log(
  `[sprint6-demo] done: incident ${result.incident}, log types: ${[...new Set(result.entries.map((e) => e.type))].sort().join(', ')}`,
);
