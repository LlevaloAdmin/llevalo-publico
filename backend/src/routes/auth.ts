import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomUUID, timingSafeEqual } from 'crypto';
import dns from 'dns/promises';
import { pool } from '../db';
import { JWT_SECRET } from '../config';
import { requireAdmin, requireAuth } from '../middleware/auth';
import { adminActionRateLimit, emisionCorreoRateLimit, inicioSesionRateLimit, registroRateLimit, restablecimientoClaveRateLimit } from '../middleware/rateLimits';
import { asegurarTablasActividad, registrarActividad, registrarActividadDirecta } from '../utils/activity';
import { asegurarTablasCampanas } from '../utils/campaigns';
import { revocarSesionAutenticada, revocarTodasLasSesionesAutenticadas, guardarSesionAutenticada } from '../utils/authSessions';
import { JWT_AUDIENCE, JWT_ISSUER } from '../utils/authToken';
import { enviarAvisoRechazoPostulacion, enviarCodigoRestablecimiento, enviarInvitacionRepartidor, enviarVerificacionCorreo } from '../utils/email';
import {
  normalizarCedulaRegistro,
  normalizarTelefonoRegistro,
  validarCedulaRegistro,
  validarTelefonoRegistro
} from '../utils/registrationIdentity';
import {
  crearCodigoVerificacion,
  crearTokenSeguro,
  hashCodigoVerificacion,
  hashTokenSeguro
} from '../utils/secureTokens';
import { hasCurrentLegalConsent, LEGAL_DOCUMENTS_VERSION } from '../utils/legalConsent';

const router = Router();

interface UsuarioFila {
  id: number;
  nombre: string;
  email: string;
  telefono?: string | null;
  rol: 'cliente' | 'repartidor';
  cedula?: string | null;
  foto?: string | null;
  vehiculo?: string | null;
  tipo_vehiculo?: 'moto' | 'carro' | null;
  placa?: string | null;
  vehiculo_foto?: string | null;
  pasajeros_max_carro?: number | string | null;
  peso_maximo_moto_kg?: number | string | null;
  peso_maximo_carro_kg?: number | string | null;
  calificacion?: number | string | null;
  es_admin?: boolean | null;
  correo_verificado?: boolean | null;
  telefono_verificado?: boolean | null;
}

const emitirTokenAcceso = async (
  id: number,
  rol: UsuarioFila['rol'],
  rolBase: UsuarioFila['rol'],
  esAdmin: boolean,
  sessionId: string = randomUUID()
) => {
  const token = jwt.sign(
    { id, rol, rol_base: rolBase, es_admin: esAdmin, jti: sessionId },
    JWT_SECRET,
    {
      algorithm: 'HS256',
      audience: JWT_AUDIENCE,
      expiresIn: 7 * 24 * 60 * 60,
      issuer: JWT_ISSUER
    }
  );
  const payload = jwt.decode(token);
  if (typeof payload === 'string' || !payload || typeof payload.exp !== 'number') {
    throw new Error('No se pudo determinar la expiración de la sesión.');
  }
  await guardarSesionAutenticada(sessionId, id, new Date(payload.exp * 1000));
  return token;
};

let profileColumnsReady: Promise<void> | null = null;
let onboardingTablesReady: Promise<void> | null = null;
let passwordResetTableReady: Promise<void> | null = null;
let onboardingCleanupDay = '';
let onboardingCleanupPromise: Promise<void> | null = null;

export const ensureProfileColumns = () => {
  if (!profileColumnsReady) {
    profileColumnsReady = pool.query(`
      ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS cedula VARCHAR(30);
      ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS foto TEXT;
      ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS vehiculo VARCHAR(100);
      ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS tipo_vehiculo VARCHAR(10) NOT NULL DEFAULT 'moto'
        CHECK (tipo_vehiculo IN ('moto', 'carro'));
      ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS placa VARCHAR(30);
      ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS vehiculo_foto TEXT;
      ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS pasajeros_max_carro SMALLINT
        CHECK (pasajeros_max_carro BETWEEN 1 AND 8);
      ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS peso_maximo_moto_kg NUMERIC(8,2)
        CHECK (peso_maximo_moto_kg > 0 AND peso_maximo_moto_kg <= 200);
      ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS peso_maximo_carro_kg NUMERIC(8,2)
        CHECK (peso_maximo_carro_kg > 0 AND peso_maximo_carro_kg <= 2000);
      ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS calificacion NUMERIC(3,2) DEFAULT 5.0;
      ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS es_admin BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS correo_verificado BOOLEAN NOT NULL DEFAULT TRUE;
      ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS telefono_verificado BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS correo_verificacion_creado_en TIMESTAMPTZ;
      ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS documentos_legales_version VARCHAR(40);
      ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS documentos_legales_aceptados_en TIMESTAMPTZ;
    `).then(() => undefined).catch((error) => {
      profileColumnsReady = null;
      console.error('Error preparando los datos de perfil:', error);
      throw error;
    });
  }
  return profileColumnsReady;
};

const ensurePasswordResetTable = () => {
  if (!passwordResetTableReady) {
    passwordResetTableReady = pool.query(`
      CREATE TABLE IF NOT EXISTS password_reset_tokens (
        id BIGSERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        code_hash CHAR(64) NOT NULL,
        reset_token_hash CHAR(64),
        expires_at TIMESTAMPTZ NOT NULL,
        reset_token_expires_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        used_at TIMESTAMPTZ,
        verified_at TIMESTAMPTZ,
        completed_at TIMESTAMPTZ,
        attempts SMALLINT NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5)
      );
      CREATE INDEX IF NOT EXISTS password_reset_tokens_user_created_idx
        ON password_reset_tokens (user_id, created_at DESC);
      CREATE UNIQUE INDEX IF NOT EXISTS password_reset_tokens_token_hash_idx
        ON password_reset_tokens (reset_token_hash) WHERE reset_token_hash IS NOT NULL;
    `).then(() => undefined).catch((error) => {
      passwordResetTableReady = null;
      console.error('Error preparando la recuperación de contraseña:', error);
      throw error;
    });
  }
  return passwordResetTableReady;
};

const ensureOnboardingTables = async () => {
  await ensureProfileColumns();
  if (!onboardingTablesReady) {
    onboardingTablesReady = pool.query(`
      CREATE TABLE IF NOT EXISTS postulaciones_repartidor (
        id SERIAL PRIMARY KEY,
        nombre VARCHAR(120) NOT NULL,
        email VARCHAR(254) NOT NULL,
        telefono VARCHAR(30) NOT NULL,
        cedula VARCHAR(30) NOT NULL,
        vehiculo VARCHAR(100) NOT NULL,
        tipo_vehiculo VARCHAR(10) NOT NULL DEFAULT 'moto'
          CHECK (tipo_vehiculo IN ('moto', 'carro')),
        placa VARCHAR(30) NOT NULL,
        estado VARCHAR(30) NOT NULL DEFAULT 'pendiente_correo'
          CHECK (estado IN ('pendiente_correo', 'pendiente_revision', 'aprobada', 'rechazada', 'cuenta_creada')),
        correo_verificado BOOLEAN NOT NULL DEFAULT FALSE,
        telefono_verificado BOOLEAN NOT NULL DEFAULT FALSE,
        creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        revisado_por INTEGER REFERENCES usuarios(id),
        revisado_en TIMESTAMPTZ,
        motivo_rechazo VARCHAR(500)
      );
      ALTER TABLE postulaciones_repartidor
        ADD COLUMN IF NOT EXISTS tipo_vehiculo VARCHAR(10) NOT NULL DEFAULT 'moto'
        CHECK (tipo_vehiculo IN ('moto', 'carro'));
      ALTER TABLE postulaciones_repartidor ADD COLUMN IF NOT EXISTS documentos_legales_version VARCHAR(40);
      ALTER TABLE postulaciones_repartidor ADD COLUMN IF NOT EXISTS documentos_legales_aceptados_en TIMESTAMPTZ;
      CREATE INDEX IF NOT EXISTS postulaciones_repartidor_email_idx
        ON postulaciones_repartidor (lower(email));
      CREATE INDEX IF NOT EXISTS postulaciones_repartidor_estado_idx
        ON postulaciones_repartidor (estado, creado_en);
      CREATE TABLE IF NOT EXISTS solicitudes_cambio_vehiculo (
        id SERIAL PRIMARY KEY,
        usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        tipo_vehiculo_actual VARCHAR(10) NOT NULL CHECK (tipo_vehiculo_actual IN ('moto', 'carro')),
        tipo_vehiculo_solicitado VARCHAR(10) NOT NULL CHECK (tipo_vehiculo_solicitado IN ('moto', 'carro')),
        vehiculo VARCHAR(100) NOT NULL,
        placa VARCHAR(30) NOT NULL,
        estado VARCHAR(20) NOT NULL DEFAULT 'pendiente'
          CHECK (estado IN ('pendiente', 'aprobada', 'rechazada')),
        creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        revisado_por INTEGER REFERENCES usuarios(id),
        revisado_en TIMESTAMPTZ,
        motivo_revision VARCHAR(500)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS solicitudes_cambio_vehiculo_pendiente_idx
        ON solicitudes_cambio_vehiculo (usuario_id) WHERE estado = 'pendiente';
      CREATE TABLE IF NOT EXISTS auth_action_tokens (
        id BIGSERIAL PRIMARY KEY,
        purpose VARCHAR(30) NOT NULL
          CHECK (purpose IN ('verificar_correo', 'activar_repartidor')),
        user_id INTEGER REFERENCES usuarios(id) ON DELETE CASCADE,
        application_id INTEGER REFERENCES postulaciones_repartidor(id) ON DELETE CASCADE,
        token_hash CHAR(64) NOT NULL UNIQUE,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        used_at TIMESTAMPTZ,
        attempts INTEGER NOT NULL DEFAULT 0,
        CHECK (
          (purpose = 'verificar_correo' AND ((user_id IS NOT NULL) <> (application_id IS NOT NULL)))
          OR (purpose = 'activar_repartidor' AND user_id IS NULL AND application_id IS NOT NULL)
        )
      );
      ALTER TABLE postulaciones_repartidor
        ADD COLUMN IF NOT EXISTS telefono_verificado BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE auth_action_tokens
        ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0;
      CREATE INDEX IF NOT EXISTS auth_action_tokens_user_idx
        ON auth_action_tokens (user_id, purpose, expires_at);
      CREATE INDEX IF NOT EXISTS auth_action_tokens_application_idx
        ON auth_action_tokens (application_id, purpose, expires_at);
    `).then(() => undefined).catch((error) => {
      onboardingTablesReady = null;
      console.error('Error preparando postulaciones y verificaciones de correo:', error);
      throw error;
    });
  }
  await onboardingTablesReady;
  const cleanupDay = new Date().toISOString().slice(0, 10);
  if (onboardingCleanupDay !== cleanupDay) {
    if (!onboardingCleanupPromise) {
      onboardingCleanupPromise = pool.query(`
        DELETE FROM postulaciones_repartidor
        WHERE (estado = 'rechazada' AND revisado_en < CURRENT_TIMESTAMP - INTERVAL '90 days')
           OR (estado = 'pendiente_correo' AND creado_en < CURRENT_TIMESTAMP - INTERVAL '30 days')
      `).then(() => {
        return pool.query(`
          DELETE FROM usuarios
          WHERE rol = 'cliente' AND correo_verificado = FALSE
            AND correo_verificacion_creado_en < CURRENT_TIMESTAMP - INTERVAL '30 days'
        `);
      }).then(() => {
        onboardingCleanupDay = cleanupDay;
      }).catch((error) => {
        console.error('Error aplicando retención de postulaciones antiguas:', error);
        throw error;
      });
    }
    try {
      await onboardingCleanupPromise;
    } finally {
      onboardingCleanupPromise = null;
    }
  }
};

