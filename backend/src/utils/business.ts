import { pool } from '../db';

export interface BusinessProfile {
  usuario_id: number;
  nombre_empresa: string;
  direccion: string;
  lat: number | null;
  lon: number | null;
  indicaciones: string;
  activo: boolean;
  creado_en: Date | string;
  actualizado_en: Date | string;
}

let tablasEmpresaListas: Promise<void> | null = null;

export const asegurarTablasEmpresa = async (): Promise<void> => {
  if (!tablasEmpresaListas) {
    tablasEmpresaListas = pool.query(`
      ALTER TABLE usuarios
        ADD COLUMN IF NOT EXISTS es_empresa BOOLEAN NOT NULL DEFAULT FALSE;
      CREATE TABLE IF NOT EXISTS perfiles_empresa (
        usuario_id INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
        nombre_empresa VARCHAR(100) NOT NULL DEFAULT '',
        direccion TEXT NOT NULL DEFAULT '',
        lat DOUBLE PRECISION,
        lon DOUBLE PRECISION,
        indicaciones VARCHAR(300) NOT NULL DEFAULT '',
        activo BOOLEAN NOT NULL DEFAULT TRUE,
        creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        actualizado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS actividad_empresa (
        id BIGSERIAL PRIMARY KEY,
        cuenta_id INTEGER NOT NULL REFERENCES perfiles_empresa(usuario_id) ON DELETE CASCADE,
        actor_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        evento VARCHAR(60) NOT NULL,
        detalle VARCHAR(500) NOT NULL,
        creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS actividad_empresa_cuenta_idx
        ON actividad_empresa(cuenta_id, creado_en DESC);
      UPDATE usuarios u
      SET es_empresa = p.activo
      FROM perfiles_empresa p
      WHERE p.usuario_id = u.id AND u.es_empresa IS DISTINCT FROM p.activo;
    `).then(() => undefined).catch(error => {
      tablasEmpresaListas = null;
      throw error;
    });
  }
  await tablasEmpresaListas;
  await pool.query(`
    INSERT INTO perfiles_empresa (usuario_id, activo)
    SELECT id, TRUE FROM usuarios WHERE es_empresa = TRUE AND rol = 'cliente'
    ON CONFLICT (usuario_id) DO UPDATE
      SET activo = TRUE, actualizado_en = CURRENT_TIMESTAMP
      WHERE perfiles_empresa.activo = FALSE;
    UPDATE perfiles_empresa p
    SET activo = FALSE, actualizado_en = CURRENT_TIMESTAMP
    FROM usuarios u
    WHERE u.id = p.usuario_id AND (u.es_empresa = FALSE OR u.rol <> 'cliente') AND p.activo = TRUE;
  `);
};

