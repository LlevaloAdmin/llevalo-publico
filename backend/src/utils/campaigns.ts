import { pool } from '../db';
import type { PoolClient } from 'pg';

export type CampaignBenefit = 'free_service' | 'fixed_discount' | 'percentage_discount' | 'banner';
export type CampaignAudience = 'all' | 'customers' | 'businesses';
export type CampaignService = 'all' | 'envios' | 'viajes';

export interface CampaignRow {
  id: number;
  titulo: string;
  descripcion: string;
  beneficio: CampaignBenefit;
  audiencia: CampaignAudience;
  servicio: CampaignService;
  descuento: number | string;
  descuento_maximo: number | string;
  usos_por_cuenta: number;
  presupuesto_total: number | string;
  presupuesto_disponible: number | string;
  solo_cuentas_nuevas: boolean;
  requiere_san_diego: boolean;
  activa: boolean;
  destino_url: string;
  inicio_en: Date | string | null;
  fin_en: Date | string | null;
  imagen_mime: string | null;
  codigo_sistema: string | null;
  creado_en: Date | string;
  actualizado_en: Date | string;
}

let tablasCampanasListas: Promise<void> | null = null;

export const asegurarTablasCampanas = (): Promise<void> => {
  if (!tablasCampanasListas) {
    tablasCampanasListas = pool.query(`
      ALTER TABLE usuarios
        ADD COLUMN IF NOT EXISTS cuenta_creada_en TIMESTAMPTZ;

      CREATE TABLE IF NOT EXISTS campanas (
        id SERIAL PRIMARY KEY,
        titulo VARCHAR(100) NOT NULL,
        descripcion VARCHAR(500) NOT NULL DEFAULT '',
        beneficio VARCHAR(30) NOT NULL CHECK (beneficio IN ('free_service', 'fixed_discount', 'percentage_discount', 'banner')),
        audiencia VARCHAR(20) NOT NULL DEFAULT 'all' CHECK (audiencia IN ('all', 'customers', 'businesses')),
        servicio VARCHAR(20) NOT NULL DEFAULT 'all' CHECK (servicio IN ('all', 'envios', 'viajes')),
        descuento NUMERIC(10,2) NOT NULL DEFAULT 0,
        descuento_maximo NUMERIC(10,2) NOT NULL DEFAULT 0,
        usos_por_cuenta INTEGER NOT NULL DEFAULT 1 CHECK (usos_por_cuenta BETWEEN 1 AND 100),
        presupuesto_total NUMERIC(12,2) NOT NULL DEFAULT 0,
        presupuesto_disponible NUMERIC(12,2) NOT NULL DEFAULT 0,
        solo_cuentas_nuevas BOOLEAN NOT NULL DEFAULT FALSE,
        requiere_san_diego BOOLEAN NOT NULL DEFAULT FALSE,
        activa BOOLEAN NOT NULL DEFAULT FALSE,
        destino_url TEXT NOT NULL DEFAULT '',
        imagen_mime VARCHAR(30),
        imagen_data BYTEA,
        codigo_sistema VARCHAR(50),
        inicio_en TIMESTAMPTZ,
        fin_en TIMESTAMPTZ,
        creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        actualizado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      ALTER TABLE campanas ADD COLUMN IF NOT EXISTS inicio_en TIMESTAMPTZ;
      ALTER TABLE campanas ADD COLUMN IF NOT EXISTS fin_en TIMESTAMPTZ;
      ALTER TABLE campanas ADD COLUMN IF NOT EXISTS codigo_sistema VARCHAR(50);
      CREATE UNIQUE INDEX IF NOT EXISTS campanas_codigo_sistema_idx
        ON campanas(codigo_sistema) WHERE codigo_sistema IS NOT NULL;
      INSERT INTO campanas
        (titulo, descripcion, beneficio, audiencia, servicio, descuento, descuento_maximo,
         usos_por_cuenta, presupuesto_total, presupuesto_disponible, solo_cuentas_nuevas,
         requiere_san_diego, activa, destino_url, codigo_sistema)
      SELECT 'Bienvenida San Diego', 'Dos servicios de envío o viaje sin costo para cuentas nuevas, dentro del municipio San Diego.',
             'free_service', 'customers', 'all', 0, 0, 2, 0, 0, TRUE, TRUE, FALSE,
             'https://llevalo.vercel.app/', 'bienvenida_san_diego'
      WHERE NOT EXISTS (SELECT 1 FROM campanas WHERE codigo_sistema = 'bienvenida_san_diego');
    `).then(() => undefined).catch(error => {
      tablasCampanasListas = null;
      throw error;
    });
  }
  return tablasCampanasListas;
};

export const calcularDescuentoCampana = (
  campaign: Pick<CampaignRow, 'beneficio' | 'descuento' | 'descuento_maximo'>,
  tarifa: number
): number => {
  if (!Number.isFinite(tarifa) || tarifa <= 0) return 0;
  if (campaign.beneficio === 'free_service') {
    const limite = Number(campaign.descuento_maximo);
    return Number(Math.min(tarifa, limite).toFixed(2));
  }
  if (campaign.beneficio === 'fixed_discount') {
    return Number(Math.min(tarifa, Number(campaign.descuento)).toFixed(2));
  }
  if (campaign.beneficio === 'percentage_discount') {
    return Number(Math.min(tarifa, tarifa * Number(campaign.descuento) / 100).toFixed(2));
  }
  return 0;
};

export const liberarReservaCampana = async (client: PoolClient, pedidoId: number): Promise<void> => {
  const reservation = await client.query(
    `SELECT campana_id, descuento FROM redenciones_campana
     WHERE pedido_id = $1 AND estado = 'reservada' FOR UPDATE`,
    [pedidoId]
  );
  if (!reservation.rows[0]) return;
  await client.query(
    `UPDATE redenciones_campana SET estado = 'liberada', actualizado_en = CURRENT_TIMESTAMP
     WHERE pedido_id = $1 AND estado = 'reservada'`,
    [pedidoId]
  );
  await client.query(
    `UPDATE campanas SET presupuesto_disponible = presupuesto_disponible + $2,
       actualizado_en = CURRENT_TIMESTAMP WHERE id = $1`,
    [reservation.rows[0].campana_id, reservation.rows[0].descuento]
  );
};

export const completarReservaCampana = async (client: PoolClient, pedidoId: number): Promise<void> => {
  await client.query(
    `UPDATE redenciones_campana SET estado = 'completada', actualizado_en = CURRENT_TIMESTAMP
     WHERE pedido_id = $1 AND estado = 'reservada'`,
    [pedidoId]
  );
};
