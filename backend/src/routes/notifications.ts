import { Router, type NextFunction, type Request, type Response } from 'express';
import { pool } from '../db';
import { requireAdmin, requireAuth, requireRole } from '../middleware/auth';
import { ensurePushTargetsTable } from '../utils/pushNotifications';

const router = Router();

router.use(requireAuth);

const requireNotificationAccess = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  if (req.authUser?.rol === 'cliente') {
    next();
    return;
  }
  if (req.authUser?.rol === 'repartidor') {
    await requireRole('repartidor')(req, res, next);
    return;
  }
  await requireAdmin(req, res, next);
};

router.post('/device-token', requireNotificationAccess, async (req: Request, res: Response): Promise<any> => {
  const userId = req.authUser?.id;
  const token = req.body?.token;
  const platform = req.body?.platform;
  const disponible = req.body?.disponible;
  if (!userId) return res.status(401).json({ error: 'Sesión inválida.' });
  if (typeof token !== 'string' || token.length < 20 || token.length > 4096
    || (platform !== 'android' && platform !== 'web')
    || (disponible !== undefined && typeof disponible !== 'boolean')
    || (!req.authUser?.es_admin && req.authUser?.rol === 'cliente' && disponible === true)) {
    return res.status(400).json({ error: 'El token, la plataforma o la disponibilidad no son válidos.' });
  }

  try {
    await ensurePushTargetsTable();
    await pool.query(
      `INSERT INTO notification_devices (token, user_id, platform, disponible)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (token) DO UPDATE
       SET user_id = EXCLUDED.user_id,
           platform = EXCLUDED.platform,
           disponible = EXCLUDED.disponible,
           actualizado_en = CURRENT_TIMESTAMP`,
      [token, userId, platform, req.authUser?.rol === 'repartidor' && disponible === true]
    );
    res.json({ mensaje: 'Dispositivo registrado para notificaciones.' });
  } catch (error) {
    console.error('Error al registrar el dispositivo para notificaciones:', error);
    res.status(500).json({ error: 'No se pudo registrar el dispositivo.' });
  }
});

router.get('/preferences', async (req: Request, res: Response): Promise<any> => {
  const userId = req.authUser?.id;
  if (!userId) return res.status(401).json({ error: 'Sesión inválida.' });
  if (req.authUser?.es_admin || (req.authUser?.rol !== 'cliente' && req.authUser?.rol !== 'repartidor')) {
    return res.status(403).json({ error: 'Esta preferencia solo está disponible para clientes y repartidores.' });
  }

  try {
    await ensurePushTargetsTable();
    await pool.query(
      'INSERT INTO notification_preferences (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING',
      [userId]
    );
    const result = await pool.query(
      'SELECT promotions_enabled AS promociones_activas FROM notification_preferences WHERE user_id = $1',
      [userId]
    );
    res.json({ promociones_activas: result.rows[0]?.promociones_activas === true });
  } catch (error) {
    console.error('Error al consultar las preferencias de notificaciones:', error);
    res.status(500).json({ error: 'No se pudieron consultar las preferencias de notificaciones.' });
  }
});

router.put('/preferences', async (req: Request, res: Response): Promise<any> => {
  const userId = req.authUser?.id;
  const enabled = req.body?.promociones_activas;
  if (!userId) return res.status(401).json({ error: 'Sesión inválida.' });
  if (req.authUser?.es_admin || (req.authUser?.rol !== 'cliente' && req.authUser?.rol !== 'repartidor')) {
    return res.status(403).json({ error: 'Esta preferencia solo está disponible para clientes y repartidores.' });
  }
  if (typeof enabled !== 'boolean') {
    return res.status(400).json({ error: 'La preferencia de promociones no es válida.' });
  }

  try {
    await ensurePushTargetsTable();
    const result = await pool.query(
      `INSERT INTO notification_preferences
       (user_id, promotions_enabled, promotions_consent_at, promotions_due_at)
       VALUES (
         $1,
         $2,
         CASE WHEN $2 THEN CURRENT_TIMESTAMP END,
         CASE WHEN $2 THEN CURRENT_TIMESTAMP + (7 + random() * 2) * INTERVAL '1 day' END
       )
       ON CONFLICT (user_id) DO UPDATE
       SET promotions_enabled = EXCLUDED.promotions_enabled,
           promotions_consent_at = CASE
             WHEN EXCLUDED.promotions_enabled AND NOT notification_preferences.promotions_enabled
               THEN CURRENT_TIMESTAMP
             ELSE notification_preferences.promotions_consent_at
           END,
           promotions_withdrawn_at = CASE
             WHEN EXCLUDED.promotions_enabled THEN NULL
             ELSE CURRENT_TIMESTAMP
           END,
           promotions_due_at = CASE
             WHEN NOT EXCLUDED.promotions_enabled THEN NULL
             WHEN NOT notification_preferences.promotions_enabled
               OR notification_preferences.promotions_due_at IS NULL
               THEN CURRENT_TIMESTAMP + (7 + random() * 2) * INTERVAL '1 day'
             ELSE notification_preferences.promotions_due_at
           END,
           promotions_claimed_at = CASE
             WHEN EXCLUDED.promotions_enabled THEN notification_preferences.promotions_claimed_at
             ELSE NULL
           END,
           updated_at = CURRENT_TIMESTAMP
       RETURNING promotions_enabled AS promociones_activas`,
      [userId, enabled]
    );
    res.json({ promociones_activas: result.rows[0]?.promociones_activas === true });
  } catch (error) {
    console.error('Error al actualizar las preferencias de notificaciones:', error);
    res.status(500).json({ error: 'No se pudieron actualizar las preferencias de notificaciones.' });
  }
});

router.put('/availability', requireRole('repartidor'), async (req: Request, res: Response): Promise<any> => {
  const userId = req.authUser?.id;
  const disponible = req.body?.disponible;
  if (!userId) return res.status(401).json({ error: 'Sesión inválida.' });
  if (typeof disponible !== 'boolean') {
    return res.status(400).json({ error: 'El estado de disponibilidad no es válido.' });
  }

  try {
    await ensurePushTargetsTable();
    await pool.query(
      'UPDATE notification_devices SET disponible = $1, actualizado_en = CURRENT_TIMESTAMP WHERE user_id = $2',
      [disponible, userId]
    );
    res.json({ mensaje: 'Disponibilidad de notificaciones actualizada.' });
  } catch (error) {
    console.error('Error al actualizar la disponibilidad de notificaciones:', error);
    res.status(500).json({ error: 'No se pudo actualizar la disponibilidad.' });
  }
});

router.delete('/device-token', requireNotificationAccess, async (req: Request, res: Response): Promise<any> => {
  const userId = req.authUser?.id;
  const token = req.body?.token;
  if (!userId) return res.status(401).json({ error: 'Sesión inválida.' });
  if (typeof token !== 'string' || token.length < 20 || token.length > 4096) {
    return res.status(400).json({ error: 'El token de notificación no es válido.' });
  }

  try {
    await ensurePushTargetsTable();
    await pool.query('DELETE FROM notification_devices WHERE user_id = $1 AND token = $2', [userId, token]);
    res.json({ mensaje: 'Dispositivo retirado de las notificaciones.' });
  } catch (error) {
    console.error('Error al retirar el dispositivo de notificaciones:', error);
    res.status(500).json({ error: 'No se pudo retirar el dispositivo.' });
  }
});

export default router;
