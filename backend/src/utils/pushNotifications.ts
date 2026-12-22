import { cert, getApps, initializeApp, type ServiceAccount } from 'firebase-admin/app';
import { getMessaging, type Messaging, type MulticastMessage } from 'firebase-admin/messaging';
import { pool } from '../db';
import { codigoPedido } from './orderCode';

type PushPlatform = 'android' | 'web';

interface PushTarget {
  token: string;
  platform: PushPlatform;
}

interface PushEvent {
  kind: 'driver_order' | 'driver_update' | 'admin_payment_pending' | 'admin_wallet_pending' | 'admin_ad_pending' | 'promotion';
  orderId?: number;
  walletTopUpId?: number;
  adId?: number;
  title: string;
  body: string;
  serviceType?: string;
  deadline?: string;
}

let messagingClient: Messaging | null | undefined;
let avisoConfiguracionEmitido = false;
let tablaDispositivosPromise: Promise<void> | null = null;

export const ensurePushTargetsTable = async (): Promise<void> => {
  if (!tablaDispositivosPromise) {
    tablaDispositivosPromise = (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS notification_devices (
          token TEXT PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
          platform VARCHAR(10) NOT NULL CHECK (platform IN ('android', 'web')),
          disponible BOOLEAN NOT NULL DEFAULT FALSE,
          creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          actualizado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS notification_preferences (
          user_id INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
          promotions_enabled BOOLEAN NOT NULL DEFAULT FALSE,
          promotions_consent_at TIMESTAMPTZ,
          promotions_withdrawn_at TIMESTAMPTZ,
          promotions_due_at TIMESTAMPTZ,
          promotions_claimed_at TIMESTAMPTZ,
          promotions_last_sent_at TIMESTAMPTZ,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await pool.query(
        'ALTER TABLE notification_preferences ADD COLUMN IF NOT EXISTS promotions_consent_at TIMESTAMPTZ'
      );
      await pool.query(
        'ALTER TABLE notification_preferences ADD COLUMN IF NOT EXISTS promotions_withdrawn_at TIMESTAMPTZ'
      );
      await pool.query(
        'ALTER TABLE notification_devices ADD COLUMN IF NOT EXISTS disponible BOOLEAN NOT NULL DEFAULT FALSE'
      );
      await pool.query(
        'CREATE INDEX IF NOT EXISTS notification_devices_user_id_idx ON notification_devices(user_id)'
      );
      await pool.query(
        'CREATE INDEX IF NOT EXISTS notification_preferences_due_idx ON notification_preferences(promotions_due_at) WHERE promotions_enabled = TRUE'
      );
    })().catch(error => {
      tablaDispositivosPromise = null;
      throw error;
    });
  }
  await tablaDispositivosPromise;
};

const getMessagingClient = (): Messaging | null => {
  if (messagingClient !== undefined) return messagingClient;
  const credentialsJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (!credentialsJson) {
    if (!avisoConfiguracionEmitido) {
      console.warn('Firebase Push está desactivado: falta FIREBASE_SERVICE_ACCOUNT_JSON en el backend.');
      avisoConfiguracionEmitido = true;
    }
    messagingClient = null;
    return messagingClient;
  }

  let credentials: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(credentialsJson);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('La cuenta de servicio debe ser un objeto JSON.');
    }
    credentials = parsed as Record<string, unknown>;
  } catch {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON no contiene un JSON válido.');
  }

  const projectId = credentials.project_id;
  const clientEmail = credentials.client_email;
  const privateKey = credentials.private_key;
  if (typeof projectId !== 'string' || typeof clientEmail !== 'string' || typeof privateKey !== 'string') {
    throw new Error('La cuenta de servicio de Firebase no contiene los campos requeridos.');
  }

  const account: ServiceAccount = {
    projectId,
    clientEmail,
    privateKey: privateKey.replace(/\\n/g, '\n')
  };
  const app = getApps().find(candidate => candidate.name === 'llevalo-push')
    ?? initializeApp({ credential: cert(account), projectId }, 'llevalo-push');
  messagingClient = getMessaging(app);
  return messagingClient;
};