const crearTokenAccion = async (
  client: import('pg').PoolClient,
  purpose: 'verificar_correo' | 'activar_repartidor',
  token: string,
  userId: number | null,
  applicationId: number | null,
  options: { expiresInMinutes?: number; tokenHash?: string } = {}
) => {
  await client.query(
    `UPDATE auth_action_tokens SET used_at = CURRENT_TIMESTAMP
     WHERE purpose = $1 AND used_at IS NULL
       AND (($2::integer IS NOT NULL AND user_id = $2) OR ($3::integer IS NOT NULL AND application_id = $3))`,
    [purpose, userId, applicationId]
  );
  await client.query(
    `INSERT INTO auth_action_tokens (purpose, user_id, application_id, token_hash, expires_at)
     VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP + ($5 * INTERVAL '1 minute'))`,
    [purpose, userId, applicationId, options.tokenHash || hashTokenSeguro(token), options.expiresInMinutes || 30]
  );
};

const usuarioPublico = (user: UsuarioFila) => ({
  id: user.id,
  nombre: user.nombre,
  email: user.email,
  telefono: user.telefono || '',
  rol: user.rol,
  cedula: user.cedula || '',
  foto: user.foto || '',
  vehiculo: user.vehiculo || '',
  tipo_vehiculo: user.tipo_vehiculo || 'moto',
  placa: user.placa || '',
  vehiculo_foto: user.vehiculo_foto || '',
  pasajeros_max_carro: user.pasajeros_max_carro == null ? null : Number(user.pasajeros_max_carro),
  peso_maximo_moto_kg: user.peso_maximo_moto_kg == null ? null : Number(user.peso_maximo_moto_kg),
  peso_maximo_carro_kg: user.peso_maximo_carro_kg == null ? null : Number(user.peso_maximo_carro_kg),
  calificacion: user.calificacion === null || user.calificacion === undefined
    ? undefined
    : Number(user.calificacion),
  es_admin: user.es_admin === true,
  correo_verificado: user.correo_verificado === true,
  telefono_verificado: user.telefono_verificado === true
});

const correoValido = (email: unknown): email is string =>
  typeof email === 'string' && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

const tipoVehiculoValido = (value: unknown): value is 'moto' | 'carro' =>
  value === 'moto' || value === 'carro';

const telefonoNormalizadoSql = (column: string) => {
  const digits = `regexp_replace(COALESCE(${column}, ''), '[^0-9]', '', 'g')`;
  const internationalDigits = `CASE WHEN left(${digits}, 2) = '00' THEN substring(${digits} from 3) ELSE ${digits} END`;
  return `CASE
    WHEN length(${internationalDigits}) = 12 AND left(${internationalDigits}, 2) = '58' THEN ${internationalDigits}
    WHEN length(${internationalDigits}) = 11 AND left(${internationalDigits}, 1) = '0' THEN '58' || substring(${internationalDigits} from 2)
    WHEN length(${internationalDigits}) = 10 THEN '58' || ${internationalDigits}
    ELSE ${internationalDigits}
  END`;
};

const cedulaNormalizadaSql = (column: string) =>
  `upper(regexp_replace(COALESCE(${column}, ''), '[^VE0-9]', '', 'g'))`;

const bloquearIdentificadores = async (
  client: import('pg').PoolClient,
  email: string,
  telefono: string,
  cedula: string
) => {
  const lockKeys = [
    `email:${email}`,
    `telefono:${normalizarTelefonoRegistro(telefono)}`,
    `cedula:${normalizarCedulaRegistro(cedula)}`
  ].sort();
  for (const key of lockKeys) {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1)::bigint)', [key]);
  }
};

const buscarIdentificadoresDuplicados = async (
  client: import('pg').PoolClient,
  email: string,
  telefono: string,
  cedula: string,
  excluirPostulacionId: number | null = null
) => {
  const phoneSql = telefonoNormalizadoSql('telefono');
  const cedulaSql = cedulaNormalizadaSql('cedula');
  const result = await client.query(
    `SELECT
       EXISTS (
         SELECT 1 FROM usuarios
         WHERE lower(btrim(email)) = $1 OR ${phoneSql} = $2 OR ${cedulaSql} = $3
       ) AS usuario,
       EXISTS (
         SELECT 1 FROM postulaciones_repartidor
         WHERE estado <> 'rechazada'
           AND ($4::integer IS NULL OR id <> $4)
           AND (lower(btrim(email)) = $1 OR ${phoneSql} = $2 OR ${cedulaSql} = $3)
       ) AS postulacion`,
    [email, normalizarTelefonoRegistro(telefono), normalizarCedulaRegistro(cedula), excluirPostulacionId]
  );
  return result.rows[0] as { usuario: boolean; postulacion: boolean };
};

const mensajeDuplicado = (tipo: 'usuario' | 'postulacion') =>
  tipo === 'usuario'
    ? 'El correo, teléfono o cédula ya está registrado en otra cuenta.'
    : 'El correo, teléfono o cédula ya está asociado a una postulación activa.';

const contrasenaValida = (password: unknown): password is string =>
  typeof password === 'string' && password.length >= 8 && password.length <= 128
  && /[A-Z]/.test(password) && /[a-z]/.test(password) && /\d/.test(password) && /[^A-Za-z0-9]/.test(password);

const validarDominioCorreo = async (email: string): Promise<boolean> => {
  const dominio = email.split('@')[1];
  try {
    const registros = await dns.resolveMx(dominio);
    return registros.length > 0;
  } catch {
    return false;
  }
};

