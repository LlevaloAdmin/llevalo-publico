import { pool } from '../db';
import { RECARGO_NOCTURNO_POR_DEFECTO, TARIFAS_POR_DEFECTO, VIAJES_LARGOS_DESDE_KM } from './pricing';
import type { ConfiguracionTarifas, RecargosNocturnos } from './pricing';

interface ConfiguracionTarifasFila {
  envios_por_km: string | number;
  envios_medios_por_km: string | number;
  envios_largos_por_km: string | number;
  viajes_medio_por_km: string | number;
  viajes_corto_por_km: string | number;
  viajes_largo_por_km: string | number;
  tarifa_minima: string | number;
  carro_tarifa_minima: string | number;
  envios_moto_tarifa_minima: string | number;
  envios_carro_tarifa_minima: string | number;
  carro_por_km: string | number;
  carro_envios_por_km: string | number;
  carro_envios_medios_por_km: string | number;
  carro_envios_largos_por_km: string | number;
  carro_viajes_corto_por_km: string | number;
  carro_viajes_medio_por_km: string | number;
  carro_viajes_largo_por_km: string | number;
  comision_porcentaje: string | number;
  comision_moto_porcentaje: string | number;
  comision_carro_porcentaje: string | number;
  recargo_nocturno: RecargosNocturnos;
}

let configuracionLista: Promise<void> | null = null;

