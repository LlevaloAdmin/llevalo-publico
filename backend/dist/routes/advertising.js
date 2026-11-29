"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const db_1 = require("../db");
const auth_1 = require("../middleware/auth");
const rateLimits_1 = require("../middleware/rateLimits");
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
        creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        actualizado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `).then(async () => {
            await db_1.pool.query(`
        ALTER TABLE anuncios_publicitarios
        ADD COLUMN IF NOT EXISTS formato VARCHAR(20) NOT NULL DEFAULT 'banner',
        ADD COLUMN IF NOT EXISTS ajuste VARCHAR(20) NOT NULL DEFAULT 'cover'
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
    actualizadoEn: row.actualizado_en
});
router.get('/', async (_req, res) => {
    try {
        await asegurarTablaAnuncios();
        const result = await db_1.pool.query(`SELECT id, titulo, destino_url, imagen_mime, activo, orden, formato, ajuste, actualizado_en
       FROM anuncios_publicitarios
       WHERE activo = TRUE
       ORDER BY orden, id DESC`);
        res.json({
            anuncios: result.rows.map(row => ({
                ...vistaAnuncio(row),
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
        const result = await db_1.pool.query('SELECT imagen_mime, imagen_data FROM anuncios_publicitarios WHERE id = $1', [id]);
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
        const result = await db_1.pool.query(`SELECT id, titulo, destino_url, imagen_mime, activo, orden, formato, ajuste, actualizado_en
       FROM anuncios_publicitarios
       ORDER BY orden, id DESC`);
        res.json({
            anuncios: result.rows.map(row => ({
                ...vistaAnuncio(row),
                imagenUrl: `/api/anuncios/${row.id}/imagen?v=${encodeURIComponent(new Date(row.actualizado_en).getTime())}`
            }))
        });
    }
    catch (error) {
        console.error('No se pudieron cargar los anuncios para administración:', error);
        res.status(503).json({ error: 'No se pudieron cargar los anuncios.' });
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
       (titulo, destino_url, imagen_mime, imagen_data, orden, activo, formato, ajuste)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, titulo, destino_url, imagen_mime, activo, orden, formato, ajuste, actualizado_en`, [titulo, destinoUrl, imagen.mime, imagen.data, orden, activo, formato, ajuste]);
        res.status(201).json({ anuncio: vistaAnuncio(result.rows[0]) });
    }
    catch (error) {
        console.error('No se pudo crear el anuncio:', error);
        res.status(500).json({ error: 'No se pudo guardar el anuncio.' });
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
