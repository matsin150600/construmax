import { describe, expect, it } from 'vitest';
import { calcularReposicion } from './reposicion';
import type { CalculoReposicionInput } from './tipos';

const base: CalculoReposicionInput = {
  disponibleVenta: 15,
  enTransito: 0,
  reservado: 0,
  demandaDiaria: 6,
  plazoEntregaDias: 3,
  stockSeguridad: 12,
  coberturaAdicionalDias: 4,
  umbralCritico: 10,
  loteMinimo: 20,
  multiplo: 10,
};

describe('motor de reposición', () => {
  it('caso base: P=15 <= s=30, S=54, brecha=39, redondea a múltiplo 10 => 40', () => {
    const r = calcularReposicion(base);
    expect(r.estado).toBe('CALCULADO');
    expect(r.faltantes).toEqual([]);
    expect(r.resultado).toEqual({
      posicion: 15,
      puntoPedido: 30,
      nivelObjetivo: 54,
      brecha: 39,
      sugerencia: 'SUGERIR_COMPRA',
      cantidadSugerida: 40,
      prioridad: 'ALTA',
    });
  });

  it('considera el tránsito en la posición: 8 + 20 = 28 <= 30 => sugiere 30', () => {
    const r = calcularReposicion({ ...base, disponibleVenta: 8, enTransito: 20 });
    expect(r.resultado?.posicion).toBe(28);
    expect(r.resultado?.brecha).toBe(26);
    expect(r.resultado?.cantidadSugerida).toBe(30);
  });

  it('resta lo reservado de la posición', () => {
    const r = calcularReposicion({ ...base, disponibleVenta: 30, reservado: 8 });
    expect(r.resultado?.posicion).toBe(22);
    expect(r.resultado?.cantidadSugerida).toBe(40);
  });

  it('límite exacto P = s sigue sugiriendo compra', () => {
    const r = calcularReposicion({ ...base, disponibleVenta: 30, enTransito: 0, reservado: 0 });
    expect(r.resultado?.posicion).toBe(30);
    expect(r.resultado?.sugerencia).toBe('SUGERIR_COMPRA');
    expect(r.resultado?.brecha).toBe(24);
    expect(r.resultado?.cantidadSugerida).toBe(30);
  });

  it('P > s no sugiere compra', () => {
    const r = calcularReposicion({ ...base, disponibleVenta: 31 });
    expect(r.resultado).toMatchObject({
      posicion: 31,
      sugerencia: 'NO_REQUIERE_COMPRA',
      cantidadSugerida: 0,
      brecha: 0,
      prioridad: 'NINGUNA',
    });
  });

  it('control con posición 97 (40 + 65 − 8): no sugiere compra', () => {
    const r = calcularReposicion({ ...base, disponibleVenta: 40, enTransito: 65, reservado: 8 });
    expect(r.resultado?.posicion).toBe(97);
    expect(r.resultado?.sugerencia).toBe('NO_REQUIERE_COMPRA');
    expect(r.resultado?.cantidadSugerida).toBe(0);
  });

  it('respeta el lote mínimo cuando la brecha es menor', () => {
    const r = calcularReposicion({ ...base, disponibleVenta: 30, coberturaAdicionalDias: 1 });
    // S = 30 + 6 = 36, brecha = 6, lote mínimo 20 => 20 (ya es múltiplo de 10)
    expect(r.resultado?.brecha).toBe(6);
    expect(r.resultado?.cantidadSugerida).toBe(20);
  });

  it('redondea hacia arriba al múltiplo de compra', () => {
    const r = calcularReposicion({ ...base, disponibleVenta: 30, coberturaAdicionalDias: 1, loteMinimo: 21, multiplo: 10 });
    // max(6, 21) = 21 => 30
    expect(r.resultado?.cantidadSugerida).toBe(30);
  });

  it('calcula con precisión decimal sin errores de punto flotante', () => {
    const r = calcularReposicion({
      ...base,
      disponibleVenta: 1.1,
      enTransito: 0.2,
      reservado: 0,
      demandaDiaria: 0.3,
      plazoEntregaDias: 0.7,
      stockSeguridad: 0,
      coberturaAdicionalDias: 0,
      umbralCritico: 0.5,
      loteMinimo: 0,
      multiplo: 0.05,
    });
    // P = 1.3, s = 0.21, S = 0.21, brecha = 0 => cantidad 0
    expect(r.resultado?.posicion).toBe(1.3);
    expect(r.resultado?.puntoPedido).toBe(0.21);
    expect(r.resultado?.cantidadSugerida).toBe(0);
  });

  it('marca prioridad crítica cuando la posición no supera el umbral crítico', () => {
    const r = calcularReposicion({ ...base, disponibleVenta: 8, umbralCritico: 10 });
    expect(r.resultado?.prioridad).toBe('CRITICA');
    expect(r.resultado?.cantidadSugerida).toBe(50);
  });

  it('devuelve DATOS_INCOMPLETOS si falta el plazo de entrega, sin estimar', () => {
    const r = calcularReposicion({ ...base, plazoEntregaDias: null });
    expect(r.estado).toBe('DATOS_INCOMPLETOS');
    expect(r.resultado).toBeUndefined();
    expect(r.faltantes).toEqual([{ campo: 'plazoEntregaDias', etiqueta: 'Plazo de entrega' }]);
    expect(r.mensaje).toBe('No se puede calcular la reposición porque falta registrar: plazo de entrega.');
  });

  it('devuelve DATOS_INCOMPLETOS si faltan demanda diaria y plazo de entrega', () => {
    const r = calcularReposicion({ ...base, demandaDiaria: null, plazoEntregaDias: null });
    expect(r.estado).toBe('DATOS_INCOMPLETOS');
    expect(r.faltantes.map((f) => f.campo)).toEqual(['demandaDiaria', 'plazoEntregaDias']);
    expect(r.mensaje).toBe('No se puede calcular la reposición porque faltan registrar: demanda diaria y plazo de entrega.');
  });

  it('trata como faltantes los valores críticos no positivos', () => {
    const r = calcularReposicion({ ...base, demandaDiaria: 0, plazoEntregaDias: -2, multiplo: 0 });
    expect(r.estado).toBe('DATOS_INCOMPLETOS');
    expect(r.faltantes.map((f) => f.campo)).toEqual(['demandaDiaria', 'plazoEntregaDias', 'multiplo']);
  });

  it('no muta la entrada', () => {
    const entrada = { ...base };
    calcularReposicion(entrada);
    expect(entrada).toEqual(base);
  });
});
