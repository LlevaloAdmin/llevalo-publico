import express, { Router, Request, Response, type RequestHandler } from 'express';
import type { PoolClient } from 'pg';
import { gzip, gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import { pool } from '../db';
import { requireAdmin, requireAuth, requireRole } from '../middleware/auth';
import { ensureProfileColumns } from './auth';
import { calcularGananciaRepartidor, calcularTarifa, comisionPorTipoVehiculo } from '../utils/pricing';
import { obtenerConfiguracionTarifas } from '../utils/pricingSettings';
import { estadoPagoAlCancelar, estadoPagoAlIniciarServicio, metodoPagoDirectoRepartidor, metodoPagoRequiereRevisionManual, referenciaPagoValida, solicitudExpirada } from '../utils/payments';
import { registrarActividad } from '../utils/activity';
import { codigoPedido } from '../utils/orderCode';
import { desfaseHorarioValido, fechaIsoValida, horaPedidoValida } from '../utils/orderSearch';
import { sanitizarPedidoParaUsuario } from '../utils/orderPrivacy';
import { notifyAdminsOfPendingPayment, notifyDriverOfUpdate, notifyDriversOfNewOrder } from '../utils/pushNotifications';
import { asegurarTablasEmpresa, puntoEnVenezuela } from '../utils/business';
import { asegurarTablasCampanas, calcularDescuentoCampana, liberarReservaCampana, completarReservaCampana, type CampaignRow } from '../utils/campaigns';
import { asegurarTablasBilletera, registrarComisionPagoDirecto } from '../utils/courierWallet';
import { actualizarCalificacionPersistida } from '../utils/reputation';
import {
  actualizarProgresoCampanasRepartidor,
  asegurarTablasCampanasRepartidor
} from '../utils/courierCampaigns';

const router = Router();
const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);
const MAX_CHAT_MEDIA_BYTES = 10 * 1024 * 1024;
const HISTORIAL_REPARTIDOR_PAGE_SIZE = 20;
const chatMediaBodyParser = express.raw({ type: '*/*', limit: MAX_CHAT_MEDIA_BYTES });

interface PedidoHistorialRepartidor {
  id: number;
  tipo_servicio: string;
  tipo_vehiculo: 'moto' | 'carro';
  origen_texto: string;
  destino_texto: string;
  tarifa: string;
  creado_en: Date | string;
  completado_en: Date | string;
}

const parseChatMediaBody: RequestHandler = (req, res, next) => {
  chatMediaBodyParser(req, res, error => {
    if (error) {
      if (typeof error === 'object' && error !== null && 'type' in error && error.type === 'entity.too.large') {
        res.status(413).json({ error: 'El archivo supera el límite de 10 MB.' });
        return;
      }
      next(error);
      return;
    }
    next();
  });
};

const initTables = async () => {
  try {
    await ensureProfileColumns();
    await asegurarTablasEmpresa();
    await asegurarTablasCampanas();
    await pool.query(`
      CREATE TABLE IF NOT EXISTS pedidos (
        id SERIAL PRIMARY KEY,
        cliente_id INTEGER NOT NULL,
        cliente_nombre VARCHAR(120) NOT NULL,
        cliente_cedula VARCHAR(30),
        cliente_foto TEXT,
        repartidor_id INTEGER,
        repartidor_nombre VARCHAR(120),
        repartidor_vehiculo VARCHAR(100) DEFAULT 'Moto Suzuki GN',
        repartidor_placa VARCHAR(30) DEFAULT 'ABC-123',
        repartidor_foto TEXT,
        repartidor_vehiculo_foto TEXT,
        repartidor_calificacion NUMERIC(3,2) DEFAULT 5.0,
        repartidor_pago_banco VARCHAR(100),
        repartidor_pago_telefono VARCHAR(30),
        repartidor_pago_cedula VARCHAR(30),
        repartidor_pago_titular VARCHAR(120),
        tipo_servicio VARCHAR(50) NOT NULL,
        tipo_vehiculo VARCHAR(10) NOT NULL DEFAULT 'moto' CHECK (tipo_vehiculo IN ('moto', 'carro')),
        descripcion TEXT NOT NULL,
        origen_texto TEXT NOT NULL,
        origen_lat DOUBLE PRECISION NOT NULL,
        origen_lon DOUBLE PRECISION NOT NULL,
        destino_texto TEXT NOT NULL,
        destino_lat DOUBLE PRECISION NOT NULL,
        destino_lon DOUBLE PRECISION NOT NULL,
        distancia_km DOUBLE PRECISION NOT NULL,
        tiempo_min INTEGER NOT NULL,
        tarifa NUMERIC(10, 2) NOT NULL,
        tarifa_original NUMERIC(10,2) NOT NULL DEFAULT 0,
        tarifa_repartidor NUMERIC(10,2),
        metodo_pago VARCHAR(30) DEFAULT 'no_aplica',
        estado_pago VARCHAR(20) DEFAULT 'no_aplica',
        referencia_pago VARCHAR(100),
        empresa_user_id INTEGER REFERENCES perfiles_empresa(usuario_id) ON DELETE SET NULL,
        empresa_nombre VARCHAR(100),
        campana_id INTEGER REFERENCES campanas(id) ON DELETE SET NULL,
        descuento_campana NUMERIC(10,2) NOT NULL DEFAULT 0,
        pago_confirmado_por INTEGER,
        pago_confirmado_en TIMESTAMP,
        reembolso_confirmado_por INTEGER,
        reembolso_confirmado_en TIMESTAMP,
        iniciado_en TIMESTAMPTZ,
        repartidor_llego_punto_a_en TIMESTAMPTZ,
        cliente_confirmo_punto_a_en TIMESTAMPTZ,
        repartidor_llego_punto_b_en TIMESTAMPTZ,
        cliente_confirmo_punto_b_en TIMESTAMPTZ,
        completado_en TIMESTAMPTZ,
        estado VARCHAR(30) DEFAULT 'pendiente',
        repartidor_lat DOUBLE PRECISION,
        repartidor_lon DOUBLE PRECISION,
        cliente_lat DOUBLE PRECISION,
        cliente_lon DOUBLE PRECISION,
        creado_en TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        publicado_en TIMESTAMPTZ,
        motivo_cancelacion VARCHAR(40)
      );

      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS cliente_cedula VARCHAR(30);
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS cliente_foto TEXT;
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS repartidor_id INTEGER;
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS repartidor_nombre VARCHAR(120);
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS repartidor_vehiculo VARCHAR(100) DEFAULT 'Moto Suzuki GN';
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS repartidor_placa VARCHAR(30) DEFAULT 'ABC-123';
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS repartidor_foto TEXT;
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS repartidor_vehiculo_foto TEXT;
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS repartidor_calificacion NUMERIC(3,2) DEFAULT 5.0;
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS repartidor_pago_banco VARCHAR(100);
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS repartidor_pago_telefono VARCHAR(30);
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS repartidor_pago_cedula VARCHAR(30);
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS repartidor_pago_titular VARCHAR(120);
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS tipo_vehiculo VARCHAR(10) NOT NULL DEFAULT 'moto'
        CHECK (tipo_vehiculo IN ('moto', 'carro'));
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS repartidor_lat DOUBLE PRECISION;
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS repartidor_lon DOUBLE PRECISION;
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS cliente_lat DOUBLE PRECISION;
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS cliente_lon DOUBLE PRECISION;
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS metodo_pago VARCHAR(30) DEFAULT 'no_aplica';
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS estado_pago VARCHAR(20) DEFAULT 'no_aplica';
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS referencia_pago VARCHAR(100);
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS tarifa_original NUMERIC(10,2) NOT NULL DEFAULT 0;
      UPDATE pedidos SET tarifa_original = tarifa WHERE tarifa_original = 0 AND tarifa > 0;
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS tarifa_repartidor NUMERIC(10,2);
      UPDATE pedidos SET tarifa_repartidor = COALESCE(tarifa_original, tarifa)
        WHERE tarifa_repartidor IS NULL;
      ALTER TABLE pedidos ALTER COLUMN tarifa_repartidor SET DEFAULT 0;
      ALTER TABLE pedidos ALTER COLUMN tarifa_repartidor SET NOT NULL;
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS empresa_user_id INTEGER REFERENCES perfiles_empresa(usuario_id) ON DELETE SET NULL;
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS empresa_nombre VARCHAR(100);
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS campana_id INTEGER REFERENCES campanas(id) ON DELETE SET NULL;
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS descuento_campana NUMERIC(10,2) NOT NULL DEFAULT 0;
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS pago_confirmado_por INTEGER;
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS pago_confirmado_en TIMESTAMP;
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS reembolso_confirmado_por INTEGER;
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS reembolso_confirmado_en TIMESTAMP;
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS iniciado_en TIMESTAMPTZ;
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS repartidor_llego_punto_a_en TIMESTAMPTZ;
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS cliente_confirmo_punto_a_en TIMESTAMPTZ;
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS repartidor_llego_punto_b_en TIMESTAMPTZ;
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS cliente_confirmo_punto_b_en TIMESTAMPTZ;
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS completado_en TIMESTAMPTZ;
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS publicado_en TIMESTAMPTZ;
      ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS motivo_cancelacion VARCHAR(40);

      UPDATE pedidos
      SET publicado_en = CASE
        WHEN metodo_pago IN ('pago_movil', 'binance') THEN COALESCE(pago_confirmado_en, creado_en)
        ELSE creado_en
      END
      WHERE publicado_en IS NULL
        AND (metodo_pago NOT IN ('pago_movil', 'binance') OR estado_pago = 'pagado');

      CREATE TABLE IF NOT EXISTS postulaciones (
        id SERIAL PRIMARY KEY,
        pedido_id INTEGER REFERENCES pedidos(id) ON DELETE CASCADE,
        repartidor_id INTEGER NOT NULL,
        repartidor_nombre VARCHAR(120) NOT NULL,
        vehiculo VARCHAR(100) NOT NULL,
        placa VARCHAR(30) NOT NULL,
        vehiculo_foto TEXT,
        calificacion NUMERIC(3,2) DEFAULT 5.0,
        pasajeros_max SMALLINT CHECK (pasajeros_max BETWEEN 1 AND 8),
        peso_maximo_kg NUMERIC(8,2) CHECK (peso_maximo_kg > 0 AND peso_maximo_kg <= 2000),
        estado VARCHAR(20) DEFAULT 'pendiente',
        creado_en TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      ALTER TABLE postulaciones ADD COLUMN IF NOT EXISTS placa VARCHAR(30);
      ALTER TABLE postulaciones ADD COLUMN IF NOT EXISTS vehiculo_foto TEXT;
      ALTER TABLE postulaciones ADD COLUMN IF NOT EXISTS calificacion NUMERIC(3,2) DEFAULT 5.0;
      ALTER TABLE postulaciones ADD COLUMN IF NOT EXISTS pasajeros_max SMALLINT
        CHECK (pasajeros_max BETWEEN 1 AND 8);
      ALTER TABLE postulaciones ADD COLUMN IF NOT EXISTS peso_maximo_kg NUMERIC(8,2)
        CHECK (peso_maximo_kg > 0 AND peso_maximo_kg <= 2000);

      CREATE TABLE IF NOT EXISTS repartidor_ubicaciones (
        repartidor_id INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
        lat DOUBLE PRECISION NOT NULL,
        lon DOUBLE PRECISION NOT NULL,
        actualizado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS repartidor_ubicaciones_actualizado_idx
        ON repartidor_ubicaciones(actualizado_en DESC);

      CREATE TABLE IF NOT EXISTS historial_pagos (
        id SERIAL PRIMARY KEY,
        pedido_id INTEGER NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
        actor_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        actor_rol VARCHAR(20) NOT NULL,
        accion VARCHAR(40) NOT NULL,
        metodo_pago VARCHAR(30) NOT NULL,
        estado_pago VARCHAR(20) NOT NULL,
        monto NUMERIC(10, 2) NOT NULL,
        referencia_pago VARCHAR(100),
        detalle VARCHAR(250) NOT NULL,
        creado_en TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS redenciones_campana (
        id BIGSERIAL PRIMARY KEY,
        campana_id INTEGER NOT NULL REFERENCES campanas(id) ON DELETE CASCADE,
        usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        pedido_id INTEGER NOT NULL UNIQUE REFERENCES pedidos(id) ON DELETE CASCADE,
        descuento NUMERIC(10,2) NOT NULL CHECK (descuento >= 0),
        estado VARCHAR(20) NOT NULL DEFAULT 'reservada' CHECK (estado IN ('reservada', 'completada', 'liberada')),
        creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        actualizado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS redenciones_campana_usuario_idx
        ON redenciones_campana(campana_id, usuario_id, estado);

      CREATE TABLE IF NOT EXISTS configuracion_pago_movil (
        id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        banco VARCHAR(100) NOT NULL DEFAULT '',
        telefono VARCHAR(30) NOT NULL DEFAULT '',
        cedula VARCHAR(30) NOT NULL DEFAULT '',
        titular VARCHAR(120) NOT NULL DEFAULT ''
      );
      INSERT INTO configuracion_pago_movil (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

      CREATE TABLE IF NOT EXISTS configuracion_metodos_pago (
        metodo VARCHAR(30) PRIMARY KEY,
        activo BOOLEAN NOT NULL DEFAULT FALSE,
        actualizado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      INSERT INTO configuracion_metodos_pago (metodo, activo)
      VALUES ('pago_movil', TRUE), ('binance', FALSE), ('efectivo', TRUE), ('pago_movil_repartidor', FALSE)
      ON CONFLICT (metodo) DO NOTHING;

      CREATE TABLE IF NOT EXISTS perfiles_pago_movil_repartidor (
        repartidor_id INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
        banco VARCHAR(100) NOT NULL DEFAULT '',
        telefono VARCHAR(30) NOT NULL DEFAULT '',
        cedula VARCHAR(30) NOT NULL DEFAULT '',
        titular VARCHAR(120) NOT NULL DEFAULT '',
        actualizado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS configuracion_binance (
        id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        pay_id VARCHAR(120) NOT NULL DEFAULT '',
        email VARCHAR(254) NOT NULL DEFAULT '',
        qr_url TEXT NOT NULL DEFAULT ''
      );
      INSERT INTO configuracion_binance (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

      CREATE TABLE IF NOT EXISTS chat_mensajes (
        id SERIAL PRIMARY KEY,
        pedido_id INTEGER REFERENCES pedidos(id) ON DELETE CASCADE,
        remitente_id INTEGER NOT NULL,
        remitente_nombre VARCHAR(120) NOT NULL,
        mensaje TEXT NOT NULL,
        tipo VARCHAR(10) NOT NULL DEFAULT 'texto',
        media_mime VARCHAR(100),
        media_nombre VARCHAR(120),
        media_comprimida BYTEA,
        media_bytes INTEGER,
        creado_en TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      ALTER TABLE chat_mensajes ADD COLUMN IF NOT EXISTS tipo VARCHAR(10) NOT NULL DEFAULT 'texto';
      ALTER TABLE chat_mensajes ADD COLUMN IF NOT EXISTS media_mime VARCHAR(100);
      ALTER TABLE chat_mensajes ADD COLUMN IF NOT EXISTS media_nombre VARCHAR(120);
      ALTER TABLE chat_mensajes ADD COLUMN IF NOT EXISTS media_comprimida BYTEA;
      ALTER TABLE chat_mensajes ADD COLUMN IF NOT EXISTS media_bytes INTEGER;

      CREATE TABLE IF NOT EXISTS chat_archivos_admin (
        pedido_id INTEGER PRIMARY KEY REFERENCES pedidos(id) ON DELETE CASCADE,
        cliente_nombre VARCHAR(120) NOT NULL,
        repartidor_nombre VARCHAR(120),
        tipo_servicio VARCHAR(50) NOT NULL,
        iniciado_en TIMESTAMPTZ,
        completado_en TIMESTAMPTZ NOT NULL,
        duracion_segundos INTEGER,
        cantidad_mensajes INTEGER NOT NULL,
        vence_en TIMESTAMPTZ NOT NULL,
        contenido_comprimido BYTEA NOT NULL,
        creado_en TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
      );
    `);
  } catch (err) {
    console.error('Error inicializando tablas:', err);
  }
};
export const tablasPedidosListas = initTables();

