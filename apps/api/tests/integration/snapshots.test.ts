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

describe('snapshots históricos de movimientos (movimientos_resultados)', () => {
  it('la recuperación y el replay de una recepción devuelven el estado histórico aunque la OC y el stock cambien después', async () => {
    const { app, pool } = entorno;

    // Recepción 1: CEM-001 8 → 23, resuelve la alerta (umbral 18), OC queda PARCIAL con 15 pendientes.
    const primera = await request(app)
      .post('/api/recepciones')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'REC-SNAP-0001', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 15 });
    expect(primera.status).toBe(201);
    expect(primera.body).toMatchObject({
      saldoAnterior: 8,
      saldoPosterior: 23,
      disponibleVenta: 23,
      estadoOrdenCompra: 'PARCIAL',
      pendienteLinea: 15,
      pendienteOrden: 15,
      alertasResueltas: 1,
      alertasActivadas: 0,
    });

    // Snapshot persistido en la misma transacción que el movimiento.
    const snap = await sql<{ resultado: Record<string, unknown> }>(
      pool,
      `SELECT resultado FROM movimientos_resultados WHERE id_mov = 'REC-SNAP-0001'`,
    );
    expect(snap).toHaveLength(1);
    expect(snap[0]?.resultado).toMatchObject({
      idMov: 'REC-SNAP-0001',
      saldoPosterior: 23,
      disponibleVenta: 23,
      estadoOrdenCompra: 'PARCIAL',
      pendienteLinea: 15,
      alertasResueltas: 1,
    });

    // Recepción 2: cierra la OC, saldo 23 → 38. El estado actual ya no coincide con el histórico.
    const segunda = await request(app)
      .post('/api/recepciones')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'REC-SNAP-0002', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 15 });
    expect(segunda.status).toBe(201);
    expect(segunda.body).toMatchObject({
      saldoAnterior: 23,
      saldoPosterior: 38,
      disponibleVenta: 38,
      estadoOrdenCompra: 'CERRADA',
      pendienteLinea: 0,
      pendienteOrden: 0,
    });

    const actual = await sql<{ saldo_logico: string }>(
      pool,
      `SELECT saldo_logico FROM saldos_inventario WHERE sku = 'CEM-001'`,
    );
    expect(actual[0]?.saldo_logico).toBe('38.000');

    // Recuperación: devuelve el resultado original, no el estado actual de la OC/saldo.
    const recuperado = await request(app).get('/api/movimientos/REC-SNAP-0001').set(auth(tokens.VENTAS));
    expect(recuperado.status).toBe(200);
    expect(recuperado.body).toMatchObject({
      idMov: 'REC-SNAP-0001',
      recuperado: true,
      saldoAnterior: 8,
      saldoPosterior: 23,
      disponibleVenta: 23,
      estadoOrdenCompra: 'PARCIAL',
      pendienteLinea: 15,
      pendienteOrden: 15,
      alertasResueltas: 1,
    });
    expect(recuperado.body.replay).toBeUndefined();

    // Replay de la primera recepción: mismo estado histórico con replay=true.
    const replay = await request(app)
      .post('/api/recepciones')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'REC-SNAP-0001', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 15 });
    expect(replay.status).toBe(200);
    expect(replay.headers['idempotent-replay']).toBe('true');
    expect(replay.body).toMatchObject({
      idMov: 'REC-SNAP-0001',
      replay: true,
      saldoPosterior: 23,
      disponibleVenta: 23,
      estadoOrdenCompra: 'PARCIAL',
      pendienteLinea: 15,
      pendienteOrden: 15,
      alertasResueltas: 1,
    });

    // La recuperación no altera el saldo actual ni duplica movimientos.
    const saldoFinal = await sql<{ saldo_logico: string }>(
      pool,
      `SELECT saldo_logico FROM saldos_inventario WHERE sku = 'CEM-001'`,
    );
    expect(saldoFinal[0]?.saldo_logico).toBe('38.000');
    const movs = await sql(pool, `SELECT 1 FROM movimientos_kardex WHERE id_oc = 'OC-2026-0001'`);
    expect(movs).toHaveLength(2);
  });

  it('la recuperación y el replay de una salida conservan el disponible y las alertas del momento original', async () => {
    const { app, pool } = entorno;

    // ALM-016 saldo 60, umbral 8: salida de 53 activa la alerta y deja disponible 7.
    const primera = await request(app)
      .post('/api/salidas')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'SAL-SNAP-0001', sku: 'ALM-016', cantidad: 53, motivo: 'Despacho a obra' });
    expect(primera.status).toBe(201);
    expect(primera.body).toMatchObject({
      saldoAnterior: 60,
      saldoPosterior: 7,
      disponibleVenta: 7,
      alertasActivadas: 1,
      alertasResueltas: 0,
    });

    // Segunda salida: 7 → 0. La alerta ya estaba activa (0 alertas nuevas).
    const segunda = await request(app)
      .post('/api/salidas')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'SAL-SNAP-0002', sku: 'ALM-016', cantidad: 7 });
    expect(segunda.status).toBe(201);
    expect(segunda.body).toMatchObject({ saldoPosterior: 0, disponibleVenta: 0, alertasActivadas: 0 });

    const recuperado = await request(app).get('/api/movimientos/SAL-SNAP-0001').set(auth(tokens.ALMACEN));
    expect(recuperado.status).toBe(200);
    expect(recuperado.body).toMatchObject({
      idMov: 'SAL-SNAP-0001',
      recuperado: true,
      tipo: 'SALIDA',
      saldoAnterior: 60,
      saldoPosterior: 7,
      disponibleVenta: 7,
      alertasActivadas: 1,
    });

    const replay = await request(app)
      .post('/api/salidas')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'SAL-SNAP-0001', sku: 'ALM-016', cantidad: 53, motivo: 'Despacho a obra' });
    expect(replay.status).toBe(200);
    expect(replay.headers['idempotent-replay']).toBe('true');
    expect(replay.body).toMatchObject({
      replay: true,
      saldoPosterior: 7,
      disponibleVenta: 7,
      alertasActivadas: 1,
    });

    const saldo = await sql<{ saldo_logico: string }>(
      pool,
      `SELECT saldo_logico FROM saldos_inventario WHERE sku = 'ALM-016'`,
    );
    expect(saldo[0]?.saldo_logico).toBe('0.000');
    const snapshots = await sql(
      pool,
      `SELECT id_mov FROM movimientos_resultados WHERE id_mov IN ('SAL-SNAP-0001','SAL-SNAP-0002') ORDER BY id_mov`,
    );
    expect(snapshots).toHaveLength(2);
  });

  it('el ajuste por resolución de una discrepancia también guarda snapshot histórico', async () => {
    const { app, pool } = entorno;

    // TUB-004: saldo 16, en revisión 3, disponible 13. AJUSTAR -3 → saldo 13, disponible 13.
    const resolucion = await request(app)
      .post('/api/auditoria/discrepancias/1/resolver')
      .set(auth(tokens.ADMIN))
      .send({ decision: 'AJUSTAR', observacion: 'Faltante confirmado en recuento físico' });
    expect(resolucion.status).toBe(200);
    const idMovAjuste = resolucion.body.idMovAjuste as string;
    expect(idMovAjuste).toMatch(/^AJU-/);

    const snap = await sql<{ resultado: Record<string, unknown> }>(
      pool,
      `SELECT resultado FROM movimientos_resultados WHERE id_mov = $1`,
      [idMovAjuste],
    );
    expect(snap).toHaveLength(1);
    expect(snap[0]?.resultado).toMatchObject({
      idMov: idMovAjuste,
      tipo: 'AJUSTE_NEGATIVO',
      cantidad: -3,
      saldoAnterior: 16,
      saldoPosterior: 13,
      disponibleVenta: 13,
      motivo: 'Ajuste por conteo físico',
    });

    // Nueva recepción de TUB-004: saldo 13 → 15.5. El histórico del ajuste sigue en 13.
    const recepcion = await request(app)
      .post('/api/recepciones')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'REC-TUB-SNAP-1', idOc: 'OC-2026-0002', numLinea: 1, cantidad: 2.5 });
    expect(recepcion.status).toBe(201);
    expect(recepcion.body.saldoPosterior).toBe(15.5);

    const recuperado = await request(app).get(`/api/movimientos/${idMovAjuste}`).set(auth(tokens.ADMIN));
    expect(recuperado.status).toBe(200);
    expect(recuperado.body).toMatchObject({
      idMov: idMovAjuste,
      recuperado: true,
      tipo: 'AJUSTE_NEGATIVO',
      saldoAnterior: 16,
      saldoPosterior: 13,
      disponibleVenta: 13,
    });
  });

  it('los movimientos históricos de la semilla sin snapshot se recuperan con el cálculo vigente', async () => {
    const { app, pool } = entorno;

    const snapshots = await sql(
      pool,
      `SELECT 1 FROM movimientos_resultados WHERE id_mov IN ('REC-2026-0005', 'SAL-2026-0001')`,
    );
    expect(snapshots).toHaveLength(0);

    const recuperado = await request(app).get('/api/movimientos/REC-2026-0005').set(auth(tokens.ALMACEN));
    expect(recuperado.status).toBe(200);
    expect(recuperado.body).toMatchObject({
      idMov: 'REC-2026-0005',
      recuperado: true,
      tipo: 'RECEPCION',
      idOc: 'OC-2026-0002',
      numLinea: 1,
      sku: 'TUB-004',
      cantidad: 12,
      saldoAnterior: 4,
      saldoPosterior: 16,
      disponibleVenta: 13,
      estadoOrdenCompra: 'PARCIAL',
      pendienteLinea: 18,
      pendienteOrden: 18,
    });
  });
});
