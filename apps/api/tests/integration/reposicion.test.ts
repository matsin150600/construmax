import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { auth, crearEntorno, sql, tokensPorRol, type EntornoPrueba, type RolPrueba } from '../helpers/entorno';

let entorno: EntornoPrueba;
let tokens: Record<RolPrueba, string>;

beforeAll(async () => {
  entorno = await crearEntorno();
  tokens = await tokensPorRol(entorno.app);
});

beforeEach(async () => {
  await entorno.reiniciar();
});

afterAll(async () => {
  await entorno.cerrar();
});

const PARAMETROS_ACR_COMPLETOS = {
  demandaDiaria: 3,
  plazoEntregaDias: 20,
  stockSeguridad: 6,
  coberturaAdicionalDias: 7,
  umbralCritico: 12,
  loteMinimo: 25,
  multiplo: 25,
};

describe('reposición calculada en el backend', () => {
  it('GET /api/reposicion calcula cada producto con sus parámetros y posición reales', async () => {
    const { app } = entorno;
    const res = await request(app).get('/api/reposicion').set(auth(tokens.ALMACEN));
    expect(res.status).toBe(200);

    const items = res.body as Array<Record<string, any>>;
    // Orden: sugerencias ALTA primero, luego datos incompletos, luego no requiere. YES-020 no aparece (sin saldo ni parámetros).
    expect(items.map((i) => i.sku)).toEqual(['CEM-001', 'TUB-004', 'ACR-002', 'ALM-016']);

    const cem = items.find((i) => i.sku === 'CEM-001')!;
    expect(cem.posicion).toEqual({ disponibleVenta: 8, enTransito: 30, reservado: 0 });
    expect(cem.alertaStockBajo).toBe(true);
    expect(cem.calculo.estado).toBe('CALCULADO');
    expect(cem.calculo.resultado).toEqual({
      posicion: 38,
      puntoPedido: 46,
      nivelObjetivo: 86,
      brecha: 48,
      sugerencia: 'SUGERIR_COMPRA',
      cantidadSugerida: 50,
      prioridad: 'ALTA',
    });

    const tub = items.find((i) => i.sku === 'TUB-004')!;
    // P = 13 disponibles + 18 en tránsito − 0 reservado = 31; s = 6×5 + 10 = 40; S = 40 + 6×6 = 76.
    expect(tub.posicion).toEqual({ disponibleVenta: 13, enTransito: 18, reservado: 0 });
    expect(tub.calculo.resultado).toEqual({
      posicion: 31,
      puntoPedido: 40,
      nivelObjetivo: 76,
      brecha: 45,
      sugerencia: 'SUGERIR_COMPRA',
      cantidadSugerida: 45,
      prioridad: 'ALTA',
    });

    const acr = items.find((i) => i.sku === 'ACR-002')!;
    expect(acr.calculo.estado).toBe('DATOS_INCOMPLETOS');
    expect(acr.calculo.resultado).toBeUndefined();
    expect(acr.calculo.faltantes).toEqual([{ campo: 'plazoEntregaDias', etiqueta: 'Plazo de entrega' }]);
    expect(acr.calculo.mensaje).toBe('No se puede calcular la reposición porque falta registrar: plazo de entrega.');
    expect(acr.parametros.plazoEntregaDias).toBeNull();

    const alm = items.find((i) => i.sku === 'ALM-016')!;
    // P = 60 > s = 2×7 + 5 = 19 → no requiere compra.
    expect(alm.calculo.resultado).toMatchObject({
      posicion: 60,
      puntoPedido: 19,
      nivelObjetivo: 29,
      sugerencia: 'NO_REQUIERE_COMPRA',
      cantidadSugerida: 0,
      prioridad: 'NINGUNA',
    });
  });

  it('el cálculo usa posiciones actualizadas: tras recibir CEM-001 la sugerencia cambia', async () => {
    const { app } = entorno;
    // Recibir 18 de CEM-001: disponible 26, en tránsito 12 → P = 38 (igual que antes: la mercadería pasa de tránsito a disponible).
    await request(app)
      .post('/api/recepciones')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'REC-REPO-0001', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 18 });
    const res = await request(app).get('/api/reposicion').set(auth(tokens.VENTAS));
    const cem = (res.body as Array<Record<string, any>>).find((i) => i.sku === 'CEM-001')!;
    expect(cem.posicion).toEqual({ disponibleVenta: 26, enTransito: 12, reservado: 0 });
    expect(cem.calculo.resultado).toMatchObject({ posicion: 38, cantidadSugerida: 50, prioridad: 'ALTA' });
    expect(cem.alertaStockBajo).toBe(false);

    // Una salida de 20 deja disponible 6 y en tránsito 12 → P = 18 ≤ umbral 18 → CRITICA, brecha = 86 − 18 = 68 → 70.
    await request(app)
      .post('/api/salidas')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'SAL-REPO-0001', sku: 'CEM-001', cantidad: 20 });
    const res2 = await request(app).get('/api/reposicion').set(auth(tokens.ALMACEN));
    const cem2 = (res2.body as Array<Record<string, any>>).find((i) => i.sku === 'CEM-001')!;
    expect(cem2.calculo.resultado).toEqual({
      posicion: 18,
      puntoPedido: 46,
      nivelObjetivo: 86,
      brecha: 68,
      sugerencia: 'SUGERIR_COMPRA',
      cantidadSugerida: 70,
      prioridad: 'CRITICA',
    });
    expect(cem2.alertaStockBajo).toBe(true);
    // Orden: CRITICA (CEM) → ALTA (TUB) → incompletos → no requiere.
    expect((res2.body as Array<Record<string, any>>).map((i) => i.sku)).toEqual(['CEM-001', 'TUB-004', 'ACR-002', 'ALM-016']);
  });
});