const asegurarTablaConfiguracion = () => {
  if (!configuracionLista) {
    configuracionLista = pool.query(`
      CREATE TABLE IF NOT EXISTS configuracion_tarifas (
        id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        envios_por_km NUMERIC(10, 2) NOT NULL DEFAULT 0.50,
        envios_medios_por_km NUMERIC(10, 2) NOT NULL DEFAULT 0.50,
        envios_largos_por_km NUMERIC(10, 2) NOT NULL DEFAULT 0.50,
        viajes_medio_por_km NUMERIC(10, 2) NOT NULL DEFAULT 0.28,
        viajes_corto_por_km NUMERIC(10, 2) NOT NULL DEFAULT 0.38,
        viajes_largo_por_km NUMERIC(10, 2) NOT NULL DEFAULT 0.28,
        tarifa_minima NUMERIC(10, 2) NOT NULL DEFAULT 1.50,
        carro_tarifa_minima NUMERIC(10, 2) DEFAULT 1.50,
        envios_moto_tarifa_minima NUMERIC(10, 2) DEFAULT 1.70,
        envios_carro_tarifa_minima NUMERIC(10, 2) DEFAULT 2.00,
        version_minimos_envios SMALLINT NOT NULL DEFAULT 0,
        carro_por_km NUMERIC(10, 2) NOT NULL DEFAULT 0.75,
        carro_envios_por_km NUMERIC(10, 2) DEFAULT 0.75,
        carro_envios_medios_por_km NUMERIC(10, 2) NOT NULL DEFAULT 0.75,
        carro_envios_largos_por_km NUMERIC(10, 2) NOT NULL DEFAULT 0.75,
        carro_viajes_corto_por_km NUMERIC(10, 2) DEFAULT 0.75,
        carro_viajes_medio_por_km NUMERIC(10, 2) NOT NULL DEFAULT 0.75,
        carro_viajes_largo_por_km NUMERIC(10, 2) DEFAULT 0.75,
        comision_porcentaje NUMERIC(5, 2) NOT NULL DEFAULT 0
          CHECK (comision_porcentaje >= 0 AND comision_porcentaje <= 100),
        comision_moto_porcentaje NUMERIC(5, 2) DEFAULT 0
          CHECK (comision_moto_porcentaje >= 0 AND comision_moto_porcentaje <= 100),
        comision_carro_porcentaje NUMERIC(5, 2) DEFAULT 0
          CHECK (comision_carro_porcentaje >= 0 AND comision_carro_porcentaje <= 100),
        recargo_nocturno JSONB NOT NULL DEFAULT '{"envios":{"moto":30,"carro":30},"viajes":{"moto":30,"carro":30}}'::jsonb,
        moneda_visualizacion VARCHAR(8) NOT NULL DEFAULT 'VES'
          CHECK (moneda_visualizacion IN ('VES', 'EUR', 'USDT')),
        actualizado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      ALTER TABLE configuracion_tarifas
        ADD COLUMN IF NOT EXISTS envios_medios_por_km NUMERIC(10, 2) NOT NULL DEFAULT 0.50;
      ALTER TABLE configuracion_tarifas
        ADD COLUMN IF NOT EXISTS viajes_medio_por_km NUMERIC(10, 2) NOT NULL DEFAULT 0.28;
      ALTER TABLE configuracion_tarifas
        ADD COLUMN IF NOT EXISTS carro_envios_medios_por_km NUMERIC(10, 2) NOT NULL DEFAULT 0.75;
      ALTER TABLE configuracion_tarifas
        ADD COLUMN IF NOT EXISTS carro_viajes_medio_por_km NUMERIC(10, 2) NOT NULL DEFAULT 0.75;
      ALTER TABLE configuracion_tarifas
        ADD COLUMN IF NOT EXISTS moneda_visualizacion VARCHAR(8) NOT NULL DEFAULT 'VES';
      ALTER TABLE configuracion_tarifas
        ADD COLUMN IF NOT EXISTS actualizado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP;
      ALTER TABLE configuracion_tarifas
        ADD COLUMN IF NOT EXISTS recargo_nocturno JSONB NOT NULL
        DEFAULT '{"envios":{"moto":30,"carro":30},"viajes":{"moto":30,"carro":30}}'::jsonb;
      ALTER TABLE configuracion_tarifas
        ADD COLUMN IF NOT EXISTS version_minimos_envios SMALLINT NOT NULL DEFAULT 0;
      ALTER TABLE configuracion_tarifas
        ADD COLUMN IF NOT EXISTS comision_porcentaje NUMERIC(5, 2) NOT NULL DEFAULT 0
        CHECK (comision_porcentaje >= 0 AND comision_porcentaje <= 100);
      ALTER TABLE configuracion_tarifas
        ADD COLUMN IF NOT EXISTS comision_moto_porcentaje NUMERIC(5, 2);
      ALTER TABLE configuracion_tarifas
        ADD COLUMN IF NOT EXISTS comision_carro_porcentaje NUMERIC(5, 2);
      UPDATE configuracion_tarifas
      SET comision_moto_porcentaje = COALESCE(comision_moto_porcentaje, comision_porcentaje, 0),
          comision_carro_porcentaje = COALESCE(comision_carro_porcentaje, comision_porcentaje, 0)
      WHERE comision_moto_porcentaje IS NULL OR comision_carro_porcentaje IS NULL;
      ALTER TABLE configuracion_tarifas
        ALTER COLUMN comision_moto_porcentaje SET DEFAULT 0,
        ALTER COLUMN comision_moto_porcentaje SET NOT NULL,
        ALTER COLUMN comision_carro_porcentaje SET DEFAULT 0,
        ALTER COLUMN comision_carro_porcentaje SET NOT NULL;
      ALTER TABLE configuracion_tarifas
        DROP CONSTRAINT IF EXISTS configuracion_tarifas_comision_moto_porcentaje_check;
      ALTER TABLE configuracion_tarifas
        ADD CONSTRAINT configuracion_tarifas_comision_moto_porcentaje_check
        CHECK (comision_moto_porcentaje >= 0 AND comision_moto_porcentaje <= 100);
      ALTER TABLE configuracion_tarifas
        DROP CONSTRAINT IF EXISTS configuracion_tarifas_comision_carro_porcentaje_check;
      ALTER TABLE configuracion_tarifas
        ADD CONSTRAINT configuracion_tarifas_comision_carro_porcentaje_check
        CHECK (comision_carro_porcentaje >= 0 AND comision_carro_porcentaje <= 100);
      ALTER TABLE configuracion_tarifas
        ADD COLUMN IF NOT EXISTS carro_por_km NUMERIC(10, 2) NOT NULL DEFAULT 0.75;
      ALTER TABLE configuracion_tarifas
        ADD COLUMN IF NOT EXISTS carro_tarifa_minima NUMERIC(10, 2);
      ALTER TABLE configuracion_tarifas
        ADD COLUMN IF NOT EXISTS envios_moto_tarifa_minima NUMERIC(10, 2);
      ALTER TABLE configuracion_tarifas
        ADD COLUMN IF NOT EXISTS envios_carro_tarifa_minima NUMERIC(10, 2);
      UPDATE configuracion_tarifas
      SET carro_tarifa_minima = COALESCE(carro_tarifa_minima, tarifa_minima, 1.50),
          envios_moto_tarifa_minima = COALESCE(envios_moto_tarifa_minima, tarifa_minima, 1.50),
          envios_carro_tarifa_minima = COALESCE(envios_carro_tarifa_minima, tarifa_minima, 1.50)
      WHERE carro_tarifa_minima IS NULL
         OR envios_moto_tarifa_minima IS NULL
         OR envios_carro_tarifa_minima IS NULL;
      ALTER TABLE configuracion_tarifas
        ALTER COLUMN carro_tarifa_minima SET DEFAULT 1.50,
        ALTER COLUMN carro_tarifa_minima SET NOT NULL,
        ALTER COLUMN envios_moto_tarifa_minima SET DEFAULT 1.70,
        ALTER COLUMN envios_moto_tarifa_minima SET NOT NULL,
        ALTER COLUMN envios_carro_tarifa_minima SET DEFAULT 2.00,
        ALTER COLUMN envios_carro_tarifa_minima SET NOT NULL;
      UPDATE configuracion_tarifas
      SET envios_moto_tarifa_minima = CASE
            WHEN envios_moto_tarifa_minima = 1.50 THEN 1.70
            ELSE envios_moto_tarifa_minima
          END,
          envios_carro_tarifa_minima = CASE
            WHEN envios_carro_tarifa_minima = 1.50 THEN 2.00
            ELSE envios_carro_tarifa_minima
          END,
          version_minimos_envios = 1
      WHERE version_minimos_envios = 0;
      ALTER TABLE configuracion_tarifas
        ADD COLUMN IF NOT EXISTS carro_envios_por_km NUMERIC(10, 2);
      ALTER TABLE configuracion_tarifas
        ADD COLUMN IF NOT EXISTS carro_viajes_corto_por_km NUMERIC(10, 2);
      ALTER TABLE configuracion_tarifas
        ADD COLUMN IF NOT EXISTS carro_viajes_largo_por_km NUMERIC(10, 2);
      ALTER TABLE configuracion_tarifas
        ADD COLUMN IF NOT EXISTS envios_largos_por_km NUMERIC(10, 2);
      ALTER TABLE configuracion_tarifas
        ADD COLUMN IF NOT EXISTS carro_envios_largos_por_km NUMERIC(10, 2);
      UPDATE configuracion_tarifas
      SET envios_largos_por_km = COALESCE(envios_largos_por_km, envios_por_km, 0.50),
          carro_envios_largos_por_km = COALESCE(carro_envios_largos_por_km, carro_envios_por_km, carro_por_km, 0.75)
      WHERE envios_largos_por_km IS NULL OR carro_envios_largos_por_km IS NULL;
      UPDATE configuracion_tarifas
      SET carro_envios_por_km = COALESCE(carro_envios_por_km, carro_por_km, 0.75),
          carro_viajes_corto_por_km = COALESCE(carro_viajes_corto_por_km, carro_por_km, 0.75),
          carro_viajes_largo_por_km = COALESCE(carro_viajes_largo_por_km, carro_por_km, 0.75)
      WHERE carro_envios_por_km IS NULL
         OR carro_viajes_corto_por_km IS NULL
         OR carro_viajes_largo_por_km IS NULL;
      ALTER TABLE configuracion_tarifas
        ALTER COLUMN envios_largos_por_km SET DEFAULT 0.50,
        ALTER COLUMN envios_largos_por_km SET NOT NULL,
        ALTER COLUMN carro_envios_largos_por_km SET DEFAULT 0.75,
        ALTER COLUMN carro_envios_largos_por_km SET NOT NULL,
        ALTER COLUMN carro_envios_por_km SET DEFAULT 0.75,
        ALTER COLUMN carro_envios_por_km SET NOT NULL,
        ALTER COLUMN carro_viajes_corto_por_km SET DEFAULT 0.75,
        ALTER COLUMN carro_viajes_corto_por_km SET NOT NULL,
        ALTER COLUMN carro_viajes_largo_por_km SET DEFAULT 0.75,
        ALTER COLUMN carro_viajes_largo_por_km SET NOT NULL;
      ALTER TABLE configuracion_tarifas
        DROP CONSTRAINT IF EXISTS configuracion_tarifas_moneda_visualizacion_check;
      ALTER TABLE configuracion_tarifas
        ADD CONSTRAINT configuracion_tarifas_moneda_visualizacion_check
        CHECK (moneda_visualizacion IN ('VES', 'EUR', 'USDT'));
      INSERT INTO configuracion_tarifas (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
    `).then(() => undefined).catch((error) => {
      configuracionLista = null;
      console.error('Error preparando la configuración de tarifas:', error);
      throw error;
    });
  }
  return configuracionLista;
};