const sendToTargets = async (targets: PushTarget[], event: PushEvent): Promise<string[]> => {
  const messaging = getMessagingClient();
  if (!messaging || targets.length === 0) return [];

  const remainingSeconds = event.deadline
    ? Math.max(1, Math.ceil((Date.parse(event.deadline) - Date.now()) / 1000))
    : undefined;
  const ttlSeconds = event.kind === 'admin_payment_pending'
    || event.kind === 'admin_wallet_pending' || event.kind === 'admin_ad_pending'
    ? 604_800
    : remainingSeconds ?? 60;
  const messageData: Record<string, string> = {
    kind: event.kind,
    title: event.title,
    body: event.body
  };
  if (event.orderId !== undefined) messageData.orderId = String(event.orderId);
  if (event.walletTopUpId !== undefined) messageData.walletTopUpId = String(event.walletTopUpId);
  if (event.adId !== undefined) messageData.adId = String(event.adId);
  if (event.serviceType) messageData.serviceType = event.serviceType;
  if (event.deadline) messageData.deadline = event.deadline;

  const successfulTokens: string[] = [];
  for (let offset = 0; offset < targets.length; offset += 500) {
    const batch = targets.slice(offset, offset + 500);
    const androidTokens = batch.filter(target => target.platform === 'android').map(target => target.token);
    const webTokens = batch.filter(target => target.platform === 'web').map(target => target.token);
    const expiredTokens: string[] = [];

    const send = async (tokens: string[], platform: PushPlatform) => {
      if (tokens.length === 0) return;
      const message: MulticastMessage = platform === 'android'
        ? {
          tokens,
          data: messageData,
          notification: { title: event.title, body: event.body },
          android: {
            priority: 'high',
            ttl: ttlSeconds * 1000
          }
        }
        : {
          tokens,
          data: messageData,
          webpush: {
            headers: { TTL: String(ttlSeconds), Urgency: 'high' }
          }
        };
      const result = await messaging.sendEachForMulticast(message);
      result.responses.forEach((response, index) => {
        if (response.success) {
          successfulTokens.push(tokens[index]);
          return;
        }
        const code = response.error?.code ?? 'unknown';
        if (code === 'messaging/registration-token-not-registered' || code === 'messaging/invalid-registration-token') {
          expiredTokens.push(tokens[index]);
        } else {
          console.error(`Firebase Push falló para un dispositivo (${platform}, ${code}).`);
        }
      });
    };

    await Promise.all([
      send(androidTokens, 'android'),
      send(webTokens, 'web')
    ]);

    if (expiredTokens.length > 0) {
      await pool.query(
        'DELETE FROM notification_devices WHERE token = ANY($1::text[])',
        [expiredTokens]
      );
    }
  }
  return successfulTokens;
};

const promotionalMessages = {
  cliente: [
    { title: '¿Tienes algo que enviar?', body: 'Resuelve ese mandado o llega a tu próximo destino con Llévalo.' },
    { title: 'Haz espacio para tus planes', body: 'Si necesitas un envío o un viaje por Carabobo, aquí estamos para ayudarte.' },
    { title: 'Tu día puede ser más sencillo', body: 'Cuéntanos qué necesitas mover y revisa las opciones disponibles en Llévalo.' }
  ],
  repartidor: [
    { title: 'Una buena ruta puede empezar aquí', body: 'Cuando tengas tiempo, revisa el radar. Puede haber alguien esperando un servicio.' },
    { title: 'Tu próximo servicio te espera', body: 'Conéctate cuando te venga bien y descubre solicitudes cerca de ti.' },
    { title: 'Cada entrega cuenta', body: 'Hay personas que necesitan una mano. Entra a Llévalo cuando estés listo.' }
  ]
};

const horaLocalCaracas = (): number => Number(new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Caracas',
  hour: '2-digit',
  hourCycle: 'h23'
}).format(new Date()));

