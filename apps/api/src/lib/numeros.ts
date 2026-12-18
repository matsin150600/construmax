import Decimal from 'decimal.js';

/** Redondeo financiero/operativo a 3 decimales (mitad hacia arriba). */
export const REDONDEO = Decimal.ROUND_HALF_UP;

export function dec(valor: number | string | Decimal): Decimal {
  return valor instanceof Decimal ? valor : new Decimal(valor);
}

/** Convierte un NUMERIC de PostgreSQL (string) a número JSON. */
export function aNumero(valor: unknown): number {
  if (valor === null || valor === undefined) return 0;
  return Number(valor);
}

export function aNumeroONull(valor: unknown): number | null {
  if (valor === null || valor === undefined) return null;
  return Number(valor);
}

/** Normaliza una cantidad a la escala NUMERIC(12,3). */
export function aTresDecimales(valor: number | string | Decimal): string {
  return dec(valor).toDecimalPlaces(3, REDONDEO).toFixed(3);
}

/** Suma exacta en milésimas para precios y cantidades. */
export function sumar(a: number | string, b: number | string): Decimal {
  return dec(a).plus(b);
}

export function restar(a: number | string, b: number | string): Decimal {
  return dec(a).minus(b);
}

/** Formatea un número para mensajes en español (sin ceros innecesarios). */
export function fmt(valor: number | string | Decimal): string {
  const d = dec(valor).toDecimalPlaces(3, REDONDEO);
  const texto = d.isInteger() ? d.toFixed(0) : d.toFixed(3).replace(/0+$/, '').replace('.', ',');
  return texto;
}
