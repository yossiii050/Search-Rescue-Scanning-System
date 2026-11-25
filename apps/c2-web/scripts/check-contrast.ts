// Fails when a text/background token pair of the design tokens is below 4.5:1 (NFR-904, A26).
import { readFileSync } from 'node:fs';
import { checkContrast, type ContrastPair } from '../src/shared/styles/contrast.ts';

const read = (name: string): string =>
  readFileSync(new URL(`../src/shared/styles/${name}`, import.meta.url), 'utf8');

const pairs = JSON.parse(read('contrast-pairs.json')) as ContrastPair[];
const problems = checkContrast(read('tokens.css'), pairs);

if (problems.length > 0) {
  console.error('Contrast check failed:');
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`Contrast check passed: ${pairs.length} text/background pairs are at least 4.5:1.`);