export const dispatchPromotionalNotifications = async (): Promise<void> => {
  await ensurePushTargetsTable();
  if (!getMessagingClient()) return;
  const hora = horaLocalCaracas();
  if (hora < 9 || hora >= 21) return;

  const claimed = await pool.query(
    `WITH due AS (
       SELECT user_id
       FROM notification_preferences
       WHERE promotions_enabled = TRUE
         AND promotions_due_at <= CURRENT_TIMESTAMP
         AND (promotions_claimed_at IS NULL
           OR promotions_claimed_at < CURRENT_TIMESTAMP - INTERVAL '30 minutes')
       ORDER BY promotions_due_at
       LIMIT 100
       FOR UPDATE SKIP LOCKED
     )
     UPDATE notification_preferences preference
     SET promotions_claimed_at = CURRENT_TIMESTAMP,
         updated_at = CURRENT_TIMESTAMP
     FROM due
     WHERE preference.user_id = due.user_id
     RETURNING preference.user_id`
  );
  const userIds = claimed.rows.map(row => Number(row.user_id));
  if (userIds.length === 0) return;

  const deviceResult = await pool.query(
    `SELECT preference.user_id, user_account.rol, device.token, device.platform
     FROM notification_preferences preference
     JOIN usuarios user_account ON user_account.id = preference.user_id
     JOIN notification_devices device ON device.user_id = preference.user_id
     WHERE preference.user_id = ANY($1::integer[])
       AND preference.promotions_enabled = TRUE
       AND user_account.rol IN ('cliente', 'repartidor')
       AND user_account.es_admin = FALSE`,
    [userIds]
  );
  const devices = deviceResult.rows as Array<{
    user_id: number;
    rol: 'cliente' | 'repartidor';
    token: string;
    platform: PushPlatform;
  }>;
  const notifiedUserIds = new Set<number>();
  const userIdsWithDevices = new Set(devices.map(device => Number(device.user_id)));

  for (const role of ['cliente', 'repartidor'] as const) {
    const targets = devices.filter(device => device.rol === role);
    if (targets.length === 0) continue;
    const message = promotionalMessages[role][Math.floor(Math.random() * promotionalMessages[role].length)];
    const sentTokens = await sendToTargets(targets, {
      kind: 'promotion',
      title: message.title,
      body: message.body
    });
    const sent = new Set(sentTokens);
    targets.forEach(target => {
      if (sent.has(target.token)) notifiedUserIds.add(Number(target.user_id));
    });
  }

  await pool.query(
    `UPDATE notification_preferences
     SET promotions_last_sent_at = CASE
           WHEN user_id = ANY($1::integer[]) THEN CURRENT_TIMESTAMP
           ELSE promotions_last_sent_at
         END,
         promotions_due_at = CASE
           WHEN user_id = ANY($1::integer[]) THEN CURRENT_TIMESTAMP + (7 + random() * 2) * INTERVAL '1 day'
           WHEN user_id = ANY($3::integer[]) THEN CURRENT_TIMESTAMP + INTERVAL '6 hours'
           ELSE CURRENT_TIMESTAMP + (7 + random() * 2) * INTERVAL '1 day'
         END,
         promotions_claimed_at = NULL,
         updated_at = CURRENT_TIMESTAMP
     WHERE user_id = ANY($2::integer[])`,
    [Array.from(notifiedUserIds), userIds, userIds.filter(userId => userIdsWithDevices.has(userId))]
  );
};

