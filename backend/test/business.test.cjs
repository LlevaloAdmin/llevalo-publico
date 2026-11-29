const assert = require('node:assert/strict');
const test = require('node:test');
const { puntoEnSanDiego } = require('../dist/utils/business.js');

test('accepts coordinates inside Municipio San Diego and rejects adjacent areas', () => {
  assert.equal(puntoEnSanDiego(10.25, -67.96), true);
  assert.equal(puntoEnSanDiego(10.25, -68.05), false);
  assert.equal(puntoEnSanDiego(10.4, -67.96), false);
});

test('rejects invalid municipality coordinates', () => {
  assert.equal(puntoEnSanDiego(Number.NaN, -67.96), false);
  assert.equal(puntoEnSanDiego(10.25, Number.POSITIVE_INFINITY), false);
});
