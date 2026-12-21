import type {
  DecisionDiscrepancia,
  Discrepancia,
  EstadoDiscrepancia,
  EventoAuditoria,
  MovimientoKardex,
  MovimientoResultado,
  OrdenCompra,
  ParametrosReposicion,
  Proveedor,
  Rol,
  UsuarioSesion,
} from '@construmax/domain';

/* ============================================================================
   Estado en memoria del modo demostración (/demo). Reproduce los datos de
   ejemplo y las reglas de negocio del backend sin conexión a red ni base de
   datos. No se usa en producción.
   ========================================================================== */

export interface DemoUsuario extends UsuarioSesion {
  password: string;
}

export interface DemoProducto {
  sku: string;
  nombre: string;
  categoria: string;
  unidad: string;
  ubicacionId: number;
  ubicacion: string;
}

export interface DemoSaldo {
  saldoLogico: number;
  enRevision: number;
  reservado: number;
}

export interface DemoAlerta {
  id: number;
  sku: string;
  umbral: number;
  saldoAlActivar: number;
  estado: 'ACTIVA' | 'RESUELTA';
  idMovActivacion: string | null;
  idMovResolucion: string | null;
  activadaEn: string;
  resueltaEn: string | null;
  motivoResolucion: string | null;
}

export interface DemoMovimiento extends MovimientoKardex {
  registradoPor: number;
  costoUnitario: number | null;
  idDiscrepancia: number | null;
  idMovReferencia: string | null;
  /** Copia congelada del resultado original (equivalente a movimientos_resultados). */
  resultadoSnapshot?: MovimientoResultado;
}

export interface DemoDiscrepancia {
  id: number;
  sku: string;
  cantidadLogica: number;
  cantidadFisica: number;
  diferencia: number;
  cantidadEnRevision: number;
  estado: EstadoDiscrepancia;
  motivo: string | null;
  detectadaPor: number;
  detectadaEn: string;
  resueltaPor: number | null;
  resueltaEn: string | null;
  decision: DecisionDiscrepancia | null;
  observacionResolucion: string | null;
  idMovAjuste: string | null;
}

export interface DemoEstado {
  usuarios: DemoUsuario[];
  sesion: UsuarioSesion;
  productos: DemoProducto[];
  saldos: Record<string, DemoSaldo>;
  parametros: Record<string, ParametrosReposicion | null>;
  proveedores: Proveedor[];
  ordenes: OrdenCompra[];
  movimientos: DemoMovimiento[];
  discrepancias: DemoDiscrepancia[];
  alertas: DemoAlerta[];
  eventos: EventoAuditoria[];
  siguienteEventoId: number;
  siguienteDiscrepanciaId: number;
  siguienteAlertaId: number;
  /** Cuando es true, la próxima recepción o salida exitosa simula pérdida de respuesta. */
  simularPerdidaProxima: boolean;
}

export const CREDENCIALES_DEMO: Array<{ rol: Rol; email: string; password: string }> = [
  { rol: 'ALMACEN', email: 'almacen@construmax.pe', password: 'Almacen#2026' },
  { rol: 'COMPRAS', email: 'compras@construmax.pe', password: 'Compras#2026' },
  { rol: 'VENTAS', email: 'ventas@construmax.pe', password: 'Ventas#2026' },
  { rol: 'ADMIN', email: 'admin@construmax.pe', password: 'Admin#2026' },
];

export const DEMO_UBICACION = { id: 1, codigo: 'BC-01', nombre: 'Bodega Central' };

export const USUARIOS_DEMO: Array<Omit<DemoUsuario, 'password'>> = [
  { id: 1, email: 'almacen@construmax.pe', nombre: 'Carlos Mendoza', rol: 'ALMACEN' },
  { id: 2, email: 'compras@construmax.pe', nombre: 'Rosa Delgado', rol: 'COMPRAS' },
  { id: 3, email: 'ventas@construmax.pe', nombre: 'Diego Torres', rol: 'VENTAS' },
  { id: 4, email: 'admin@construmax.pe', nombre: 'Patricia Vega', rol: 'ADMIN' },
];

function fechaSeed(texto: string): string {
  return new Date(texto).toISOString();
}

