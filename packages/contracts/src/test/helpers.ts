import { readFileSync, readdirSync } from 'node:fs';

// dist/test/*.js -> package root is two levels up, the repository root four.
const fixtures = new URL('../../test-fixtures/', import.meta.url);
const examples = new URL('../../../../contracts/examples/', import.meta.url);

export const fixturePath = (name: string): string => new URL(name, fixtures).pathname;
export const readFixture = (name: string): unknown =>
  JSON.parse(readFileSync(fixturePath(name), 'utf8'));
export const readExample = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(name, examples), 'utf8'));
export const exampleNames = (prefix: string): string[] =>
  readdirSync(examples)
    .filter((n) => n.startsWith(prefix) && n.endsWith('.json'))
    .sort();
export const fixtureNames = (prefix: string): string[] =>
  readdirSync(fixtures)
    .filter((n) => n.startsWith(prefix) && n.endsWith('.json'))
    .sort();
