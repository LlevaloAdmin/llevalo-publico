export const MINIMO_RECARGA_BILLETERA_USD = 1;

export const billeteraRepartidorBloqueada = (saldoUsd: number, limiteDeudaUsd: number): boolean =>
  saldoUsd <= -limiteDeudaUsd;

export const minimoRecargaBilleteraUsd = (saldoUsd: number, limiteDeudaUsd: number): number =>
  billeteraRepartidorBloqueada(saldoUsd, limiteDeudaUsd)
    ? Number(Math.abs(saldoUsd).toFixed(2))
    : MINIMO_RECARGA_BILLETERA_USD;
