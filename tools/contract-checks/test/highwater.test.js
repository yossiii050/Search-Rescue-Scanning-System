import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkHighWater } from '../src/highwater.js';

const docs = (entries) => new Map(Object.entries(entries));
const prop = (cls, extra = {}) => ({ type: 'string', 'x-classification': cls, ...extra });

test('a container classified at the highest contained class passes', () => {
  const d = docs({
    '/c/a.json': {
      properties: {
        box: {
          type: 'object',
          'x-classification': 'Personal',
          properties: { id: prop('Internal'), lat: prop('Personal') },
        },
      },
    },
  });
  assert.deepEqual(checkHighWater(d), []);
});

test('a container classified lower than its contents fails', () => {
  const d = docs({
    '/c/a.json': {
      properties: {
        box: {
          type: 'object',
          'x-classification': 'Internal',
          properties: { lat: prop('Personal') },
        },
      },
    },
  });
  const problems = checkHighWater(d);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /box is Internal but contains Personal/);
});

test('a container classified higher than its contents fails too', () => {
  const d = docs({
    '/c/a.json': {
      properties: {
        box: {
          type: 'object',
          'x-classification': 'Sensitive',
          properties: { id: prop('Internal') },
        },
      },
    },
  });
  assert.match(checkHighWater(d)[0], /box is Sensitive but contains Internal/);
});

test('$ref, arrays, oneOf and allOf are followed, across files', () => {
  const d = docs({
    '/c/common.json': {
      $defs: {
        Geo: { type: 'object', properties: { coordinates: prop('Personal') } },
      },
    },
    '/c/sub/b.json': {
      $defs: {
        A: {
          oneOf: [
            { type: 'object', properties: { x: prop('Internal') } },
            { $ref: '../common.json#/$defs/Geo' },
          ],
        },
      },
      properties: {
        viaRef: { $ref: '#/$defs/A', 'x-classification': 'Internal' },
        viaArray: {
          type: 'array',
          items: { $ref: '../common.json#/$defs/Geo' },
          'x-classification': 'Personal',
        },
        viaAllOf: {
          allOf: [{ $ref: '../common.json#/$defs/Geo' }],
          'x-classification': 'Internal',
        },
      },
    },
  });
  const problems = checkHighWater(d);
  assert.equal(problems.length, 2);
  assert.ok(problems.some((p) => p.includes('viaRef is Internal but contains Personal')));
  assert.ok(problems.some((p) => p.includes('viaAllOf is Internal but contains Personal')));
});

test('leaf properties and generic objects without declared properties are not compared', () => {
  const d = docs({
    '/c/a.json': {
      properties: {
        data: { type: 'object', 'x-classification': 'Personal' },
        ids: { type: 'array', items: { type: 'string' }, 'x-classification': 'Internal' },
        name: prop('Personal'),
      },
    },
  });
  assert.deepEqual(checkHighWater(d), []);
});

test('recursive references terminate', () => {
  const d = docs({
    '/c/a.json': {
      $defs: {
        Node: {
          type: 'object',
          properties: { next: { $ref: '#/$defs/Node', 'x-classification': 'Internal' } },
        },
      },
    },
  });
  assert.deepEqual(checkHighWater(d), []);
});