interface PedidoArchivoChat {
  id: number;
  cliente_id: number;
  cliente_nombre: string;
  repartidor_id: number | null;
  repartidor_nombre: string | null;
  tipo_servicio: string;
  origen_texto: string;
  destino_texto: string;
  distancia_km: number;
  tarifa: string | number;
  creado_en: Date | string;
  iniciado_en: Date | string | null;
  completado_en: Date | string;
}

interface PedidoFinalizacion extends PedidoArchivoChat, Record<string, unknown> {
  metodo_pago: string;
  estado_pago: string;
  tarifa_original: string | number;
  tarifa_repartidor: string | number;
}

const crearArchivoChatAdmin = async (client: PoolClient, pedido: PedidoArchivoChat) => {
  const mensajesResult = await client.query(
    `SELECT id, remitente_id, remitente_nombre, mensaje, tipo, media_mime, media_nombre,
            media_comprimida, media_bytes, creado_en
     FROM chat_mensajes WHERE pedido_id = $1 ORDER BY creado_en ASC, id ASC`,
    [pedido.id]
  );
  const mensajes = await Promise.all(mensajesResult.rows.map(async mensaje => ({
    id: mensaje.id,
    remitente_id: mensaje.remitente_id,
    remitente_nombre: mensaje.remitente_nombre,
    mensaje: mensaje.mensaje,
    tipo: mensaje.tipo,
    media_mime: mensaje.media_mime,
    media_nombre: mensaje.media_nombre,
    media_bytes: mensaje.media_bytes,
    media_base64: mensaje.media_comprimida
      ? (await gunzipAsync(mensaje.media_comprimida as Buffer)).toString('base64')
      : null,
    creado_en: mensaje.creado_en
  })));
  const iniciadoMs = pedido.iniciado_en ? new Date(pedido.iniciado_en).getTime() : Number.NaN;
  const completadoMs = new Date(pedido.completado_en).getTime();
  const duracionSegundos = Number.isFinite(iniciadoMs) && Number.isFinite(completadoMs)
    ? Math.max(0, Math.round((completadoMs - iniciadoMs) / 1000))
    : null;
  const contenido = Buffer.from(JSON.stringify({
    pedido: {
      id: pedido.id,
      codigo: codigoPedido(pedido.id),
      cliente_id: pedido.cliente_id,
      cliente_nombre: pedido.cliente_nombre,
      repartidor_id: pedido.repartidor_id,
      repartidor_nombre: pedido.repartidor_nombre,
      tipo_servicio: pedido.tipo_servicio,
      origen_texto: pedido.origen_texto,
      destino_texto: pedido.destino_texto,
      distancia_km: pedido.distancia_km,
      tarifa: pedido.tarifa,
      creado_en: pedido.creado_en,
      iniciado_en: pedido.iniciado_en,
      completado_en: pedido.completado_en,
      duracion_segundos: duracionSegundos
    },
    mensajes
  }), 'utf8');
  const contenidoComprimido = await gzipAsync(contenido);
  await client.query(
    `INSERT INTO chat_archivos_admin
     (pedido_id, cliente_nombre, repartidor_nombre, tipo_servicio, iniciado_en, completado_en,
      duracion_segundos, cantidad_mensajes, vence_en, contenido_comprimido)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $6::timestamptz + INTERVAL '15 days', $9)
     ON CONFLICT (pedido_id) DO UPDATE SET
       cliente_nombre = EXCLUDED.cliente_nombre,
       repartidor_nombre = EXCLUDED.repartidor_nombre,
       tipo_servicio = EXCLUDED.tipo_servicio,
       iniciado_en = EXCLUDED.iniciado_en,
       completado_en = EXCLUDED.completado_en,
       duracion_segundos = EXCLUDED.duracion_segundos,
       cantidad_mensajes = EXCLUDED.cantidad_mensajes,
       vence_en = EXCLUDED.vence_en,
       contenido_comprimido = EXCLUDED.contenido_comprimido`,
    [
      pedido.id,
      pedido.cliente_nombre,
      pedido.repartidor_nombre,
      pedido.tipo_servicio,
      pedido.iniciado_en,
      pedido.completado_en,
      duracionSegundos,
      mensajes.length,
      contenidoComprimido
    ]
  );
};

const completarPedidoEnTransaccion = async (
  client: PoolClient,
  pedido: PedidoFinalizacion
): Promise<{
  pedidoFinalizado: PedidoFinalizacion;
  saldoBilletera: number | null;
  comisionPagoDirecto: number;
}> => {
  let saldoBilletera: number | null = null;
  let comisionPagoDirecto = 0;
  if (metodoPagoDirectoRepartidor(pedido.metodo_pago) && pedido.repartidor_id) {
    comisionPagoDirecto = Number(Math.max(
      0,
      Number(pedido.tarifa_original) - Number(pedido.tarifa_repartidor)
    ).toFixed(2));
    if (comisionPagoDirecto > 0) {
      saldoBilletera = await registrarComisionPagoDirecto(
        client,
        Number(pedido.repartidor_id),
        pedido.id,
        comisionPagoDirecto,
        pedido.metodo_pago
      );
    }
  }

  const completado = await client.query(
    `UPDATE pedidos SET estado = 'completado',
       completado_en = CURRENT_TIMESTAMP
     WHERE id = $1 AND estado = 'entregado_repartidor'
     RETURNING *`,
    [pedido.id]
  );
  const pedidoFinalizado = completado.rows[0] as PedidoFinalizacion | undefined;
  if (!pedidoFinalizado) throw new Error('El pedido ya no se puede finalizar.');

  await completarReservaCampana(client, pedido.id);
  if (pedido.repartidor_id) {
    await actualizarProgresoCampanasRepartidor(client, Number(pedido.repartidor_id));
    await actualizarCalificacionPersistida(client, Number(pedido.repartidor_id));
  }
  await actualizarCalificacionPersistida(client, Number(pedido.cliente_id));
  await crearArchivoChatAdmin(client, pedidoFinalizado);

  return { pedidoFinalizado, saldoBilletera, comisionPagoDirecto };
};

const limpiarChatsExpirados = async () => {
  await tablasPedidosListas;
  await pool.query(
    `DELETE FROM chat_mensajes cm USING pedidos p
     WHERE p.id = cm.pedido_id AND p.estado = 'completado'
       AND p.completado_en <= CURRENT_TIMESTAMP - INTERVAL '7 days'`
  );
  await pool.query('DELETE FROM chat_archivos_admin WHERE vence_en <= CURRENT_TIMESTAMP');
};

const temporizadorChats = setInterval(() => {
  void limpiarChatsExpirados().catch(error => console.error('Error limpiando chats expirados:', error));
}, 60_000);
temporizadorChats.unref();
void limpiarChatsExpirados().catch(error => console.error('Error limpiando chats expirados:', error));

router.use(requireAuth);

router.get('/admin/chat-archives', requireAdmin, async (_req: Request, res: Response): Promise<any> => {
  try {
    await tablasPedidosListas;
    const result = await pool.query(
      `SELECT pedido_id, cliente_nombre, repartidor_nombre, tipo_servicio, iniciado_en,
              completado_en, duracion_segundos, cantidad_mensajes, vence_en
       FROM chat_archivos_admin
       WHERE vence_en > CURRENT_TIMESTAMP
       ORDER BY completado_en DESC`
    );
    res.json({ archivos: result.rows });
  } catch (error) {
    console.error('Error al consultar archivos de chat:', error);
    res.status(500).json({ error: 'No se pudieron cargar los archivos de chat.' });
  }
});

