// Runtime validators over the generated schemas. They check data against the same JSON Schemas the
// types are generated from, so a fixture that passes here has the shape the generated types promise.

import _Ajv2020 from 'ajv/dist/2020.js';
import _addFormats from 'ajv-formats';
import type { ErrorObject, ValidateFunction } from 'ajv';
import { liveMessageVariants, schemas } from './generated/schemas.js';
import type {
  AnyLiveMessage,
  CoverageSnapshot,
  MockFixture,
  OperationsSnapshot,
  TelemetrySnapshot,
} from './generated/types.js';

// ajv and ajv-formats are CommonJS: under NodeNext the default import is the module object.
const Ajv2020 = _Ajv2020 as unknown as typeof _Ajv2020.default;
const addFormats = _addFormats as unknown as typeof _addFormats.default;

export interface ValidationIssue {
  /** JSON pointer into the validated data, for example `/messages/3/message/data/items/0/lat`. */
  path: string;
  message: string;
}

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; issues: ValidationIssue[] };

type SchemaFile = 'common' | 'location' | 'downlink' | 'c2' | 'events' | 'operations' | 'identity';

let ajvInstance: InstanceType<typeof Ajv2020> | undefined;
function ajv(): InstanceType<typeof Ajv2020> {
  if (!ajvInstance) {
    const instance = new Ajv2020({ strict: true, allErrors: true });
    addFormats(instance);
    instance.addKeyword({ keyword: 'x-classification', schemaType: 'string' });
    for (const schema of schemas) instance.addSchema(schema);
    ajvInstance = instance;
  }
  return ajvInstance;
}

function compiled(file: SchemaFile, definition: string): ValidateFunction {
  const schema = schemas.find((s) => (s as { $id?: string }).$id?.endsWith(`/${file}.schema.json`));
  const id = (schema as { $id?: string } | undefined)?.$id;
  const validate = id ? ajv().getSchema(`${id}#/$defs/${definition}`) : undefined;
  if (!validate) throw new Error(`Unknown definition ${definition} in ${file}.schema.json`);
  return validate;
}

function toIssues(errors: ErrorObject[] | null | undefined, prefix = ''): ValidationIssue[] {
  return (errors ?? []).map((e) => ({
    path: `${prefix}${e.instancePath}`,
    message: e.message ?? 'invalid',
  }));
}

/** A validator for one definition of the contract schemas, typed with its generated type. */
export function validatorFor<T>(
  file: SchemaFile,
  definition: string,
): (data: unknown) => ValidationResult<T> {
  let validate: ValidateFunction | undefined;
  return (data) => {
    validate ??= compiled(file, definition);
    return validate(data)
      ? { ok: true, value: data as T }
      : { ok: false, issues: toIssues(validate.errors) };
  };
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Validate a live message (ICD-002 section 3). The message `type` selects the variant, so errors
 * point at the real problem instead of listing every variant that did not match.
 */
export function validateLiveMessage(data: unknown, prefix = ''): ValidationResult<AnyLiveMessage> {
  const type = isRecord(data) ? data.type : undefined;
  const variant = typeof type === 'string' ? liveMessageVariants[type] : undefined;
  if (!variant) {
    return {
      ok: false,
      issues: [
        { path: `${prefix}/type`, message: `unknown live message type ${JSON.stringify(type)}` },
      ],
    };
  }
  const validate = compiled('c2', variant);
  return validate(data)
    ? { ok: true, value: data as AnyLiveMessage }
    : { ok: false, issues: toIssues(validate.errors, prefix) };
}

export const validateTelemetrySnapshot = validatorFor<TelemetrySnapshot>('c2', 'TelemetrySnapshot');
export const validateCoverageSnapshot = validatorFor<CoverageSnapshot>('c2', 'CoverageSnapshot');
export const validateOperationsSnapshot = validatorFor<OperationsSnapshot>(
  'c2',
  'OperationsSnapshot',
);
const validateMockFixtureShape = validatorFor<MockFixture>('c2', 'MockFixture');

/**
 * Validate a Sprint 1 mock fixture (ICD-002 section 6): the shape, every snapshot, every live
 * message against its own variant, and that the messages are in play order (`offsetMs` ascending).
 * Used by tests and CI for every fixture that `MockFeed` plays.
 */
export function validateFixture(data: unknown): ValidationResult<MockFixture> {
  const shape = validateMockFixtureShape(data);
  if (shape.ok) {
    const issues = playOrderIssues(shape.value);
    return issues.length === 0 ? shape : { ok: false, issues };
  }

  // Replace the noisy oneOf errors for messages by focused ones.
  const issues: ValidationIssue[] = [];
  if (isRecord(data)) {
    const snapshots = isRecord(data.snapshots) ? data.snapshots : undefined;
    const checks: [string, (d: unknown) => ValidationResult<unknown>][] = [
      ['telemetry', validateTelemetrySnapshot],
      ['coverage', validateCoverageSnapshot],
      ['operations', validateOperationsSnapshot],
    ];
    for (const [name, check] of checks) {
      if (snapshots && name in snapshots) {
        const result = check(snapshots[name]);
        if (!result.ok)
          issues.push(...result.issues.map((i) => ({ ...i, path: `/snapshots/${name}${i.path}` })));
      }
    }
    if (Array.isArray(data.messages)) {
      data.messages.forEach((entry, i) => {
        if (!isRecord(entry)) {
          issues.push({ path: `/messages/${i}`, message: 'must be an object' });
          return;
        }
        if (!Number.isInteger(entry.offsetMs) || (entry.offsetMs as number) < 0) {
          issues.push({ path: `/messages/${i}/offsetMs`, message: 'must be an integer >= 0' });
        }
        const result = validateLiveMessage(entry.message, `/messages/${i}/message`);
        if (!result.ok) issues.push(...result.issues);
      });
    }
  }
  // Anything the focused checks do not cover (missing top-level fields, wrong version, ...).
  const covered = (path: string) =>
    path.startsWith('/snapshots/') || /^\/messages\/\d+\/message(\/|$)/.test(path);
  for (const issue of shape.issues) {
    if (!covered(issue.path) && issue.message !== 'must match exactly one schema in oneOf')
      issues.push(issue);
  }
  return { ok: false, issues: issues.length > 0 ? issues : shape.issues };
}

function playOrderIssues(fixture: MockFixture): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  let previous = -1;
  fixture.messages.forEach((entry, i) => {
    if (entry.offsetMs < previous) {
      issues.push({
        path: `/messages/${i}/offsetMs`,
        message: `messages must be in play order, but ${entry.offsetMs} < previous ${previous}`,
      });
    }
    previous = Math.max(previous, entry.offsetMs);
  });
  return issues;
}

export function formatIssues(issues: ValidationIssue[]): string {
  return issues.map((i) => `  ${i.path || '/'}: ${i.message}`).join('\n');
}
