import { Router, type Request, type Response } from 'express';
import { pool } from '../db';
import { adminActionRateLimit } from '../middleware/rateLimits';
import { requireAdmin, requireAuth, requireRole } from '../middleware/auth';
import { calcularDescuentoCampana, asegurarTablasCampanas, type CampaignRow } from '../utils/campaigns';
import { puntoEnSanDiego } from '../utils/business';
import { tablasPedidosListas } from './pedidos';
import { registrarActividadDirecta } from '../utils/activity';
import {
  actualizarProgresoCampanasRepartidor,
  asegurarTablasCampanasRepartidor,
  type CourierCampaignRow
} from '../utils/courierCampaigns';

const router = Router();
const MAX_IMAGE_BYTES = 650 * 1024;
const IMAGE_PATTERN = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/;
const benefits = new Set(['free_service', 'fixed_discount', 'percentage_discount', 'banner']);
const audiences = new Set(['all', 'customers', 'businesses']);
const services = new Set(['all', 'envios', 'viajes']);

const idFromParam = (value: string | string[] | undefined): number | null => {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

const validUrl = (value: unknown): string => {
  if (typeof value !== 'string' || !value) return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.toString() : '';
  } catch {
    return '';
  }
};

const imageFromData = (value: unknown): { mime: string; data: Buffer } | null => {
  if (typeof value !== 'string') return null;
  const match = IMAGE_PATTERN.exec(value);
  if (!match) return null;
  const data = Buffer.from(match[2], 'base64');
  return data.length > 0 && data.length <= MAX_IMAGE_BYTES ? { mime: match[1], data } : null;
};

router.get('/admin/repartidores', requireAuth, requireAdmin, async (_req: Request, res: Response): Promise<void> => {
  try {
    await tablasPedidosListas;
    await asegurarTablasCampanasRepartidor();
    const result = await pool.query<CourierCampaignRow & { recompensas_emitidas: number }>(
      `SELECT c.*,
              (SELECT COUNT(*)::integer FROM recompensas_campana_repartidor r
               WHERE r.campana_id = c.id) AS recompensas_emitidas
       FROM campanas_repartidor c
       ORDER BY c.creado_en DESC, c.id DESC`
    );
    res.json({
      campanas: result.rows.map(campaign => ({
        id: campaign.id,
        titulo: campaign.titulo,
        descripcion: campaign.descripcion,
        metrica: campaign.metrica,
        objetivo: campaign.objetivo,
        recompensaUsd: Number(campaign.recompensa_usd),
        activa: campaign.activa,
        recompensasEmitidas: Number(campaign.recompensas_emitidas)
      }))
    });
  } catch (error) {
    console.error('No se pudieron cargar las campañas de repartidores:', error);
    res.status(500).json({ error: 'No se pudieron cargar las campañas de repartidores.' });
  }
});

