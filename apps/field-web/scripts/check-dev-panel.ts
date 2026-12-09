// Fails when a production build contains the developer panel (S8-02: dev builds only, tree-shaken from production).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Text that exists only in the developer panel's code. */
export const DEV_PANEL_SIGNATURES = ['sar-dev-panel', 'Developer panel', 'dev-panel'];

/** The built files under `dir` that contain developer panel code. */
export function filesWithDevPanel(dir: string): string[] {
  const found: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) found.push(...filesWithDevPanel(path));
    else if (/\.(js|mjs|css|html)$/.test(name)) {
      const text = readFileSync(path, 'utf8');
      if (DEV_PANEL_SIGNATURES.some((s) => text.includes(s))) found.push(path);
    }
  }
  return found;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dist = fileURLToPath(new URL('../dist', import.meta.url));
  const found = filesWithDevPanel(dist);
  if (found.length > 0) {
    console.error('The production build contains the developer panel:');
    for (const file of found) console.error(`  - ${file}`);
    process.exit(1);
  }
  console.log('Developer panel check passed: no developer panel code in dist/.');
}
