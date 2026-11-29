"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const db_1 = require("../db");
const auth_1 = require("../middleware/auth");
const rateLimits_1 = require("../middleware/rateLimits");
const business_1 = require("../utils/business");
const pushNotifications_1 = require("../utils/pushNotifications");
const router = (0, express_1.Router)();
const MAX_IMAGE_BYTES = 650 * 1024;
const IMAGE_DATA_PATTERN = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/;
const formatosValidos = new Set(['square', 'card', 'banner']);
const ajustesValidos = new Set(['cover', 'fill', 'contain']);
let tablasAnunciosListas = null;
const asegurarTablaAnuncios = () => {
    if (!tablasAnunciosListas) {
        tablasAnunciosListas = db_1.pool.query(`
      CREATE TABLE IF NOT EXISTS anuncios_publicitarios (
        id SERIAL PRIMARY KEY,
        titulo VARCHAR(100) NOT NULL,
        destino_url TEXT NOT NULL,
        imagen_mime VARCHAR(30) NOT NULL,
        imagen_data BYTEA NOT NULL,
        activo BOOLEAN NOT NULL DEFAULT TRUE,
        orden INTEGER NOT NULL DEFAULT 0,
        formato VARCHAR(20) NOT NULL DEFAULT 'banner',
        ajuste VARCHAR(20) NOT NULL DEFAULT 'cover',
        empresa_usuario_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        estado VARCHAR(20) NOT NULL DEFAULT 'aprobado',
        nota_revision VARCHAR(500),
        creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        actualizado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `).then(async () => {
            await db_1.pool.query(`
        ALTER TABLE anuncios_publicitarios
        ADD COLUMN IF NOT EXISTS formato VARCHAR(20) NOT NULL DEFAULT 'banner',
        ADD COLUMN IF NOT EXISTS ajuste VARCHAR(20) NOT NULL DEFAULT 'cover',
        ADD COLUMN IF NOT EXISTS empresa_usuario_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS estado VARCHAR(20) NOT NULL DEFAULT 'aprobado',
        ADD COLUMN IF NOT EXISTS nota_revision VARCHAR(500)
      `);
        }).catch(error => {
            tablasAnunciosListas = null;
            throw error;
        });
    }
    return tablasAnunciosListas;
};
const obtenerId = (value) => {
    if (typeof value !== 'string' || !/^\d+$/.test(value))
        return null;
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
};
const validarEnlace = (value) => {
    if (typeof value !== 'string' || value.length > 2048)
        return null;
    try {
        const url = new URL(value);
        if (url.protocol !== 'https:' || !url.hostname || url.username || url.password)
            return null;
        return url.toString();
    }
    catch {
        return null;
    }
};
const validarImagen = (value) => {
    if (typeof value !== 'string')
        return null;
    const match = IMAGE_DATA_PATTERN.exec(value);
    if (!match)
        return null;
    const data = Buffer.from(match[2], 'base64');
    if (!data.length || data.length > MAX_IMAGE_BYTES)
        return null;
    return { mime: match[1], data };
};
const vistaAnuncio = (row) => ({
    id: row.id,
    titulo: row.titulo,
    destinoUrl: row.destino_url,
    activo: row.activo,
    orden: row.orden,
    formato: row.formato,
    ajuste: row.ajuste,
    empresaUsuarioId: row.empresa_usuario_id,
    empresaNombre: row.empresa_nombre ?? null,
    estado: row.estado,
    notaRevision: row.nota_revision,
    actualizadoEn: row.actualizado_en
});
router.get('/', async (_req, res) => {
    try {
        await asegurarTablaAnuncios();
        const result = await db_1.pool.query(`SELECT id, titulo, destino_url, imagen_mime, activo, orden, formato, ajuste,
              empresa_usuario_id, estado, nota_revision, actualizado_en
       FROM anuncios_publicitarios
       WHERE activo = TRUE AND estado = 'aprobado'
       ORDER BY orden, id DESC`);
        res.json({
            anuncios: result.rows.map(row => ({
                id: row.id,
                titulo: row.titulo,
                destinoUrl: row.destino_url,
                activo: row.activo,
                orden: row.orden,
                formato: row.formato,
                ajuste: row.ajuste,
                actualizadoEn: row.actualizado_en,
                imagenUrl: `/api/anuncios/${row.id}/imagen?v=${encodeURIComponent(new Date(row.actualizado_en).getTime())}`
            }))
        });
    }
    catch (error) {
        console.error('No se pudieron cargar los anuncios activos:', error);
        res.status(503).json({ error: 'No se pudieron cargar los anuncios.' });
    }
});
router.get('/:id/imagen', async (req, res) => {
    const id = obtenerId(req.params.id);
    if (!id) {
        res.status(400).json({ error: 'El anuncio indicado no es válido.' });
        return;
    }
    try {
        await asegurarTablaAnuncios();
        const result = await db_1.pool.query(`SELECT imagen_mime, imagen_data FROM anuncios_publicitarios
       WHERE id = $1 AND estado = 'aprobado'`, [id]);
        if (!result.rows[0]) {
            res.status(404).json({ error: 'El anuncio no está disponible.' });
            return;
        }
        res.setHeader('Content-Type', result.rows[0].imagen_mime);
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.send(result.rows[0].imagen_data);
    }
    catch (error) {
        console.error('No se pudo cargar la imagen del anuncio:', error);
        res.status(503).json({ error: 'No se pudo cargar la imagen del anuncio.' });
    }
});
router.get('/admin/list', auth_1.requireAuth, auth_1.requireAdmin, async (_req, res) => {
    try {
        await asegurarTablaAnuncios();
        await (0, business_1.asegurarTablasEmpresa)();
        const result = await db_1.pool.query(`SELECT a.id, a.titulo, a.destino_url, a.imagen_mime, a.activo, a.orden,
              a.formato, a.ajuste, a.empresa_usuario_id, a.estado, a.nota_revision,
              a.actualizado_en, p.nombre_empresa AS empresa_nombre
       FROM anuncios_publicitarios a
       LEFT JOIN perfiles_empresa p ON p.usuario_id = a.empresa_usuario_id
       ORDER BY a.orden, a.id DESC`);
        res.json({
            anuncios: result.rows.map(row => ({
                ...vistaAnuncio(row),
                imagenUrl: row.estado === 'aprobado'
                    ? `/api/anuncios/${row.id}/imagen?v=${encodeURIComponent(new Date(row.actualizado_en).getTime())}`
                    : null
            }))
        });
    }
    catch (error) {
        console.error('No se pudieron cargar los anuncios para administración:', error);
        res.status(503).json({ error: 'No se pudieron cargar los anuncios.' });
    }
});
router.get('/admin/:id/imagen', auth_1.requireAuth, auth_1.requireAdmin, async (req, res) => {
    const id = obtenerId(req.params.id);
    if (!id) {
        res.status(400).json({ error: 'El anuncio indicado no es válido.' });
        return;
    }
    try {
        await asegurarTablaAnuncios();
        const result = await db_1.pool.query('SELECT imagen_mime, imagen_data FROM anuncios_publicitarios WHERE id = $1', [id]);
        if (!result.rows[0]) {
            res.status(404).json({ error: 'No se encontró la imagen del anuncio.' });
            return;
        }
        res.setHeader('Content-Type', result.rows[0].imagen_mime);
        res.setHeader('Cache-Control', 'private, no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.send(result.rows[0].imagen_data);
    }
    catch (error) {
        console.error('No se pudo cargar la imagen para administración:', error);
        res.status(503).json({ error: 'No se pudo cargar la imagen del anuncio.' });
    }
});
router.get('/empresa/mis-anuncios', auth_1.requireAuth, (0, auth_1.requireRole)('cliente'), async (req, res) => {
    try {
        await asegurarTablaAnuncios();
        await (0, business_1.asegurarTablasEmpresa)();
        const empresa = await db_1.pool.query('SELECT activo FROM perfiles_empresa WHERE usuario_id = $1', [req.authUser?.id]);
        if (empresa.rows[0]?.activo !== true) {
            res.status(403).json({ error: 'La cuenta empresarial no está habilitada.' });
            return;
        }
        const result = await db_1.pool.query(`SELECT id, titulo, destino_url, imagen_mime, activo, orden, formato, ajuste,
              empresa_usuario_id, estado, nota_revision, actualizado_en
       FROM anuncios_publicitarios WHERE empresa_usuario_id = $1
       ORDER BY creado_en DESC, id DESC`, [req.authUser?.id]);
        res.json({
            anuncios: result.rows.map(row => ({
                ...vistaAnuncio(row),
                imagenUrl: row.estado === 'aprobado' && row.activo
                    ? `/api/anuncios/${row.id}/imagen?v=${encodeURIComponent(new Date(row.actualizado_en).getTime())}`
                    : null
            }))
        });
    }
    catch (error) {
        console.error('No se pudieron cargar los anuncios de la empresa:', error);
        res.status(500).json({ error: 'No se pudieron consultar tus anuncios.' });
    }
});
router.post('/empresa', auth_1.requireAuth, (0, auth_1.requireRole)('cliente'), rateLimits_1.adminActionRateLimit, async (req, res) => {
    const usuarioId = req.authUser?.id;
    const titulo = typeof req.body?.titulo === 'string' ? req.body.titulo.trim() : '';
    const destinoUrl = validarEnlace(req.body?.destinoUrl);
    const imagen = validarImagen(req.body?.imagen);
    const formato = req.body?.formato;
    const ajuste = req.body?.ajuste;
    if (!usuarioId || !titulo || titulo.length > 100 || !destinoUrl || !imagen
        || typeof formato !== 'string' || !formatosValidos.has(formato)
        || typeof ajuste !== 'string' || !ajustesValidos.has(ajuste)) {
        res.status(400).json({ error: 'Revisa el nombre, enlace HTTPS, imagen y formato del anuncio.' });
        return;
    }
    try {
        await asegurarTablaAnuncios();
        await (0, business_1.asegurarTablasEmpresa)();
        const empresa = await db_1.pool.query('SELECT activo, nombre_empresa FROM perfiles_empresa WHERE usuario_id = $1', [usuarioId]);
        if (empresa.rows[0]?.activo !== true) {
            res.status(403).json({ error: 'La cuenta empresarial no está habilitada.' });
            return;
        }
        const result = await db_1.pool.query(`INSERT INTO anuncios_publicitarios
       (titulo, destino_url, imagen_mime, imagen_data, activo, orden, formato, ajuste,
        empresa_usuario_id, estado)
       VALUES ($1, $2, $3, $4, FALSE, 0, $5, $6, $7, 'en_revision')
       RETURNING id, titulo, destino_url, imagen_mime, activo, orden, formato, ajuste,
                 empresa_usuario_id, estado, nota_revision, actualizado_en`, [titulo, destinoUrl, imagen.mime, imagen.data, formato, ajuste, usuarioId]);
        try {
            await db_1.pool.query(`INSERT INTO actividad_empresa (cuenta_id, actor_id, evento, detalle)
         VALUES ($1, $1, 'anuncio_enviado', $2)`, [usuarioId, `Envió a revisión el anuncio ${titulo}.`]);
        }
        catch (activityError) {
            console.error('No se pudo registrar la actividad de envío de anuncio:', activityError);
        }
        try {
            await (0, pushNotifications_1.notifyAdminsOfPendingAd)({ id: result.rows[0].id, businessName: empresa.rows[0].nombre_empresa });
        }
        catch (notificationError) {
            console.error('No se pudo notificar a los administradores del anuncio pendiente:', notificationError);
        }
        res.status(201).json({ anuncio: vistaAnuncio(result.rows[0]) });
    }
    catch (error) {
        console.error('No se pudo enviar el anuncio empresarial:', error);
        res.status(500).json({ error: 'No se pudo enviar el anuncio a revisión.' });
    }
});
router.delete('/empresa/:id', auth_1.requireAuth, (0, auth_1.requireRole)('cliente'), rateLimits_1.adminActionRateLimit, async (req, res) => {
    const id = obtenerId(req.params.id);
    if (!id || !req.authUser?.id) {
        res.status(400).json({ error: 'El anuncio indicado no es válido.' });
        return;
    }
    try {
        await asegurarTablaAnuncios();
        const result = await db_1.pool.query(`DELETE FROM anuncios_publicitarios
       WHERE id = $1 AND empresa_usuario_id = $2
       RETURNING titulo`, [id, req.authUser.id]);
        if (!result.rows[0]) {
            res.status(404).json({ error: 'No se encontró un anuncio de tu empresa.' });
            return;
        }
        try {
            await db_1.pool.query(`INSERT INTO actividad_empresa (cuenta_id, actor_id, evento, detalle)
         VALUES ($1, $1, 'anuncio_eliminado', $2)`, [req.authUser.id, `Eliminó su anuncio ${result.rows[0].titulo}.`]);
        }
        catch (activityError) {
            console.error('No se pudo registrar la actividad de eliminación de anuncio:', activityError);
        }
        res.json({ eliminado: true });
    }
    catch (error) {
        console.error('No se pudo eliminar el anuncio empresarial:', error);
        res.status(500).json({ error: 'No se pudo eliminar tu anuncio.' });
    }
});
router.post('/admin', auth_1.requireAuth, auth_1.requireAdmin, rateLimits_1.adminActionRateLimit, async (req, res) => {
    const titulo = typeof req.body?.titulo === 'string' ? req.body.titulo.trim() : '';
    const destinoUrl = validarEnlace(req.body?.destinoUrl);
    const imagen = validarImagen(req.body?.imagen);
    const orden = req.body?.orden === undefined ? 0 : Number(req.body.orden);
    const activo = req.body?.activo === undefined ? true : req.body.activo;
    const formato = req.body?.formato === undefined ? 'banner' : req.body.formato;
    const ajuste = req.body?.ajuste === undefined ? 'cover' : req.body.ajuste;
    if (!titulo || titulo.length > 100 || !destinoUrl || !imagen
        || !Number.isSafeInteger(orden) || orden < 0 || orden > 10_000
        || typeof formato !== 'string' || !formatosValidos.has(formato)
        || typeof ajuste !== 'string' || !ajustesValidos.has(ajuste)
        || typeof activo !== 'boolean') {
        res.status(400).json({ error: 'Revisa el nombre, enlace HTTPS, imagen y orden del anuncio.' });
        return;
    }
    try {
        await asegurarTablaAnuncios();
        const result = await db_1.pool.query(`INSERT INTO anuncios_publicitarios
       (titulo, destino_url, imagen_mime, imagen_data, orden, activo, formato, ajuste, estado)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'aprobado')
       RETURNING id, titulo, destino_url, imagen_mime, activo, orden, formato, ajuste,
                 empresa_usuario_id, estado, nota_revision, actualizado_en`, [titulo, destinoUrl, imagen.mime, imagen.data, orden, activo, formato, ajuste]);
        res.status(201).json({ anuncio: vistaAnuncio(result.rows[0]) });
    }
    catch (error) {
        console.error('No se pudo crear el anuncio:', error);
        res.status(500).json({ error: 'No se pudo guardar el anuncio.' });
    }
});
router.put('/admin/:id/moderacion', auth_1.requireAuth, auth_1.requireAdmin, rateLimits_1.adminActionRateLimit, async (req, res) => {
    const id = obtenerId(req.params.id);
    const estado = req.body?.estado;
    const nota = typeof req.body?.nota === 'string' ? req.body.nota.trim() : '';
    if (!id || (estado !== 'aprobado' && estado !== 'rechazado') || nota.length > 500) {
        res.status(400).json({ error: 'Indica una decisión válida para el anuncio.' });
        return;
    }
    try {
        await asegurarTablaAnuncios();
        await (0, business_1.asegurarTablasEmpresa)();
        const result = await db_1.pool.query(`UPDATE anuncios_publicitarios
       SET estado = $2, activo = ($2 = 'aprobado'), nota_revision = $3,
           actualizado_en = CURRENT_TIMESTAMP
       WHERE id = $1 AND empresa_usuario_id IS NOT NULL
       RETURNING id, titulo, destino_url, imagen_mime, activo, orden, formato, ajuste,
                 empresa_usuario_id, estado, nota_revision, actualizado_en`, [id, estado, nota || null]);
        if (!result.rows[0]) {
            res.status(404).json({ error: 'No se encontró una solicitud de publicidad empresarial.' });
            return;
        }
        try {
            await db_1.pool.query(`INSERT INTO actividad_empresa (cuenta_id, actor_id, evento, detalle)
         VALUES ($1, $2, $3, $4)`, [result.rows[0].empresa_usuario_id, req.authUser?.id,
                estado === 'aprobado' ? 'anuncio_aprobado' : 'anuncio_rechazado',
                `${estado === 'aprobado' ? 'Aprobó' : 'Rechazó'} el anuncio ${result.rows[0].titulo}.${nota ? ` ${nota}` : ''}`]);
        }
        catch (activityError) {
            console.error('No se pudo registrar la decisión de revisión del anuncio:', activityError);
        }
        res.json({ anuncio: vistaAnuncio(result.rows[0]) });
    }
    catch (error) {
        console.error('No se pudo moderar el anuncio empresarial:', error);
        res.status(500).json({ error: 'No se pudo actualizar la revisión del anuncio.' });
    }
});
router.put('/admin/:id', auth_1.requireAuth, auth_1.requireAdmin, rateLimits_1.adminActionRateLimit, async (req, res) => {
    const id = obtenerId(req.params.id);
    const titulo = typeof req.body?.titulo === 'string' ? req.body.titulo.trim() : '';
    const destinoUrl = validarEnlace(req.body?.destinoUrl);
    const imagen = req.body?.imagen === undefined ? null : validarImagen(req.body.imagen);
    const activo = req.body?.activo;
    const orden = Number(req.body?.orden);
    const formato = req.body?.formato === undefined ? null : req.body.formato;
    const ajuste = req.body?.ajuste === undefined ? null : req.body.ajuste;
    if (!id || !titulo || titulo.length > 100 || !destinoUrl
        || (req.body?.imagen !== undefined && !imagen)
        || typeof activo !== 'boolean'
        || (formato !== null && (typeof formato !== 'string' || !formatosValidos.has(formato)))
        || (ajuste !== null && (typeof ajuste !== 'string' || !ajustesValidos.has(ajuste)))
        || !Number.isSafeInteger(orden) || orden < 0 || orden > 10_000) {
        res.status(400).json({ error: 'Revisa los datos del anuncio antes de guardar.' });
        return;
    }
    try {
        await asegurarTablaAnuncios();
        const result = await db_1.pool.query(`UPDATE anuncios_publicitarios
       SET titulo = $2, destino_url = $3,
           imagen_mime = COALESCE($4, imagen_mime), imagen_data = COALESCE($5, imagen_data),
           activo = $6, orden = $7, formato = COALESCE($8, formato),
           ajuste = COALESCE($9, ajuste), actualizado_en = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING id, titulo, destino_url, imagen_mime, activo, orden, formato, ajuste, actualizado_en`, [id, titulo, destinoUrl, imagen?.mime ?? null, imagen?.data ?? null, activo, orden, formato, ajuste]);
        if (!result.rows[0]) {
            res.status(404).json({ error: 'No se encontró el anuncio.' });
            return;
        }
        res.json({ anuncio: vistaAnuncio(result.rows[0]) });
    }
    catch (error) {
        console.error('No se pudo actualizar el anuncio:', error);
        res.status(500).json({ error: 'No se pudo actualizar el anuncio.' });
    }
});
router.delete('/admin/:id', auth_1.requireAuth, auth_1.requireAdmin, rateLimits_1.adminActionRateLimit, async (req, res) => {
    const id = obtenerId(req.params.id);
    if (!id) {
        res.status(400).json({ error: 'El anuncio indicado no es válido.' });
        return;
    }
    try {
        await asegurarTablaAnuncios();
        const result = await db_1.pool.query('DELETE FROM anuncios_publicitarios WHERE id = $1 RETURNING id', [id]);
        if (!result.rowCount) {
            res.status(404).json({ error: 'No se encontró el anuncio.' });
            return;
        }
        res.json({ eliminado: true });
    }
    catch (error) {
        console.error('No se pudo eliminar el anuncio:', error);
        res.status(500).json({ error: 'No se pudo eliminar el anuncio.' });
    }
});
exports.default = router;