export const notifyDriversOfNewOrder = async (pedido: {
  id: number;
  tipo_servicio: string;
  tipo_vehiculo: 'moto' | 'carro';
  publicado_en: string | Date | null;
  origen_lat: number;
  origen_lon: number;
}): Promise<void> => {
  if (!pedido.publicado_en) return;
  const deadline = new Date(new Date(pedido.publicado_en).getTime() + 120_000).toISOString();
  const secondsRemaining = Math.ceil((Date.parse(deadline) - Date.now()) / 1000);
  if (secondsRemaining <= 0) return;
  const progress = Math.max(0, Math.min(12, Math.ceil(secondsRemaining / 10)));
  await ensurePushTargetsTable();
  const nearby = await pool.query(
    `SELECT token, platform, distancia FROM (
       SELECT user_id, token, platform, distancia,
              ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY distancia) AS dispositivo
       FROM (
         SELECT d.user_id, d.token, d.platform,
                6371.0 * 2 * ASIN(SQRT(LEAST(1,
                  POWER(SIN(RADIANS($2 - r.lat) / 2), 2)
                  + COS(RADIANS(r.lat)) * COS(RADIANS($2))
                  * POWER(SIN(RADIANS($3 - r.lon) / 2), 2)
                ))) AS distancia
         FROM notification_devices d
         JOIN usuarios u ON u.id = d.user_id
         JOIN repartidor_ubicaciones r ON r.repartidor_id = u.id
         WHERE u.rol = 'repartidor' AND d.disponible = TRUE
           AND u.tipo_vehiculo = $1
           AND r.actualizado_en > CURRENT_TIMESTAMP - INTERVAL '5 minutes'
       ) ubicaciones
     ) dispositivos
     WHERE dispositivo = 1 AND distancia <= 30
     ORDER BY distancia
     LIMIT 12`,
    [pedido.tipo_vehiculo, pedido.origen_lat, pedido.origen_lon]
  );
  const allDrivers = nearby.rows.length > 0 ? nearby : await pool.query(
    `SELECT d.token, d.platform
     FROM notification_devices d
     JOIN usuarios u ON u.id = d.user_id
     WHERE u.rol = 'repartidor' AND d.disponible = TRUE
       AND u.tipo_vehiculo = $1`,
    [pedido.tipo_vehiculo]
  );
  await sendToTargets(allDrivers.rows, {
    kind: 'driver_order',
    orderId: pedido.id,
    title: 'Nuevo trabajo en tu zona',
    body: `${pedido.tipo_servicio === 'viajes' ? 'Viaje' : 'Envío'} disponible · ${secondsRemaining}s\n${'█'.repeat(progress)}${'░'.repeat(12 - progress)}`,
    serviceType: pedido.tipo_servicio,
    deadline
  });
};

export const notifyAdminsOfPendingPayment = async (pedido: {
  id: number;
  clienteId: number;
  metodoPago: string;
}): Promise<void> => {
  await ensurePushTargetsTable();
  const result = await pool.query(
    `SELECT d.token, d.platform
     FROM notification_devices d
     JOIN usuarios u ON u.id = d.user_id
     WHERE u.es_admin = TRUE AND u.id <> $1`,
    [pedido.clienteId]
  );
  await sendToTargets(result.rows, {
    kind: 'admin_payment_pending',
    orderId: pedido.id,
    title: `Pago ${pedido.metodoPago === 'binance' ? 'Binance Pay' : 'móvil'} por verificar`,
    body: `Pedido ${codigoPedido(pedido.id)} · Revisa el comprobante de ${pedido.metodoPago === 'binance' ? 'Binance Pay' : 'Pago Móvil'}.`
  });
};

export const notifyAdminsOfPendingWalletTopUp = async (recarga: {
  id: number;
  repartidorId: number;
  montoUsd: number;
}): Promise<void> => {
  await ensurePushTargetsTable();
  const result = await pool.query(
    `SELECT d.token, d.platform
     FROM notification_devices d
     JOIN usuarios u ON u.id = d.user_id
     WHERE u.es_admin = TRUE AND u.id <> $1`,
    [recarga.repartidorId]
  );
  await sendToTargets(result.rows, {
    kind: 'admin_wallet_pending',
    walletTopUpId: recarga.id,
    title: 'Recarga de billetera por verificar',
    body: `Recarga #${recarga.id} · $${recarga.montoUsd.toFixed(2)} USD. Revisa el Pago Móvil.`
  });
};

export const notifyAdminsOfPendingAd = async (anuncio: {
  id: number;
  businessName: string;
}): Promise<void> => {
  await ensurePushTargetsTable();
  const result = await pool.query(
    `SELECT d.token, d.platform
     FROM notification_devices d
     JOIN usuarios u ON u.id = d.user_id
     WHERE u.es_admin = TRUE`
  );
  await sendToTargets(result.rows, {
    kind: 'admin_ad_pending',
    adId: anuncio.id,
    title: 'Nueva publicidad para revisar',
    body: `${anuncio.businessName} envió un anuncio para aprobación.`
  });
};

export const notifyDriverOfUpdate = async (
  driverId: number,
  orderId: number,
  title: string,
  body: string
): Promise<void> => {
  await ensurePushTargetsTable();
  const result = await pool.query(
    'SELECT token, platform FROM notification_devices WHERE user_id = $1 AND disponible = TRUE',
    [driverId]
  );
  await sendToTargets(result.rows, {
    kind: 'driver_update',
    orderId,
    title,
    body
  });
};
