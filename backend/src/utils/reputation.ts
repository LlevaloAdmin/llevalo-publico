import type { PoolClient } from 'pg';

export type ReputationRank = 'Nuevo' | 'Bronce' | 'Plata' | 'Oro' | 'Platino' | 'Diamante';

export const calculateReputationRating = (
  reviewAverage: number,
  reviewCount: number,
  completedServices: number,
  attributedCancellations: number
): number => {
  const safeAverage = Number.isFinite(reviewAverage) ? Math.min(5, Math.max(1, reviewAverage)) : 4.5;
  const safeReviewCount = Number.isFinite(reviewCount) ? Math.max(0, Math.floor(reviewCount)) : 0;
  const safeCompleted = Number.isFinite(completedServices) ? Math.max(0, Math.floor(completedServices)) : 0;
  const safeCancellations = Number.isFinite(attributedCancellations) ? Math.max(0, Math.floor(attributedCancellations)) : 0;
  const smoothedReviews = (safeAverage * safeReviewCount + 4.5 * 5) / (safeReviewCount + 5);
  const reliability = ((safeCompleted + 8) / (safeCompleted + safeCancellations + 10)) * 5;
  return Number((smoothedReviews * 0.8 + reliability * 0.2).toFixed(2));
};

export const actualizarCalificacionPersistida = async (client: PoolClient, userId: number): Promise<number> => {
  await client.query(`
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
    )
  `);
  const aggregate = await client.query(
    `SELECT COALESCE((SELECT AVG(estrellas) FROM evaluaciones_usuarios
                      WHERE evaluado_id = $1), 0) AS promedio,
            (SELECT COUNT(*)::integer FROM evaluaciones_usuarios
             WHERE evaluado_id = $1) AS cantidad,
            (SELECT COUNT(*)::integer FROM pedidos
             WHERE estado = 'completado' AND (cliente_id = $1 OR repartidor_id = $1)) AS servicios_completados,
            (SELECT COUNT(*)::integer FROM pedidos
             WHERE estado = 'cancelado'
               AND ((cliente_id = $1 AND motivo_cancelacion = 'cliente_cancelado')
                 OR (repartidor_id = $1 AND motivo_cancelacion = 'repartidor_cancelado'))) AS cancelaciones_atribuidas`,
    [userId]
  );
  const row = aggregate.rows[0];
  const rating = calculateReputationRating(
    Number(row?.promedio ?? 0),
    Number(row?.cantidad ?? 0),
    Number(row?.servicios_completados ?? 0),
    Number(row?.cancelaciones_atribuidas ?? 0)
  );
  await client.query('UPDATE usuarios SET calificacion = $2 WHERE id = $1', [userId, rating]);
  return rating;
};

export const rankForRating = (rating: number, count: number): ReputationRank => {
  if (count < 1) return 'Nuevo';
  if (rating >= 4.8) return 'Diamante';
  if (rating >= 4.5) return 'Platino';
  if (rating >= 4) return 'Oro';
  if (rating >= 3) return 'Plata';
  return 'Bronce';
};