router.post('/register', emisionCorreoRateLimit, async (req: Request, res: Response): Promise<any> => {
  const { nombre, email, telefono, cedula, password } = req.body ?? {};
  if (!hasCurrentLegalConsent(req.body)) {
    return res.status(400).json({ error: 'Debes leer y aceptar los Términos y Condiciones y la Política de Privacidad vigentes.' });
  }
  if (typeof nombre !== 'string' || !nombre.trim() || nombre.trim().length > 120
    || !correoValido(email) || !validarTelefonoRegistro(telefono)
    || !validarCedulaRegistro(cedula) || !contrasenaValida(password)
    || (req.body?.rol !== undefined && req.body.rol !== 'cliente')) {
    return res.status(400).json({ error: 'Revisa el nombre, correo, teléfono, cédula y contraseña. El registro directo es solo para clientes.' });
  }

  const emailNormalizado = email.trim().toLowerCase();
  const cedulaNormalizada = `${cedula.trim()[0].toUpperCase()}-${cedula.trim().slice(2)}`;
  if (!await validarDominioCorreo(emailNormalizado)) {
    return res.status(400).json({ error: 'El dominio de este correo no parece poder recibir mensajes.' });
  }

  const client = await pool.connect();
  let userId = 0;
  try {
    await ensureOnboardingTables();
    await asegurarTablasCampanas();
    const passwordHash = await bcrypt.hash(password, 10);

    await client.query('BEGIN');
    await bloquearIdentificadores(client, emailNormalizado, telefono, cedulaNormalizada);
    const duplicados = await buscarIdentificadoresDuplicados(client, emailNormalizado, telefono, cedulaNormalizada);
    if (duplicados.usuario) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: mensajeDuplicado('usuario') });
    }
    if (duplicados.postulacion) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: mensajeDuplicado('postulacion') });
    }

    const inserted = await client.query(
      `INSERT INTO usuarios
       (nombre, email, telefono, password_hash, rol, cedula, correo_verificado, telefono_verificado,
        correo_verificacion_creado_en, cuenta_creada_en, documentos_legales_version, documentos_legales_aceptados_en)
       VALUES ($1, $2, $3, $4, 'cliente', $5, FALSE, FALSE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, $6, CURRENT_TIMESTAMP)
       RETURNING id`,
      [nombre.trim(), emailNormalizado, telefono.trim(), passwordHash, cedulaNormalizada, LEGAL_DOCUMENTS_VERSION]
    );
    userId = Number(inserted.rows[0].id);
    const codigoCorreo = crearCodigoVerificacion();
    await crearTokenAccion(client, 'verificar_correo', codigoCorreo, userId, null, {
      expiresInMinutes: 10,
      tokenHash: hashCodigoVerificacion(codigoCorreo, JWT_SECRET)
    });
    await client.query('COMMIT');

    try {
      await enviarVerificacionCorreo(emailNormalizado, codigoCorreo);
    } catch (error) {
      console.error('No se pudo enviar el correo de verificación del cliente:', error);
      return res.status(502).json({
        error: 'La cuenta quedó pendiente, pero no se pudo enviar el correo. Usa “Reenviar correo” para intentarlo de nuevo.',
        verificacion_pendiente: true,
        tipo: 'cliente',
        email: emailNormalizado
      });
    }
    return res.status(202).json({
      mensaje: 'Te enviamos un código de seis dígitos. Escríbelo para confirmar tu correo y activar la cuenta.',
      verificacion_pendiente: true,
      tipo: 'cliente',
      email: emailNormalizado
    });
  } catch (error) {
    console.error('Error iniciando registro de cliente:', error);
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      console.error('Error revirtiendo el registro de cliente:', rollbackError);
    }
    return res.status(500).json({ error: 'No se pudo iniciar el registro.' });
  } finally {
    client.release();
  }
});

router.post('/driver-applications', emisionCorreoRateLimit, async (req: Request, res: Response): Promise<any> => {
  const { nombre, email, telefono, cedula, vehiculo, placa } = req.body ?? {};
  if (!hasCurrentLegalConsent(req.body)) {
    return res.status(400).json({ error: 'Debes leer y aceptar los Términos y Condiciones y la Política de Privacidad vigentes.' });
  }
  const tipoVehiculo = req.body?.tipo_vehiculo === 'carro' ? 'carro' : req.body?.tipo_vehiculo === 'moto' || req.body?.tipo_vehiculo === undefined
    ? 'moto'
    : null;
  if (typeof nombre !== 'string' || !nombre.trim() || nombre.trim().length > 120
    || !correoValido(email) || !validarTelefonoRegistro(telefono)
    || !validarCedulaRegistro(cedula)
    || typeof vehiculo !== 'string' || !vehiculo.trim() || vehiculo.trim().length > 100
    || !tipoVehiculo
    || typeof placa !== 'string' || !/^[A-Z0-9]{3}-?[A-Z0-9]{3,4}$/i.test(placa.trim())) {
    return res.status(400).json({ error: 'Revisa tus datos, cédula, vehículo y placa.' });
  }

  const emailNormalizado = email.trim().toLowerCase();
  const cedulaNormalizada = `${cedula.trim()[0].toUpperCase()}-${cedula.trim().slice(2)}`;
  if (!await validarDominioCorreo(emailNormalizado)) {
    return res.status(400).json({ error: 'El dominio de este correo no parece poder recibir mensajes.' });
  }

  const client = await pool.connect();
  let applicationId = 0;
  try {
    await ensureOnboardingTables();
    await client.query('BEGIN');
    await bloquearIdentificadores(client, emailNormalizado, telefono, cedulaNormalizada);
    const duplicados = await buscarIdentificadoresDuplicados(client, emailNormalizado, telefono, cedulaNormalizada);
    if (duplicados.usuario || duplicados.postulacion) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: mensajeDuplicado(duplicados.usuario ? 'usuario' : 'postulacion')
      });
    }

    const inserted = await client.query(
      `INSERT INTO postulaciones_repartidor
       (nombre, email, telefono, cedula, vehiculo, tipo_vehiculo, placa, documentos_legales_version, documentos_legales_aceptados_en)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CURRENT_TIMESTAMP) RETURNING id`,
      [nombre.trim(), emailNormalizado, telefono.trim(), cedulaNormalizada, vehiculo.trim(), tipoVehiculo, placa.trim().toUpperCase(), LEGAL_DOCUMENTS_VERSION]
    );
    applicationId = Number(inserted.rows[0].id);
    const codigoCorreo = crearCodigoVerificacion();
    await crearTokenAccion(client, 'verificar_correo', codigoCorreo, null, applicationId, {
      expiresInMinutes: 10,
      tokenHash: hashCodigoVerificacion(codigoCorreo, JWT_SECRET)
    });
    await client.query('COMMIT');

    try {
      await enviarVerificacionCorreo(emailNormalizado, codigoCorreo);
    } catch (error) {
      console.error('No se pudo enviar el correo de verificación de la postulación:', error);
      return res.status(502).json({
        error: 'La postulación quedó pendiente, pero no se pudo enviar el correo. Usa “Reenviar correo” para intentarlo de nuevo.',
        verificacion_pendiente: true,
        tipo: 'repartidor',
        email: emailNormalizado
      });
    }
    return res.status(202).json({
      mensaje: 'Recibimos tu postulación. Escribe el código de seis dígitos que enviamos a tu correo para continuar.',
      verificacion_pendiente: true,
      tipo: 'repartidor',
      email: emailNormalizado
    });
  } catch (error) {
    console.error('Error registrando postulación de repartidor:', error);
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      console.error('Error revirtiendo la postulación:', rollbackError);
    }
    return res.status(500).json({ error: 'No se pudo registrar la postulación.' });
  } finally {
    client.release();
  }
});

router.post('/email-verification/resend', emisionCorreoRateLimit, async (req: Request, res: Response): Promise<any> => {
  const { email, tipo } = req.body ?? {};
  if (!correoValido(email) || (tipo !== undefined && tipo !== 'cliente' && tipo !== 'repartidor')) {
    return res.status(400).json({ error: 'Correo o tipo de cuenta no válido.' });
  }

  const emailNormalizado = email.trim().toLowerCase();
  const client = await pool.connect();
  let codigoCorreo = '';
  let debeEnviar = false;
  let debeEsperar = false;
  try {
    await ensureOnboardingTables();
    await client.query('BEGIN');
    if (tipo === 'cliente' || tipo === undefined) {
      const result = await client.query(
        `SELECT id FROM usuarios
         WHERE lower(email) = $1 AND rol = 'cliente' AND correo_verificado = FALSE
         FOR UPDATE`,
        [emailNormalizado]
      );
      if (result.rows.length > 0) {
        const reciente = await client.query(
          `SELECT 1 FROM auth_action_tokens
           WHERE purpose = 'verificar_correo' AND user_id = $1 AND used_at IS NULL
             AND created_at > CURRENT_TIMESTAMP - INTERVAL '1 minute'
           LIMIT 1`,
          [result.rows[0].id]
        );
        if (reciente.rows.length > 0) {
          debeEsperar = true;
        } else {
          codigoCorreo = crearCodigoVerificacion();
          await client.query(
            'UPDATE usuarios SET correo_verificacion_creado_en = CURRENT_TIMESTAMP WHERE id = $1',
            [result.rows[0].id]
          );
          await crearTokenAccion(client, 'verificar_correo', codigoCorreo, Number(result.rows[0].id), null, {
            expiresInMinutes: 10,
            tokenHash: hashCodigoVerificacion(codigoCorreo, JWT_SECRET)
          });
          debeEnviar = true;
        }
      }
    }
    if (!debeEnviar && (tipo === 'repartidor' || tipo === undefined)) {
      const result = await client.query(
        `SELECT id FROM postulaciones_repartidor
         WHERE lower(email) = $1 AND estado = 'pendiente_correo'
         FOR UPDATE`,
        [emailNormalizado]
      );
      if (result.rows.length > 0) {
        const reciente = await client.query(
          `SELECT 1 FROM auth_action_tokens
           WHERE purpose = 'verificar_correo' AND application_id = $1 AND used_at IS NULL
             AND created_at > CURRENT_TIMESTAMP - INTERVAL '1 minute'
           LIMIT 1`,
          [result.rows[0].id]
        );
        if (reciente.rows.length > 0) {
          debeEsperar = true;
        } else {
          codigoCorreo = crearCodigoVerificacion();
          await crearTokenAccion(client, 'verificar_correo', codigoCorreo, null, Number(result.rows[0].id), {
            expiresInMinutes: 10,
            tokenHash: hashCodigoVerificacion(codigoCorreo, JWT_SECRET)
          });
          debeEnviar = true;
        }
      }
    }
    await client.query('COMMIT');
  } catch (error) {
    console.error('Error preparando el reenvío de verificación:', error);
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      console.error('Error revirtiendo el reenvío de verificación:', rollbackError);
    }
    return res.status(500).json({ error: 'No se pudo preparar el reenvío del correo.' });
  } finally {
    client.release();
  }

  if (debeEnviar) {
    try {
      await enviarVerificacionCorreo(emailNormalizado, codigoCorreo);
    } catch {
      console.error('No se pudo reenviar el correo de verificación.');
      return res.status(502).json({ error: 'No se pudo enviar el correo. Inténtalo más tarde.' });
    }
  }
  return res.status(202).json({
    mensaje: debeEsperar
      ? 'Espera un minuto antes de solicitar otro código.'
      : 'Si hay una verificación pendiente para ese correo, recibirás un nuevo código.'
  });
});

