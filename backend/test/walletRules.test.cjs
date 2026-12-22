const assert = require('node:assert/strict');
const test = require('node:test');
const {
  billeteraRepartidorBloqueada,
  minimoRecargaBilleteraUsd
} = require('../dist/utils/walletRules.js');
const {
  registrarComisionEfectivo,
  registrarComisionPagoDirecto
} = require('../dist/utils/courierWallet.js');

test('requires a one-dollar minimum while the courier wallet is not blocked', () => {
  assert.equal(billeteraRepartidorBloqueada(-4.99, 5), false);
  assert.equal(minimoRecargaBilleteraUsd(-4.99, 5), 1);
});

test('requires the full outstanding debt when the courier wallet is blocked', () => {
  assert.equal(billeteraRepartidorBloqueada(-5, 5), true);
  assert.equal(minimoRecargaBilleteraUsd(-5, 5), 5);
  assert.equal(minimoRecargaBilleteraUsd(-7.26, 5), 7.26);
});

test('deducts the cash commission once and records the resulting balance', async () => {
  const updates = [];
  const movements = [];
  const client = {
    query: async (sql, params = []) => {
      const statement = sql.replace(/\s+/g, ' ').trim();
      if (statement.startsWith('SELECT saldo_resultante_usd')) return { rows: [] };
      if (statement.startsWith('SELECT saldo_usd')) return { rows: [{ saldo_usd: '3.50' }] };
      if (statement.startsWith('UPDATE billeteras_repartidor')) updates.push(params);
      if (statement.startsWith('INSERT INTO movimientos_billetera')) movements.push(params);
      return { rows: [] };
    }
  };

  const balance = await registrarComisionEfectivo(client, 12, 405, 2.25);

  assert.equal(balance, 1.25);
  assert.deepEqual(updates, [[12, 1.25]]);
  assert.deepEqual(movements, [[12, -2.25, 1.25, 405, 'Comisión del pedido 405 pagado en efectivo']]);
});

test('does not charge a cash commission twice for the same order', async () => {
  const statements = [];
  const client = {
    query: async sql => {
      statements.push(sql);
      return { rows: [{ saldo_resultante_usd: '-2.75' }] };
    }
  };

  const balance = await registrarComisionEfectivo(client, 12, 405, 2.25);

  assert.equal(balance, -2.75);
  assert.equal(statements.length, 1);
});

test('records direct mobile-payment commissions separately from cash', async () => {
  const movements = [];
  const client = {
    query: async (sql, params = []) => {
      const statement = sql.replace(/\s+/g, ' ').trim();
      if (statement.startsWith('SELECT saldo_resultante_usd')) return { rows: [] };
      if (statement.startsWith('SELECT saldo_usd')) return { rows: [{ saldo_usd: '3.50' }] };
      if (statement.startsWith('INSERT INTO movimientos_billetera')) movements.push({ statement, params });
      return { rows: [] };
    }
  };

  const balance = await registrarComisionPagoDirecto(client, 12, 405, 2.25, 'pago_movil_repartidor');

  assert.equal(balance, 1.25);
  assert.match(movements[0].statement, /'comision_pago_movil_directo'/);
  assert.deepEqual(movements[0].params, [
    12,
    -2.25,
    1.25,
    405,
    'Comisión del pedido 405 pagado directamente al repartidor'
  ]);
});
