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

describe('salidas por despacho y alertas de stock bajo', () => {
  it('descuenta stock, activa la alerta al quedar en o bajo el umbral y bloquea el exceso', async () => {
    const { app, pool } = entorno;

    // ALM-016: saldo 60, umbral crítico 8. Una salida de 53 deja disponible 7 ≤ 8.
    const salida = await request(app)
      .post('/api/salidas')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'SAL-ALM-0001', sku: 'ALM-016', cantidad: 53, motivo: 'Despacho a obra Los Olivos' });
    expect(salida.status).toBe(201);
    expect(salida.body).toMatchObject({
      idMov: 'SAL-ALM-0001',
      tipo: 'SALIDA',
      sku: 'ALM-016',
      cantidad: -53,
      saldoAnterior: 60,
      saldoPosterior: 7,
      disponibleVenta: 7,
      alertasActivadas: 1,
      alertasResueltas: 0,
      idOc: null,
      estadoOrdenCompra: null,
    });

    const alertas = await sql<{ estado: string; umbral: string; saldo_al_activar: string; id_mov_activacion: string }>(
      pool,
      `SELECT estado, umbral, saldo_al_activar, id_mov_activacion FROM alertas_stock WHERE sku = 'ALM-016'`,
    );
    expect(alertas).toEqual([{ estado: 'ACTIVA', umbral: '8.000', saldo_al_activar: '7.000', id_mov_activacion: 'SAL-ALM-0001' }]);

    const evento = await sql<{ tipo: string }>(
      pool,
      `SELECT tipo FROM eventos_auditoria WHERE id_mov = 'SAL-ALM-0001' ORDER BY id_evento`,
    );
    expect(evento.map((e) => e.tipo).sort()).toEqual(['ALERTA_ACTIVADA', 'SALIDA_REGISTRADA']);

    // No se puede despachar más que el disponible (7).
    const exceso = await request(app)
      .post('/api/salidas')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'SAL-ALM-0002', sku: 'ALM-016', cantidad: 8 });
    expect(exceso.status).toBe(422);
    expect(exceso.body.error.codigo).toBe('STOCK_INSUFICIENTE');
    expect(exceso.body.error.detalles).toMatchObject({ cantidadSolicitada: 8, disponibleVenta: 7 });

    // El saldo no cambió por el intento rechazado.
    const saldo = await sql<{ saldo_logico: string }>(pool, `SELECT saldo_logico FROM saldos_inventario WHERE sku = 'ALM-016'`);
    expect(saldo[0]?.saldo_logico).toBe('7.000');

    // Despachar el resto (7) deja saldo 0 y no duplica la alerta.
    const resto = await request(app)
      .post('/api/salidas')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'SAL-ALM-0003', sku: 'ALM-016', cantidad: 7 });
    expect(resto.status).toBe(201);
    expect(resto.body).toMatchObject({ saldoAnterior: 7, saldoPosterior: 0, disponibleVenta: 0, alertasActivadas: 0 });
    const activas = await sql(pool, `SELECT 1 FROM alertas_stock WHERE sku = 'ALM-016' AND estado = 'ACTIVA'`);
    expect(activas).toHaveLength(1);
  });

  it('no permite vender unidades en revisión física: TUB-004 solo tiene 13 disponibles de 16', async () => {
    const { app, pool } = entorno;

    const exceso = await request(app)
      .post('/api/salidas')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'SAL-TUB-0001', sku: 'TUB-004', cantidad: 14 });
    expect(exceso.status).toBe(422);
    expect(exceso.body.error.codigo).toBe('STOCK_INSUFICIENTE');
    expect(exceso.body.error.detalles).toMatchObject({ cantidadSolicitada: 14, disponibleVenta: 13 });

    // 13 sí se puede: saldo lógico 3, en revisión 3, disponible 0 → se activa alerta (umbral 10).
    const ok = await request(app)
      .post('/api/salidas')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'SAL-TUB-0002', sku: 'TUB-004', cantidad: 13 });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({
      saldoAnterior: 16,
      saldoPosterior: 3,
      disponibleVenta: 0,
      alertasActivadas: 1,
      alertasResueltas: 0,
    });

    const saldo = await sql<{ saldo_logico: string; en_revision: string; disponible_venta: string }>(
      pool,
      `SELECT saldo_logico, en_revision, disponible_venta FROM saldos_inventario WHERE sku = 'TUB-004'`,
    );
    expect(saldo[0]).toEqual({ saldo_logico: '3.000', en_revision: '3.000', disponible_venta: '0.000' });

    const otra = await request(app)
      .post('/api/salidas')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'SAL-TUB-0003', sku: 'TUB-004', cantidad: 0.001 });
    expect(otra.status).toBe(422);
    expect(otra.body.error.codigo).toBe('STOCK_INSUFICIENTE');
  });

  it('valida el DTO de salida y los productos inexistentes o sin existencias', async () => {
    const { app } = entorno;
    const enviar = (cuerpo: Record<string, unknown>) =>
      request(app).post('/api/salidas').set(auth(tokens.ALMACEN)).send(cuerpo);

    const cero = await enviar({ idMov: 'SAL-VAL-0001', sku: 'CEM-001', cantidad: 0 });
    expect(cero.status).toBe(422);
    expect(cero.body.error.codigo).toBe('DATOS_INVALIDOS');

    const negativa = await enviar({ idMov: 'SAL-VAL-0002', sku: 'CEM-001', cantidad: -1 });
    expect(negativa.status).toBe(422);
    expect(negativa.body.error.codigo).toBe('DATOS_INVALIDOS');

    const skuInvalido = await enviar({ idMov: 'SAL-VAL-0003', sku: '??', cantidad: 1 });
    expect(skuInvalido.status).toBe(422);
    expect(skuInvalido.body.error.codigo).toBe('DATOS_INVALIDOS');

    const inexistente = await enviar({ idMov: 'SAL-VAL-0004', sku: 'NO-EXISTE', cantidad: 1 });
    expect(inexistente.status).toBe(404);
    expect(inexistente.body.error.codigo).toBe('PRODUCTO_NO_ENCONTRADO');

    // YES-020 no tiene saldo registrado: no hay disponible para vender.
    const sinSaldo = await enviar({ idMov: 'SAL-VAL-0005', sku: 'YES-020', cantidad: 1 });
    expect(sinSaldo.status).toBe(422);
    expect(sinSaldo.body.error.codigo).toBe('STOCK_INSUFICIENTE');
  });

  it('resuelve la alerta de stock bajo al recibir suficiente mercadería y la vuelve a activar al caer de nuevo', async () => {
    const { app, pool } = entorno;

    // CEM-001: saldo 8 con alerta activa (umbral 18). Recibir 18 deja disponible 26 → resuelve.
    const rec = await request(app)
      .post('/api/recepciones')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'REC-ALERTA-0001', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 18 });
    expect(rec.status).toBe(201);
    expect(rec.body).toMatchObject({ saldoPosterior: 26, disponibleVenta: 26, alertasResueltas: 1, alertasActivadas: 0 });

    // Una salida de 9 deja disponible 17 ≤ 18 → vuelve a activar una nueva alerta.
    const sal = await request(app)
      .post('/api/salidas')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'SAL-ALERTA-0001', sku: 'CEM-001', cantidad: 9 });
    expect(sal.status).toBe(201);
    expect(sal.body).toMatchObject({ saldoPosterior: 17, disponibleVenta: 17, alertasResueltas: 0, alertasActivadas: 1 });

    const alertas = await sql<{ id_alerta: string; estado: string; id_mov_activacion: string; id_mov_resolucion: string | null }>(
      pool,
      `SELECT id_alerta, estado, id_mov_activacion, id_mov_resolucion FROM alertas_stock WHERE sku = 'CEM-001' ORDER BY id_alerta`,
    );
    expect(alertas).toHaveLength(2);
    expect(alertas[0]).toEqual({ id_alerta: '1', estado: 'RESUELTA', id_mov_activacion: 'SAL-2026-0003', id_mov_resolucion: 'REC-ALERTA-0001' });
    expect(alertas[1]).toEqual({ id_alerta: '2', estado: 'ACTIVA', id_mov_activacion: 'SAL-ALERTA-0001', id_mov_resolucion: null });
  });
});

