import { beforeEach, describe, expect, it } from 'vitest';
import type { CalculoReposicionInput, ParametrosReposicion, Rol } from '@construmax/domain';
import { ErrorApi, esErrorApi } from './api-client';
import { DemoClient } from './demo-client';

let cliente: DemoClient;

beforeEach(() => {
  cliente = new DemoClient();
});

function como(rol: Rol): void {
  cliente.cambiarRol(rol);
}

async function capturarError(promesa: Promise<unknown>): Promise<ErrorApi> {
  try {
    await promesa;
  } catch (error) {
    expect(esErrorApi(error)).toBe(true);
    return error as ErrorApi;
  }
  throw new Error('Se esperaba un error y la operación se completó correctamente.');
}

function simulador(
  parcial: Partial<CalculoReposicionInput> & Pick<CalculoReposicionInput, 'disponibleVenta' | 'enTransito' | 'reservado'>,
): CalculoReposicionInput {
  return {
    demandaDiaria: null,
    plazoEntregaDias: null,
    stockSeguridad: null,
    coberturaAdicionalDias: null,
    umbralCritico: null,
    loteMinimo: null,
    multiplo: null,
    ...parcial,
  };
}

const PARAMS_ACR: ParametrosReposicion = {
  demandaDiaria: 3,
  plazoEntregaDias: 20,
  stockSeguridad: 6,
  coberturaAdicionalDias: 7,
  umbralCritico: 12,
  loteMinimo: 25,
  multiplo: 25,
};

describe('DemoClient · datos de ejemplo (paridad con el seed)', () => {
  it('expone las existencias iniciales con saldo lógico, revisión física, disponible y tránsito', async () => {
    const { items, ubicacion } = await cliente.listarExistencias();
    expect(ubicacion).toEqual({ id: 1, codigo: 'BC-01', nombre: 'Bodega Central' });
    expect(items).toHaveLength(5);

    const porSku = Object.fromEntries(items.map((i) => [i.sku, i]));
    expect(porSku['CEM-001']).toMatchObject({
      saldoLogico: 8,
      enRevision: 0,
      disponibleVenta: 8,
      enTransito: 30,
      umbralCritico: 18,
      alertaStockBajo: true,
      sinMovimientos: false,
      unidad: 'BOLSA',
    });
    expect(porSku['TUB-004']).toMatchObject({
      saldoLogico: 16,
      enRevision: 3,
      disponibleVenta: 13,
      enTransito: 18,
      umbralCritico: 10,
      alertaStockBajo: false,
      sinMovimientos: false,
      unidad: 'UNID',
    });
    expect(porSku['ACR-002']).toMatchObject({
      saldoLogico: 45,
      enRevision: 0,
      disponibleVenta: 45,
      enTransito: 0,
      umbralCritico: 12,
      alertaStockBajo: false,
      unidad: 'VAR',
    });
    expect(porSku['ALM-016']).toMatchObject({
      saldoLogico: 60,
      enTransito: 0,
      umbralCritico: 8,
      alertaStockBajo: false,
      unidad: 'ROLLO',
    });
    expect(porSku['YES-020']).toMatchObject({
      saldoLogico: 0,
      enRevision: 0,
      disponibleVenta: 0,
      enTransito: 0,
      umbralCritico: null,
      alertaStockBajo: false,
      sinMovimientos: true,
      ultimoMovimientoEn: null,
    });
  });

  it('expone las órdenes de compra, movimientos y usuarios iniciales', async () => {
    const ordenes = await cliente.listarOrdenesCompra();
    expect(ordenes).toHaveLength(6);
    expect(ordenes.filter((o) => o.estado === 'EMITIDA').map((o) => o.idOc)).toEqual(['OC-2026-0001']);
    expect(ordenes.filter((o) => o.estado === 'PARCIAL').map((o) => o.idOc)).toEqual(['OC-2026-0002']);
    const oc1 = ordenes.find((o) => o.idOc === 'OC-2026-0001')!;
    expect(oc1.lineas[0]).toMatchObject({
      sku: 'CEM-001',
      cantidadOrdenada: 30,
      cantidadRecibida: 0,
      cantidadPendiente: 30,
      precioUnitario: 27.5,
    });
    const oc2 = ordenes.find((o) => o.idOc === 'OC-2026-0002')!;
    expect(oc2.lineas[0]).toMatchObject({ sku: 'TUB-004', cantidadPendiente: 18, precioUnitario: 18.9 });

    const movimientos = await cliente.listarMovimientos({ limite: 200 });
    expect(movimientos).toHaveLength(9);
    expect(movimientos.map((m) => m.idMov)).toEqual(
      expect.arrayContaining(['REC-2026-0001', 'REC-2026-0005', 'SAL-2026-0001', 'SAL-2026-0004']),
    );

    expect((await cliente.obtenerSesion()).usuario).toMatchObject({ rol: 'ALMACEN', nombre: 'Carlos Mendoza' });
  });

  it('calcula la reposición inicial y marca los datos faltantes sin estimar', async () => {
    const items = await cliente.listarReposicion();
    expect(items.map((i) => i.sku)).toEqual(['CEM-001', 'TUB-004', 'ACR-002', 'ALM-016']);

    const cem = items.find((i) => i.sku === 'CEM-001')!;
    expect(cem.posicion).toEqual({ disponibleVenta: 8, enTransito: 30, reservado: 0 });
    expect(cem.calculo.estado).toBe('CALCULADO');
    expect(cem.calculo.resultado).toMatchObject({
      posicion: 38,
      puntoPedido: 46,
      nivelObjetivo: 86,
      brecha: 48,
      sugerencia: 'SUGERIR_COMPRA',
      cantidadSugerida: 50,
      prioridad: 'ALTA',
    });
    expect(cem.alertaStockBajo).toBe(true);

    const tub = items.find((i) => i.sku === 'TUB-004')!;
    expect(tub.calculo.resultado).toMatchObject({
      posicion: 31,
      puntoPedido: 40,
      nivelObjetivo: 76,
      brecha: 45,
      cantidadSugerida: 45,
      prioridad: 'ALTA',
    });

    const acr = items.find((i) => i.sku === 'ACR-002')!;
    expect(acr.calculo.estado).toBe('DATOS_INCOMPLETOS');
    expect(acr.calculo.faltantes).toEqual([{ campo: 'plazoEntregaDias', etiqueta: 'Plazo de entrega' }]);
    expect(acr.calculo.resultado).toBeUndefined();

    const alm = items.find((i) => i.sku === 'ALM-016')!;
    expect(alm.calculo.estado).toBe('CALCULADO');
    expect(alm.calculo.resultado).toMatchObject({
      posicion: 60,
      puntoPedido: 19,
      nivelObjetivo: 29,
      brecha: 0,
      sugerencia: 'NO_REQUIERE_COMPRA',
      cantidadSugerida: 0,
      prioridad: 'NINGUNA',
    });
  });
});

