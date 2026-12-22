export const sanitizarPedidoParaUsuario = (
  pedido: Record<string, unknown>,
  incluirPagoMovilRepartidor = false
) => {
  const resultado = { ...pedido };
  delete resultado.cliente_cedula;
  delete resultado.repartidor_placa;
  delete resultado.repartidor_vehiculo_foto;
  if (!incluirPagoMovilRepartidor) {
    delete resultado.repartidor_pago_banco;
    delete resultado.repartidor_pago_telefono;
    delete resultado.repartidor_pago_cedula;
    delete resultado.repartidor_pago_titular;
  }
  return resultado;
};
