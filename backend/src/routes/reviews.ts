import { Router, type Request, type Response } from 'express';
import { pool } from '../db';
import { requireAdmin, requireAuth } from '../middleware/auth';
import { tablasPedidosListas } from './pedidos';
import { actualizarCalificacionPersistida, calculateReputationRating, rankForRating } from '../utils/reputation';
import { normalizarComentarioResena } from '../utils/reviewRules';
import { asegurarTablasEmpresa } from '../utils/business';
import { asegurarTablasBilletera } from '../utils/courierWallet';
import { ensureProfileColumns } from './auth';

const router = Router();
let reviewsTableReady: Promise<void> | null = null;

const ensureReviewsTable = (): Promise<void> => {
  if (!reviewsTableReady) {
    reviewsTableReady = (async () => {
      await tablasPedidosListas;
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
      CREATE INDEX IF NOT EXISTS evaluaciones_usuarios_evaluado_idx
        ON evaluaciones_usuarios(evaluado_id, creado_en DESC);
      ALTER TABLE evaluaciones_usuarios
        ADD COLUMN IF NOT EXISTS comentario VARCHAR(500) NOT NULL DEFAULT '';
      `);
    })().catch(error => {
      reviewsTableReady = null;
      throw error;
    });
  }
  return reviewsTableReady;
};

const parsePositiveId = (value: unknown): number | null => {
  if (typeof value !== 'string' || !/^[1-9]\d{0,8}$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
};

router.use(requireAuth);

router.get('/summary', async (req: Request, res: Response): Promise<any> => {
  const authUser = req.authUser;
  const includeAllOrders = req.query.all === 'true';
  if (!authUser) return res.status(401).json({ error: 'Sesión inválida.' });

  try {
    await ensureReviewsTable();
    const [profileResult, completedOrders] = await Promise.all([
      pool.query(
        `SELECT COALESCE((SELECT AVG(estrellas) FROM evaluaciones_usuarios
                          WHERE evaluado_id = $1), 0)::numeric(3,2) AS promedio,
                (SELECT COUNT(*)::integer FROM evaluaciones_usuarios
                 WHERE evaluado_id = $1) AS cantidad,
                (SELECT COUNT(*)::integer FROM pedidos
                 WHERE estado = 'completado' AND (cliente_id = $1 OR repartidor_id = $1)) AS servicios_completados,
                (SELECT COUNT(*)::integer FROM pedidos
                 WHERE estado = 'cancelado'
                   AND ((cliente_id = $1 AND motivo_cancelacion = 'cliente_cancelado')
                     OR (repartidor_id = $1 AND motivo_cancelacion = 'repartidor_cancelado'))) AS cancelaciones_atribuidas`,
        [authUser.id]
      ),
      pool.query(
        `SELECT p.id AS pedido_id, p.tipo_servicio, p.creado_en,
                u.id AS contraparte_id, u.nombre AS contraparte_nombre,
                u.foto AS contraparte_foto, u.vehiculo AS contraparte_vehiculo,
                COALESCE(mi.estrellas, 0)::integer AS mis_estrellas,
                COALESCE(mi.comentario, '') AS mi_comentario,
                COUNT(*) OVER()::integer AS total_pedidos
         FROM pedidos p
         JOIN usuarios u ON u.id = CASE WHEN p.cliente_id = $1 THEN p.repartidor_id ELSE p.cliente_id END
         LEFT JOIN evaluaciones_usuarios mi ON mi.pedido_id = p.id AND mi.evaluador_id = $1
         WHERE p.estado = 'completado'
           AND (p.cliente_id = $1 OR p.repartidor_id = $1)
           AND p.repartidor_id IS NOT NULL
         ORDER BY p.creado_en DESC
         ${includeAllOrders ? '' : 'LIMIT 3'}`,
        [authUser.id]
      )
    ]);

    const cantidad = Number(profileResult.rows[0]?.cantidad ?? 0);
    const promedio = calculateReputationRating(
      Number(profileResult.rows[0]?.promedio ?? 0),
      cantidad,
      Number(profileResult.rows[0]?.servicios_completados ?? 0),
      Number(profileResult.rows[0]?.cancelaciones_atribuidas ?? 0)
    );
    await pool.query('UPDATE usuarios SET calificacion = $2 WHERE id = $1', [authUser.id, promedio]);
    const totalPedidos = Number(completedOrders.rows[0]?.total_pedidos ?? 0);
    res.json({
      perfil: { promedio, cantidad, rango: rankForRating(promedio, cantidad) },
      pedidos: completedOrders.rows,
      total_pedidos: totalPedidos
    });
  } catch (error) {
    console.error('Error consultando las calificaciones:', error);
    res.status(500).json({ error: 'No se pudieron consultar las calificaciones.' });
  }
});

router.get('/admin/users', requireAdmin, async (_req: Request, res: Response): Promise<any> => {
  try {
    await ensureReviewsTable();
    await Promise.all([
      ensureProfileColumns(),
      asegurarTablasEmpresa(),
      asegurarTablasBilletera()
    ]);
    const result = await pool.query(
      `SELECT u.id, u.nombre, u.email, u.rol, u.es_admin, u.es_empresa,
              p.nombre_empresa, COALESCE(w.saldo_usd, 0)::numeric(12,2) AS saldo_usd,
              COALESCE(reputacion.promedio, 0)::numeric(3,2) AS promedio,
              COALESCE(reputacion.cantidad, 0)::integer AS cantidad_resenas,
              COALESCE(servicios.total, 0)::integer AS servicios_completados,
              COALESCE(servicios.cancelaciones, 0)::integer AS cancelaciones
       FROM usuarios u
       LEFT JOIN perfiles_empresa p ON p.usuario_id = u.id AND p.activo = TRUE
       LEFT JOIN billeteras_repartidor w ON w.repartidor_id = u.id
       LEFT JOIN LATERAL (
         SELECT AVG(e.estrellas) AS promedio, COUNT(*) AS cantidad
         FROM evaluaciones_usuarios e
         JOIN pedidos pedido_resena ON pedido_resena.id = e.pedido_id
         WHERE e.evaluado_id = u.id
           AND (u.rol <> 'repartidor'
                OR (pedido_resena.estado = 'completado'
                    AND e.evaluador_id = pedido_resena.cliente_id
                    AND e.evaluado_id = pedido_resena.repartidor_id))
       ) reputacion ON TRUE
       LEFT JOIN LATERAL (
         SELECT COUNT(*) FILTER (WHERE pedido.estado = 'completado') AS total,
                COUNT(*) FILTER (
                  WHERE pedido.estado = 'cancelado'
                    AND ((u.rol = 'cliente' AND pedido.cliente_id = u.id AND pedido.motivo_cancelacion = 'cliente_cancelado')
                      OR (u.rol = 'repartidor' AND pedido.repartidor_id = u.id AND pedido.motivo_cancelacion = 'repartidor_cancelado'))
                ) AS cancelaciones
         FROM pedidos pedido
         WHERE pedido.cliente_id = u.id OR pedido.repartidor_id = u.id
       ) servicios ON TRUE
       ORDER BY u.es_admin DESC,
                COALESCE(reputacion.promedio, 0) DESC,
                COALESCE(reputacion.cantidad, 0) DESC,
                u.nombre, u.id`
    );
    res.json({
      usuarios: result.rows.map(user => {
        const cantidad = Number(user.cantidad_resenas);
        const promedio = calculateReputationRating(
          Number(user.promedio),
          cantidad,
          Number(user.servicios_completados),
          Number(user.cancelaciones)
        );
        return {
          ...user,
          es_admin: user.es_admin === true,
          es_empresa: user.es_empresa === true,
          promedio,
          cantidad_resenas: cantidad,
          servicios_completados: Number(user.servicios_completados),
          cancelaciones_atribuidas: Number(user.cancelaciones),
          saldo_usd: Number(user.saldo_usd),
          rango: rankForRating(promedio, cantidad)
        };
      })
    });
  } catch (error) {
    console.error('No se pudo cargar el directorio de usuarios:', error);
    res.status(500).json({ error: 'No se pudo cargar el directorio de usuarios.' });
  }
});

router.get('/admin/users/:id/reviews', requireAdmin, async (req: Request, res: Response): Promise<any> => {
  const userId = parsePositiveId(req.params.id);
  const rawOffset = req.query.offset;
  const offset = rawOffset === undefined
    ? 0
    : typeof rawOffset === 'string' && /^\d{1,7}$/.test(rawOffset)
      ? Number(rawOffset)
      : Number.NaN;
  if (!userId || !Number.isSafeInteger(offset)) {
    return res.status(400).json({ error: 'La cuenta o la página de reseñas no son válidas.' });
  }
  try {
    await ensureReviewsTable();
    const [reviews, total] = await Promise.all([
      pool.query(
        `SELECT e.id, e.estrellas, e.comentario, e.creado_en, p.tipo_servicio,
                evaluador.nombre AS evaluador_nombre
         FROM evaluaciones_usuarios e
         JOIN pedidos p ON p.id = e.pedido_id
         JOIN usuarios evaluador ON evaluador.id = e.evaluador_id
         WHERE e.evaluado_id = $1
           AND (p.estado <> 'completado'
                OR e.evaluado_id <> p.repartidor_id
                OR e.evaluador_id = p.cliente_id)
         ORDER BY e.creado_en DESC, e.id DESC
         LIMIT 50 OFFSET $2`,
        [userId, offset]
      ),
      pool.query(
        `SELECT COUNT(*)::integer AS total
         FROM evaluaciones_usuarios e
         JOIN pedidos p ON p.id = e.pedido_id
         WHERE e.evaluado_id = $1
           AND (p.estado <> 'completado'
                OR e.evaluado_id <> p.repartidor_id
                OR e.evaluador_id = p.cliente_id)`,
        [userId]
      )
    ]);
    res.json({ resenas: reviews.rows, total: Number(total.rows[0]?.total ?? 0), offset });
  } catch (error) {
    console.error('No se pudieron cargar las reseñas del usuario para administración:', error);
    res.status(500).json({ error: 'No se pudieron cargar las reseñas del usuario.' });
  }
});

router.get('/profile/:id', async (req: Request, res: Response): Promise<any> => {
  const authUser = req.authUser;
  const profileId = parsePositiveId(req.params.id);
  const orderId = parsePositiveId(req.query.pedidoId);
  const rawOffset = req.query.resenasDesde;
  const offset = rawOffset === undefined
    ? 0
    : typeof rawOffset === 'string' && /^\d{1,6}$/.test(rawOffset)
      ? Number(rawOffset)
      : Number.NaN;
  if (!authUser) return res.status(401).json({ error: 'Sesión inválida.' });
  if (!profileId || !orderId || profileId === authUser.id || !Number.isSafeInteger(offset)) {
    return res.status(400).json({ error: 'La cuenta o el pedido solicitado no son válidos.' });
  }

  try {
    await ensureReviewsTable();
    const result = await pool.query(
      `SELECT u.id, u.nombre, u.rol, u.foto, u.vehiculo, u.vehiculo_foto,
              CASE WHEN u.rol = 'repartidor' THEN pedido_perfil.tipo_vehiculo ELSE u.tipo_vehiculo END AS tipo_vehiculo,
              CASE WHEN u.rol = 'repartidor' AND pedido_perfil.tipo_vehiculo = 'moto' THEN 1
                   WHEN EXISTS (
                     SELECT 1 FROM postulaciones po
                     WHERE po.pedido_id = $3 AND po.repartidor_id = u.id
                   )
                   THEN (SELECT po.pasajeros_max FROM postulaciones po
                         WHERE po.pedido_id = $3 AND po.repartidor_id = u.id)
                   ELSE u.pasajeros_max_carro
              END AS pasajeros_max,
              CASE WHEN EXISTS (
                     SELECT 1 FROM postulaciones po
                     WHERE po.pedido_id = $3 AND po.repartidor_id = u.id
                   )
                   THEN (SELECT po.peso_maximo_kg FROM postulaciones po
                         WHERE po.pedido_id = $3 AND po.repartidor_id = u.id)
                   WHEN pedido_perfil.tipo_vehiculo = 'moto' THEN u.peso_maximo_moto_kg
                   ELSE u.peso_maximo_carro_kg
              END AS peso_maximo_kg,
              COALESCE((
                SELECT AVG(e.estrellas)
                FROM evaluaciones_usuarios e
                JOIN pedidos pedido_resena ON pedido_resena.id = e.pedido_id
                WHERE e.evaluado_id = u.id
                  AND (u.rol <> 'repartidor'
                       OR (pedido_resena.estado = 'completado'
                           AND e.evaluador_id = pedido_resena.cliente_id
                           AND e.evaluado_id = pedido_resena.repartidor_id))
              ), 0)::numeric(3,2) AS promedio,
              (
                SELECT COUNT(*)::integer
                FROM evaluaciones_usuarios e
                JOIN pedidos pedido_resena ON pedido_resena.id = e.pedido_id
                WHERE e.evaluado_id = u.id
                  AND (u.rol <> 'repartidor'
                       OR (pedido_resena.estado = 'completado'
                           AND e.evaluador_id = pedido_resena.cliente_id
                           AND e.evaluado_id = pedido_resena.repartidor_id))
              ) AS cantidad,
              (SELECT COUNT(*)::integer FROM pedidos servicios
               WHERE servicios.estado = 'completado'
                 AND (servicios.cliente_id = u.id OR servicios.repartidor_id = u.id)) AS servicios_completados,
              (SELECT COUNT(*)::integer FROM pedidos cancelados
               WHERE cancelados.estado = 'cancelado'
                 AND ((u.rol = 'cliente' AND cancelados.cliente_id = u.id AND cancelados.motivo_cancelacion = 'cliente_cancelado')
                   OR (u.rol = 'repartidor' AND cancelados.repartidor_id = u.id AND cancelados.motivo_cancelacion = 'repartidor_cancelado'))) AS cancelaciones_atribuidas
       FROM usuarios u
       JOIN pedidos pedido_perfil ON pedido_perfil.id = $3
       WHERE u.id = $2
         AND EXISTS (
           SELECT 1
           FROM pedidos p
           WHERE p.id = $3
             AND p.estado <> 'cancelado'
             AND (
               (p.cliente_id = $1 AND (
                 p.repartidor_id = $2
                 OR EXISTS (
                   SELECT 1 FROM postulaciones po
                   WHERE po.pedido_id = p.id AND po.repartidor_id = $2
                 )
               ))
               OR (p.repartidor_id = $1 AND p.cliente_id = $2)
               OR (p.cliente_id = $2 AND p.estado IN ('pendiente', 'postulado')
                   AND p.publicado_en > CURRENT_TIMESTAMP - INTERVAL '120 seconds'
                   AND EXISTS (SELECT 1 FROM usuarios viewer WHERE viewer.id = $1 AND viewer.rol = 'repartidor'))
               OR (p.cliente_id = $2 AND EXISTS (
                 SELECT 1 FROM postulaciones po
                 WHERE po.pedido_id = p.id AND po.repartidor_id = $1
               ))
             )
         )`,
      [authUser.id, profileId, orderId]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'No se encontró el perfil asociado a este pedido.' });
    }

    const profile = result.rows[0];
    const reviews = await pool.query(
      `SELECT e.id, e.estrellas, e.comentario, e.creado_en, p.tipo_servicio,
              evaluador.rol AS evaluador_rol
       FROM evaluaciones_usuarios e
       JOIN pedidos p ON p.id = e.pedido_id
       JOIN usuarios evaluador ON evaluador.id = e.evaluador_id
       WHERE e.evaluado_id = $1
         AND p.estado = 'completado'
         AND ((e.evaluado_id = p.repartidor_id AND e.evaluador_id = p.cliente_id)
           OR (e.evaluado_id = p.cliente_id AND e.evaluador_id = p.repartidor_id))
       ORDER BY e.creado_en DESC
       LIMIT $3 OFFSET $2`,
      [profileId, offset, offset === 0 ? 3 : 10]
    );
    const promedio = calculateReputationRating(
      Number(profile.promedio),
      Number(profile.cantidad),
      Number(profile.servicios_completados ?? 0),
      Number(profile.cancelaciones_atribuidas ?? 0)
    );
    const cantidad = Number(profile.cantidad);
    res.json({
      perfil: {
        id: profile.id,
        nombre: profile.nombre,
        rol: profile.rol,
        foto: profile.foto || '',
        vehiculo: profile.vehiculo || '',
        vehiculo_foto: profile.vehiculo_foto || '',
        tipo_vehiculo: profile.tipo_vehiculo || 'moto',
        pasajeros_max: profile.pasajeros_max == null ? null : Number(profile.pasajeros_max),
        peso_maximo_kg: profile.peso_maximo_kg == null ? null : Number(profile.peso_maximo_kg),
        servicios_completados: Number(profile.servicios_completados ?? 0),
        pedido_id: orderId,
        promedio,
        cantidad,
        total_resenas: cantidad,
        rango: rankForRating(promedio, cantidad),
        resenas: reviews.rows
      }
    });
  } catch (error) {
    console.error('Error consultando el perfil público:', error);
    res.status(500).json({ error: 'No se pudo consultar el perfil.' });
  }
});

router.post('/', async (req: Request, res: Response): Promise<any> => {
  const authUser = req.authUser;
  const pedidoId = Number.isSafeInteger(req.body?.pedidoId) && req.body.pedidoId > 0
    ? req.body.pedidoId as number
    : null;
  const estrellas = req.body?.estrellas;
  const comentario = normalizarComentarioResena(req.body?.comentario);
  if (!authUser) return res.status(401).json({ error: 'Sesión inválida.' });
  if (!pedidoId || !Number.isInteger(estrellas) || estrellas < 1 || estrellas > 5 || comentario === null) {
    return res.status(400).json({ error: 'El pedido, la calificación o el comentario no son válidos. El comentario admite hasta 500 caracteres.' });
  }

  try {
    await ensureReviewsTable();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const inserted = await client.query(
      `INSERT INTO evaluaciones_usuarios (pedido_id, evaluador_id, evaluado_id, estrellas, comentario)
       SELECT p.id, $2,
              CASE WHEN p.cliente_id = $2 THEN p.repartidor_id ELSE p.cliente_id END,
              $3, $4
       FROM pedidos p
       WHERE p.id = $1
         AND p.estado = 'completado'
         AND (p.cliente_id = $2 OR p.repartidor_id = $2)
         AND p.repartidor_id IS NOT NULL
         AND p.cliente_id <> p.repartidor_id
       ON CONFLICT (pedido_id, evaluador_id) DO NOTHING
       RETURNING evaluado_id`,
        [pedidoId, authUser.id, estrellas, comentario]
      );
      if (inserted.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Solo puedes calificar una vez a la otra persona después de completar un pedido.' });
      }

      const calificacion = await actualizarCalificacionPersistida(client, Number(inserted.rows[0].evaluado_id));
      await client.query('COMMIT');
      res.status(201).json({
        mensaje: 'Gracias por calificar el servicio.',
        calificacion
      });
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Error al revertir el registro de la calificación:', rollbackError);
      }
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    console.error('Error guardando la calificación:', error);
    res.status(500).json({ error: 'No se pudo guardar la calificación.' });
  }
});

export default router;
