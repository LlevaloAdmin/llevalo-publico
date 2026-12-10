const assert = require('node:assert/strict');
const test = require('node:test');
const {
  calcularTarifa,
  calcularGananciaRepartidor,
  codigoPedido,
  comisionPorTipoVehiculo,
  esConfiguracionTarifasValida,
  tarifaPorKilometro
} = {
  ...require('../dist/utils/pricing.js'),
  ...require('../dist/utils/orderCode.js')
};

test('selects short, medium, and long trip rates at 15 km and 35 km', () => {
  assert.equal(tarifaPorKilometro('viajes', 0.99), 0.28);
  assert.equal(tarifaPorKilometro('viajes', 1), 0.28);
  assert.equal(tarifaPorKilometro('viajes', 14.99), 0.28);
  assert.equal(tarifaPorKilometro('viajes', 15), 0.28);
  assert.equal(tarifaPorKilometro('viajes', 34.99), 0.28);
  assert.equal(tarifaPorKilometro('viajes', 35), 0.38);
});

test('selects each configured vehicle rate across all three service distance tiers', () => {
  const tarifas = {
    enviosPorKm: 0.6,
    enviosMediosPorKm: 0.5,
    enviosLargosPorKm: 0.4,
    viajesDesde1KmPorKm: 0.28,
    viajesMediosPorKm: 0.2,
    viajesLargosPorKm: 0.38,
    viajesMediosDesdeKm: 15,
    viajesLargosDesdeKm: 35,
    tarifaMinima: 1.5,
    carroTarifaMinima: 1.5,
    enviosMotoTarifaMinima: 1.7,
    enviosCarroTarifaMinima: 2,
    carroEnviosPorKm: 0.9,
    carroEnviosMediosPorKm: 0.8,
    carroEnviosLargosPorKm: 0.7,
    carroViajesDesde1KmPorKm: 0.75,
    carroViajesMediosPorKm: 0.65,
    carroViajesLargosPorKm: 0.75,
    carroPorKm: 0.75,
    comisionPorcentaje: 0,
    comisionMotoPorcentaje: 0,
    comisionCarroPorcentaje: 0
  };
  assert.equal(tarifaPorKilometro('envios', 14.99, tarifas), 0.6);
  assert.equal(tarifaPorKilometro('envios', 15, tarifas), 0.5);
  assert.equal(tarifaPorKilometro('envios', 34.99, tarifas), 0.5);
  assert.equal(tarifaPorKilometro('envios', 35, tarifas), 0.4);
  assert.equal(tarifaPorKilometro('envios', 14.99, tarifas, 'carro'), 0.9);
  assert.equal(tarifaPorKilometro('envios', 15, tarifas, 'carro'), 0.8);
  assert.equal(tarifaPorKilometro('envios', 34.99, tarifas, 'carro'), 0.8);
  assert.equal(tarifaPorKilometro('envios', 35, tarifas, 'carro'), 0.7);
  assert.equal(calcularTarifa('envios', 35, tarifas), 14);
  assert.equal(calcularTarifa('envios', 35, tarifas, 'carro'), 24.5);
});

test('charges the minimum for sub-kilometer trips and keeps the minimum floor', () => {
  assert.equal(calcularTarifa('viajes', 0.5), 1.5);
  assert.equal(calcularTarifa('viajes', 2), 1.5);
  assert.equal(calcularTarifa('viajes', 6), 1.68);
  assert.equal(calcularTarifa('viajes', 25), 7);
  assert.equal(calcularTarifa('envios', 1), 1.7);
  assert.equal(calcularTarifa('envios', 1, undefined, 'carro'), 2);
  assert.equal(calcularTarifa('envios', 6), 3);
});

test('uses the configured car delivery and trip rates', () => {
  assert.equal(tarifaPorKilometro('envios', 3, undefined, 'carro'), 0.75);
  assert.equal(calcularTarifa('envios', 4, undefined, 'carro'), 3);
  assert.equal(calcularTarifa('viajes', 2, undefined, 'carro'), 1.5);
  assert.equal(calcularTarifa('viajes', 0.5, undefined, 'carro'), 1.5);
  assert.equal(tarifaPorKilometro('viajes', 25, undefined, 'carro'), 0.75);
});

