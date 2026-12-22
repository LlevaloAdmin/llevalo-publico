import type { PoolClient } from 'pg';
import { pool } from '../db';
import { asegurarTablasBilletera } from './courierWallet';
import { calculateReputationRating, rankForRating } from './reputation';

export type CourierCampaignMetric = 'completed_trips' | 'diamond_days';

export interface CourierCampaignRow {
  id: number;
  titulo: string;
  descripcion: string;
  metrica: CourierCampaignMetric;
  objetivo: number;
  recompensa_usd: string | number;
  activa: boolean;
  activada_en: Date | string | null;
  creado_en: Date | string;
}

export interface CourierCampaignProgress {
  id: number;
  titulo: string;
  descripcion: string;
  metrica: CourierCampaignMetric;
  objetivo: number;
  progreso: number;
  recompensaUsd: number;
  recompensada: boolean;
}

let courierCampaignTablesReady: Promise<void> | null = null;

export const asegurarTablasCampanasRepartidor = async (): Promise<void> => {
  if (!courierCampaignTablesReady) {
    courierCampaignTablesReady = (async () => {
      await asegurarTablasBilletera();
      await pool.query(`
        CREATE TABLE IF NOT EXISTS evaluaciones_usuarios (
          id SERIAL PRIMARY KEY,
          pedido_id INTEGER NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
          evaluador_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
          evaluado_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
          estrellas SMALLINT NOT NULL CHECK (estrellas BETWEEN 1 AND 5),
          comentario VARCHAR(500) NOT NULL DEFAULT '',
          creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE (pedido_id, evaluador_id),
          CHECK (evaluador_id <> evaluado_id)
        );
        CREATE TABLE IF NOT EXISTS campanas_repartidor (
          id SERIAL PRIMARY KEY,
          titulo VARCHAR(100) NOT NULL,
          descripcion VARCHAR(500) NOT NULL DEFAULT '',
          metrica VARCHAR(30) NOT NULL CHECK (metrica IN ('completed_trips', 'diamond_days')),
          objetivo INTEGER NOT NULL CHECK (objetivo BETWEEN 1 AND 100000),
          recompensa_usd NUMERIC(10,2) NOT NULL CHECK (recompensa_usd > 0),
          activa BOOLEAN NOT NULL DEFAULT FALSE,
          activada_en TIMESTAMPTZ,
          creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          actualizado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS progreso_campana_repartidor (
          campana_id INTEGER NOT NULL REFERENCES campanas_repartidor(id) ON DELETE CASCADE,
          repartidor_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
          diamante_desde TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (campana_id, repartidor_id)
        );
        CREATE TABLE IF NOT EXISTS recompensas_campana_repartidor (
          id BIGSERIAL PRIMARY KEY,
          campana_id INTEGER NOT NULL REFERENCES campanas_repartidor(id) ON DELETE CASCADE,
          repartidor_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
          recompensa_usd NUMERIC(10,2) NOT NULL CHECK (recompensa_usd > 0),
          creada_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE (campana_id, repartidor_id)
        );
        ALTER TABLE movimientos_billetera
          ADD COLUMN IF NOT EXISTS campana_repartidor_id INTEGER
          REFERENCES campanas_repartidor(id) ON DELETE SET NULL;
        ALTER TABLE movimientos_billetera
          DROP CONSTRAINT IF EXISTS movimientos_billetera_tipo_check;
        ALTER TABLE movimientos_billetera
          ADD CONSTRAINT movimientos_billetera_tipo_check
          CHECK (tipo IN ('comision_efectivo', 'comision_pago_movil_directo', 'recarga', 'recompensa_campana'));
        CREATE UNIQUE INDEX IF NOT EXISTS movimientos_billetera_recompensa_campana_idx
          ON movimientos_billetera(campana_repartidor_id, repartidor_id)
          WHERE tipo = 'recompensa_campana';
      `);
    })().catch(error => {
      courierCampaignTablesReady = null;
      console.error('Error preparando campañas para repartidores:', error);
      throw error;
    });
  }
  await courierCampaignTablesReady;
};

