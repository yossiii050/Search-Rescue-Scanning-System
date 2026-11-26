// Generates the .NET contract code in src/Sar.Contracts/Generated from contracts/ (ADR-0004, S2-04):
//   Models.g.cs    records for every definition of contracts/schemas/*.schema.json and every event
//                  schema of contracts/asyncapi/*.yaml
//   Clients.g.cs   one HTTP client per contracts/openapi/*.yaml (operations from the paths)
//
//   node libs/contracts/scripts/generate.mjs           write the files
//   node libs/contracts/scripts/generate.mjs --check   fail if the committed files differ (CI drift check)
//
// The generated files are never edited by hand. Rules (docs/conventions/dotnet.md section 9):
//   - object schemas become sealed records; required properties are `required`, optional ones nullable
//   - allOf is flattened; a oneOf of objects with a const `type` becomes an abstract record with
//     System.Text.Json polymorphism on `type`
//   - date-time fields use ContractTimeConverter (lenient input, strict output, OQ-007)
//   - GeoJSON geometry and free-form objects are `JsonElement`
//   - validation keywords (minimum, pattern, ...) are not generated; the JSON Schemas and the contract
//     checks enforce them

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const here = dirname(fileURLToPath(import.meta.url));
const pkgRoot = join(here, '..');
const contracts = join(pkgRoot, '..', '..', 'contracts');
const outDir = join(pkgRoot, 'src', 'Sar.Contracts', 'Generated');
const NS = 'Sar.Contracts';

const list = (dir, re) =>
  readdirSync(join(contracts, dir))
    .filter((f) => re.test(f))
    .sort();

// ---------------------------------------------------------------- collect definitions

/** name -> { schema, origin } */
const defs = new Map();
const addDef = (name, schema, origin) => {
  if (defs.has(name))
    throw new Error(`Duplicate definition "${name}" (${origin} and ${defs.get(name).origin})`);
  defs.set(name, { schema, origin });
};

for (const file of list('schemas', /\.schema\.json$/)) {
  const doc = JSON.parse(readFileSync(join(contracts, 'schemas', file), 'utf8'));
  for (const [name, schema] of Object.entries(doc.$defs ?? {})) addDef(name, schema, file);
}
for (const file of list('asyncapi', /\.ya?ml$/)) {
  const doc = parse(readFileSync(join(contracts, 'asyncapi', file), 'utf8'));
  for (const [name, schema] of Object.entries(doc.components?.schemas ?? {})) {
    if (name.endsWith('Event')) addDef(name, schema, file); // typed event envelopes
  }
}

const refName = (ref) => ref.split('/').pop();
const resolve = (schema) => {
  let s = schema;
  while (s && s.$ref) {
    const target = defs.get(refName(s.$ref));
    if (!target) throw new Error(`Unresolved $ref ${s.$ref}`);
    s = target.schema;
  }
  return s;
};

// ---------------------------------------------------------------- type mapping

const JSON_ELEMENT = /^(GeoJson|Position$)/;
const pascal = (name) =>
  name
    .replace(/(^|[-_])(\w)/g, (_, __, c) => c.toUpperCase())
    .replace(/^\w/, (c) => c.toUpperCase());
const KEYWORDS = new Set([
  'object',
  'string',
  'event',
  'params',
  'namespace',
  'operator',
  'default',
  'checked',
  'base',
  'class',
  'in',
  'out',
  'ref',
  'lock',
  'fixed',
]);
const ident = (s) => (KEYWORDS.has(s) ? `@${s}` : s);

/** Flatten allOf into one object schema: { properties, required } */
function flatten(schema) {
  if (schema.$ref) return flatten(resolve(schema));
  if (Array.isArray(schema.oneOf)) return flattenUnion(schema);
  if (!schema.allOf)
    return { properties: { ...(schema.properties ?? {}) }, required: [...(schema.required ?? [])] };
  const out = { properties: {}, required: [] };
  for (const part of schema.allOf) {
    const f = flatten(part);
    for (const [k, v] of Object.entries(f.properties))
      out.properties[k] = { ...(out.properties[k] ?? {}), ...v };
    for (const r of f.required) if (!out.required.includes(r)) out.required.push(r);
  }
  return out;
}

