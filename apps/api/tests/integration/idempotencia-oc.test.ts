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

function cuerpoOc(idMov: string, overrides: Record<string, unknown> = {}) {
  return {
    idMov,
    idProveedor: 3,
    observacion: 'Compra idempotente de acero',
    lineas: [{ sku: 'ACR-002', cantidad: 5, precioUnitario: 33.333 }],
    ...overrides,
  };
}

describe('idempotencia de emisión de órdenes de compra', () => {
  it('emite una OC con idMov (201) y un reintento idéntico devuelve 200 replay sin duplicar', async () => {
    const { app, pool } = entorno;
    const cuerpo = cuerpoOc('OC-IDEM-0001');

    const primera = await request(app).post('/api/ordenes-compra').set(auth(tokens.COMPRAS)).send(cuerpo);
    expect(primera.status).toBe(201);
    expect(primera.headers['idempotent-replay']).toBeUndefined();
    expect(primera.body).toMatchObject({
      estado: 'EMITIDA',
      idProveedor: 3,
      proveedor: 'Aceros Industriales del Pacífico S.A.C.',
      observacion: 'Compra idempotente de acero',
      emitidaPor: 'Rosa Delgado',
      idMovOrigen: 'OC-IDEM-0001',
    });
    expect(primera.body.replay).toBeUndefined();
    expect(primera.body.idOc).toMatch(/^OC-\d{4}-\d{4}$/);
    expect(primera.body.lineas).toEqual([
      {
        numLinea: 1,
        sku: 'ACR-002',
        producto: 'Acero corrugado 3/8" x 9 m',
        unidad: 'VAR',
        cantidadOrdenada: 5,
        cantidadRecibida: 0,
        cantidadPendiente: 5,
        precioUnitario: 33.333,
      },
    ]);

    // Reintento con el mismo identificador y contenido (incluso en minúsculas).
    const replay = await request(app)
      .post('/api/ordenes-compra')
      .set(auth(tokens.COMPRAS))
      .send({ ...cuerpo, idMov: 'oc-idem-0001' });
    expect(replay.status).toBe(200);
    expect(replay.headers['idempotent-replay']).toBe('true');
    expect(replay.body).toMatchObject({
      idOc: primera.body.idOc,
      idMovOrigen: 'OC-IDEM-0001',
      replay: true,
      estado: 'EMITIDA',
      emitidaEn: primera.body.emitidaEn,
    });
    expect(replay.body.lineas).toEqual(primera.body.lineas);

    // Solo existe una orden con ese identificador y una única auditoría de emisión.
    const ordenes = await sql(pool, `SELECT id_oc FROM ordenes_compra WHERE id_mov_origen = 'OC-IDEM-0001'`);
    expect(ordenes).toHaveLength(1);
    const lineas = await sql(pool, `SELECT 1 FROM lineas_orden_compra WHERE id_oc = $1`, [primera.body.idOc]);
    expect(lineas).toHaveLength(1);
    const eventos = await sql<{ total: string }>(
      pool,
      `SELECT COUNT(*) AS total FROM eventos_auditoria
       WHERE tipo = 'ORDEN_COMPRA_EMITIDA' AND entidad_id = $1`,
      [primera.body.idOc],
    );
    expect(Number(eventos[0]?.total)).toBe(1);
  });

  it('reutilizar el idMov con un contenido distinto devuelve 409 ID_MOVIMIENTO_CONFLICTO', async () => {
    const { app, pool } = entorno;
    const cuerpo = cuerpoOc('OC-IDEM-0002');
    const primera = await request(app).post('/api/ordenes-compra').set(auth(tokens.COMPRAS)).send(cuerpo);
    expect(primera.status).toBe(201);

    const variantes = [
      cuerpoOc('OC-IDEM-0002', { lineas: [{ sku: 'ACR-002', cantidad: 6, precioUnitario: 33.333 }] }),
      cuerpoOc('OC-IDEM-0002', { lineas: [{ sku: 'ACR-002', cantidad: 5, precioUnitario: 33.334 }] }),
      cuerpoOc('OC-IDEM-0002', { idProveedor: 1 }),
      cuerpoOc('OC-IDEM-0002', { observacion: 'Otra observación distinta' }),
      cuerpoOc('OC-IDEM-0002', {
        lineas: [
          { sku: 'ACR-002', cantidad: 5, precioUnitario: 33.333 },
          { sku: 'CEM-001', cantidad: 1, precioUnitario: 25 },
        ],
      }),
    ];

    for (const variante of variantes) {
      const conflicto = await request(app).post('/api/ordenes-compra').set(auth(tokens.COMPRAS)).send(variante);
      expect(conflicto.status).toBe(409);
      expect(conflicto.body.error.codigo).toBe('ID_MOVIMIENTO_CONFLICTO');
      expect(conflicto.body.error.detalles).toEqual({ idMov: 'OC-IDEM-0002', idOc: primera.body.idOc });
    }

    const total = await sql<{ total: string }>(
      pool,
      `SELECT COUNT(*) AS total FROM ordenes_compra WHERE id_mov_origen = 'OC-IDEM-0002'`,
    );
    expect(Number(total[0]?.total)).toBe(1);
  });

  it('el replay no consume correlativo: la siguiente OC usa el número siguiente', async () => {
    const { app, pool } = entorno;
    const primera = await request(app)
      .post('/api/ordenes-compra')
      .set(auth(tokens.COMPRAS))
      .send(cuerpoOc('OC-CORR-0001'));
    expect(primera.status).toBe(201);

    // Tres reintentos idénticos.
    for (let i = 0; i < 3; i += 1) {
      const replay = await request(app)
        .post('/api/ordenes-compra')
        .set(auth(tokens.COMPRAS))
        .send(cuerpoOc('OC-CORR-0001'));
      expect(replay.status).toBe(200);
      expect(replay.body.idOc).toBe(primera.body.idOc);
    }

    const segunda = await request(app)
      .post('/api/ordenes-compra')
      .set(auth(tokens.COMPRAS))
      .send(cuerpoOc('OC-CORR-0002', { observacion: 'Segunda orden distinta' }));
    expect(segunda.status).toBe(201);

    const [anioA, , numeroA] = (primera.body.idOc as string).split('-');
    const [anioB, , numeroB] = (segunda.body.idOc as string).split('-');
    expect(anioB).toBe(anioA);
    expect(Number(numeroB)).toBe(Number(numeroA) + 1);

    const total = await sql<{ total: string }>(pool, 'SELECT COUNT(*) AS total FROM ordenes_compra');
    expect(Number(total[0]?.total)).toBe(8); // 6 de la semilla + 2 nuevas
  });

  it('dos emisiones concurrentes con el mismo idMov: una crea (201) y la otra recibe replay (200)', async () => {
    const { app, pool } = entorno;
    const cuerpo = cuerpoOc('OC-CONC-0001');

    const respuestas = await Promise.all([
      request(app).post('/api/ordenes-compra').set(auth(tokens.COMPRAS)).send(cuerpo),
      request(app).post('/api/ordenes-compra').set(auth(tokens.COMPRAS)).send(cuerpo),
      request(app).post('/api/ordenes-compra').set(auth(tokens.COMPRAS)).send(cuerpo),
    ]);

    const estados = respuestas.map((r) => r.status).sort();
    expect(estados).toEqual([200, 200, 201]);
    const original = respuestas.find((r) => r.status === 201)!;
    const replays = respuestas.filter((r) => r.status === 200);
    for (const replay of replays) {
      expect(replay.headers['idempotent-replay']).toBe('true');
      expect(replay.body.replay).toBe(true);
      expect(replay.body.idOc).toBe(original.body.idOc);
    }

    const ordenes = await sql(pool, `SELECT id_oc FROM ordenes_compra WHERE id_mov_origen = 'OC-CONC-0001'`);
    expect(ordenes).toHaveLength(1);
  });

  it('sin idMov cada emisión crea una orden nueva con idMovOrigen nulo', async () => {
    const { app, pool } = entorno;
    const base = { idProveedor: 1, lineas: [{ sku: 'CEM-001', cantidad: 1, precioUnitario: 25 }] };

    const a = await request(app).post('/api/ordenes-compra').set(auth(tokens.COMPRAS)).send(base);
    const b = await request(app).post('/api/ordenes-compra').set(auth(tokens.COMPRAS)).send(base);
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(a.body.idOc).not.toBe(b.body.idOc);
    expect(a.body.idMovOrigen).toBeNull();
    expect(b.body.idMovOrigen).toBeNull();

    const sinOrigen = await sql<{ total: string }>(
      pool,
      `SELECT COUNT(*) AS total FROM ordenes_compra WHERE id_mov_origen IS NULL AND id_oc NOT LIKE 'OC-2025-%' AND id_oc NOT IN ('OC-2026-0001','OC-2026-0002','OC-2026-0003','OC-2026-0004')`,
    );
    expect(Number(sinOrigen[0]?.total)).toBe(2);
  });

  it('valida idMov y mantiene el RBAC (solo COMPRAS/ADMIN emiten)', async () => {
    const { app } = entorno;

    const invalido = await request(app)
      .post('/api/ordenes-compra')
      .set(auth(tokens.COMPRAS))
      .send(cuerpoOc('OC 1'));
    expect(invalido.status).toBe(422);
    expect(invalido.body.error.codigo).toBe('DATOS_INVALIDOS');

    const corto = await request(app)
      .post('/api/ordenes-compra')
      .set(auth(tokens.COMPRAS))
      .send(cuerpoOc('OC'));
    expect(corto.status).toBe(422);

    for (const rol of ['ALMACEN', 'VENTAS'] as const) {
      const denegado = await request(app)
        .post('/api/ordenes-compra')
        .set(auth(tokens[rol]))
        .send(cuerpoOc('OC-RBAC-0001'));
      expect(denegado.status).toBe(403);
      expect(denegado.body.error.codigo).toBe('ACCESO_DENEGADO');
    }

    const admin = await request(app)
      .post('/api/ordenes-compra')
      .set(auth(tokens.ADMIN))
      .send(cuerpoOc('OC-RBAC-0002'));
    expect(admin.status).toBe(201);
    expect(admin.body.idMovOrigen).toBe('OC-RBAC-0002');
  });

  it('lista las órdenes incluyendo idMovOrigen y permite recuperar la orden por replay', async () => {
    const { app } = entorno;
    const creada = await request(app)
      .post('/api/ordenes-compra')
      .set(auth(tokens.COMPRAS))
      .send(cuerpoOc('OC-LIST-0001'));
    expect(creada.status).toBe(201);

    const lista = await request(app).get('/api/ordenes-compra').set(auth(tokens.VENTAS));
    expect(lista.status).toBe(200);
    const encontrada = (lista.body as Array<{ idOc: string; idMovOrigen: string | null }>).find(
      (o) => o.idOc === creada.body.idOc,
    );
    expect(encontrada?.idMovOrigen).toBe('OC-LIST-0001');
  });
});
