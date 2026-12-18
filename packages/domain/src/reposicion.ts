import Decimal from 'decimal.js';
import type {
  CalculoReposicion,
  CalculoReposicionInput,
  CampoParametroReposicion,
  DatoFaltante,
  ParametrosReposicion,
  ResultadoCalculoReposicion,
} from './tipos';

/**
 * Motor de reposición (lógica pura, sin acceso a datos).
 *
 *   Posición        P = disponible para venta + en tránsito − reservado
 *   Punto de pedido s = demanda diaria × plazo de entrega + stock de seguridad
 *   Nivel objetivo  S = s + demanda diaria × cobertura adicional
 *
 * Si P > s no se sugiere compra. Si P <= s se sugiere reponer la brecha (S − P),
 * respetando el lote mínimo y redondeando al múltiplo de compra.
 *
 * Ningún parámetro se estima: si falta alguno se devuelve DATOS_INCOMPLETOS
 * indicando exactamente qué dato falta.
 */

export const CAMPOS_PARAMETROS: ReadonlyArray<{ campo: CampoParametroReposicion; etiqueta: string }> = [
  { campo: 'demandaDiaria', etiqueta: 'Demanda diaria' },
  { campo: 'plazoEntregaDias', etiqueta: 'Plazo de entrega' },
  { campo: 'stockSeguridad', etiqueta: 'Stock de seguridad' },
  { campo: 'coberturaAdicionalDias', etiqueta: 'Cobertura adicional' },
  { campo: 'umbralCritico', etiqueta: 'Umbral crítico' },
  { campo: 'loteMinimo', etiqueta: 'Lote mínimo' },
  { campo: 'multiplo', etiqueta: 'Múltiplo de compra' },
];

export const ETIQUETA_CAMPO_REPOSICION: Record<CampoParametroReposicion, string> = Object.fromEntries(
  CAMPOS_PARAMETROS.map((c) => [c.campo, c.etiqueta]),
) as Record<CampoParametroReposicion, string>;

/** Campos que deben ser estrictamente mayores que cero para poder calcular. */
const CAMPOS_POSITIVOS: ReadonlySet<CampoParametroReposicion> = new Set([
  'demandaDiaria',
  'plazoEntregaDias',
  'multiplo',
]);

const DECIMALES = 3;
const REDONDEO = Decimal.ROUND_HALF_UP;

function dec(valor: number | string): Decimal {
  return new Decimal(valor);
}

function aNumero(valor: Decimal): number {
  return valor.toDecimalPlaces(DECIMALES, REDONDEO).toNumber();
}

function esFaltanteOInvalido(campo: CampoParametroReposicion, valor: unknown): boolean {
  if (valor === null || valor === undefined) return true;
  if (typeof valor !== 'number' || !Number.isFinite(valor)) return true;
  if (CAMPOS_POSITIVOS.has(campo)) return valor <= 0;
  return valor < 0;
}

export function obtenerDatosFaltantes(input: Partial<CalculoReposicionInput>): DatoFaltante[] {
  const faltantes: DatoFaltante[] = [];
  for (const { campo, etiqueta } of CAMPOS_PARAMETROS) {
    if (esFaltanteOInvalido(campo, input[campo])) {
      faltantes.push({ campo, etiqueta });
    }
  }
  return faltantes;
}

export function mensajeDatosFaltantes(faltantes: DatoFaltante[]): string {
  const etiquetas = faltantes.map((f) => f.etiqueta.toLowerCase());
  const listado =
    etiquetas.length === 1
      ? etiquetas[0]
      : `${etiquetas.slice(0, -1).join(', ')} y ${etiquetas[etiquetas.length - 1]}`;
  const verbo = faltantes.length === 1 ? 'falta registrar' : 'faltan registrar';
  return `No se puede calcular la reposición porque ${verbo}: ${listado}.`;
}

export function calcularReposicion(input: CalculoReposicionInput): CalculoReposicion {
  const faltantes = obtenerDatosFaltantes(input);

  // La posición también debe ser válida; si no, se reporta como dato faltante.
  const posicionInvalida = [input.disponibleVenta, input.enTransito, input.reservado].some(
    (v) => typeof v !== 'number' || !Number.isFinite(v) || v < 0,
  );
  const faltantesPosicion: DatoFaltante[] = posicionInvalida
    ? [{ campo: 'demandaDiaria', etiqueta: 'Posición de stock (disponible, tránsito y reservado)' }]
    : [];

  if (faltantes.length > 0 || faltantesPosicion.length > 0) {
    const todos = [...faltantes, ...faltantesPosicion];
    const mensaje = posicionInvalida
      ? 'No se puede calcular la reposición porque la posición de stock no es válida.'
      : mensajeDatosFaltantes(faltantes);
    return { estado: 'DATOS_INCOMPLETOS', faltantes: todos, mensaje };
  }

  const d = dec(input.demandaDiaria as number);
  const l = dec(input.plazoEntregaDias as number);
  const ss = dec(input.stockSeguridad as number);
  const r = dec(input.coberturaAdicionalDias as number);
  const umbral = dec(input.umbralCritico as number);
  const loteMinimo = dec(input.loteMinimo as number);
  const multiplo = dec(input.multiplo as number);

  const posicion = dec(input.disponibleVenta).plus(input.enTransito).minus(input.reservado);
  const puntoPedido = d.times(l).plus(ss).toDecimalPlaces(DECIMALES, REDONDEO);
  const nivelObjetivo = puntoPedido.plus(d.times(r)).toDecimalPlaces(DECIMALES, REDONDEO);

  let resultado: ResultadoCalculoReposicion;

  if (posicion.greaterThan(puntoPedido)) {
    resultado = {
      posicion: aNumero(posicion),
      puntoPedido: aNumero(puntoPedido),
      nivelObjetivo: aNumero(nivelObjetivo),
      brecha: 0,
      sugerencia: 'NO_REQUIERE_COMPRA',
      cantidadSugerida: 0,
      prioridad: 'NINGUNA',
    };
  } else {
    const brecha = Decimal.max(0, nivelObjetivo.minus(posicion)).toDecimalPlaces(DECIMALES, REDONDEO);
    const base = Decimal.max(brecha, loteMinimo);
    const cantidad = base.div(multiplo).ceil().times(multiplo).toDecimalPlaces(DECIMALES, REDONDEO);
    resultado = {
      posicion: aNumero(posicion),
      puntoPedido: aNumero(puntoPedido),
      nivelObjetivo: aNumero(nivelObjetivo),
      brecha: aNumero(brecha),
      sugerencia: 'SUGERIR_COMPRA',
      cantidadSugerida: aNumero(cantidad),
      prioridad: posicion.lessThanOrEqualTo(umbral) ? 'CRITICA' : 'ALTA',
    };
  }

  const parametros: ParametrosReposicion = {
    demandaDiaria: input.demandaDiaria,
    plazoEntregaDias: input.plazoEntregaDias,
    stockSeguridad: input.stockSeguridad,
    coberturaAdicionalDias: input.coberturaAdicionalDias,
    umbralCritico: input.umbralCritico,
    loteMinimo: input.loteMinimo,
    multiplo: input.multiplo,
  };

  return { estado: 'CALCULADO', faltantes: [], resultado, parametros };
}