describe('DemoClient · permisos por rol', () => {
  it('aplica la matriz de permisos y registra ACCESO_DENEGADO en la auditoría', async () => {
    como('VENTAS');
    const recepcion = await capturarError(
      cliente.registrarRecepcion({ idMov: 'REC-VENTAS-1', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 1 }),
    );
    expect(recepcion.codigo).toBe('ACCESO_DENEGADO');
    expect(recepcion.status).toBe(403);

    expect((await capturarError(cliente.registrarSalida({ idMov: 'SAL-VENTAS-1', sku: 'CEM-001', cantidad: 1 }))).status).toBe(403);
    expect((await capturarError(cliente.registrarConteo({ sku: 'CEM-001', cantidadFisica: 8 }))).status).toBe(403);
    expect(
      (
        await capturarError(
          cliente.emitirOrdenCompra({ idProveedor: 1, lineas: [{ sku: 'CEM-001', cantidad: 5, precioUnitario: 25 }] }),
        )
      ).status,
    ).toBe(403);
    expect((await capturarError(cliente.guardarParametros('ACR-002', PARAMS_ACR))).status).toBe(403);
    expect((await capturarError(cliente.listarDiscrepancias())).status).toBe(403);
    expect((await capturarError(cliente.resolverDiscrepancia(1, { decision: 'MANTENER', observacion: 'Revisión revisada' }))).status).toBe(
      403,
    );
    expect((await capturarError(cliente.listarEventos())).status).toBe(403);
    expect((await capturarError(cliente.listarAjustes())).status).toBe(403);
    expect((await capturarError(cliente.listarProveedores())).status).toBe(403);

    // VENTAS sí puede consultar existencias, órdenes, movimientos, reposición y asistente.
    await expect(cliente.listarExistencias()).resolves.toBeTruthy();
    await expect(cliente.listarOrdenesCompra()).resolves.toHaveLength(6);
    await expect(cliente.listarMovimientos()).resolves.toBeTruthy();
    await expect(cliente.listarReposicion()).resolves.toBeTruthy();
    await expect(cliente.consultarAsistente('¿Hay productos con stock bajo?')).resolves.toBeTruthy();
    await expect(cliente.calcularReposicion(simulador({ disponibleVenta: 10, enTransito: 0, reservado: 0 }))).resolves.toBeTruthy();

    como('ADMIN');
    const eventos = await cliente.listarEventos({ limite: 50 });
    const denegados = eventos.filter((e) => e.tipo === 'ACCESO_DENEGADO' && e.resultado === 'RECHAZADO');
    expect(denegados.length).toBeGreaterThanOrEqual(10);
    expect(denegados.every((e) => e.rol === 'VENTAS' && e.codigoError === 'ACCESO_DENEGADO')).toBe(true);
  });

  it('COMPRAS emite órdenes y guarda parámetros; ALMACEN registra recepciones, salidas y conteos', async () => {
    como('COMPRAS');
    expect((await capturarError(cliente.registrarRecepcion({ idMov: 'REC-COMPRAS-1', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 1 }))).status).toBe(
      403,
    );
    expect((await capturarError(cliente.registrarConteo({ sku: 'CEM-001', cantidadFisica: 8 }))).status).toBe(403);
    const proveedores = await cliente.listarProveedores();
    expect(proveedores).toHaveLength(3);

    const orden = await cliente.emitirOrdenCompra({
      idProveedor: 1,
      observacion: 'Reposición de prueba',
      lineas: [
        { sku: 'YES-020', cantidad: 10, precioUnitario: 22.5 },
        { sku: 'CEM-001', cantidad: 5, precioUnitario: 26.1 },
      ],
    });
    expect(orden.idOc).toMatch(/^OC-\d{4}-\d{4}$/);
    expect(orden.estado).toBe('EMITIDA');
    expect(orden.lineas).toHaveLength(2);
    expect(orden.lineas[0]).toMatchObject({ numLinea: 1, sku: 'YES-020', cantidadPendiente: 10, precioUnitario: 22.5 });
    expect(orden.lineas[1]).toMatchObject({ numLinea: 2, sku: 'CEM-001', cantidadPendiente: 5, precioUnitario: 26.1 });

    const guardado = await cliente.guardarParametros('ACR-002', PARAMS_ACR);
    expect(guardado.calculo.estado).toBe('CALCULADO');
    expect(guardado.calculo.resultado).toMatchObject({
      posicion: 45,
      puntoPedido: 66,
      nivelObjetivo: 87,
      brecha: 42,
      cantidadSugerida: 50,
      prioridad: 'ALTA',
    });

    como('ALMACEN');
    expect((await capturarError(cliente.emitirOrdenCompra({ idProveedor: 1, lineas: [{ sku: 'CEM-001', cantidad: 1, precioUnitario: 1 }] }))).status).toBe(
      403,
    );
    expect((await capturarError(cliente.guardarParametros('ACR-002', PARAMS_ACR))).status).toBe(403);
    await expect(
      cliente.registrarRecepcion({ idMov: 'REC-ALM-0001', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 1 }),
    ).resolves.toMatchObject({ tipo: 'RECEPCION', sku: 'CEM-001' });
  });

  it('valida la emisión de órdenes de compra', async () => {
    como('COMPRAS');
    expect(
      (
        await capturarError(
          cliente.emitirOrdenCompra({
            idProveedor: 1,
            lineas: [
              { sku: 'CEM-001', cantidad: 5, precioUnitario: 25 },
              { sku: 'CEM-001', cantidad: 3, precioUnitario: 25 },
            ],
          }),
        )
      ).codigo,
    ).toBe('LINEAS_DUPLICADAS');
    expect(
      (await capturarError(cliente.emitirOrdenCompra({ idProveedor: 99, lineas: [{ sku: 'CEM-001', cantidad: 5, precioUnitario: 25 }] }))).codigo,
    ).toBe('PROVEEDOR_NO_ENCONTRADO');
    expect(
      (await capturarError(cliente.emitirOrdenCompra({ idProveedor: 1, lineas: [{ sku: 'NO-EXISTE', cantidad: 5, precioUnitario: 25 }] }))).codigo,
    ).toBe('PRODUCTO_NO_ENCONTRADO');
    expect(
      (await capturarError(cliente.emitirOrdenCompra({ idProveedor: 1, lineas: [{ sku: 'CEM-001', cantidad: 5, precioUnitario: -1 }] }))).codigo,
    ).toBe('DATOS_INVALIDOS');
    expect((await capturarError(cliente.emitirOrdenCompra({ idProveedor: 1, lineas: [] }))).codigo).toBe('DATOS_INVALIDOS');
  });
});

