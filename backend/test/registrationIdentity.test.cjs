const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizarCedulaRegistro,
  normalizarTelefonoRegistro,
  validarCedulaRegistro,
  validarTelefonoRegistro
} = require('../dist/utils/registrationIdentity');

test('normaliza teléfonos venezolanos para bloquear formatos equivalentes', () => {
  const canonico = normalizarTelefonoRegistro('0412-123-4567');

  assert.equal(canonico, '584121234567');
  assert.equal(normalizarTelefonoRegistro('+58 412 123 4567'), canonico);
  assert.equal(normalizarTelefonoRegistro('0058 412 123 4567'), canonico);
});

test('normaliza cédulas ignorando mayúsculas y separadores', () => {
  assert.equal(normalizarCedulaRegistro('v-28123456'), 'V28123456');
  assert.equal(normalizarCedulaRegistro('E 12345678'), 'E12345678');
});

test('valida teléfonos venezolanos de 11 dígitos sin prefijo internacional', () => {
  assert.equal(validarTelefonoRegistro('04121234567'), true);
  assert.equal(validarTelefonoRegistro('+584121234567'), false);
  assert.equal(validarTelefonoRegistro('4121234567'), false);
  assert.equal(validarTelefonoRegistro('0412-123-4567'), false);
});

test('limita la cédula a números y un máximo de 8 dígitos', () => {
  assert.equal(validarCedulaRegistro('V-28123456'), true);
  assert.equal(validarCedulaRegistro('E-12345'), true);
  assert.equal(validarCedulaRegistro('V-281234567'), false);
  assert.equal(validarCedulaRegistro('V-2812A456'), false);
});
