import { describe, expect, it } from 'vitest';
import { recepcionSchema, salidaSchema, nuevaOrdenSchema } from '../../src/modules/recepciones/recepciones.schemas';
import { simulacionSchema, parametrosSchema } from '../../src/modules/reposicion/reposicion.service';
import { validar } from '../../src/lib/validation';
import { esHttpError } from '../../src/lib/errors';
import { responderConsulta, SUGERENCIAS_ASISTENTE } from '../../src/modules/asistente/asistente.logic';

describe('validación de DTO de recepción', () => {
  it('normaliza identificadores a mayúsculas', () => {
    const dto = validar(recepcionSchema, {
      idMov: ' rec-test-0001 ',
      idOc: 'oc-2026-0001',
      numLinea: 1,
      cantidad: 12.5,
    });
    expect(dto).toEqual({ idMov: 'REC-TEST-0001', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 12.5 });
  });

  it.each([
    ['cantidad cero', { idMov: 'REC-1', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 0 }],
    ['cantidad negativa', { idMov: 'REC-1', idOc: 'OC-2026-0001', numLinea: 1, cantidad: -3 }],
    ['más de 3 decimales', { idMov: 'REC-1', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 1.0005 }],
    ['línea no entera', { idMov: 'REC-1', idOc: 'OC-2026-0001', numLinea: 1.5, cantidad: 1 }],
    ['orden con formato inválido', { idMov: 'REC-1', idOc: 'OC-2026-01', numLinea: 1, cantidad: 1 }],
    ['idMov con espacios', { idMov: 'REC 1', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 1 }],
    ['idMov demasiado corto', { idMov: 'R1', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 1 }],
  ])('rechaza %s con 422 DATOS_INVALIDOS', (_nombre, cuerpo) => {
    try {
      validar(recepcionSchema, cuerpo);
      throw new Error('La validación debió fallar');
    } catch (error) {
      expect(esHttpError(error)).toBe(true);
      if (esHttpError(error)) {
        expect(error.status).toBe(422);
        expect(error.codigo).toBe('DATOS_INVALIDOS');
        expect(Array.isArray(error.detalles)).toBe(true);
      }
    }
  });

  it('acepta cantidades con hasta 3 decimales', () => {
    const dto = validar(recepcionSchema, { idMov: 'REC-1', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 0.125 });
    expect(dto.cantidad).toBe(0.125);
  });
});

describe('validación de salidas y órdenes de compra', () => {
  it('normaliza el SKU de salida a mayúsculas', () => {
    const dto = validar(salidaSchema, { idMov: 'sal-01', sku: 'cem-001', cantidad: 2 });
    expect(dto).toMatchObject({ idMov: 'SAL-01', sku: 'CEM-001', cantidad: 2 });
  });

  it('rechaza una orden sin líneas o con precio negativo', () => {
    expect(() => validar(nuevaOrdenSchema, { idProveedor: 1, lineas: [] })).toThrow();
    expect(() =>
      validar(nuevaOrdenSchema, { idProveedor: 1, lineas: [{ sku: 'CEM-001', cantidad: 5, precioUnitario: -1 }] }),
    ).toThrow();
    expect(() =>
      validar(nuevaOrdenSchema, { idProveedor: 1, lineas: [{ sku: 'CEM-001', cantidad: 5, precioUnitario: 1.2345 }] }),
    ).toThrow();
  });
});

describe('validación de reposición', () => {
  it('el simulador admite parámetros nulos (se reportan como faltantes)', () => {
    const dto = validar(simulacionSchema, {
      disponibleVenta: 10,
      enTransito: 5,
      reservado: 0,
      demandaDiaria: 2,
      plazoEntregaDias: null,
    });
    expect(dto.plazoEntregaDias).toBeNull();
    expect(dto.stockSeguridad).toBeNull();
    expect(dto.multiplo).toBeNull();
  });

  it('rechaza valores negativos o no positivos donde corresponde con 422', () => {
    expect(() =>
      validar(simulacionSchema, { disponibleVenta: -1, enTransito: 0, reservado: 0 }),
    ).toThrow();
    expect(() =>
      validar(simulacionSchema, { disponibleVenta: 1, enTransito: 0, reservado: 0, demandaDiaria: 0 }),
    ).toThrow();
    expect(() =>
      validar(parametrosSchema, {
        demandaDiaria: 3,
        plazoEntregaDias: 0,
        stockSeguridad: 6,
        coberturaAdicionalDias: 7,
        umbralCritico: 12,
        loteMinimo: 25,
        multiplo: 25,
      }),
    ).toThrow();
  });
});

describe('lógica del asistente operativo (sin base de datos)', () => {
  it('no inventa datos ante consultas de futuro o externas', () => {
    const r = responderConsulta('¿Cuánto venderemos en 2030 según el clima?', {
      existencias: [],
      ordenes: [],
      reposicion: [],
      anioActual: 2026,
    });
    expect(r.tipo).toBe('DATOS_NO_REGISTRADOS');
    expect(r.sugerencias).toEqual(SUGERENCIAS_ASISTENTE);
    expect(r.respuesta).toContain('No realizo estimaciones');
  });

  it('devuelve ayuda ante un saludo', () => {
    const r = responderConsulta('Hola', { existencias: [], ordenes: [], reposicion: [], anioActual: 2026 });
    expect(r.tipo).toBe('AYUDA');
  });

  it('devuelve DATOS_NO_REGISTRADOS cuando no reconoce la consulta', () => {
    const r = responderConsulta('¿Quién ganó el partido?', {
      existencias: [],
      ordenes: [],
      reposicion: [],
      anioActual: 2026,
    });
    expect(r.tipo).toBe('DATOS_NO_REGISTRADOS');
  });
});
