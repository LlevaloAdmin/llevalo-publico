import { Router, type Request, type Response } from 'express';
import { pool } from '../db';
import { adminActionRateLimit } from '../middleware/rateLimits';
import { requireAdmin, requireAuth, requireRole } from '../middleware/auth';
import { asegurarTablasEmpresa, puntoEnSanDiego, type BusinessProfile } from '../utils/business';

const router = Router();
router.use(requireAuth);

const obtenerId = (value: string | string[] | undefined): number | null => {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

router.get('/me', requireRole('cliente'), async (req: Request, res: Response): Promise<void> => {
  try {
    await asegurarTablasEmpresa();
    const result = await pool.query<BusinessProfile>(
      `SELECT usuario_id, nombre_empresa, direccion, lat, lon, indicaciones, activo, creado_en, actualizado_en
       FROM perfiles_empresa WHERE usuario_id = $1`,
      [req.authUser?.id]
    );
    res.json({ perfil: result.rows[0] ?? null });
  } catch (error) {
    console.error('No se pudo cargar el perfil empresarial:', error);
    res.status(503).json({ error: 'No se pudo cargar la cuenta empresarial.' });
  }
});

router.put('/me', requireRole('cliente'), adminActionRateLimit, async (req: Request, res: Response): Promise<void> => {
  const usuarioId = req.authUser?.id;
  const nombre = typeof req.body?.nombre_empresa === 'string' ? req.body.nombre_empresa.trim() : '';
  const direccion = typeof req.body?.direccion === 'string' ? req.body.direccion.trim() : '';
  const indicaciones = typeof req.body?.indicaciones === 'string' ? req.body.indicaciones.trim() : '';
  const lat = Number(req.body?.lat);
  const lon = Number(req.body?.lon);
  if (!usuarioId
    || !nombre || nombre.length > 100
    || !direccion || direccion.length > 300
    || indicaciones.length > 300
    || !puntoEnSanDiego(lat, lon)) {
    res.status(400).json({ error: 'Completa el nombre, la dirección y una ubicación dentro del municipio San Diego.' });
    return;
  }

  try {
    await asegurarTablasEmpresa();
    const result = await pool.query<BusinessProfile>(
      `UPDATE perfiles_empresa
       SET nombre_empresa = $2, direccion = $3, lat = $4, lon = $5,
           indicaciones = $6, actualizado_en = CURRENT_TIMESTAMP
       WHERE usuario_id = $1 AND activo = TRUE
       RETURNING usuario_id, nombre_empresa, direccion, lat, lon, indicaciones, activo, creado_en, actualizado_en`,
      [usuarioId, nombre, direccion, lat, lon, indicaciones]
    );
    if (!result.rows[0]) {
      res.status(403).json({ error: 'La cuenta empresarial no está habilitada.' });
      return;
    }
    await pool.query(
      `INSERT INTO actividad_empresa (cuenta_id, actor_id, evento, detalle)
       VALUES ($1, $1, 'perfil_actualizado', $2)`,
      [usuarioId, `Actualizó el perfil y la ubicación de ${nombre}.`]
    );
    res.json({ perfil: result.rows[0] });
  } catch (error) {
    console.error('No se pudo guardar el perfil empresarial:', error);
    res.status(500).json({ error: 'No se pudieron guardar los datos de la empresa.' });
  }
});

router.get('/admin/cuentas', requireAdmin, async (_req: Request, res: Response): Promise<void> => {
  try {
    await asegurarTablasEmpresa();
    const result = await pool.query(
      `SELECT p.usuario_id, p.nombre_empresa, p.direccion, p.lat, p.lon, p.indicaciones, p.activo,
              p.creado_en, p.actualizado_en, u.nombre AS cliente_nombre, u.email AS cliente_email,
              u.telefono AS cliente_telefono,
              (SELECT COUNT(*)::integer FROM actividad_empresa a WHERE a.cuenta_id = p.usuario_id) AS actividad_total,
              COALESCE((
                SELECT json_agg(json_build_object(
                  'evento', a.evento, 'detalle', a.detalle, 'creado_en', a.creado_en
                ) ORDER BY a.creado_en DESC)
                FROM (
                  SELECT evento, detalle, creado_en
                  FROM actividad_empresa
                  WHERE cuenta_id = p.usuario_id
                  ORDER BY creado_en DESC
                  LIMIT 10
                ) a
              ), '[]'::json) AS actividad
       FROM perfiles_empresa p
       JOIN usuarios u ON u.id = p.usuario_id
       ORDER BY p.actualizado_en DESC`
    );
    res.json({ cuentas: result.rows });
  } catch (error) {
    console.error('No se pudieron cargar las cuentas empresariales:', error);
    res.status(500).json({ error: 'No se pudieron consultar las cuentas empresariales.' });
  }
});

router.post('/admin/cuentas', requireAdmin, adminActionRateLimit, async (req: Request, res: Response): Promise<void> => {
  const usuarioId = Number(req.body?.usuario_id);
  if (!Number.isSafeInteger(usuarioId) || usuarioId <= 0) {
    res.status(400).json({ error: 'Selecciona una cuenta de cliente válida.' });
    return;
  }
  try {
    await asegurarTablasEmpresa();
    const result = await pool.query(
      `WITH cliente AS (
         UPDATE usuarios SET es_empresa = TRUE
         WHERE id = $1 AND rol = 'cliente'
         RETURNING id
       )
       INSERT INTO perfiles_empresa (usuario_id, activo)
       SELECT id, TRUE FROM cliente
       ON CONFLICT (usuario_id) DO UPDATE SET activo = TRUE, actualizado_en = CURRENT_TIMESTAMP
       RETURNING usuario_id, activo`,
      [usuarioId]
    );
    if (!result.rows[0]) {
      res.status(404).json({ error: 'No se encontró una cuenta de cliente.' });
      return;
    }
    await pool.query(
      `INSERT INTO actividad_empresa (cuenta_id, actor_id, evento, detalle)
       VALUES ($1, $2, 'cuenta_habilitada', 'Un administrador habilitó el perfil empresarial.')`,
      [usuarioId, req.authUser?.id ?? null]
    );
    res.status(201).json({ cuenta: result.rows[0] });
  } catch (error) {
    console.error('No se pudo habilitar la cuenta empresarial:', error);
    res.status(500).json({ error: 'No se pudo habilitar la cuenta empresarial.' });
  }
});

router.put('/admin/cuentas/:id', requireAdmin, adminActionRateLimit, async (req: Request, res: Response): Promise<void> => {
  const usuarioId = obtenerId(req.params.id);
  const activo = req.body?.activo;
  if (!usuarioId || typeof activo !== 'boolean') {
    res.status(400).json({ error: 'La cuenta o el estado indicados no son válidos.' });
    return;
  }
  try {
    await asegurarTablasEmpresa();
    const result = await pool.query(
      `WITH cliente AS (
         UPDATE usuarios SET es_empresa = $2
         WHERE id = $1 AND rol = 'cliente'
         RETURNING id
       )
       INSERT INTO perfiles_empresa (usuario_id, activo)
       SELECT id, $2 FROM cliente
       ON CONFLICT (usuario_id) DO UPDATE
         SET activo = $2, actualizado_en = CURRENT_TIMESTAMP
       RETURNING usuario_id, activo`,
      [usuarioId, activo]
    );
    if (!result.rows[0]) {
      res.status(404).json({ error: 'No se encontró la cuenta empresarial.' });
      return;
    }
    await pool.query(
      `INSERT INTO actividad_empresa (cuenta_id, actor_id, evento, detalle)
       VALUES ($1, $2, $3, $4)`,
      [usuarioId, req.authUser?.id ?? null, activo ? 'cuenta_habilitada' : 'cuenta_pausada',
        activo ? 'Un administrador habilitó la cuenta empresarial.' : 'Un administrador pausó la cuenta empresarial.']
    );
    res.json({ cuenta: result.rows[0] });
  } catch (error) {
    console.error('No se pudo cambiar el estado de la cuenta empresarial:', error);
    res.status(500).json({ error: 'No se pudo actualizar la cuenta empresarial.' });
  }
});

router.get('/admin/clientes', requireAdmin, async (_req: Request, res: Response): Promise<void> => {
  try {
    await asegurarTablasEmpresa();
    const result = await pool.query(
      `SELECT u.id, u.nombre, u.email
       FROM usuarios u
       LEFT JOIN perfiles_empresa p ON p.usuario_id = u.id
       WHERE u.rol = 'cliente' AND p.usuario_id IS NULL
       ORDER BY u.nombre, u.id
       LIMIT 500`
    );
    res.json({ clientes: result.rows });
  } catch (error) {
    console.error('No se pudieron consultar los clientes habilitables:', error);
    res.status(500).json({ error: 'No se pudo cargar la lista de clientes.' });
  }
});

export default router;
