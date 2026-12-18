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

describe('revisiones físicas: acceso restringido', () => {
  it('solo ADMIN lista y resuelve discrepancias; los demás roles reciben 403', async () => {
    const { app, pool } = entorno;

    for (const rol of ['ALMACEN', 'COMPRAS', 'VENTAS'] as const) {
      const lista = await request(app).get('/api/auditoria/discrepancias').set(auth(tokens[rol]));
      expect(lista.status).toBe(403);
      expect(lista.body.error.codigo).toBe('ACCESO_DENEGADO');

      const resolver = await request(app)
        .post('/api/auditoria/discrepancias/1/resolver')
        .set(auth(tokens[rol]))
        .send({ decision: 'AJUSTAR', observacion: 'Intento sin permisos' });
      expect(resolver.status).toBe(403);
      expect(resolver.body.error.codigo).toBe('ACCESO_DENEGADO');
    }

    const admin = await request(app).get('/api/auditoria/discrepancias').set(auth(tokens.ADMIN));
    expect(admin.status).toBe(200);
    expect(admin.body).toHaveLength(1);
    expect(admin.body[0]).toMatchObject({
      id: 1,
      sku: 'TUB-004',
      producto: 'Tubo PVC Sanitario 4" x 3 m',
      unidad: 'UNID',
      ubicacion: 'Bodega Central',
      cantidadLogica: 16,
      cantidadFisica: 13,
      diferencia: -3,
      cantidadEnRevision: 3,
      estado: 'EN_REVISION',
      motivo: 'Faltante detectado en conteo cíclico',
      detectadaPor: 'Carlos Mendoza',
      decision: null,
      idMovAjuste: null,
      saldoLogicoActual: 16,
      disponibleVentaActual: 13,
      enRevisionActual: 3,
    });
    expect(admin.body[0].resueltaPor).toBeNull();

    // Los intentos denegados quedaron auditados.
    let eventos: Array<{ actor_rol: string }> = [];
    for (let intento = 0; intento < 20 && eventos.length < 3; intento += 1) {
      eventos = await sql<{ actor_rol: string }>(
        pool,
        `SELECT actor_rol FROM eventos_auditoria
         WHERE tipo = 'ACCESO_DENEGADO' AND resultado = 'RECHAZADO'
           AND entidad_id = 'POST /api/auditoria/discrepancias/1/resolver'`,
      );
      if (eventos.length < 3) await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(eventos.map((e) => e.actor_rol).sort()).toEqual(['ALMACEN', 'COMPRAS', 'VENTAS']);
  });
});

describe('resolución de discrepancias', () => {
  it('AJUSTAR registra un asiento de ajuste en el kardex, corrige el saldo y libera la revisión', async () => {
    const { app, pool } = entorno;

    const res = await request(app)
      .post('/api/auditoria/discrepancias/1/resolver')
      .set(auth(tokens.ADMIN))
      .send({ decision: 'AJUSTAR', observacion: 'Faltante confirmado en recuento físico' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      id: 1,
      sku: 'TUB-004',
      estado: 'RESUELTA',
      decision: 'AJUSTAR',
      diferencia: -3,
      resueltaPor: 'Patricia Vega',
      observacionResolucion: 'Faltante confirmado en recuento físico',
      saldoLogicoActual: 13,
      disponibleVentaActual: 13,
      enRevisionActual: 0,
    });
    const idMovAjuste = res.body.idMovAjuste as string;
    expect(idMovAjuste).toMatch(/^AJU-[0-9A-F-]{36}$/);

    // Saldo actualizado.
    const saldo = await sql<{ saldo_logico: string; en_revision: string; disponible_venta: string }>(
      pool,
      `SELECT saldo_logico, en_revision, disponible_venta FROM saldos_inventario WHERE sku = 'TUB-004' AND id_ubicacion = 1`,
    );
    expect(saldo[0]).toEqual({ saldo_logico: '13.000', en_revision: '0.000', disponible_venta: '13.000' });

    // Asiento de ajuste negativo en el kardex (append-only, con referencia a la discrepancia).
    const ajuste = await sql<{
      tipo: string;
      cantidad: string;
      saldo_anterior: string;
      saldo_posterior: string;
      id_discrepancia: string;
      motivo: string;
      registrado_por: string;
    }>(
      pool,
      `SELECT tipo, cantidad, saldo_anterior, saldo_posterior, id_discrepancia, motivo, registrado_por
       FROM movimientos_kardex WHERE id_mov = $1`,
      [idMovAjuste],
    );
    expect(ajuste[0]).toEqual({
      tipo: 'AJUSTE_NEGATIVO',
      cantidad: '-3.000',
      saldo_anterior: '16.000',
      saldo_posterior: '13.000',
      id_discrepancia: '1',
      motivo: 'Ajuste por conteo físico',
      registrado_por: '4',
    });

    // El kardex original no se tocó: siguen los 9 movimientos de la semilla + 1 ajuste.
    const total = await sql<{ total: string }>(pool, `SELECT COUNT(*) AS total FROM movimientos_kardex`);
    expect(Number(total[0]?.total)).toBe(10);

    // Auditoría: resolución y evento de ajuste disponibles para ADMIN.
    const eventos = await sql<{ tipo: string; id_mov: string | null }>(
      pool,
      `SELECT tipo, id_mov FROM eventos_auditoria WHERE tipo = 'DISCREPANCIA_RESUELTA'`,
    );
    expect(eventos).toEqual([{ tipo: 'DISCREPANCIA_RESUELTA', id_mov: idMovAjuste }]);

    const historial = await request(app).get('/api/auditoria/ajustes').set(auth(tokens.ADMIN));
    expect(historial.status).toBe(200);
    expect(historial.body).toHaveLength(1);
    expect(historial.body[0]).toMatchObject({
      idMov: idMovAjuste,
      tipo: 'AJUSTE_NEGATIVO',
      sku: 'TUB-004',
      cantidad: -3,
      saldoAnterior: 16,
      saldoPosterior: 13,
      registradoPor: 'Patricia Vega',
      idDiscrepancia: 1,
      idMovReferencia: null,
    });

    // La disponibilidad refleja la corrección: 13 disponibles de 13 lógicos.
    const existencias = await request(app).get('/api/existencias?q=tub').set(auth(tokens.VENTAS));
    expect(existencias.body.items[0]).toMatchObject({ saldoLogico: 13, enRevision: 0, disponibleVenta: 13, sinMovimientos: false });

    // Una segunda resolución devuelve 409.
    const repetida = await request(app)
      .post('/api/auditoria/discrepancias/1/resolver')
      .set(auth(tokens.ADMIN))
      .send({ decision: 'MANTENER', observacion: 'Segundo intento de resolución' });
    expect(repetida.status).toBe(409);
    expect(repetida.body.error.codigo).toBe('REVISION_YA_RESUELTA');

    // El ajuste quedó registrado como movimiento recuperable.
    const recuperado = await request(app).get(`/api/movimientos/${idMovAjuste}`).set(auth(tokens.ADMIN));
    expect(recuperado.status).toBe(200);
    expect(recuperado.body).toMatchObject({ idMov: idMovAjuste, tipo: 'AJUSTE_NEGATIVO', recuperado: true });
  });

  it('MANTENER libera las unidades en revisión sin tocar el saldo ni crear asiento', async () => {
    const { app, pool } = entorno;

    const res = await request(app)
      .post('/api/auditoria/discrepancias/1/resolver')
      .set(auth(tokens.ADMIN))
      .send({ decision: 'MANTENER', observacion: 'El conteo fue erróneo; se mantiene el saldo del sistema' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      estado: 'RESUELTA',
      decision: 'MANTENER',
      idMovAjuste: null,
      saldoLogicoActual: 16,
      disponibleVentaActual: 16,
      enRevisionActual: 0,
    });

    const saldo = await sql<{ saldo_logico: string; en_revision: string; disponible_venta: string }>(
      pool,
      `SELECT saldo_logico, en_revision, disponible_venta FROM saldos_inventario WHERE sku = 'TUB-004'`,
    );
    expect(saldo[0]).toEqual({ saldo_logico: '16.000', en_revision: '0.000', disponible_venta: '16.000' });

    const ajustes = await sql(pool, `SELECT 1 FROM movimientos_kardex WHERE tipo LIKE 'AJUSTE%'`);
    expect(ajustes).toHaveLength(0);

    const historial = await request(app).get('/api/auditoria/ajustes').set(auth(tokens.ADMIN));
    expect(historial.body).toEqual([]);

    // Tras liberar la revisión, TUB-004 vuelve a estar disponible para venta (16).
    const venta = await request(app)
      .post('/api/salidas')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'SAL-TUB-LIBRE-1', sku: 'TUB-004', cantidad: 15 });
    expect(venta.status).toBe(201);
    expect(venta.body).toMatchObject({ saldoAnterior: 16, saldoPosterior: 1, disponibleVenta: 1, alertasActivadas: 1 });
  });

  it('valida el cuerpo, la existencia y el identificador de la revisión', async () => {
    const { app } = entorno;
    const resolver = (id: string, cuerpo: Record<string, unknown>) =>
      request(app).post(`/api/auditoria/discrepancias/${id}/resolver`).set(auth(tokens.ADMIN)).send(cuerpo);

    const sinObservacion = await resolver('1', { decision: 'AJUSTAR' });
    expect(sinObservacion.status).toBe(422);
    expect(sinObservacion.body.error.codigo).toBe('DATOS_INVALIDOS');

    const observacionCorta = await resolver('1', { decision: 'AJUSTAR', observacion: 'abc' });
    expect(observacionCorta.status).toBe(422);

    const decisionInvalida = await resolver('1', { decision: 'BORRAR', observacion: 'Observación válida' });
    expect(decisionInvalida.status).toBe(422);

    const idInvalido = await resolver('abc', { decision: 'AJUSTAR', observacion: 'Observación válida' });
    expect(idInvalido.status).toBe(422);

    const inexistente = await resolver('999', { decision: 'AJUSTAR', observacion: 'Observación válida' });
    expect(inexistente.status).toBe(404);
    expect(inexistente.body.error.codigo).toBe('REVISION_NO_ENCONTRADA');
  });
});