export const actualizarProgresoCampanasRepartidor = async (
  client: PoolClient,
  repartidorId: number
): Promise<CourierCampaignProgress[]> => {
  const [rankResult, campaignsResult] = await Promise.all([
    client.query(
      `SELECT COALESCE((SELECT AVG(e.estrellas)
                        FROM evaluaciones_usuarios e
                        JOIN pedidos p ON p.id = e.pedido_id
                        WHERE e.evaluado_id = $1 AND e.evaluador_id = p.cliente_id
                          AND e.evaluado_id = p.repartidor_id AND p.estado = 'completado'), 0)::numeric(3,2) AS promedio,
              (SELECT COUNT(*)::integer FROM evaluaciones_usuarios e
               JOIN pedidos p ON p.id = e.pedido_id
               WHERE e.evaluado_id = $1 AND e.evaluador_id = p.cliente_id
                 AND e.evaluado_id = p.repartidor_id AND p.estado = 'completado') AS cantidad,
              (SELECT COUNT(*)::integer FROM pedidos
               WHERE repartidor_id = $1 AND estado = 'completado') AS servicios_completados,
              (SELECT COUNT(*)::integer FROM pedidos
               WHERE repartidor_id = $1 AND estado = 'cancelado'
                 AND motivo_cancelacion = 'repartidor_cancelado') AS cancelaciones_atribuidas`,
      [repartidorId]
    ),
    client.query<CourierCampaignRow>(
      `SELECT * FROM campanas_repartidor
       WHERE activa = TRUE AND activada_en IS NOT NULL
       ORDER BY id`
    )
  ]);
  const rankData = rankResult.rows[0];
  const rankRating = calculateReputationRating(
    Number(rankData?.promedio ?? 0),
    Number(rankData?.cantidad ?? 0),
    Number(rankData?.servicios_completados ?? 0),
    Number(rankData?.cancelaciones_atribuidas ?? 0)
  );
  const rank = rankForRating(rankRating, Number(rankData?.cantidad ?? 0));
  const activeCampaigns = campaignsResult.rows;
  if (activeCampaigns.length === 0) return [];

  if (rank === 'Diamante') {
    for (const campaign of activeCampaigns.filter(row => row.metrica === 'diamond_days')) {
      await client.query(
        `INSERT INTO progreso_campana_repartidor (campana_id, repartidor_id)
         VALUES ($1, $2) ON CONFLICT (campana_id, repartidor_id) DO NOTHING`,
        [campaign.id, repartidorId]
      );
    }
  } else {
    await client.query(
      `DELETE FROM progreso_campana_repartidor
       WHERE repartidor_id = $1 AND campana_id = ANY($2::integer[])`,
      [repartidorId, activeCampaigns.filter(row => row.metrica === 'diamond_days').map(row => row.id)]
    );
  }

  const progress: CourierCampaignProgress[] = [];
  for (const campaign of activeCampaigns) {
    let completed = 0;
    if (campaign.metrica === 'completed_trips') {
      const trips = await client.query(
        `SELECT COUNT(*)::integer AS total FROM pedidos
         WHERE repartidor_id = $1 AND estado = 'completado'
           AND completado_en >= $2`,
        [repartidorId, campaign.activada_en]
      );
      completed = Number(trips.rows[0]?.total ?? 0);
    } else {
      const since = await client.query(
        `SELECT diamante_desde FROM progreso_campana_repartidor
         WHERE campana_id = $1 AND repartidor_id = $2`,
        [campaign.id, repartidorId]
      );
      completed = since.rows[0]
        ? Math.floor((Date.now() - new Date(since.rows[0].diamante_desde).getTime()) / 86_400_000)
        : 0;
    }

    const goalMet = completed >= campaign.objetivo;
    let rewarded = false;
    if (goalMet) {
      const claim = await client.query(
        `INSERT INTO recompensas_campana_repartidor (campana_id, repartidor_id, recompensa_usd)
         VALUES ($1, $2, $3) ON CONFLICT (campana_id, repartidor_id) DO NOTHING
         RETURNING id`,
        [campaign.id, repartidorId, campaign.recompensa_usd]
      );
      rewarded = claim.rows.length > 0;
      if (rewarded) {
        await client.query(
          `INSERT INTO billeteras_repartidor (repartidor_id)
           VALUES ($1) ON CONFLICT (repartidor_id) DO NOTHING`,
          [repartidorId]
        );
        const wallet = await client.query(
          'SELECT saldo_usd FROM billeteras_repartidor WHERE repartidor_id = $1 FOR UPDATE',
          [repartidorId]
        );
        const newBalance = Number((Number(wallet.rows[0].saldo_usd) + Number(campaign.recompensa_usd)).toFixed(2));
        await client.query(
          `UPDATE billeteras_repartidor
           SET saldo_usd = $2, actualizado_en = CURRENT_TIMESTAMP
           WHERE repartidor_id = $1`,
          [repartidorId, newBalance]
        );
        await client.query(
          `INSERT INTO movimientos_billetera
           (repartidor_id, tipo, monto_usd, saldo_resultante_usd, campana_repartidor_id, detalle)
           VALUES ($1, 'recompensa_campana', $2, $3, $4, $5)`,
          [repartidorId, campaign.recompensa_usd, newBalance, campaign.id, `Recompensa de la campaña: ${campaign.titulo}`]
        );
      } else {
        const existing = await client.query(
          `SELECT 1 FROM recompensas_campana_repartidor
           WHERE campana_id = $1 AND repartidor_id = $2`,
          [campaign.id, repartidorId]
        );
        rewarded = existing.rows.length > 0;
      }
    } else {
      const existing = await client.query(
        `SELECT 1 FROM recompensas_campana_repartidor
         WHERE campana_id = $1 AND repartidor_id = $2`,
        [campaign.id, repartidorId]
      );
      rewarded = existing.rows.length > 0;
    }
    progress.push({
      id: campaign.id,
      titulo: campaign.titulo,
      descripcion: campaign.descripcion,
      metrica: campaign.metrica,
      objetivo: campaign.objetivo,
      progreso: Math.min(completed, campaign.objetivo),
      recompensaUsd: Number(campaign.recompensa_usd),
      recompensada: rewarded
    });
  }
  return progress;
};