describe('simulador de reposición', () => {
  it('calcula en el servidor con posición 97 y devuelve el estado DATOS_INCOMPLETOS sin estimar', async () => {
    const { app } = entorno;

    const completo = {
      disponibleVenta: 40,
      enTransito: 65,
      reservado: 8,
      demandaDiaria: 15,
      plazoEntregaDias: 7,
      stockSeguridad: 20,
      coberturaAdicionalDias: 5,
      umbralCritico: 50,
      loteMinimo: 25,
      multiplo: 10,
    };

    // P = 40 + 65 − 8 = 97; s = 15×7 + 20 = 125; S = 125 + 75 = 200; brecha = 103 → múltiplo 10 → 110; ALTA (97 > 50).
    const res = await request(app).post('/api/reposicion/calcular').set(auth(tokens.VENTAS)).send(completo);
    expect(res.status).toBe(200);
    expect(res.body.estado).toBe('CALCULADO');
    expect(res.body.resultado).toEqual({
      posicion: 97,
      puntoPedido: 125,
      nivelObjetivo: 200,
      brecha: 103,
      sugerencia: 'SUGERIR_COMPRA',
      cantidadSugerida: 110,
      prioridad: 'ALTA',
    });
    expect(res.body.parametros).toMatchObject({ demandaDiaria: 15, plazoEntregaDias: 7 });

    // El mismo caso con umbral crítico 100 → prioridad CRITICA.
    const critico = await request(app)
      .post('/api/reposicion/calcular')
      .set(auth(tokens.VENTAS))
      .send({ ...completo, umbralCritico: 100 });
    expect(critico.body.resultado.prioridad).toBe('CRITICA');

    // Con P=97 y s=90 (demanda 10, plazo 7, SS 20): P > s → NO_REQUIERE_COMPRA.
    const noRequiere = await request(app)
      .post('/api/reposicion/calcular')
      .set(auth(tokens.VENTAS))
      .send({ ...completo, demandaDiaria: 10, umbralCritico: 50 });
    expect(noRequiere.body.resultado).toMatchObject({
      posicion: 97,
      puntoPedido: 90,
      nivelObjetivo: 140,
      brecha: 0,
      sugerencia: 'NO_REQUIERE_COMPRA',
      cantidadSugerida: 0,
      prioridad: 'NINGUNA',
    });

    // Límite exacto P = s: sugiere compra por la brecha hasta S.
    const limite = await request(app)
      .post('/api/reposicion/calcular')
      .set(auth(tokens.VENTAS))
      .send({ ...completo, disponibleVenta: 33, enTransito: 65, reservado: 8, demandaDiaria: 10, stockSeguridad: 20, coberturaAdicionalDias: 5, umbralCritico: 50 });
    // P = 90 = s (10×7 + 20) → S = 90 + 50 = 140 → brecha = 50 → 50; prioridad ALTA (90 > 50).
    expect(limite.body.resultado).toMatchObject({ posicion: 90, puntoPedido: 90, brecha: 50, cantidadSugerida: 50, sugerencia: 'SUGERIR_COMPRA' });

    // Datos faltantes: se devuelve 200 con estado DATOS_INCOMPLETOS nombrando cada campo.
    const incompleto = await request(app)
      .post('/api/reposicion/calcular')
      .set(auth(tokens.VENTAS))
      .send({ disponibleVenta: 10, enTransito: 0, reservado: 0, demandaDiaria: 3, stockSeguridad: 6 });
    expect(incompleto.status).toBe(200);
    expect(incompleto.body.estado).toBe('DATOS_INCOMPLETOS');
    expect(incompleto.body.resultado).toBeUndefined();
    expect(incompleto.body.faltantes.map((f: { campo: string }) => f.campo)).toEqual([
      'plazoEntregaDias',
      'coberturaAdicionalDias',
      'umbralCritico',
      'loteMinimo',
      'multiplo',
    ]);
    expect(incompleto.body.mensaje).toContain('plazo de entrega');
    expect(incompleto.body.mensaje).toContain('múltiplo de compra');

    // Valores inválidos para el DTO → 422.
    const negativo = await request(app)
      .post('/api/reposicion/calcular')
      .set(auth(tokens.VENTAS))
      .send({ ...completo, demandaDiaria: -2 });
    expect(negativo.status).toBe(422);
    expect(negativo.body.error.codigo).toBe('DATOS_INVALIDOS');

    const ceroDemanda = await request(app)
      .post('/api/reposicion/calcular')
      .set(auth(tokens.VENTAS))
      .send({ ...completo, demandaDiaria: 0 });
    expect(ceroDemanda.status).toBe(422);
  });
});