test('applies saved trip and delivery tariff values', () => {
  const tarifas = {
    enviosPorKm: 0.75,
    enviosMediosPorKm: 0.6,
    enviosLargosPorKm: 0.45,
    viajesDesde1KmPorKm: 0.3,
    viajesMediosPorKm: 0.25,
    viajesLargosPorKm: 0.5,
    viajesMediosDesdeKm: 15,
    viajesLargosDesdeKm: 35,
    tarifaMinima: 2,
    carroTarifaMinima: 4,
    enviosMotoTarifaMinima: 1.2,
    enviosCarroTarifaMinima: 3.4,
    carroEnviosPorKm: 0.9,
    carroEnviosMediosPorKm: 0.8,
    carroEnviosLargosPorKm: 0.65,
    carroViajesDesde1KmPorKm: 0.4,
    carroViajesMediosPorKm: 0.35,
    carroViajesLargosPorKm: 0.6,
    carroPorKm: 0.9,
    comisionPorcentaje: 0,
    comisionMotoPorcentaje: 10,
    comisionCarroPorcentaje: 20
  };
  assert.equal(tarifaPorKilometro('envios', 3, tarifas), 0.75);
  assert.equal(tarifaPorKilometro('envios', 15, tarifas), 0.6);
  assert.equal(tarifaPorKilometro('envios', 34.99, tarifas), 0.6);
  assert.equal(tarifaPorKilometro('envios', 35, tarifas), 0.45);
  assert.equal(tarifaPorKilometro('viajes', 0.5, tarifas), 0.3);
  assert.equal(tarifaPorKilometro('viajes', 1, tarifas), 0.3);
  assert.equal(tarifaPorKilometro('viajes', 15, tarifas), 0.25);
  assert.equal(tarifaPorKilometro('viajes', 35, tarifas), 0.5);
  assert.equal(tarifaPorKilometro('envios', 3, tarifas, 'carro'), 0.9);
  assert.equal(tarifaPorKilometro('envios', 15, tarifas, 'carro'), 0.8);
  assert.equal(tarifaPorKilometro('envios', 35, tarifas, 'carro'), 0.65);
  assert.equal(tarifaPorKilometro('viajes', 10, tarifas, 'carro'), 0.4);
  assert.equal(tarifaPorKilometro('viajes', 15, tarifas, 'carro'), 0.35);
  assert.equal(tarifaPorKilometro('viajes', 35, tarifas, 'carro'), 0.6);
  assert.equal(calcularTarifa('envios', 4, tarifas, 'carro'), 3.6);
  assert.equal(calcularTarifa('envios', 1, tarifas), 1.2);
  assert.equal(calcularTarifa('envios', 1, tarifas, 'carro'), 3.4);
  assert.equal(calcularTarifa('viajes', 0.5, tarifas, 'carro'), 4);
  assert.equal(calcularTarifa('viajes', 10, tarifas, 'carro'), 4);
  assert.equal(calcularTarifa('viajes', 35, tarifas, 'carro'), 21);
  assert.equal(calcularTarifa('envios', 4, tarifas), 3);
  assert.equal(calcularTarifa('viajes', 2, tarifas), 2);
  assert.equal(calcularTarifa('viajes', 10, tarifas), 3);
  assert.equal(calcularTarifa('viajes', 35, tarifas), 17.5);
  assert.equal(calcularTarifa('viajes', 0.5, { ...tarifas, viajesDesde1KmPorKm: 5 }), 2);
});

test('calculates courier earnings after applying the configured commission', () => {
  const tarifas = { comisionMotoPorcentaje: 12, comisionCarroPorcentaje: 20 };
  assert.equal(comisionPorTipoVehiculo('moto', tarifas), 12);
  assert.equal(comisionPorTipoVehiculo('carro', tarifas), 20);
  assert.equal(calcularGananciaRepartidor(10, comisionPorTipoVehiculo('moto', tarifas)), 8.8);
  assert.equal(calcularGananciaRepartidor(10, comisionPorTipoVehiculo('carro', tarifas)), 8);
  assert.equal(calcularGananciaRepartidor(10, 0), 10);
  assert.equal(calcularGananciaRepartidor(10, 12.5), 8.75);
  assert.equal(calcularGananciaRepartidor(1.5, 10), 1.35);
  assert.equal(calcularGananciaRepartidor(10, 100), 0);
});