describe('auditoría y trazabilidad (solo ADMIN)', () => {
  it('lista eventos y ajustes para ADMIN y rechaza otros roles con 403', async () => {
    const { app, pool } = entorno;

    const sinSesion = await request(app).get('/api/auditoria/eventos');
    expect(sinSesion.status).toBe(401);

    for (const rol of ['ALMACEN', 'COMPRAS', 'VENTAS'] as const) {
      const r = await request(app).get('/api/auditoria/eventos').set(auth(tokens[rol]));
      expect(r.status).toBe(403);
      expect(r.body.error.codigo).toBe('ACCESO_DENEGADO');
    }

    // Un inicio de sesión real queda registrado en la bitácora (la semilla se reinició en beforeEach).
    const ingreso = await request(app).post('/api/auth/login').send({ email: 'ventas@construmax.pe', password: 'Ventas#2026' });
    expect(ingreso.status).toBe(200);

    const eventos = await request(app).get('/api/auditoria/eventos?limite=100').set(auth(tokens.ADMIN));
    expect(eventos.status).toBe(200);
    expect(Array.isArray(eventos.body)).toBe(true);
    expect(eventos.body.length).toBeGreaterThan(10);
    const login = eventos.body.find((e: { tipo: string; actor: string | null }) => e.tipo === 'INICIO_SESION' && e.actor === 'ventas@construmax.pe');
    expect(login).toMatchObject({ resultado: 'OK', entidad: 'USUARIO', actor: 'ventas@construmax.pe', rol: 'VENTAS' });
    expect(login.fecha).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    const filtrados = await request(app).get('/api/auditoria/eventos?tipo=INICIO_SESION&limite=5').set(auth(tokens.ADMIN));
    expect(filtrados.status).toBe(200);
    expect(filtrados.body.length).toBeLessThanOrEqual(5);
    expect(filtrados.body.every((e: { tipo: string }) => e.tipo === 'INICIO_SESION')).toBe(true);

    const ajustes = await request(app).get('/api/auditoria/ajustes').set(auth(tokens.ADMIN));
    expect(ajustes.status).toBe(200);
    expect(ajustes.body).toEqual([]);

    const limiteInvalido = await request(app).get('/api/auditoria/eventos?limite=0').set(auth(tokens.ADMIN));
    expect(limiteInvalido.status).toBe(422);
    expect(limiteInvalido.body.error.codigo).toBe('DATOS_INVALIDOS');

    const resultadoInvalido = await request(app).get('/api/auditoria/eventos?resultado=TALVEZ').set(auth(tokens.ADMIN));
    expect(resultadoInvalido.status).toBe(422);

    // Tras un rechazo por rol, el evento ACCESO_DENEGADO se registra (best-effort).
    const r = await request(app).post('/api/salidas').set(auth(tokens.VENTAS)).send({ idMov: 'SAL-RBAC-0001', sku: 'CEM-001', cantidad: 1 });
    expect(r.status).toBe(403);
    let denegado = false;
    for (let intento = 0; intento < 20 && !denegado; intento += 1) {
      const filas = await sql<{ tipo: string; actor_rol: string; entidad_id: string }>(
        pool,
        `SELECT tipo, actor_rol, entidad_id FROM eventos_auditoria
         WHERE resultado = 'RECHAZADO' AND tipo = 'ACCESO_DENEGADO' AND actor_rol = 'VENTAS' AND entidad_id = 'POST /api/salidas'`,
      );
      denegado = filas.length > 0;
      if (!denegado) await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(denegado).toBe(true);
  });

  it('lista movimientos del kardex con filtros y valida el límite', async () => {
    const { app } = entorno;
    const lista = await request(app).get('/api/movimientos').set(auth(tokens.VENTAS));
    expect(lista.status).toBe(200);
    expect(lista.body).toHaveLength(9);
    expect(lista.body[0]).toHaveProperty('idMov');
    expect(lista.body[0]).toHaveProperty('saldoPosterior');

    const cem = await request(app).get('/api/movimientos?sku=cem-001').set(auth(tokens.VENTAS));
    expect(cem.status).toBe(200);
    expect(cem.body.every((m: { sku: string }) => m.sku === 'CEM-001')).toBe(true);
    expect(cem.body).toHaveLength(3);

    const recepciones = await request(app).get('/api/movimientos?tipo=RECEPCION&limite=2').set(auth(tokens.VENTAS));
    expect(recepciones.status).toBe(200);
    expect(recepciones.body).toHaveLength(2);
    expect(recepciones.body.every((m: { tipo: string }) => m.tipo === 'RECEPCION')).toBe(true);

    const tipoInvalido = await request(app).get('/api/movimientos?tipo=OTRO').set(auth(tokens.VENTAS));
    expect(tipoInvalido.status).toBe(422);

    const limiteExcedido = await request(app).get('/api/movimientos?limite=501').set(auth(tokens.VENTAS));
    expect(limiteExcedido.status).toBe(422);
    expect(limiteExcedido.body.error.codigo).toBe('DATOS_INVALIDOS');
  });
});
