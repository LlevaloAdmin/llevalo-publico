const assert = require('node:assert/strict');
const test = require('node:test');
const { puntoEnSanDiego, puntoEnVenezuela } = require('../dist/utils/business.js');

test('accepts coordinates inside Municipio San Diego and rejects adjacent areas', () => {
  assert.equal(puntoEnSanDiego(10.25, -67.96), true);
  assert.equal(puntoEnSanDiego(10.25, -68.05), false);
  assert.equal(puntoEnSanDiego(10.4, -67.96), false);
});

test('rejects invalid municipality coordinates', () => {
  assert.equal(puntoEnSanDiego(Number.NaN, -67.96), false);
  assert.equal(puntoEnSanDiego(10.25, Number.POSITIVE_INFINITY), false);
});

test('accepts service locations in several Venezuelan regions and rejects out-of-range points', () => {
  assert.equal(puntoEnVenezuela(10.48, -66.9), true);
  assert.equal(puntoEnVenezuela(10.64, -71.63), true);
  assert.equal(puntoEnVenezuela(8.3, -62.7), true);
  assert.equal(puntoEnVenezuela(4.6, -61.1), true);
  assert.equal(puntoEnVenezuela(15, -66.9), false);
  assert.equal(puntoEnVenezuela(10.48, -75), false);
  assert.equal(puntoEnVenezuela(Number.NaN, -66.9), false);
});
