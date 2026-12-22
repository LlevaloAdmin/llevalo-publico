import type { PoolClient } from 'pg';
import { pool } from '../db';

let walletTablesReady: Promise<void> | null = null;

export const asegurarTablasBilletera = async (): Promise<void> => {
  if (!walletTablesReady) {
    walletTablesReady = pool.query(`
      CREATE TABLE IF NOT EXISTS configuracion_billetera (
        id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        limite_deuda_usd NUMERIC(10, 2) NOT NULL DEFAULT 5
          CHECK (limite_deuda_usd > 0 AND limite_deuda_usd <= 10000),
        actualizado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      INSERT INTO configuracion_billetera (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

      CREATE TABLE IF NOT EXISTS billeteras_repartidor (
        repartidor_id INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
        saldo_usd NUMERIC(12, 2) NOT NULL DEFAULT 0,
        actualizado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS recargas_billetera (
        id SERIAL PRIMARY KEY,
        repartidor_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        monto_usd NUMERIC(10, 2) NOT NULL
          CONSTRAINT recargas_billetera_monto_usd_check CHECK (monto_usd >= 1),
        tasa_bcv NUMERIC(14, 4) NOT NULL CHECK (tasa_bcv > 0),
        monto_bs NUMERIC(14, 2) NOT NULL CHECK (monto_bs > 0),
        referencia VARCHAR(10) NOT NULL,
        estado VARCHAR(20) NOT NULL DEFAULT 'pendiente'
          CHECK (estado IN ('pendiente', 'aprobada', 'rechazada')),
        revisado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        revisado_en TIMESTAMPTZ
      );
      CREATE UNIQUE INDEX IF NOT EXISTS recargas_billetera_pendiente_repartidor_idx
        ON recargas_billetera(repartidor_id) WHERE estado = 'pendiente';
      ALTER TABLE recargas_billetera
        DROP CONSTRAINT IF EXISTS recargas_billetera_monto_usd_check;
      ALTER TABLE recargas_billetera
        ADD CONSTRAINT recargas_billetera_monto_usd_check CHECK (monto_usd >= 1);

      CREATE TABLE IF NOT EXISTS movimientos_billetera (
        id BIGSERIAL PRIMARY KEY,
        repartidor_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        tipo VARCHAR(30) NOT NULL CHECK (tipo IN ('comision_efectivo', 'comision_pago_movil_directo', 'recarga', 'recompensa_campana')),
        monto_usd NUMERIC(12, 2) NOT NULL,
        saldo_resultante_usd NUMERIC(12, 2) NOT NULL,
        pedido_id INTEGER REFERENCES pedidos(id) ON DELETE SET NULL,
        recarga_id INTEGER REFERENCES recargas_billetera(id) ON DELETE SET NULL,
        actor_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        detalle VARCHAR(250) NOT NULL,
        creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      ALTER TABLE movimientos_billetera
        DROP CONSTRAINT IF EXISTS movimientos_billetera_tipo_check;
      ALTER TABLE movimientos_billetera
        ADD CONSTRAINT movimientos_billetera_tipo_check
        CHECK (tipo IN ('comision_efectivo', 'comision_pago_movil_directo', 'recarga', 'recompensa_campana'));
      DROP INDEX IF EXISTS movimientos_billetera_comision_pedido_idx;
      CREATE UNIQUE INDEX IF NOT EXISTS movimientos_billetera_pago_directo_idx
        ON movimientos_billetera(pedido_id)
        WHERE tipo IN ('comision_efectivo', 'comision_pago_movil_directo');
      CREATE UNIQUE INDEX IF NOT EXISTS movimientos_billetera_recarga_idx
        ON movimientos_billetera(recarga_id) WHERE tipo = 'recarga';
    `).then(() => undefined).catch(error => {
      walletTablesReady = null;
      console.error('Error preparando la billetera de repartidores:', error);
      throw error;
    });
  }
  await walletTablesReady;
};

export const registrarComisionPagoDirecto = async (
  client: PoolClient,
  repartidorId: number,
  pedidoId: number,
  montoUsd: number,
  metodoPago: 'efectivo' | 'pago_movil_repartidor'
): Promise<number> => {
  if (!Number.isFinite(montoUsd) || montoUsd <= 0) return 0;
  const tipoComision = metodoPago === 'efectivo' ? 'comision_efectivo' : 'comision_pago_movil_directo';
  const existente = await client.query(
    `SELECT saldo_resultante_usd FROM movimientos_billetera
     WHERE pedido_id = $1 AND tipo IN ('comision_efectivo', 'comision_pago_movil_directo')`,
    [pedidoId]
  );
  if (existente.rows[0]) return Number(existente.rows[0].saldo_resultante_usd);

  await client.query(
    `INSERT INTO billeteras_repartidor (repartidor_id)
     VALUES ($1) ON CONFLICT (repartidor_id) DO NOTHING`,
    [repartidorId]
  );
  const saldoActual = await client.query(
    'SELECT saldo_usd FROM billeteras_repartidor WHERE repartidor_id = $1 FOR UPDATE',
    [repartidorId]
  );
  const saldoNuevo = Number((Number(saldoActual.rows[0].saldo_usd) - montoUsd).toFixed(2));
  await client.query(
    `UPDATE billeteras_repartidor
     SET saldo_usd = $2, actualizado_en = CURRENT_TIMESTAMP
     WHERE repartidor_id = $1`,
    [repartidorId, saldoNuevo]
  );
  const detalle = metodoPago === 'efectivo'
    ? `Comisión del pedido ${pedidoId} pagado en efectivo`
    : `Comisión del pedido ${pedidoId} pagado directamente al repartidor`;
  await client.query(
    `INSERT INTO movimientos_billetera
     (repartidor_id, tipo, monto_usd, saldo_resultante_usd, pedido_id, detalle)
     VALUES ($1, '${tipoComision}', $2, $3, $4, $5)`,
    [repartidorId, -montoUsd, saldoNuevo, pedidoId, detalle]
  );
  return saldoNuevo;
};

export const registrarComisionEfectivo = (
  client: PoolClient,
  repartidorId: number,
  pedidoId: number,
  montoUsd: number
): Promise<number> => registrarComisionPagoDirecto(client, repartidorId, pedidoId, montoUsd, 'efectivo');