router.get('/admin/chat-archives/:id', requireAdmin, async (req: Request, res: Response): Promise<any> => {
  const id = getOrderId(req.params.id);
  if (!id) return res.status(400).json({ error: 'El pedido indicado no es válido.' });
  try {
    await tablasPedidosListas;
    const result = await pool.query(
      `SELECT contenido_comprimido FROM chat_archivos_admin
       WHERE pedido_id = $1 AND vence_en > CURRENT_TIMESTAMP`,
      [id]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'El archivo no existe o ya expiró.' });
    res.setHeader('Content-Type', 'application/gzip');
    res.setHeader('Content-Disposition', `attachment; filename="chat-pedido-${id}.json.gz"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(result.rows[0].contenido_comprimido);
  } catch (error) {
    console.error('Error al descargar archivo de chat:', error);
    res.status(500).json({ error: 'No se pudo descargar el archivo de chat.' });
  }
});

router.get('/admin/buscar', requireAdmin, async (req: Request, res: Response): Promise<any> => {
  const modo = typeof req.query.modo === 'string' ? req.query.modo : 'texto';
  const consulta = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
  const fecha = typeof req.query.fecha === 'string' ? req.query.fecha.trim() : '';
  const hora = typeof req.query.hora === 'string' ? req.query.hora.trim() : '';
  const desfaseQuery = req.query.desfase;
  const desfase = desfaseQuery === undefined
    ? 0
    : typeof desfaseQuery === 'string' && desfaseQuery.trim()
      ? Number(desfaseQuery)
      : Number.NaN;

  if (!['codigo', 'fecha', 'texto'].includes(modo)) {
    return res.status(400).json({ error: 'El tipo de búsqueda no es válido.' });
  }
  if (modo === 'codigo' && (consulta.length < 2 || !/^\d+$/.test(consulta))) {
    return res.status(400).json({ error: 'El código del pedido debe contener solo números.' });
  }
  if (modo === 'texto' && consulta.length < 2) {
    return res.status(400).json({ error: 'Escribe al menos dos caracteres para buscar.' });
  }
  if (modo === 'fecha' && ((!fecha && !hora)
    || (fecha && !fechaIsoValida(fecha))
    || (hora && !horaPedidoValida(hora))
    || !desfaseHorarioValido(desfase))) {
    return res.status(400).json({ error: 'Selecciona una fecha válida, una hora válida o ambas.' });
  }

  try {
    const condiciones: string[] = [];
    const parametros: Array<string | number | null> = [];
    if (modo === 'codigo' || modo === 'texto') {
      const patron = `$${parametros.length + 1}`;
      parametros.push(`%${consulta}%`);
      const idParam = `$${parametros.length + 1}`;
      const digitos = consulta.replace(/\D/g, '');
      const id = digitos && Number.isSafeInteger(Number(digitos)) ? Number(digitos) : null;
      parametros.push(id);
      condiciones.push(`(
        concat('LLV-', lpad(p.id::text, 6, '0')) ILIKE ${patron}
        OR p.id = ${idParam}
        OR p.cliente_nombre ILIKE ${patron}
        OR COALESCE(u.email, '') ILIKE ${patron}
        OR COALESCE(u.telefono, '') ILIKE ${patron}
        OR COALESCE(p.cliente_cedula, '') ILIKE ${patron}
        OR COALESCE(p.repartidor_nombre, '') ILIKE ${patron}
        OR p.tipo_servicio ILIKE ${patron}
        OR p.descripcion ILIKE ${patron}
        OR p.origen_texto ILIKE ${patron}
        OR p.destino_texto ILIKE ${patron}
        OR p.estado ILIKE ${patron}
        OR COALESCE(p.motivo_cancelacion, '') ILIKE ${patron}
        OR p.tarifa::text ILIKE ${patron}
        OR p.distancia_km::text ILIKE ${patron}
        OR COALESCE(p.referencia_pago, '') ILIKE ${patron}
      )`);
    }
    let desfaseParam = '';
    if (modo === 'fecha') {
      parametros.push(desfase);
      desfaseParam = `$${parametros.length}`;
    }
    if (modo === 'fecha' && fecha) {
      parametros.push(fecha);
      condiciones.push(`(p.creado_en - (${desfaseParam}::integer * INTERVAL '1 minute'))::date = $${parametros.length}::date`);
    }
    if (modo === 'fecha' && hora) {
      parametros.push(hora);
      condiciones.push(`date_trunc('minute', p.creado_en - (${desfaseParam}::integer * INTERVAL '1 minute'))::time = $${parametros.length}::time`);
    }

    const result = await pool.query(
      `SELECT p.id, concat('LLV-', lpad(p.id::text, 6, '0')) AS codigo,
              p.cliente_nombre, u.email AS cliente_email, p.repartidor_nombre,
              p.tipo_servicio, p.descripcion, p.origen_texto, p.destino_texto,
              p.distancia_km, p.tarifa, p.metodo_pago, p.estado_pago, p.estado,
              p.creado_en, p.motivo_cancelacion
       FROM pedidos p
       LEFT JOIN usuarios u ON u.id = p.cliente_id
       WHERE ${condiciones.join(' AND ')}
       ORDER BY p.creado_en DESC, p.id DESC
       LIMIT 100`,
      parametros
    );
    res.json({ pedidos: result.rows });
  } catch (error) {
    console.error('Error buscando pedidos en administración:', error);
    res.status(500).json({ error: 'No se pudieron buscar los pedidos.' });
  }
});

const getOrderId = (value: string | string[] | number | undefined): number | null => {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  if (typeof value === 'string' && !/^\d+$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

const expirarPedidoSiCorresponde = async (client: PoolClient, id: number): Promise<boolean> => {
  const pedidoResult = await client.query(
    `SELECT id, cliente_id, tarifa, metodo_pago, estado_pago, referencia_pago, publicado_en
     FROM pedidos
     WHERE id = $1 AND estado IN ('pendiente', 'postulado')
     FOR UPDATE`,
    [id]
  );
  if (pedidoResult.rows.length === 0) return false;

  const pedido = pedidoResult.rows[0];
  if (!solicitudExpirada(pedido.publicado_en)
    || (metodoPagoRequiereRevisionManual(pedido.metodo_pago) && pedido.estado_pago !== 'pagado')) return false;

  const postulacionPendiente = await client.query(
    "SELECT id FROM postulaciones WHERE pedido_id = $1 AND estado = 'pendiente' LIMIT 1",
    [id]
  );
  if (postulacionPendiente.rows.length > 0) return false;

  const nuevoEstadoPago = estadoPagoAlCancelar(pedido.metodo_pago, pedido.estado_pago);
  const cancelado = await client.query(
    `UPDATE pedidos
     SET estado = 'cancelado', estado_pago = $2, motivo_cancelacion = 'sin_repartidor'
     WHERE id = $1 AND estado IN ('pendiente', 'postulado')
     RETURNING id`,
    [id, nuevoEstadoPago]
  );
  if (cancelado.rowCount === 0) return false;
  await liberarReservaCampana(client, id);

  if (pedido.metodo_pago === 'saldo_corporativo' && nuevoEstadoPago === 'reembolsado') {
    const saldo = await client.query(
      `INSERT INTO saldos_corporativos (cliente_id, saldo)
       VALUES ($1, $2)
       ON CONFLICT (cliente_id) DO UPDATE
         SET saldo = saldos_corporativos.saldo + EXCLUDED.saldo
       RETURNING saldo`,
      [pedido.cliente_id, Number(pedido.tarifa)]
    );
    await client.query(
      `INSERT INTO movimientos_saldo
       (cliente_id, monto, saldo_resultante, tipo, pedido_id, nota)
       VALUES ($1, $2, $3, 'reembolso', $4, $5)`,
      [pedido.cliente_id, Number(pedido.tarifa), saldo.rows[0].saldo, id, `Reembolso automático por expiración del pedido ${id}`]
    );
  }

  const detalle = pedido.metodo_pago === 'saldo_corporativo' && nuevoEstadoPago === 'reembolsado'
    ? 'No hubo postulaciones en 120 segundos; el saldo anterior quedó registrado para conciliación manual.'
    : metodoPagoRequiereRevisionManual(pedido.metodo_pago) && nuevoEstadoPago === 'reembolso_pendiente'
      ? 'No hubo postulaciones en 120 segundos; el pago quedó pendiente de verificación para reembolso.'
      : 'No hubo postulaciones en 120 segundos y el pedido se canceló automáticamente.';
  await client.query(
    `INSERT INTO historial_pagos
     (pedido_id, actor_rol, accion, metodo_pago, estado_pago, monto, referencia_pago, detalle)
     VALUES ($1, 'sistema', 'pedido_expirado', $2, $3, $4, $5, $6)`,
    [id, pedido.metodo_pago, nuevoEstadoPago, pedido.tarifa, pedido.referencia_pago, detalle]
  );
  await registrarActividad(client, null, 'sistema', 'pedido_expirado', detalle, id);
  return true;
};

let procesandoExpiraciones = false;
const procesarPedidosExpirados = async () => {
  if (procesandoExpiraciones) return;
  procesandoExpiraciones = true;
  let client: PoolClient | null = null;
  try {
    await tablasPedidosListas;
    client = await pool.connect();
    await client.query('BEGIN');
    const expirables = await client.query(
      `SELECT p.id
       FROM pedidos p
       WHERE p.estado IN ('pendiente', 'postulado')
         AND p.publicado_en IS NOT NULL
         AND p.publicado_en <= CURRENT_TIMESTAMP - INTERVAL '120 seconds'
         AND (p.metodo_pago NOT IN ('pago_movil', 'binance') OR p.estado_pago = 'pagado')
         AND NOT EXISTS (
           SELECT 1 FROM postulaciones po
           WHERE po.pedido_id = p.id AND po.estado = 'pendiente'
         )
       ORDER BY p.publicado_en
       LIMIT 50
       FOR UPDATE OF p SKIP LOCKED`
    );
    for (const pedido of expirables.rows) {
      await expirarPedidoSiCorresponde(client, Number(pedido.id));
    }
    await client.query('COMMIT');
  } catch (error) {
    console.error('Error al cancelar pedidos sin postulaciones:', error);
    try {
      if (client) await client.query('ROLLBACK');
    } catch (rollbackError) {
      console.error('Error al revertir la cancelación automática:', rollbackError);
    }
  } finally {
    client?.release();
    procesandoExpiraciones = false;
  }
};

const temporizadorExpiraciones = setInterval(() => {
  void procesarPedidosExpirados();
}, 5000);
temporizadorExpiraciones.unref();

router.post('/', requireRole('cliente'), async (req: Request, res: Response): Promise<any> => {
  const authUser = req.authUser;
  if (!authUser) return res.status(401).json({ error: 'Sesión inválida.' });
  const fechaSolicitud = new Date();

  const {
    cliente_foto, tipo_servicio, descripcion,
    origen_texto, origen_lat, origen_lon,
    destino_texto, destino_lat, destino_lon, distancia_km, tiempo_min, tarifa,
    metodo_pago, referencia_pago, empresa_ubicacion_en, campana_id, tipo_vehiculo
  } = req.body ?? {};
  const tipoVehiculo: 'moto' | 'carro' | null = tipo_vehiculo === undefined
    ? 'moto'
    : tipo_vehiculo === 'moto' || tipo_vehiculo === 'carro'
      ? tipo_vehiculo
      : null;

  let origenTexto = typeof origen_texto === 'string' ? origen_texto.trim() : '';
  let origenLat = Number(origen_lat);
  let origenLon = Number(origen_lon);
  let destinoTexto = typeof destino_texto === 'string' ? destino_texto.trim() : '';
  let destinoLat = Number(destino_lat);
  let destinoLon = Number(destino_lon);
  const distancia = Number(distancia_km);
  const tiempo = Number(tiempo_min);
  const montoSolicitado = Number(tarifa);
  const serviciosPermitidos = ['envios', 'viajes', 'comida', 'mercado', 'mandados'];
  const metodosPagoPermitidos = ['pago_movil', 'binance', 'efectivo', 'pago_movil_repartidor'];
  let metodoPago = metodo_pago;
  const referenciaPago = typeof referencia_pago === 'string' ? referencia_pago.trim() : '';
  const campanaId = campana_id === undefined || campana_id === null || campana_id === ''
    ? null
    : Number(campana_id);
  const ubicacionEmpresa = empresa_ubicacion_en === 'origen' || empresa_ubicacion_en === 'destino'
    ? empresa_ubicacion_en
    : null;
  let tarifas;
  try {
    tarifas = await obtenerConfiguracionTarifas();
  } catch (error) {
    console.error('No se pudo cargar la configuración de tarifas al crear un pedido:', error);
    return res.status(503).json({ error: 'No se pudieron cargar las tarifas actuales.' });
  }
  const tipoVehiculoCalculado = tipoVehiculo ?? 'moto';
  const montoCalculado = calcularTarifa(tipo_servicio, distancia, tarifas, tipoVehiculoCalculado, fechaSolicitud);
  const comisionPorcentaje = comisionPorTipoVehiculo(tipoVehiculoCalculado, tarifas);
  const gananciaRepartidor = calcularGananciaRepartidor(montoCalculado, comisionPorcentaje);

  if (!puntoEnVenezuela(origenLat, origenLon) || !puntoEnVenezuela(destinoLat, destinoLon)) {
    return res.status(400).json({ error: 'El origen y el destino deben estar dentro de Venezuela.' });
  }

  if (!serviciosPermitidos.includes(tipo_servicio) || !tipoVehiculo
    || typeof descripcion !== 'string' || !descripcion.trim() || descripcion.length > 500
    || !origenTexto || origenTexto.length > 300
    || !destinoTexto || destinoTexto.length > 300
    || !Number.isFinite(origenLat) || origenLat < -90 || origenLat > 90
    || !Number.isFinite(origenLon) || origenLon < -180 || origenLon > 180
    || !Number.isFinite(destinoLat) || destinoLat < -90 || destinoLat > 90
    || !Number.isFinite(destinoLon) || destinoLon < -180 || destinoLon > 180
    || !Number.isFinite(distancia) || distancia <= 0 || distancia > 1000
    || !Number.isSafeInteger(tiempo) || tiempo <= 0 || tiempo > 10000
    || !Number.isFinite(montoSolicitado) || Math.abs(montoSolicitado - montoCalculado) > 0.01
    || montoCalculado > 10000
    || !metodosPagoPermitidos.includes(metodoPago)
    || (campanaId !== null && (!Number.isSafeInteger(campanaId) || campanaId <= 0))
    || (empresa_ubicacion_en !== undefined && empresa_ubicacion_en !== null && !ubicacionEmpresa)) {
    return res.status(400).json({ error: 'Los datos del pedido o de la ruta no son válidos.' });
  }

  let estadoPago = 'pendiente';
  let client: PoolClient | null = null;
  try {
    await tablasPedidosListas;
    client = await pool.connect();
    await client.query('BEGIN');
    const cliente = await client.query(
      'SELECT nombre, cuenta_creada_en FROM usuarios WHERE id = $1 AND (rol = $2 OR es_admin = TRUE)',
      [authUser.id, 'cliente']
    );
    if (cliente.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(401).json({ error: 'La cuenta de cliente ya no está disponible.' });
    }

    let empresaUserId: number | null = null;
    let empresaNombre: string | null = null;
    if (ubicacionEmpresa) {
      const empresa = await client.query(
        `SELECT usuario_id, nombre_empresa, direccion, lat, lon
         FROM perfiles_empresa WHERE usuario_id = $1 AND activo = TRUE FOR SHARE`,
        [authUser.id]
      );
      const perfil = empresa.rows[0];
      if (!perfil || !perfil.nombre_empresa || !perfil.direccion
        || !Number.isFinite(Number(perfil.lat)) || !Number.isFinite(Number(perfil.lon))) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Completa y guarda primero la ubicación de tu empresa.' });
      }
      empresaUserId = Number(perfil.usuario_id);
      empresaNombre = perfil.nombre_empresa;
      if (ubicacionEmpresa === 'origen') {
        origenTexto = perfil.direccion;
        origenLat = Number(perfil.lat);
        origenLon = Number(perfil.lon);
      } else {
        destinoTexto = perfil.direccion;
        destinoLat = Number(perfil.lat);
        destinoLon = Number(perfil.lon);
      }
    }

    let descuentoCampana = 0;
    let campanaUsada: CampaignRow | null = null;
    let montoCliente = montoCalculado;
    if (campanaId !== null) {
      const campaignResult = await client.query<CampaignRow>(
        `SELECT * FROM campanas
         WHERE id = $1 AND activa = TRUE
           AND (inicio_en IS NULL OR inicio_en <= CURRENT_TIMESTAMP)
           AND (fin_en IS NULL OR fin_en > CURRENT_TIMESTAMP)
         FOR UPDATE`,
        [campanaId]
      );
      campanaUsada = campaignResult.rows[0] ?? null;
      if (!campanaUsada || campanaUsada.beneficio === 'banner'
        || Number(campanaUsada.presupuesto_disponible) <= 0
        || (campanaUsada.solo_cuentas_nuevas
          && new Date(cliente.rows[0].cuenta_creada_en).getTime() < new Date(campanaUsada.creado_en).getTime())
        || (campanaUsada.servicio !== 'all'
          && campanaUsada.servicio !== (tipo_servicio === 'viajes' ? 'viajes' : 'envios'))
        ) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Esta promoción no está disponible para esta solicitud o ubicación.' });
      }

      const perfilEmpresa = await client.query(
        'SELECT 1 FROM perfiles_empresa WHERE usuario_id = $1 AND activo = TRUE',
        [authUser.id]
      );
      if ((campanaUsada.audiencia === 'businesses' && perfilEmpresa.rows.length === 0)
        || (campanaUsada.audiencia === 'customers' && perfilEmpresa.rows.length > 0)) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Esta promoción no está disponible para el tipo de cuenta.' });
      }
      const usos = await client.query(
        `SELECT COUNT(*)::integer AS total FROM redenciones_campana
         WHERE campana_id = $1 AND usuario_id = $2 AND estado IN ('reservada', 'completada')`,
        [campanaId, authUser.id]
      );
      if (Number(usos.rows[0]?.total ?? 0) >= campanaUsada.usos_por_cuenta) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Ya utilizaste todos los usos disponibles de esta promoción.' });
      }
      descuentoCampana = calcularDescuentoCampana(campanaUsada, montoCalculado);
      if (descuentoCampana <= 0 || descuentoCampana > Number(campanaUsada.presupuesto_disponible)) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'La promoción se quedó sin presupuesto disponible.' });
      }
      await client.query(
        `UPDATE campanas SET presupuesto_disponible = presupuesto_disponible - $2,
          actualizado_en = CURRENT_TIMESTAMP WHERE id = $1`,
        [campanaId, descuentoCampana]
      );
      montoCliente = Number((montoCalculado - descuentoCampana).toFixed(2));
      if (montoCliente === 0) {
        metodoPago = 'campana';
        estadoPago = 'pagado';
      }
    }

    if (montoCliente > 0) {
      if (!metodosPagoPermitidos.includes(metodoPago)
        || (metodoPagoRequiereRevisionManual(metodoPago) && !referenciaPagoValida(referenciaPago, metodoPago))) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Ingresa una referencia válida para el método de pago elegido.' });
      }
      const metodoActivo = await client.query(
        'SELECT activo FROM configuracion_metodos_pago WHERE metodo = $1 FOR SHARE',
        [metodoPago]
      );
      if (!metodoActivo.rows[0]?.activo) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Este método de pago está desactivado. Elige otro método.' });
      }

      if (metodoPago === 'pago_movil') {
        const datosPago = await client.query(
          `SELECT banco, telefono, cedula, titular FROM configuracion_pago_movil WHERE id = 1`
        );
        const config = datosPago.rows[0];
        if (!config || !config.banco || !config.telefono || !config.cedula || !config.titular) {
          await client.query('ROLLBACK');
          return res.status(409).json({ error: 'Pago Móvil todavía no está configurado por Llévalo.' });
        }
      } else if (metodoPago === 'binance') {
        const datosBinance = await client.query(
          'SELECT pay_id, email, qr_url FROM configuracion_binance WHERE id = 1'
        );
        const config = datosBinance.rows[0];
        if (!config || (!config.pay_id && !config.email && !config.qr_url)) {
          await client.query('ROLLBACK');
          return res.status(409).json({ error: 'Binance Pay todavía no está configurado por Llévalo.' });
        }
      }
    }

    const result = await client.query(
      `INSERT INTO pedidos
      (cliente_id, cliente_nombre, cliente_cedula, cliente_foto, tipo_servicio, tipo_vehiculo, descripcion,
       origen_texto, origen_lat, origen_lon, destino_texto, destino_lat, destino_lon,
       distancia_km, tiempo_min, tarifa, tarifa_original, tarifa_repartidor, metodo_pago, estado_pago, referencia_pago,
       empresa_user_id, empresa_nombre, pago_confirmado_por, pago_confirmado_en, campana_id, descuento_campana,
       estado, publicado_en)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18,
              $19, $20, $21, $22, $23, $24::integer,
              CASE WHEN $25 THEN CURRENT_TIMESTAMP ELSE NULL END, $26, $27, 'pendiente',
              CASE WHEN $19::varchar IN ('pago_movil', 'binance') THEN NULL ELSE CURRENT_TIMESTAMP END)
      RETURNING *`,
      [
        authUser.id, cliente.rows[0].nombre,
        null,
        typeof cliente_foto === 'string' ? cliente_foto : '',
        tipo_servicio, tipoVehiculo, descripcion.trim(), origenTexto, origenLat, origenLon,
        destinoTexto, destinoLat, destinoLon, distancia, tiempo, montoCliente, montoCalculado, gananciaRepartidor,
        metodoPago, estadoPago, referenciaPago || null,
        empresaUserId, empresaNombre, null, metodoPago === 'campana',
        campanaUsada?.id ?? null, descuentoCampana
      ]
    );

    if (campanaUsada) {
      await client.query(
        `INSERT INTO redenciones_campana (campana_id, usuario_id, pedido_id, descuento)
         VALUES ($1, $2, $3, $4)`,
        [campanaUsada.id, authUser.id, result.rows[0].id, descuentoCampana]
      );
    }

    if (metodoPagoRequiereRevisionManual(metodoPago)) {
      await client.query(
        `INSERT INTO historial_pagos
         (pedido_id, actor_id, actor_rol, accion, metodo_pago, estado_pago, monto, referencia_pago, detalle)
         VALUES ($1, $2, 'cliente', $3, $4, $5, $6, $7, $8)`,
        [
          result.rows[0].id, authUser.id,
          'referencia_enviada',
          metodoPago, estadoPago, montoCliente, referenciaPago || null,
          `El cliente envió una referencia de ${metodoPago === 'binance' ? 'Binance Pay' : 'Pago Móvil'} para revisión.`
        ]
      );
    }
    await registrarActividad(
      client,
      authUser.id,
      authUser.rol,
      'pedido_creado',
      `Creó ${tipo_servicio === 'viajes' ? 'un viaje' : 'un envío'} por $${montoCliente.toFixed(2)}${descuentoCampana > 0 ? ` (descuento $${descuentoCampana.toFixed(2)})` : ''} con ${metodoPago}${empresaNombre ? ` para ${empresaNombre}` : ''}. ${origenTexto} → ${destinoTexto}.`,
      Number(result.rows[0].id)
    );

    await client.query('COMMIT');
    const pedidoCreado = result.rows[0];
    if (pedidoCreado.publicado_en) {
      void notifyDriversOfNewOrder(pedidoCreado).catch(error => {
        console.error('No se pudo notificar a los repartidores sobre el nuevo pedido:', error);
      });
    }
    if (metodoPagoRequiereRevisionManual(metodoPago) && referenciaPago) {
      void notifyAdminsOfPendingPayment({
        id: Number(pedidoCreado.id),
        clienteId: authUser.id,
        metodoPago
      }).catch(error => {
        console.error('No se pudo notificar a los administradores sobre el pago pendiente:', error);
      });
    }
    res.status(201).json({ mensaje: 'Pedido publicado', pedido: sanitizarPedidoParaUsuario(pedidoCreado) });
  } catch (error) {
    console.error('Error al crear pedido:', error);
    try {
      if (client) await client.query('ROLLBACK');
    } catch (rollbackError) {
      console.error('Error al revertir la creación del pedido:', rollbackError);
    }
    res.status(500).json({ error: 'Error al crear el pedido.' });
  } finally {
    client?.release();
  }
});

router.get('/historial/repartidor', requireRole('repartidor'), async (req: Request, res: Response): Promise<any> => {
  const authUser = req.authUser;
  if (!authUser) return res.status(401).json({ error: 'Sesión inválida.' });

  let cursorTimestamp: string | null = null;
  let cursorId: number | null = null;
  if (req.query.cursor !== undefined) {
    const cursor = req.query.cursor;
    if (typeof cursor !== 'string') {
      return res.status(400).json({ error: 'El cursor del historial no es válido.' });
    }

    const separator = cursor.lastIndexOf('|');
    const timestamp = cursor.slice(0, separator);
    const id = Number(cursor.slice(separator + 1));
    if (separator <= 0 || !Number.isFinite(Date.parse(timestamp)) || !Number.isSafeInteger(id) || id <= 0 || id > 2_147_483_647) {
      return res.status(400).json({ error: 'El cursor del historial no es válido.' });
    }
    cursorTimestamp = new Date(timestamp).toISOString();
    cursorId = id;
  }

  try {
    await tablasPedidosListas;
    const resultado = await pool.query<PedidoHistorialRepartidor>(
      `SELECT id, tipo_servicio, tipo_vehiculo, origen_texto, destino_texto, tarifa_repartidor::text AS tarifa,
              creado_en, completado_en
       FROM pedidos
       WHERE repartidor_id = $1
         AND estado = 'completado'
         AND completado_en IS NOT NULL
         AND ($2::timestamptz IS NULL OR (completado_en, id) < ($2::timestamptz, $3::integer))
       ORDER BY completado_en DESC, id DESC
       LIMIT $4`,
      [authUser.id, cursorTimestamp, cursorId, HISTORIAL_REPARTIDOR_PAGE_SIZE + 1]
    );
    const hayMas = resultado.rows.length > HISTORIAL_REPARTIDOR_PAGE_SIZE;
    const pedidos = resultado.rows.slice(0, HISTORIAL_REPARTIDOR_PAGE_SIZE);
    const ultimoPedido = pedidos[pedidos.length - 1];
    const nextCursor = hayMas && ultimoPedido
      ? `${new Date(ultimoPedido.completado_en).toISOString()}|${ultimoPedido.id}`
      : null;

    return res.json({ pedidos, nextCursor });
  } catch (error) {
    console.error('Error al consultar el historial del repartidor:', error);
    return res.status(500).json({ error: 'No se pudo cargar el historial de trabajos.' });
  }
});

router.put('/ubicacion-disponible', requireRole('repartidor'), async (req: Request, res: Response): Promise<any> => {
  const authUser = req.authUser;
  const lat = Number(req.body?.lat);
  const lon = Number(req.body?.lon);
  if (!authUser || !puntoEnVenezuela(lat, lon)) {
    return res.status(400).json({ error: 'La ubicación compartida debe estar dentro de Venezuela.' });
  }
  try {
    await tablasPedidosListas;
    await pool.query(
      `INSERT INTO repartidor_ubicaciones (repartidor_id, lat, lon, actualizado_en)
       VALUES ($1, $2, $3, CURRENT_TIMESTAMP)
       ON CONFLICT (repartidor_id) DO UPDATE
       SET lat = EXCLUDED.lat, lon = EXCLUDED.lon, actualizado_en = CURRENT_TIMESTAMP`,
      [authUser.id, lat, lon]
    );
    res.json({ mensaje: 'Ubicación actualizada.' });
  } catch (error) {
    console.error('No se pudo actualizar la ubicación disponible del repartidor:', error);
    res.status(500).json({ error: 'No se pudo actualizar tu ubicación para encontrar trabajos cercanos.' });
  }
});

router.delete('/ubicacion-disponible', requireRole('repartidor'), async (req: Request, res: Response): Promise<any> => {
  try {
    await tablasPedidosListas;
    await pool.query('DELETE FROM repartidor_ubicaciones WHERE repartidor_id = $1', [req.authUser?.id]);
    res.json({ mensaje: 'Ubicación retirada de la búsqueda de trabajos cercanos.' });
  } catch (error) {
    console.error('No se pudo retirar la ubicación disponible del repartidor:', error);
    res.status(500).json({ error: 'No se pudo retirar tu ubicación compartida.' });
  }
});

router.get('/', async (req: Request, res: Response): Promise<any> => {
  const authUser = req.authUser;
  if (!authUser) return res.status(401).json({ error: 'Sesión inválida.' });

  try {
    const pedidosRes = authUser.rol === 'cliente'
      ? await pool.query(
        `SELECT * FROM pedidos
         WHERE cliente_id = $1
           AND (estado != 'cancelado'
                OR (motivo_cancelacion IN ('sin_repartidor', 'repartidor_cancelado')
                    AND creado_en >= CURRENT_TIMESTAMP - INTERVAL '10 minutes'))
         ORDER BY creado_en DESC`,
        [authUser.id]
      )
      : await pool.query(
        `SELECT p.id, p.cliente_id, p.cliente_nombre, p.empresa_nombre, p.tipo_servicio, p.tipo_vehiculo, p.descripcion,
                p.origen_texto, p.origen_lat, p.origen_lon, p.destino_texto, p.destino_lat, p.destino_lon,
                p.distancia_km, p.tiempo_min, p.tarifa_repartidor AS tarifa, p.metodo_pago, p.estado_pago,
                CASE WHEN p.repartidor_id = $1 AND p.metodo_pago = 'pago_movil_repartidor' THEN p.referencia_pago ELSE NULL END AS referencia_pago,
                p.estado, p.repartidor_id, p.repartidor_nombre,
                p.repartidor_vehiculo, p.repartidor_placa, p.repartidor_foto, p.repartidor_vehiculo_foto,
                p.repartidor_calificacion, p.repartidor_lat, p.repartidor_lon, p.creado_en, p.publicado_en,
                p.cliente_lat, p.cliente_lon,
                p.iniciado_en, p.repartidor_llego_punto_a_en, p.cliente_confirmo_punto_a_en,
                p.repartidor_llego_punto_b_en, p.cliente_confirmo_punto_b_en, p.completado_en,
                CASE WHEN ubicacion.lat IS NULL THEN NULL ELSE
                  ROUND((6371.0 * 2 * ASIN(SQRT(LEAST(1,
                    POWER(SIN(RADIANS(p.origen_lat - ubicacion.lat) / 2), 2)
                    + COS(RADIANS(ubicacion.lat)) * COS(RADIANS(p.origen_lat))
                    * POWER(SIN(RADIANS(p.origen_lon - ubicacion.lon) / 2), 2)
                  ))))::numeric, 1)
                END AS distancia_repartidor_km
         FROM pedidos p
         LEFT JOIN repartidor_ubicaciones ubicacion
           ON ubicacion.repartidor_id = $1
          AND ubicacion.actualizado_en > CURRENT_TIMESTAMP - INTERVAL '5 minutes'
         WHERE (p.estado IN ('pendiente', 'postulado')
                AND p.tipo_vehiculo = COALESCE((SELECT tipo_vehiculo FROM usuarios WHERE id = $1), 'moto')
                AND (
                  p.metodo_pago IN ('efectivo', 'no_aplica')
                  OR (p.metodo_pago = 'pago_movil_repartidor' AND EXISTS (
                    SELECT 1 FROM perfiles_pago_movil_repartidor perfil
                    WHERE perfil.repartidor_id = $1
                      AND perfil.banco <> '' AND perfil.telefono <> ''
                      AND perfil.cedula <> '' AND perfil.titular <> ''
                  ))
                  OR p.estado_pago = 'pagado'
                ))
            OR (p.repartidor_id = $1 AND (
                  p.estado IN ('aceptado', 'entregado_repartidor')
                  OR (p.estado = 'completado' AND p.completado_en > CURRENT_TIMESTAMP - INTERVAL '7 days')
                ))
         ORDER BY CASE WHEN p.repartidor_id = $1 THEN 0 ELSE 1 END,
                  distancia_repartidor_km ASC NULLS LAST,
                  p.creado_en DESC`,
        [authUser.id]
      );

    const postulacionesRes = authUser.rol === 'cliente'
      ? await pool.query(
        `SELECT po.id, po.pedido_id, po.repartidor_id, po.repartidor_nombre,
                po.vehiculo, po.calificacion, po.pasajeros_max, po.peso_maximo_kg, po.estado
         FROM postulaciones po
         JOIN pedidos pe ON pe.id = po.pedido_id
         WHERE pe.cliente_id = $1`,
        [authUser.id]
      )
      : await pool.query('SELECT * FROM postulaciones WHERE repartidor_id = $1', [authUser.id]);

    const chatRes = authUser.rol === 'cliente'
      ? await pool.query(
        `SELECT cm.id, cm.pedido_id, cm.remitente_id, cm.remitente_nombre, cm.mensaje,
                cm.tipo, cm.media_mime, cm.media_nombre, cm.media_bytes, cm.creado_en
         FROM chat_mensajes cm
         JOIN pedidos pe ON pe.id = cm.pedido_id
         WHERE pe.cliente_id = $1
           AND (pe.estado <> 'completado' OR pe.completado_en > CURRENT_TIMESTAMP - INTERVAL '7 days')
         ORDER BY cm.creado_en ASC`,
        [authUser.id]
      )
      : await pool.query(
        `SELECT cm.id, cm.pedido_id, cm.remitente_id, cm.remitente_nombre, cm.mensaje,
                cm.tipo, cm.media_mime, cm.media_nombre, cm.media_bytes, cm.creado_en
         FROM chat_mensajes cm
         JOIN pedidos pe ON pe.id = cm.pedido_id
         WHERE pe.repartidor_id = $1
           AND (pe.estado <> 'completado' OR pe.completado_en > CURRENT_TIMESTAMP - INTERVAL '7 days')
         ORDER BY cm.creado_en ASC`,
        [authUser.id]
      );
    const pedidos = pedidosRes.rows.map(pedido => sanitizarPedidoParaUsuario(
      pedido,
      authUser.rol === 'cliente'
        && pedido.metodo_pago === 'pago_movil_repartidor'
        && pedido.repartidor_id !== null
        && ['aceptado', 'entregado_repartidor'].includes(pedido.estado)
    ));
    res.json({ pedidos, postulaciones: postulacionesRes.rows, mensajes: chatRes.rows });
  } catch (error) {
    console.error('Error al consultar pedidos:', error);
    res.status(500).json({ error: 'Error al consultar' });
  }
});

router.put('/:id/pago-directo/referencia', requireRole('cliente'), async (req: Request, res: Response): Promise<any> => {
  const authUser = req.authUser;
  const id = getOrderId(req.params.id);
  const referencia = typeof req.body?.referencia === 'string' ? req.body.referencia.trim() : '';
  if (!authUser) return res.status(401).json({ error: 'Sesión inválida.' });
  if (!id || !referenciaPagoValida(referencia)) {
    return res.status(400).json({ error: 'Ingresa una referencia de Pago Móvil válida.' });
  }

  let client: PoolClient | null = null;
  try {
    await tablasPedidosListas;
    client = await pool.connect();
    await client.query('BEGIN');
    const pedido = await client.query(
      `SELECT estado, estado_pago, metodo_pago, repartidor_id, repartidor_llego_punto_b_en, tarifa,
              repartidor_pago_banco, repartidor_pago_telefono,
              repartidor_pago_cedula, repartidor_pago_titular
       FROM pedidos WHERE id = $1 AND cliente_id = $2 FOR UPDATE`,
      [id, authUser.id]
    );
    if (pedido.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Pedido no encontrado.' });
    }
    const actual = pedido.rows[0];
    if (actual.metodo_pago !== 'pago_movil_repartidor' || actual.estado !== 'entregado_repartidor'
      || !actual.repartidor_id || !actual.repartidor_llego_punto_b_en || actual.estado_pago === 'pagado') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'El Pago Móvil directo se registra cuando el repartidor llegue al punto B.' });
    }
    if (![actual.repartidor_pago_banco, actual.repartidor_pago_telefono,
      actual.repartidor_pago_cedula, actual.repartidor_pago_titular].every(
      value => typeof value === 'string' && value.trim()
    )) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'No están disponibles los datos de Pago Móvil de este repartidor.' });
    }

    await client.query(
      `UPDATE pedidos SET referencia_pago = $2, estado_pago = 'pendiente',
         pago_confirmado_por = NULL, pago_confirmado_en = NULL
       WHERE id = $1`,
      [id, referencia]
    );
    await client.query(
      `INSERT INTO historial_pagos
       (pedido_id, actor_id, actor_rol, accion, metodo_pago, estado_pago, monto, referencia_pago, detalle)
       VALUES ($1, $2, 'cliente', 'referencia_enviada', 'pago_movil_repartidor', 'pendiente', $3, $4, $5)`,
      [id, authUser.id, actual.tarifa, referencia, 'El cliente informó que realizó el Pago Móvil directo al repartidor.']
    );
    await registrarActividad(
      client,
      authUser.id,
      authUser.rol,
      'referencia_pago_directo_enviada',
      `Envió una referencia de Pago Móvil directo para el pedido ${codigoPedido(id)}.`,
      id
    );
    await client.query('COMMIT');
    void notifyDriverOfUpdate(
      Number(actual.repartidor_id),
      id,
      'Pago Móvil por confirmar',
      'El cliente indicó que realizó el pago. Revisa la referencia en el servicio.'
    ).catch(error => {
      console.error('No se pudo notificar al repartidor sobre el pago directo:', error);
    });
    return res.json({ mensaje: 'Referencia enviada. El repartidor debe confirmar que recibió el pago.' });
  } catch (error) {
    console.error('Error al registrar la referencia de Pago Móvil directo:', error);
    try {
      await client?.query('ROLLBACK');
    } catch (rollbackError) {
      console.error('Error al revertir la referencia de Pago Móvil directo:', rollbackError);
    }
    return res.status(500).json({ error: 'No se pudo enviar la referencia de Pago Móvil.' });
  } finally {
    client?.release();
  }
});

router.put('/:id/pago-directo/confirmar', requireRole('repartidor'), async (req: Request, res: Response): Promise<any> => {
  const authUser = req.authUser;
  const id = getOrderId(req.params.id);
  if (!authUser) return res.status(401).json({ error: 'Sesión inválida.' });
  if (!id) return res.status(400).json({ error: 'Pedido inválido.' });

  let client: PoolClient | null = null;
  try {
    await tablasPedidosListas;
    client = await pool.connect();
    await client.query('BEGIN');
    const pedido = await client.query(
      `SELECT estado, estado_pago, metodo_pago, referencia_pago, repartidor_llego_punto_b_en, tarifa
       FROM pedidos WHERE id = $1 AND repartidor_id = $2 FOR UPDATE`,
      [id, authUser.id]
    );
    if (pedido.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Servicio no encontrado.' });
    }
    const actual = pedido.rows[0];
    if (actual.metodo_pago !== 'pago_movil_repartidor' || actual.estado !== 'entregado_repartidor'
      || !actual.repartidor_llego_punto_b_en
      || actual.estado_pago === 'pagado' || !referenciaPagoValida(actual.referencia_pago)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Confirma que recibiste el Pago Móvil en el punto B y verifica la referencia enviada por el cliente.' });
    }

    await client.query(
      `UPDATE pedidos SET estado_pago = 'pagado', pago_confirmado_por = $2,
         pago_confirmado_en = CURRENT_TIMESTAMP
       WHERE id = $1`,
      [id, authUser.id]
    );
    await client.query(
      `INSERT INTO historial_pagos
       (pedido_id, actor_id, actor_rol, accion, metodo_pago, estado_pago, monto, referencia_pago, detalle)
       VALUES ($1, $2, 'repartidor', 'pago_directo_confirmado', 'pago_movil_repartidor', 'pagado', $3, $4, $5)`,
      [id, authUser.id, actual.tarifa, actual.referencia_pago, 'El repartidor confirmó la recepción del Pago Móvil directo.']
    );
    await registrarActividad(
      client,
      authUser.id,
      authUser.rol,
      'pago_directo_confirmado',
      `Confirmó la recepción del Pago Móvil directo del pedido ${codigoPedido(id)}.`,
      id
    );
    await client.query('COMMIT');
    return res.json({ mensaje: 'Pago confirmado. Ya puedes finalizar el servicio.' });
  } catch (error) {
    console.error('Error al confirmar el Pago Móvil directo:', error);
    try {
      await client?.query('ROLLBACK');
    } catch (rollbackError) {
      console.error('Error al revertir la confirmación del Pago Móvil directo:', rollbackError);
    }
    return res.status(500).json({ error: 'No se pudo confirmar el Pago Móvil recibido.' });
  } finally {
    client?.release();
  }
});

router.post('/:id/postular', requireRole('repartidor'), async (req: Request, res: Response): Promise<any> => {
  const authUser = req.authUser;
  const id = getOrderId(req.params.id);
  if (!authUser) return res.status(401).json({ error: 'Sesión inválida.' });
  if (!id) return res.status(400).json({ error: 'Pedido inválido.' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await tablasPedidosListas;
    await asegurarTablasBilletera();
    const pedido = await client.query(
      'SELECT cliente_id, tipo_vehiculo, estado, publicado_en, metodo_pago, estado_pago FROM pedidos WHERE id = $1 FOR UPDATE',
      [id]
    );
    if (pedido.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Pedido no encontrado.' });
    }
    if (pedido.rows[0].cliente_id === authUser.id) {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: 'No puedes postularte a tu propio pedido.' });
    }
    if (!['pendiente', 'postulado'].includes(pedido.rows[0].estado)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Este pedido ya no acepta postulaciones.' });
    }
    if (!pedido.rows[0].publicado_en
      || (metodoPagoRequiereRevisionManual(pedido.rows[0].metodo_pago) && pedido.rows[0].estado_pago !== 'pagado')) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Este pedido todavía no está publicado en el radar.' });
    }
    if (solicitudExpirada(pedido.rows[0].publicado_en)
      && await expirarPedidoSiCorresponde(client, id)) {
      await client.query('COMMIT');
      return res.status(409).json({ error: 'El pedido venció porque ningún repartidor se postuló en 120 segundos.' });
    }

    const repartidor = await client.query(
      `SELECT nombre, tipo_vehiculo, vehiculo, placa, vehiculo_foto, calificacion,
              CASE WHEN tipo_vehiculo = 'moto' THEN 1 ELSE pasajeros_max_carro END AS pasajeros_max,
              CASE WHEN tipo_vehiculo = 'moto' THEN peso_maximo_moto_kg ELSE peso_maximo_carro_kg END AS peso_maximo_kg
       FROM usuarios
       WHERE id = $1 AND (rol = $2 OR es_admin = TRUE)
         AND correo_verificado = TRUE`,
      [authUser.id, 'repartidor']
    );
    if (repartidor.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(401).json({ error: 'La cuenta de repartidor ya no está disponible.' });
    }
    if (repartidor.rows[0].tipo_vehiculo !== pedido.rows[0].tipo_vehiculo) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Este pedido requiere un tipo de vehículo diferente al registrado en tu cuenta.' });
    }
    if (pedido.rows[0].metodo_pago === 'pago_movil_repartidor') {
      const datosPago = await client.query(
        `SELECT 1 FROM perfiles_pago_movil_repartidor
         WHERE repartidor_id = $1 AND banco <> '' AND telefono <> ''
           AND cedula <> '' AND titular <> ''
         FOR SHARE`,
        [authUser.id]
      );
      if (datosPago.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Configura tus datos de Pago Móvil en el perfil antes de postularte a este pedido.' });
      }
    }
    const saldoBilletera = await client.query(
      `SELECT COALESCE(b.saldo_usd, 0) AS saldo_usd, c.limite_deuda_usd
       FROM configuracion_billetera c
       LEFT JOIN billeteras_repartidor b ON b.repartidor_id = $1
       WHERE c.id = 1`,
      [authUser.id]
    );
    if (Number(saldoBilletera.rows[0]?.saldo_usd ?? 0)
      <= -Number(saldoBilletera.rows[0]?.limite_deuda_usd ?? 5)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Alcanzaste el límite de deuda de tu billetera. Recárgala para volver a trabajar.' });
    }
    if (!repartidor.rows[0].vehiculo || !repartidor.rows[0].placa) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Completa el tipo de vehículo y la placa en tu perfil antes de postularte.' });
    }

    const existe = await client.query(
      'SELECT id FROM postulaciones WHERE pedido_id = $1 AND repartidor_id = $2',
      [id, authUser.id]
    );
    if (existe.rows.length > 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Ya te postulaste a este pedido.' });
    }

    const nueva = await client.query(
      `INSERT INTO postulaciones (
         pedido_id, repartidor_id, repartidor_nombre, vehiculo, placa, vehiculo_foto,
         calificacion, pasajeros_max, peso_maximo_kg, estado
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'pendiente') RETURNING *`,
      [
        id, authUser.id, repartidor.rows[0].nombre, repartidor.rows[0].vehiculo,
        repartidor.rows[0].placa, repartidor.rows[0].vehiculo_foto || '',
        repartidor.rows[0].calificacion || 5.0,
        repartidor.rows[0].pasajeros_max,
        repartidor.rows[0].peso_maximo_kg
      ]
    );

    await client.query("UPDATE pedidos SET estado = 'postulado' WHERE id = $1 AND estado = 'pendiente'", [id]);
    await registrarActividad(
      client,
      authUser.id,
      authUser.rol,
      'repartidor_postulado',
      `Se postuló al pedido ${codigoPedido(id)}.`,
      id
    );
    await client.query('COMMIT');
    res.json({ mensaje: 'Postulación enviada', postulacion: nueva.rows[0] });
  } catch (error) {
    console.error('Error al postularse:', error);
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      console.error('Error al revertir la postulación:', rollbackError);
    }
    res.status(500).json({ error: 'Error al postularse' });
  } finally {
    client.release();
  }
});

// Cancelar postulación individual del repartidor
router.delete('/:id/postular/:repartidor_id', requireRole('repartidor'), async (req: Request, res: Response): Promise<any> => {
  const authUser = req.authUser;
  const id = getOrderId(req.params.id);
  const repartidorId = getOrderId(req.params.repartidor_id);
  if (!authUser) return res.status(401).json({ error: 'Sesión inválida.' });
  if (!id || repartidorId !== authUser.id) return res.status(403).json({ error: 'No tienes permiso para cancelar esta postulación.' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const pedido = await client.query(
      'SELECT estado, tipo_servicio, tarifa, origen_texto, destino_texto FROM pedidos WHERE id = $1 FOR UPDATE',
      [id]
    );
    if (pedido.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Pedido no encontrado.' });
    }

    const eliminada = await client.query(
      "DELETE FROM postulaciones WHERE pedido_id = $1 AND repartidor_id = $2 AND estado = 'pendiente' RETURNING id",
      [id, authUser.id]
    );
    if (eliminada.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'La postulación ya no está activa.' });
    }
    await registrarActividad(
      client,
      authUser.id,
      authUser.rol,
      'postulacion_cancelada',
      `Canceló su postulación al pedido ${codigoPedido(id)} (${pedido.rows[0].tipo_servicio}, $${pedido.rows[0].tarifa}). ${pedido.rows[0].origen_texto} → ${pedido.rows[0].destino_texto}.`,
      id
    );

    const restantes = await client.query(
      "SELECT id FROM postulaciones WHERE pedido_id = $1 AND estado = 'pendiente'",
      [id]
    );
    if (restantes.rows.length === 0) {
      await client.query(
        "UPDATE pedidos SET estado = 'pendiente', publicado_en = CURRENT_TIMESTAMP WHERE id = $1 AND estado = 'postulado'",
        [id]
      );
    }

    await client.query('COMMIT');
    res.json({ mensaje: 'Postulación cancelada' });
  } catch (error) {
    console.error('Error al cancelar postulación:', error);
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      console.error('Error al revertir la cancelación de postulación:', rollbackError);
    }
    res.status(500).json({ error: 'Error al cancelar postulación' });
  } finally {
    client.release();
  }
});

router.put('/:id/aceptar-postulacion', requireRole('cliente'), async (req: Request, res: Response): Promise<any> => {
  const authUser = req.authUser;
  const id = getOrderId(req.params.id);
  const repartidorId = getOrderId(req.body?.repartidor_id);
  if (!authUser) return res.status(401).json({ error: 'Sesión inválida.' });
  if (!id || !repartidorId) return res.status(400).json({ error: 'Pedido o repartidor inválido.' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await tablasPedidosListas;
    await asegurarTablasBilletera();
    const pedido = await client.query(
      'SELECT estado, metodo_pago FROM pedidos WHERE id = $1 AND cliente_id = $2 FOR UPDATE',
      [id, authUser.id]
    );
    if (pedido.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Pedido no encontrado.' });
    }
    if (pedido.rows[0].estado !== 'postulado') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'El pedido ya no está esperando una selección.' });
    }
    await client.query(
      `INSERT INTO billeteras_repartidor (repartidor_id) VALUES ($1)
       ON CONFLICT (repartidor_id) DO NOTHING`,
      [repartidorId]
    );
    const saldo = await client.query(
      'SELECT saldo_usd FROM billeteras_repartidor WHERE repartidor_id = $1 FOR UPDATE',
      [repartidorId]
    );
    const limite = await client.query(
      'SELECT limite_deuda_usd FROM configuracion_billetera WHERE id = 1 FOR SHARE'
    );
    if (Number(saldo.rows[0]?.saldo_usd ?? 0)
      <= -Number(limite.rows[0]?.limite_deuda_usd ?? 5)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Este repartidor alcanzó el límite de deuda y debe recargar antes de recibir trabajos.' });
    }

    const postulacion = await client.query(
      `SELECT repartidor_id, repartidor_nombre, vehiculo, placa, vehiculo_foto, calificacion
       FROM postulaciones
       WHERE pedido_id = $1 AND repartidor_id = $2 AND estado = 'pendiente'`,
      [id, repartidorId]
    );
    if (postulacion.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'La postulación ya no está disponible.' });
    }
    const elegido = postulacion.rows[0];
    let datosPagoMovil: Record<string, string> | null = null;
    if (pedido.rows[0].metodo_pago === 'pago_movil_repartidor') {
      const datosPago = await client.query(
        `SELECT banco, telefono, cedula, titular
         FROM perfiles_pago_movil_repartidor
         WHERE repartidor_id = $1 AND banco <> '' AND telefono <> ''
           AND cedula <> '' AND titular <> ''
         FOR SHARE`,
        [repartidorId]
      );
      if (datosPago.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Este repartidor ya no tiene Pago Móvil configurado. Elige otra postulación.' });
      }
      datosPagoMovil = datosPago.rows[0];
    }

    await client.query("UPDATE postulaciones SET estado = 'aceptado' WHERE pedido_id = $1 AND repartidor_id = $2", [id, repartidorId]);
    await client.query("UPDATE postulaciones SET estado = 'rechazado' WHERE pedido_id = $1 AND repartidor_id != $2", [id, repartidorId]);

    const pedidoActualizado = await client.query(
      `UPDATE pedidos
       SET estado = 'aceptado', repartidor_id = $1, repartidor_nombre = $2,
           repartidor_vehiculo = $3, repartidor_placa = $4,
           repartidor_vehiculo_foto = $5, repartidor_calificacion = $6,
           repartidor_pago_banco = $7, repartidor_pago_telefono = $8,
           repartidor_pago_cedula = $9, repartidor_pago_titular = $10
       WHERE id = $11 AND cliente_id = $12 RETURNING *`,
      [
        elegido.repartidor_id, elegido.repartidor_nombre, elegido.vehiculo, elegido.placa,
        elegido.vehiculo_foto, elegido.calificacion,
        datosPagoMovil?.banco ?? null, datosPagoMovil?.telefono ?? null,
        datosPagoMovil?.cedula ?? null, datosPagoMovil?.titular ?? null, id, authUser.id
      ]
    );
    const pedidoPublico = sanitizarPedidoParaUsuario(pedidoActualizado.rows[0]);
    await registrarActividad(
      client,
      authUser.id,
      authUser.rol,
      'repartidor_asignado',
      `Seleccionó a ${elegido.repartidor_nombre} para el pedido ${codigoPedido(id)}. ${pedidoActualizado.rows[0].tipo_servicio} por $${pedidoActualizado.rows[0].tarifa}. ${pedidoActualizado.rows[0].origen_texto} → ${pedidoActualizado.rows[0].destino_texto}.`,
      id
    );

    await client.query('COMMIT');
    void notifyDriverOfUpdate(
      elegido.repartidor_id,
      id,
      '¡Te eligieron para el trabajo!',
      'Abre Llévalo para revisar los datos del servicio y comenzar.'
    ).catch(error => {
      console.error('No se pudo notificar al repartidor seleccionado:', error);
    });
    res.json({ mensaje: 'Repartidor seleccionado', pedido: pedidoPublico });
  } catch (error) {
    console.error('Error al aceptar postulación:', error);
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      console.error('Error al revertir la aceptación:', rollbackError);
    }
    res.status(500).json({ error: 'Error al aceptar' });
  } finally {
    client.release();
  }
});

// Actualizar ubicación GPS en tiempo real del repartidor
router.put('/:id/ubicacion-repartidor', requireRole('repartidor'), async (req: Request, res: Response): Promise<any> => {
  const authUser = req.authUser;
  const id = getOrderId(req.params.id);
  const { lat, lon } = req.body ?? {};
  const latitude = Number(lat);
  const longitude = Number(lon);
  if (!authUser) return res.status(401).json({ error: 'Sesión inválida.' });
  if (!id || !Number.isFinite(latitude) || latitude < -90 || latitude > 90
    || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return res.status(400).json({ error: 'La ubicación no es válida.' });
  }

  try {
    const result = await pool.query(
      `UPDATE pedidos SET repartidor_lat = $1, repartidor_lon = $2
       WHERE id = $3 AND repartidor_id = $4 AND estado IN ('aceptado', 'entregado_repartidor')`,
      [latitude, longitude, id, authUser.id]
    );
    if (result.rowCount === 0) return res.status(404).json({ error: 'No tienes una entrega activa con ese pedido.' });
    res.json({ mensaje: 'Ubicación actualizada' });
  } catch (error) {
    console.error('Error al actualizar ubicación:', error);
    res.status(500).json({ error: 'Error al actualizar ubicación' });
  }
});

router.put('/:id/ubicacion-cliente', requireRole('cliente'), async (req: Request, res: Response): Promise<any> => {
  const authUser = req.authUser;
  const id = getOrderId(req.params.id);
  const { lat, lon } = req.body ?? {};
  const latitude = Number(lat);
  const longitude = Number(lon);
  if (!authUser) return res.status(401).json({ error: 'Sesión inválida.' });
  if (!id || !Number.isFinite(latitude) || latitude < -90 || latitude > 90
    || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return res.status(400).json({ error: 'La ubicación no es válida.' });
  }

  try {
    const result = await pool.query(
      `UPDATE pedidos SET cliente_lat = $1, cliente_lon = $2
       WHERE id = $3 AND cliente_id = $4 AND estado IN ('aceptado', 'entregado_repartidor')`,
      [latitude, longitude, id, authUser.id]
    );
    if (result.rowCount === 0) return res.status(404).json({ error: 'No tienes una entrega activa con ese pedido.' });
    res.json({ mensaje: 'Ubicación actualizada' });
  } catch (error) {
    console.error('Error al actualizar ubicación del cliente:', error);
    res.status(500).json({ error: 'Error al actualizar ubicación' });
  }
});

router.post('/:id/chat', async (req: Request, res: Response): Promise<any> => {
  const authUser = req.authUser;
  const id = getOrderId(req.params.id);
  const mensaje = req.body?.mensaje;
  if (!authUser) return res.status(401).json({ error: 'Sesión inválida.' });
  if (!id || typeof mensaje !== 'string' || !mensaje.trim() || mensaje.length > 2000) {
    return res.status(400).json({ error: 'El mensaje no es válido.' });
  }

  try {
    const order = await pool.query(
      `SELECT id FROM pedidos
       WHERE id = $1 AND (cliente_id = $2 OR repartidor_id = $2)
         AND estado IN ('aceptado', 'entregado_repartidor')`,
      [id, authUser.id]
    );
    if (order.rows.length === 0) return res.status(404).json({ error: 'No tienes acceso al chat de este pedido.' });

    const sender = await pool.query('SELECT nombre FROM usuarios WHERE id = $1', [authUser.id]);
    if (sender.rows.length === 0) return res.status(401).json({ error: 'La cuenta ya no está disponible.' });

    const nuevoMsg = await pool.query(
      `INSERT INTO chat_mensajes (pedido_id, remitente_id, remitente_nombre, mensaje)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [id, authUser.id, sender.rows[0].nombre, mensaje.trim()]
    );
    res.json(nuevoMsg.rows[0]);
  } catch (error) {
    console.error('Error en chat:', error);
    res.status(500).json({ error: 'Error chat' });
  }
});

