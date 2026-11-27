// Generates src/generated/clients.ts from contracts/openapi/*.v1.yaml (ADR-0004, ADR-0008).
//   node scripts/generate.mjs           write the file
//   node scripts/generate.mjs --check   fail if the committed file differs (CI drift check)
// The generated file is never edited by hand.

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const here = dirname(fileURLToPath(import.meta.url));
const pkgRoot = join(here, '..');
const openapiDir = join(pkgRoot, '..', '..', 'contracts', 'openapi');
const outDir = join(pkgRoot, 'src', 'generated');

const specs = readdirSync(openapiDir)
  .filter((f) => /\.v1\.ya?ml$/.test(f))
  .sort();

const refName = (ref) => ref.split('/').pop();
const pascal = (name) =>
  name
    .replace(/(^|[-_])(\w)/g, (_, __, c) => c.toUpperCase())
    .replace(/^\w/, (c) => c.toUpperCase());
const camel = (name) => {
  const p = pascal(name);
  return p.charAt(0).toLowerCase() + p.slice(1);
};

function tsParamType(schema) {
  if (!schema) return 'string';
  if (schema.$ref) {
    const name = refName(schema.$ref);
    if (name === 'Uuid' || name === 'Time' || name === 'TimeInput' || name === 'Code')
      return 'string';
    return name;
  }
  // Repeatable query parameter: sent as `name=a&name=b` (OpenAPI style form, explode true).
  if (schema.type === 'array') return `${tsParamType(schema.items)}[]`;
  if (schema.type === 'integer' || schema.type === 'number') return 'number';
  if (schema.type === 'boolean') return 'boolean';
  return 'string';
}

const contractImports = new Set();
const clientDefs = [];
let usesBinaryUpload = false;
let usesBinaryDownload = false;

for (const file of specs) {
  const spec = parse(readFileSync(join(openapiDir, file), 'utf8'));
  const comps = spec.components ?? {};
  const serviceKey = camel(file.replace(/\.v1\.ya?ml$/, ''));
  const servicePascal = pascal(file.replace(/\.v1\.ya?ml$/, ''));
  const methods = [];

  for (const [path, item] of Object.entries(spec.paths ?? {})) {
    for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
      const op = item[method];
      if (!op) continue;
      const params = (op.parameters ?? [])
        .map((p) => (p.$ref ? comps.parameters?.[refName(p.$ref)] : p))
        .filter((p) => p && p.in !== 'header');
      const pathParams = params.filter((p) => p.in === 'path');
      const queryParams = params.filter((p) => p.in === 'query');
      const reqContent = op.requestBody?.content ?? {};
      const bodySchema = reqContent['application/json']?.schema;
      const bodyType = bodySchema?.$ref ? refName(bodySchema.$ref) : undefined;
      const binaryReqTypes = Object.entries(reqContent)
        .filter(([, v]) => v?.schema?.type === 'string' && v?.schema?.format === 'binary')
        .map(([mediaType]) => mediaType);
      const isBinaryUpload = !bodyType && binaryReqTypes.length > 0;
      if (bodyType) contractImports.add(bodyType);

      const okCode = Object.keys(op.responses ?? {}).find((c) => c.startsWith('2'));
      const okContent = okCode ? (op.responses[okCode]?.content ?? {}) : {};
      const okSchema = okContent['application/json']?.schema;
      const responseType = okSchema?.$ref ? refName(okSchema.$ref) : undefined;
      const binaryRespEntry = Object.entries(okContent).find(
        ([, v]) => v?.schema?.type === 'string' && v?.schema?.format === 'binary',
      );
      const isBinaryDownload = !responseType && binaryRespEntry !== undefined;
      if (responseType) contractImports.add(responseType);

      const args = [];
      for (const p of pathParams) args.push(`${p.name}: ${tsParamType(p.schema)}`);
      if (bodyType) args.push(`body: ${bodyType}`);
      if (isBinaryUpload) {
        args.push('body: Blob');
        args.push('contentType: string');
      }
      if (queryParams.length > 0) {
        const qFields = queryParams
          .map((q) => `${q.name}${q.required ? '' : '?'}: ${tsParamType(q.schema)}`)
          .join('; ');
        const anyRequired = queryParams.some((q) => q.required);
        args.push(`query${anyRequired ? '' : '?'}: { ${qFields} }`);
      }
      args.push('options?: RequestOptions');

      const routeTemplate = path.replace(/\{(\w+)\}/g, (_, n) => `\${encodeURIComponent(${n})}`);
      let retType;
      let body;
      if (isBinaryUpload) {
        usesBinaryUpload = true;
        retType = responseType ? `Promise<${responseType}>` : 'Promise<void>';
        body = `return requestBinaryUpload<${responseType ?? 'void'}>(config, '${method.toUpperCase()}', \`${routeTemplate}\`, body, contentType, { ...(options?.signal ? { signal: options.signal } : {}) });`;
      } else if (isBinaryDownload) {
        usesBinaryDownload = true;
        retType = 'Promise<Blob>';
        body = `return requestBinaryDownload(config, '${method.toUpperCase()}', \`${routeTemplate}\`, '${binaryRespEntry[0]}', { ...(options?.signal ? { signal: options.signal } : {}) });`;
      } else {
        retType = responseType ? `Promise<${responseType}>` : 'Promise<void>';
        const reqOpts = [];
        if (queryParams.length > 0) reqOpts.push('...(query ? { query } : {})');
        if (bodyType) reqOpts.push('body');
        reqOpts.push('...(options?.signal ? { signal: options.signal } : {})');
        if (!responseType) reqOpts.push('expectNoContent: true');
        body = `return requestJson<${responseType ?? 'void'}>(config, '${method.toUpperCase()}', \`${routeTemplate}\`, { ${reqOpts.join(', ')} });`;
      }

      methods.push({
        name: op.operationId,
        summary: op.summary ?? op.operationId,
        httpMethod: method.toUpperCase(),
        path,
        signature: `${op.operationId}(${args.join(', ')}): ${retType}`,
        body,
      });
    }
  }

  clientDefs.push({
    file,
    serviceKey,
    servicePascal,
    title: spec.info?.title ?? servicePascal,
    methods,
  });
}

