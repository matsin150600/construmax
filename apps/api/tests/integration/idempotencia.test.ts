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

describe('idempotencia de recepciones', () => {
  it('reenviar la misma operación devuelve 200 con replay y no duplica el ingreso', async () => {
    const { app, pool } = entorno;
    const cuerpo = { idMov: 'REC-IDEM-0001', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 5, observacion: 'Entrega parcial' };

    const primera = await request(app).post('/api/recepciones').set(auth(tokens.ALMACEN)).send(cuerpo);
    expect(primera.status).toBe(201);
    expect(primera.body).toMatchObject({ saldoAnterior: 8, saldoPosterior: 13, pendienteLinea: 25, estadoOrdenCompra: 'PARCIAL' });
    expect(primera.body.replay).toBeUndefined();

    const segunda = await request(app).post('/api/recepciones').set(auth(tokens.ALMACEN)).send(cuerpo);
    expect(segunda.status).toBe(200);
    expect(segunda.headers['idempotent-replay']).toBe('true');
    expect(segunda.body).toMatchObject({
      idMov: 'REC-IDEM-0001',
      replay: true,
      cantidad: 5,
      saldoAnterior: 8,
      saldoPosterior: 13,
      disponibleVenta: 13,
      pendienteLinea: 25,
      pendienteOrden: 25,
      estadoOrdenCompra: 'PARCIAL',
      alertasResueltas: 0,
    });

    // Una tercera reiteración tampoco duplica nada.
    const tercera = await request(app).post('/api/recepciones').set(auth(tokens.ALMACEN)).send(cuerpo);
    expect(tercera.status).toBe(200);
    expect(tercera.body.replay).toBe(true);

    const saldo = await sql<{ saldo_logico: string }>(
      pool,
      `SELECT saldo_logico FROM saldos_inventario WHERE sku = 'CEM-001' AND id_ubicacion = 1`,
    );
    expect(saldo[0]?.saldo_logico).toBe('13.000');
    const movimientos = await sql(pool, `SELECT id_mov FROM movimientos_kardex WHERE id_mov = 'REC-IDEM-0001'`);
    expect(movimientos).toHaveLength(1);
    const linea = await sql<{ cantidad_recibida: string; cantidad_pendiente: string }>(
      pool,
      `SELECT cantidad_recibida, cantidad_pendiente FROM lineas_orden_compra WHERE id_oc = 'OC-2026-0001' AND num_linea = 1`,
    );
    expect(linea[0]).toEqual({ cantidad_recibida: '5.000', cantidad_pendiente: '25.000' });

    // El reintento queda auditado como RECEPCION_REPLAY y no como una nueva recepción.
    const eventos = await sql<{ tipo: string }>(
      pool,
      `SELECT tipo FROM eventos_auditoria WHERE id_mov = 'REC-IDEM-0001' AND resultado = 'OK' ORDER BY id_evento`,
    );
    expect(eventos.map((e) => e.tipo)).toEqual(['RECEPCION_CONFIRMADA', 'RECEPCION_REPLAY', 'RECEPCION_REPLAY']);
  });

  it('reutilizar el identificador con un contenido distinto devuelve 409 ID_MOVIMIENTO_CONFLICTO', async () => {
    const { app, pool } = entorno;
    const cuerpo = { idMov: 'REC-IDEM-0002', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 5 };
    const primera = await request(app).post('/api/recepciones').set(auth(tokens.ALMACEN)).send(cuerpo);
    expect(primera.status).toBe(201);

    const otraCantidad = await request(app)
      .post('/api/recepciones')
      .set(auth(tokens.ALMACEN))
      .send({ ...cuerpo, cantidad: 6 });
    expect(otraCantidad.status).toBe(409);
    expect(otraCantidad.body.error.codigo).toBe('ID_MOVIMIENTO_CONFLICTO');
    expect(otraCantidad.body.error.detalles).toEqual({ idMov: 'REC-IDEM-0002' });

    const otraLinea = await request(app)
      .post('/api/recepciones')
      .set(auth(tokens.ALMACEN))
      .send({ ...cuerpo, numLinea: 2 });
    expect(otraLinea.status).toBe(409);
    expect(otraLinea.body.error.codigo).toBe('ID_MOVIMIENTO_CONFLICTO');

    const otraOrden = await request(app)
      .post('/api/recepciones')
      .set(auth(tokens.ALMACEN))
      .send({ ...cuerpo, idOc: 'OC-2026-0002' });
    expect(otraOrden.status).toBe(409);
    expect(otraOrden.body.error.codigo).toBe('ID_MOVIMIENTO_CONFLICTO');

    // El conflicto tampoco altera el saldo.
    const saldo = await sql<{ saldo_logico: string }>(pool, `SELECT saldo_logico FROM saldos_inventario WHERE sku = 'CEM-001'`);
    expect(saldo[0]?.saldo_logico).toBe('13.000');

    const conflictos = await sql<{ codigo_error: string }>(
      pool,
      `SELECT codigo_error FROM eventos_auditoria WHERE id_mov = 'REC-IDEM-0002' AND resultado = 'RECHAZADO'`,
    );
    expect(conflictos).toHaveLength(3);
    expect(conflictos.every((c) => c.codigo_error === 'ID_MOVIMIENTO_CONFLICTO')).toBe(true);
  });

  it('un identificador de una salida no puede reutilizarse en una recepción (y viceversa)', async () => {
    const { app } = entorno;
    const salida = await request(app)
      .post('/api/salidas')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'SAL-IDEM-0001', sku: 'ACR-002', cantidad: 2, motivo: 'Despacho a obra' });
    expect(salida.status).toBe(201);
    expect(salida.body).toMatchObject({ tipo: 'SALIDA', cantidad: -2, saldoAnterior: 45, saldoPosterior: 43 });

    const replaySalida = await request(app)
      .post('/api/salidas')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'SAL-IDEM-0001', sku: 'ACR-002', cantidad: 2 });
    expect(replaySalida.status).toBe(200);
    expect(replaySalida.headers['idempotent-replay']).toBe('true');
    expect(replaySalida.body).toMatchObject({ replay: true, saldoPosterior: 43 });

    const cruce = await request(app)
      .post('/api/recepciones')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'SAL-IDEM-0001', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 2 });
    expect(cruce.status).toBe(409);
    expect(cruce.body.error.codigo).toBe('ID_MOVIMIENTO_CONFLICTO');
  });

  it('el replay sigue funcionando aunque la orden ya esté cerrada', async () => {
    const { app } = entorno;
    const primera = await request(app)
      .post('/api/recepciones')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'REC-IDEM-0003', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 30 });
    expect(primera.status).toBe(201);
    expect(primera.body.estadoOrdenCompra).toBe('CERRADA');

    const replay = await request(app)
      .post('/api/recepciones')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'REC-IDEM-0003', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 30 });
    expect(replay.status).toBe(200);
    expect(replay.body).toMatchObject({ replay: true, estadoOrdenCompra: 'CERRADA', saldoPosterior: 38 });
  });
});

