// Reads Compose's local environment file (deploy/compose/.env, or SAR_COMPOSE_ENV_FILE) into process.env without
// shell-evaluating it, so the demo tools use the same public origins and development credentials as the stack. Variables
// already set in the environment win; empty values are skipped. Synchronous, so that importing this module first is
// enough for every module evaluated after it.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export function parseDotEnv(text) {
  const values = {};
  for (const rawLine of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;

    let value = match[2].trim();
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
      try {
        value = JSON.parse(value);
      } catch {
        value = value.slice(1, -1);
      }
    } else if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
      value = value.slice(1, -1);
    }
    values[match[1]] = value;
  }
  return values;
}

function findComposeEnv(cwd) {
  let directory = path.resolve(cwd);
  for (;;) {
    const candidate = path.join(directory, 'deploy', 'compose', '.env');
    if (existsSync(candidate)) return candidate;
    const parent = path.dirname(directory);
    if (parent === directory) return undefined;
    directory = parent;
  }
}

export function loadComposeEnv({ env = process.env, cwd = process.cwd() } = {}) {
  const explicitPath = env.SAR_COMPOSE_ENV_FILE;
  const filePath = explicitPath || findComposeEnv(cwd);
  if (!filePath) return undefined;

  let content;
  try {
    content = readFileSync(filePath, 'utf8');
  } catch {
    throw new Error(`Could not read the Compose environment file at ${filePath}.`);
  }
  for (const [key, value] of Object.entries(parseDotEnv(content))) {
    if (env[key] === undefined && value !== '') env[key] = value;
  }
  return filePath;
}

loadComposeEnv();
