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

describe('recepción parcial de órdenes de compra', () => {
  it('recibe parcialmente, mantiene la alerta si el disponible no supera el umbral y la resuelve al superarlo', async () => {
    const { app, pool } = entorno;

    // 1) Recepción parcial de 10 u. sobre OC-2026-0001 (pendiente 30): saldo 8 → 18.
    const r1 = await request(app)
      .post('/api/recepciones')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'REC-PRUEBA-0001', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 10, observacion: 'Primer camión' });
    expect(r1.status).toBe(201);
    expect(r1.body).toMatchObject({
      idMov: 'REC-PRUEBA-0001',
      tipo: 'RECEPCION',
      idOc: 'OC-2026-0001',
      numLinea: 1,
      sku: 'CEM-001',
      cantidad: 10,
      saldoAnterior: 8,
      saldoPosterior: 18,
      disponibleVenta: 18,
      estadoOrdenCompra: 'PARCIAL',
      pendienteLinea: 20,
      pendienteOrden: 20,
      alertasResueltas: 0,
      alertasActivadas: 0,
    });
    expect(r1.body.replay).toBeUndefined();
    expect(r1.headers['idempotent-replay']).toBeUndefined();

    // El disponible quedó exactamente en el umbral (18): la alerta sigue ACTIVA.
    const alerta1 = await sql<{ estado: string; id_mov_resolucion: string | null }>(
      pool,
      `SELECT estado, id_mov_resolucion FROM alertas_stock WHERE id_alerta = 1`,
    );
    expect(alerta1[0]).toEqual({ estado: 'ACTIVA', id_mov_resolucion: null });

    // 2) Recepción de 1,001 u. (precisión de 3 decimales): saldo 18 → 19,001 > umbral 18.
    const r2 = await request(app)
      .post('/api/recepciones')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'REC-PRUEBA-0002', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 1.001 });
    expect(r2.status).toBe(201);
    expect(r2.body).toMatchObject({
      saldoAnterior: 18,
      saldoPosterior: 19.001,
      disponibleVenta: 19.001,
      estadoOrdenCompra: 'PARCIAL',
      pendienteLinea: 18.999,
      pendienteOrden: 18.999,
      alertasResueltas: 1,
      alertasActivadas: 0,
    });

    // La alerta se resolvió DESPUÉS de actualizar saldo y pendiente, con el id del movimiento.
    const alerta2 = await sql<{ estado: string; id_mov_resolucion: string | null }>(
      pool,
      `SELECT estado, id_mov_resolucion FROM alertas_stock WHERE id_alerta = 1`,
    );
    expect(alerta2[0]).toEqual({ estado: 'RESUELTA', id_mov_resolucion: 'REC-PRUEBA-0002' });

    // El kardex conserva el costo histórico de la línea (27,500) y la cantidad exacta.
    const mov = await sql<{ cantidad: string; saldo_anterior: string; saldo_posterior: string; costo_unitario: string }>(
      pool,
      `SELECT cantidad, saldo_anterior, saldo_posterior, costo_unitario FROM movimientos_kardex WHERE id_mov = 'REC-PRUEBA-0002'`,
    );
    expect(mov[0]).toEqual({
      cantidad: '1.001',
      saldo_anterior: '18.000',
      saldo_posterior: '19.001',
      costo_unitario: '27.500',
    });

    // Evento de auditoría de resolución de alerta.
    const eventos = await sql<{ tipo: string }>(
      pool,
      `SELECT tipo FROM eventos_auditoria WHERE id_mov = 'REC-PRUEBA-0002' ORDER BY id_evento`,
    );
    expect(eventos.map((e) => e.tipo)).toContain('ALERTA_RESUELTA');

    // 3) Recepción del pendiente restante (18,999): la orden pasa a CERRADA.
    const r3 = await request(app)
      .post('/api/recepciones')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'REC-PRUEBA-0003', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 18.999 });
    expect(r3.status).toBe(201);
    expect(r3.body).toMatchObject({
      saldoAnterior: 19.001,
      saldoPosterior: 38,
      disponibleVenta: 38,
      estadoOrdenCompra: 'CERRADA',
      pendienteLinea: 0,
      pendienteOrden: 0,
      alertasResueltas: 0,
      alertasActivadas: 0,
    });

    const oc = await sql<{ estado: string }>(pool, `SELECT estado FROM ordenes_compra WHERE id_oc = 'OC-2026-0001'`);
    expect(oc[0]?.estado).toBe('CERRADA');

    // 4) Una orden cerrada ya no admite nuevas recepciones.
    const r4 = await request(app)
      .post('/api/recepciones')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'REC-PRUEBA-0004', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 1 });
    expect(r4.status).toBe(422);
    expect(r4.body.error.codigo).toBe('ORDEN_CERRADA');
  });

  it('mantiene la alerta activa cuando una recepción es rechazada (rollback completo)', async () => {
    const { app, pool } = entorno;

    const res = await request(app)
      .post('/api/recepciones')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'REC-RECHAZO-0001', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 30.001 });
    expect(res.status).toBe(422);
    expect(res.body.error.codigo).toBe('CANTIDAD_EXCEDE_PENDIENTE');
    expect(res.body.error.detalles).toMatchObject({ cantidadSolicitada: 30.001, cantidadPendiente: 30 });

    // Nada cambió: saldo, pendiente, estado de la orden ni la alerta.
    const saldo = await sql<{ saldo_logico: string; disponible_venta: string }>(
      pool,
      `SELECT saldo_logico, disponible_venta FROM saldos_inventario WHERE sku = 'CEM-001'`,
    );
    expect(saldo[0]).toEqual({ saldo_logico: '8.000', disponible_venta: '8.000' });
    const oc = await sql<{ estado: string }>(pool, `SELECT estado FROM ordenes_compra WHERE id_oc = 'OC-2026-0001'`);
    expect(oc[0]?.estado).toBe('EMITIDA');
    const linea = await sql<{ cantidad_pendiente: string }>(
      pool,
      `SELECT cantidad_pendiente FROM lineas_orden_compra WHERE id_oc = 'OC-2026-0001' AND num_linea = 1`,
    );
    expect(linea[0]?.cantidad_pendiente).toBe('30.000');
    const alerta = await sql<{ estado: string; id_mov_resolucion: string | null }>(
      pool,
      `SELECT estado, id_mov_resolucion FROM alertas_stock WHERE id_alerta = 1`,
    );
    expect(alerta[0]).toEqual({ estado: 'ACTIVA', id_mov_resolucion: null });
    const mov = await sql(pool, `SELECT 1 FROM movimientos_kardex WHERE id_mov = 'REC-RECHAZO-0001'`);
    expect(mov).toHaveLength(0);

    // El rechazo quedó auditado fuera de la transacción revertida.
    const auditoria = await sql<{ resultado: string; codigo_error: string | null }>(
      pool,
      `SELECT resultado, codigo_error FROM eventos_auditoria WHERE id_mov = 'REC-RECHAZO-0001' AND tipo = 'RECEPCION_RECHAZADA'`,
    );
    expect(auditoria).toHaveLength(1);
    expect(auditoria[0]).toEqual({ resultado: 'RECHAZADO', codigo_error: 'CANTIDAD_EXCEDE_PENDIENTE' });
  });

  it('valida cantidad positiva, tope pendiente, formato y existencia de la orden y la línea', async () => {
    const { app } = entorno;
    const enviar = (cuerpo: Record<string, unknown>) =>
      request(app).post('/api/recepciones').set(auth(tokens.ALMACEN)).send(cuerpo);

    const base = { idMov: 'REC-VAL-0001', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 1 };

    const cero = await enviar({ ...base, cantidad: 0 });
    expect(cero.status).toBe(422);
    expect(cero.body.error.codigo).toBe('DATOS_INVALIDOS');

    const negativa = await enviar({ ...base, cantidad: -5 });
    expect(negativa.status).toBe(422);
    expect(negativa.body.error.codigo).toBe('DATOS_INVALIDOS');

    const decimales = await enviar({ ...base, cantidad: 1.0005 });
    expect(decimales.status).toBe(422);
    expect(decimales.body.error.codigo).toBe('DATOS_INVALIDOS');

    const excede = await enviar({ ...base, cantidad: 30.5 });
    expect(excede.status).toBe(422);
    expect(excede.body.error.codigo).toBe('CANTIDAD_EXCEDE_PENDIENTE');

    const sinLinea = await enviar({ ...base, numLinea: 2 });
    expect(sinLinea.status).toBe(404);
    expect(sinLinea.body.error.codigo).toBe('LINEA_NO_ENCONTRADA');

    const sinOrden = await enviar({ ...base, idOc: 'OC-2026-9999' });
    expect(sinOrden.status).toBe(404);
    expect(sinOrden.body.error.codigo).toBe('ORDEN_NO_ENCONTRADA');

    const formato = await enviar({ ...base, idOc: 'OC-26-1' });
    expect(formato.status).toBe(422);
    expect(formato.body.error.codigo).toBe('DATOS_INVALIDOS');
  });

  it('pasa de EMITIDA a CERRADA en una sola recepción total y conserva el precio pactado', async () => {
    const { app, pool } = entorno;

    // Emitir una OC nueva como COMPRAS con un precio distinto al histórico del producto.
    const nueva = await request(app)
      .post('/api/ordenes-compra')
      .set(auth(tokens.COMPRAS))
      .send({
        idProveedor: 3,
        observacion: 'Compra puntual de acero',
        lineas: [{ sku: 'ACR-002', cantidad: 5, precioUnitario: 33.333 }],
      });
    expect(nueva.status).toBe(201);
    const idOc = nueva.body.idOc as string;
    expect(nueva.body.estado).toBe('EMITIDA');

    const res = await request(app)
      .post('/api/recepciones')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'REC-ACR-0001', idOc, numLinea: 1, cantidad: 5 });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      sku: 'ACR-002',
      saldoAnterior: 45,
      saldoPosterior: 50,
      estadoOrdenCompra: 'CERRADA',
      pendienteLinea: 0,
      pendienteOrden: 0,
    });

    const mov = await sql<{ costo_unitario: string }>(
      pool,
      `SELECT costo_unitario FROM movimientos_kardex WHERE id_mov = 'REC-ACR-0001'`,
    );
    expect(mov[0]?.costo_unitario).toBe('33.333');
    const linea = await sql<{ precio_unitario: string }>(
      pool,
      `SELECT precio_unitario FROM lineas_orden_compra WHERE id_oc = $1 AND num_linea = 1`,
      [idOc],
    );
    expect(linea[0]?.precio_unitario).toBe('33.333');
  });

  it('usa el precio histórico de la línea de la OC vigente (TUB-004 a 18,900)', async () => {
    const { app, pool } = entorno;
    const res = await request(app)
      .post('/api/recepciones')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'REC-TUB-0001', idOc: 'OC-2026-0002', numLinea: 1, cantidad: 2.5 });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      sku: 'TUB-004',
      saldoAnterior: 16,
      saldoPosterior: 18.5,
      disponibleVenta: 15.5,
      estadoOrdenCompra: 'PARCIAL',
      pendienteLinea: 15.5,
      pendienteOrden: 15.5,
      alertasResueltas: 0,
      alertasActivadas: 0,
    });
    const mov = await sql<{ costo_unitario: string; cantidad: string }>(
      pool,
      `SELECT costo_unitario, cantidad FROM movimientos_kardex WHERE id_mov = 'REC-TUB-0001'`,
    );
    expect(mov[0]).toEqual({ costo_unitario: '18.900', cantidad: '2.500' });
  });
});