router.post('/verify-email', registroRateLimit, async (req: Request, res: Response): Promise<any> => {
  const token = req.body?.token;
  const codigo = req.body?.codigo;
  const email = req.body?.email;
  const tipoCuenta = req.body?.tipo;
  const esEnlaceAnterior = typeof token === 'string' && /^[a-f0-9]{64}$/i.test(token);
  if (!esEnlaceAnterior
    && (!correoValido(email) || (tipoCuenta !== 'cliente' && tipoCuenta !== 'repartidor')
      || typeof codigo !== 'string' || !/^\d{6}$/.test(codigo))) {
    return res.status(400).json({ error: 'Escribe el correo y el código de seis dígitos que recibiste.' });
  }

  const client = await pool.connect();
  let userId: number | null = null;
  let applicationId: number | null = null;
  let tipo: 'cliente' | 'repartidor' | null = null;
  try {
    await ensureOnboardingTables();
    await client.query('BEGIN');
    const action = esEnlaceAnterior
      ? await client.query(
          `SELECT t.id, t.user_id, t.application_id, t.attempts, t.token_hash
           FROM auth_action_tokens t
           WHERE t.purpose = 'verificar_correo' AND t.token_hash = $1
             AND t.used_at IS NULL AND t.expires_at > CURRENT_TIMESTAMP
           FOR UPDATE`,
          [hashTokenSeguro(token)]
        )
      : await client.query(
          `SELECT t.id, t.user_id, t.application_id, t.attempts, t.token_hash
           FROM auth_action_tokens t
           LEFT JOIN usuarios u ON u.id = t.user_id
           LEFT JOIN postulaciones_repartidor a ON a.id = t.application_id
           WHERE t.purpose = 'verificar_correo' AND t.used_at IS NULL
             AND t.expires_at > CURRENT_TIMESTAMP
             AND lower(COALESCE(u.email, a.email)) = $1
             AND (($2 = 'cliente' AND t.user_id IS NOT NULL)
               OR ($2 = 'repartidor' AND t.application_id IS NOT NULL))
           FOR UPDATE OF t`,
          [email.trim().toLowerCase(), tipoCuenta]
        );
    if (action.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        error: esEnlaceAnterior
          ? 'El enlace venció o ya fue utilizado. Solicita un código nuevo.'
          : 'El código venció o no coincide. Revisa el correo e inténtalo de nuevo.'
      });
    }
    const actionRow = action.rows[0];
    if (!esEnlaceAnterior) {
      if (Number(actionRow.attempts) >= 5) {
        await client.query('ROLLBACK');
        return res.status(429).json({ error: 'Se agotaron los intentos para este código. Solicita uno nuevo.' });
      }
      const codigoHash = hashCodigoVerificacion(codigo, JWT_SECRET);
      const hashAlmacenado = String(actionRow.token_hash).trim();
      const codigoCoincide = timingSafeEqual(Buffer.from(hashAlmacenado), Buffer.from(codigoHash));
      if (!codigoCoincide) {
        await client.query(
          'UPDATE auth_action_tokens SET attempts = attempts + 1 WHERE id = $1',
          [actionRow.id]
        );
        await client.query('COMMIT');
        return res.status(400).json({ error: 'El código no coincide. Revísalo e inténtalo de nuevo.' });
      }
    }
    userId = actionRow.user_id === null ? null : Number(actionRow.user_id);
    applicationId = actionRow.application_id === null ? null : Number(actionRow.application_id);

    if (userId) {
      const update = await client.query(
        `UPDATE usuarios SET correo_verificado = TRUE, correo_verificacion_creado_en = NULL
         WHERE id = $1 AND rol = 'cliente' RETURNING id`,
        [userId]
      );
      if (update.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'No se pudo confirmar este correo.' });
      }
      tipo = 'cliente';
    } else if (applicationId) {
      const update = await client.query(
        `UPDATE postulaciones_repartidor
         SET correo_verificado = TRUE, estado = 'pendiente_revision'
         WHERE id = $1 AND estado = 'pendiente_correo' RETURNING id`,
        [applicationId]
      );
      if (update.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'No se pudo confirmar este correo.' });
      }
      tipo = 'repartidor';
    }
    await client.query('UPDATE auth_action_tokens SET used_at = CURRENT_TIMESTAMP WHERE id = $1', [actionRow.id]);
    await client.query('COMMIT');
  } catch (error) {
    console.error('Error confirmando correo:', error);
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      console.error('Error revirtiendo la confirmación de correo:', rollbackError);
    }
    return res.status(500).json({ error: 'No se pudo confirmar el correo.' });
  } finally {
    client.release();
  }

  if (userId) {
    try {
      await registrarActividadDirecta(userId, 'cliente', 'correo_confirmado', 'Confirmó su dirección de correo.');
    } catch (activityError) {
      console.error('No se pudo registrar la confirmación del correo:', activityError);
    }
  }
  return res.json({
    mensaje: tipo === 'repartidor'
      ? 'Correo confirmado. Tu postulación está lista para revisión del administrador.'
      : 'Correo confirmado. Ya puedes iniciar sesión.',
    tipo
  });
});

