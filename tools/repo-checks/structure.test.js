import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const path = (...p) => join(root, ...p);

// ADR-0012 §1 top-level folders (plus `tools`, see tools/README.md).
const folders = [
  'docs',
  'contracts',
  'services',
  'simulator',
  'edge-gateway',
  'apps',
  'packages',
  'libs',
  'deploy',
  'spikes',
  'tools',
];

for (const folder of folders) {
  test(`${folder}/ has a README.md`, () => {
    assert.ok(existsSync(path(folder, 'README.md')), `missing ${folder}/README.md`);
  });
}

test('contracts has openapi, asyncapi and schemas folders', () => {
  for (const sub of ['openapi', 'asyncapi', 'schemas']) {
    assert.ok(existsSync(path('contracts', sub)), `missing contracts/${sub}`);
  }
});

test('global.json pins a .NET 10 SDK', () => {
  const g = JSON.parse(readFileSync(path('global.json'), 'utf8'));
  assert.match(g.sdk.version, /^10\./);
});

test('pre-push hook exists and blocks main', () => {
  const hook = readFileSync(path('.githooks', 'pre-push'), 'utf8');
  assert.match(hook, /refs\/heads\/main/);
});

test('setup scripts enable the versioned hooks', () => {
  for (const f of ['setup.sh', 'setup.ps1']) {
    assert.match(readFileSync(path('scripts', f), 'utf8'), /core\.hooksPath \.githooks/);
  }
});

test('devcontainer provides the toolchain, runs setup, and forwards ports', () => {
  const dc = JSON.parse(readFileSync(path('.devcontainer', 'devcontainer.json'), 'utf8'));
  const features = Object.keys(dc.features).join(' ');
  for (const f of ['/dotnet:', '/node:', '/docker-in-docker:', '/github-cli:', '/claude-code:']) {
    assert.ok(features.includes(f), `missing devcontainer feature ${f}`);
  }
  assert.match(dc.features['ghcr.io/devcontainers/features/dotnet:2'].version, /^10\./);
  assert.match(dc.postCreateCommand, /scripts\/setup\.sh/);
  // C2 app (Vite), PostgreSQL, NATS client and monitoring, Aspire UI and OTLP.
  for (const port of [5173, 5432, 4222, 8222, 18888, 4317]) {
    assert.ok(dc.forwardPorts.includes(port), `port ${port} is not forwarded`);
  }
});

test('forwarded infra ports match the Compose defaults', () => {
  const compose = readFileSync(path('deploy', 'compose', 'compose.yaml'), 'utf8');
  for (const port of ['5432', '4222', '8222', '18888', '4317']) {
    assert.ok(compose.includes(`:-${port}}`), `compose default port ${port} not found`);
  }
});

// S5-01 (OQ-027): the former authorization reason codes are no longer emitted anywhere (ICD-005 §1.9).
test('no source file uses the former authorization reason codes', async () => {
  const { readdirSync, statSync } = await import('node:fs');
  const former = [
    'auth.token' + '-invalid',
    'capability' + '.missing',
    'capability' + '.scope-not-satisfied',
  ];
  const skip = new Set(['node_modules', 'obj', 'bin', '.git', 'dist', 'coverage-report']);
  const hits = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (skip.has(name)) continue;
      const full = join(dir, name);
      if (statSync(full).isDirectory()) {
        walk(full);
      } else if (
        /\.(cs|ts|tsx|mjs|js|json|yaml|yml|md)$/.test(name) &&
        full !== fileURLToPath(import.meta.url)
      ) {
        const text = readFileSync(full, 'utf8');
        for (const code of former) if (text.includes(code)) hits.push(`${full}: ${code}`);
      }
    }
  };
  for (const folder of [
    'libs',
    'services',
    'tools',
    'tests',
    'contracts',
    'apps',
    'packages',
    'edge-gateway',
    'simulator',
    'deploy',
  ]) {
    if (existsSync(path(folder))) walk(path(folder));
  }
  assert.deepEqual(hits, []);
});
