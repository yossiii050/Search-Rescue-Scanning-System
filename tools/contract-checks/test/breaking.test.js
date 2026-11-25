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
  assert.ok(problems.some((p) => p.includes('maxLength: constraint added')));
  assert.ok(problems.some((p) => p.includes('closed to extra properties')));
});