router.post('/:id/chat/media', parseChatMediaBody, async (req: Request, res: Response): Promise<any> => {
  const authUser = req.authUser;
  const id = getOrderId(req.params.id);
  const tipo = req.query.tipo;
  const mime = (req.get('content-type') || '').split(';', 1)[0].trim().toLowerCase();
  const caption = typeof req.query.caption === 'string' ? req.query.caption.trim().slice(0, 500) : '';
  const rawName = typeof req.query.nombre === 'string' ? req.query.nombre : '';
  const nombre = rawName.replace(/[\\/\u0000-\u001f]/g, '').slice(0, 120);
  const tiposMime: Record<string, string[]> = {
    imagen: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'],
    audio: ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/wav', 'audio/aac']
  };
  if (!authUser) return res.status(401).json({ error: 'Sesión inválida.' });
  if (!id || (tipo !== 'imagen' && tipo !== 'audio') || !tiposMime[tipo].includes(mime)) {
    return res.status(400).json({ error: 'El tipo de archivo no es válido.' });
  }
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
    return res.status(400).json({ error: 'El archivo está vacío o no se pudo leer.' });
  }
  if (req.body.length > MAX_CHAT_MEDIA_BYTES) {
    return res.status(413).json({ error: 'El archivo supera el límite de 10 MB.' });
  }

  try {
    await tablasPedidosListas;
    const order = await pool.query(
      `SELECT id FROM pedidos
       WHERE id = $1 AND (cliente_id = $2 OR repartidor_id = $2)
         AND estado IN ('aceptado', 'entregado_repartidor')`,
      [id, authUser.id]
    );
    if (order.rows.length === 0) return res.status(404).json({ error: 'No tienes acceso al chat de este pedido.' });
    const sender = await pool.query('SELECT nombre FROM usuarios WHERE id = $1', [authUser.id]);
    if (sender.rows.length === 0) return res.status(401).json({ error: 'La cuenta ya no está disponible.' });
    const mediaComprimida = await gzipAsync(req.body);
    const nuevoMensaje = await pool.query(
      `INSERT INTO chat_mensajes
       (pedido_id, remitente_id, remitente_nombre, mensaje, tipo, media_mime, media_nombre, media_comprimida, media_bytes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id, pedido_id, remitente_id, remitente_nombre, mensaje, tipo, media_mime, media_nombre, media_bytes, creado_en`,
      [id, authUser.id, sender.rows[0].nombre, caption, tipo, mime, nombre || null, mediaComprimida, req.body.length]
    );
    res.status(201).json(nuevoMensaje.rows[0]);
  } catch (error) {
    console.error('Error al enviar archivo de chat:', error);
    res.status(500).json({ error: 'No se pudo enviar el archivo.' });
  }
});