export function crearEstadoDemo(): DemoEstado {
  const usuarios: DemoUsuario[] = USUARIOS_DEMO.map((u) => ({
    ...u,
    password: CREDENCIALES_DEMO.find((c) => c.rol === u.rol)!.password,
  }));

  const productos: DemoProducto[] = [
    { sku: 'CEM-001', nombre: 'Cemento Portland Tipo I (42,5 kg)', categoria: 'Cementos y mezclas', unidad: 'BOLSA', ubicacionId: 1, ubicacion: 'Bodega Central' },
    { sku: 'TUB-004', nombre: 'Tubo PVC Sanitario 4" x 3 m', categoria: 'Tuberías y desagüe', unidad: 'UNID', ubicacionId: 1, ubicacion: 'Bodega Central' },
    { sku: 'ACR-002', nombre: 'Acero corrugado 3/8" x 9 m', categoria: 'Acero de refuerzo', unidad: 'VAR', ubicacionId: 1, ubicacion: 'Bodega Central' },
    { sku: 'ALM-016', nombre: 'Alambre de amarre N.º 16 (rollo 100 kg)', categoria: 'Amarres y accesorios', unidad: 'ROLLO', ubicacionId: 1, ubicacion: 'Bodega Central' },
    { sku: 'YES-020', nombre: 'Yeso cerámico 40 kg', categoria: 'Yesos y acabados', unidad: 'BOLSA', ubicacionId: 1, ubicacion: 'Bodega Central' },
  ];

  const saldos: Record<string, DemoSaldo> = {
    'CEM-001': { saldoLogico: 8, enRevision: 0, reservado: 0 },
    'TUB-004': { saldoLogico: 16, enRevision: 3, reservado: 0 },
    'ACR-002': { saldoLogico: 45, enRevision: 0, reservado: 0 },
    'ALM-016': { saldoLogico: 60, enRevision: 0, reservado: 0 },
  };

  const parametros: Record<string, ParametrosReposicion | null> = {
    'CEM-001': { demandaDiaria: 8, plazoEntregaDias: 4, stockSeguridad: 14, coberturaAdicionalDias: 5, umbralCritico: 18, loteMinimo: 20, multiplo: 10 },
    'TUB-004': { demandaDiaria: 6, plazoEntregaDias: 5, stockSeguridad: 10, coberturaAdicionalDias: 6, umbralCritico: 10, loteMinimo: 15, multiplo: 5 },
    'ACR-002': { demandaDiaria: 3, plazoEntregaDias: null, stockSeguridad: 6, coberturaAdicionalDias: 7, umbralCritico: 12, loteMinimo: 25, multiplo: 25 },
    'ALM-016': { demandaDiaria: 2, plazoEntregaDias: 7, stockSeguridad: 5, coberturaAdicionalDias: 5, umbralCritico: 8, loteMinimo: 10, multiplo: 10 },
  };

  const proveedores: Proveedor[] = [
    { id: 3, ruc: '20345678903', razonSocial: 'Aceros Industriales del Pacífico S.A.C.' },
    { id: 1, ruc: '20123456781', razonSocial: 'Cementos Andinos S.A.C.' },
    { id: 2, ruc: '20234567892', razonSocial: 'Distribuidora Ferretera del Norte S.A.C.' },
  ];

  const ordenes: OrdenCompra[] = [
    {
      idOc: 'OC-2026-0001', idProveedor: 1, proveedor: 'Cementos Andinos S.A.C.', ubicacion: 'Bodega Central', estado: 'EMITIDA',
      emitidaEn: fechaSeed('2026-12-10T09:20:00-05:00'), emitidaPor: 'Rosa Delgado', observacion: 'Compra mensual de cemento',
      lineas: [{ numLinea: 1, sku: 'CEM-001', producto: 'Cemento Portland Tipo I (42,5 kg)', unidad: 'BOLSA', cantidadOrdenada: 30, cantidadRecibida: 0, cantidadPendiente: 30, precioUnitario: 27.5 }],
    },
    {
      idOc: 'OC-2026-0002', idProveedor: 2, proveedor: 'Distribuidora Ferretera del Norte S.A.C.', ubicacion: 'Bodega Central', estado: 'PARCIAL',
      emitidaEn: fechaSeed('2026-12-12T14:05:00-05:00'), emitidaPor: 'Rosa Delgado', observacion: 'Reposición de tubería PVC',
      lineas: [{ numLinea: 1, sku: 'TUB-004', producto: 'Tubo PVC Sanitario 4" x 3 m', unidad: 'UNID', cantidadOrdenada: 30, cantidadRecibida: 12, cantidadPendiente: 18, precioUnitario: 18.9 }],
    },
    {
      idOc: 'OC-2026-0003', idProveedor: 3, proveedor: 'Aceros Industriales del Pacífico S.A.C.', ubicacion: 'Bodega Central', estado: 'CERRADA',
      emitidaEn: fechaSeed('2026-12-01T10:15:00-05:00'), emitidaPor: 'Rosa Delgado', observacion: 'Compra programada de acero',
      lineas: [{ numLinea: 1, sku: 'ACR-002', producto: 'Acero corrugado 3/8" x 9 m', unidad: 'VAR', cantidadOrdenada: 50, cantidadRecibida: 50, cantidadPendiente: 0, precioUnitario: 32.4 }],
    },
    {
      idOc: 'OC-2026-0004', idProveedor: 3, proveedor: 'Aceros Industriales del Pacífico S.A.C.', ubicacion: 'Bodega Central', estado: 'CERRADA',
      emitidaEn: fechaSeed('2026-12-02T15:40:00-05:00'), emitidaPor: 'Rosa Delgado', observacion: 'Compra de alambre de amarre',
      lineas: [{ numLinea: 1, sku: 'ALM-016', producto: 'Alambre de amarre N.º 16 (rollo 100 kg)', unidad: 'ROLLO', cantidadOrdenada: 60, cantidadRecibida: 60, cantidadPendiente: 0, precioUnitario: 6.8 }],
    },
    {
      idOc: 'OC-2025-0148', idProveedor: 1, proveedor: 'Cementos Andinos S.A.C.', ubicacion: 'Bodega Central', estado: 'CERRADA',
      emitidaEn: fechaSeed('2026-11-20T09:00:00-05:00'), emitidaPor: 'Rosa Delgado', observacion: 'Reposición programada de cemento',
      lineas: [{ numLinea: 1, sku: 'CEM-001', producto: 'Cemento Portland Tipo I (42,5 kg)', unidad: 'BOLSA', cantidadOrdenada: 60, cantidadRecibida: 60, cantidadPendiente: 0, precioUnitario: 25.9 }],
    },
    {
      idOc: 'OC-2025-0151', idProveedor: 2, proveedor: 'Distribuidora Ferretera del Norte S.A.C.', ubicacion: 'Bodega Central', estado: 'CERRADA',
      emitidaEn: fechaSeed('2026-11-25T11:30:00-05:00'), emitidaPor: 'Rosa Delgado', observacion: 'Reposición de tubería PVC',
      lineas: [{ numLinea: 1, sku: 'TUB-004', producto: 'Tubo PVC Sanitario 4" x 3 m', unidad: 'UNID', cantidadOrdenada: 20, cantidadRecibida: 20, cantidadPendiente: 0, precioUnitario: 17.5 }],
    },
  ];

  const nombreProducto = (sku: string) => productos.find((p) => p.sku === sku)!.nombre;
  const unidadProducto = (sku: string) => productos.find((p) => p.sku === sku)!.unidad;

  const movimientos: DemoMovimiento[] = [
    { idMov: 'REC-2026-0001', fecha: fechaSeed('2026-11-24T10:05:00-05:00'), tipo: 'RECEPCION', sku: 'CEM-001', producto: nombreProducto('CEM-001'), unidad: 'BOLSA', ubicacion: 'Bodega Central', cantidad: 60, saldoAnterior: 0, saldoPosterior: 60, motivo: 'Recepción de compra', idOc: 'OC-2025-0148', numLinea: 1, registradoPor: 1, costoUnitario: 25.9, idDiscrepancia: null, idMovReferencia: null },
    { idMov: 'REC-2026-0002', fecha: fechaSeed('2026-11-28T09:40:00-05:00'), tipo: 'RECEPCION', sku: 'TUB-004', producto: nombreProducto('TUB-004'), unidad: 'UNID', ubicacion: 'Bodega Central', cantidad: 20, saldoAnterior: 0, saldoPosterior: 20, motivo: 'Recepción de compra', idOc: 'OC-2025-0151', numLinea: 1, registradoPor: 1, costoUnitario: 17.5, idDiscrepancia: null, idMovReferencia: null },
    { idMov: 'SAL-2026-0001', fecha: fechaSeed('2026-12-01T11:20:00-05:00'), tipo: 'SALIDA', sku: 'CEM-001', producto: nombreProducto('CEM-001'), unidad: 'BOLSA', ubicacion: 'Bodega Central', cantidad: -40, saldoAnterior: 60, saldoPosterior: 20, motivo: 'Despacho a obra', idOc: null, numLinea: null, registradoPor: 1, costoUnitario: null, idDiscrepancia: null, idMovReferencia: null },
    { idMov: 'SAL-2026-0002', fecha: fechaSeed('2026-12-01T15:05:00-05:00'), tipo: 'SALIDA', sku: 'TUB-004', producto: nombreProducto('TUB-004'), unidad: 'UNID', ubicacion: 'Bodega Central', cantidad: -16, saldoAnterior: 20, saldoPosterior: 4, motivo: 'Despacho a obra', idOc: null, numLinea: null, registradoPor: 1, costoUnitario: null, idDiscrepancia: null, idMovReferencia: null },
    { idMov: 'SAL-2026-0003', fecha: fechaSeed('2026-12-03T09:50:00-05:00'), tipo: 'SALIDA', sku: 'CEM-001', producto: nombreProducto('CEM-001'), unidad: 'BOLSA', ubicacion: 'Bodega Central', cantidad: -12, saldoAnterior: 20, saldoPosterior: 8, motivo: 'Despacho a obra', idOc: null, numLinea: null, registradoPor: 1, costoUnitario: null, idDiscrepancia: null, idMovReferencia: null },
    { idMov: 'REC-2026-0003', fecha: fechaSeed('2026-12-05T16:20:00-05:00'), tipo: 'RECEPCION', sku: 'ACR-002', producto: nombreProducto('ACR-002'), unidad: 'VAR', ubicacion: 'Bodega Central', cantidad: 50, saldoAnterior: 0, saldoPosterior: 50, motivo: 'Recepción de compra', idOc: 'OC-2026-0003', numLinea: 1, registradoPor: 1, costoUnitario: 32.4, idDiscrepancia: null, idMovReferencia: null },
    { idMov: 'REC-2026-0004', fecha: fechaSeed('2026-12-06T10:10:00-05:00'), tipo: 'RECEPCION', sku: 'ALM-016', producto: nombreProducto('ALM-016'), unidad: 'ROLLO', ubicacion: 'Bodega Central', cantidad: 60, saldoAnterior: 0, saldoPosterior: 60, motivo: 'Recepción de compra', idOc: 'OC-2026-0004', numLinea: 1, registradoPor: 1, costoUnitario: 6.8, idDiscrepancia: null, idMovReferencia: null },
    { idMov: 'SAL-2026-0004', fecha: fechaSeed('2026-12-08T12:35:00-05:00'), tipo: 'SALIDA', sku: 'ACR-002', producto: nombreProducto('ACR-002'), unidad: 'VAR', ubicacion: 'Bodega Central', cantidad: -5, saldoAnterior: 50, saldoPosterior: 45, motivo: 'Despacho a obra', idOc: null, numLinea: null, registradoPor: 1, costoUnitario: null, idDiscrepancia: null, idMovReferencia: null },
    { idMov: 'REC-2026-0005', fecha: fechaSeed('2026-12-14T09:25:00-05:00'), tipo: 'RECEPCION', sku: 'TUB-004', producto: nombreProducto('TUB-004'), unidad: 'UNID', ubicacion: 'Bodega Central', cantidad: 12, saldoAnterior: 4, saldoPosterior: 16, motivo: 'Recepción de compra', idOc: 'OC-2026-0002', numLinea: 1, registradoPor: 1, costoUnitario: 18.9, idDiscrepancia: null, idMovReferencia: null },
  ];

  const discrepancias: DemoDiscrepancia[] = [
    {
      id: 1, sku: 'TUB-004', cantidadLogica: 16, cantidadFisica: 13, diferencia: -3, cantidadEnRevision: 3,
      estado: 'EN_REVISION', motivo: 'Faltante detectado en conteo cíclico', detectadaPor: 1,
      detectadaEn: fechaSeed('2026-12-16T17:10:00-05:00'), resueltaPor: null, resueltaEn: null,
      decision: null, observacionResolucion: null, idMovAjuste: null,
    },
  ];

  const alertas: DemoAlerta[] = [
    {
      id: 1, sku: 'CEM-001', umbral: 18, saldoAlActivar: 8, estado: 'ACTIVA',
      idMovActivacion: 'SAL-2026-0003', idMovResolucion: null,
      activadaEn: fechaSeed('2026-12-03T09:50:00-05:00'), resueltaEn: null, motivoResolucion: null,
    },
  ];

  const usuario = (id: number) => usuarios.find((u) => u.id === id)!;
  const eventos: EventoAuditoria[] = [];
  let siguienteEventoId = 1;

  const agregarEvento = (e: Omit<EventoAuditoria, 'id'>) => {
    eventos.push({ ...e, id: siguienteEventoId++ });
  };

  for (const m of movimientos) {
    const actor = usuario(m.registradoPor);
    agregarEvento({
      fecha: m.fecha,
      tipo: m.tipo === 'RECEPCION' ? 'RECEPCION_CONFIRMADA' : 'SALIDA_REGISTRADA',
      entidad: 'MOVIMIENTO', entidadId: m.idMov, actor: actor.email, rol: actor.rol, resultado: 'OK', codigoError: null,
      resumen: m.tipo === 'RECEPCION'
        ? `Recepción ${m.idMov} confirmada: ${m.cantidad} u. de ${m.sku} (saldo ${m.saldoAnterior} → ${m.saldoPosterior}).`
        : `Salida ${m.idMov} registrada: ${Math.abs(m.cantidad)} u. de ${m.sku} (saldo ${m.saldoAnterior} → ${m.saldoPosterior}).`,
      idMov: m.idMov,
      detalle: { tipo: m.tipo, sku: m.sku, cantidad: m.cantidad, saldoAnterior: m.saldoAnterior, saldoPosterior: m.saldoPosterior, idOc: m.idOc, numLinea: m.numLinea, costoUnitario: m.costoUnitario, motivo: m.motivo },
    });
  }
  agregarEvento({
    fecha: alertas[0]!.activadaEn, tipo: 'ALERTA_ACTIVADA', entidad: 'ALERTA', entidadId: '1', actor: usuario(1).email, rol: 'ALMACEN', resultado: 'OK', codigoError: null,
    resumen: 'Alerta de stock bajo activada para CEM-001: disponible 8 u. (umbral 18 u.).', idMov: 'SAL-2026-0003',
    detalle: { sku: 'CEM-001', umbral: 18, disponible: 8 },
  });
  agregarEvento({
    fecha: discrepancias[0]!.detectadaEn, tipo: 'DISCREPANCIA_REGISTRADA', entidad: 'DISCREPANCIA', entidadId: '1', actor: usuario(1).email, rol: 'ALMACEN', resultado: 'OK', codigoError: null,
    resumen: 'Conteo físico de TUB-004 con faltante de 3 u.: saldo 16 u., conteo 13 u., 3 u. en revisión.', idMov: null,
    detalle: { sku: 'TUB-004', cantidadLogica: 16, cantidadFisica: 13, diferencia: -3, cantidadEnRevision: 3, motivo: 'Faltante detectado en conteo cíclico' },
  });
  for (const o of [...ordenes].sort((a, b) => a.emitidaEn.localeCompare(b.emitidaEn))) {
    agregarEvento({
      fecha: o.emitidaEn, tipo: 'ORDEN_COMPRA_EMITIDA', entidad: 'ORDEN_COMPRA', entidadId: o.idOc, actor: usuario(2).email, rol: 'COMPRAS', resultado: 'OK', codigoError: null,
      resumen: `Orden de compra ${o.idOc} emitida a ${o.proveedor}.`, idMov: null,
      detalle: { idOc: o.idOc, proveedor: o.proveedor, estado: o.estado, observacion: o.observacion },
    });
  }
  eventos.sort((a, b) => b.fecha.localeCompare(a.fecha) || b.id - a.id);

  return {
    usuarios,
    sesion: { ...USUARIOS_DEMO[0]! },
    productos,
    saldos,
    parametros,
    proveedores,
    ordenes,
    movimientos,
    discrepancias,
    alertas,
    eventos,
    siguienteEventoId,
    siguienteDiscrepanciaId: 2,
    siguienteAlertaId: 2,
    simularPerdidaProxima: false,
  };
}

export type DemoDiscrepanciaVista = Discrepancia;