router.post('/driver-applications/activate', registroRateLimit, async (req: Request, res: Response): Promise<any> => {
  const { token, password } = req.body ?? {};
  if (!hasCurrentLegalConsent(req.body)) {
    return res.status(400).json({ error: 'Debes aceptar los Términos y Condiciones y la Política de Privacidad vigentes para activar la cuenta.' });
  }
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/i.test(token) || !contrasenaValida(password)) {
    return res.status(400).json({ error: 'El enlace o la contraseña no es válido. Usa al menos 8 caracteres con mayúscula, minúscula, número y símbolo.' });
  }

  const client = await pool.connect();
  let createdUser: UsuarioFila | null = null;
  try {
    await ensureOnboardingTables();
    const passwordHash = await bcrypt.hash(password, 10);
    await client.query('BEGIN');
    const action = await client.query(
      `SELECT t.id AS token_id, a.*
       FROM auth_action_tokens t
       JOIN postulaciones_repartidor a ON a.id = t.application_id
       WHERE t.purpose = 'activar_repartidor' AND t.token_hash = $1
         AND t.used_at IS NULL AND t.expires_at > CURRENT_TIMESTAMP
         AND a.estado = 'aprobada'
       FOR UPDATE OF t, a`,
      [hashTokenSeguro(token)]
    );
    if (action.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'El enlace venció o ya fue utilizado. Contacta al administrador para recibir otro.' });
    }

    const application = action.rows[0];
    await bloquearIdentificadores(client, application.email, application.telefono, application.cedula);
    const duplicados = await buscarIdentificadoresDuplicados(
      client,
      application.email,
      application.telefono,
      application.cedula,
      Number(application.id)
    );
    if (duplicados.usuario || duplicados.postulacion) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'El correo, teléfono o cédula ya pertenece a otra cuenta. Contacta al administrador.'
      });
    }
    const inserted = await client.query(
      `INSERT INTO usuarios
       (nombre, email, telefono, password_hash, rol, cedula, vehiculo, tipo_vehiculo, placa,
        correo_verificado, telefono_verificado, documentos_legales_version, documentos_legales_aceptados_en)
       VALUES ($1, $2, $3, $4, 'repartidor', $5, $6, $7, $8, TRUE, $9, $10, CURRENT_TIMESTAMP)
       RETURNING id, nombre, email, telefono, rol, cedula, foto, vehiculo, placa, vehiculo_foto,
                 tipo_vehiculo, calificacion, es_admin, correo_verificado, telefono_verificado`,
      [application.nombre, application.email, application.telefono, passwordHash, application.cedula, application.vehiculo, application.tipo_vehiculo, application.placa, application.telefono_verificado === true, LEGAL_DOCUMENTS_VERSION]
    );
    createdUser = inserted.rows[0] as UsuarioFila;
    await client.query(
      `UPDATE postulaciones_repartidor
       SET estado = 'cuenta_creada', revisado_en = COALESCE(revisado_en, CURRENT_TIMESTAMP)
       WHERE id = $1`,
      [application.id]
    );
    await client.query(
      'UPDATE auth_action_tokens SET used_at = CURRENT_TIMESTAMP WHERE id = $1',
      [application.token_id]
    );
    await client.query('COMMIT');
  } catch (error) {
    console.error('Error activando cuenta de repartidor:', error);
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      console.error('Error revirtiendo activación de repartidor:', rollbackError);
    }
    return res.status(500).json({ error: 'No se pudo activar la cuenta.' });
  } finally {
    client.release();
  }

  if (!createdUser) return res.status(500).json({ error: 'No se pudo activar la cuenta.' });
  const user = usuarioPublico(createdUser);
  let accessToken: string;
  try {
    accessToken = await emitirTokenAcceso(user.id, 'repartidor', 'repartidor', false);
  } catch (error) {
    console.error('Cuenta de repartidor activada, pero no se pudo abrir la sesión:', error);
    return res.status(500).json({ error: 'La cuenta se activó, pero no se pudo iniciar sesión. Intenta ingresar con tu correo y contraseña.' });
  }
  try {
    await registrarActividadDirecta(user.id, 'repartidor', 'cuenta_creada', 'Activó su cuenta después de la aprobación administrativa.');
  } catch (activityError) {
    console.error('No se pudo registrar la activación del repartidor:', activityError);
  }
  return res.status(201).json({ mensaje: 'Cuenta de repartidor activada.', token: accessToken, usuario: user });
});

router.get('/admin/driver-applications', requireAuth, requireAdmin, async (_req: Request, res: Response): Promise<any> => {
  try {
    await ensureOnboardingTables();
    const result = await pool.query(
      `SELECT id, nombre, email, telefono, cedula, vehiculo, tipo_vehiculo, placa, estado,
              correo_verificado, telefono_verificado, creado_en
       FROM postulaciones_repartidor
       WHERE estado IN ('pendiente_revision', 'aprobada')
       ORDER BY creado_en ASC`
    );
    return res.json(result.rows);
  } catch (error) {
    console.error('Error cargando postulaciones de repartidor:', error);
    return res.status(500).json({ error: 'No se pudieron cargar las postulaciones.' });
  }
});

router.post('/admin/driver-applications/:id/approve', requireAuth, requireAdmin, adminActionRateLimit, async (req: Request, res: Response): Promise<any> => {
  const authUser = req.authUser;
  const applicationId = Number(req.params.id);
  if (!authUser || !Number.isSafeInteger(applicationId) || applicationId <= 0) {
    return res.status(400).json({ error: 'Postulación no válida.' });
  }

  const client = await pool.connect();
  let email = '';
  let token = '';
  try {
    await ensureOnboardingTables();
    await asegurarTablasActividad();
    token = crearTokenSeguro();
    await client.query('BEGIN');
    const update = await client.query(
      `UPDATE postulaciones_repartidor
       SET estado = 'aprobada', telefono_verificado = TRUE,
           revisado_por = $2, revisado_en = CURRENT_TIMESTAMP
       WHERE id = $1 AND estado = 'pendiente_revision' AND correo_verificado = TRUE
       RETURNING email`,
      [applicationId, authUser.id]
    );
    if (update.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'La postulación ya no está pendiente o el correo no ha sido confirmado.' });
    }
    email = update.rows[0].email;
    await crearTokenAccion(client, 'activar_repartidor', token, null, applicationId);
    await registrarActividad(client, authUser.id, 'admin', 'postulacion_repartidor_aprobada', `Aprobó la postulación de repartidor ${applicationId}.`);
    await client.query('COMMIT');
  } catch (error) {
    console.error('Error aprobando postulación de repartidor:', error);
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      console.error('Error revirtiendo aprobación de postulación:', rollbackError);
    }
    return res.status(500).json({ error: 'No se pudo aprobar la postulación.' });
  } finally {
    client.release();
  }

  try {
    await enviarInvitacionRepartidor(email, token);
  } catch {
    console.error('Postulación aprobada, pero no se pudo enviar el enlace de activación.');
    return res.status(502).json({ error: 'La postulación fue aprobada, pero no se pudo enviar la invitación. Puedes reenviarla desde el panel.' });
  }
  return res.json({ mensaje: 'Postulación aprobada. Se envió el enlace para crear la contraseña.' });
});

router.post('/admin/driver-applications/:id/resend-invitation', requireAuth, requireAdmin, adminActionRateLimit, async (req: Request, res: Response): Promise<any> => {
  const authUser = req.authUser;
  const applicationId = Number(req.params.id);
  if (!authUser || !Number.isSafeInteger(applicationId) || applicationId <= 0) {
    return res.status(400).json({ error: 'Postulación no válida.' });
  }

  const client = await pool.connect();
  let email = '';
  let token = '';
  try {
    await ensureOnboardingTables();
    await asegurarTablasActividad();
    await client.query('BEGIN');
    const application = await client.query(
      `SELECT email FROM postulaciones_repartidor
       WHERE id = $1 AND estado = 'aprobada' FOR UPDATE`,
      [applicationId]
    );
    if (application.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'No hay una postulación aprobada pendiente de activación.' });
    }
    email = application.rows[0].email;
    token = crearTokenSeguro();
    await crearTokenAccion(client, 'activar_repartidor', token, null, applicationId);
    await registrarActividad(client, authUser.id, 'admin', 'invitacion_repartidor_reenviada', `Reenvió la invitación de activación de la postulación ${applicationId}.`);
    await client.query('COMMIT');
  } catch (error) {
    console.error('Error preparando invitación de repartidor:', error);
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      console.error('Error revirtiendo invitación de repartidor:', rollbackError);
    }
    return res.status(500).json({ error: 'No se pudo preparar la invitación.' });
  } finally {
    client.release();
  }

  try {
    await enviarInvitacionRepartidor(email, token);
  } catch {
    console.error('No se pudo reenviar la invitación de repartidor.');
    return res.status(502).json({ error: 'No se pudo enviar la invitación. Inténtalo más tarde.' });
  }
  return res.json({ mensaje: 'Se envió un nuevo enlace de activación.' });
});

router.post('/admin/driver-applications/:id/reject', requireAuth, requireAdmin, adminActionRateLimit, async (req: Request, res: Response): Promise<any> => {
  const authUser = req.authUser;
  const applicationId = Number(req.params.id);
  const motivo = typeof req.body?.motivo === 'string' ? req.body.motivo.trim() : '';
  if (!authUser || !Number.isSafeInteger(applicationId) || applicationId <= 0 || motivo.length > 500) {
    return res.status(400).json({ error: 'Postulación o motivo no válido.' });
  }

  const client = await pool.connect();
  let email = '';
  try {
    await ensureOnboardingTables();
    await asegurarTablasActividad();
    await client.query('BEGIN');
    const update = await client.query(
      `UPDATE postulaciones_repartidor
       SET estado = 'rechazada', motivo_rechazo = $2, revisado_por = $3, revisado_en = CURRENT_TIMESTAMP
       WHERE id = $1 AND estado = 'pendiente_revision'
       RETURNING email`,
      [applicationId, motivo || null, authUser.id]
    );
    if (update.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'La postulación ya no está pendiente de revisión.' });
    }
    email = update.rows[0].email;
    await registrarActividad(client, authUser.id, 'admin', 'postulacion_repartidor_rechazada', `Rechazó la postulación de repartidor ${applicationId}.`);
    await client.query('COMMIT');
  } catch (error) {
    console.error('Error rechazando postulación de repartidor:', error);
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      console.error('Error revirtiendo rechazo de postulación:', rollbackError);
    }
    return res.status(500).json({ error: 'No se pudo rechazar la postulación.' });
  } finally {
    client.release();
  }

  try {
    await enviarAvisoRechazoPostulacion(email);
  } catch {
    console.error('Postulación rechazada, pero no se pudo enviar el aviso.');
    return res.status(502).json({ error: 'La postulación fue rechazada, pero no se pudo enviar el aviso por correo.' });
  }
  return res.json({ mensaje: 'Postulación rechazada y notificada.' });
});