router.post('/admin/repartidores', requireAuth, requireAdmin, adminActionRateLimit, async (req: Request, res: Response): Promise<void> => {
  const titulo = typeof req.body?.titulo === 'string' ? req.body.titulo.trim() : '';
  const descripcion = typeof req.body?.descripcion === 'string' ? req.body.descripcion.trim() : '';
  const metrica = req.body?.metrica;
  const objetivo = Number(req.body?.objetivo);
  const recompensa = Number(req.body?.recompensaUsd);
  if (!titulo || titulo.length > 100 || descripcion.length > 500
    || (metrica !== 'completed_trips' && metrica !== 'diamond_days')
    || !Number.isSafeInteger(objetivo) || objetivo < 1 || objetivo > 100_000
    || !Number.isFinite(recompensa) || recompensa < 0.01 || recompensa > 100_000) {
    res.status(400).json({ error: 'Revisa el nombre, la meta y el saldo de recompensa.' });
    return;
  }
  try {
    await tablasPedidosListas;
    await asegurarTablasCampanasRepartidor();
    const result = await pool.query<CourierCampaignRow>(
      `INSERT INTO campanas_repartidor (titulo, descripcion, metrica, objetivo, recompensa_usd)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [titulo, descripcion, metrica, objetivo, recompensa]
    );
    if (req.authUser?.id) {
      await registrarActividadDirecta(
        req.authUser.id,
        'admin',
        'campana_repartidor_creada',
        `Creó la campaña ${titulo} para repartidores.`
      );
    }
    const campaign = result.rows[0];
    res.status(201).json({
      campana: {
        id: campaign.id,
        titulo: campaign.titulo,
        descripcion: campaign.descripcion,
        metrica: campaign.metrica,
        objetivo: campaign.objetivo,
        recompensaUsd: Number(campaign.recompensa_usd),
        activa: campaign.activa,
        recompensasEmitidas: 0
      }
    });
  } catch (error) {
    console.error('No se pudo crear la campaña de repartidores:', error);
    res.status(500).json({ error: 'No se pudo crear la campaña de repartidores.' });
  }
});

router.put('/admin/repartidores/:id/estado', requireAuth, requireAdmin, adminActionRateLimit, async (req: Request, res: Response): Promise<void> => {
  const id = idFromParam(req.params.id);
  const activa = req.body?.activa;
  if (!id || typeof activa !== 'boolean') {
    res.status(400).json({ error: 'La campaña o el estado indicados no son válidos.' });
    return;
  }
  try {
    await tablasPedidosListas;
    await asegurarTablasCampanasRepartidor();
    const result = await pool.query<CourierCampaignRow>(
      `UPDATE campanas_repartidor
       SET activa = $2,
           activada_en = CASE WHEN $2 THEN CURRENT_TIMESTAMP ELSE activada_en END,
           actualizado_en = CURRENT_TIMESTAMP
       WHERE id = $1 RETURNING *`,
      [id, activa]
    );
    if (!result.rows[0]) {
      res.status(404).json({ error: 'No se encontró la campaña de repartidores.' });
      return;
    }
    if (!activa) {
      await pool.query('DELETE FROM progreso_campana_repartidor WHERE campana_id = $1', [id]);
    }
    res.json({ campana: { id, activa: result.rows[0].activa } });
  } catch (error) {
    console.error('No se pudo cambiar el estado de la campaña de repartidores:', error);
    res.status(500).json({ error: 'No se pudo cambiar el estado de la campaña.' });
  }
});

router.get('/repartidor/activas', requireAuth, requireRole('repartidor'), async (req: Request, res: Response): Promise<void> => {
  const repartidorId = req.authUser?.id;
  if (!repartidorId) {
    res.status(401).json({ error: 'Sesión inválida.' });
    return;
  }
  const client = await pool.connect();
  try {
    await tablasPedidosListas;
    await asegurarTablasCampanasRepartidor();
    await client.query('BEGIN');
    const campanas = await actualizarProgresoCampanasRepartidor(client, repartidorId);
    await client.query('COMMIT');
    res.json({ campanas });
  } catch (error) {
    console.error('No se pudo consultar el progreso de campañas del repartidor:', error);
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      console.error('No se pudo revertir la consulta de campañas del repartidor:', rollbackError);
    }
    res.status(500).json({ error: 'No se pudo consultar el progreso de tus recompensas.' });
  } finally {
    client.release();
  }
});

const viewCampaign = (row: CampaignRow) => ({
  id: row.id,
  titulo: row.titulo,
  descripcion: row.descripcion,
  beneficio: row.beneficio,
  audiencia: row.audiencia,
  servicio: row.servicio,
  descuento: Number(row.descuento),
  descuentoMaximo: Number(row.descuento_maximo),
  usosPorCuenta: row.usos_por_cuenta,
  presupuestoTotal: Number(row.presupuesto_total),
  presupuestoDisponible: Number(row.presupuesto_disponible),
  soloCuentasNuevas: row.solo_cuentas_nuevas,
  requiereSanDiego: row.requiere_san_diego,
  activa: row.activa,
  destinoUrl: row.destino_url,
  inicioEn: row.inicio_en,
  finEn: row.fin_en,
  creadoEn: row.creado_en,
  actualizadoEn: row.actualizado_en,
  imagenUrl: row.imagen_mime ? `/api/campanas/${row.id}/banner?v=${encodeURIComponent(new Date(row.actualizado_en).getTime())}` : null
});

const parseCampaignInput = (body: Record<string, unknown>) => {
  const titulo = typeof body.titulo === 'string' ? body.titulo.trim() : '';
  const descripcion = typeof body.descripcion === 'string' ? body.descripcion.trim() : '';
  const beneficio = body.beneficio;
  const audiencia = body.audiencia;
  const servicio = body.servicio;
  const descuento = Number(body.descuento ?? 0);
  const descuentoMaximo = Number(body.descuentoMaximo ?? 0);
  const usosPorCuenta = Number(body.usosPorCuenta ?? 1);
  const presupuesto = Number(body.presupuestoTotal ?? 0);
  const soloCuentasNuevas = body.soloCuentasNuevas === true;
  const requiereSanDiego = body.requiereSanDiego === true;
  const inicioEn = typeof body.inicioEn === 'string' && body.inicioEn ? new Date(body.inicioEn) : null;
  const finEn = typeof body.finEn === 'string' && body.finEn ? new Date(body.finEn) : null;
  const destinoUrl = body.destinoUrl === undefined ? 'https://llevalo.vercel.app/' : validUrl(body.destinoUrl);
  const imagen = body.imagen === undefined ? null : imageFromData(body.imagen);
  if (!titulo || titulo.length > 100 || descripcion.length > 500
    || typeof beneficio !== 'string' || !benefits.has(beneficio)
    || typeof audiencia !== 'string' || !audiences.has(audiencia)
    || typeof servicio !== 'string' || !services.has(servicio)
    || !Number.isFinite(descuento) || descuento < 0 || descuento > 100_000
    || !Number.isFinite(descuentoMaximo) || descuentoMaximo < 0 || descuentoMaximo > 100_000
    || !Number.isSafeInteger(usosPorCuenta) || usosPorCuenta < 1 || usosPorCuenta > 100
    || !Number.isFinite(presupuesto) || presupuesto < 0 || presupuesto > 10_000_000
    || (inicioEn !== null && !Number.isFinite(inicioEn.getTime()))
    || (finEn !== null && !Number.isFinite(finEn.getTime()))
    || (inicioEn !== null && finEn !== null && finEn <= inicioEn)
    || !destinoUrl
    || (body.imagen !== undefined && !imagen)
    || (beneficio !== 'banner' && presupuesto <= 0)
    || (beneficio === 'fixed_discount' && descuento <= 0)
    || (beneficio === 'percentage_discount' && (descuento <= 0 || descuento > 100))
    || (beneficio === 'free_service' && descuentoMaximo <= 0)
    || (beneficio === 'banner' && !imagen)) return null;
  return {
    titulo, descripcion, beneficio, audiencia, servicio, descuento, descuentoMaximo,
    usosPorCuenta, presupuesto, soloCuentasNuevas, requiereSanDiego, destinoUrl, imagen,
    inicioEn, finEn
  };
};

router.get('/admin', requireAuth, requireAdmin, async (_req: Request, res: Response): Promise<void> => {
  try {
    await tablasPedidosListas;
    await asegurarTablasCampanas();
    const result = await pool.query<CampaignRow>(
      `SELECT * FROM campanas ORDER BY creado_en DESC, id DESC`
    );
    res.json({ campanas: result.rows.map(viewCampaign) });
  } catch (error) {
    console.error('No se pudieron cargar las campañas administrativas:', error);
    res.status(500).json({ error: 'No se pudieron consultar las campañas.' });
  }
});

router.get('/activas', requireAuth, requireRole('cliente'), async (req: Request, res: Response): Promise<void> => {
  const usuarioId = req.authUser?.id;
  if (!usuarioId) {
    res.status(401).json({ error: 'Sesión inválida.' });
    return;
  }
  try {
    await tablasPedidosListas;
    await asegurarTablasCampanas();
    const result = await pool.query<CampaignRow & { usos_realizados: number }>(
      `SELECT c.*,
              (SELECT COUNT(*)::integer FROM redenciones_campana r
               WHERE r.campana_id = c.id AND r.usuario_id = $1 AND r.estado IN ('reservada', 'completada')) AS usos_realizados
       FROM campanas c
       JOIN usuarios u ON u.id = $1 AND u.rol = 'cliente'
       WHERE c.activa = TRUE
         AND c.beneficio <> 'banner'
         AND c.presupuesto_disponible > 0
         AND (c.audiencia = 'all'
              OR (c.audiencia = 'customers' AND NOT EXISTS (
                SELECT 1 FROM perfiles_empresa p WHERE p.usuario_id = $1 AND p.activo = TRUE
              ))
              OR (c.audiencia = 'businesses' AND EXISTS (
                SELECT 1 FROM perfiles_empresa p WHERE p.usuario_id = $1 AND p.activo = TRUE
              )))
         AND (c.solo_cuentas_nuevas = FALSE OR u.cuenta_creada_en >= c.creado_en)
         AND (c.inicio_en IS NULL OR c.inicio_en <= CURRENT_TIMESTAMP)
         AND (c.fin_en IS NULL OR c.fin_en > CURRENT_TIMESTAMP)
       ORDER BY c.creado_en DESC, c.id DESC`,
      [usuarioId]
    );
    res.json({
      campanas: result.rows
        .filter(row => Number(row.usos_realizados) < row.usos_por_cuenta)
        .map(row => ({
          ...viewCampaign(row),
          usosRestantes: Math.max(0, row.usos_por_cuenta - Number(row.usos_realizados))
        }))
    });
  } catch (error) {
    console.error('No se pudieron cargar las campañas disponibles:', error);
    res.status(500).json({ error: 'No se pudieron cargar las promociones disponibles.' });
  }
});

router.get('/banners', async (_req: Request, res: Response): Promise<void> => {
  try {
    await asegurarTablasCampanas();
    const result = await pool.query<CampaignRow>(
      `SELECT * FROM campanas
       WHERE activa = TRUE AND beneficio = 'banner'
         AND imagen_mime IS NOT NULL AND imagen_data IS NOT NULL
         AND (inicio_en IS NULL OR inicio_en <= CURRENT_TIMESTAMP)
         AND (fin_en IS NULL OR fin_en > CURRENT_TIMESTAMP)
       ORDER BY creado_en DESC, id DESC`
    );
    res.json({
      anuncios: result.rows.map(row => ({
        id: row.id,
        titulo: row.titulo,
        destinoUrl: row.destino_url,
        activo: true,
        orden: 0,
        formato: 'banner',
        ajuste: 'cover',
        actualizadoEn: row.actualizado_en,
        imagenUrl: `/api/campanas/${row.id}/banner?v=${encodeURIComponent(new Date(row.actualizado_en).getTime())}`
      }))
    });
  } catch (error) {
    console.error('No se pudieron cargar los banners de campaña:', error);
    res.status(503).json({ error: 'No se pudieron cargar los banners de campaña.' });
  }
});

router.get('/:id/banner', async (req: Request, res: Response): Promise<void> => {
  const id = idFromParam(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'La campaña indicada no es válida.' });
    return;
  }
  try {
    await asegurarTablasCampanas();
    const result = await pool.query<{
      imagen_mime: string;
      imagen_data: Buffer;
      activa: boolean;
      inicio_en: Date | string | null;
      fin_en: Date | string | null;
      beneficio: string;
    }>(
      'SELECT imagen_mime, imagen_data, activa, inicio_en, fin_en, beneficio FROM campanas WHERE id = $1',
      [id]
    );
    const campaign = result.rows[0];
    if (!campaign?.imagen_mime || !campaign.imagen_data || !campaign.activa || campaign.beneficio !== 'banner'
      || (campaign.inicio_en && new Date(campaign.inicio_en).getTime() > Date.now())
      || (campaign.fin_en && new Date(campaign.fin_en).getTime() <= Date.now())) {
      res.status(404).json({ error: 'El banner no está disponible.' });
      return;
    }
    res.setHeader('Content-Type', campaign.imagen_mime);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(campaign.imagen_data);
  } catch (error) {
    console.error('No se pudo cargar el banner de campaña:', error);
    res.status(503).json({ error: 'No se pudo cargar el banner.' });
  }
});

router.post('/admin', requireAuth, requireAdmin, adminActionRateLimit, async (req: Request, res: Response): Promise<void> => {
  const campaign = parseCampaignInput(req.body ?? {});
  if (!campaign) {
    res.status(400).json({ error: 'Revisa el título, beneficio, audiencia, usos, presupuesto y banner de la campaña.' });
    return;
  }
  try {
    await asegurarTablasCampanas();
    const result = await pool.query<CampaignRow>(
      `INSERT INTO campanas
       (titulo, descripcion, beneficio, audiencia, servicio, descuento, descuento_maximo,
        usos_por_cuenta, presupuesto_total, presupuesto_disponible, solo_cuentas_nuevas,
        requiere_san_diego, destino_url, imagen_mime, imagen_data, inicio_en, fin_en)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9, $10, $11, $12, $13, $14, $15, $16)
       RETURNING *`,
      [
        campaign.titulo, campaign.descripcion, campaign.beneficio, campaign.audiencia, campaign.servicio,
        campaign.descuento, campaign.descuentoMaximo, campaign.usosPorCuenta, campaign.presupuesto,
        campaign.soloCuentasNuevas, campaign.requiereSanDiego, campaign.destinoUrl,
        campaign.imagen?.mime ?? null, campaign.imagen?.data ?? null, campaign.inicioEn, campaign.finEn
      ]
    );
    if (req.authUser?.id) {
      await registrarActividadDirecta(req.authUser.id, 'admin', 'campana_creada', `Creó la campaña ${campaign.titulo}.`);
    }
    res.status(201).json({ campana: viewCampaign(result.rows[0]) });
  } catch (error) {
    console.error('No se pudo crear la campaña:', error);
    res.status(500).json({ error: 'No se pudo crear la campaña.' });
  }
});

router.put('/admin/:id/estado', requireAuth, requireAdmin, adminActionRateLimit, async (req: Request, res: Response): Promise<void> => {
  const id = idFromParam(req.params.id);
  const activa = req.body?.activa;
  if (!id || typeof activa !== 'boolean') {
    res.status(400).json({ error: 'La campaña o el estado indicados no son válidos.' });
    return;
  }
  try {
    await asegurarTablasCampanas();
    const campaign = await pool.query<CampaignRow>('SELECT * FROM campanas WHERE id = $1 FOR UPDATE', [id]);
    if (!campaign.rows[0]) {
      res.status(404).json({ error: 'No se encontró la campaña.' });
      return;
    }
    const current = campaign.rows[0];
    if (activa && current.beneficio !== 'banner'
      && (Number(current.presupuesto_disponible) <= 0
        || (current.beneficio === 'free_service' && Number(current.descuento_maximo) <= 0))) {
      res.status(409).json({ error: 'La campaña necesita un presupuesto disponible y un límite de descuento antes de activarse.' });
      return;
    }
    const result = await pool.query<CampaignRow>(
      `UPDATE campanas SET activa = $2, actualizado_en = CURRENT_TIMESTAMP
       WHERE id = $1 RETURNING *`,
      [id, activa]
    );
    if (req.authUser?.id) {
      await registrarActividadDirecta(req.authUser.id, 'admin', activa ? 'campana_activada' : 'campana_pausada', `${activa ? 'Activó' : 'Pausó'} la campaña ${current.titulo}.`);
    }
    res.json({ campana: viewCampaign(result.rows[0]) });
  } catch (error) {
    console.error('No se pudo cambiar el estado de la campaña:', error);
    res.status(500).json({ error: 'No se pudo actualizar la campaña.' });
  }
});

router.put('/admin/:id/reglas', requireAuth, requireAdmin, adminActionRateLimit, async (req: Request, res: Response): Promise<void> => {
  const id = idFromParam(req.params.id);
  const titulo = typeof req.body?.titulo === 'string' ? req.body.titulo.trim() : '';
  const descripcion = typeof req.body?.descripcion === 'string' ? req.body.descripcion.trim() : '';
  const destinoUrl = validUrl(req.body?.destinoUrl);
  const beneficio = req.body?.beneficio;
  const audiencia = req.body?.audiencia;
  const servicio = req.body?.servicio;
  const descuento = Number(req.body?.descuento ?? 0);
  const descuentoMaximo = Number(req.body?.descuentoMaximo ?? 0);
  const usosPorCuenta = Number(req.body?.usosPorCuenta);
  const soloCuentasNuevas = req.body?.soloCuentasNuevas;
  const requiereSanDiego = req.body?.requiereSanDiego;
  if (!id || !titulo || titulo.length > 100 || descripcion.length > 500 || !destinoUrl
    || typeof beneficio !== 'string' || !benefits.has(beneficio)
    || typeof audiencia !== 'string' || !audiences.has(audiencia)
    || typeof servicio !== 'string' || !services.has(servicio)
    || !Number.isFinite(descuento) || descuento < 0 || descuento > 100_000
    || !Number.isFinite(descuentoMaximo) || descuentoMaximo < 0 || descuentoMaximo > 100_000
    || !Number.isSafeInteger(usosPorCuenta) || usosPorCuenta < 1 || usosPorCuenta > 100
    || typeof soloCuentasNuevas !== 'boolean' || typeof requiereSanDiego !== 'boolean'
    || (beneficio === 'fixed_discount' && descuento <= 0)
    || (beneficio === 'percentage_discount' && (descuento <= 0 || descuento > 100))
    || (beneficio === 'free_service' && descuentoMaximo <= 0)) {
    res.status(400).json({ error: 'Revisa el beneficio, la audiencia, los usos y los límites de descuento.' });
    return;
  }
  try {
    await asegurarTablasCampanas();
    const result = await pool.query<CampaignRow>(
      `UPDATE campanas SET titulo = $2, descripcion = $3, destino_url = $4,
         beneficio = $5, audiencia = $6, servicio = $7, descuento = $8,
         descuento_maximo = $9, usos_por_cuenta = $10, solo_cuentas_nuevas = $11,
         requiere_san_diego = $12, actualizado_en = CURRENT_TIMESTAMP
       WHERE id = $1 RETURNING *`,
      [id, titulo, descripcion, destinoUrl, beneficio, audiencia, servicio,
        descuento, descuentoMaximo, usosPorCuenta, soloCuentasNuevas, requiereSanDiego]
    );
    if (!result.rows[0]) {
      res.status(404).json({ error: 'No se encontró la campaña.' });
      return;
    }
    res.json({ campana: viewCampaign(result.rows[0]) });
  } catch (error) {
    console.error('No se pudieron actualizar las reglas de campaña:', error);
    res.status(500).json({ error: 'No se pudieron actualizar las reglas de campaña.' });
  }
});

router.post('/admin/:id/presupuesto', requireAuth, requireAdmin, adminActionRateLimit, async (req: Request, res: Response): Promise<void> => {
  const id = idFromParam(req.params.id);
  const monto = Number(req.body?.monto);
  if (!id || !Number.isFinite(monto) || monto <= 0 || monto > 10_000_000) {
    res.status(400).json({ error: 'Indica un monto válido para el presupuesto.' });
    return;
  }
  try {
    await asegurarTablasCampanas();
    const result = await pool.query<CampaignRow>(
      `UPDATE campanas
       SET presupuesto_total = presupuesto_total + $2,
           presupuesto_disponible = presupuesto_disponible + $2,
           actualizado_en = CURRENT_TIMESTAMP
       WHERE id = $1 RETURNING *`,
      [id, monto]
    );
    if (!result.rows[0]) {
      res.status(404).json({ error: 'No se encontró la campaña.' });
      return;
    }
    res.json({ campana: viewCampaign(result.rows[0]) });
  } catch (error) {
    console.error('No se pudo aumentar el presupuesto de la campaña:', error);
    res.status(500).json({ error: 'No se pudo actualizar el presupuesto.' });
  }
});

export default router;
