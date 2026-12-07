// i18n checks (conventions c2-web.md A23 and A24):
//   - all languages have the same namespaces and keys
//   - keys used in source (`t('namespace:key')`) exist, and defined keys are used (codes and field-codes are dynamic)
//   - every code in the contracts has a translation in every language

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkCodes,
  collectContractCodes,
  compareLanguages,
  compareWithSource,
  extractKeys,
  loadLocales,
} from './lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const pkgRoot = join(here, '..');
const repoRoot = join(pkgRoot, '..', '..');

function sourceFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (['node_modules', 'dist', 'generated'].includes(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name)) out.push(path); // tests may reference missing keys on purpose
  }
  return out;
}

const locales = loadLocales(join(pkgRoot, 'locales'));
const referenced = ['c2-web', 'field-web']
  .map((app) => join(repoRoot, 'apps', app, 'src'))
  .flatMap((dir) => (statSync(dir, { throwIfNoEntry: false }) ? sourceFiles(dir) : []))
  .flatMap((file) => extractKeys(readFileSync(file, 'utf8')));

const problems = [
  ...compareLanguages(locales),
  ...compareWithSource(locales, referenced),
  ...checkCodes(locales, collectContractCodes(join(repoRoot, 'contracts'))),
];

if (problems.length > 0) {
  console.error('i18n checks failed:');
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(
  `i18n checks passed: ${Object.keys(locales).join(', ')}; ${new Set(referenced).size} keys used in source.`,
);