const mensajeSolicitudRestablecimiento =
  'Si el correo está registrado y verificado, recibirás un código para continuar.';
const mensajeCodigoRestablecimientoInvalido = 'El código no es válido o venció. Solicita uno nuevo e inténtalo otra vez.';
const mensajeTokenRestablecimientoInvalido = 'La autorización no es válida o venció. Solicita un código nuevo.';

router.post('/password-reset/request', emisionCorreoRateLimit, async (req: Request, res: Response): Promise<any> => {
  const email = req.body?.email;
  if (!correoValido(email)) {
    return res.status(400).json({ error: 'Ingresa un correo electrónico válido.' });
  }

  const client = await pool.connect();
  let emailDestino: string | null = null;
  let codigo: string | null = null;
  let tokenId: number | null = null;
  try {
    await ensureProfileColumns();
    await ensurePasswordResetTable();
    await client.query('BEGIN');
    const userResult = await client.query(
      `SELECT id, email FROM usuarios
       WHERE lower(email) = $1 AND correo_verificado = TRUE
       FOR UPDATE`,
      [email.trim().toLowerCase()]
    );
    if (userResult.rows.length > 0) {
      const user = userResult.rows[0] as { id: number; email: string };
      const recentlyRequested = await client.query(
        `SELECT 1 FROM password_reset_tokens
         WHERE user_id = $1 AND created_at > CURRENT_TIMESTAMP - INTERVAL '5 minutes'
         LIMIT 1`,
        [user.id]
      );
      if (recentlyRequested.rows.length === 0) {
        await client.query(
          `UPDATE password_reset_tokens
           SET used_at = COALESCE(used_at, CURRENT_TIMESTAMP),
               completed_at = COALESCE(completed_at, CURRENT_TIMESTAMP)
           WHERE user_id = $1 AND completed_at IS NULL`,
          [user.id]
        );
        codigo = crearCodigoVerificacion();
        const inserted = await client.query(
          `INSERT INTO password_reset_tokens (user_id, code_hash, expires_at)
           VALUES ($1, $2, CURRENT_TIMESTAMP + INTERVAL '10 minutes')
           RETURNING id`,
          [user.id, hashCodigoVerificacion(codigo, JWT_SECRET)]
        );
        tokenId = Number(inserted.rows[0].id);
        emailDestino = user.email;
      }
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(rollbackError => {
      console.error('Error revirtiendo la solicitud de restablecimiento:', rollbackError);
    });
    console.error('Error preparando una solicitud de restablecimiento de contraseña:', error);
    return res.status(500).json({ error: 'No se pudo procesar la solicitud. Inténtalo más tarde.' });
  } finally {
    client.release();
  }

  if (emailDestino && codigo && tokenId !== null) {
    void enviarCodigoRestablecimiento(emailDestino, codigo).catch(async error => {
      console.error(
        'No se pudo enviar un correo de restablecimiento de contraseña:',
        error instanceof Error ? error.message : 'Error desconocido.'
      );
      try {
        await pool.query(
          'UPDATE password_reset_tokens SET used_at = CURRENT_TIMESTAMP WHERE id = $1 AND used_at IS NULL',
          [tokenId]
        );
      } catch (invalidateError) {
        console.error('No se pudo invalidar el código de restablecimiento no enviado:', invalidateError);
      }
    });
  }

  return res.status(202).json({ mensaje: mensajeSolicitudRestablecimiento });
});

router.post('/password-reset/verify', restablecimientoClaveRateLimit, async (req: Request, res: Response): Promise<any> => {
  const email = req.body?.email;
  const codigo = req.body?.code;
  if (!correoValido(email) || typeof codigo !== 'string' || !/^\d{6}$/.test(codigo)) {
    return res.status(400).json({ error: mensajeCodigoRestablecimientoInvalido });
  }

  const client = await pool.connect();
  let resetToken: string | null = null;
  try {
    await ensureProfileColumns();
    await ensurePasswordResetTable();
    await client.query('BEGIN');
    const candidate = await client.query(
      `SELECT r.id, r.code_hash, r.attempts
       FROM password_reset_tokens r
       JOIN usuarios u ON u.id = r.user_id
       WHERE lower(u.email) = $1
         AND r.used_at IS NULL
         AND r.expires_at > CURRENT_TIMESTAMP
         AND r.attempts < 5
       ORDER BY r.created_at DESC
       LIMIT 1
       FOR UPDATE OF r`,
      [email.trim().toLowerCase()]
    );
    if (candidate.rows.length > 0) {
      const row = candidate.rows[0] as { id: number; code_hash: string; attempts: number };
      const expectedHash = Buffer.from(hashCodigoVerificacion(codigo, JWT_SECRET), 'hex');
      const storedHash = Buffer.from(row.code_hash, 'hex');
      const matches = storedHash.length === expectedHash.length && timingSafeEqual(storedHash, expectedHash);
      if (matches) {
        resetToken = crearTokenSeguro();
        await client.query(
          `UPDATE password_reset_tokens
           SET used_at = CURRENT_TIMESTAMP,
               verified_at = CURRENT_TIMESTAMP,
               reset_token_hash = $2,
               reset_token_expires_at = CURRENT_TIMESTAMP + INTERVAL '10 minutes'
           WHERE id = $1`,
          [row.id, hashTokenSeguro(resetToken)]
        );
      } else {
        await client.query(
          `UPDATE password_reset_tokens
           SET attempts = attempts + 1,
               used_at = CASE WHEN attempts + 1 >= 5 THEN CURRENT_TIMESTAMP ELSE used_at END
           WHERE id = $1`,
          [row.id]
        );
      }
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(rollbackError => {
      console.error('Error revirtiendo la verificación de restablecimiento:', rollbackError);
    });
    console.error('Error verificando el código de restablecimiento:', error);
    return res.status(500).json({ error: 'No se pudo verificar el código. Inténtalo más tarde.' });
  } finally {
    client.release();
  }

  if (!resetToken) return res.status(400).json({ error: mensajeCodigoRestablecimientoInvalido });
  return res.json({ resetToken });
});

router.post('/password-reset/complete', restablecimientoClaveRateLimit, async (req: Request, res: Response): Promise<any> => {
  const resetToken = req.body?.resetToken;
  const password = req.body?.password;
  if (typeof resetToken !== 'string' || !/^[a-f0-9]{64}$/i.test(resetToken)) {
    return res.status(400).json({ error: mensajeTokenRestablecimientoInvalido });
  }
  if (!contrasenaValida(password)) {
    return res.status(400).json({
      error: 'Usa al menos 8 caracteres con mayúscula, minúscula, número y símbolo.'
    });
  }

  const client = await pool.connect();
  try {
    await ensureProfileColumns();
    await ensurePasswordResetTable();
    await client.query('BEGIN');
    const validToken = await client.query(
      `SELECT id, user_id
       FROM password_reset_tokens
       WHERE reset_token_hash = $1
         AND verified_at IS NOT NULL
         AND reset_token_expires_at > CURRENT_TIMESTAMP
         AND completed_at IS NULL
       FOR UPDATE`,
      [hashTokenSeguro(resetToken)]
    );
    if (validToken.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: mensajeTokenRestablecimientoInvalido });
    }

    const row = validToken.rows[0] as { id: number; user_id: number };
    const passwordHash = await bcrypt.hash(password, 10);
    await client.query('UPDATE usuarios SET password_hash = $1 WHERE id = $2', [passwordHash, row.user_id]);
    await client.query(
      'UPDATE password_reset_tokens SET completed_at = CURRENT_TIMESTAMP WHERE id = $1',
      [row.id]
    );
    await revocarTodasLasSesionesAutenticadas(client, row.user_id);
    await client.query('COMMIT');
    return res.json({ mensaje: 'La contraseña se actualizó. Inicia sesión con tu nueva contraseña.' });
  } catch (error) {
    await client.query('ROLLBACK').catch(rollbackError => {
      console.error('Error revirtiendo el cambio de contraseña:', rollbackError);
    });
    console.error('Error completando el restablecimiento de contraseña:', error);
    return res.status(500).json({ error: 'No se pudo actualizar la contraseña. Inténtalo más tarde.' });
  } finally {
    client.release();
  }
});

// LOGIN
router.post('/login', inicioSesionRateLimit, async (req: Request, res: Response): Promise<any> => {
  const { email, password } = req.body ?? {};
  if (typeof email !== 'string' || email.length > 254 || typeof password !== 'string' || password.length > 128) {
    return res.status(400).json({ error: 'Correo o contraseña incorrectos.' });
  }

  try {
    await ensureProfileColumns();
    const result = await pool.query('SELECT * FROM usuarios WHERE lower(email) = $1', [email.trim().toLowerCase()]);
    if (result.rows.length === 0) {
      return res.status(400).json({ error: 'Correo o contraseña incorrectos.' });
    }

    const user = result.rows[0] as UsuarioFila & { password_hash: string };
    const validPassword = await bcrypt.compare(password, user.password_hash);
    if (!validPassword) {
      return res.status(400).json({ error: 'Correo o contraseña incorrectos.' });
    }
    if (user.correo_verificado !== true) {
      return res.status(403).json({ error: 'Confirma tu correo con el código que te enviamos antes de iniciar sesión.' });
    }

    const token = await emitirTokenAcceso(user.id, user.rol, user.rol, user.es_admin === true);
    try {
      await registrarActividadDirecta(user.id, user.rol, 'inicio_sesion', 'Inició sesión.');
    } catch (activityError) {
      console.error('No se pudo registrar el inicio de sesión:', activityError);
    }

    res.json({
      mensaje: 'Login exitoso',
      token,
      usuario: usuarioPublico(user)
    });
  } catch (error) {
    console.error('Error en login:', error);
    res.status(500).json({ error: 'Error interno al iniciar sesión.' });
  }
});

