import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// dist/test/*.js -> package root is two levels up, the repository root four.
const fixtures = new URL('../../test-fixtures/', import.meta.url);
const examples = new URL('../../../../contracts/examples/', import.meta.url);

export const fixturePath = (name: string): string => fileURLToPath(new URL(name, fixtures));
export const readFixture = (name: string): unknown =>
  JSON.parse(readFileSync(fixturePath(name), 'utf8'));
export const readExample = (name: string): unknown =>
  JSON.parse(readFileSync(fileURLToPath(new URL(name, examples)), 'utf8'));
export const exampleNames = (prefix: string): string[] =>
  readdirSync(fileURLToPath(examples))
    .filter((n) => n.startsWith(prefix) && n.endsWith('.json'))
    .sort();
export const fixtureNames = (prefix: string): string[] =>
  readdirSync(fileURLToPath(fixtures))
    .filter((n) => n.startsWith(prefix) && n.endsWith('.json'))
    .sort();
