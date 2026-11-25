import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkClassification } from '../src/classification.js';

const ok = (cls = 'Internal') => ({ type: 'string', 'x-classification': cls });

test('passes when every property is classified', () => {
  const doc = {
    type: 'object',
    properties: { a: ok(), b: ok('Personal') },
  };
  assert.deepEqual(checkClassification(doc), []);
});

test('fails on a property without x-classification', () => {
  const doc = { type: 'object', properties: { a: ok(), b: { type: 'string' } } };
  const problems = checkClassification(doc, 'f.json');
  assert.equal(problems.length, 1);
  assert.match(problems[0], /f\.json: #\/properties\/b has no x-classification/);
});

test('fails on an invalid classification value', () => {
  const doc = { type: 'object', properties: { a: ok('Secret') } };
  assert.match(checkClassification(doc)[0], /invalid x-classification "Secret"/);
});

test('checks nested objects, array items, $defs and allOf', () => {
  const doc = {
    $defs: {
      Item: { type: 'object', properties: { x: { type: 'number' } } },
    },
    type: 'object',
    properties: {
      list: {
        ...ok(),
        type: 'array',
        items: { type: 'object', properties: { y: { type: 'number' } } },
      },
      mixed: { ...ok(), allOf: [{ type: 'object', properties: { z: { type: 'number' } } }] },
    },
  };
  const problems = checkClassification(doc);
  assert.equal(problems.length, 3);
  assert.ok(problems.some((p) => p.includes('$defs/Item/properties/x')));
  assert.ok(problems.some((p) => p.includes('items/properties/y')));
  assert.ok(problems.some((p) => p.includes('allOf/0/properties/z')));
});

test('inline schemas inside OpenAPI and AsyncAPI documents are checked', () => {
  const openapi = {
    paths: {
      '/v1/x': {
        post: {
          requestBody: {
            content: {
              'application/json': {
                schema: { type: 'object', properties: { id: { type: 'string' } } },
              },
            },
          },
        },
      },
    },
  };
  assert.equal(checkClassification(openapi).length, 1);
});

test('a property literally named "properties" is treated as a name', () => {
  const doc = { type: 'object', properties: { properties: ok() } };
  assert.deepEqual(checkClassification(doc), []);
});

test('examples and enums are data, not schemas', () => {
  const doc = {
    type: 'object',
    properties: {
      a: { ...ok(), examples: [{ properties: { nope: 1 } }], enum: [{ properties: { nope: 1 } }] },
    },
  };
  assert.deepEqual(checkClassification(doc), []);
});

test('a definition named like a data keyword is still checked', () => {
  const doc = { $defs: { example: { type: 'object', properties: { a: { type: 'string' } } } } };
  assert.equal(checkClassification(doc).length, 1);
});