describe('DemoClient · recepciones parciales, alertas y transiciones', () => {
  it('mantiene la alerta si el disponible no supera el umbral y la resuelve al superarlo', async () => {
    const r1 = await cliente.registrarRecepcion({ idMov: 'REC-TEST-0001', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 10 });
    expect(r1).toMatchObject({
      idMov: 'REC-TEST-0001',
      tipo: 'RECEPCION',
      sku: 'CEM-001',
      unidad: 'BOLSA',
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
    expect(r1.replay).toBeUndefined();

    let ex = (await cliente.listarExistencias()).items.find((i) => i.sku === 'CEM-001')!;
    expect(ex.alertaStockBajo).toBe(true);
    expect(ex.enTransito).toBe(20);

    const r2 = await cliente.registrarRecepcion({ idMov: 'REC-TEST-0002', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 1.001 });
    expect(r2).toMatchObject({
      saldoAnterior: 18,
      saldoPosterior: 19.001,
      disponibleVenta: 19.001,
      estadoOrdenCompra: 'PARCIAL',
      pendienteLinea: 18.999,
      alertasResueltas: 1,
      alertasActivadas: 0,
    });
    ex = (await cliente.listarExistencias()).items.find((i) => i.sku === 'CEM-001')!;
    expect(ex.alertaStockBajo).toBe(false);
    expect(ex.enTransito).toBe(18.999);

    const r3 = await cliente.registrarRecepcion({ idMov: 'REC-TEST-0003', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 18.999 });
    expect(r3).toMatchObject({
      saldoPosterior: 38,
      estadoOrdenCompra: 'CERRADA',
      pendienteLinea: 0,
      pendienteOrden: 0,
    });
    const oc = (await cliente.listarOrdenesCompra()).find((o) => o.idOc === 'OC-2026-0001')!;
    expect(oc.estado).toBe('CERRADA');
    expect(oc.lineas[0]!.cantidadRecibida).toBe(30);
    expect(oc.lineas[0]!.precioUnitario).toBe(27.5);
  });

  it('rechaza cantidades inválidas o que exceden el pendiente sin alterar saldo ni orden', async () => {
    const antes = (await cliente.listarExistencias()).items.find((i) => i.sku === 'CEM-001')!;

    const exceso = await capturarError(
      cliente.registrarRecepcion({ idMov: 'REC-TEST-9001', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 30.001 }),
    );
    expect(exceso.codigo).toBe('CANTIDAD_EXCEDE_PENDIENTE');
    expect(exceso.status).toBe(422);
    expect(exceso.detalles).toMatchObject({ cantidadPendiente: 30 });

    for (const cantidad of [0, -2, 1.0001]) {
      expect(
        (await capturarError(cliente.registrarRecepcion({ idMov: `REC-BAD-${Math.abs(cantidad)}`, idOc: 'OC-2026-0001', numLinea: 1, cantidad })))
          .codigo,
      ).toBe('DATOS_INVALIDOS');
    }

    expect(
      (await capturarError(cliente.registrarRecepcion({ idMov: 'REC-TEST-9002', idOc: 'OC-2099-0001', numLinea: 1, cantidad: 1 }))).codigo,
    ).toBe('ORDEN_NO_ENCONTRADA');
    expect(
      (await capturarError(cliente.registrarRecepcion({ idMov: 'REC-TEST-9003', idOc: 'OC-2026-0001', numLinea: 9, cantidad: 1 }))).codigo,
    ).toBe('LINEA_NO_ENCONTRADA');

    const despues = (await cliente.listarExistencias()).items.find((i) => i.sku === 'CEM-001')!;
    expect(despues.saldoLogico).toBe(antes.saldoLogico);
    expect(despues.alertaStockBajo).toBe(true);
    const oc = (await cliente.listarOrdenesCompra()).find((o) => o.idOc === 'OC-2026-0001')!;
    expect(oc.estado).toBe('EMITIDA');
    expect(oc.lineas[0]!.cantidadPendiente).toBe(30);
    expect((await cliente.listarMovimientos({ limite: 200 })).some((m) => m.idMov === 'REC-TEST-9001')).toBe(false);

    como('ADMIN');
    const rechazos = (await cliente.listarEventos({ tipo: 'RECEPCION_RECHAZADA' })).filter((e) => e.idMov === 'REC-TEST-9001');
    expect(rechazos).toHaveLength(1);
    expect(rechazos[0]).toMatchObject({ resultado: 'RECHAZADO', codigoError: 'CANTIDAD_EXCEDE_PENDIENTE' });
  });

  it('mantiene la orden en recepción parcial mientras quede pendiente y la cierra al completarla', async () => {
    const parcial = await cliente.registrarRecepcion({ idMov: 'REC-TUB-0001', idOc: 'OC-2026-0002', numLinea: 1, cantidad: 12 });
    expect(parcial).toMatchObject({
      estadoOrdenCompra: 'PARCIAL',
      pendienteLinea: 6,
      pendienteOrden: 6,
      saldoAnterior: 16,
      saldoPosterior: 28,
      disponibleVenta: 25,
    });

    const cierre = await cliente.registrarRecepcion({ idMov: 'REC-TUB-0002', idOc: 'OC-2026-0002', numLinea: 1, cantidad: 6 });
    expect(cierre).toMatchObject({ estadoOrdenCompra: 'CERRADA', pendienteLinea: 0, pendienteOrden: 0, saldoPosterior: 34 });

    const cerrada = await capturarError(
      cliente.registrarRecepcion({ idMov: 'REC-TUB-0003', idOc: 'OC-2026-0002', numLinea: 1, cantidad: 1 }),
    );
    expect(cerrada.codigo).toBe('ORDEN_CERRADA');
    expect(cerrada.status).toBe(422);
  });

  it('conserva el precio histórico de la línea en el asiento del kardex (TUB-004 a 18,900)', async () => {
    await cliente.registrarRecepcion({ idMov: 'REC-PRECIO-01', idOc: 'OC-2026-0002', numLinea: 1, cantidad: 2 });
    como('ADMIN');
    const eventos = await cliente.listarEventos({ tipo: 'RECEPCION_CONFIRMADA' });
    const evento = eventos.find((e) => e.idMov === 'REC-PRECIO-01')!;
    expect(evento.detalle).toMatchObject({ sku: 'TUB-004', costoUnitario: 18.9, idOc: 'OC-2026-0002', cantidad: 2 });
  });
});

describe('DemoClient · idempotencia y recuperación tras timeout', () => {
  it('reenviar la misma recepción devuelve replay y no duplica el ingreso', async () => {
    const payload = { idMov: 'REC-IDEM-0001', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 4, observacion: 'prueba' };
    const original = await cliente.registrarRecepcion(payload);
    expect(original.saldoPosterior).toBe(12);

    const replay = await cliente.registrarRecepcion(payload);
    expect(replay.replay).toBe(true);
    expect(replay.idMov).toBe('REC-IDEM-0001');
    expect(replay.saldoAnterior).toBe(8);
    expect(replay.saldoPosterior).toBe(12);
    expect(replay.saldoPosterior).toBe(original.saldoPosterior);

    const ex = (await cliente.listarExistencias()).items.find((i) => i.sku === 'CEM-001')!;
    expect(ex.saldoLogico).toBe(12);
    expect((await cliente.listarMovimientos({ limite: 200 })).filter((m) => m.idMov === 'REC-IDEM-0001')).toHaveLength(1);
    const oc = (await cliente.listarOrdenesCompra()).find((o) => o.idOc === 'OC-2026-0001')!;
    expect(oc.lineas[0]!.cantidadPendiente).toBe(26);
  });

  it('reutilizar el identificador con otro contenido o tipo devuelve 409 ID_MOVIMIENTO_CONFLICTO', async () => {
    await cliente.registrarRecepcion({ idMov: 'REC-IDEM-0002', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 4 });
    const conflicto = await capturarError(
      cliente.registrarRecepcion({ idMov: 'REC-IDEM-0002', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 5 }),
    );
    expect(conflicto.codigo).toBe('ID_MOVIMIENTO_CONFLICTO');
    expect(conflicto.status).toBe(409);

    const otroTipo = await capturarError(cliente.registrarSalida({ idMov: 'REC-IDEM-0002', sku: 'CEM-001', cantidad: 1 }));
    expect(otroTipo.codigo).toBe('ID_MOVIMIENTO_CONFLICTO');

    await cliente.registrarSalida({ idMov: 'SAL-IDEM-0002', sku: 'CEM-001', cantidad: 1 });
    const salidaEnRecepcion = await capturarError(
      cliente.registrarRecepcion({ idMov: 'SAL-IDEM-0002', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 1 }),
    );
    expect(salidaEnRecepcion.codigo).toBe('ID_MOVIMIENTO_CONFLICTO');
  });

  it('el replay sigue funcionando aunque la orden ya esté cerrada', async () => {
    const payload = { idMov: 'REC-IDEM-CIERRA', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 30 };
    const primera = await cliente.registrarRecepcion(payload);
    expect(primera.estadoOrdenCompra).toBe('CERRADA');

    const replay = await cliente.registrarRecepcion(payload);
    expect(replay.replay).toBe(true);
    expect(replay.estadoOrdenCompra).toBe('CERRADA');
    expect((await cliente.listarExistencias()).items.find((i) => i.sku === 'CEM-001')!.saldoLogico).toBe(38);
  });

  it('recupera un movimiento registrado y devuelve 404 si no existe', async () => {
    await cliente.registrarRecepcion({ idMov: 'REC-RECUP-0001', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 3 });
    const recuperado = await cliente.recuperarMovimiento('rec-recup-0001');
    expect(recuperado).toMatchObject({
      idMov: 'REC-RECUP-0001',
      recuperado: true,
      sku: 'CEM-001',
      cantidad: 3,
      saldoPosterior: 11,
      estadoOrdenCompra: 'PARCIAL',
    });
    expect((await cliente.listarExistencias()).items.find((i) => i.sku === 'CEM-001')!.saldoLogico).toBe(11);

    const inexistente = await capturarError(cliente.recuperarMovimiento('REC-NO-EXISTE'));
    expect(inexistente.codigo).toBe('MOVIMIENTO_NO_ENCONTRADO');
    expect(inexistente.status).toBe(404);
  });

  it('simula una pérdida de respuesta en recepción: la operación queda registrada y se recupera sin duplicar', async () => {
    cliente.establecerSimulacionPerdida(true);
    expect(cliente.simulacionPerdida).toBe(true);

    const payload = { idMov: 'REC-PERDIDA-01', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 30 };
    const error = await capturarError(cliente.registrarRecepcion(payload));
    expect(error.codigo).toBe('TIEMPO_AGOTADO');
    expect(error.status).toBe(504);
    expect(cliente.simulacionPerdida).toBe(false);

    // El movimiento sí quedó registrado en el estado interno.
    expect((await cliente.listarExistencias()).items.find((i) => i.sku === 'CEM-001')!.saldoLogico).toBe(38);
    expect((await cliente.listarOrdenesCompra()).find((o) => o.idOc === 'OC-2026-0001')!.estado).toBe('CERRADA');

    const recuperado = await cliente.recuperarMovimiento('REC-PERDIDA-01');
    expect(recuperado).toMatchObject({
      recuperado: true,
      idMov: 'REC-PERDIDA-01',
      saldoAnterior: 8,
      saldoPosterior: 38,
      estadoOrdenCompra: 'CERRADA',
      alertasResueltas: 1,
    });

    const replay = await cliente.registrarRecepcion(payload);
    expect(replay.replay).toBe(true);
    expect((await cliente.listarExistencias()).items.find((i) => i.sku === 'CEM-001')!.saldoLogico).toBe(38);
    expect((await cliente.listarMovimientos({ limite: 200 })).filter((m) => m.idMov === 'REC-PERDIDA-01')).toHaveLength(1);
  });

  it('simula una pérdida de respuesta en salida: se recupera sin descontar dos veces', async () => {
    cliente.establecerSimulacionPerdida(true);
    const error = await capturarError(cliente.registrarSalida({ idMov: 'SAL-PERDIDA-01', sku: 'ACR-002', cantidad: 5 }));
    expect(error.codigo).toBe('TIEMPO_AGOTADO');
    expect(error.status).toBe(504);

    const recuperado = await cliente.recuperarMovimiento('SAL-PERDIDA-01');
    expect(recuperado).toMatchObject({
      recuperado: true,
      tipo: 'SALIDA',
      idMov: 'SAL-PERDIDA-01',
      sku: 'ACR-002',
      cantidad: -5,
      saldoAnterior: 45,
      saldoPosterior: 40,
      disponibleVenta: 40,
    });

    const replay = await cliente.registrarSalida({ idMov: 'SAL-PERDIDA-01', sku: 'ACR-002', cantidad: 5 });
    expect(replay.replay).toBe(true);
    expect((await cliente.listarExistencias()).items.find((i) => i.sku === 'ACR-002')!.saldoLogico).toBe(40);
  });
});

describe('DemoClient · salidas y alertas de stock bajo', () => {
  it('solo permite vender el disponible para venta (excluye unidades en revisión física)', async () => {
    const exceso = await capturarError(cliente.registrarSalida({ idMov: 'SAL-TUB-BAD', sku: 'TUB-004', cantidad: 15 }));
    expect(exceso.codigo).toBe('STOCK_INSUFICIENTE');
    expect(exceso.status).toBe(422);
    expect(exceso.detalles).toMatchObject({ sku: 'TUB-004', cantidadSolicitada: 15, disponibleVenta: 13 });

    const ok = await cliente.registrarSalida({
      idMov: 'SAL-TUB-OK01',
      sku: 'tub-004',
      cantidad: 13,
      motivo: 'Despacho a obra',
    });
    expect(ok).toMatchObject({
      tipo: 'SALIDA',
      sku: 'TUB-004',
      cantidad: -13,
      saldoAnterior: 16,
      saldoPosterior: 3,
      disponibleVenta: 0,
      alertasActivadas: 1,
      alertasResueltas: 0,
    });

    const ex = (await cliente.listarExistencias()).items.find((i) => i.sku === 'TUB-004')!;
    expect(ex).toMatchObject({ saldoLogico: 3, enRevision: 3, disponibleVenta: 0, alertaStockBajo: true });
  });

  it('activa la alerta al caer en o bajo el umbral y la resuelve al recibir por encima', async () => {
    const salida = await cliente.registrarSalida({ idMov: 'SAL-CEM-0001', sku: 'CEM-001', cantidad: 8 });
    expect(salida).toMatchObject({ saldoAnterior: 8, saldoPosterior: 0, disponibleVenta: 0, alertasActivadas: 0, alertasResueltas: 0 });
    // La alerta ya estaba activa desde el seed; no se duplica.
    expect((await cliente.listarExistencias()).items.find((i) => i.sku === 'CEM-001')!.alertaStockBajo).toBe(true);

    const rec = await cliente.registrarRecepcion({ idMov: 'REC-CEM-0001', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 19 });
    expect(rec).toMatchObject({ disponibleVenta: 19, alertasResueltas: 1, alertasActivadas: 0 });
    expect((await cliente.listarExistencias()).items.find((i) => i.sku === 'CEM-001')!.alertaStockBajo).toBe(false);

    // Al volver a caer a 9 (≤ 18), la alerta se activa de nuevo.
    const rec2 = await cliente.registrarRecepcion({ idMov: 'REC-CEM-0002', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 11 });
    expect(rec2.estadoOrdenCompra).toBe('CERRADA');
    const salida2 = await cliente.registrarSalida({ idMov: 'SAL-CEM-0002', sku: 'CEM-001', cantidad: 21 });
    expect(salida2).toMatchObject({ saldoAnterior: 30, saldoPosterior: 9, disponibleVenta: 9, alertasActivadas: 1, alertasResueltas: 0 });
  });

  it('valida el DTO de salida, productos inexistentes y productos sin existencias', async () => {
    expect((await capturarError(cliente.registrarSalida({ idMov: 'SAL-BAD-0001', sku: 'CEM-001', cantidad: 0 }))).codigo).toBe('DATOS_INVALIDOS');
    expect((await capturarError(cliente.registrarSalida({ idMov: 'SAL-BAD-0002', sku: 'CEM-001', cantidad: 1.0001 }))).codigo).toBe(
      'DATOS_INVALIDOS',
    );
    expect((await capturarError(cliente.registrarSalida({ idMov: 'X', sku: 'CEM-001', cantidad: 1 }))).codigo).toBe('DATOS_INVALIDOS');
    expect((await capturarError(cliente.registrarSalida({ idMov: 'SAL-BAD-0003', sku: 'NOEXISTE', cantidad: 1 }))).codigo).toBe(
      'PRODUCTO_NO_ENCONTRADO',
    );
    expect((await capturarError(cliente.registrarSalida({ idMov: 'SAL-BAD-0004', sku: 'YES-020', cantidad: 1 }))).codigo).toBe(
      'STOCK_INSUFICIENTE',
    );
  });

  it('lista el kardex con filtros por producto y tipo, y encadena saldos consistentes', async () => {
    await cliente.registrarSalida({ idMov: 'SAL-FILTRO-01', sku: 'ACR-002', cantidad: 5 });
    await cliente.registrarRecepcion({ idMov: 'REC-FILTRO-01', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 2 });

    const salidasAcr = await cliente.listarMovimientos({ sku: 'ACR-002', tipo: 'SALIDA' });
    expect(salidasAcr.map((m) => m.idMov)).toEqual(['SAL-FILTRO-01', 'SAL-2026-0004']);
    expect(salidasAcr[0]).toMatchObject({ cantidad: -5, saldoAnterior: 45, saldoPosterior: 40, motivo: 'Salida por despacho' });

    const todas = await cliente.listarMovimientos({ limite: 200 });
    expect(todas).toHaveLength(11);
    const porSku = new Map<string, number>();
    for (const m of [...todas].reverse()) {
      const anterior = porSku.get(m.sku) ?? 0;
      expect(m.saldoAnterior, m.idMov).toBe(anterior);
      expect(m.saldoPosterior, m.idMov).toBe(Math.round((anterior + m.cantidad) * 1000) / 1000);
      porSku.set(m.sku, m.saldoPosterior);
    }
    const limitadas = await cliente.listarMovimientos({ limite: 3 });
    expect(limitadas).toHaveLength(3);
  });
});

describe('DemoClient · conteos físicos y resolución de discrepancias', () => {
  it('un faltante bloquea unidades en revisión y no permite un segundo conteo mientras la revisión esté abierta', async () => {
    const conteo = await cliente.registrarConteo({ sku: 'CEM-001', cantidadFisica: 5, observacion: 'Conteo cíclico de prueba' });
    expect(conteo).toMatchObject({
      sku: 'CEM-001',
      cantidadLogica: 8,
      cantidadFisica: 5,
      diferencia: -3,
      cantidadEnRevision: 3,
      estado: 'EN_REVISION',
      motivo: 'Conteo cíclico de prueba',
    });

    const ex = (await cliente.listarExistencias()).items.find((i) => i.sku === 'CEM-001')!;
    expect(ex).toMatchObject({ saldoLogico: 8, enRevision: 3, disponibleVenta: 5, alertaStockBajo: true });

    const abierta = await capturarError(cliente.registrarConteo({ sku: 'CEM-001', cantidadFisica: 5 }));
    expect(abierta.codigo).toBe('REVISION_ABIERTA');
    expect(abierta.status).toBe(409);

    // TUB-004 ya tiene una revisión abierta desde el seed.
    expect((await capturarError(cliente.registrarConteo({ sku: 'TUB-004', cantidadFisica: 13 }))).codigo).toBe('REVISION_ABIERTA');
  });

  it('un sobrante no bloquea unidades y un conteo sin diferencia o sin existencias se rechaza', async () => {
    const sobrante = await cliente.registrarConteo({ sku: 'ALM-016', cantidadFisica: 63 });
    expect(sobrante).toMatchObject({ diferencia: 3, cantidadEnRevision: 0, estado: 'EN_REVISION' });
    const ex = (await cliente.listarExistencias()).items.find((i) => i.sku === 'ALM-016')!;
    expect(ex).toMatchObject({ saldoLogico: 60, enRevision: 0, disponibleVenta: 60 });

    expect((await capturarError(cliente.registrarConteo({ sku: 'ACR-002', cantidadFisica: 45 }))).codigo).toBe('SIN_DIFERENCIA');
    expect((await capturarError(cliente.registrarConteo({ sku: 'YES-020', cantidadFisica: 5 }))).codigo).toBe('SIN_EXISTENCIAS');
    expect((await capturarError(cliente.registrarConteo({ sku: 'NOEXISTE', cantidadFisica: 5 }))).codigo).toBe('PRODUCTO_NO_ENCONTRADO');
    expect((await capturarError(cliente.registrarConteo({ sku: 'ACR-002', cantidadFisica: -1 }))).codigo).toBe('DATOS_INVALIDOS');
  });

  it('MANTENER libera las unidades en revisión sin tocar el saldo ni crear ajuste', async () => {
    como('ADMIN');
    const abiertas = await cliente.listarDiscrepancias();
    expect(abiertas).toHaveLength(1);
    expect(abiertas[0]).toMatchObject({ id: 1, sku: 'TUB-004', estado: 'EN_REVISION', cantidadEnRevision: 3, diferencia: -3 });

    expect((await capturarError(cliente.resolverDiscrepancia(1, { decision: 'MANTENER', observacion: 'abc' }))).codigo).toBe('DATOS_INVALIDOS');
    expect((await capturarError(cliente.resolverDiscrepancia(1, { decision: 'OTRA' as never, observacion: 'Observación válida' }))).codigo).toBe(
      'DATOS_INVALIDOS',
    );
    expect((await capturarError(cliente.resolverDiscrepancia(99, { decision: 'MANTENER', observacion: 'Observación válida' }))).codigo).toBe(
      'REVISION_NO_ENCONTRADA',
    );

    const resuelta = await cliente.resolverDiscrepancia(1, { decision: 'MANTENER', observacion: 'Se verificó el conteo y se mantiene el saldo' });
    expect(resuelta).toMatchObject({
      id: 1,
      estado: 'RESUELTA',
      decision: 'MANTENER',
      idMovAjuste: null,
      resueltaPor: 'Patricia Vega',
      cantidadEnRevision: 3,
    });
    expect(resuelta.resueltaEn).toBeTruthy();
    expect(resuelta.saldoLogicoActual).toBe(16);
    expect(resuelta.enRevisionActual).toBe(0);
    expect(resuelta.disponibleVentaActual).toBe(16);

    const ex = (await cliente.listarExistencias()).items.find((i) => i.sku === 'TUB-004')!;
    expect(ex).toMatchObject({ saldoLogico: 16, enRevision: 0, disponibleVenta: 16 });
    expect(await cliente.listarAjustes()).toHaveLength(0);
    expect((await cliente.listarMovimientos({ limite: 200 }))).toHaveLength(9);

    expect((await capturarError(cliente.resolverDiscrepancia(1, { decision: 'AJUSTAR', observacion: 'Segundo intento de resolución' }))).codigo).toBe(
      'REVISION_YA_RESUELTA',
    );
  });

  it('AJUSTAR crea un movimiento de ajuste auditado, corrige el saldo y libera la revisión', async () => {
    await cliente.registrarConteo({ sku: 'CEM-001', cantidadFisica: 5, observacion: 'Faltante confirmado' });
    // ALMACEN no puede ver discrepancias.
    expect((await capturarError(cliente.listarDiscrepancias())).status).toBe(403);

    como('ADMIN');
    const lista = await cliente.listarDiscrepancias();
    const nueva = lista.find((d) => d.sku === 'CEM-001')!;
    expect(nueva).toMatchObject({ estado: 'EN_REVISION', diferencia: -3, cantidadEnRevision: 3 });

    const resuelta = await cliente.resolverDiscrepancia(nueva.id, {
      decision: 'AJUSTAR',
      observacion: 'Faltante confirmado en conteo ciego',
    });
    expect(resuelta.estado).toBe('RESUELTA');
    expect(resuelta.decision).toBe('AJUSTAR');
    expect(resuelta.idMovAjuste).toMatch(/^AJU-[0-9A-F-]+$/);
    expect(resuelta.saldoLogicoActual).toBe(5);
    expect(resuelta.enRevisionActual).toBe(0);
    expect(resuelta.disponibleVentaActual).toBe(5);

    const ex = (await cliente.listarExistencias()).items.find((i) => i.sku === 'CEM-001')!;
    expect(ex).toMatchObject({ saldoLogico: 5, enRevision: 0, disponibleVenta: 5, alertaStockBajo: true });

    const ajustes = await cliente.listarAjustes();
    expect(ajustes).toHaveLength(1);
    expect(ajustes[0]).toMatchObject({
      idMov: resuelta.idMovAjuste,
      tipo: 'AJUSTE_NEGATIVO',
      sku: 'CEM-001',
      cantidad: -3,
      saldoAnterior: 8,
      saldoPosterior: 5,
      idDiscrepancia: nueva.id,
      registradoPor: 'Patricia Vega',
    });

    const kardex = await cliente.listarMovimientos({ sku: 'CEM-001', tipo: 'AJUSTE_NEGATIVO' });
    expect(kardex).toHaveLength(1);
    expect(kardex[0]!.idMov).toBe(resuelta.idMovAjuste);

    const eventos = await cliente.listarEventos({ tipo: 'DISCREPANCIA_RESUELTA' });
    const ev = eventos.find((e) => e.idMov === resuelta.idMovAjuste)!;
    expect(ev.detalle).toMatchObject({ decision: 'AJUSTAR', diferencia: -3, saldoAnterior: 8, saldoPosterior: 5 });
  });

  it('AJUSTAR un sobrante crea un ajuste positivo sobre el saldo vigente', async () => {
    await cliente.registrarConteo({ sku: 'ALM-016', cantidadFisica: 63 });
    // Movimiento posterior al conteo: el ajuste debe aplicarse sobre el saldo vigente (60 − 10 = 50).
    await cliente.registrarSalida({ idMov: 'SAL-ALM-0001', sku: 'ALM-016', cantidad: 10 });

    como('ADMIN');
    const nueva = (await cliente.listarDiscrepancias()).find((d) => d.sku === 'ALM-016')!;
    expect(nueva).toMatchObject({ cantidadLogica: 60, cantidadFisica: 63, diferencia: 3, saldoLogicoActual: 50 });

    const resuelta = await cliente.resolverDiscrepancia(nueva.id, { decision: 'AJUSTAR', observacion: 'Sobrante verificado en almacén' });
    expect(resuelta).toMatchObject({ estado: 'RESUELTA', saldoLogicoActual: 53, disponibleVentaActual: 53, enRevisionActual: 0 });

    const ajustes = await cliente.listarAjustes();
    expect(ajustes).toHaveLength(1);
    expect(ajustes[0]).toMatchObject({
      tipo: 'AJUSTE_POSITIVO',
      cantidad: 3,
      saldoAnterior: 50,
      saldoPosterior: 53,
      idDiscrepancia: nueva.id,
    });
  });
});

describe('DemoClient · reposición y parámetros', () => {
  it('el simulador calcula en el backend con decimales y prioridad crítica si la posición no supera el umbral', async () => {
    const alta = await cliente.calcularReposicion({
      disponibleVenta: 97,
      enTransito: 0,
      reservado: 0,
      demandaDiaria: 15,
      plazoEntregaDias: 7,
      stockSeguridad: 20,
      coberturaAdicionalDias: 5,
      umbralCritico: 50,
      loteMinimo: 25,
      multiplo: 10,
    });
    expect(alta.estado).toBe('CALCULADO');
    expect(alta.resultado).toEqual({
      posicion: 97,
      puntoPedido: 125,
      nivelObjetivo: 200,
      brecha: 103,
      sugerencia: 'SUGERIR_COMPRA',
      cantidadSugerida: 110,
      prioridad: 'ALTA',
    });
    expect(alta.parametros).toMatchObject({ demandaDiaria: 15, plazoEntregaDias: 7, multiplo: 10 });

    const critica = await cliente.calcularReposicion({
      disponibleVenta: 20,
      enTransito: 5,
      reservado: 10,
      demandaDiaria: 15,
      plazoEntregaDias: 7,
      stockSeguridad: 20,
      coberturaAdicionalDias: 5,
      umbralCritico: 50,
      loteMinimo: 100,
      multiplo: 25,
    });
    // Posición = 20 + 5 − 10 = 15 ≤ 50 → crítica; brecha = 200 − 15 = 185; cantidad = ceil(185/25)×25 = 200.
    expect(critica.resultado).toMatchObject({
      posicion: 15,
      puntoPedido: 125,
      nivelObjetivo: 200,
      brecha: 185,
      cantidadSugerida: 200,
      prioridad: 'CRITICA',
    });

    const sinCompra = await cliente.calcularReposicion({
      disponibleVenta: 130,
      enTransito: 0,
      reservado: 0,
      demandaDiaria: 15,
      plazoEntregaDias: 7,
      stockSeguridad: 20,
      coberturaAdicionalDias: 5,
      umbralCritico: 50,
      loteMinimo: 25,
      multiplo: 10,
    });
    expect(sinCompra.resultado).toMatchObject({
      posicion: 130,
      puntoPedido: 125,
      brecha: 0,
      sugerencia: 'NO_REQUIERE_COMPRA',
      cantidadSugerida: 0,
      prioridad: 'NINGUNA',
    });
  });

  it('devuelve DATOS_INCOMPLETOS nombrando cada dato faltante sin estimar', async () => {
    const incompleto = await cliente.calcularReposicion({
      disponibleVenta: 20,
      enTransito: 0,
      reservado: 0,
      demandaDiaria: 5,
      plazoEntregaDias: null,
      stockSeguridad: 4,
      coberturaAdicionalDias: null,
      umbralCritico: null,
      loteMinimo: null,
      multiplo: null,
    });
    expect(incompleto.estado).toBe('DATOS_INCOMPLETOS');
    expect(incompleto.resultado).toBeUndefined();
    expect(incompleto.faltantes).toEqual([
      { campo: 'plazoEntregaDias', etiqueta: 'Plazo de entrega' },
      { campo: 'coberturaAdicionalDias', etiqueta: 'Cobertura adicional' },
      { campo: 'umbralCritico', etiqueta: 'Umbral crítico' },
      { campo: 'loteMinimo', etiqueta: 'Lote mínimo' },
      { campo: 'multiplo', etiqueta: 'Múltiplo de compra' },
    ]);
    expect(incompleto.mensaje).toContain('plazo de entrega');
    expect(incompleto.mensaje).toContain('múltiplo de compra');

    const sinParametros = await cliente.calcularReposicion(simulador({ disponibleVenta: 10, enTransito: 0, reservado: 0 }));
    expect(sinParametros.estado).toBe('DATOS_INCOMPLETOS');
    expect(sinParametros.faltantes).toHaveLength(7);

    expect((await capturarError(cliente.calcularReposicion(simulador({ disponibleVenta: -1, enTransito: 0, reservado: 0 })))).codigo).toBe(
      'DATOS_INVALIDOS',
    );
    expect(
      (
        await capturarError(
          cliente.calcularReposicion({
            disponibleVenta: 10,
            enTransito: 0,
            reservado: 0,
            demandaDiaria: 0,
            plazoEntregaDias: 3,
            stockSeguridad: 1,
            coberturaAdicionalDias: 1,
            umbralCritico: 1,
            loteMinimo: 1,
            multiplo: 1,
          }),
        )
      ).codigo,
    ).toBe('DATOS_INVALIDOS');
  });

  it('guarda parámetros por producto y ubicación, recalcula y valida cuerpo y permisos', async () => {
    como('COMPRAS');
    const actualizado = await cliente.guardarParametros('ACR-002', PARAMS_ACR);
    expect(actualizado.calculo.estado).toBe('CALCULADO');
    expect(actualizado.parametros).toEqual(PARAMS_ACR);
    expect(actualizado.calculo.resultado).toMatchObject({
      posicion: 45,
      puntoPedido: 66,
      nivelObjetivo: 87,
      brecha: 42,
      cantidadSugerida: 50,
      prioridad: 'ALTA',
    });

    const lista = await cliente.listarReposicion();
    const acr = lista.find((i) => i.sku === 'ACR-002')!;
    expect(acr.calculo.estado).toBe('CALCULADO');
    // Ya no hay productos con datos incompletos: ACR pasa al grupo de compra (ALTA) y se ordena por SKU.
    expect(lista.map((i) => i.sku)).toEqual(['ACR-002', 'CEM-001', 'TUB-004', 'ALM-016']);

    expect((await capturarError(cliente.guardarParametros('ACR-002', { ...PARAMS_ACR, stockSeguridad: -1 }))).codigo).toBe('DATOS_INVALIDOS');
    expect((await capturarError(cliente.guardarParametros('ACR-002', { ...PARAMS_ACR, plazoEntregaDias: null }))).codigo).toBe('DATOS_INVALIDOS');
    expect((await capturarError(cliente.guardarParametros('ACR-002', { ...PARAMS_ACR, multiplo: 0 }))).codigo).toBe('DATOS_INVALIDOS');
    expect((await capturarError(cliente.guardarParametros('NOEXISTE', PARAMS_ACR))).codigo).toBe('PRODUCTO_NO_ENCONTRADO');

    como('ADMIN');
    await expect(cliente.guardarParametros('ACR-002', { ...PARAMS_ACR, demandaDiaria: 4 })).resolves.toMatchObject({
      parametros: { demandaDiaria: 4 },
    });
  });

  it('el guardado de parámetros queda registrado en la auditoría', async () => {
    como('COMPRAS');
    await cliente.guardarParametros('ACR-002', PARAMS_ACR);
    como('ADMIN');
    const eventos = await cliente.listarEventos({ tipo: 'PARAMETROS_REPOSICION_ACTUALIZADOS' });
    expect(eventos).toHaveLength(1);
    expect(eventos[0]).toMatchObject({ entidad: 'PRODUCTO', entidadId: 'ACR-002', resultado: 'OK', rol: 'COMPRAS' });
    expect(eventos[0]!.detalle).toMatchObject({ sku: 'ACR-002', plazoEntregaDias: 20, demandaDiaria: 3 });
  });
});

describe('DemoClient · asistente operativo', () => {
  it('responde según el disponible real y no según el saldo lógico', async () => {
    const r = await cliente.consultarAsistente('¿Puedo vender 15 unidades del tubo PVC?');
    expect(r.tipo).toBe('CONSULTA');
    expect(r.respuesta).toContain('No.');
    expect(r.respuesta).toContain('13 UNID');
    expect(r.respuesta).toContain('15 UNID');
    expect(r.respuesta).toContain('3 están en revisión física');
    expect(r.respuesta).toContain('no se pueden vender');
    expect(r.sugerencias.length).toBeGreaterThan(0);
  });

  it('describe productos, reposición y situaciones operativas con datos registrados', async () => {
    const cem = await cliente.consultarAsistente('¿Cuál es la situación del cemento Portland?');
    expect(cem.tipo).toBe('CONSULTA');
    expect(cem.respuesta).toContain('CEM-001');
    expect(cem.respuesta).toContain('saldo lógico 8');
    expect(cem.respuesta).toContain('disponible para venta 8');
    expect(cem.respuesta).toContain('en tránsito 30');
    expect(cem.respuesta).toContain('alerta de stock bajo activa');
    expect(cem.respuesta).toContain('se sugiere comprar 50');

    const acr = await cliente.consultarAsistente('¿Cuánto debo reponer de acero corrugado?');
    expect(acr.tipo).toBe('CONSULTA');
    expect(acr.respuesta).toContain('No puedo calcular la reposición de ACR-002');
    expect(acr.respuesta).toContain('plazo de entrega');
    expect(acr.respuesta).toContain('No se estiman valores faltantes');

    const yeso = await cliente.consultarAsistente('¿Cuánto yeso hay?');
    expect(yeso.tipo).toBe('CONSULTA');
    expect(yeso.respuesta).toContain('YES-020 (Yeso cerámico 40 kg) no tiene movimientos registrados en Bodega Central.');
  });

  it('refleja los cambios reales tras una recepción', async () => {
    await cliente.registrarRecepcion({ idMov: 'REC-ASIS-0001', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 18 });
    const r = await cliente.consultarAsistente('¿Cuánto cemento está pendiente de recibir?');
    expect(r.tipo).toBe('CONSULTA');
    expect(r.respuesta).toContain('12');
    expect(r.respuesta).toContain('OC-2026-0001');
    expect(r.respuesta).toContain('parcial');
  });

  it('no inventa datos ante consultas externas o de futuro y saluda con ayuda', async () => {
    for (const pregunta of [
      '¿Cuánto venderemos en 2027?',
      '¿Cuál será el pronóstico de demanda del próximo año?',
      '¿Cómo estará el tipo de cambio del dólar?',
      '¿Lloverá mañana en Lima?',
    ]) {
      const r = await cliente.consultarAsistente(pregunta);
      expect(r.tipo, pregunta).toBe('DATOS_NO_REGISTRADOS');
      expect(r.respuesta).toContain('No tengo ese dato registrado');
      expect(r.respuesta).toContain('No realizo estimaciones');
    }

    const saludo = await cliente.consultarAsistente('Hola');
    expect(saludo.tipo).toBe('AYUDA');
    expect(saludo.sugerencias.length).toBeGreaterThanOrEqual(3);

    expect((await capturarError(cliente.consultarAsistente('x'))).codigo).toBe('DATOS_INVALIDOS');
    expect((await capturarError(cliente.consultarAsistente('a'.repeat(501)))).codigo).toBe('DATOS_INVALIDOS');
  });
});

describe('DemoClient · auditoría, cambio de rol y reinicio', () => {
  it('solo ADMIN accede a discrepancias, eventos y ajustes', async () => {
    for (const rol of ['ALMACEN', 'COMPRAS', 'VENTAS'] as Rol[]) {
      como(rol);
      expect((await capturarError(cliente.listarDiscrepancias())).status).toBe(403);
      expect((await capturarError(cliente.listarEventos())).status).toBe(403);
      expect((await capturarError(cliente.listarAjustes())).status).toBe(403);
    }
    como('ADMIN');
    const eventos = await cliente.listarEventos({ limite: 200 });
    expect(eventos.length).toBeGreaterThanOrEqual(9);
    expect(eventos.every((e, i) => i === 0 || eventos[i - 1]!.fecha >= e.fecha)).toBe(true);
    expect(await cliente.listarAjustes()).toEqual([]);
    expect(await cliente.listarDiscrepancias()).toHaveLength(1);

    const filtrados = await cliente.listarEventos({ resultado: 'RECHAZADO' });
    expect(filtrados.length).toBeGreaterThan(0);
    expect(filtrados.every((e) => e.resultado === 'RECHAZADO')).toBe(true);
  });

  it('registra la trazabilidad de recepciones confirmadas en la auditoría', async () => {
    await cliente.registrarRecepcion({ idMov: 'REC-AUD-0001', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 5, observacion: 'Guía 001' });
    como('ADMIN');
    const eventos = await cliente.listarEventos({ tipo: 'RECEPCION_CONFIRMADA' });
    const ev = eventos.find((e) => e.idMov === 'REC-AUD-0001')!;
    expect(ev).toMatchObject({ entidad: 'MOVIMIENTO', entidadId: 'REC-AUD-0001', resultado: 'OK', actor: 'almacen@construmax.pe', rol: 'ALMACEN' });
    expect(ev.detalle).toMatchObject({
      idOc: 'OC-2026-0001',
      numLinea: 1,
      sku: 'CEM-001',
      cantidad: 5,
      saldoAnterior: 8,
      saldoPosterior: 13,
      costoUnitario: 27.5,
      estadoOrdenCompra: 'PARCIAL',
    });
  });

  it('cambiar de rol actualiza la sesión y reiniciar restaura los datos de ejemplo', async () => {
    como('ADMIN');
    await cliente.registrarRecepcion({ idMov: 'REC-RESET-01', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 30 });
    await cliente.guardarParametros('ACR-002', PARAMS_ACR);
    expect((await cliente.obtenerSesion()).usuario.rol).toBe('ADMIN');

    cliente.establecerSimulacionPerdida(true);
    cliente.reiniciar('COMPRAS');
    expect((await cliente.obtenerSesion()).usuario).toMatchObject({ rol: 'COMPRAS', nombre: 'Rosa Delgado' });
    expect(cliente.simulacionPerdida).toBe(true);
    cliente.establecerSimulacionPerdida(false);

    const ex = (await cliente.listarExistencias()).items.find((i) => i.sku === 'CEM-001')!;
    expect(ex).toMatchObject({ saldoLogico: 8, enTransito: 30, alertaStockBajo: true });
    const oc = (await cliente.listarOrdenesCompra()).find((o) => o.idOc === 'OC-2026-0001')!;
    expect(oc.estado).toBe('EMITIDA');
    expect((await cliente.listarMovimientos({ limite: 200 }))).toHaveLength(9);
    const acr = (await cliente.listarReposicion()).find((i) => i.sku === 'ACR-002')!;
    expect(acr.calculo.estado).toBe('DATOS_INCOMPLETOS');
    expect(acr.calculo.faltantes).toEqual([{ campo: 'plazoEntregaDias', etiqueta: 'Plazo de entrega' }]);
  });
});

describe('DemoClient · idempotencia de emisión de órdenes de compra', () => {
  it('reintento idéntico devuelve replay sin duplicar ni consumir correlativo; contenido distinto da 409', async () => {
    como('COMPRAS');
    const cuerpo = {
      idMov: 'OC-DEMO-IDEM-1',
      idProveedor: 3,
      observacion: 'Compra idempotente de acero',
      lineas: [{ sku: 'ACR-002', cantidad: 5, precioUnitario: 33.333 }],
    };

    const primera = await cliente.emitirOrdenCompra(cuerpo);
    expect(primera.idOc).toMatch(/^OC-\d{4}-\d{4}$/);
    expect(primera.idMovOrigen).toBe('OC-DEMO-IDEM-1');
    expect(primera.replay).toBeUndefined();
    expect(primera.lineas[0]).toMatchObject({ numLinea: 1, sku: 'ACR-002', cantidadPendiente: 5, precioUnitario: 33.333 });

    // Reintento con el mismo idMov normalizado (minúsculas) y contenido idéntico.
    const replay = await cliente.emitirOrdenCompra({ ...cuerpo, idMov: 'oc-demo-idem-1' });
    expect(replay).toMatchObject({
      idOc: primera.idOc,
      idMovOrigen: 'OC-DEMO-IDEM-1',
      replay: true,
      estado: 'EMITIDA',
      emitidaEn: primera.emitidaEn,
    });
    expect(replay.lineas).toEqual(primera.lineas);

    const ordenes = await cliente.listarOrdenesCompra();
    expect(ordenes.filter((o) => o.idMovOrigen === 'OC-DEMO-IDEM-1')).toHaveLength(1);
    expect(ordenes.filter((o) => o.idOc === primera.idOc)).toHaveLength(1);

    // El replay no consume el correlativo: la siguiente OC usa el número siguiente.
    const segunda = await cliente.emitirOrdenCompra({
      idProveedor: 1,
      lineas: [{ sku: 'CEM-001', cantidad: 1, precioUnitario: 25 }],
    });
    const numeroPrimera = Number(primera.idOc.split('-')[2]);
    const numeroSegunda = Number(segunda.idOc.split('-')[2]);
    expect(segunda.idMovOrigen).toBeNull();
    expect(numeroSegunda).toBe(numeroPrimera + 1);

    const variantes = [
      { ...cuerpo, lineas: [{ sku: 'ACR-002', cantidad: 6, precioUnitario: 33.333 }] },
      { ...cuerpo, lineas: [{ sku: 'ACR-002', cantidad: 5, precioUnitario: 33.334 }] },
      { ...cuerpo, idProveedor: 1 },
      { ...cuerpo, observacion: 'Otra observación distinta' },
      {
        ...cuerpo,
        lineas: [
          { sku: 'ACR-002', cantidad: 5, precioUnitario: 33.333 },
          { sku: 'CEM-001', cantidad: 1, precioUnitario: 25 },
        ],
      },
    ];
    for (const variante of variantes) {
      const conflicto = await capturarError(cliente.emitirOrdenCompra(variante));
      expect(conflicto.codigo).toBe('ID_MOVIMIENTO_CONFLICTO');
      expect(conflicto.status).toBe(409);
      expect(conflicto.detalles).toEqual({ idMov: 'OC-DEMO-IDEM-1', idOc: primera.idOc });
    }

    const invalido = await capturarError(cliente.emitirOrdenCompra({ ...cuerpo, idMov: 'OC 1' }));
    expect(invalido.codigo).toBe('DATOS_INVALIDOS');
    expect(invalido.status).toBe(422);

    // Sin idMov cada emisión crea una orden nueva.
    const sinIdA = await cliente.emitirOrdenCompra({
      idProveedor: 1,
      lineas: [{ sku: 'CEM-001', cantidad: 1, precioUnitario: 25 }],
    });
    const sinIdB = await cliente.emitirOrdenCompra({
      idProveedor: 1,
      lineas: [{ sku: 'CEM-001', cantidad: 1, precioUnitario: 25 }],
    });
    expect(sinIdA.idOc).not.toBe(sinIdB.idOc);
    expect(sinIdA.idMovOrigen).toBeNull();
    expect(sinIdB.idMovOrigen).toBeNull();
  });
});

describe('DemoClient · snapshots históricos de movimientos', () => {
  it('recuperación y replay de una recepción conservan el estado de la OC del momento original', async () => {
    // Recepción 1: 15 de 30 → PARCIAL con 15 pendientes.
    const primera = await cliente.registrarRecepcion({
      idMov: 'REC-SNAP-DEMO-1',
      idOc: 'OC-2026-0001',
      numLinea: 1,
      cantidad: 15,
    });
    expect(primera).toMatchObject({
      saldoAnterior: 8,
      saldoPosterior: 23,
      disponibleVenta: 23,
      estadoOrdenCompra: 'PARCIAL',
      pendienteLinea: 15,
      pendienteOrden: 15,
      alertasResueltas: 1,
    });

    // Recepción 2: completa las 15 restantes → CERRADA. El estado vigente ya cambió.
    const segunda = await cliente.registrarRecepcion({
      idMov: 'REC-SNAP-DEMO-2',
      idOc: 'OC-2026-0001',
      numLinea: 1,
      cantidad: 15,
    });
    expect(segunda).toMatchObject({
      saldoAnterior: 23,
      saldoPosterior: 38,
      estadoOrdenCompra: 'CERRADA',
      pendienteLinea: 0,
      pendienteOrden: 0,
    });

    const recuperado = await cliente.recuperarMovimiento('REC-SNAP-DEMO-1');
    expect(recuperado).toMatchObject({
      idMov: 'REC-SNAP-DEMO-1',
      recuperado: true,
      saldoAnterior: 8,
      saldoPosterior: 23,
      disponibleVenta: 23,
      estadoOrdenCompra: 'PARCIAL',
      pendienteLinea: 15,
      pendienteOrden: 15,
      alertasResueltas: 1,
    });
    expect(recuperado.replay).toBeUndefined();

    const replay = await cliente.registrarRecepcion({
      idMov: 'REC-SNAP-DEMO-1',
      idOc: 'OC-2026-0001',
      numLinea: 1,
      cantidad: 15,
    });
    expect(replay).toMatchObject({
      idMov: 'REC-SNAP-DEMO-1',
      replay: true,
      saldoAnterior: 8,
      saldoPosterior: 23,
      disponibleVenta: 23,
      estadoOrdenCompra: 'PARCIAL',
      pendienteLinea: 15,
      pendienteOrden: 15,
      alertasResueltas: 1,
    });

    // El saldo actual y el kardex no se alteran al recuperar o reproducir.
    expect((await cliente.listarExistencias()).items.find((i) => i.sku === 'CEM-001')!.saldoLogico).toBe(38);
    const movimientos = await cliente.listarMovimientos({ limite: 200 });
    expect(movimientos.filter((m) => m.idMov.startsWith('REC-SNAP-DEMO-'))).toHaveLength(2);
  });

  it('recuperación y replay de una salida conservan disponible y alertas del momento original', async () => {
    // ALM-016: saldo 60, umbral 8. Salida de 53 → disponible 7 y activa alerta.
    const primera = await cliente.registrarSalida({ idMov: 'SAL-SNAP-DEMO-1', sku: 'ALM-016', cantidad: 53 });
    expect(primera).toMatchObject({
      saldoAnterior: 60,
      saldoPosterior: 7,
      disponibleVenta: 7,
      alertasActivadas: 1,
      alertasResueltas: 0,
    });

    const segunda = await cliente.registrarSalida({ idMov: 'SAL-SNAP-DEMO-2', sku: 'ALM-016', cantidad: 7 });
    expect(segunda).toMatchObject({ saldoPosterior: 0, disponibleVenta: 0, alertasActivadas: 0 });

    const recuperado = await cliente.recuperarMovimiento('SAL-SNAP-DEMO-1');
    expect(recuperado).toMatchObject({
      idMov: 'SAL-SNAP-DEMO-1',
      recuperado: true,
      tipo: 'SALIDA',
      saldoAnterior: 60,
      saldoPosterior: 7,
      disponibleVenta: 7,
      alertasActivadas: 1,
    });

    const replay = await cliente.registrarSalida({ idMov: 'SAL-SNAP-DEMO-1', sku: 'ALM-016', cantidad: 53 });
    expect(replay).toMatchObject({
      replay: true,
      saldoPosterior: 7,
      disponibleVenta: 7,
      alertasActivadas: 1,
    });
    expect((await cliente.listarExistencias()).items.find((i) => i.sku === 'ALM-016')!.saldoLogico).toBe(0);
  });

  it('los movimientos de la semilla sin snapshot se recuperan con el cálculo vigente', async () => {
    const recuperado = await cliente.recuperarMovimiento('REC-2026-0005');
    expect(recuperado).toMatchObject({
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
