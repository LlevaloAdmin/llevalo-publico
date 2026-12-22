const assert = require('node:assert/strict');
const test = require('node:test');
const {
  estadoPagoAlCancelar,
  estadoPagoAlIniciarServicio,
  metodoPagoDirectoRepartidor,
  referenciaPagoValida,
  solicitudExpirada
} = require('../dist/utils/payments.js');

test('automatically refunds a canceled order paid with corporate balance', () => {
  assert.equal(estadoPagoAlCancelar('saldo_corporativo', 'pagado'), 'reembolsado');
});

test('queues mobile-payment refunds for canceled paid or pending orders', () => {
  assert.equal(estadoPagoAlCancelar('pago_movil', 'pagado'), 'reembolso_pendiente');
  assert.equal(estadoPagoAlCancelar('pago_movil', 'pendiente'), 'reembolso_pendiente');
});

test('does not create refunds for unpaid cash orders or rejected payments', () => {
  assert.equal(estadoPagoAlCancelar('efectivo', 'pendiente'), 'pendiente');
  assert.equal(estadoPagoAlCancelar('pago_movil', 'rechazado'), 'rechazado');
});

test('direct courier mobile payments stay paid for refunds coordinated outside the app', () => {
  assert.equal(estadoPagoAlCancelar('pago_movil_repartidor', 'pagado'), 'pagado');
});

test('identifies cash and courier mobile as direct payments, not platform payments', () => {
  assert.equal(metodoPagoDirectoRepartidor('efectivo'), true);
  assert.equal(metodoPagoDirectoRepartidor('pago_movil_repartidor'), true);
  assert.equal(metodoPagoDirectoRepartidor('pago_movil'), false);
  assert.equal(metodoPagoDirectoRepartidor('binance'), false);
});

test('marks direct-to-courier payments as paid when service starts without changing platform payment states', () => {
  assert.equal(estadoPagoAlIniciarServicio('efectivo', 'pendiente'), 'pagado');
  assert.equal(estadoPagoAlIniciarServicio('pago_movil_repartidor', 'pendiente'), 'pagado');
  assert.equal(estadoPagoAlIniciarServicio('pago_movil', 'pendiente'), 'pendiente');
  assert.equal(estadoPagoAlIniciarServicio('binance', 'pagado'), 'pagado');
});

test('accepts only numeric payment references up to 10 digits', () => {
  assert.equal(referenciaPagoValida('0'), true);
  assert.equal(referenciaPagoValida('1234567890'), true);
  assert.equal(referenciaPagoValida('12345678901'), false);
  assert.equal(referenciaPagoValida(''), false);
  assert.equal(referenciaPagoValida('123abc'), false);
});

test('expires a published request at 120 seconds, not before', () => {
  const publicadoEn = new Date('2026-03-01T12:00:00.000Z');
  assert.equal(solicitudExpirada(publicadoEn, publicadoEn.getTime() + 119_999), false);
  assert.equal(solicitudExpirada(publicadoEn, publicadoEn.getTime() + 120_000), true);
  assert.equal(solicitudExpirada(null, publicadoEn.getTime() + 120_000), false);
});
