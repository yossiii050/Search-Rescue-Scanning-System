import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffContracts } from '../src/breaking.js';

const base = () => ({
  info: { title: 'T', version: '1.0.0' },
  paths: {
    '/v1/a': {
      post: {
        responses: { 200: { description: 'ok' }, 400: { description: 'bad' } },
      },
    },
  },
  components: {
    schemas: {
      Report: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'string', 'x-classification': 'Internal' },
          note: { type: 'string', description: 'x', 'x-classification': 'Personal' },
          kind: { type: 'string', enum: ['a', 'b'], 'x-classification': 'Internal' },
        },
      },
    },
  },
});

const clone = (o) => JSON.parse(JSON.stringify(o));
const report = (doc) => doc.components.schemas.Report;

test('identical documents have no breaking changes', () => {
  assert.deepEqual(diffContracts(base(), base()), []);
});

test('additive, optional changes are allowed', () => {
  const next = clone(base());
  report(next).properties.extra = { type: 'number', 'x-classification': 'Internal' };
  next.paths['/v1/b'] = { get: { responses: { 200: { description: 'ok' } } } };
  next.paths['/v1/a'].post.responses[500] = { description: 'error' };
  report(next).properties.kind.enum.push('c');
  next.info.version = '1.1.0';
  next.info.title = 'Renamed';
  report(next).properties.note.description = 'reworded';
  assert.deepEqual(diffContracts(base(), next), []);
});

test('removing a property is breaking', () => {
  const next = clone(base());
  delete report(next).properties.note;
  assert.match(diffContracts(base(), next)[0], /properties\/note: removed/);
});

test('removing a property that is named "description" is breaking', () => {
  const old = clone(base());
  report(old).properties.description = { type: 'string', 'x-classification': 'Internal' };
  const next = clone(base());
  assert.match(diffContracts(old, next)[0], /properties\/description: removed/);
});

test('changing a type is breaking', () => {
  const next = clone(base());
  report(next).properties.id.type = 'integer';
  assert.match(diffContracts(base(), next)[0], /type: changed "string" -> "integer"/);
});

test('a new required property is breaking', () => {
  const next = clone(base());
  report(next).required.push('note');
  assert.match(diffContracts(base(), next)[0], /"note" became required/);
});

test('relaxing required is also not additive', () => {
  const next = clone(base());
  report(next).required = [];
  assert.match(diffContracts(base(), next)[0], /"id" is no longer required/);
});

test('removing an enum value is breaking', () => {
  const next = clone(base());
  report(next).properties.kind.enum = ['a'];
  assert.match(diffContracts(base(), next)[0], /value "b" removed/);
});

test('removing an endpoint or a response is breaking', () => {
  const noPath = clone(base());
  delete noPath.paths['/v1/a'];
  assert.match(diffContracts(base(), noPath)[0], /paths\/~?.*: removed|\/v1\/a: removed/);
  const noResponse = clone(base());
  delete noResponse.paths['/v1/a'].post.responses[400];
  assert.match(diffContracts(base(), noResponse)[0], /responses\/400: removed/);
});

test('reclassifying a field is flagged for review', () => {
  const next = clone(base());
  report(next).properties.id['x-classification'] = 'Public';
  assert.match(diffContracts(base(), next)[0], /x-classification: changed/);
});

test('adding a constraint or closing additionalProperties is breaking', () => {
  const next = clone(base());
  report(next).properties.id.maxLength = 10;
  report(next).additionalProperties = false;
  const problems = diffContracts(base(), next);
  assert.equal(problems.length, 2);
  assert.ok(problems.some((p) => p.includes('maxLength: keyword added')));
  assert.ok(problems.some((p) => p.includes('additionalProperties: keyword added')));
});

test('keywords added to an existing definition are breaking (reviewer probes)', () => {
  const probes = {
    required: (r) => (r.properties.note.required = ['x']),
    enum: (r) => (r.properties.note.enum = ['a']),
    allOfAppend: (r) => (r.allOf = [{ required: ['z'] }]),
    unevaluatedProperties: (r) => (r.unevaluatedProperties = false),
    multipleOf: (r) => (r.properties.id.multipleOf = 2),
    dependentRequired: (r) => (r.dependentRequired = { id: ['note'] }),
    not: (r) => (r.not = { required: ['id'] }),
  };
  for (const [name, mutate] of Object.entries(probes)) {
    const next = clone(base());
    mutate(report(next));
    assert.ok(diffContracts(base(), next).length > 0, `${name} should be flagged`);
  }
});

test('appending to allOf, security, or required parameters is breaking', () => {
  const old = clone(base());
  report(old).allOf = [{ type: 'object' }];
  old.paths['/v1/a'].post.parameters = [{ name: 'a', in: 'query', required: false }];
  old.paths['/v1/a'].post.security = [{ bearerAuth: [] }];
  const next = clone(old);
  report(next).allOf.push({ required: ['id'] });
  next.paths['/v1/a'].post.parameters.push({ name: 'b', in: 'query', required: true });
  next.paths['/v1/a'].post.security.push({ apiKey: [] });
  const problems = diffContracts(old, next);
  assert.ok(problems.some((p) => p.includes('appended to allOf')));
  assert.ok(problems.some((p) => p.includes('new required parameter')));
  assert.ok(problems.some((p) => p.includes('security requirement added')));
});

test('an optional parameter, a new path, a new response, and oneOf alternatives are additive', () => {
  const old = clone(base());
  old.paths['/v1/a'].post.parameters = [{ name: 'a', in: 'query', required: false }];
  report(old).properties.id.oneOf = [{ type: 'string' }];
  const next = clone(old);
  next.paths['/v1/a'].post.parameters.push({ name: 'b', in: 'query', required: false });
  report(next).properties.id.oneOf.push({ type: 'integer' });
  next.components.responses = { Problem: { description: 'p' } };
  next['x-extension'] = true;
  next.paths['/v1/a'].post.operationId = 'doIt';
  assert.deepEqual(diffContracts(old, next), []);
});

test('adding an HTTP method to an existing path is additive, removing one is breaking', () => {
  const before = { paths: { '/v1/things': { post: { operationId: 'create' } } } };
  const added = {
    paths: { '/v1/things': { post: { operationId: 'create' }, get: { operationId: 'list' } } },
  };
  assert.deepEqual(diffContracts(before, added), []);
  assert.equal(diffContracts(added, before).length, 1);
});
