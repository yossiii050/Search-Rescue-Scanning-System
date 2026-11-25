import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** Read a JSON file of the repository (tests run with the app folder as the working directory). */
export function readRepoJson(relativeToRepoRoot: string): unknown {
  return JSON.parse(readFileSync(resolve(process.cwd(), '../..', relativeToRepoRoot), 'utf8'));
}