const convertirFila = (fila: ConfiguracionTarifasFila): ConfiguracionTarifas => ({
  enviosPorKm: Number(fila.envios_por_km),
  enviosMediosPorKm: Number(fila.envios_medios_por_km),
  enviosLargosPorKm: Number(fila.envios_largos_por_km),
  viajesDesde1KmPorKm: Number(fila.viajes_largo_por_km),
  viajesMediosPorKm: Number(fila.viajes_medio_por_km),
  viajesLargosPorKm: Number(fila.viajes_corto_por_km),
  viajesMediosDesdeKm: 15,
  viajesLargosDesdeKm: VIAJES_LARGOS_DESDE_KM,
  tarifaMinima: Number(fila.tarifa_minima),
  carroTarifaMinima: Number(fila.carro_tarifa_minima),
  enviosMotoTarifaMinima: Number(fila.envios_moto_tarifa_minima),
  enviosCarroTarifaMinima: Number(fila.envios_carro_tarifa_minima),
  carroPorKm: Number(fila.carro_por_km),
  carroEnviosPorKm: Number(fila.carro_envios_por_km),
  carroEnviosMediosPorKm: Number(fila.carro_envios_medios_por_km),
  carroEnviosLargosPorKm: Number(fila.carro_envios_largos_por_km),
  carroViajesDesde1KmPorKm: Number(fila.carro_viajes_corto_por_km),
  carroViajesMediosPorKm: Number(fila.carro_viajes_medio_por_km),
  carroViajesLargosPorKm: Number(fila.carro_viajes_largo_por_km),
  comisionPorcentaje: Number(fila.comision_porcentaje),
  comisionMotoPorcentaje: Number(fila.comision_moto_porcentaje),
  comisionCarroPorcentaje: Number(fila.comision_carro_porcentaje),
  recargoNocturno: fila.recargo_nocturno ?? RECARGO_NOCTURNO_POR_DEFECTO
});

