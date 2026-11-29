const assert = require('node:assert/strict');
const test = require('node:test');
const { calcularDescuentoCampana } = require('../dist/utils/campaigns.js');

test('caps free-service subsidy at its configured amount and fare', () => {
  const campaign = { beneficio: 'free_service', descuento: 0, descuento_maximo: 8 };
  assert.equal(calcularDescuentoCampana(campaign, 12), 8);
  assert.equal(calcularDescuentoCampana(campaign, 5), 5);
});

test('calculates fixed and percentage discounts without exceeding the fare', () => {
  assert.equal(calcularDescuentoCampana({
    beneficio: 'fixed_discount', descuento: 15, descuento_maximo: 0
  }, 10), 10);
  assert.equal(calcularDescuentoCampana({
    beneficio: 'percentage_discount', descuento: 25, descuento_maximo: 0
  }, 20), 5);
  assert.equal(calcularDescuentoCampana({
    beneficio: 'banner', descuento: 100, descuento_maximo: 100
  }, 20), 0);
});
