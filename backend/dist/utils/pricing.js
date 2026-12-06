"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.calcularTarifa = exports.tarifaPorKilometro = exports.calcularGananciaRepartidor = exports.esConfiguracionTarifasValida = exports.TARIFAS_POR_DEFECTO = exports.VIAJES_LARGOS_DESDE_KM = void 0;
exports.VIAJES_LARGOS_DESDE_KM = 25;
exports.TARIFAS_POR_DEFECTO = {
    enviosPorKm: 0.5,
    viajesDesde1KmPorKm: 0.28,
    viajesLargosPorKm: 0.38,
    viajesLargosDesdeKm: exports.VIAJES_LARGOS_DESDE_KM,
    tarifaMinima: 1.5,
    carroPorKm: 0.75,
    comisionPorcentaje: 0
};
const esConfiguracionTarifasValida = (value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value))
        return false;
    const tarifas = value;
    const montos = [
        tarifas.enviosPorKm,
        tarifas.viajesDesde1KmPorKm,
        tarifas.viajesLargosPorKm,
        tarifas.tarifaMinima,
        tarifas.carroPorKm
    ];
    return montos.every(monto => typeof monto === 'number' && Number.isFinite(monto) && monto > 0 && monto <= 1000)
        && typeof tarifas.comisionPorcentaje === 'number'
        && Number.isFinite(tarifas.comisionPorcentaje)
        && tarifas.comisionPorcentaje >= 0
        && tarifas.comisionPorcentaje <= 100;
};
exports.esConfiguracionTarifasValida = esConfiguracionTarifasValida;
const calcularGananciaRepartidor = (tarifa, comisionPorcentaje) => Number((tarifa * (1 - comisionPorcentaje / 100)).toFixed(2));
exports.calcularGananciaRepartidor = calcularGananciaRepartidor;
const tarifaPorKilometro = (tipoServicio, distanciaKm, tarifas = exports.TARIFAS_POR_DEFECTO, tipoVehiculo = 'moto') => {
    if (tipoVehiculo === 'carro')
        return tarifas.carroPorKm;
    if (tipoServicio !== 'viajes')
        return tarifas.enviosPorKm;
    return distanciaKm >= tarifas.viajesLargosDesdeKm
        ? tarifas.viajesLargosPorKm
        : tarifas.viajesDesde1KmPorKm;
};
exports.tarifaPorKilometro = tarifaPorKilometro;
const calcularTarifa = (tipoServicio, distanciaKm, tarifas = exports.TARIFAS_POR_DEFECTO, tipoVehiculo = 'moto') => {
    if (tipoServicio === 'viajes' && distanciaKm < 1) {
        return Number(tarifas.tarifaMinima.toFixed(2));
    }
    return Number(Math.max(tarifas.tarifaMinima, distanciaKm * (0, exports.tarifaPorKilometro)(tipoServicio, distanciaKm, tarifas, tipoVehiculo)).toFixed(2));
};
exports.calcularTarifa = calcularTarifa;