describe('recuperación de movimientos tras timeout', () => {
  it('GET /api/movimientos/:idMov devuelve el resultado registrado sin volver a ejecutar la operación', async () => {
    const { app, pool } = entorno;
    const cuerpo = { idMov: 'REC-RECUP-0001', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 7 };
    const primera = await request(app).post('/api/recepciones').set(auth(tokens.ALMACEN)).send(cuerpo);
    expect(primera.status).toBe(201);

    const recuperado = await request(app).get('/api/movimientos/REC-RECUP-0001').set(auth(tokens.VENTAS));
    expect(recuperado.status).toBe(200);
    expect(recuperado.body).toMatchObject({
      idMov: 'REC-RECUP-0001',
      recuperado: true,
      tipo: 'RECEPCION',
      idOc: 'OC-2026-0001',
      numLinea: 1,
      sku: 'CEM-001',
      cantidad: 7,
      saldoAnterior: 8,
      saldoPosterior: 15,
      disponibleVenta: 15,
      estadoOrdenCompra: 'PARCIAL',
      pendienteLinea: 23,
      pendienteOrden: 23,
      alertasResueltas: 0,
    });
    expect(recuperado.body.replay).toBeUndefined();

    // El identificador se normaliza a mayúsculas.
    const minusculas = await request(app).get('/api/movimientos/Rec-Recup-0001').set(auth(tokens.VENTAS));
    expect(minusculas.status).toBe(200);
    expect(minusculas.body.idMov).toBe('REC-RECUP-0001');

    // No se duplicó el saldo ni el movimiento.
    const saldo = await sql<{ saldo_logico: string }>(pool, `SELECT saldo_logico FROM saldos_inventario WHERE sku = 'CEM-001'`);
    expect(saldo[0]?.saldo_logico).toBe('15.000');
    const movs = await sql(pool, `SELECT 1 FROM movimientos_kardex WHERE id_oc = 'OC-2026-0001' AND id_mov <> 'REC-RECUP-0001'`);
    expect(movs).toHaveLength(0);

    // Tras un timeout, reenviar la recepción con el mismo idMov devuelve el replay (200).
    const reintento = await request(app).post('/api/recepciones').set(auth(tokens.ALMACEN)).send(cuerpo);
    expect(reintento.status).toBe(200);
    expect(reintento.body).toMatchObject({ replay: true, saldoPosterior: 15 });
  });

  it('devuelve 404 MOVIMIENTO_NO_ENCONTRADO para identificadores inexistentes o inválidos', async () => {
    const { app } = entorno;
    const inexistente = await request(app).get('/api/movimientos/REC-NO-EXISTE').set(auth(tokens.ALMACEN));
    expect(inexistente.status).toBe(404);
    expect(inexistente.body.error.codigo).toBe('MOVIMIENTO_NO_ENCONTRADO');

    const invalido = await request(app).get('/api/movimientos/$$').set(auth(tokens.ALMACEN));
    expect(invalido.status).toBe(404);
    expect(invalido.body.error.codigo).toBe('MOVIMIENTO_NO_ENCONTRADO');

    const sinSesion = await request(app).get('/api/movimientos/REC-2026-0001');
    expect(sinSesion.status).toBe(401);
    expect(sinSesion.body.error.codigo).toBe('NO_AUTENTICADO');
  });

  it('también recupera salidas registradas', async () => {
    const { app } = entorno;
    const salida = await request(app)
      .post('/api/salidas')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'SAL-RECUP-0001', sku: 'ALM-016', cantidad: 4 });
    expect(salida.status).toBe(201);

    const recuperado = await request(app).get('/api/movimientos/SAL-RECUP-0001').set(auth(tokens.ALMACEN));
    expect(recuperado.status).toBe(200);
    expect(recuperado.body).toMatchObject({
      idMov: 'SAL-RECUP-0001',
      recuperado: true,
      tipo: 'SALIDA',
      sku: 'ALM-016',
      cantidad: -4,
      saldoAnterior: 60,
      saldoPosterior: 56,
      disponibleVenta: 56,
      idOc: null,
      estadoOrdenCompra: null,
    });
  });
});
