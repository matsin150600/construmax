import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { auth, crearEntorno, tokensPorRol, type EntornoPrueba, type RolPrueba } from '../helpers/entorno';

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

async function preguntar(pregunta: string) {
  const res = await request(entorno.app)
    .post('/api/asistente/consulta')
    .set(auth(tokens.VENTAS))
    .send({ pregunta });
  expect(res.status).toBe(200);
  return res.body as { respuesta: string; tipo: string; sugerencias: string[] };
}

describe('asistente operativo determinista', () => {
  it('responde si se puede vender una cantidad según el disponible real (no el saldo lógico)', async () => {
    const no = await preguntar('¿Puedo vender 15 unidades del tubo PVC?');
    expect(no.tipo).toBe('CONSULTA');
    expect(no.respuesta).toContain('No.');
    expect(no.respuesta).toContain('13');
    expect(no.respuesta).toContain('15');
    expect(no.respuesta).toContain('3 están en revisión física');
    expect(no.respuesta).toContain('no se pueden vender');

    const si = await preguntar('¿Puedo vender 10 unidades del tubo PVC?');
    expect(si.tipo).toBe('CONSULTA');
    expect(si.respuesta).toContain('Sí.');
    expect(si.respuesta).toContain('alcanzan');
  });

  it('describe la situación del cemento con alerta, tránsito y sugerencia de reposición', async () => {
    const r = await preguntar('¿Cuál es la situación del cemento Portland?');
    expect(r.tipo).toBe('CONSULTA');
    expect(r.respuesta).toContain('CEM-001');
    expect(r.respuesta).toContain('saldo lógico 8');
    expect(r.respuesta).toContain('en revisión física 0');
    expect(r.respuesta).toContain('disponible para venta 8');
    expect(r.respuesta).toContain('en tránsito 30');
    expect(r.respuesta).toContain('alerta de stock bajo activa');
    expect(r.respuesta).toContain('se sugiere comprar 50');
  });

  it('informa el pendiente de recepción por orden de compra abierta', async () => {
    const r = await preguntar('¿Cuánto cemento está pendiente de recibir?');
    expect(r.tipo).toBe('CONSULTA');
    expect(r.respuesta).toContain('30');
    expect(r.respuesta).toContain('OC-2026-0001');
    expect(r.respuesta).toContain('Cementos Andinos S.A.C.');
    expect(r.respuesta).toContain('no forman parte del saldo lógico');
  });

  it('no estima reposición cuando faltan datos: nombra el dato faltante', async () => {
    const r = await preguntar('¿Cuánto debo reponer de acero corrugado?');
    expect(r.tipo).toBe('CONSULTA');
    expect(r.respuesta).toContain('No puedo calcular la reposición de ACR-002');
    expect(r.respuesta).toContain('plazo de entrega');
    expect(r.respuesta).toContain('No se estiman valores faltantes');
  });

  it('resume productos que requieren reposición y los que tienen datos incompletos', async () => {
    const r = await preguntar('¿Qué productos debo reponer?');
    expect(r.tipo).toBe('CONSULTA');
    expect(r.respuesta).toContain('CEM-001 50');
    expect(r.respuesta).toContain('TUB-004 45');
    expect(r.respuesta).toContain('prioridad alta');
    expect(r.respuesta).toContain('ACR-002');
    expect(r.respuesta).toContain('plazo de entrega');
  });

  it('resume stock bajo, revisión física y órdenes abiertas', async () => {
    const r = await preguntar('¿Hay productos con stock bajo?');
    expect(r.tipo).toBe('CONSULTA');
    expect(r.respuesta).toContain('Stock bajo: CEM-001');
    expect(r.respuesta).toContain('umbral 18');
    expect(r.respuesta).toContain('En revisión física: TUB-004');
    expect(r.respuesta).toContain('3 u. en revisión');
    expect(r.respuesta).toContain('OC-2026-0001');
    expect(r.respuesta).toContain('OC-2026-0002');
  });

  it('explica la revisión física de un producto bloqueado', async () => {
    const r = await preguntar('¿Por qué está bloqueado el tubo PVC?');
    expect(r.tipo).toBe('CONSULTA');
    expect(r.respuesta).toContain('TUB-004 tiene 3 UNID en revisión física');
    expect(r.respuesta).toContain('disponible para venta es 13 UNID');
    expect(r.respuesta).toContain('saldo lógico 16 − 3 en revisión');
  });

  it('indica cuando un producto no tiene movimientos registrados', async () => {
    const r = await preguntar('¿Cuánto yeso hay?');
    expect(r.tipo).toBe('CONSULTA');
    expect(r.respuesta).toContain('YES-020');
    expect(r.respuesta).toContain('no tiene movimientos registrados');
  });

  it('no inventa datos: consultas de futuro, clima o tipo de cambio devuelven DATOS_NO_REGISTRADOS', async () => {
    for (const pregunta of [
      '¿Cuánto venderemos en 2027?',
      '¿Cuál será el pronóstico de demanda del próximo año?',
      '¿Cómo estará el tipo de cambio del dólar?',
      '¿Lloverá mañana en Lima?',
    ]) {
      const r = await preguntar(pregunta);
      expect(r.tipo, pregunta).toBe('DATOS_NO_REGISTRADOS');
      expect(r.respuesta).toContain('No tengo ese dato registrado');
      expect(r.respuesta).toContain('No realizo estimaciones');
    }
  });

  it('saluda y ofrece ayuda sin inventar información', async () => {
    const r = await preguntar('Hola');
    expect(r.tipo).toBe('AYUDA');
    expect(r.sugerencias.length).toBeGreaterThanOrEqual(3);
  });

  it('refleja los cambios reales tras una recepción', async () => {
    await request(entorno.app)
      .post('/api/recepciones')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'REC-ASIS-0001', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 18 });
    const r = await preguntar('¿Cuánto cemento está pendiente de recibir?');
    expect(r.respuesta).toContain('12');
    expect(r.respuesta).toContain('OC-2026-0001');
    expect(r.respuesta).toContain('parcial');

    const situacion = await preguntar('¿Cuál es la situación del cemento Portland?');
    expect(situacion.respuesta).toContain('disponible para venta 26');
    expect(situacion.respuesta).not.toContain('alerta de stock bajo activa');
  });

  it('valida la pregunta (422) y exige sesión (401)', async () => {
    const { app } = entorno;
    const corta = await request(app).post('/api/asistente/consulta').set(auth(tokens.VENTAS)).send({ pregunta: 'a' });
    expect(corta.status).toBe(422);
    expect(corta.body.error.codigo).toBe('DATOS_INVALIDOS');

    const vacia = await request(app).post('/api/asistente/consulta').set(auth(tokens.VENTAS)).send({});
    expect(vacia.status).toBe(422);

    const sinSesion = await request(app).post('/api/asistente/consulta').send({ pregunta: 'Hola' });
    expect(sinSesion.status).toBe(401);
  });
});
