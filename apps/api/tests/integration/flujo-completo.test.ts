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

describe('flujo operativo completo (E2E)', () => {
  it('OC → recepción parcial/total → salida → conteo → ajuste → auditoría, con idempotencia y trazabilidad', async () => {
    const { app, pool } = entorno;

    /* 1) COMPRAS emite una OC con dos líneas e idMov idempotente. */
    const ocCuerpo = {
      idMov: 'OC-FLUJO-0001',
      idProveedor: 2,
      observacion: 'Compra de reposición para obra',
      lineas: [
        { sku: 'YES-020', cantidad: 10, precioUnitario: 12.5 },
        { sku: 'CEM-001', cantidad: 20, precioUnitario: 26.5 },
      ],
    };
    const ocRes = await request(app).post('/api/ordenes-compra').set(auth(tokens.COMPRAS)).send(ocCuerpo);
    expect(ocRes.status).toBe(201);
    const idOc = ocRes.body.idOc as string;
    expect(ocRes.body).toMatchObject({
      estado: 'EMITIDA',
      idMovOrigen: 'OC-FLUJO-0001',
      lineas: [
        expect.objectContaining({ numLinea: 1, sku: 'YES-020', cantidadPendiente: 10, precioUnitario: 12.5 }),
        expect.objectContaining({ numLinea: 2, sku: 'CEM-001', cantidadPendiente: 20, precioUnitario: 26.5 }),
      ],
    });

    // Reintento de la emisión: replay sin duplicar.
    const ocReplay = await request(app).post('/api/ordenes-compra').set(auth(tokens.COMPRAS)).send(ocCuerpo);
    expect(ocReplay.status).toBe(200);
    expect(ocReplay.headers['idempotent-replay']).toBe('true');
    expect(ocReplay.body).toMatchObject({ idOc, replay: true });

    /* 2) ALMACEN recibe completo YES-020 (línea 1): la OC queda PARCIAL. */
    const rec1 = await request(app)
      .post('/api/recepciones')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'REC-FLUJO-0001', idOc, numLinea: 1, cantidad: 10, observacion: 'Llegada de yeso' });
    expect(rec1.status).toBe(201);
    expect(rec1.body).toMatchObject({
      sku: 'YES-020',
      cantidad: 10,
      saldoAnterior: 0,
      saldoPosterior: 10,
      disponibleVenta: 10,
      estadoOrdenCompra: 'PARCIAL',
      pendienteLinea: 0,
      pendienteOrden: 20,
      alertasResueltas: 0,
      alertasActivadas: 0,
    });

    /* 3) ALMACEN recibe completo CEM-001 (línea 2): cierra la OC y resuelve la alerta de stock bajo. */
    const rec2 = await request(app)
      .post('/api/recepciones')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'REC-FLUJO-0002', idOc, numLinea: 2, cantidad: 20, observacion: 'Llegada de cemento' });
    expect(rec2.status).toBe(201);
    expect(rec2.body).toMatchObject({
      sku: 'CEM-001',
      cantidad: 20,
      saldoAnterior: 8,
      saldoPosterior: 28,
      disponibleVenta: 28,
      estadoOrdenCompra: 'CERRADA',
      pendienteLinea: 0,
      pendienteOrden: 0,
      alertasResueltas: 1,
      alertasActivadas: 0,
    });

    const ocCerrada = await sql<{ estado: string }>(
      pool,
      `SELECT estado FROM ordenes_compra WHERE id_oc = $1`,
      [idOc],
    );
    expect(ocCerrada[0]?.estado).toBe('CERRADA');

    /* 4) ALMACEN registra una salida de CEM-001 que vuelve a dejar el stock bajo el umbral (18). */
    const salida = await request(app)
      .post('/api/salidas')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'SAL-FLUJO-0001', sku: 'CEM-001', cantidad: 12, motivo: 'Despacho a obra' });
    expect(salida.status).toBe(201);
    expect(salida.body).toMatchObject({
      tipo: 'SALIDA',
      cantidad: -12,
      saldoAnterior: 28,
      saldoPosterior: 16,
      disponibleVenta: 16,
      alertasActivadas: 1,
      alertasResueltas: 0,
    });

    const existenciasCem = await request(app).get('/api/existencias?q=cem').set(auth(tokens.VENTAS));
    // El en tránsito de CEM-001 sigue siendo 30 por la OC-2026-0001 de la semilla.
    expect(existenciasCem.body.items[0]).toMatchObject({
      sku: 'CEM-001',
      saldoLogico: 16,
      disponibleVenta: 16,
      enTransito: 30,
      alertaStockBajo: true,
    });
    const existenciasYes = await request(app).get('/api/existencias?q=yes').set(auth(tokens.VENTAS));
    expect(existenciasYes.body.items[0]).toMatchObject({
      sku: 'YES-020',
      saldoLogico: 10,
      disponibleVenta: 10,
      sinMovimientos: false,
    });

    /* 5) ALMACEN registra un conteo físico de ALM-016 con faltante (60 → 56). */
    const conteo = await request(app)
      .post('/api/conteos')
      .set(auth(tokens.ALMACEN))
      .send({ sku: 'ALM-016', cantidadFisica: 56, observacion: 'Faltante en conteo cíclico' });
    expect(conteo.status).toBe(201);
    const idDiscrepancia = conteo.body.id as number;
    expect(conteo.body).toMatchObject({
      sku: 'ALM-016',
      cantidadLogica: 60,
      cantidadFisica: 56,
      diferencia: -4,
      cantidadEnRevision: 4,
      estado: 'EN_REVISION',
      saldoLogicoActual: 60,
      disponibleVentaActual: 56,
      enRevisionActual: 4,
    });

    // Mientras la revisión está abierta no se puede vender más que el disponible (56).
    const exceso = await request(app)
      .post('/api/salidas')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'SAL-FLUJO-0002', sku: 'ALM-016', cantidad: 57 });
    expect(exceso.status).toBe(422);
    expect(exceso.body.error.codigo).toBe('STOCK_INSUFICIENTE');

    /* 6) ADMIN lista las revisiones abiertas y resuelve la nueva con AJUSTAR. */
    const abiertas = await request(app).get('/api/auditoria/discrepancias').set(auth(tokens.ADMIN));
    expect(abiertas.status).toBe(200);
    expect((abiertas.body as Array<{ id: number; estado: string }>).map((d) => d.id)).toEqual(
      expect.arrayContaining([1, idDiscrepancia]),
    );

    const resolucion = await request(app)
      .post(`/api/auditoria/discrepancias/${idDiscrepancia}/resolver`)
      .set(auth(tokens.ADMIN))
      .send({ decision: 'AJUSTAR', observacion: 'Faltante confirmado y regularizado' });
    expect(resolucion.status).toBe(200);
    const idMovAjuste = resolucion.body.idMovAjuste as string;
    expect(idMovAjuste).toMatch(/^AJU-/);
    expect(resolucion.body).toMatchObject({
      id: idDiscrepancia,
      estado: 'RESUELTA',
      decision: 'AJUSTAR',
      saldoLogicoActual: 56,
      disponibleVentaActual: 56,
      enRevisionActual: 0,
    });

    const saldoAlm = await sql<{ saldo_logico: string; en_revision: string; disponible_venta: string }>(
      pool,
      `SELECT saldo_logico, en_revision, disponible_venta FROM saldos_inventario WHERE sku = 'ALM-016'`,
    );
    expect(saldoAlm[0]).toEqual({ saldo_logico: '56.000', en_revision: '0.000', disponible_venta: '56.000' });

    /* 7) Auditoría: eventos de todo el flujo y ajuste en el historial. */
    const eventosRes = await request(app).get('/api/auditoria/eventos?limite=100').set(auth(tokens.ADMIN));
    expect(eventosRes.status).toBe(200);
    const eventos = eventosRes.body as Array<{ tipo: string; entidadId: string; idMov: string | null; resultado: string }>;
    const tiposOk = new Set(eventos.filter((e) => e.resultado === 'OK').map((e) => e.tipo));

    for (const tipo of [
      'ORDEN_COMPRA_EMITIDA',
      'RECEPCION_CONFIRMADA',
      'ALERTA_RESUELTA',
      'SALIDA_REGISTRADA',
      'ALERTA_ACTIVADA',
      'DISCREPANCIA_REGISTRADA',
      'DISCREPANCIA_RESUELTA',
    ]) {
      expect(tiposOk.has(tipo), `falta evento ${tipo}`).toBe(true);
    }
    expect(eventos.some((e) => e.tipo === 'ORDEN_COMPRA_EMITIDA' && e.entidadId === idOc)).toBe(true);
    expect(eventos.some((e) => e.tipo === 'DISCREPANCIA_RESUELTA' && e.idMov === idMovAjuste)).toBe(true);

    const ajustes = await request(app).get('/api/auditoria/ajustes').set(auth(tokens.ADMIN));
    expect(ajustes.status).toBe(200);
    expect(ajustes.body).toEqual([
      expect.objectContaining({
        idMov: idMovAjuste,
        tipo: 'AJUSTE_NEGATIVO',
        sku: 'ALM-016',
        cantidad: -4,
        saldoAnterior: 60,
        saldoPosterior: 56,
        idDiscrepancia,
      }),
    ]);

    /* 8) Kardex append-only: 9 de semilla + 2 recepciones + 1 salida + 1 ajuste. */
    const kardex = await sql<{ total: string }>(pool, 'SELECT COUNT(*) AS total FROM movimientos_kardex');
    expect(Number(kardex[0]?.total)).toBe(13);
    const snapshots = await sql<{ total: string }>(pool, 'SELECT COUNT(*) AS total FROM movimientos_resultados');
    expect(Number(snapshots[0]?.total)).toBe(4);

    /* 9) Recuperación y replay devuelven el estado histórico congelado. */
    const recuperado = await request(app).get('/api/movimientos/REC-FLUJO-0002').set(auth(tokens.ALMACEN));
    expect(recuperado.status).toBe(200);
    expect(recuperado.body).toMatchObject({
      recuperado: true,
      saldoPosterior: 28,
      disponibleVenta: 28,
      estadoOrdenCompra: 'CERRADA',
      pendienteOrden: 0,
      alertasResueltas: 1,
    });

    const replayRec = await request(app)
      .post('/api/recepciones')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'REC-FLUJO-0002', idOc, numLinea: 2, cantidad: 20, observacion: 'Llegada de cemento' });
    expect(replayRec.status).toBe(200);
    expect(replayRec.headers['idempotent-replay']).toBe('true');
    expect(replayRec.body).toMatchObject({
      replay: true,
      saldoPosterior: 28,
      disponibleVenta: 28,
      estadoOrdenCompra: 'CERRADA',
      alertasResueltas: 1,
    });

    /* 10) El asistente responde con los datos reales resultantes del flujo. */
    const asistente = await request(app)
      .post('/api/asistente/consulta')
      .set(auth(tokens.VENTAS))
      .send({ pregunta: '¿Cuánto cemento CEM-001 hay disponible?' });
    expect(asistente.status).toBe(200);
    expect(asistente.body.tipo).toBe('CONSULTA');
    expect(asistente.body.respuesta).toContain('16');
  });
});