router.put('/active-role', requireAuth, requireAdmin, adminActionRateLimit, async (req: Request, res: Response): Promise<any> => {
  const authUser = req.authUser;
  const rol = req.body?.rol;
  if (!authUser) return res.status(401).json({ error: 'Sesión inválida.' });
  if (rol !== 'cliente' && rol !== 'repartidor') {
    return res.status(400).json({ error: 'El rol solicitado no es válido.' });
  }

  try {
    await ensureProfileColumns();
    const result = await pool.query(
      'SELECT id, nombre, email, telefono, rol, cedula, foto, vehiculo, tipo_vehiculo, placa, vehiculo_foto, pasajeros_max_carro, peso_maximo_moto_kg, peso_maximo_carro_kg, calificacion, es_admin, correo_verificado, telefono_verificado FROM usuarios WHERE id = $1 AND es_admin = TRUE',
      [authUser.id]
    );
    if (result.rows.length === 0) return res.status(403).json({ error: 'Esta acción requiere permisos de administrador.' });

    const user = result.rows[0] as UsuarioFila;
    const usuarioActivo = { ...usuarioPublico(user), rol };
    const token = await emitirTokenAcceso(user.id, rol, user.rol, true, authUser.session_id);
    res.json({ token, usuario: usuarioActivo });
  } catch (error) {
    console.error('Error al cambiar la perspectiva del administrador:', error);
    res.status(500).json({ error: 'No se pudo cambiar la perspectiva de la cuenta.' });
  }
});

router.post('/activity/presence', requireAuth, async (req: Request, res: Response): Promise<any> => {
  const authUser = req.authUser;
  if (!authUser) return res.status(401).json({ error: 'Sesión inválida.' });
  try {
    await asegurarTablasActividad();
    await pool.query(
      `INSERT INTO sesiones_activas (session_id, usuario_id, ultimo_pulso)
       VALUES ($1, $2, CURRENT_TIMESTAMP)
       ON CONFLICT (session_id) DO UPDATE
         SET usuario_id = EXCLUDED.usuario_id, ultimo_pulso = CURRENT_TIMESTAMP`,
      [authUser.session_id, authUser.id]
    );
    res.status(204).end();
  } catch (error) {
    console.error('Error actualizando presencia:', error);
    res.status(500).json({ error: 'No se pudo actualizar la presencia.' });
  }
});

router.post('/logout', requireAuth, async (req: Request, res: Response): Promise<any> => {
  const authUser = req.authUser;
  if (!authUser) return res.status(401).json({ error: 'Sesión inválida.' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await registrarActividad(client, authUser.id, authUser.rol, 'cierre_sesion', 'Cerró sesión.');
    await revocarSesionAutenticada(client, authUser.session_id, authUser.id);
    await client.query('DELETE FROM sesiones_activas WHERE session_id = $1', [authUser.session_id]);
    await client.query('COMMIT');
    res.json({ mensaje: 'Sesión cerrada.' });
  } catch (error) {
    console.error('Error registrando el cierre de sesión:', error);
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      console.error('Error al revertir el cierre de sesión:', rollbackError);
    }
    res.status(500).json({ error: 'No se pudo registrar el cierre de sesión.' });
  } finally {
    client.release();
  }
});

router.get('/admin/monitor', requireAuth, requireAdmin, async (_req: Request, res: Response): Promise<any> => {
  try {
    await asegurarTablasActividad();
    const counts = await pool.query(
      `WITH activos AS (
         SELECT DISTINCT s.usuario_id, u.rol
         FROM sesiones_activas s
         JOIN usuarios u ON u.id = s.usuario_id
         WHERE s.ultimo_pulso >= CURRENT_TIMESTAMP - INTERVAL '60 seconds'
       )
       SELECT
         (SELECT COUNT(*)::integer FROM usuarios) AS cuentas_totales,
         (SELECT COUNT(*)::integer FROM usuarios WHERE rol = 'cliente') AS clientes_totales,
         (SELECT COUNT(*)::integer FROM usuarios WHERE rol = 'repartidor') AS repartidores_totales,
         COUNT(*)::integer AS usuarios_activos,
         COUNT(*) FILTER (WHERE rol = 'cliente')::integer AS clientes_activos,
         COUNT(*) FILTER (WHERE rol = 'repartidor')::integer AS repartidores_activos
       FROM activos`
    );
    const activity = await pool.query(
      `SELECT id, actor_nombre, actor_rol, evento, resumen, pedido_id, creado_en
       FROM actividad_admin
       ORDER BY creado_en DESC, id DESC
       LIMIT 100`
    );
    res.json({ metricas: counts.rows[0], actividad: activity.rows });
  } catch (error) {
    console.error('Error consultando el monitor administrativo:', error);
    res.status(500).json({ error: 'No se pudo consultar el monitor administrativo.' });
  }
});

router.get('/profile/vehicle-change', requireAuth, async (req: Request, res: Response): Promise<any> => {
  const authUser = req.authUser;
  if (!authUser || authUser.rol !== 'repartidor') {
    return res.status(403).json({ error: 'Esta opción es solo para cuentas de repartidor.' });
  }
  try {
    await ensureOnboardingTables();
    const result = await pool.query(
      `SELECT u.tipo_vehiculo, u.vehiculo, u.placa, u.vehiculo_foto,
              u.pasajeros_max_carro, u.peso_maximo_moto_kg, u.peso_maximo_carro_kg,
              (SELECT json_build_object(
                'id', s.id, 'tipo_vehiculo_actual', s.tipo_vehiculo_actual,
                'tipo_vehiculo_solicitado', s.tipo_vehiculo_solicitado,
                'vehiculo', s.vehiculo, 'placa', s.placa, 'estado', s.estado,
                'creado_en', s.creado_en, 'motivo_revision', s.motivo_revision
              )
               FROM solicitudes_cambio_vehiculo s
               WHERE s.usuario_id = u.id
               ORDER BY s.creado_en DESC, s.id DESC
               LIMIT 1) AS solicitud
       FROM usuarios u WHERE u.id = $1 AND u.rol = 'repartidor'`,
      [authUser.id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'No se encontró la cuenta de repartidor.' });
    return res.json({
      tipo_vehiculo: result.rows[0].tipo_vehiculo,
      vehiculo: result.rows[0].vehiculo,
      placa: result.rows[0].placa,
      vehiculo_foto: result.rows[0].vehiculo_foto,
      pasajeros_max_carro: result.rows[0].pasajeros_max_carro,
      peso_maximo_moto_kg: result.rows[0].peso_maximo_moto_kg,
      peso_maximo_carro_kg: result.rows[0].peso_maximo_carro_kg,
      solicitud: result.rows[0].solicitud
    });
  } catch (error) {
    console.error('Error cargando el estado de cambio de vehículo:', error);
    return res.status(500).json({ error: 'No se pudo consultar la solicitud de cambio de vehículo.' });
  }
});

router.post('/profile/vehicle-change', requireAuth, adminActionRateLimit, async (req: Request, res: Response): Promise<any> => {
  const authUser = req.authUser;
  const { tipo_vehiculo, vehiculo, placa } = req.body ?? {};
  if (!authUser || authUser.rol !== 'repartidor') {
    return res.status(403).json({ error: 'Esta opción es solo para cuentas de repartidor.' });
  }
  if (!tipoVehiculoValido(tipo_vehiculo)
    || typeof vehiculo !== 'string' || !vehiculo.trim() || vehiculo.trim().length > 100
    || typeof placa !== 'string' || !/^[A-Z0-9]{3}-?[A-Z0-9]{3,4}$/i.test(placa.trim())) {
    return res.status(400).json({ error: 'Indica el tipo, modelo y una placa válida para el vehículo solicitado.' });
  }

  const client = await pool.connect();
  try {
    await ensureOnboardingTables();
    await client.query('BEGIN');
    const user = await client.query(
      `SELECT tipo_vehiculo FROM usuarios
       WHERE id = $1 AND rol = 'repartidor' FOR UPDATE`,
      [authUser.id]
    );
    if (!user.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'No se encontró la cuenta de repartidor.' });
    }
    if (user.rows[0].tipo_vehiculo === tipo_vehiculo) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Ese tipo de vehículo ya está activo en tu cuenta.' });
    }
    const inserted = await client.query(
      `INSERT INTO solicitudes_cambio_vehiculo
       (usuario_id, tipo_vehiculo_actual, tipo_vehiculo_solicitado, vehiculo, placa)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, tipo_vehiculo_actual, tipo_vehiculo_solicitado, vehiculo, placa, estado, creado_en`,
      [authUser.id, user.rows[0].tipo_vehiculo, tipo_vehiculo, vehiculo.trim(), placa.trim().toUpperCase()]
    );
    await client.query('COMMIT');
    return res.status(201).json({ solicitud: inserted.rows[0] });
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      console.error('Error revirtiendo la solicitud de cambio de vehículo:', rollbackError);
    }
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === '23505') {
      return res.status(409).json({ error: 'Ya tienes un cambio de vehículo pendiente de revisión.' });
    }
    console.error('Error creando la solicitud de cambio de vehículo:', error);
    return res.status(500).json({ error: 'No se pudo enviar la solicitud de cambio de vehículo.' });
  } finally {
    client.release();
  }
});