describe('parámetros de reposición por producto y ubicación', () => {
  it('COMPRAS completa los parámetros faltantes de ACR-002 y el producto pasa a CALCULADO', async () => {
    const { app, pool } = entorno;

    const antes = await request(app).get('/api/reposicion').set(auth(tokens.COMPRAS));
    expect((antes.body as Array<Record<string, any>>).find((i) => i.sku === 'ACR-002')!.calculo.estado).toBe('DATOS_INCOMPLETOS');

    const actualizado = await request(app)
      .put('/api/reposicion/parametros/acr-002')
      .set(auth(tokens.COMPRAS))
      .send(PARAMETROS_ACR_COMPLETOS);
    expect(actualizado.status).toBe(200);
    expect(actualizado.body).toMatchObject({ sku: 'ACR-002', nombre: 'Acero corrugado 3/8" x 9 m' });
    expect(actualizado.body.parametros).toEqual(PARAMETROS_ACR_COMPLETOS);
    // P = 45; s = 3×20 + 6 = 66; S = 66 + 3×7 = 87; brecha = 42 → max(42, 25) = 42 → ceil(42/25)=2 → 50; ALTA (45 > 12).
    expect(actualizado.body.calculo.estado).toBe('CALCULADO');
    expect(actualizado.body.calculo.resultado).toEqual({
      posicion: 45,
      puntoPedido: 66,
      nivelObjetivo: 87,
      brecha: 42,
      sugerencia: 'SUGERIR_COMPRA',
      cantidadSugerida: 50,
      prioridad: 'ALTA',
    });

    const despues = await request(app).get('/api/reposicion').set(auth(tokens.ADMIN));
    const acr = (despues.body as Array<Record<string, any>>).find((i) => i.sku === 'ACR-002')!;
    expect(acr.calculo.estado).toBe('CALCULADO');
    expect(acr.calculo.faltantes).toEqual([]);

    const fila = await sql<{ plazo_entrega_dias: string; actualizado_por: string }>(
      pool,
      `SELECT plazo_entrega_dias, actualizado_por FROM parametros_reposicion WHERE sku = 'ACR-002' AND id_ubicacion = 1`,
    );
    expect(fila[0]).toEqual({ plazo_entrega_dias: '20.000', actualizado_por: '2' });

    const eventos = await sql<{ tipo: string; entidad_id: string }>(
      pool,
      `SELECT tipo, entidad_id FROM eventos_auditoria WHERE tipo = 'PARAMETROS_REPOSICION_ACTUALIZADOS'`,
    );
    expect(eventos).toEqual([{ tipo: 'PARAMETROS_REPOSICION_ACTUALIZADOS', entidad_id: 'ACR-002' }]);
  });

  it('solo COMPRAS o ADMIN pueden guardar parámetros; valida cuerpo y producto', async () => {
    const { app } = entorno;
    const put = (sku: string, cuerpo: Record<string, unknown>, token: string) =>
      request(app).put(`/api/reposicion/parametros/${sku}`).set(auth(token)).send(cuerpo);

    for (const rol of ['ALMACEN', 'VENTAS'] as const) {
      const r = await put('ACR-002', PARAMETROS_ACR_COMPLETOS, tokens[rol]);
      expect(r.status).toBe(403);
      expect(r.body.error.codigo).toBe('ACCESO_DENEGADO');
    }

    const admin = await put('ACR-002', PARAMETROS_ACR_COMPLETOS, tokens.ADMIN);
    expect(admin.status).toBe(200);
    expect(admin.body.calculo.estado).toBe('CALCULADO');

    const plazoCero = await put('ACR-002', { ...PARAMETROS_ACR_COMPLETOS, plazoEntregaDias: 0 }, tokens.COMPRAS);
    expect(plazoCero.status).toBe(422);
    expect(plazoCero.body.error.codigo).toBe('DATOS_INVALIDOS');

    const faltante = await put('ACR-002', { demandaDiaria: 3 }, tokens.COMPRAS);
    expect(faltante.status).toBe(422);

    const skuInexistente = await put('NO-EXISTE', PARAMETROS_ACR_COMPLETOS, tokens.COMPRAS);
    expect(skuInexistente.status).toBe(404);
    expect(skuInexistente.body.error.codigo).toBe('PRODUCTO_NO_ENCONTRADO');

    const skuInvalido = await put('X', PARAMETROS_ACR_COMPLETOS, tokens.COMPRAS);
    expect(skuInvalido.status).toBe(422);
  });
});
