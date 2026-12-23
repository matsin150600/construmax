import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { CREDENCIALES, auth, crearEntorno, sql, type EntornoPrueba } from '../helpers/entorno';

let entorno: EntornoPrueba;

beforeAll(async () => {
  entorno = await crearEntorno();
});

beforeEach(async () => {
  await entorno.reiniciar();
});

afterAll(async () => {
  await entorno.cerrar();
});

async function login(rol: keyof typeof CREDENCIALES): Promise<string> {
  const { email, password } = CREDENCIALES[rol];
  const res = await request(entorno.app).post('/api/auth/login').send({ email, password });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

describe('autenticación', () => {
  it('inicia sesión con credenciales válidas y devuelve el usuario autenticado', async () => {
    const { app, pool } = entorno;
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: '  ADMIN@construmax.pe ', password: CREDENCIALES.ADMIN.password });
    expect(res.status).toBe(200);
    expect(res.body.usuario).toEqual({
      id: 4,
      email: 'admin@construmax.pe',
      nombre: 'Patricia Vega',
      rol: 'ADMIN',
    });
    expect(typeof res.body.token).toBe('string');
    expect(res.body.token.split('.')).toHaveLength(3);
    expect(new Date(res.body.expiraEn).getTime()).toBeGreaterThan(Date.now());

    const me = await request(app).get('/api/auth/me').set(auth(res.body.token));
    expect(me.status).toBe(200);
    expect(me.body.usuario).toEqual(res.body.usuario);

    const accesos = await sql<{ ultimo_acceso: Date | null }>(pool, `SELECT ultimo_acceso FROM usuarios WHERE id_usuario = 4`);
    expect(accesos[0]?.ultimo_acceso).not.toBeNull();
  });

  it('rechaza credenciales incorrectas con 401 y datos mal formados con 422', async () => {
    const { app } = entorno;

    const malaClave = await request(app)
      .post('/api/auth/login')
      .send({ email: 'almacen@construmax.pe', password: 'ClaveEquivocada#1' });
    expect(malaClave.status).toBe(401);
    expect(malaClave.body).toEqual({
      error: { codigo: 'CREDENCIALES_INVALIDAS', mensaje: 'Correo o contraseña incorrectos.' },
    });

    const correoInexistente = await request(app)
      .post('/api/auth/login')
      .send({ email: 'nadie@construmax.pe', password: 'Almacen#2026' });
    expect(correoInexistente.status).toBe(401);
    expect(correoInexistente.body.error.codigo).toBe('CREDENCIALES_INVALIDAS');

    const correoInvalido = await request(app).post('/api/auth/login').send({ email: 'no-es-correo', password: 'x' });
    expect(correoInvalido.status).toBe(422);
    expect(correoInvalido.body.error.codigo).toBe('DATOS_INVALIDOS');
    expect(correoInvalido.body.error.detalles[0]).toMatchObject({ campo: 'email' });

    const sinPassword = await request(app).post('/api/auth/login').send({ email: 'almacen@construmax.pe' });
    expect(sinPassword.status).toBe(422);
  });

  it('protege las rutas: sin token o con token inválido responde 401 NO_AUTENTICADO', async () => {
    const { app } = entorno;
    for (const [metodo, ruta] of [
      ['get', '/api/existencias'],
      ['get', '/api/ordenes-compra'],
      ['get', '/api/movimientos'],
      ['get', '/api/reposicion'],
      ['get', '/api/auth/me'],
      ['post', '/api/recepciones'],
      ['post', '/api/salidas'],
      ['post', '/api/asistente/consulta'],
    ] as const) {
      const res = await (request(app) as any)[metodo](ruta).send({});
      expect(res.status, `${metodo.toUpperCase()} ${ruta}`).toBe(401);
      expect(res.body.error.codigo).toBe('NO_AUTENTICADO');
    }

    const tokenFalso = await request(app).get('/api/existencias').set(auth('abc.def.ghi'));
    expect(tokenFalso.status).toBe(401);
    expect(tokenFalso.body.error.codigo).toBe('NO_AUTENTICADO');
  });

  it('un usuario desactivado pierde el acceso aunque su token siga vigente', async () => {
    const { app, pool } = entorno;
    const token = await login('VENTAS');
    const ok = await request(app).get('/api/existencias').set(auth(token));
    expect(ok.status).toBe(200);

    await sql(pool, `UPDATE usuarios SET activo = FALSE WHERE email = 'ventas@construmax.pe'`);
    const bloqueado = await request(app).get('/api/existencias').set(auth(token));
    expect(bloqueado.status).toBe(401);
    expect(bloqueado.body.error.codigo).toBe('NO_AUTENTICADO');
    expect(bloqueado.body.error.mensaje).toContain('ya no está activo');

    const loginBloqueado = await request(app).post('/api/auth/login').send(CREDENCIALES.VENTAS);
    expect(loginBloqueado.status).toBe(401);
  });
});

