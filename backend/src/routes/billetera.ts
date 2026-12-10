import { Router, Request, Response } from 'express';
import type { PoolClient } from 'pg';
import { pool } from '../db';
import { requireAdmin, requireAuth, requireRole } from '../middleware/auth';
import { adminActionRateLimit } from '../middleware/rateLimits';
import { notifyAdminsOfPendingWalletTopUp } from '../utils/pushNotifications';
import { registrarActividad } from '../utils/activity';
import { obtenerTasasCambio } from '../utils/exchangeRates';
import { asegurarTablasBilletera } from '../utils/courierWallet';
import { billeteraRepartidorBloqueada, minimoRecargaBilleteraUsd, MINIMO_RECARGA_BILLETERA_USD } from '../utils/walletRules';
import { tablasPedidosListas } from './pedidos';

const router = Router();
const LIMITE_DEUDA_DEFAULT_USD = 5;

const obtenerId = (value: string | string[] | undefined): number | null => {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

router.use(requireAuth);

router.get('/', requireRole('repartidor'), async (req: Request, res: Response): Promise<any> => {
  const repartidorId = req.authUser?.id;
  if (!repartidorId) return res.status(401).json({ error: 'Sesión inválida.' });
  try {
    await tablasPedidosListas;
    await asegurarTablasBilletera();
    await pool.query(
      `INSERT INTO billeteras_repartidor (repartidor_id) VALUES ($1)
       ON CONFLICT (repartidor_id) DO NOTHING`,
      [repartidorId]
    );
    const [wallet, config, bank, pending, history, rates] = await Promise.all([
      pool.query('SELECT saldo_usd FROM billeteras_repartidor WHERE repartidor_id = $1', [repartidorId]),
      pool.query('SELECT limite_deuda_usd FROM configuracion_billetera WHERE id = 1'),
      pool.query('SELECT banco, telefono, cedula, titular FROM configuracion_pago_movil WHERE id = 1'),
      pool.query(
        `SELECT id, monto_usd, monto_bs, tasa_bcv, referencia, estado, creado_en
         FROM recargas_billetera
         WHERE repartidor_id = $1 AND estado = 'pendiente'
         ORDER BY creado_en DESC LIMIT 1`,
        [repartidorId]
      ),
      pool.query(
        `SELECT tipo, monto_usd, saldo_resultante_usd, pedido_id, detalle, creado_en
         FROM movimientos_billetera WHERE repartidor_id = $1
         ORDER BY creado_en DESC, id DESC LIMIT 30`,
        [repartidorId]
      ),
      obtenerTasasCambio()
    ]);
    const saldoUsd = Number(wallet.rows[0]?.saldo_usd ?? 0);
    const limiteDeudaUsd = Number(config.rows[0]?.limite_deuda_usd ?? LIMITE_DEUDA_DEFAULT_USD);
    const bloqueado = billeteraRepartidorBloqueada(saldoUsd, limiteDeudaUsd);
    res.json({
      saldoUsd,
      limiteDeudaUsd,
      bloqueado,
      minimoRecargaUsd: minimoRecargaBilleteraUsd(saldoUsd, limiteDeudaUsd),
      tasaBcv: rates.bolivaresPorDolar,
      tasaDesactualizada: rates.desactualizada,
      pagoMovil: bank.rows[0] ?? null,
      recargaPendiente: pending.rows[0] ?? null,
      movimientos: history.rows
    });
  } catch (error) {
    console.error('Error al consultar la billetera del repartidor:', error);
    res.status(503).json({ error: 'No se pudo cargar la billetera. Inténtalo nuevamente.' });
  }
});

router.post('/recargas', requireRole('repartidor'), async (req: Request, res: Response): Promise<any> => {
  const repartidorId = req.authUser?.id;
  const montoSolicitadoUsd = Number(req.body?.montoUsd);
  const montoUsd = Number.isFinite(montoSolicitadoUsd) ? Number(montoSolicitadoUsd.toFixed(2)) : Number.NaN;
  const referencia = typeof req.body?.referencia === 'string' ? req.body.referencia.trim() : '';
  if (!repartidorId) return res.status(401).json({ error: 'Sesión inválida.' });
  if (!Number.isFinite(montoUsd) || montoUsd < MINIMO_RECARGA_BILLETERA_USD || montoUsd > 99_999_999.99
    || !/^\d{1,10}$/.test(referencia)) {
    return res.status(400).json({ error: 'La recarga mínima es $1 USD e incluye una referencia válida de Pago Móvil.' });
  }

  let client: PoolClient | null = null;
  try {
    await tablasPedidosListas;
    await asegurarTablasBilletera();
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO billeteras_repartidor (repartidor_id)
       VALUES ($1) ON CONFLICT (repartidor_id) DO NOTHING`,
      [repartidorId]
    );
    const wallet = await client.query(
      'SELECT saldo_usd FROM billeteras_repartidor WHERE repartidor_id = $1 FOR UPDATE',
      [repartidorId]
    );
    const config = await client.query(
      'SELECT limite_deuda_usd FROM configuracion_billetera WHERE id = 1 FOR SHARE'
    );
    const saldoUsd = Number(wallet.rows[0]?.saldo_usd ?? 0);
    const limiteDeudaUsd = Number(config.rows[0]?.limite_deuda_usd ?? LIMITE_DEUDA_DEFAULT_USD);
    const bloqueado = billeteraRepartidorBloqueada(saldoUsd, limiteDeudaUsd);
    const minimoRecargaUsd = minimoRecargaBilleteraUsd(saldoUsd, limiteDeudaUsd);
    if (montoUsd < minimoRecargaUsd) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        error: bloqueado
          ? `Para desbloquear tu cuenta debes pagar toda la deuda: $${minimoRecargaUsd.toFixed(2)} USD.`
          : 'La recarga mínima es $1.00 USD.'
      });
    }

    const tasas = await obtenerTasasCambio();
    const montoBs = Number((montoUsd * tasas.bolivaresPorDolar).toFixed(2));
    const bank = await client.query(
      `SELECT banco, telefono, cedula, titular FROM configuracion_pago_movil WHERE id = 1`
    );
    if (!bank.rows[0]?.banco || !bank.rows[0]?.telefono || !bank.rows[0]?.cedula || !bank.rows[0]?.titular) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Pago Móvil todavía no está configurado por Llévalo.' });
    }
    const recarga = await client.query(
      `INSERT INTO recargas_billetera (repartidor_id, monto_usd, tasa_bcv, monto_bs, referencia)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, monto_usd, monto_bs, tasa_bcv, referencia, estado, creado_en`,
      [repartidorId, montoUsd, tasas.bolivaresPorDolar, montoBs, referencia]
    );
    await registrarActividad(
      client,
      repartidorId,
      'repartidor',
      'recarga_billetera_enviada',
      `Envió una recarga de $${montoUsd.toFixed(2)} USD (${montoBs.toFixed(2)} Bs.) para revisión.`,
      null
    );
    await client.query('COMMIT');
    void notifyAdminsOfPendingWalletTopUp({
      id: Number(recarga.rows[0].id),
      repartidorId,
      montoUsd
    }).catch(error => console.error('No se pudo notificar la recarga pendiente a los administradores:', error));
    res.status(201).json({ recarga: recarga.rows[0], pagoMovil: bank.rows[0] });
  } catch (error) {
    console.error('Error al enviar recarga de billetera:', error);
    if (client) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Error al revertir la recarga de billetera:', rollbackError);
      }
    }
    const pgError = error as { code?: string };
    if (pgError.code === '23505') {
      return res.status(409).json({ error: 'Ya tienes una recarga pendiente de revisión.' });
    }
    res.status(500).json({ error: 'No se pudo registrar la recarga.' });
  } finally {
    client?.release();
  }
});

router.get('/admin', requireAdmin, async (_req: Request, res: Response): Promise<any> => {
  try {
    await tablasPedidosListas;
    await asegurarTablasBilletera();
    const [config, recargas] = await Promise.all([
      pool.query('SELECT limite_deuda_usd FROM configuracion_billetera WHERE id = 1'),
      pool.query(
        `SELECT r.id, r.repartidor_id, u.nombre AS repartidor_nombre, u.email AS repartidor_email,
                r.monto_usd, r.monto_bs, r.tasa_bcv, r.referencia, r.creado_en,
                COALESCE(b.saldo_usd, 0) AS saldo_actual_usd
         FROM recargas_billetera r
         JOIN usuarios u ON u.id = r.repartidor_id
         LEFT JOIN billeteras_repartidor b ON b.repartidor_id = r.repartidor_id
         WHERE r.estado = 'pendiente'
         ORDER BY r.creado_en ASC`
      )
    ]);
    res.json({
      limiteDeudaUsd: Number(config.rows[0]?.limite_deuda_usd ?? LIMITE_DEUDA_DEFAULT_USD),
      recargas: recargas.rows
    });
  } catch (error) {
    console.error('Error al cargar recargas pendientes para administración:', error);
    res.status(500).json({ error: 'No se pudieron cargar las recargas pendientes.' });
  }
});

router.put('/admin/config', requireAdmin, async (req: Request, res: Response): Promise<any> => {
  const limiteDeudaUsd = Number(req.body?.limiteDeudaUsd);
  if (!Number.isFinite(limiteDeudaUsd) || limiteDeudaUsd < 1 || limiteDeudaUsd > 10000) {
    return res.status(400).json({ error: 'El límite de deuda debe estar entre $1 y $10,000 USD.' });
  }
  try {
    await asegurarTablasBilletera();
    const result = await pool.query(
      `UPDATE configuracion_billetera
       SET limite_deuda_usd = $1, actualizado_en = CURRENT_TIMESTAMP
       WHERE id = 1 RETURNING limite_deuda_usd`,
      [Number(limiteDeudaUsd.toFixed(2))]
    );
    res.json({ limiteDeudaUsd: Number(result.rows[0].limite_deuda_usd) });
  } catch (error) {
    console.error('Error al guardar el límite de deuda:', error);
    res.status(500).json({ error: 'No se pudo guardar el límite de deuda.' });
  }
});

router.post('/admin/acreditaciones', requireAdmin, adminActionRateLimit, async (req: Request, res: Response): Promise<any> => {
  const repartidorId = obtenerId(String(req.body?.repartidorId ?? ''));
  const montoSolicitado = Number(req.body?.montoUsd);
  const montoUsd = Number.isFinite(montoSolicitado) ? Number(montoSolicitado.toFixed(2)) : Number.NaN;
  const detalle = typeof req.body?.detalle === 'string' ? req.body.detalle.trim() : '';
  const adminId = req.authUser?.id;
  if (!repartidorId || !adminId || !Number.isFinite(montoUsd) || montoUsd < 0.01 || montoUsd > 1_000_000
    || detalle.length < 5 || detalle.length > 200) {
    return res.status(400).json({ error: 'Selecciona un repartidor, indica un monto entre $0.01 y $1,000,000 USD y una razón de 5 a 200 caracteres.' });
  }

  let client: PoolClient | null = null;
  try {
    await tablasPedidosListas;
    await asegurarTablasBilletera();
    client = await pool.connect();
    await client.query('BEGIN');
    const repartidor = await client.query(
      `SELECT id, nombre FROM usuarios
       WHERE id = $1 AND rol = 'repartidor' AND es_admin = FALSE
         AND correo_verificado = TRUE
       FOR UPDATE`,
      [repartidorId]
    );
    if (!repartidor.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'No se encontró una cuenta activa de repartidor para acreditar.' });
    }
    await client.query(
      `INSERT INTO billeteras_repartidor (repartidor_id)
       VALUES ($1) ON CONFLICT (repartidor_id) DO NOTHING`,
      [repartidorId]
    );
    const wallet = await client.query(
      'SELECT saldo_usd FROM billeteras_repartidor WHERE repartidor_id = $1 FOR UPDATE',
      [repartidorId]
    );
    const saldoNuevo = Number((Number(wallet.rows[0]?.saldo_usd ?? 0) + montoUsd).toFixed(2));
    await client.query(
      `UPDATE billeteras_repartidor
       SET saldo_usd = $2, actualizado_en = CURRENT_TIMESTAMP
       WHERE repartidor_id = $1`,
      [repartidorId, saldoNuevo]
    );
    await client.query(
      `INSERT INTO movimientos_billetera
       (repartidor_id, tipo, monto_usd, saldo_resultante_usd, actor_id, detalle)
       VALUES ($1, 'recarga', $2, $3, $4, $5)`,
      [repartidorId, montoUsd, saldoNuevo, adminId, `Acreditación administrativa: ${detalle}`]
    );
    await registrarActividad(
      client,
      adminId,
      'admin',
      'recarga_billetera_administrativa',
      `Acreditó $${montoUsd.toFixed(2)} USD a la billetera del repartidor ${repartidorId}. Motivo: ${detalle}`,
      null
    );
    await client.query('COMMIT');
    return res.json({
      mensaje: `Se acreditaron $${montoUsd.toFixed(2)} USD a ${repartidor.rows[0].nombre}.`,
      saldoUsd: saldoNuevo
    });
  } catch (error) {
    console.error('No se pudo acreditar saldo desde administración:', error);
    if (client) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Error al revertir la acreditación administrativa:', rollbackError);
      }
    }
    return res.status(500).json({ error: 'No se pudo acreditar el saldo.' });
  } finally {
    client?.release();
  }
});

router.put('/admin/recargas/:id', requireAdmin, async (req: Request, res: Response): Promise<any> => {
  const id = obtenerId(req.params.id);
  const accion = req.body?.accion;
  const adminId = req.authUser?.id;
  if (!id || !['aprobar', 'rechazar'].includes(accion) || !adminId) {
    return res.status(400).json({ error: 'La recarga o acción indicada no es válida.' });
  }

  let client: PoolClient | null = null;
  try {
    await asegurarTablasBilletera();
    client = await pool.connect();
    await client.query('BEGIN');
    const recarga = await client.query(
      `SELECT id, repartidor_id, monto_usd FROM recargas_billetera
       WHERE id = $1 AND estado = 'pendiente' FOR UPDATE`,
      [id]
    );
    if (!recarga.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'La recarga ya fue revisada o no está disponible.' });
    }
    const { repartidor_id: repartidorId, monto_usd: montoUsd } = recarga.rows[0];
    if (accion === 'aprobar') {
      await client.query(
        `INSERT INTO billeteras_repartidor (repartidor_id)
         VALUES ($1) ON CONFLICT (repartidor_id) DO NOTHING`,
        [repartidorId]
      );
      const saldo = await client.query(
        'SELECT saldo_usd FROM billeteras_repartidor WHERE repartidor_id = $1 FOR UPDATE',
        [repartidorId]
      );
      const saldoNuevo = Number((Number(saldo.rows[0].saldo_usd) + Number(montoUsd)).toFixed(2));
      await client.query(
        `UPDATE billeteras_repartidor
         SET saldo_usd = $2, actualizado_en = CURRENT_TIMESTAMP WHERE repartidor_id = $1`,
        [repartidorId, saldoNuevo]
      );
      await client.query(
        `INSERT INTO movimientos_billetera
         (repartidor_id, tipo, monto_usd, saldo_resultante_usd, recarga_id, actor_id, detalle)
         VALUES ($1, 'recarga', $2, $3, $4, $5, $6)`,
        [repartidorId, montoUsd, saldoNuevo, id, adminId, `Recarga ${id} aprobada por administración`]
      );
    }
    await client.query(
      `UPDATE recargas_billetera SET estado = $2, revisado_por = $3, revisado_en = CURRENT_TIMESTAMP
       WHERE id = $1`,
      [id, accion === 'aprobar' ? 'aprobada' : 'rechazada', adminId]
    );
    await registrarActividad(
      client,
      adminId,
      'admin',
      accion === 'aprobar' ? 'recarga_billetera_aprobada' : 'recarga_billetera_rechazada',
      `${accion === 'aprobar' ? 'Aprobó' : 'Rechazó'} la recarga ${id} de $${Number(montoUsd).toFixed(2)} USD del repartidor ${repartidorId}.`,
      null
    );
    await client.query('COMMIT');
    res.json({ mensaje: accion === 'aprobar' ? 'Recarga aprobada.' : 'Recarga rechazada.' });
  } catch (error) {
    console.error('Error al revisar la recarga de billetera:', error);
    if (client) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Error al revertir la revisión de la recarga:', rollbackError);
      }
    }
    res.status(500).json({ error: 'No se pudo revisar la recarga.' });
  } finally {
    client?.release();
  }
});

export default router;