// Límite simplificado de https://www.openstreetmap.org/relation/10833245 (ODbL 1.0).
const LIMITE_MUNICIPIO_SAN_DIEGO: ReadonlyArray<readonly [number, number]> = [
  [-67.9937196, 10.2649248], [-67.9931724, 10.2628767], [-67.9914343, 10.2621271],
  [-67.9905438, 10.2584321], [-67.9840958, 10.2577353], [-67.9828674, 10.2543727],
  [-67.9835647, 10.2467792], [-67.9815906, 10.2441793], [-67.9831463, 10.2384781],
  [-67.9834521, 10.2339566], [-67.9828513, 10.2323702], [-67.98412, 10.2282314],
  [-67.9812178, 10.2221788], [-67.9816899, 10.215342], [-67.9804266, 10.2095716],
  [-67.9823175, 10.2083309], [-67.9834306, 10.2054985], [-67.9850185, 10.2047725],
  [-67.9886475, 10.1998203], [-67.987344, 10.1988831], [-67.9874647, 10.196568],
  [-67.9861531, 10.1959661], [-67.9861584, 10.1918981], [-67.9844606, 10.1866763],
  [-67.9851553, 10.1819192], [-67.9862738, 10.1803682], [-67.9789627, 10.1823574],
  [-67.951633, 10.1868862], [-67.945126, 10.1893638], [-67.9314132, 10.1964782],
  [-67.9085849, 10.2156192], [-67.9099542, 10.2181691], [-67.9099944, 10.2209513],
  [-67.9125398, 10.2225166], [-67.9131782, 10.2248474], [-67.9154527, 10.2275398],
  [-67.9169923, 10.2280334], [-67.9174885, 10.230021], [-67.9193366, 10.2310927],
  [-67.9198918, 10.2325867], [-67.9226437, 10.2313461], [-67.9242155, 10.2334287],
  [-67.924937, 10.236092], [-67.9267797, 10.2353529], [-67.9290918, 10.236604],
  [-67.928904, 10.2387315], [-67.9305723, 10.2406398], [-67.9303658, 10.2428755],
  [-67.9318759, 10.2483417], [-67.9272759, 10.2553282], [-67.9287753, 10.2586076],
  [-67.9308915, 10.2601872], [-67.9314655, 10.2622432], [-67.9301552, 10.2649168],
  [-67.9312322, 10.2734337], [-67.9289335, 10.2748113], [-67.929529, 10.2782159],
  [-67.9256424, 10.2849114], [-67.9250014, 10.2915962], [-67.9255781, 10.2934937],
  [-67.9220831, 10.2965734], [-67.9191622, 10.3062268], [-67.9138005, 10.3140537],
  [-67.9124379, 10.3182865], [-67.913779, 10.3222157], [-67.9125801, 10.3233741],
  [-67.912505, 10.3253584], [-67.9163942, 10.3301451], [-67.9202458, 10.333119],
  [-67.9204685, 10.3383911], [-67.9246071, 10.3440193], [-67.9240224, 10.3481065],
  [-67.9249826, 10.3491329], [-67.9254735, 10.353782], [-67.9274476, 10.3571804],
  [-67.9285097, 10.3611329], [-67.9343033, 10.3608638], [-67.9383373, 10.3616131],
  [-67.941438, 10.3563572], [-67.9419959, 10.350563], [-67.9445869, 10.3472489],
  [-67.9449946, 10.3396075], [-67.9460782, 10.3371324], [-67.9489052, 10.3350109],
  [-67.9512602, 10.334726], [-67.9598647, 10.3384307], [-67.9634804, 10.3377499],
  [-67.9657227, 10.3351481], [-67.9682493, 10.3346785], [-67.9691827, 10.3336441],
  [-67.9720151, 10.3285461], [-67.9740268, 10.3264562], [-67.9743862, 10.322089],
  [-67.9760599, 10.318392], [-67.9746813, 10.31384], [-67.9721439, 10.309346],
  [-67.9727447, 10.3061925], [-67.9716799, 10.3047226], [-67.9730961, 10.3031102],
  [-67.9739061, 10.2972068], [-67.9746357, 10.296035], [-67.9763657, 10.2958477],
  [-67.9777122, 10.294478], [-67.9793215, 10.2947366], [-67.9830042, 10.2936282],
  [-67.9850158, 10.2911198], [-67.9856113, 10.288936], [-67.991724, 10.2823118],
  [-67.9926306, 10.2805595], [-67.9916167, 10.2784429], [-67.9913968, 10.2753128],
  [-67.9930424, 10.2705743], [-67.992827, 10.2669436], [-67.9937196, 10.2649248]
];

export const puntoEnSanDiego = (lat: number, lon: number): boolean => {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
  let dentro = false;
  for (let i = 0, j = LIMITE_MUNICIPIO_SAN_DIEGO.length - 1; i < LIMITE_MUNICIPIO_SAN_DIEGO.length; j = i++) {
    const [lonI, latI] = LIMITE_MUNICIPIO_SAN_DIEGO[i];
    const [lonJ, latJ] = LIMITE_MUNICIPIO_SAN_DIEGO[j];
    const area = (lon - lonI) * (latJ - latI) - (lat - latI) * (lonJ - lonI);
    if (Math.abs(area) < 1e-10
      && lon >= Math.min(lonI, lonJ) && lon <= Math.max(lonI, lonJ)
      && lat >= Math.min(latI, latJ) && lat <= Math.max(latI, latJ)) return true;
    const cruzado = (latI > lat) !== (latJ > lat)
      && lon < ((lonJ - lonI) * (lat - latI)) / (latJ - latI) + lonI;
    if (cruzado) dentro = !dentro;
  }
  return dentro;
};

export const puntoEnVenezuela = (lat: number, lon: number): boolean =>
  Number.isFinite(lat)
  && Number.isFinite(lon)
  && lat >= 0.5
  && lat <= 12.8
  && lon >= -73.5
  && lon <= -59.7;