router.get('/:id/chat/media/:mensajeId', async (req: Request, res: Response): Promise<any> => {
  const authUser = req.authUser;
  const id = getOrderId(req.params.id);
  const mensajeId = getOrderId(req.params.mensajeId);
  if (!authUser) return res.status(401).json({ error: 'Sesión inválida.' });
  if (!id || !mensajeId) return res.status(400).json({ error: 'El archivo indicado no es válido.' });

  try {
    await tablasPedidosListas;
    const result = await pool.query(
      `SELECT cm.media_comprimida, cm.media_mime
       FROM chat_mensajes cm
       JOIN pedidos pe ON pe.id = cm.pedido_id
       WHERE cm.id = $1 AND cm.pedido_id = $2
         AND cm.media_comprimida IS NOT NULL
         AND (pe.cliente_id = $3 OR pe.repartidor_id = $3)
         AND (pe.estado <> 'completado' OR pe.completado_en > CURRENT_TIMESTAMP - INTERVAL '7 days')`,
      [mensajeId, id, authUser.id]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'El archivo no existe o ya expiró.' });
    const media = await gunzipAsync(result.rows[0].media_comprimida as Buffer);
    res.setHeader('Content-Type', result.rows[0].media_mime);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(media);
  } catch (error) {
    console.error('Error al descargar archivo de chat:', error);
    res.status(500).json({ error: 'No se pudo cargar el archivo.' });
  }
});

