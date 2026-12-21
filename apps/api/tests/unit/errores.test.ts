import { describe, expect, it } from 'vitest';
import { mapearErrorUnicidad } from '../../src/middleware/error-handler';

describe('mapeo de errores de unicidad de PostgreSQL (23505)', () => {
  it('traduce la PK del kardex a 409 ID_MOVIMIENTO_CONFLICTO', () => {
    expect(mapearErrorUnicidad({ code: '23505', constraint: 'movimientos_kardex_pkey' })).toEqual({
      codigo: 'ID_MOVIMIENTO_CONFLICTO',
      mensaje: expect.any(String),
    });
  });

  it('traduce la unicidad de idempotencia de OC a 409 ID_MOVIMIENTO_CONFLICTO', () => {
    expect(mapearErrorUnicidad({ code: '23505', constraint: 'uq_oc_id_mov_origen' })).toEqual({
      codigo: 'ID_MOVIMIENTO_CONFLICTO',
      mensaje: expect.any(String),
    });
  });

  it('cualquier otra violación de unicidad se traduce a 409 CONFLICTO_UNICIDAD', () => {
    expect(mapearErrorUnicidad({ code: '23505', constraint: 'productos_sku_key' })).toEqual({
      codigo: 'CONFLICTO_UNICIDAD',
      mensaje: expect.any(String),
    });
    expect(mapearErrorUnicidad({ code: '23505' })?.codigo).toBe('CONFLICTO_UNICIDAD');
  });

  it('no intercepta otros códigos de error ni valores no reconocidos', () => {
    expect(mapearErrorUnicidad({ code: '23503', constraint: 'fk_lineas_orden' })).toBeNull();
    expect(mapearErrorUnicidad({ code: '23514', constraint: 'ck_cantidad' })).toBeNull();
    expect(mapearErrorUnicidad(new Error('error genérico'))).toBeNull();
    expect(mapearErrorUnicidad(null)).toBeNull();
    expect(mapearErrorUnicidad(undefined)).toBeNull();
    expect(mapearErrorUnicidad('texto')).toBeNull();
  });
});
