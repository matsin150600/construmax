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

describe('concurrencia con bloqueo SELECT ... FOR UPDATE', () => {
  it('dos envíos simultáneos con el mismo idMov: solo uno inserta, el otro recibe replay', async () => {
    const { app, pool } = entorno;
    const cuerpo = { idMov: 'REC-CONC-0001', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 5 };

    const respuestas = await Promise.all([
      request(app).post('/api/recepciones').set(auth(tokens.ALMACEN)).send(cuerpo),
      request(app).post('/api/recepciones').set(auth(tokens.ALMACEN)).send(cuerpo),
    ]);

    const estados = respuestas.map((r) => r.status).sort();
    expect(estados).toEqual([200, 201]);
    const replay = respuestas.find((r) => r.status === 200)!;
    const original = respuestas.find((r) => r.status === 201)!;
    expect(replay.body.replay).toBe(true);
    expect(replay.headers['idempotent-replay']).toBe('true');
    expect(original.body.replay).toBeUndefined();
    expect(replay.body.saldoPosterior).toBe(original.body.saldoPosterior);
    expect(replay.body.idMov).toBe('REC-CONC-0001');

    const saldo = await sql<{ saldo_logico: string }>(pool, `SELECT saldo_logico FROM saldos_inventario WHERE sku = 'CEM-001'`);
    expect(saldo[0]?.saldo_logico).toBe('13.000');
    const movs = await sql(pool, `SELECT id_mov FROM movimientos_kardex WHERE id_mov = 'REC-CONC-0001'`);
    expect(movs).toHaveLength(1);
    const linea = await sql<{ cantidad_recibida: string; cantidad_pendiente: string }>(
      pool,
      `SELECT cantidad_recibida, cantidad_pendiente FROM lineas_orden_compra WHERE id_oc = 'OC-2026-0001' AND num_linea = 1`,
    );
    expect(linea[0]).toEqual({ cantidad_recibida: '5.000', cantidad_pendiente: '25.000' });
  });

  it('dos recepciones simultáneas que en conjunto exceden el pendiente: solo una prospera', async () => {
    const { app, pool } = entorno;
    const [a, b] = await Promise.all([
      request(app)
        .post('/api/recepciones')
        .set(auth(tokens.ALMACEN))
        .send({ idMov: 'REC-CONC-0002', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 20 }),
      request(app)
        .post('/api/recepciones')
        .set(auth(tokens.ALMACEN))
        .send({ idMov: 'REC-CONC-0003', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 20 }),
    ]);

    const respuestas = [a, b];
    const exitosas = respuestas.filter((r) => r.status === 201);
    const rechazadas = respuestas.filter((r) => r.status === 422);
    expect(exitosas).toHaveLength(1);
    expect(rechazadas).toHaveLength(1);
    expect(rechazadas[0]!.body.error.codigo).toBe('CANTIDAD_EXCEDE_PENDIENTE');
    expect(rechazadas[0]!.body.error.detalles).toMatchObject({ cantidadPendiente: 10 });

    const saldo = await sql<{ saldo_logico: string }>(pool, `SELECT saldo_logico FROM saldos_inventario WHERE sku = 'CEM-001'`);
    expect(saldo[0]?.saldo_logico).toBe('28.000');
    const linea = await sql<{ cantidad_recibida: string; cantidad_pendiente: string }>(
      pool,
      `SELECT cantidad_recibida, cantidad_pendiente FROM lineas_orden_compra WHERE id_oc = 'OC-2026-0001' AND num_linea = 1`,
    );
    expect(linea[0]).toEqual({ cantidad_recibida: '20.000', cantidad_pendiente: '10.000' });
    const oc = await sql<{ estado: string }>(pool, `SELECT estado FROM ordenes_compra WHERE id_oc = 'OC-2026-0001'`);
    expect(oc[0]?.estado).toBe('PARCIAL');
    const movs = await sql(pool, `SELECT id_mov, cantidad FROM movimientos_kardex WHERE id_oc = 'OC-2026-0001'`);
    expect(movs).toHaveLength(1);
    expect(String(movs[0]?.cantidad)).toBe('20.000');
  });

  it('dos recepciones parciales simultáneas que sí caben en el pendiente: ambas prosperan y cierran la orden', async () => {
    const { app, pool } = entorno;
    const [a, b] = await Promise.all([
      request(app)
        .post('/api/recepciones')
        .set(auth(tokens.ALMACEN))
        .send({ idMov: 'REC-CONC-0004', idOc: 'OC-2026-0002', numLinea: 1, cantidad: 9 }),
      request(app)
        .post('/api/recepciones')
        .set(auth(tokens.ALMACEN))
        .send({ idMov: 'REC-CONC-0005', idOc: 'OC-2026-0002', numLinea: 1, cantidad: 9 }),
    ]);
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);

    const estados = [a.body.estadoOrdenCompra, b.body.estadoOrdenCompra].sort();
    expect(estados).toEqual(['CERRADA', 'PARCIAL']);
    expect([a.body.pendienteLinea, b.body.pendienteLinea].sort((x, y) => x - y)).toEqual([0, 9]);

    const linea = await sql<{ cantidad_recibida: string; cantidad_pendiente: string }>(
      pool,
      `SELECT cantidad_recibida, cantidad_pendiente FROM lineas_orden_compra WHERE id_oc = 'OC-2026-0002' AND num_linea = 1`,
    );
    expect(linea[0]).toEqual({ cantidad_recibida: '30.000', cantidad_pendiente: '0.000' });
    const saldo = await sql<{ saldo_logico: string; en_revision: string; disponible_venta: string }>(
      pool,
      `SELECT saldo_logico, en_revision, disponible_venta FROM saldos_inventario WHERE sku = 'TUB-004'`,
    );
    expect(saldo[0]).toEqual({ saldo_logico: '34.000', en_revision: '3.000', disponible_venta: '31.000' });
    const oc = await sql<{ estado: string }>(pool, `SELECT estado FROM ordenes_compra WHERE id_oc = 'OC-2026-0002'`);
    expect(oc[0]?.estado).toBe('CERRADA');
    // El kardex es consistente: cada saldo_anterior encaja con el saldo_posterior previo.
    const movs = await sql<{ saldo_anterior: string; saldo_posterior: string; cantidad: string }>(
      pool,
      `SELECT saldo_anterior, saldo_posterior, cantidad FROM movimientos_kardex
       WHERE id_oc = 'OC-2026-0002' AND id_mov IN ('REC-CONC-0004', 'REC-CONC-0005') ORDER BY registrado_en, id_mov`,
    );
    for (const m of movs) {
      expect(Number(m.saldo_posterior)).toBe(Number(m.saldo_anterior) + Number(m.cantidad));
    }
    expect(movs.map((m) => m.saldo_posterior).sort()).toEqual(['25.000', '34.000']);
  });

  it('seis recepciones simultáneas de 10 u. sobre un pendiente de 30: exactamente tres prosperan', async () => {
    const { app, pool } = entorno;
    const respuestas = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        request(app)
          .post('/api/recepciones')
          .set(auth(tokens.ALMACEN))
          .send({ idMov: `REC-LOTE-000${i + 1}`, idOc: 'OC-2026-0001', numLinea: 1, cantidad: 10 }),
      ),
    );

    const exitosas = respuestas.filter((r) => r.status === 201);
    const rechazadas = respuestas.filter((r) => r.status === 422);
    expect(exitosas).toHaveLength(3);
    expect(rechazadas).toHaveLength(3);
    for (const r of rechazadas) {
      expect(['CANTIDAD_EXCEDE_PENDIENTE', 'ORDEN_CERRADA']).toContain(r.body.error.codigo);
    }

    const saldo = await sql<{ saldo_logico: string }>(pool, `SELECT saldo_logico FROM saldos_inventario WHERE sku = 'CEM-001'`);
    expect(saldo[0]?.saldo_logico).toBe('38.000');
    const oc = await sql<{ estado: string }>(pool, `SELECT estado FROM ordenes_compra WHERE id_oc = 'OC-2026-0001'`);
    expect(oc[0]?.estado).toBe('CERRADA');
    const total = await sql<{ total: string }>(
      pool,
      `SELECT SUM(cantidad) AS total FROM movimientos_kardex WHERE id_oc = 'OC-2026-0001'`,
    );
    expect(Number(total[0]?.total)).toBe(30);
    // La alerta de CEM-001 quedó resuelta tras la primera recepción exitosa (18 > umbral 18 es falso; la segunda sí).
    const alertas = await sql<{ estado: string }>(pool, `SELECT estado FROM alertas_stock WHERE sku = 'CEM-001'`);
    expect(alertas.filter((a) => a.estado === 'ACTIVA')).toHaveLength(0);
  });

  it('dos salidas simultáneas que superan el disponible: solo una descuenta stock', async () => {
    const { app, pool } = entorno;
    // TUB-004 tiene disponible 13 (saldo lógico 16 − 3 en revisión).
    const [a, b] = await Promise.all([
      request(app).post('/api/salidas').set(auth(tokens.ALMACEN)).send({ idMov: 'SAL-CONC-0001', sku: 'TUB-004', cantidad: 8 }),
      request(app).post('/api/salidas').set(auth(tokens.ALMACEN)).send({ idMov: 'SAL-CONC-0002', sku: 'TUB-004', cantidad: 8 }),
    ]);
    const exitosas = [a, b].filter((r) => r.status === 201);
    const rechazadas = [a, b].filter((r) => r.status === 422);
    expect(exitosas).toHaveLength(1);
    expect(rechazadas).toHaveLength(1);
    expect(rechazadas[0]!.body.error.codigo).toBe('STOCK_INSUFICIENTE');

    const saldo = await sql<{ saldo_logico: string; en_revision: string; disponible_venta: string }>(
      pool,
      `SELECT saldo_logico, en_revision, disponible_venta FROM saldos_inventario WHERE sku = 'TUB-004'`,
    );
    expect(saldo[0]).toEqual({ saldo_logico: '8.000', en_revision: '3.000', disponible_venta: '5.000' });
    // Con disponible 5 <= umbral 10 se activa exactamente una alerta de stock bajo.
    const alertas = await sql<{ estado: string; saldo_al_activar: string }>(
      pool,
      `SELECT estado, saldo_al_activar FROM alertas_stock WHERE sku = 'TUB-004'`,
    );
    expect(alertas).toEqual([{ estado: 'ACTIVA', saldo_al_activar: '5.000' }]);
  });

  it('recepciones simultáneas sobre líneas distintas de la misma orden no se pisan', async () => {
    const { app, pool } = entorno;
    // Crear una OC con dos líneas.
    const nueva = await request(app)
      .post('/api/ordenes-compra')
      .set(auth(tokens.COMPRAS))
      .send({
        idProveedor: 1,
        lineas: [
          { sku: 'CEM-001', cantidad: 4, precioUnitario: 27.5 },
          { sku: 'ALM-016', cantidad: 6, precioUnitario: 6.8 },
        ],
      });
    expect(nueva.status).toBe(201);
    const idOc = nueva.body.idOc as string;

    const [l1, l2] = await Promise.all([
      request(app).post('/api/recepciones').set(auth(tokens.ALMACEN)).send({ idMov: 'REC-MULTI-0001', idOc, numLinea: 1, cantidad: 4 }),
      request(app).post('/api/recepciones').set(auth(tokens.ALMACEN)).send({ idMov: 'REC-MULTI-0002', idOc, numLinea: 2, cantidad: 6 }),
    ]);
    expect(l1.status).toBe(201);
    expect(l2.status).toBe(201);
    expect([l1.body.estadoOrdenCompra, l2.body.estadoOrdenCompra].sort()).toEqual(['CERRADA', 'PARCIAL']);

    const oc = await sql<{ estado: string }>(pool, `SELECT estado FROM ordenes_compra WHERE id_oc = $1`, [idOc]);
    expect(oc[0]?.estado).toBe('CERRADA');
    const pendientes = await sql<{ pendiente: string }>(
      pool,
      `SELECT SUM(cantidad_pendiente) AS pendiente FROM lineas_orden_compra WHERE id_oc = $1`,
      [idOc],
    );
    expect(Number(pendientes[0]?.pendiente)).toBe(0);
  });
});
