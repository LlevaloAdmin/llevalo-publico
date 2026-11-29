"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.solicitudExpirada = exports.referenciaPagoValida = exports.metodoPagoRequiereRevisionManual = exports.estadoPagoAlCancelar = void 0;
const estadoPagoAlCancelar = (metodoPago, estadoPago) => {
    if (metodoPago === 'saldo_corporativo' && estadoPago === 'pagado')
        return 'reembolsado';
    if ((0, exports.metodoPagoRequiereRevisionManual)(metodoPago) && (estadoPago === 'pagado' || estadoPago === 'pendiente')) {
        return 'reembolso_pendiente';
    }
    return estadoPago;
};
exports.estadoPagoAlCancelar = estadoPagoAlCancelar;
const metodoPagoRequiereRevisionManual = (metodoPago) => metodoPago === 'pago_movil' || metodoPago === 'binance';
exports.metodoPagoRequiereRevisionManual = metodoPagoRequiereRevisionManual;
const referenciaPagoValida = (referencia, metodoPago = 'pago_movil') => metodoPago === 'binance'
    ? typeof referencia === 'string' && referencia.trim().length > 0 && referencia.trim().length <= 100
    : typeof referencia === 'string' && /^\d{1,10}$/.test(referencia);
exports.referenciaPagoValida = referenciaPagoValida;
const solicitudExpirada = (publicadoEn, ahora = Date.now()) => {
    const timestamp = publicadoEn instanceof Date
        ? publicadoEn.getTime()
        : typeof publicadoEn === 'string' ? Date.parse(publicadoEn) : Number.NaN;
    return Number.isFinite(timestamp) && ahora - timestamp >= 60_000;
};
exports.solicitudExpirada = solicitudExpirada;