/**
 * A oneOf used inside an allOf (for example a bus event that embeds a whole PriorityEvent): the merged
 * view of all variants. A property is required only if every variant requires it; properties that
 * differ between variants (the discriminator, the payload) become a plain string or a JsonElement.
 */
function flattenUnion(schema) {
  const variants = schema.oneOf.map((v) => flatten(v));
  const names = [...new Set(variants.flatMap((v) => Object.keys(v.properties)))];
  const properties = {};
  for (const name of names) {
    const forms = variants.map((v) => v.properties[name]).filter(Boolean);
    const same = forms.every((f) => JSON.stringify(f) === JSON.stringify(forms[0]));
    if (same) properties[name] = forms[0];
    else if (forms.every((f) => typeof f.const === 'string')) properties[name] = { type: 'string' };
    else properties[name] = {};
  }
  const required = names.filter((n) => variants.every((v) => v.required.includes(n)));
  return { properties, required };
}

const isObjectDef = (schema) => {
  const s = schema.$ref ? resolve(schema) : schema;
  return (s.type === 'object' && (s.properties || s.allOf)) || (s.allOf && true);
};
const isUnion = (s) => Array.isArray(s.oneOf) && s.oneOf.every((v) => v.$ref);

/** C# type of a property schema, and whether it is a value type (for `?`). */
function csType(schema, ctx) {
  if (schema.$ref) {
    const name = refName(schema.$ref);
    if (JSON_ELEMENT.test(name)) return { t: 'JsonElement', value: true, converter: null };
    const target = resolve(schema);
    if (name === 'Time' || name === 'TimeInput')
      return { t: 'DateTimeOffset', value: true, converter: 'ContractTimeConverter' };
    if (target.type === 'string')
      return {
        t: target.format === 'uuid' ? 'Guid' : 'string',
        value: target.format === 'uuid',
        converter: null,
      };
    if (target.type === 'integer') return { t: 'long', value: true, converter: null };
    if (target.type === 'number') return { t: 'double', value: true, converter: null };
    if (target.type === 'boolean') return { t: 'bool', value: true, converter: null };
    if (
      target.type === 'array' ||
      (target.type === 'object' && !target.properties && !target.allOf)
    )
      return csType(target, ctx);
    return { t: name, value: false, converter: null };
  }
  switch (schema.type) {
    case 'string':
      if (schema.format === 'uuid') return { t: 'Guid', value: true, converter: null };
      if (schema.format === 'date-time')
        return { t: 'DateTimeOffset', value: true, converter: 'ContractTimeConverter' };
      return { t: 'string', value: false, converter: null };
    case 'integer':
      return { t: 'long', value: true, converter: null };
    case 'number':
      return { t: 'double', value: true, converter: null };
    case 'boolean':
      return { t: 'bool', value: true, converter: null };
    case 'array': {
      const inner = csType(schema.items ?? {}, ctx);
      return {
        t: `IReadOnlyList<${inner.t}${inner.value && inner.t !== 'JsonElement' && false ? '?' : ''}>`,
        value: false,
        converter: null,
      };
    }
    case 'object':
      return { t: 'JsonElement', value: true, converter: null };
    default:
      return { t: 'JsonElement', value: true, converter: null };
  }
}

const doc = (text, indent) => {
  if (!text) return '';
  const lines = String(text)
    .trim()
    .split('\n')
    .map(
      (l) => `${indent}/// ${l.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}`,
    );
  return `${indent}/// <summary>\n${lines.join('\n')}\n${indent}/// </summary>\n`;
};

// ---------------------------------------------------------------- models

const unionOf = new Map(); // variant name -> { base, discriminator value }
const unions = [];
for (const [name, { schema }] of defs) {
  if (!isUnion(schema) || JSON_ELEMENT.test(name)) continue;
  const variants = schema.oneOf.map((v) => refName(v.$ref));
  const values = variants.map((v) => {
    const f = flatten(defs.get(v).schema);
    return f.properties.type?.const;
  });
  if (values.every((x) => typeof x === 'string')) {
    unions.push({ name, variants, values });
    variants.forEach((v, i) => unionOf.set(v, { base: name, value: values[i] }));
  }
}
const unionNames = new Set(unions.map((u) => u.name));

