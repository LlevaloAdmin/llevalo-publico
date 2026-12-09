const assert = require('node:assert/strict');
const test = require('node:test');
const {
  billeteraRepartidorBloqueada,
  minimoRecargaBilleteraUsd
} = require('../dist/utils/walletRules.js');

test('requires a one-dollar minimum while the courier wallet is not blocked', () => {
  assert.equal(billeteraRepartidorBloqueada(-4.99, 5), false);
  assert.equal(minimoRecargaBilleteraUsd(-4.99, 5), 1);
});

test('requires the full outstanding debt when the courier wallet is blocked', () => {
  assert.equal(billeteraRepartidorBloqueada(-5, 5), true);
  assert.equal(minimoRecargaBilleteraUsd(-5, 5), 5);
  assert.equal(minimoRecargaBilleteraUsd(-7.26, 5), 7.26);
});
