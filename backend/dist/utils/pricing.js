"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.calcularTarifa = exports.tarifaPorKilometro = exports.comisionPorTipoVehiculo = exports.calcularGananciaRepartidor = exports.esHorarioNocturnoCaracas = exports.esConfiguracionTarifasValida = exports.esRecargoNocturnoValido = exports.TARIFAS_POR_DEFECTO = exports.RECARGO_NOCTURNO_POR_DEFECTO = exports.VIAJES_LARGOS_DESDE_KM = void 0;
exports.VIAJES_LARGOS_DESDE_KM = 25;
exports.RECARGO_NOCTURNO_POR_DEFECTO = {
    envios: { moto: 30, carro: 30 },
    viajes: { moto: 30, carro: 30 }
};
exports.TARIFAS_POR_DEFECTO = {
    enviosPorKm: 0.5,
    enviosLargosPorKm: 0.5,
    viajesDesde1KmPorKm: 0.28,
    viajesLargosPorKm: 0.38,
    viajesLargosDesdeKm: exports.VIAJES_LARGOS_DESDE_KM,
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
    recargoNocturno: exports.RECARGO_NOCTURNO_POR_DEFECTO
};
const esRecargoNocturnoValido = (value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value))
        return false;
    const recargos = value;
    return ['envios', 'viajes'].every(servicio => {
        const porVehiculo = recargos[servicio];
        if (!porVehiculo || typeof porVehiculo !== 'object' || Array.isArray(porVehiculo))
            return false;
        const porcentajes = porVehiculo;
        return ['moto', 'carro'].every(vehiculo => {
            const porcentaje = porcentajes[vehiculo];
            return typeof porcentaje === 'number' && Number.isFinite(porcentaje) && porcentaje >= 0 && porcentaje <= 100;
        });
    });
};
exports.esRecargoNocturnoValido = esRecargoNocturnoValido;
const esConfiguracionTarifasValida = (value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value))
        return false;
    const tarifas = value;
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
        && (0, exports.esRecargoNocturnoValido)(tarifas.recargoNocturno);
};
exports.esConfiguracionTarifasValida = esConfiguracionTarifasValida;
const esHorarioNocturnoCaracas = (fecha) => {
    const horaLocal = Number(new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Caracas',
        hour: '2-digit',
        hourCycle: 'h23'
    }).format(fecha));
    return horaLocal >= 0 && horaLocal < 6;
};
exports.esHorarioNocturnoCaracas = esHorarioNocturnoCaracas;
const calcularGananciaRepartidor = (tarifa, comisionPorcentaje) => Number((tarifa * (1 - comisionPorcentaje / 100)).toFixed(2));
exports.calcularGananciaRepartidor = calcularGananciaRepartidor;
const comisionPorTipoVehiculo = (tipoVehiculo, tarifas = exports.TARIFAS_POR_DEFECTO) => tipoVehiculo === 'carro'
    ? tarifas.comisionCarroPorcentaje
    : tarifas.comisionMotoPorcentaje;
exports.comisionPorTipoVehiculo = comisionPorTipoVehiculo;
const tarifaPorKilometro = (tipoServicio, distanciaKm, tarifas = exports.TARIFAS_POR_DEFECTO, tipoVehiculo = 'moto') => {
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
exports.tarifaPorKilometro = tarifaPorKilometro;
const calcularTarifa = (tipoServicio, distanciaKm, tarifas = exports.TARIFAS_POR_DEFECTO, tipoVehiculo = 'moto', fechaSolicitud) => {
    const categoriaServicio = tipoServicio === 'viajes' ? 'viajes' : 'envios';
    const tarifaMinima = tipoServicio === 'viajes'
        ? tipoVehiculo === 'carro' ? tarifas.carroTarifaMinima : tarifas.tarifaMinima
        : tipoVehiculo === 'carro' ? tarifas.enviosCarroTarifaMinima : tarifas.enviosMotoTarifaMinima;
    let tarifaBase;
    if (tipoServicio === 'viajes' && distanciaKm < 1) {
        tarifaBase = tarifaMinima;
    }
    else {
        tarifaBase = Math.max(tarifaMinima, distanciaKm * (0, exports.tarifaPorKilometro)(tipoServicio, distanciaKm, tarifas, tipoVehiculo));
    }
    const porcentajeNocturno = fechaSolicitud && (0, exports.esHorarioNocturnoCaracas)(fechaSolicitud)
        ? tarifas.recargoNocturno[categoriaServicio][tipoVehiculo]
        : 0;
    return Number((tarifaBase * (1 + porcentajeNocturno / 100)).toFixed(2));
};
exports.calcularTarifa = calcularTarifa;