export const obtenerConfiguracionTarifas = async (): Promise<ConfiguracionTarifas> => {
  await asegurarTablaConfiguracion();
  const result = await pool.query(
    `SELECT envios_por_km, envios_medios_por_km, envios_largos_por_km,
            viajes_medio_por_km, viajes_corto_por_km, viajes_largo_por_km,
            tarifa_minima, carro_tarifa_minima, envios_moto_tarifa_minima,
            envios_carro_tarifa_minima, carro_por_km, carro_envios_por_km,
            carro_envios_medios_por_km, carro_envios_largos_por_km,
            carro_viajes_corto_por_km, carro_viajes_medio_por_km, carro_viajes_largo_por_km,
            comision_porcentaje, comision_moto_porcentaje, comision_carro_porcentaje,
            recargo_nocturno
     FROM configuracion_tarifas WHERE id = 1`
  );
  if (!result.rows[0]) return TARIFAS_POR_DEFECTO;
  return convertirFila(result.rows[0] as ConfiguracionTarifasFila);
};

export const guardarConfiguracionTarifas = async (
  configuracion: ConfiguracionTarifas
): Promise<ConfiguracionTarifas> => {
  await asegurarTablaConfiguracion();
  const result = await pool.query(
    `UPDATE configuracion_tarifas
     SET envios_por_km = $1, envios_medios_por_km = $2, envios_largos_por_km = $3,
         viajes_largo_por_km = $4, viajes_medio_por_km = $5, viajes_corto_por_km = $6,
         tarifa_minima = $7, carro_por_km = $8,
         carro_envios_por_km = $8, carro_envios_medios_por_km = $9, carro_envios_largos_por_km = $10,
         carro_viajes_largo_por_km = $11, carro_viajes_medio_por_km = $12, carro_viajes_corto_por_km = $13,
         carro_tarifa_minima = $14, envios_moto_tarifa_minima = $15,
         envios_carro_tarifa_minima = $16, comision_porcentaje = $17,
         comision_moto_porcentaje = $17, comision_carro_porcentaje = $18,
         recargo_nocturno = $19,
         moneda_visualizacion = 'VES', actualizado_en = CURRENT_TIMESTAMP
     WHERE id = 1
     RETURNING envios_por_km, envios_medios_por_km, envios_largos_por_km,
               viajes_medio_por_km, viajes_corto_por_km, viajes_largo_por_km,
               tarifa_minima, carro_tarifa_minima, envios_moto_tarifa_minima,
               envios_carro_tarifa_minima, carro_por_km, carro_envios_por_km,
               carro_envios_medios_por_km, carro_envios_largos_por_km,
               carro_viajes_corto_por_km, carro_viajes_medio_por_km, carro_viajes_largo_por_km,
               comision_porcentaje, comision_moto_porcentaje, comision_carro_porcentaje,
               recargo_nocturno`,
    [
      configuracion.enviosPorKm,
      configuracion.enviosMediosPorKm,
      configuracion.enviosLargosPorKm,
      configuracion.viajesDesde1KmPorKm,
      configuracion.viajesMediosPorKm,
      configuracion.viajesLargosPorKm,
      configuracion.tarifaMinima,
      configuracion.carroEnviosPorKm,
      configuracion.carroEnviosMediosPorKm,
      configuracion.carroEnviosLargosPorKm,
      configuracion.carroViajesLargosPorKm,
      configuracion.carroViajesMediosPorKm,
      configuracion.carroViajesDesde1KmPorKm,
      configuracion.carroTarifaMinima,
      configuracion.enviosMotoTarifaMinima,
      configuracion.enviosCarroTarifaMinima,
      configuracion.comisionMotoPorcentaje,
      configuracion.comisionCarroPorcentaje,
      JSON.stringify(configuracion.recargoNocturno)
    ]
  );
  return convertirFila(result.rows[0] as ConfiguracionTarifasFila);
};
