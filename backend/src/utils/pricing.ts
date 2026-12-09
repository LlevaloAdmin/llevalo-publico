export interface ConfiguracionTarifas {
  enviosPorKm: number;
  enviosLargosPorKm: number;
  viajesDesde1KmPorKm: number;
  viajesLargosPorKm: number;
  viajesLargosDesdeKm: number;
  tarifaMinima: number;
  carroTarifaMinima: number;
  enviosMotoTarifaMinima: number;
  enviosCarroTarifaMinima: number;
  carroEnviosPorKm: number;
  carroEnviosLargosPorKm: number;
  carroViajesDesde1KmPorKm: number;
  carroViajesLargosPorKm: number;
  carroPorKm?: number;
  comisionPorcentaje: number;
  comisionMotoPorcentaje: number;
  comisionCarroPorcentaje: number;
  recargoNocturno: RecargosNocturnos;
}

export type TipoVehiculo = 'moto' | 'carro';
export type TipoServicioTarifa = 'envios' | 'viajes';
export type RecargosNocturnos = Record<TipoServicioTarifa, Record<TipoVehiculo, number>>;

export const VIAJES_LARGOS_DESDE_KM = 25;

export const RECARGO_NOCTURNO_POR_DEFECTO: RecargosNocturnos = {
  envios: { moto: 30, carro: 30 },
  viajes: { moto: 30, carro: 30 }
};

export const TARIFAS_POR_DEFECTO: ConfiguracionTarifas = {
  enviosPorKm: 0.5,
  enviosLargosPorKm: 0.5,
  viajesDesde1KmPorKm: 0.28,
  viajesLargosPorKm: 0.38,
  viajesLargosDesdeKm: VIAJES_LARGOS_DESDE_KM,
  tarifaMinima: 1.5,
  carroTarifaMinima: 1.5,
  enviosMotoTarifaMinima: 1.7,
  enviosCarroTarifaMinima: 2,
  carroEnviosPorKm: 0.75,
  carroEnviosLargosPorKm: 0.75,
  carroViajesDesde1KmPorKm: 0.75,
  carroViajesLargosPorKm: 0.75,
  carroPorKm: 0.75,
  comisionPorcentaje: 0,
  comisionMotoPorcentaje: 0,
  comisionCarroPorcentaje: 0,
  recargoNocturno: RECARGO_NOCTURNO_POR_DEFECTO
};

export const esRecargoNocturnoValido = (value: unknown): value is RecargosNocturnos => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const recargos = value as Record<string, unknown>;
  return (['envios', 'viajes'] as const).every(servicio => {
    const porVehiculo = recargos[servicio];
    if (!porVehiculo || typeof porVehiculo !== 'object' || Array.isArray(porVehiculo)) return false;
    const porcentajes = porVehiculo as Record<string, unknown>;
    return (['moto', 'carro'] as const).every(vehiculo => {
      const porcentaje = porcentajes[vehiculo];
      return typeof porcentaje === 'number' && Number.isFinite(porcentaje) && porcentaje >= 0 && porcentaje <= 100;
    });
  });
};

export const esConfiguracionTarifasValida = (value: unknown): value is ConfiguracionTarifas => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const tarifas = value as Record<string, unknown>;
  const montos = [
    tarifas.enviosPorKm,
    tarifas.enviosLargosPorKm,
    tarifas.viajesDesde1KmPorKm,
    tarifas.viajesLargosPorKm,
    tarifas.tarifaMinima,
    tarifas.carroTarifaMinima,
    tarifas.enviosMotoTarifaMinima,
    tarifas.enviosCarroTarifaMinima,
    tarifas.carroEnviosPorKm,
    tarifas.carroEnviosLargosPorKm,
    tarifas.carroViajesDesde1KmPorKm,
    tarifas.carroViajesLargosPorKm
  ];
  return montos.every(monto => typeof monto === 'number' && Number.isFinite(monto) && monto > 0 && monto <= 1000)
    && [tarifas.comisionMotoPorcentaje, tarifas.comisionCarroPorcentaje]
      .every(comision => typeof comision === 'number'
        && Number.isFinite(comision)
        && comision >= 0
        && comision <= 100)
    && esRecargoNocturnoValido(tarifas.recargoNocturno);
};

export const esHorarioNocturnoCaracas = (fecha: Date): boolean => {
  const horaLocal = Number(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Caracas',
    hour: '2-digit',
    hourCycle: 'h23'
  }).format(fecha));
  return horaLocal >= 0 && horaLocal < 6;
};

export const calcularGananciaRepartidor = (tarifa: number, comisionPorcentaje: number): number =>
  Number((tarifa * (1 - comisionPorcentaje / 100)).toFixed(2));

export const comisionPorTipoVehiculo = (
  tipoVehiculo: TipoVehiculo,
  tarifas: ConfiguracionTarifas = TARIFAS_POR_DEFECTO
): number => tipoVehiculo === 'carro'
  ? tarifas.comisionCarroPorcentaje
  : tarifas.comisionMotoPorcentaje;

export const tarifaPorKilometro = (
  tipoServicio: string,
  distanciaKm: number,
  tarifas: ConfiguracionTarifas = TARIFAS_POR_DEFECTO,
  tipoVehiculo: TipoVehiculo = 'moto'
): number => {
  if (tipoServicio !== 'viajes') {
    const esEnvioLargo = distanciaKm >= tarifas.viajesLargosDesdeKm;
    if (tipoVehiculo === 'carro') {
      return esEnvioLargo ? tarifas.carroEnviosLargosPorKm : tarifas.carroEnviosPorKm;
    }
    return esEnvioLargo ? tarifas.enviosLargosPorKm : tarifas.enviosPorKm;
  }
  const esViajeLargo = distanciaKm >= tarifas.viajesLargosDesdeKm;
  if (tipoVehiculo === 'carro') {
    return esViajeLargo ? tarifas.carroViajesLargosPorKm : tarifas.carroViajesDesde1KmPorKm;
  }
  return esViajeLargo ? tarifas.viajesLargosPorKm : tarifas.viajesDesde1KmPorKm;
};

export const calcularTarifa = (
  tipoServicio: string,
  distanciaKm: number,
  tarifas: ConfiguracionTarifas = TARIFAS_POR_DEFECTO,
  tipoVehiculo: TipoVehiculo = 'moto',
  fechaSolicitud?: Date
): number => {
  const categoriaServicio: TipoServicioTarifa = tipoServicio === 'viajes' ? 'viajes' : 'envios';
  const tarifaMinima = tipoServicio === 'viajes'
    ? tipoVehiculo === 'carro' ? tarifas.carroTarifaMinima : tarifas.tarifaMinima
    : tipoVehiculo === 'carro' ? tarifas.enviosCarroTarifaMinima : tarifas.enviosMotoTarifaMinima;
  let tarifaBase: number;
  if (tipoServicio === 'viajes' && distanciaKm < 1) {
    tarifaBase = tarifaMinima;
  } else {
    tarifaBase = Math.max(
      tarifaMinima,
      distanciaKm * tarifaPorKilometro(tipoServicio, distanciaKm, tarifas, tipoVehiculo)
    );
  }
  const porcentajeNocturno = fechaSolicitud && esHorarioNocturnoCaracas(fechaSolicitud)
    ? tarifas.recargoNocturno[categoriaServicio][tipoVehiculo]
    : 0;
  return Number((tarifaBase * (1 + porcentajeNocturno / 100)).toFixed(2));
};
