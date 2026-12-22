const assert = require('node:assert/strict');
const test = require('node:test');
const { LEGAL_DOCUMENTS_VERSION, hasCurrentLegalConsent } = require('../dist/utils/legalConsent.js');

test('accepts only explicit consent to both current legal documents', () => {
  assert.equal(hasCurrentLegalConsent({
    version_legal: LEGAL_DOCUMENTS_VERSION,
    acepta_terminos: true,
    acepta_privacidad: true
  }), true);
  assert.equal(hasCurrentLegalConsent({
    version_legal: LEGAL_DOCUMENTS_VERSION,
    acepta_terminos: true,
    acepta_privacidad: false
  }), false);
  assert.equal(hasCurrentLegalConsent({
    version_legal: 'outdated',
    acepta_terminos: true,
    acepta_privacidad: true
  }), false);
  assert.equal(hasCurrentLegalConsent(null), false);
});