function emitRecord(name, schema) {
  const flat = flatten(schema);
  const union = unionOf.get(name);
  const base = union ? ` : ${union.base}` : '';
  let out = doc(resolve(schema).description ?? schema.description, '    ');
  out += `    public sealed partial record ${name}${base}\n    {\n`;
  if (union) {
    out += `        /// <summary>Discriminator value <c>${union.value}</c>.</summary>\n        [JsonIgnore]\n        public const string TypeValue = "${union.value}";\n\n`;
  }
  for (const [prop, ps] of Object.entries(flat.properties)) {
    if (union && prop === 'type') continue;
    const required = flat.required.includes(prop);
    const merged = ps;
    const ct = csType(merged, {});
    const pname = ident(pascal(prop));
    let type = ct.t;
    const isConst = typeof merged.const === 'string' && ct.t === 'string';
    out += doc(merged.description, '        ');
    out += `        [JsonPropertyName("${prop}")]\n`;
    if (ct.converter) out += `        [JsonConverter(typeof(${ct.converter}))]\n`;
    if (isConst) {
      out += `        public string ${pname} { get; init; } = "${merged.const}";\n\n`;
      continue;
    }
    if (!required) {
      out += `        [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]\n`;
      type = `${type}?`;
      out += `        public ${type} ${pname} { get; init; }\n\n`;
    } else {
      out += `        public required ${type} ${pname} { get; init; }\n\n`;
    }
  }
  out = out.replace(/\n\n$/, '\n');
  out += '    }\n\n';
  return out;
}

let models = '';
for (const [name, { schema }] of [...defs].sort(([a], [b]) => a.localeCompare(b))) {
  if (JSON_ELEMENT.test(name)) continue;
  if (unionNames.has(name)) continue;
  const s = schema;
  if (!(s.properties || s.allOf)) continue; // aliases (Uuid, Time, Code, arrays, ...) are inlined at use sites
  models += emitRecord(name, s);
}
for (const u of unions) {
  let attrs = `    [JsonPolymorphic(TypeDiscriminatorPropertyName = "type")]\n`;
  u.variants.forEach(
    (v, i) => (attrs += `    [JsonDerivedType(typeof(${v}), "${u.values[i]}")]\n`),
  );
  models +=
    doc(defs.get(u.name).schema.description, '    ') +
    attrs +
    `    public abstract partial record ${u.name};\n\n`;
}

const header = `// <auto-generated>
// Generated by libs/contracts/scripts/generate.mjs from contracts/. Do not edit.
// </auto-generated>
#nullable enable
#pragma warning disable
`;

const modelsCs = `${header}using System.Text.Json;
using System.Text.Json.Serialization;

namespace ${NS};

${models.replace(/\n\n$/, '\n')}`.replace(/\n    /g, '\n    ');

// ---------------------------------------------------------------- clients