describe('control de acceso por rol en el servidor', () => {
  it('aplica la matriz de permisos en cada extremo', async () => {
    const { app } = entorno;
    const [almacen, compras, ventas, admin] = await Promise.all([
      login('ALMACEN'),
      login('COMPRAS'),
      login('VENTAS'),
      login('ADMIN'),
    ]);

    const recepcion = { idMov: 'REC-RBAC-0001', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 1 };
    const salida = { idMov: 'SAL-RBAC-0001', sku: 'CEM-001', cantidad: 1 };
    const conteo = { sku: 'ALM-016', cantidadFisica: 59 };
    const oc = { idProveedor: 1, lineas: [{ sku: 'CEM-001', cantidad: 1, precioUnitario: 25 }] };
    const params = {
      demandaDiaria: 3,
      plazoEntregaDias: 5,
      stockSeguridad: 6,
      coberturaAdicionalDias: 7,
      umbralCritico: 12,
      loteMinimo: 25,
      multiplo: 25,
    };

    // VENTAS: solo lectura y consultas.
    expect((await request(app).post('/api/recepciones').set(auth(ventas)).send(recepcion)).status).toBe(403);
    expect((await request(app).post('/api/salidas').set(auth(ventas)).send(salida)).status).toBe(403);
    expect((await request(app).post('/api/conteos').set(auth(ventas)).send(conteo)).status).toBe(403);
    expect((await request(app).post('/api/ordenes-compra').set(auth(ventas)).send(oc)).status).toBe(403);
    expect((await request(app).get('/api/proveedores').set(auth(ventas))).status).toBe(403);
    expect((await request(app).put('/api/reposicion/parametros/CEM-001').set(auth(ventas)).send(params)).status).toBe(403);
    expect((await request(app).get('/api/existencias').set(auth(ventas))).status).toBe(200);
    expect((await request(app).get('/api/ordenes-compra').set(auth(ventas))).status).toBe(200);
    expect((await request(app).get('/api/movimientos').set(auth(ventas))).status).toBe(200);
    expect((await request(app).get('/api/reposicion').set(auth(ventas))).status).toBe(200);

    // ALMACEN: recepciones, salidas y conteos; no emite OC ni guarda parámetros.
    expect((await request(app).post('/api/ordenes-compra').set(auth(almacen)).send(oc)).status).toBe(403);
    expect((await request(app).get('/api/proveedores').set(auth(almacen))).status).toBe(403);
    expect((await request(app).put('/api/reposicion/parametros/CEM-001').set(auth(almacen)).send(params)).status).toBe(403);

    // COMPRAS: emite OC y guarda parámetros; no registra movimientos ni ve auditoría.
    expect((await request(app).post('/api/recepciones').set(auth(compras)).send(recepcion)).status).toBe(403);
    expect((await request(app).post('/api/salidas').set(auth(compras)).send(salida)).status).toBe(403);
    expect((await request(app).post('/api/conteos').set(auth(compras)).send(conteo)).status).toBe(403);
    expect((await request(app).get('/api/auditoria/eventos').set(auth(compras))).status).toBe(403);
    expect((await request(app).get('/api/proveedores').set(auth(compras))).status).toBe(200);

    // Ningún rol distinto de ADMIN accede a auditoría.
    for (const token of [almacen, compras, ventas]) {
      expect((await request(app).get('/api/auditoria/discrepancias').set(auth(token))).status).toBe(403);
      expect((await request(app).get('/api/auditoria/eventos').set(auth(token))).status).toBe(403);
      expect((await request(app).get('/api/auditoria/ajustes').set(auth(token))).status).toBe(403);
    }
    expect((await request(app).get('/api/auditoria/eventos').set(auth(admin))).status).toBe(200);
    expect((await request(app).get('/api/auditoria/discrepancias').set(auth(admin))).status).toBe(200);
    expect((await request(app).get('/api/auditoria/ajustes').set(auth(admin))).status).toBe(200);

    // ADMIN puede todo lo operativo.
    const recAdmin = await request(app).post('/api/recepciones').set(auth(admin)).send({ ...recepcion, idMov: 'REC-RBAC-ADM1', cantidad: 1 });
    expect(recAdmin.status).toBe(201);
    const ocAdmin = await request(app).post('/api/ordenes-compra').set(auth(admin)).send(oc);
    expect(ocAdmin.status).toBe(201);
    const paramsAdmin = await request(app).put('/api/reposicion/parametros/ACR-002').set(auth(admin)).send(params);
    expect(paramsAdmin.status).toBe(200);
  });

  it('emite órdenes de compra con correlativo, líneas y validaciones', async () => {
    const { app } = entorno;
    const compras = await login('COMPRAS');

    const res = await request(app)
      .post('/api/ordenes-compra')
      .set(auth(compras))
      .send({
        idProveedor: 2,
        observacion: 'Reposición semanal',
        lineas: [
          { sku: 'cem-001', cantidad: 10, precioUnitario: 28.75 },
          { sku: 'TUB-004', cantidad: 5.5, precioUnitario: 19.125 },
        ],
      });
    expect(res.status).toBe(201);
    expect(res.body.idOc).toMatch(/^OC-\d{4}-\d{4}$/);
    expect(res.body).toMatchObject({
      idProveedor: 2,
      proveedor: 'Distribuidora Ferretera del Norte S.A.C.',
      ubicacion: 'Bodega Central',
      estado: 'EMITIDA',
      emitidaPor: 'Rosa Delgado',
      observacion: 'Reposición semanal',
    });
    expect(res.body.lineas).toHaveLength(2);
    expect(res.body.lineas[0]).toMatchObject({
      numLinea: 1,
      sku: 'CEM-001',
      cantidadOrdenada: 10,
      cantidadRecibida: 0,
      cantidadPendiente: 10,
      precioUnitario: 28.75,
    });
    expect(res.body.lineas[1]).toMatchObject({ numLinea: 2, sku: 'TUB-004', cantidadOrdenada: 5.5, precioUnitario: 19.125 });

    // La orden aparece en el listado (que es visible para todos los roles autenticados).
    const ventas = await login('VENTAS');
    const lista = await request(app).get('/api/ordenes-compra').set(auth(ventas));
    expect(lista.status).toBe(200);
    expect(lista.body.map((o: { idOc: string }) => o.idOc)).toContain(res.body.idOc);
    // Las órdenes abiertas se listan antes que las cerradas.
    const estados = lista.body.map((o: { estado: string }) => o.estado);
    expect(estados.indexOf('CERRADA')).toBeGreaterThan(estados.lastIndexOf('EMITIDA'));

    const proveedores = await request(app).get('/api/proveedores').set(auth(compras));
    expect(proveedores.status).toBe(200);
    expect(proveedores.body).toHaveLength(3);
    expect(proveedores.body.map((p: { razonSocial: string }) => p.razonSocial)).toEqual([
      'Aceros Industriales del Pacífico S.A.C.',
      'Cementos Andinos S.A.C.',
      'Distribuidora Ferretera del Norte S.A.C.',
    ]);
    expect(proveedores.body).toContainEqual(
      expect.objectContaining({ id: 1, ruc: '20123456781', razonSocial: 'Cementos Andinos S.A.C.' }),
    );

    // Validaciones de negocio y DTO.
    const duplicado = await request(app)
      .post('/api/ordenes-compra')
      .set(auth(compras))
      .send({
        idProveedor: 1,
        lineas: [
          { sku: 'CEM-001', cantidad: 1, precioUnitario: 25 },
          { sku: 'CEM-001', cantidad: 2, precioUnitario: 25 },
        ],
      });
    expect(duplicado.status).toBe(422);
    expect(duplicado.body.error.codigo).toBe('LINEAS_DUPLICADAS');

    const proveedorInexistente = await request(app)
      .post('/api/ordenes-compra')
      .set(auth(compras))
      .send({ idProveedor: 99, lineas: [{ sku: 'CEM-001', cantidad: 1, precioUnitario: 25 }] });
    expect(proveedorInexistente.status).toBe(422);
    expect(proveedorInexistente.body.error.codigo).toBe('PROVEEDOR_NO_ENCONTRADO');

    const productoInexistente = await request(app)
      .post('/api/ordenes-compra')
      .set(auth(compras))
      .send({ idProveedor: 1, lineas: [{ sku: 'NO-EXISTE', cantidad: 1, precioUnitario: 25 }] });
    expect(productoInexistente.status).toBe(422);
    expect(productoInexistente.body.error.codigo).toBe('PRODUCTO_NO_ENCONTRADO');

    const sinLineas = await request(app).post('/api/ordenes-compra').set(auth(compras)).send({ idProveedor: 1, lineas: [] });
    expect(sinLineas.status).toBe(422);
    expect(sinLineas.body.error.codigo).toBe('DATOS_INVALIDOS');
  });
});

describe('salud y manejo de errores HTTP', () => {
  it('expone /healthz y /readyz, y responde 404/422 con el contrato de error', async () => {
    const { app } = entorno;
    const salud = await request(app).get('/healthz');
    expect(salud.status).toBe(200);
    expect(salud.body.estado).toBe('ok');

    const listo = await request(app).get('/readyz');
    expect(listo.status).toBe(200);
    expect(listo.body).toMatchObject({ estado: 'listo', baseDatos: 'conectada' });

    const apiSalud = await request(app).get('/api/salud');
    expect(apiSalud.status).toBe(200);
    expect(apiSalud.body.baseDatos).toBe('conectada');

    const noExiste = await request(app).get('/api/ruta-inexistente');
    expect(noExiste.status).toBe(404);
    expect(noExiste.body.error.codigo).toBe('RUTA_NO_ENCONTRADA');

    const jsonMalo = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email": ');
    expect(jsonMalo.status).toBe(422);
    expect(jsonMalo.body.error.codigo).toBe('JSON_INVALIDO');
  });
});