router.get('/admin/vehicle-change-requests', requireAuth, requireAdmin, async (_req: Request, res: Response): Promise<any> => {
  try {
    await ensureOnboardingTables();
    const result = await pool.query(
      `SELECT s.id, s.usuario_id, s.tipo_vehiculo_actual, s.tipo_vehiculo_solicitado,
              s.vehiculo, s.placa, s.creado_en, u.nombre, u.email, u.telefono
       FROM solicitudes_cambio_vehiculo s
       JOIN usuarios u ON u.id = s.usuario_id
       WHERE s.estado = 'pendiente'
       ORDER BY s.creado_en ASC`
    );
    return res.json({ solicitudes: result.rows });
  } catch (error) {
    console.error('Error cargando solicitudes de cambio de vehículo:', error);
    return res.status(500).json({ error: 'No se pudieron cargar las solicitudes de cambio de vehículo.' });
  }
});

router.post('/admin/vehicle-change-requests/:id/review', requireAuth, requireAdmin, adminActionRateLimit, async (req: Request, res: Response): Promise<any> => {
  const adminId = req.authUser?.id;
  const requestId = Number(req.params.id);
  const action = req.body?.action;
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (!adminId || !Number.isSafeInteger(requestId) || requestId <= 0
    || !['approve', 'reject'].includes(action) || reason.length > 500) {
    return res.status(400).json({ error: 'La revisión indicada no es válida.' });
  }

  const client = await pool.connect();
  try {
    await ensureOnboardingTables();
    await asegurarTablasActividad();
    await client.query('BEGIN');
    const request = await client.query(
      `SELECT * FROM solicitudes_cambio_vehiculo WHERE id = $1 AND estado = 'pendiente' FOR UPDATE`,
      [requestId]
    );
    if (!request.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'La solicitud ya fue revisada o no existe.' });
    }
    const change = request.rows[0];
    if (action === 'approve') {
      const updatedUser = await client.query(
        `UPDATE usuarios SET tipo_vehiculo = $2, vehiculo = $3, placa = $4, vehiculo_foto = ''
         WHERE id = $1 AND rol = 'repartidor' RETURNING id`,
        [change.usuario_id, change.tipo_vehiculo_solicitado, change.vehiculo, change.placa]
      );
      if (!updatedUser.rows[0]) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'La cuenta de repartidor ya no está disponible.' });
      }
    }
    await client.query(
      `UPDATE solicitudes_cambio_vehiculo
       SET estado = $2, revisado_por = $3, revisado_en = CURRENT_TIMESTAMP, motivo_revision = $4
       WHERE id = $1`,
      [requestId, action === 'approve' ? 'aprobada' : 'rechazada', adminId, reason || null]
    );
    await registrarActividad(
      client,
      adminId,
      'admin',
      action === 'approve' ? 'cambio_vehiculo_aprobado' : 'cambio_vehiculo_rechazado',
      `${action === 'approve' ? 'Aprobó' : 'Rechazó'} el cambio a ${change.tipo_vehiculo_solicitado} solicitado por el repartidor ${change.usuario_id}.`
    );
    await client.query('COMMIT');
    return res.json({ mensaje: action === 'approve' ? 'Cambio de vehículo aprobado.' : 'Solicitud de cambio rechazada.' });
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      console.error('Error revirtiendo la revisión de cambio de vehículo:', rollbackError);
    }
    console.error('Error revisando solicitud de cambio de vehículo:', error);
    return res.status(500).json({ error: 'No se pudo revisar la solicitud de cambio de vehículo.' });
  } finally {
    client.release();
  }
});

router.put('/profile', requireAuth, async (req: Request, res: Response): Promise<any> => {
  const authUser = req.authUser;
  if (!authUser) return res.status(401).json({ error: 'Sesión inválida.' });

  const { foto, vehiculo, placa, vehiculo_foto } = req.body ?? {};
  const body = req.body ?? {};
  const hasPassengerCapacity = Object.prototype.hasOwnProperty.call(body, 'pasajeros_max_carro');
  const hasMotorcycleWeight = Object.prototype.hasOwnProperty.call(body, 'peso_maximo_moto_kg');
  const hasCarWeight = Object.prototype.hasOwnProperty.call(body, 'peso_maximo_carro_kg');
  const parseOptionalNumber = (value: unknown): number | null => {
    if (value === null || value === '') return null;
    if (typeof value !== 'number' && typeof value !== 'string') return Number.NaN;
    return Number(value);
  };
  const passengerCapacity = parseOptionalNumber(body.pasajeros_max_carro);
  const motorcycleWeight = parseOptionalNumber(body.peso_maximo_moto_kg);
  const carWeight = parseOptionalNumber(body.peso_maximo_carro_kg);
  const capacitiesValid = (!hasPassengerCapacity || passengerCapacity === null
    || (Number.isInteger(passengerCapacity) && passengerCapacity >= 1 && passengerCapacity <= 8))
    && (!hasMotorcycleWeight || motorcycleWeight === null
      || (Number.isFinite(motorcycleWeight) && motorcycleWeight >= 0.1 && motorcycleWeight <= 200))
    && (!hasCarWeight || carWeight === null
      || (Number.isFinite(carWeight) && carWeight >= 0.1 && carWeight <= 2000));
  if (typeof foto !== 'string' || foto.length > 1_000_000
    || (authUser.rol === 'repartidor' && (
      typeof vehiculo !== 'string' || !vehiculo.trim() || vehiculo.length > 100
      || typeof placa !== 'string' || placa.length > 30
      || typeof vehiculo_foto !== 'string' || vehiculo_foto.length > 1_000_000
      || !capacitiesValid
    ))) {
    return res.status(400).json({ error: 'Los datos del perfil no son válidos.' });
  }

  try {
    await ensureProfileColumns();
    const result = authUser.rol === 'repartidor'
      ? await pool.query(
        `UPDATE usuarios
         SET foto = $1, vehiculo = $2, placa = $3, vehiculo_foto = $4,
             pasajeros_max_carro = CASE WHEN $5 THEN $6 ELSE pasajeros_max_carro END,
             peso_maximo_moto_kg = CASE WHEN $7 THEN $8 ELSE peso_maximo_moto_kg END,
             peso_maximo_carro_kg = CASE WHEN $9 THEN $10 ELSE peso_maximo_carro_kg END
         WHERE id = $11 AND (rol = 'repartidor' OR es_admin = TRUE)
         RETURNING id, nombre, email, telefono, rol, cedula, foto, vehiculo, tipo_vehiculo, placa, vehiculo_foto,
                   pasajeros_max_carro, peso_maximo_moto_kg, peso_maximo_carro_kg, calificacion, es_admin,
                   correo_verificado, telefono_verificado`,
        [
          foto, vehiculo.trim(), placa.trim(), vehiculo_foto,
          hasPassengerCapacity, hasPassengerCapacity ? passengerCapacity : null,
          hasMotorcycleWeight, hasMotorcycleWeight ? motorcycleWeight : null,
          hasCarWeight, hasCarWeight ? carWeight : null, authUser.id
        ]
      )
      : await pool.query(
        `UPDATE usuarios SET foto = $1
         WHERE id = $2 AND (rol = 'cliente' OR es_admin = TRUE)
        RETURNING id, nombre, email, telefono, rol, cedula, foto, vehiculo, tipo_vehiculo, placa, vehiculo_foto,
                  pasajeros_max_carro, peso_maximo_moto_kg, peso_maximo_carro_kg, calificacion, es_admin,
                  correo_verificado, telefono_verificado`,
        [foto, authUser.id]
      );

    if (result.rows.length === 0) return res.status(404).json({ error: 'No se encontró el perfil de la cuenta.' });
    res.json({ usuario: { ...usuarioPublico(result.rows[0]), rol: authUser.rol } });
  } catch (error) {
    console.error('Error al actualizar perfil:', error);
    res.status(500).json({ error: 'No se pudo actualizar el perfil.' });
  }
});

export default router;