const resolveParam = (p, comps) => (p.$ref ? comps.parameters[refName(p.$ref)] : p);
let clientsCs = `${header}using System.Net.Http.Json;
using System.Text.Json;

namespace ${NS};

`;
for (const file of list('openapi', /\.v1\.ya?ml$/)) {
  const spec = parse(readFileSync(join(contracts, 'openapi', file), 'utf8'));
  const comps = spec.components ?? {};
  const clientName = `${pascal(file.replace(/\.v1\.ya?ml$/, ''))}Client`;
  let methods = '';
  for (const [path, item] of Object.entries(spec.paths)) {
    for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
      const op = item[method];
      if (!op) continue;
      const params = (op.parameters ?? [])
        .map((p) => resolveParam(p, comps))
        .filter((p) => p.in !== 'header');
      const body = op.requestBody?.content?.['application/json']?.schema;
      const okCode = Object.keys(op.responses).find((c) => c.startsWith('2'));
      const okSchema = op.responses[okCode]?.content?.['application/json']?.schema;
      const args = [];
      for (const p of params.filter((x) => x.required))
        args.push(`${csType(p.schema, {}).t} ${ident(p.name)}`);
      if (body) args.push(`${csType(body, {}).t} request`);
      for (const p of params.filter((x) => !x.required))
        args.push(`${csType(p.schema, {}).t}? ${ident(p.name)} = null`);
      args.push('CancellationToken cancellationToken = default');
      const ret = okSchema ? `Task<${csType(okSchema, {}).t}>` : 'Task';
      let route = path.replace(
        /\{(\w+)\}/g,
        (_, n) => `{Uri.EscapeDataString(${ident(n)}.ToString()!)}`,
      );
      const query = params.filter((p) => p.in === 'query');
      methods += doc(`${op.summary ?? op.operationId} (${method.toUpperCase()} ${path}).`, '    ');
      methods += `    public async ${ret} ${pascal(op.operationId)}Async(${args.join(', ')})\n    {\n`;
      if (query.length) {
        methods += `        var queryParts = new List<string>();\n`;
        for (const q of query) {
          const n = ident(q.name);
          const isTime = ['Time', 'TimeInput'].includes(q.schema?.$ref?.split('/').pop());
          // A time is sent in the strict wire form; a repeatable parameter once per value.
          const one = (v) =>
            isTime
              ? `Uri.EscapeDataString(${v}.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", System.Globalization.CultureInfo.InvariantCulture))`
              : `Uri.EscapeDataString(${v}.ToString()!)`;
          if (q.schema?.type === 'array') {
            methods += `        if (${n} is not null) foreach (var item in ${n}) queryParts.Add($"${q.name}={${one('item')}}");\n`;
          } else if (q.required) {
            methods += `        queryParts.Add($"${q.name}={${one(n)}}");\n`;
          } else {
            methods += `        if (${n} is not null) queryParts.Add($"${q.name}={${one(isTime ? `${n}.Value` : n)}}");\n`;
          }
        }
        methods += `        var uri = $"${route}" + (queryParts.Count > 0 ? "?" + string.Join('&', queryParts) : string.Empty);\n`;
      } else {
        methods += `        var uri = $"${route}";\n`;
      }
      methods += `        using var message = new HttpRequestMessage(HttpMethod.${pascal(method)}, new Uri(uri, UriKind.Relative));\n`;
      if (body)
        methods += `        message.Content = JsonContent.Create(request, options: ContractJson.Options);\n`;
      methods += `        using var response = await _http.SendAsync(message, cancellationToken).ConfigureAwait(false);\n`;
      methods += `        await SarApiException.ThrowIfFailedAsync(response, cancellationToken).ConfigureAwait(false);\n`;
      if (okSchema) {
        methods += `        return (await response.Content.ReadFromJsonAsync<${csType(okSchema, {}).t}>(ContractJson.Options, cancellationToken).ConfigureAwait(false))!;\n`;
      }
      methods += `    }\n\n`;
    }
  }
  clientsCs += `${doc(`${spec.info.title}: generated client of contracts/openapi/${file}. Errors are thrown as SarApiException.`, '')}public sealed class ${clientName}(HttpClient http)\n{\n    private readonly HttpClient _http = http;\n\n${methods.replace(/\n\n$/, '\n')}}\n\n`;
}

const outputs = { 'Models.g.cs': modelsCs, 'Clients.g.cs': clientsCs.replace(/\n\n$/, '\n') };

if (process.argv.includes('--check')) {
  const stale = Object.entries(outputs).filter(([name, content]) => {
    const file = join(outDir, name);
    return !existsSync(file) || readFileSync(file, 'utf8') !== content;
  });
  if (stale.length > 0) {
    console.error(
      `Generated .NET contract code is out of date: ${stale.map(([n]) => `libs/contracts/src/Sar.Contracts/Generated/${n}`).join(', ')}.\n` +
        'Run `node libs/contracts/scripts/generate.mjs` and commit the result.',
    );
    process.exit(1);
  }
  console.log('Generated .NET contract code is up to date.');
} else {
  mkdirSync(outDir, { recursive: true });
  for (const [name, content] of Object.entries(outputs)) writeFileSync(join(outDir, name), content);
  console.log(
    `Generated ${Object.keys(outputs)
      .map((n) => `Generated/${n}`)
      .join(', ')}.`,
  );
}