const sortedImports = [...contractImports].sort();
const httpImports = [
  ...(usesBinaryDownload ? ['requestBinaryDownload'] : []),
  ...(usesBinaryUpload ? ['requestBinaryUpload'] : []),
  'requestJson',
  'type ApiClientConfig',
  'type RequestOptions',
];

let ts = `/* Generated by scripts/generate.mjs from contracts/openapi. Do not edit. */

import type {
${sortedImports.map((name) => `  ${name},`).join('\n')}
} from '@sar/contracts';
import { ${httpImports.join(', ')} } from '../http.js';
`;

for (const client of clientDefs) {
  ts += `
/** ${client.title}: generated client of \`contracts/openapi/${client.file}\`. */
export interface ${client.servicePascal}ApiClient {
${client.methods.map((m) => `  /** ${m.summary} (${m.httpMethod} ${m.path}). */\n  ${m.signature};`).join('\n')}
}

export function create${client.servicePascal}Client(config: ApiClientConfig): ${client.servicePascal}ApiClient {
  return {
${client.methods.map((m) => `    ${m.signature} {\n      ${m.body}\n    },`).join('\n')}
  };
}
`;
}

ts += `
export interface SarApiClient {
${clientDefs.map((c) => `  readonly ${c.serviceKey}: ${c.servicePascal}ApiClient;`).join('\n')}
}

export function createApiClient(config: ApiClientConfig): SarApiClient {
  return {
${clientDefs.map((c) => `    ${c.serviceKey}: create${c.servicePascal}Client(config),`).join('\n')}
  };
}
`;

const targetFile = join(outDir, 'clients.ts');

if (process.argv.includes('--check')) {
  if (!existsSync(targetFile) || readFileSync(targetFile, 'utf8') !== ts) {
    console.error(
      'Generated API client is out of date: src/generated/clients.ts.\n' +
        'Run `npm run generate -w @sar/api-client` and commit the result.',
    );
    process.exit(1);
  }
  console.log('Generated API client is up to date.');
} else {
  mkdirSync(outDir, { recursive: true });
  writeFileSync(targetFile, ts);
  console.log('Generated src/generated/clients.ts.');
}
