export const estadoPagoAlCancelar = (metodoPago: string, estadoPago: string): string => {
  if (metodoPago === 'saldo_corporativo' && estadoPago === 'pagado') return 'reembolsado';
  if (metodoPagoRequiereRevisionManual(metodoPago) && (estadoPago === 'pagado' || estadoPago === 'pendiente')) {
    return 'reembolso_pendiente';
  }
  return estadoPago;
};

export const metodoPagoRequiereRevisionManual = (metodoPago: string): boolean =>
  metodoPago === 'pago_movil' || metodoPago === 'binance';

export const metodoPagoDirectoRepartidor = (
  metodoPago: string
): metodoPago is 'efectivo' | 'pago_movil_repartidor' =>
  metodoPago === 'efectivo' || metodoPago === 'pago_movil_repartidor';

export const estadoPagoAlIniciarServicio = (metodoPago: string, estadoPago: string): string =>
  metodoPagoDirectoRepartidor(metodoPago) ? 'pagado' : estadoPago;

export const referenciaPagoValida = (referencia: unknown, metodoPago = 'pago_movil'): referencia is string =>
  metodoPago === 'binance'
    ? typeof referencia === 'string' && referencia.trim().length > 0 && referencia.trim().length <= 100
    : typeof referencia === 'string' && /^\d{1,10}$/.test(referencia);

export const solicitudExpirada = (
  publicadoEn: Date | string | null,
  ahora = Date.now()
): boolean => {
  const timestamp = publicadoEn instanceof Date
    ? publicadoEn.getTime()
    : typeof publicadoEn === 'string' ? Date.parse(publicadoEn) : Number.NaN;
  return Number.isFinite(timestamp) && ahora - timestamp >= 120_000;
};