describe('existencias (consulta consolidada)', () => {
  it('separa saldo lógico, unidades en revisión y disponible para venta', async () => {
    const { app } = entorno;
    const res = await request(app).get('/api/existencias').set(auth(tokens.VENTAS));
    expect(res.status).toBe(200);
    expect(res.body.ubicacion).toEqual({ id: 1, codigo: 'BC-01', nombre: 'Bodega Central' });
    expect(res.body.items).toHaveLength(5);

    const porSku = Object.fromEntries(res.body.items.map((i: { sku: string }) => [i.sku, i]));
    expect(porSku['CEM-001']).toMatchObject({
      nombre: 'Cemento Portland Tipo I (42,5 kg)',
      saldoLogico: 8,
      enRevision: 0,
      disponibleVenta: 8,
      enTransito: 30,
      umbralCritico: 18,
      alertaStockBajo: true,
      sinMovimientos: false,
    });
    expect(porSku['TUB-004']).toMatchObject({
      saldoLogico: 16,
      enRevision: 3,
      disponibleVenta: 13,
      enTransito: 18,
      alertaStockBajo: false,
      sinMovimientos: false,
    });
    expect(porSku['ACR-002']).toMatchObject({ saldoLogico: 45, enRevision: 0, disponibleVenta: 45, enTransito: 0 });
    expect(porSku['ALM-016']).toMatchObject({ saldoLogico: 60, disponibleVenta: 60 });
    expect(porSku['YES-020']).toMatchObject({
      saldoLogico: 0,
      enRevision: 0,
      disponibleVenta: 0,
      enTransito: 0,
      alertaStockBajo: false,
      sinMovimientos: true,
      ultimoMovimientoEn: null,
    });
  });

  it('filtra por texto en código, nombre o categoría', async () => {
    const { app } = entorno;
    const res = await request(app).get('/api/existencias?q=cemento').set(auth(tokens.ALMACEN));
    expect(res.status).toBe(200);
    expect(res.body.items.map((i: { sku: string }) => i.sku)).toEqual(['CEM-001']);

    const sinResultados = await request(app).get('/api/existencias?q=no-existe-xyz').set(auth(tokens.ALMACEN));
    expect(sinResultados.status).toBe(200);
    expect(sinResultados.body.items).toEqual([]);
  });

  it('refleja la recepción en existencias y en tránsito', async () => {
    const { app } = entorno;
    const rec = await request(app)
      .post('/api/recepciones')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'REC-EXIS-0001', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 18 });
    expect(rec.status).toBe(201);

    const res = await request(app).get('/api/existencias?q=cem').set(auth(tokens.ALMACEN));
    const cem = res.body.items[0];
    expect(cem).toMatchObject({
      saldoLogico: 26,
      enRevision: 0,
      disponibleVenta: 26,
      enTransito: 12,
      alertaStockBajo: false,
    });
  });
});
