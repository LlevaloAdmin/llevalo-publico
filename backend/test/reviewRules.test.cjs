const assert = require('node:assert/strict');
const test = require('node:test');
const { normalizarComentarioResena } = require('../dist/utils/reviewRules.js');

test('normalizes optional review comments and enforces the 500-character limit', () => {
  assert.equal(normalizarComentarioResena(undefined), '');
  assert.equal(normalizarComentarioResena('  Muy amable  '), 'Muy amable');
  assert.equal(normalizarComentarioResena('🙂'.repeat(500)), '🙂'.repeat(500));
  assert.equal(normalizarComentarioResena('a'.repeat(501)), null);
  assert.equal(normalizarComentarioResena(123), null);
});