describe('registro de conteos físicos', () => {
  it('un faltante bloquea unidades en revisión y un sobrante no bloquea', async () => {
    const { app, pool } = entorno;

    const conteo = await request(app)
      .post('/api/conteos')
      .set(auth(tokens.ALMACEN))
      .send({ sku: 'cem-001', cantidadFisica: 5, observacion: 'Conteo cíclico semanal' });
    expect(conteo.status).toBe(201);
    expect(conteo.body).toMatchObject({
      sku: 'CEM-001',
      cantidadLogica: 8,
      cantidadFisica: 5,
      diferencia: -3,
      cantidadEnRevision: 3,
      estado: 'EN_REVISION',
      motivo: 'Conteo cíclico semanal',
      detectadaPor: 'Carlos Mendoza',
      saldoLogicoActual: 8,
      disponibleVentaActual: 5,
      enRevisionActual: 3,
    });
    expect(typeof conteo.body.id).toBe('number');

    // El saldo lógico no cambia; el disponible baja a 5.
    const saldo = await sql<{ saldo_logico: string; en_revision: string; disponible_venta: string }>(
      pool,
      `SELECT saldo_logico, en_revision, disponible_venta FROM saldos_inventario WHERE sku = 'CEM-001'`,
    );
    expect(saldo[0]).toEqual({ saldo_logico: '8.000', en_revision: '3.000', disponible_venta: '5.000' });

    // No se puede vender más que el disponible ajustado (5).
    const exceso = await request(app)
      .post('/api/salidas')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'SAL-CEM-CONTE0', sku: 'CEM-001', cantidad: 6 });
    expect(exceso.status).toBe(422);
    expect(exceso.body.error.codigo).toBe('STOCK_INSUFICIENTE');

    // La alerta de CEM-001 (umbral 18) ya estaba activa: no se duplica.
    const alertas = await sql(pool, `SELECT 1 FROM alertas_stock WHERE sku = 'CEM-001' AND estado = 'ACTIVA'`);
    expect(alertas).toHaveLength(1);

    // Un segundo conteo del mismo producto mientras hay revisión abierta → 409.
    const bloqueado = await request(app)
      .post('/api/conteos')
      .set(auth(tokens.ALMACEN))
      .send({ sku: 'CEM-001', cantidadFisica: 7 });
    expect(bloqueado.status).toBe(409);
    expect(bloqueado.body.error.codigo).toBe('REVISION_ABIERTA');

    // Sobrante en ACR-002: 45 en sistema vs 50 contados → no bloquea unidades.
    const sobrante = await request(app)
      .post('/api/conteos')
      .set(auth(tokens.ALMACEN))
      .send({ sku: 'ACR-002', cantidadFisica: 50 });
    expect(sobrante.status).toBe(201);
    expect(sobrante.body).toMatchObject({
      sku: 'ACR-002',
      cantidadLogica: 45,
      cantidadFisica: 50,
      diferencia: 5,
      cantidadEnRevision: 0,
      estado: 'EN_REVISION',
      saldoLogicoActual: 45,
      disponibleVentaActual: 45,
      enRevisionActual: 0,
    });
    const saldoAcr = await sql<{ en_revision: string; disponible_venta: string }>(
      pool,
      `SELECT en_revision, disponible_venta FROM saldos_inventario WHERE sku = 'ACR-002'`,
    );
    expect(saldoAcr[0]).toEqual({ en_revision: '0.000', disponible_venta: '45.000' });

    // ADMIN ajusta el sobrante: saldo 45 → 50 con AJUSTE_POSITIVO.
    const resolucion = await request(app)
      .post(`/api/auditoria/discrepancias/${sobrante.body.id}/resolver`)
      .set(auth(tokens.ADMIN))
      .send({ decision: 'AJUSTAR', observacion: 'Sobrante verificado y regularizado' });
    expect(resolucion.status).toBe(200);
    expect(resolucion.body).toMatchObject({
      estado: 'RESUELTA',
      decision: 'AJUSTAR',
      saldoLogicoActual: 50,
      disponibleVentaActual: 50,
      enRevisionActual: 0,
    });
    const ajuste = await sql<{ tipo: string; cantidad: string; saldo_anterior: string; saldo_posterior: string }>(
      pool,
      `SELECT tipo, cantidad, saldo_anterior, saldo_posterior FROM movimientos_kardex WHERE id_mov = $1`,
      [resolucion.body.idMovAjuste],
    );
    expect(ajuste[0]).toEqual({ tipo: 'AJUSTE_POSITIVO', cantidad: '5.000', saldo_anterior: '45.000', saldo_posterior: '50.000' });
  });

  it('rechaza conteos sin diferencia, de productos sin existencias, inexistentes o sin permisos', async () => {
    const { app } = entorno;
    const contar = (cuerpo: Record<string, unknown>, token = tokens.ALMACEN) =>
      request(app).post('/api/conteos').set(auth(token)).send(cuerpo);

    // TUB-004 ya tiene una revisión abierta en la semilla.
    const abierta = await contar({ sku: 'TUB-004', cantidadFisica: 10 });
    expect(abierta.status).toBe(409);
    expect(abierta.body.error.codigo).toBe('REVISION_ABIERTA');
    expect(abierta.body.error.detalles).toEqual({ idDiscrepancia: 1 });

    const sinDiferencia = await contar({ sku: 'ACR-002', cantidadFisica: 45 });
    expect(sinDiferencia.status).toBe(422);
    expect(sinDiferencia.body.error.codigo).toBe('SIN_DIFERENCIA');

    const sinExistencias = await contar({ sku: 'YES-020', cantidadFisica: 2 });
    expect(sinExistencias.status).toBe(422);
    expect(sinExistencias.body.error.codigo).toBe('SIN_EXISTENCIAS');

    const inexistente = await contar({ sku: 'NO-EXISTE', cantidadFisica: 2 });
    expect(inexistente.status).toBe(404);
    expect(inexistente.body.error.codigo).toBe('PRODUCTO_NO_ENCONTRADO');

    const negativa = await contar({ sku: 'ALM-016', cantidadFisica: -1 });
    expect(negativa.status).toBe(422);
    expect(negativa.body.error.codigo).toBe('DATOS_INVALIDOS');

    const ventas = await contar({ sku: 'ALM-016', cantidadFisica: 59 }, tokens.VENTAS);
    expect(ventas.status).toBe(403);
    expect(ventas.body.error.codigo).toBe('ACCESO_DENEGADO');

    const compras = await contar({ sku: 'ALM-016', cantidadFisica: 59 }, tokens.COMPRAS);
    expect(compras.status).toBe(403);
  });

  it('el ajuste se aplica sobre el saldo vigente si hubo movimientos durante la revisión', async () => {
    const { app, pool } = entorno;
    // TUB-004: revisión abierta por faltante de 3 (logica 16, en_revision 3, disponible 13).
    // Durante la revisión se reciben 9 u. de la OC-2026-0002 (pendiente 18 → 9).
    const rec = await request(app)
      .post('/api/recepciones')
      .set(auth(tokens.ALMACEN))
      .send({ idMov: 'REC-DUR-0001', idOc: 'OC-2026-0002', numLinea: 1, cantidad: 9 });
    expect(rec.status).toBe(201);
    expect(rec.body).toMatchObject({ saldoAnterior: 16, saldoPosterior: 25, disponibleVenta: 22, pendienteLinea: 9 });

    const res = await request(app)
      .post('/api/auditoria/discrepancias/1/resolver')
      .set(auth(tokens.ADMIN))
      .send({ decision: 'AJUSTAR', observacion: 'Se confirma el faltante pese a la recepción' });
    expect(res.status).toBe(200);
    // El ajuste de -3 se aplica sobre el saldo vigente 25 → 22; se liberan las 3 en revisión.
    expect(res.body).toMatchObject({
      estado: 'RESUELTA',
      saldoLogicoActual: 22,
      enRevisionActual: 0,
      disponibleVentaActual: 22,
    });

    const mov = await sql<{ cantidad: string; saldo_anterior: string; saldo_posterior: string }>(
      pool,
      `SELECT cantidad, saldo_anterior, saldo_posterior FROM movimientos_kardex WHERE id_mov = $1`,
      [res.body.idMovAjuste],
    );
    expect(mov[0]).toEqual({ cantidad: '-3.000', saldo_anterior: '25.000', saldo_posterior: '22.000' });
    const saldo = await sql<{ saldo_logico: string; en_revision: string; disponible_venta: string }>(
      pool,
      `SELECT saldo_logico, en_revision, disponible_venta FROM saldos_inventario WHERE sku = 'TUB-004'`,
    );
    expect(saldo[0]).toEqual({ saldo_logico: '22.000', en_revision: '0.000', disponible_venta: '22.000' });
  });
});