test('validates tariff values and formats stable order codes', () => {
  assert.equal(esConfiguracionTarifasValida({
    enviosPorKm: 0.5,
    enviosMediosPorKm: 0.45,
    enviosLargosPorKm: 0.4,
    viajesDesde1KmPorKm: 0.28,
    viajesMediosPorKm: 0.25,
    viajesLargosPorKm: 0.38,
    tarifaMinima: 1.5,
    carroTarifaMinima: 1.5,
    enviosMotoTarifaMinima: 1.5,
    enviosCarroTarifaMinima: 1.5,
    carroEnviosPorKm: 0.75,
    carroEnviosMediosPorKm: 0.7,
    carroEnviosLargosPorKm: 0.65,
    carroViajesDesde1KmPorKm: 0.75,
    carroViajesMediosPorKm: 0.7,
    carroViajesLargosPorKm: 0.75,
    comisionPorcentaje: 0,
    comisionMotoPorcentaje: 0,
    comisionCarroPorcentaje: 0,
    recargoNocturno: {
      envios: { moto: 30, carro: 30 },
      viajes: { moto: 30, carro: 30 }
    }
  }), true);
  assert.equal(esConfiguracionTarifasValida({
    enviosPorKm: -1,
    viajesDesde1KmPorKm: 0.28,
    viajesLargosPorKm: 0.38,
    tarifaMinima: 1.5,
    carroTarifaMinima: 1.5,
    enviosMotoTarifaMinima: 1.5,
    enviosCarroTarifaMinima: 1.5,
    comisionPorcentaje: 0,
    comisionMotoPorcentaje: 0,
    comisionCarroPorcentaje: 0
  }), false);
  assert.equal(esConfiguracionTarifasValida({
    enviosPorKm: 0.5,
    viajesDesde1KmPorKm: 0.28,
    tarifaMinima: 1.5,
    comisionPorcentaje: 0,
    comisionMotoPorcentaje: 0,
    comisionCarroPorcentaje: 0
  }), false);
  assert.equal(esConfiguracionTarifasValida({
    enviosPorKm: 0.5,
    viajesDesde1KmPorKm: 0.28,
    viajesLargosPorKm: 0.38,
    tarifaMinima: 1.5,
    carroTarifaMinima: 1.5,
    enviosMotoTarifaMinima: 1.5,
    enviosCarroTarifaMinima: 1.5,
    carroEnviosPorKm: 0.75,
    carroViajesDesde1KmPorKm: 0.75,
    carroViajesLargosPorKm: 0.75,
    comisionPorcentaje: 0,
    comisionMotoPorcentaje: 0,
    comisionCarroPorcentaje: 100.01
  }), false);
  assert.equal(codigoPedido(39), 'LLV-000039');
  assert.equal(codigoPedido(1234567), 'LLV-1234567');
});

test('applies the configured nocturnal surcharge only between midnight and 6 AM in Caracas', () => {
  const tarifas = {
    ...require('../dist/utils/pricing.js').TARIFAS_POR_DEFECTO,
    recargoNocturno: {
      envios: { moto: 30, carro: 10 },
      viajes: { moto: 20, carro: 40 }
    }
  };
  assert.equal(calcularTarifa('envios', 10, tarifas, 'moto', new Date('2025-01-15T04:00:00.000Z')), 6.5);
  assert.equal(calcularTarifa('envios', 10, tarifas, 'carro', new Date('2025-01-15T04:00:00.000Z')), 8.25);
  assert.equal(calcularTarifa('viajes', 10, tarifas, 'moto', new Date('2025-01-15T04:00:00.000Z')), 3.36);
  assert.equal(calcularTarifa('viajes', 10, tarifas, 'moto', new Date('2025-01-15T10:00:00.000Z')), 2.8);
});