router.put('/:id/estado', async (req: Request, res: Response): Promise<any> => {
  const authUser = req.authUser;
  const id = getOrderId(req.params.id);
  const nuevoEstado = req.body?.nuevo_estado;
  if (!authUser) return res.status(401).json({ error: 'Sesión inválida.' });
  if (!id || !['cancelado', 'entregado_repartidor', 'llego_punto_b', 'confirmar_punto_a', 'completado'].includes(nuevoEstado)) {
    return res.status(400).json({ error: 'El estado solicitado no es válido.' });
  }
  if (nuevoEstado === 'cancelado' && authUser.rol === 'cliente') {
    let client: PoolClient | null = null;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      const cancelable = await client.query(
        `SELECT id, metodo_pago, estado_pago, tipo_servicio, tarifa, origen_texto, destino_texto FROM pedidos
         WHERE id = $1 AND cliente_id = $2
           AND (estado IN ('pendiente', 'postulado')
                OR (tipo_servicio = 'viajes' AND estado = 'aceptado'))
         FOR UPDATE`,
        [id, authUser.id]
      );
      if (cancelable.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'El pedido no existe o ya no se puede cancelar.' });
      }

      const nuevoEstadoPago = estadoPagoAlCancelar(
        cancelable.rows[0].metodo_pago,
        cancelable.rows[0].estado_pago
      );
      const cancelado = await client.query(
        `UPDATE pedidos SET estado = 'cancelado', estado_pago = $3, motivo_cancelacion = 'cliente_cancelado'
         WHERE id = $1 AND cliente_id = $2
         RETURNING *`,
        [id, authUser.id, nuevoEstadoPago]
      );
      await liberarReservaCampana(client, id);
      await client.query(
        "UPDATE postulaciones SET estado = 'rechazado' WHERE pedido_id = $1 AND estado IN ('pendiente', 'aceptado')",
        [id]
      );
      if (cancelado.rows[0].metodo_pago === 'saldo_corporativo' && cancelado.rows[0].estado_pago === 'reembolsado') {
        const saldo = await client.query(
          `INSERT INTO saldos_corporativos (cliente_id, saldo)
           VALUES ($1, $2)
           ON CONFLICT (cliente_id) DO UPDATE
             SET saldo = saldos_corporativos.saldo + EXCLUDED.saldo
           RETURNING saldo`,
          [authUser.id, Number(cancelado.rows[0].tarifa)]
        );
        await client.query(
          `INSERT INTO movimientos_saldo
           (cliente_id, monto, saldo_resultante, tipo, pedido_id, nota)
           VALUES ($1, $2, $3, 'reembolso', $4, $5)`,
          [authUser.id, Number(cancelado.rows[0].tarifa), saldo.rows[0].saldo, id, `Reembolso de pedido ${id}`]
        );
      }
      if (['reembolso_pendiente', 'reembolsado'].includes(cancelado.rows[0].estado_pago)) {
        await client.query(
          `INSERT INTO historial_pagos
           (pedido_id, actor_id, actor_rol, accion, metodo_pago, estado_pago, monto, referencia_pago, detalle)
           VALUES ($1, $2, 'cliente', $3, $4, $5, $6, $7, $8)`,
          [
            id, authUser.id,
            cancelado.rows[0].estado_pago === 'reembolsado' ? 'saldo_reembolsado' : 'reembolso_solicitado',
            cancelado.rows[0].metodo_pago, cancelado.rows[0].estado_pago,
            cancelado.rows[0].tarifa, cancelado.rows[0].referencia_pago,
            cancelado.rows[0].estado_pago === 'reembolsado'
              ? 'El saldo anterior quedó registrado para conciliación manual al cancelar el pedido.'
              : 'El cliente canceló el pedido y solicitó verificar el pago para procesar el reembolso.'
          ]
        );
      }
      await registrarActividad(
        client,
        authUser.id,
        authUser.rol,
        'pedido_cancelado_cliente',
        `Canceló el pedido ${codigoPedido(id)} (${cancelado.rows[0].tipo_servicio}) por $${cancelado.rows[0].tarifa}, pagado con ${cancelado.rows[0].metodo_pago}. ${cancelado.rows[0].origen_texto} → ${cancelado.rows[0].destino_texto}.`,
        id
      );
      await actualizarCalificacionPersistida(client, authUser.id);
      await client.query('COMMIT');
      const estadoPagoFinal = cancelado.rows[0].estado_pago;
      const pagoMovilDirectoRecibido = cancelado.rows[0].metodo_pago === 'pago_movil_repartidor'
        && estadoPagoFinal === 'pagado';
      const mensaje = estadoPagoFinal === 'reembolso_pendiente'
        ? 'Pedido cancelado. El administrador debe verificar el pago y procesar el reembolso.'
        : estadoPagoFinal === 'reembolsado'
          ? 'Pedido cancelado. El saldo de este pedido anterior quedó registrado para conciliación manual.'
          : pagoMovilDirectoRecibido
            ? 'Pedido cancelado. Coordina directamente con el repartidor cualquier devolución del Pago Móvil.'
            : 'Pedido cancelado.';
      return res.json({ mensaje, pedido: sanitizarPedidoParaUsuario(cancelado.rows[0]) });
    } catch (error) {
      console.error('Error al cancelar pedido:', error);
      try {
        if (client) await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Error al revertir la cancelación del pedido:', rollbackError);
      }
      return res.status(500).json({ error: 'Error al cancelar el pedido.' });
    } finally {
      client?.release();
    }
  }

  if (nuevoEstado === 'cancelado' && authUser.rol === 'repartidor') {
    let client: PoolClient | null = null;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      const actual = await client.query(
        `SELECT * FROM pedidos
         WHERE id = $1 AND repartidor_id = $2 AND estado = 'aceptado'
         FOR UPDATE`,
        [id, authUser.id]
      );
      if (actual.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'El pedido no existe o ya no se puede cancelar como repartidor.' });
      }

      const pedido = actual.rows[0];
      const nuevoEstadoPago = estadoPagoAlCancelar(pedido.metodo_pago, pedido.estado_pago);
      const cancelado = await client.query(
        `UPDATE pedidos
         SET estado = 'cancelado', estado_pago = $2, motivo_cancelacion = 'repartidor_cancelado'
         WHERE id = $1
         RETURNING *`,
        [id, nuevoEstadoPago]
      );
      await liberarReservaCampana(client, id);
      await client.query(
        "UPDATE postulaciones SET estado = 'rechazado' WHERE pedido_id = $1 AND estado IN ('pendiente', 'aceptado')",
        [id]
      );
      if (pedido.metodo_pago === 'saldo_corporativo' && nuevoEstadoPago === 'reembolsado') {
        const saldo = await client.query(
          `INSERT INTO saldos_corporativos (cliente_id, saldo)
           VALUES ($1, $2)
           ON CONFLICT (cliente_id) DO UPDATE
             SET saldo = saldos_corporativos.saldo + EXCLUDED.saldo
           RETURNING saldo`,
          [pedido.cliente_id, Number(pedido.tarifa)]
        );
        await client.query(
          `INSERT INTO movimientos_saldo
           (cliente_id, monto, saldo_resultante, tipo, pedido_id, nota)
           VALUES ($1, $2, $3, 'reembolso', $4, $5)`,
          [pedido.cliente_id, Number(pedido.tarifa), saldo.rows[0].saldo, id, `Reembolso por cancelación del repartidor del pedido ${id}`]
        );
      }
      if (['reembolso_pendiente', 'reembolsado'].includes(nuevoEstadoPago)) {
        await client.query(
          `INSERT INTO historial_pagos
           (pedido_id, actor_id, actor_rol, accion, metodo_pago, estado_pago, monto, referencia_pago, detalle)
           VALUES ($1, $2, 'repartidor', $3, $4, $5, $6, $7, $8)`,
          [
            id, authUser.id,
            nuevoEstadoPago === 'reembolsado' ? 'saldo_reembolsado' : 'reembolso_solicitado',
            pedido.metodo_pago, nuevoEstadoPago, pedido.tarifa, pedido.referencia_pago,
            nuevoEstadoPago === 'reembolsado'
              ? 'El saldo de este pedido anterior quedó registrado para conciliación manual tras la cancelación.'
              : 'El repartidor canceló antes de iniciar; el pago móvil quedó pendiente de reembolso.'
          ]
        );
      }
      await registrarActividad(
        client,
        authUser.id,
        authUser.rol,
        'pedido_cancelado_repartidor',
        `Canceló el pedido ${codigoPedido(id)} antes de iniciar (${pedido.tipo_servicio}) por $${pedido.tarifa}, pagado con ${pedido.metodo_pago}. ${pedido.origen_texto} → ${pedido.destino_texto}.`,
        id
      );
      await actualizarCalificacionPersistida(client, authUser.id);
      await client.query('COMMIT');
      const mensaje = pedido.metodo_pago === 'pago_movil_repartidor' && pedido.estado_pago === 'pagado'
        ? 'Trabajo cancelado. Coordina directamente con el cliente cualquier devolución del Pago Móvil.'
        : 'Trabajo cancelado. El cliente puede crear una nueva solicitud.';
      return res.json({
        mensaje,
        pedido: sanitizarPedidoParaUsuario(cancelado.rows[0])
      });
    } catch (error) {
      console.error('Error al cancelar el trabajo como repartidor:', error);
      try {
        if (client) await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Error al revertir la cancelación del trabajo:', rollbackError);
      }
      return res.status(500).json({ error: 'No se pudo cancelar el trabajo.' });
    } finally {
      client?.release();
    }
  }

  if (nuevoEstado === 'entregado_repartidor' && authUser.rol === 'repartidor') {
    let client: PoolClient | null = null;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      await tablasPedidosListas;
      const actual = await client.query(
        `SELECT tipo_servicio, metodo_pago, estado_pago, tarifa FROM pedidos
         WHERE id = $1 AND repartidor_id = $2 AND estado = 'aceptado'
         FOR UPDATE`,
        [id, authUser.id]
      );
      if (actual.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'El pedido no existe o no admite ese cambio de estado.' });
      }

      const pedido = actual.rows[0];
      const pagoDirecto = metodoPagoDirectoRepartidor(pedido.metodo_pago);
      if (!pagoDirecto && pedido.metodo_pago !== 'no_aplica' && pedido.estado_pago !== 'pagado') {
        await client.query('ROLLBACK');
        return res.status(409).json({
          error: 'El pago debe estar verificado antes de iniciar el servicio.'
        });
      }
      const estadoPagoIniciado = estadoPagoAlIniciarServicio(pedido.metodo_pago, pedido.estado_pago);

      const update = await client.query(
        `UPDATE pedidos
         SET estado = 'entregado_repartidor',
             iniciado_en = COALESCE(iniciado_en, CURRENT_TIMESTAMP),
             repartidor_llego_punto_a_en = CURRENT_TIMESTAMP,
             estado_pago = $3,
             pago_confirmado_por = CASE WHEN $4 THEN $1 ELSE pago_confirmado_por END,
             pago_confirmado_en = CASE WHEN $4 THEN CURRENT_TIMESTAMP ELSE pago_confirmado_en END
         WHERE id = $2 AND repartidor_id = $1 AND estado = 'aceptado'
         RETURNING *`,
        [authUser.id, id, estadoPagoIniciado, pagoDirecto]
      );
      if (pagoDirecto && pedido.estado_pago !== 'pagado') {
        const accionPago = pedido.metodo_pago === 'efectivo' ? 'efectivo_recibido' : 'pago_directo_confirmado';
        const detallePago = pedido.metodo_pago === 'efectivo'
          ? 'El repartidor confirmó la recepción del efectivo al iniciar el servicio.'
          : 'El repartidor confirmó la recepción del Pago Móvil directo al iniciar el servicio.';
        await client.query(
          `INSERT INTO historial_pagos
           (pedido_id, actor_id, actor_rol, accion, metodo_pago, estado_pago, monto, detalle)
           VALUES ($1, $2, 'repartidor', $3, $4, 'pagado', $5, $6)`,
          [id, authUser.id, accionPago, pedido.metodo_pago, pedido.tarifa, detallePago]
        );
      }
      await registrarActividad(
        client,
        authUser.id,
        authUser.rol,
        'llegada_punto_a_repartidor',
        `Confirmó su llegada al punto A del pedido ${codigoPedido(id)} (${update.rows[0].tipo_servicio}).`,
        id
      );
      await client.query('COMMIT');
      return res.json({ mensaje: 'Estado actualizado', pedido: sanitizarPedidoParaUsuario(update.rows[0]) });
    } catch (error) {
      console.error('Error al iniciar el viaje:', error);
      try {
        if (client) await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Error al revertir el inicio del viaje:', rollbackError);
      }
      return res.status(500).json({ error: 'No se pudo iniciar el viaje.' });
    } finally {
      client?.release();
    }
  }

  if (nuevoEstado === 'confirmar_punto_a' && authUser.rol === 'cliente') {
    let client: PoolClient | null = null;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      await tablasPedidosListas;
      const resultado = await client.query(
        `UPDATE pedidos SET cliente_confirmo_punto_a_en = CURRENT_TIMESTAMP
         WHERE id = $1 AND estado = 'entregado_repartidor'
           AND cliente_id = $2
           AND repartidor_llego_punto_a_en IS NOT NULL
           AND cliente_confirmo_punto_a_en IS NULL
         RETURNING *`,
        [id, authUser.id]
      );
      if (resultado.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'El repartidor todavía no confirmó su llegada al punto A o ya confirmaste este punto.' });
      }
      const pedido = resultado.rows[0];
      await registrarActividad(
        client,
        authUser.id,
        authUser.rol,
        'llegada_punto_a_cliente_confirmada',
        `Confirmó la llegada del repartidor al punto A del pedido ${codigoPedido(id)}.`,
        id
      );
      await client.query('COMMIT');
      return res.json({ mensaje: 'Punto A confirmado.', pedido: sanitizarPedidoParaUsuario(pedido) });
    } catch (error) {
      console.error('Error al confirmar el punto A:', error);
      try {
        await client?.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Error al revertir la confirmación del punto A:', rollbackError);
      }
      return res.status(500).json({ error: 'No se pudo confirmar el punto A.' });
    } finally {
      client?.release();
    }
  }

  if (nuevoEstado === 'llego_punto_b' && authUser.rol === 'repartidor') {
    let client: PoolClient | null = null;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      await tablasPedidosListas;
      const resultado = await client.query(
        `UPDATE pedidos
         SET repartidor_llego_punto_b_en = CURRENT_TIMESTAMP
         WHERE id = $1 AND repartidor_id = $2 AND estado = 'entregado_repartidor'
           AND cliente_confirmo_punto_a_en IS NOT NULL
           AND repartidor_llego_punto_b_en IS NULL
         RETURNING *`,
        [id, authUser.id]
      );
      if (resultado.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'El cliente debe confirmar el inicio antes de que marques tu llegada al punto B.' });
      }
      const pedido = resultado.rows[0];
      await registrarActividad(
        client,
        authUser.id,
        authUser.rol,
        'llegada_punto_b_repartidor',
        `Confirmó su llegada al punto B del pedido ${codigoPedido(id)}.`,
        id
      );
      await client.query('COMMIT');
      return res.json({ mensaje: 'Punto B confirmado. Ya puedes finalizar el servicio.', pedido: sanitizarPedidoParaUsuario(pedido) });
    } catch (error) {
      console.error('Error al confirmar llegada al punto B:', error);
      try {
        await client?.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Error al revertir la llegada al punto B:', rollbackError);
      }
      return res.status(500).json({ error: 'No se pudo confirmar la llegada al punto B.' });
    } finally {
      client?.release();
    }
  }

  if (nuevoEstado === 'completado' && authUser.rol === 'repartidor') {
    let client: PoolClient | null = null;
    try {
      client = await pool.connect();
      await tablasPedidosListas;
      await asegurarTablasCampanasRepartidor();
      await client.query('BEGIN');
      await asegurarTablasBilletera();
      const resultado = await client.query(
        `SELECT * FROM pedidos
         WHERE id = $1 AND repartidor_id = $2 AND estado = 'entregado_repartidor'
           AND repartidor_llego_punto_b_en IS NOT NULL
         FOR UPDATE`,
        [id, authUser.id]
      );
      if (resultado.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Debes confirmar tu llegada al punto B antes de finalizar.' });
      }
      const pedido = resultado.rows[0] as PedidoFinalizacion;
      if (metodoPagoDirectoRepartidor(pedido.metodo_pago) && pedido.estado_pago !== 'pagado') {
        const pagoRegistrado = await client.query(
          `UPDATE pedidos
           SET estado_pago = 'pagado',
               pago_confirmado_por = $2,
               pago_confirmado_en = COALESCE(pago_confirmado_en, CURRENT_TIMESTAMP)
           WHERE id = $1 AND estado = 'entregado_repartidor'
           RETURNING estado_pago, pago_confirmado_por, pago_confirmado_en`,
          [id, authUser.id]
        );
        if (pagoRegistrado.rows.length === 0) {
          await client.query('ROLLBACK');
          return res.status(409).json({ error: 'No se pudo registrar el pago directo del servicio.' });
        }
        const accionPago = pedido.metodo_pago === 'efectivo' ? 'efectivo_recibido' : 'pago_directo_confirmado';
        const detallePago = pedido.metodo_pago === 'efectivo'
          ? 'El pago directo del servicio quedó registrado al finalizar.'
          : 'El Pago Móvil directo quedó registrado al finalizar.';
        await client.query(
          `INSERT INTO historial_pagos
           (pedido_id, actor_id, actor_rol, accion, metodo_pago, estado_pago, monto, detalle)
           VALUES ($1, $2, 'repartidor', $3, $4, 'pagado', $5, $6)`,
          [id, authUser.id, accionPago, pedido.metodo_pago, pedido.tarifa, detallePago]
        );
        Object.assign(pedido, pagoRegistrado.rows[0]);
      }
      const { pedidoFinalizado, saldoBilletera, comisionPagoDirecto } =
        await completarPedidoEnTransaccion(client, pedido);
      await registrarActividad(
        client,
        authUser.id,
        authUser.rol,
        'pedido_completado',
        `Repartidor finalizó el pedido ${codigoPedido(id)} (${pedido.tipo_servicio}).${comisionPagoDirecto > 0 ? ` Comisión de pago directo de $${comisionPagoDirecto.toFixed(2)} registrada; saldo del repartidor $${Number(saldoBilletera).toFixed(2)}.` : ''}`,
        id
      );
      await client.query('COMMIT');
      return res.json({ mensaje: 'Servicio finalizado por el repartidor.', pedido: sanitizarPedidoParaUsuario(pedidoFinalizado) });
    } catch (error) {
      console.error('Error al finalizar el servicio como repartidor:', error);
      try {
        await client?.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Error al revertir la finalización del servicio:', rollbackError);
      }
      return res.status(500).json({ error: 'No se pudo finalizar el servicio.' });
    } finally {
      client?.release();
    }
  }
  return res.status(403).json({ error: 'No tienes permiso para realizar este cambio de estado.' });
});

export default router;