import {
  calcularReposicion,
  ETIQUETA_ESTADO_OC,
  formatearCantidad,
  type AjusteAuditoria,
  type CalculoReposicion,
  type CalculoReposicionInput,
  type ConteoInput,
  type DecisionDiscrepancia,
  type Discrepancia,
  type EstadoOrdenCompra,
  type EventoAuditoria,
  type ExistenciasRespuesta,
  type ExistenciaItem,
  type MovimientoKardex,
  type MovimientoResultado,
  type NuevaOrdenCompraInput,
  type OrdenCompra,
  type ParametrosReposicion,
  type Proveedor,
  type RecepcionInput,
  type ReposicionProducto,
  type RespuestaAsistente,
  type ResultadoEvento,
  type ResolucionDiscrepanciaInput,
  type Rol,
  type SalidaInput,
  type TipoMovimiento,
  type UsuarioSesion,
} from '@construmax/domain';
import { ErrorApi, esErrorApi, type ConstrumaxClient, type FiltrosEventos, type FiltrosMovimientos } from './api-client';
import { responderConsulta } from './demo-asistente';
import {
  crearEstadoDemo,
  DEMO_UBICACION,
  type DemoDiscrepancia,
  type DemoEstado,
  type DemoMovimiento,
  type DemoProducto,
} from './demo-seed';

const MAX_NUM = 999_999_999.999;
const EPS = 1e-9;

function r3(valor: number): number {
  return Math.round((valor + Math.sign(valor) * 1e-12) * 1000) / 1000;
}

function igual(a: number, b: number): boolean {
  return Math.abs(a - b) < 1e-6;
}

function tresDecimales(valor: number): boolean {
  return Math.abs(valor * 1000 - Math.round(valor * 1000)) < 1e-6;
}

function nuevoUuid(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID().toUpperCase();
  return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`.toUpperCase();
}

function datosInvalidos(campo: string, mensaje: string): never {
  throw new ErrorApi('DATOS_INVALIDOS', 'Los datos enviados no son válidos. Revise los campos indicados.', 422, [
    { campo, mensaje },
  ]);
}

function esNumero(valor: unknown): valor is number {
  return typeof valor === 'number' && Number.isFinite(valor);
}

function validarCantidadPositiva(valor: unknown, campo: string): number {
  if (!esNumero(valor)) datosInvalidos(campo, 'Debe indicar una cantidad numérica.');
  if (valor <= 0) datosInvalidos(campo, 'La cantidad debe ser mayor que cero.');
  if (valor > MAX_NUM) datosInvalidos(campo, 'La cantidad excede el máximo permitido.');
  if (!tresDecimales(valor)) datosInvalidos(campo, 'La cantidad admite como máximo 3 decimales.');
  return r3(valor);
}

function validarCantidadNoNegativa(valor: unknown, campo: string): number {
  if (!esNumero(valor)) datosInvalidos(campo, 'Debe indicar un número.');
  if (valor < 0) datosInvalidos(campo, 'El valor no puede ser negativo.');
  if (valor > MAX_NUM) datosInvalidos(campo, 'El valor excede el máximo permitido.');
  if (!tresDecimales(valor)) datosInvalidos(campo, 'El valor admite como máximo 3 decimales.');
  return r3(valor);
}

function validarNumeroPositivo(valor: unknown, campo: string): number {
  if (!esNumero(valor)) datosInvalidos(campo, 'Debe indicar un número.');
  if (valor <= 0) datosInvalidos(campo, 'Debe ser mayor que cero.');
  if (valor > MAX_NUM) datosInvalidos(campo, 'El valor excede el máximo permitido.');
  return valor;
}

function validarIdMovimiento(valor: unknown): string {
  if (typeof valor !== 'string' || !valor.trim()) {
    datosInvalidos('idMov', 'Debe indicar el identificador de la operación.');
  }
  const v = valor.trim().toUpperCase();
  if (v.length < 4) datosInvalidos('idMov', 'El identificador debe tener al menos 4 caracteres.');
  if (v.length > 48) datosInvalidos('idMov', 'El identificador admite como máximo 48 caracteres.');
  if (!/^[A-Z0-9][A-Z0-9._-]{3,47}$/.test(v)) {
    datosInvalidos('idMov', 'Use entre 4 y 48 caracteres: letras, números, punto, guion o guion bajo (sin espacios).');
  }
  return v;
}

function validarSku(valor: unknown, campo: string): string {
  if (typeof valor !== 'string' || !valor.trim()) datosInvalidos(campo, 'Debe indicar el producto.');
  const v = valor.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9-]{1,31}$/.test(v)) datosInvalidos(campo, 'El código de producto no es válido.');
  return v;
}

function validarTextoOpcional(valor: unknown, campo: string, max: number): string | undefined {
  if (valor === undefined || valor === null) return undefined;
  if (typeof valor !== 'string') datosInvalidos(campo, 'El texto no es válido.');
  const v = valor.trim();
  if (v.length > max) datosInvalidos(campo, `La observación admite como máximo ${max} caracteres.`);
  return v || undefined;
}

const TRANSICIONES: Record<EstadoOrdenCompra, EstadoOrdenCompra[]> = {
  EMITIDA: ['PARCIAL', 'CERRADA'],
  PARCIAL: ['PARCIAL', 'CERRADA'],
  CERRADA: [],
};

/**
 * Cliente en memoria del modo demostración. Implementa el mismo contrato que
 * el cliente HTTP y reproduce las reglas del backend (idempotencia, topes de
 * pendiente, transiciones de OC, alertas, reposición, auditoría y RBAC).
 */
export class DemoClient implements ConstrumaxClient {
  private estado: DemoEstado;

  constructor(estado?: DemoEstado) {
    this.estado = estado ?? crearEstadoDemo();
  }

  /* ───────────────────────── Sesión y reinicio ───────────────────────── */

  get simulacionPerdida(): boolean {
    return this.estado.simularPerdidaProxima;
  }

  establecerSimulacionPerdida(activa: boolean): void {
    this.estado.simularPerdidaProxima = activa;
  }

  cambiarRol(rol: Rol): void {
    const usuario = this.estado.usuarios.find((u) => u.rol === rol);
    if (!usuario) throw new ErrorApi('USUARIO_NO_ENCONTRADO', 'No existe un usuario de ejemplo con ese rol.', 404);
    this.estado.sesion = { id: usuario.id, email: usuario.email, nombre: usuario.nombre, rol: usuario.rol };
  }

  reiniciar(rol?: Rol): void {
    const rolActual = rol ?? this.estado.sesion.rol;
    const sim = this.estado.simularPerdidaProxima;
    this.estado = crearEstadoDemo();
    this.estado.simularPerdidaProxima = sim;
    const usuario = this.estado.usuarios.find((u) => u.rol === rolActual);
    if (usuario) {
      this.estado.sesion = { id: usuario.id, email: usuario.email, nombre: usuario.nombre, rol: usuario.rol };
    }
  }

  async obtenerSesion(): Promise<{ usuario: UsuarioSesion }> {
    return { usuario: { ...this.estado.sesion } };
  }

  /* ───────────────────────── Helpers internos ───────────────────────── */

  private get actor(): UsuarioSesion {
    return this.estado.sesion;
  }

  private ahora(): string {
    return new Date().toISOString();
  }

  private usuarioPorId(id: number) {
    return this.estado.usuarios.find((u) => u.id === id);
  }

  private producto(sku: string): DemoProducto | undefined {
    return this.estado.productos.find((p) => p.sku === sku);
  }

  private registrarEvento(evento: {
    tipo: string;
    entidad: string;
    entidadId: string;
    resultado?: ResultadoEvento;
    codigoError?: string | null;
    resumen: string;
    idMov?: string | null;
    detalle?: Record<string, unknown> | null;
    fecha?: string;
  }): void {
    this.estado.eventos.push({
      id: this.estado.siguienteEventoId++,
      fecha: evento.fecha ?? this.ahora(),
      tipo: evento.tipo,
      entidad: evento.entidad,
      entidadId: evento.entidadId.slice(0, 64),
      actor: this.actor.email,
      rol: this.actor.rol,
      resultado: evento.resultado ?? 'OK',
      codigoError: evento.codigoError ?? null,
      resumen: evento.resumen.slice(0, 400),
      idMov: evento.idMov ?? null,
      detalle: evento.detalle ?? null,
    });
  }

  private exigirRol(roles: Rol[], ruta: string): void {
    if (!roles.includes(this.actor.rol)) {
      this.registrarEvento({
        tipo: 'ACCESO_DENEGADO',
        entidad: 'RUTA',
        entidadId: ruta.slice(0, 64),
        resultado: 'RECHAZADO',
        codigoError: 'ACCESO_DENEGADO',
        resumen: `Acceso denegado a ${ruta}: Su rol no tiene permisos para realizar esta acción.`,
        detalle: { metodo: ruta.split(' ')[0], ruta, rol: this.actor.rol },
      });
      throw new ErrorApi('ACCESO_DENEGADO', 'Su rol no tiene permisos para realizar esta acción.', 403);
    }
  }

  private disponible(sku: string): number {
    const s = this.estado.saldos[sku];
    if (!s) return 0;
    return r3(s.saldoLogico - s.enRevision);
  }

  private enTransito(sku: string): number {
    let total = 0;
    for (const o of this.estado.ordenes) {
      if (o.estado === 'CERRADA') continue;
      for (const l of o.lineas) if (l.sku === sku) total = r3(total + l.cantidadPendiente);
    }
    return total;
  }

  private alertaActiva(sku: string): boolean {
    return this.estado.alertas.some((a) => a.sku === sku && a.estado === 'ACTIVA');
  }

  private evaluarAlertas(sku: string, idMov: string | null): { resueltas: number; activadas: number } {
    let resueltas = 0;
    let activadas = 0;
    const disponible = this.disponible(sku);
    const activas = this.estado.alertas.filter((a) => a.sku === sku && a.estado === 'ACTIVA');

    for (const alerta of activas) {
      if (disponible > alerta.umbral + EPS) {
        alerta.estado = 'RESUELTA';
        alerta.resueltaEn = this.ahora();
        alerta.idMovResolucion = idMov;
        alerta.motivoResolucion = 'Reposición recibida';
        this.registrarEvento({
          tipo: 'ALERTA_RESUELTA',
          entidad: 'ALERTA',
          entidadId: String(alerta.id),
          resumen: `Alerta de stock bajo resuelta para ${sku}: disponible ${formatearCantidad(disponible)} u. supera el umbral de ${formatearCantidad(alerta.umbral)} u.`,
          idMov,
          detalle: { sku, umbral: alerta.umbral, disponibleVenta: disponible, idMov },
        });
        resueltas += 1;
      }
    }

    const quedanActivas = activas.length - resueltas;
    const umbral = this.estado.parametros[sku]?.umbralCritico ?? null;
    if (umbral !== null && disponible <= umbral + EPS && quedanActivas === 0) {
      const nueva = {
        id: this.estado.siguienteAlertaId++,
        sku,
        umbral,
        saldoAlActivar: disponible,
        estado: 'ACTIVA' as const,
        idMovActivacion: idMov,
        idMovResolucion: null,
        activadaEn: this.ahora(),
        resueltaEn: null,
        motivoResolucion: null,
      };
      this.estado.alertas.push(nueva);
      this.registrarEvento({
        tipo: 'ALERTA_ACTIVADA',
        entidad: 'ALERTA',
        entidadId: String(nueva.id),
        resumen: `Alerta de stock bajo activada para ${sku}: disponible ${formatearCantidad(disponible)} u. (umbral ${formatearCantidad(umbral)} u.).`,
        idMov,
        detalle: { sku, umbral, disponibleVenta: disponible, idMov },
      });
      activadas += 1;
    }
    return { resueltas, activadas };
  }

  private resultadoDesdeMovimiento(
    m: DemoMovimiento,
    extras?: { replay?: boolean; recuperado?: boolean },
  ): MovimientoResultado {
    if (m.resultadoSnapshot) {
      const resultado: MovimientoResultado = { ...m.resultadoSnapshot };
      if (extras?.replay) resultado.replay = true;
      if (extras?.recuperado) resultado.recuperado = true;
      return resultado;
    }
    const orden = m.idOc ? this.estado.ordenes.find((o) => o.idOc === m.idOc) : undefined;
    const linea = orden && m.numLinea !== null ? orden.lineas.find((l) => l.numLinea === m.numLinea) : undefined;
    const eventos = this.estado.eventos.filter((e) => e.idMov === m.idMov);
    const base: MovimientoResultado = {
      idMov: m.idMov,
      tipo: m.tipo,
      idOc: m.idOc,
      numLinea: m.numLinea,
      sku: m.sku,
      producto: m.producto,
      unidad: m.unidad,
      ubicacion: m.ubicacion,
      cantidad: m.cantidad,
      saldoAnterior: m.saldoAnterior,
      saldoPosterior: m.saldoPosterior,
      disponibleVenta: this.disponible(m.sku),
      motivo: m.motivo,
      estadoOrdenCompra: orden?.estado ?? null,
      pendienteLinea: linea ? linea.cantidadPendiente : null,
      pendienteOrden: orden ? r3(orden.lineas.reduce((acc, l) => acc + l.cantidadPendiente, 0)) : null,
      alertasResueltas: eventos.filter((e) => e.tipo === 'ALERTA_RESUELTA').length,
      alertasActivadas: eventos.filter((e) => e.tipo === 'ALERTA_ACTIVADA').length,
      registradoEn: m.fecha,
    };
    if (!extras?.replay && !extras?.recuperado) m.resultadoSnapshot = { ...base };
    const resultado: MovimientoResultado = { ...base };
    if (extras?.replay) resultado.replay = true;
    if (extras?.recuperado) resultado.recuperado = true;
    return resultado;
  }

  /* ───────────────────────── Existencias ───────────────────────── */

  private construirExistencias(): ExistenciaItem[] {
    return this.estado.productos.map((p) => {
      const s = this.estado.saldos[p.sku];
      const movs = this.estado.movimientos.filter((m) => m.sku === p.sku);
      const ultimo = movs.reduce<string | null>((max, m) => (!max || m.fecha > max ? m.fecha : max), null);
      const alerta = this.alertaActiva(p.sku);
      return {
        sku: p.sku,
        nombre: p.nombre,
        categoria: p.categoria,
        unidad: p.unidad,
        ubicacionId: p.ubicacionId,
        ubicacion: p.ubicacion,
        saldoLogico: s?.saldoLogico ?? 0,
        enRevision: s?.enRevision ?? 0,
        disponibleVenta: s ? r3(s.saldoLogico - s.enRevision) : 0,
        reservado: s?.reservado ?? 0,
        enTransito: this.enTransito(p.sku),
        umbralCritico: this.estado.parametros[p.sku]?.umbralCritico ?? null,
        alertaStockBajo: alerta,
        sinMovimientos: movs.length === 0,
        ultimoMovimientoEn: ultimo,
      };
    });
  }

  async listarExistencias(q?: string): Promise<ExistenciasRespuesta> {
    const termino = (q ?? '').trim().toLowerCase();
    const items = this.construirExistencias()
      .filter(
        (e) =>
          !termino ||
          e.sku.toLowerCase().includes(termino) ||
          e.nombre.toLowerCase().includes(termino) ||
          e.categoria.toLowerCase().includes(termino),
      )
      .sort((a, b) => {
        if (a.alertaStockBajo !== b.alertaStockBajo) return a.alertaStockBajo ? -1 : 1;
        const revA = a.enRevision > 0 ? 0 : 1;
        const revB = b.enRevision > 0 ? 0 : 1;
        if (revA !== revB) return revA - revB;
        if (a.sinMovimientos !== b.sinMovimientos) return a.sinMovimientos ? 1 : -1;
        return a.sku.localeCompare(b.sku);
      })
      .slice(0, 200);
    return {
      items,
      ubicacion: { ...DEMO_UBICACION },
      actualizadoEn: this.ahora(),
    };
  }

  /* ───────────────────────── Órdenes y proveedores ───────────────────────── */

  private ordenesOrdenadas(): OrdenCompra[] {
    const rango: Record<EstadoOrdenCompra, number> = { EMITIDA: 0, PARCIAL: 1, CERRADA: 2 };
    return [...this.estado.ordenes].sort(
      (a, b) =>
        rango[a.estado] - rango[b.estado] ||
        b.emitidaEn.localeCompare(a.emitidaEn) ||
        b.idOc.localeCompare(a.idOc),
    );
  }

  async listarOrdenesCompra(): Promise<OrdenCompra[]> {
    return this.ordenesOrdenadas().map((o) => ({ ...o, lineas: o.lineas.map((l) => ({ ...l })) }));
  }

  async listarProveedores() {
    this.exigirRol(['COMPRAS', 'ADMIN'], 'GET /proveedores');
    return this.estado.proveedores.map((p: any) => ({ ...p, contacto: null, telefono: null, email: null, plazoEntregaDias: null, loteMinimo: null, condiciones: null, activo: true, creadoEn: new Date().toISOString() }));
  }
  async crearProveedor(_input: unknown): Promise<any> { throw new Error('No disponible en demostración.'); }
  async actualizarProveedor(_id: number, _input: unknown): Promise<any> { throw new Error('No disponible en demostración.'); }
  async listarCategorias(): Promise<any[]> { return [{ id: 1, nombre: 'Cemento y aglomerantes', descripcion: null }, { id: 2, nombre: 'Acero y fierro', descripcion: null }]; }
  async crearCategoria(_input: any): Promise<any> { throw new Error('No disponible en demostración.'); }
  async actualizarCategoria(_id: number, _input: any): Promise<any> { throw new Error('No disponible en demostración.'); }
  async listarProductos(): Promise<any[]> { return (this.estado.productos ?? []).map((p: any, i: number) => ({ id: i + 1, sku: p.sku, nombre: p.nombre, idCategoria: 1, categoria: p.categoria ?? 'General', idUnidad: 1, unidadCodigo: p.unidad ?? 'UND', unidad: p.unidad ?? 'Unidad', factorConversion: 1, activo: true, creadoEn: new Date().toISOString() })); }
  async crearProducto(_input: any): Promise<any> { throw new Error('No disponible en demostración.'); }
  async actualizarProducto(_id: number, _input: any): Promise<any> { throw new Error('No disponible en demostración.'); }
  async listarUnidades(): Promise<any[]> { return [{ id: 1, codigo: 'UND', nombre: 'Unidad' }, { id: 2, codigo: 'KG', nombre: 'Kilogramo' }]; }
  async listarUbicaciones(): Promise<any[]> { return [{ id: 1, codigo: 'ALM-PRINCIPAL', nombre: 'Almacén principal', tipo: 'BODEGA', activo: true }]; }
  async crearUbicacion(_input: any): Promise<any> { throw new Error('No disponible en demostración.'); }
  async actualizarUbicacion(_id: number, _input: any): Promise<any> { throw new Error('No disponible en demostración.'); }
  async listarUsuarios(): Promise<any[]> { return []; }
  async crearUsuario(_input: any): Promise<any> { throw new Error('No disponible en demostración.'); }
  async actualizarUsuario(_id: number, _input: any): Promise<any> { throw new Error('No disponible en demostración.'); }

  async emitirOrdenCompra(input: NuevaOrdenCompraInput): Promise<OrdenCompra> {
    this.exigirRol(['COMPRAS', 'ADMIN'], 'POST /ordenes-compra');
    const data = (input ?? {}) as Partial<NuevaOrdenCompraInput>;
    if (!esNumero(data.idProveedor) || !Number.isInteger(data.idProveedor) || data.idProveedor <= 0) {
      datosInvalidos('idProveedor', 'Debe seleccionar un proveedor.');
    }
    const observacion = validarTextoOpcional(data.observacion, 'observacion', 500);
    const idMov =
      data.idMov === undefined || data.idMov === null || data.idMov === ''
        ? undefined
        : validarIdMovimiento(data.idMov);
    if (!Array.isArray(data.lineas) || data.lineas.length === 0) {
      datosInvalidos('lineas', 'La orden debe tener al menos una línea.');
    }
    if (data.lineas.length > 30) datosInvalidos('lineas', 'La orden admite como máximo 30 líneas.');

    const lineas = data.lineas.map((l, i) => {
      const sku = validarSku((l as { sku?: unknown })?.sku, `lineas.${i}.sku`);
      const cantidad = validarCantidadPositiva((l as { cantidad?: unknown })?.cantidad, `lineas.${i}.cantidad`);
      const precio = (l as { precioUnitario?: unknown })?.precioUnitario;
      if (!esNumero(precio)) datosInvalidos(`lineas.${i}.precioUnitario`, 'Debe indicar el precio unitario.');
      if (precio < 0) datosInvalidos(`lineas.${i}.precioUnitario`, 'El precio unitario no puede ser negativo.');
      if (precio > MAX_NUM) datosInvalidos(`lineas.${i}.precioUnitario`, 'El precio excede el máximo permitido.');
      if (!tresDecimales(precio)) datosInvalidos(`lineas.${i}.precioUnitario`, 'El precio admite como máximo 3 decimales.');
      return { sku, cantidad, precioUnitario: r3(precio) };
    });

    const conteo = new Map<string, number>();
    for (const l of lineas) conteo.set(l.sku, (conteo.get(l.sku) ?? 0) + 1);
    const duplicados = [...conteo.entries()].filter(([, n]) => n > 1).map(([sku]) => sku);
    if (duplicados.length > 0) {
      throw new ErrorApi(
        'LINEAS_DUPLICADAS',
        `Un producto no puede repetirse en la misma orden: ${duplicados.join(', ')}.`,
        422,
        { skusDuplicados: duplicados },
      );
    }

    const proveedor = this.estado.proveedores.find((p) => p.id === data.idProveedor);
    if (!proveedor) {
      throw new ErrorApi('PROVEEDOR_NO_ENCONTRADO', 'El proveedor seleccionado no existe o está inactivo.', 422);
    }
    const inexistentes = lineas.filter((l) => !this.producto(l.sku)).map((l) => l.sku);
    if (inexistentes.length > 0) {
      throw new ErrorApi('PRODUCTO_NO_ENCONTRADO', `No se encontraron los productos: ${inexistentes.join(', ')}.`, 422, {
        skusInexistentes: inexistentes,
      });
    }

    if (idMov) {
      const existente = this.estado.ordenes.find((o) => o.idMovOrigen === idMov);
      if (existente) {
        const misma =
          existente.idProveedor === data.idProveedor &&
          existente.observacion === (observacion ?? null) &&
          existente.lineas.length === lineas.length &&
          existente.lineas.every((linea, i) => {
            const solicitada = lineas[i]!;
            return (
              linea.sku === solicitada.sku &&
              igual(linea.cantidadOrdenada, solicitada.cantidad) &&
              igual(linea.precioUnitario, solicitada.precioUnitario)
            );
          });
        if (!misma) {
          throw new ErrorApi(
            'ID_MOVIMIENTO_CONFLICTO',
            `El identificador ${idMov} ya fue utilizado para emitir otra orden de compra con datos distintos.`,
            409,
            { idMov, idOc: existente.idOc },
          );
        }
        return { ...existente, lineas: existente.lineas.map((l) => ({ ...l })), replay: true };
      }
    }

    const anio = new Date().getUTCFullYear();
    const prefijo = `OC-${anio}-`;
    let maximo = 0;
    for (const o of this.estado.ordenes) {
      if (o.idOc.startsWith(prefijo)) {
        const n = Number(o.idOc.slice(prefijo.length));
        if (Number.isInteger(n) && n > maximo) maximo = n;
      }
    }
    const idOc = `${prefijo}${String(maximo + 1).padStart(4, '0')}`;
    const nueva: OrdenCompra = {
      idOc,
      idProveedor: proveedor.id,
      proveedor: proveedor.razonSocial,
      ubicacion: DEMO_UBICACION.nombre,
      estado: 'EMITIDA',
      emitidaEn: this.ahora(),
      emitidaPor: this.actor.nombre,
      observacion: observacion ?? null,
      idMovOrigen: idMov ?? null,
      lineas: lineas.map((l, i) => {
        const p = this.producto(l.sku)!;
        return {
          numLinea: i + 1,
          sku: l.sku,
          producto: p.nombre,
          unidad: p.unidad,
          cantidadOrdenada: l.cantidad,
          cantidadRecibida: 0,
          cantidadPendiente: l.cantidad,
          precioUnitario: l.precioUnitario,
        };
      }),
    };
    this.estado.ordenes.push(nueva);
    this.registrarEvento({
      tipo: 'ORDEN_COMPRA_EMITIDA',
      entidad: 'ORDEN_COMPRA',
      entidadId: idOc,
      resumen: `Orden de compra ${idOc} emitida a ${proveedor.razonSocial} por ${nueva.lineas.length} línea(s).`,
      detalle: {
        idOc,
        proveedor: proveedor.razonSocial,
        ubicacion: DEMO_UBICACION.nombre,
        lineas: lineas.map((l, i) => ({ numLinea: i + 1, sku: l.sku, cantidad: l.cantidad, precioUnitario: l.precioUnitario })),
        observacion: nueva.observacion,
        idMovOrigen: idMov ?? null,
      },
    });
    return { ...nueva, lineas: nueva.lineas.map((l) => ({ ...l })) };
  }

  /* ───────────────────────── Recepciones y salidas ───────────────────────── */

  async registrarRecepcion(input: RecepcionInput): Promise<MovimientoResultado> {
    this.exigirRol(['ALMACEN', 'ADMIN'], 'POST /recepciones');
    const data = (input ?? {}) as Partial<RecepcionInput>;
    const idMov = validarIdMovimiento(data.idMov);
    if (typeof data.idOc !== 'string' || !data.idOc.trim()) datosInvalidos('idOc', 'Debe indicar la orden de compra.');
    const idOc = data.idOc.trim().toUpperCase();
    if (!/^OC-[0-9]{4}-[0-9]{4,6}$/.test(idOc)) {
      datosInvalidos('idOc', 'La orden de compra debe tener el formato OC-AAAA-NNNN.');
    }
    if (!esNumero(data.numLinea) || !Number.isInteger(data.numLinea) || data.numLinea < 1 || data.numLinea > 32767) {
      datosInvalidos('numLinea', 'Debe indicar el número de línea.');
    }
    const numLinea = data.numLinea;
    const cantidad = validarCantidadPositiva(data.cantidad, 'cantidad');
    const observacion = validarTextoOpcional(data.observacion, 'observacion', 300);

    let resultado: MovimientoResultado;
    try {
      resultado = this.ejecutarRecepcion({ idMov, idOc, numLinea, cantidad, observacion });
    } catch (error) {
      if (esErrorApi(error)) {
        this.registrarEvento({
          tipo: 'RECEPCION_RECHAZADA',
          entidad: 'ORDEN_COMPRA',
          entidadId: idOc,
          resultado: 'RECHAZADO',
          codigoError: error.codigo,
          resumen: `Recepción ${idMov} rechazada: ${error.message}`,
          idMov,
          detalle: { idOc, numLinea, cantidad, codigo: error.codigo, motivo: error.message },
        });
      }
      throw error;
    }
    this.verificarPerdidaSimulada();
    return resultado;
  }

  private ejecutarRecepcion(dto: {
    idMov: string;
    idOc: string;
    numLinea: number;
    cantidad: number;
    observacion?: string;
  }): MovimientoResultado {
    const existente = this.estado.movimientos.find((m) => m.idMov === dto.idMov);
    if (existente) {
      const misma =
        existente.tipo === 'RECEPCION' &&
        existente.idOc === dto.idOc &&
        existente.numLinea === dto.numLinea &&
        igual(existente.cantidad, dto.cantidad);
      if (!misma) {
        throw new ErrorApi(
          'ID_MOVIMIENTO_CONFLICTO',
          `El identificador ${dto.idMov} ya fue utilizado por otra operación. Use un identificador distinto.`,
          409,
          { idMov: dto.idMov },
        );
      }
      this.registrarEvento({
        tipo: 'RECEPCION_REPLAY',
        entidad: 'MOVIMIENTO',
        entidadId: dto.idMov,
        resumen: `Reintento de recepción ${dto.idMov}: ya estaba registrada; se devolvió el resultado sin duplicar el ingreso.`,
        idMov: dto.idMov,
        detalle: { idOc: dto.idOc, numLinea: dto.numLinea, cantidad: dto.cantidad },
      });
      return this.resultadoDesdeMovimiento(existente, { replay: true });
    }

    const orden = this.estado.ordenes.find((o) => o.idOc === dto.idOc);
    if (!orden) throw new ErrorApi('ORDEN_NO_ENCONTRADA', `No se encontró la orden de compra ${dto.idOc}.`, 404);
    if (orden.estado === 'CERRADA') {
      throw new ErrorApi(
        'ORDEN_CERRADA',
        `La orden de compra ${dto.idOc} ya fue recibida en su totalidad y está cerrada.`,
        422,
      );
    }
    const linea = orden.lineas.find((l) => l.numLinea === dto.numLinea);
    if (!linea) {
      throw new ErrorApi('LINEA_NO_ENCONTRADA', `La orden de compra ${dto.idOc} no tiene la línea ${dto.numLinea}.`, 404);
    }
    const pendiente = linea.cantidadPendiente;
    if (dto.cantidad > pendiente + EPS) {
      throw new ErrorApi(
        'CANTIDAD_EXCEDE_PENDIENTE',
        `La cantidad recibida (${formatearCantidad(dto.cantidad)} u.) supera el saldo pendiente de la línea (${formatearCantidad(pendiente)} u.).`,
        422,
        { idOc: dto.idOc, numLinea: dto.numLinea, cantidadSolicitada: dto.cantidad, cantidadPendiente: pendiente },
      );
    }

    const producto = this.producto(linea.sku)!;
    const saldo = (this.estado.saldos[linea.sku] ??= { saldoLogico: 0, enRevision: 0, reservado: 0 });
    const saldoAnterior = saldo.saldoLogico;
    const saldoPosterior = r3(saldoAnterior + dto.cantidad);
    saldo.saldoLogico = saldoPosterior;

    linea.cantidadRecibida = r3(linea.cantidadRecibida + dto.cantidad);
    linea.cantidadPendiente = r3(Math.max(0, linea.cantidadOrdenada - linea.cantidadRecibida));

    const quedanAbiertas = orden.lineas.some((l) => l.cantidadPendiente > EPS);
    const nuevoEstado: EstadoOrdenCompra = quedanAbiertas ? 'PARCIAL' : 'CERRADA';
    if (!TRANSICIONES[orden.estado].includes(nuevoEstado)) {
      throw new ErrorApi('TRANSICION_INVALIDA', `No es posible pasar la orden de ${orden.estado} a ${nuevoEstado}.`, 409);
    }
    orden.estado = nuevoEstado;

    const motivo = dto.observacion ? `Recepción de compra · ${dto.observacion}` : 'Recepción de compra';
    const movimiento: DemoMovimiento = {
      idMov: dto.idMov,
      fecha: this.ahora(),
      tipo: 'RECEPCION',
      sku: linea.sku,
      producto: producto.nombre,
      unidad: producto.unidad,
      ubicacion: DEMO_UBICACION.nombre,
      cantidad: dto.cantidad,
      saldoAnterior,
      saldoPosterior,
      motivo: motivo.slice(0, 300),
      idOc: orden.idOc,
      numLinea: dto.numLinea,
      registradoPor: this.actor.id,
      costoUnitario: linea.precioUnitario,
      idDiscrepancia: null,
      idMovReferencia: null,
    };
    this.estado.movimientos.push(movimiento);

    const alertas = this.evaluarAlertas(linea.sku, dto.idMov);
    this.registrarEvento({
      tipo: 'RECEPCION_CONFIRMADA',
      entidad: 'MOVIMIENTO',
      entidadId: dto.idMov,
      resumen: `Recepción ${dto.idMov} confirmada: ${formatearCantidad(dto.cantidad)} u. de ${linea.sku} en ${dto.idOc} línea ${dto.numLinea} (saldo ${formatearCantidad(saldoAnterior)} → ${formatearCantidad(saldoPosterior)}; orden ${ETIQUETA_ESTADO_OC[nuevoEstado].toLowerCase()}).`,
      idMov: dto.idMov,
      detalle: {
        idOc: dto.idOc,
        numLinea: dto.numLinea,
        sku: linea.sku,
        cantidad: dto.cantidad,
        saldoAnterior,
        saldoPosterior,
        costoUnitario: linea.precioUnitario,
        estadoOrdenCompra: nuevoEstado,
        pendienteLinea: linea.cantidadPendiente,
        alertasResueltas: alertas.resueltas,
        alertasActivadas: alertas.activadas,
        observacion: dto.observacion ?? null,
      },
    });
    return this.resultadoDesdeMovimiento(movimiento);
  }

  async registrarSalida(input: SalidaInput): Promise<MovimientoResultado> {
    this.exigirRol(['ALMACEN', 'ADMIN'], 'POST /salidas');
    const data = (input ?? {}) as Partial<SalidaInput>;
    const idMov = validarIdMovimiento(data.idMov);
    const sku = validarSku(data.sku, 'sku');
    const cantidad = validarCantidadPositiva(data.cantidad, 'cantidad');
    const motivo = validarTextoOpcional(data.motivo, 'motivo', 300);

    let resultado: MovimientoResultado;
    try {
      resultado = this.ejecutarSalida({ idMov, sku, cantidad, motivo });
    } catch (error) {
      if (esErrorApi(error)) {
        this.registrarEvento({
          tipo: 'SALIDA_RECHAZADA',
          entidad: 'PRODUCTO',
          entidadId: sku,
          resultado: 'RECHAZADO',
          codigoError: error.codigo,
          resumen: `Salida ${idMov} rechazada: ${error.message}`,
          idMov,
          detalle: { sku, cantidad, codigo: error.codigo, motivo: error.message },
        });
      }
      throw error;
    }
    this.verificarPerdidaSimulada();
    return resultado;
  }

  private ejecutarSalida(dto: { idMov: string; sku: string; cantidad: number; motivo?: string }): MovimientoResultado {
    const existente = this.estado.movimientos.find((m) => m.idMov === dto.idMov);
    if (existente) {
      const misma =
        existente.tipo === 'SALIDA' && existente.sku === dto.sku && igual(Math.abs(existente.cantidad), dto.cantidad);
      if (!misma) {
        throw new ErrorApi(
          'ID_MOVIMIENTO_CONFLICTO',
          `El identificador ${dto.idMov} ya fue utilizado por otra operación. Use un identificador distinto.`,
          409,
          { idMov: dto.idMov },
        );
      }
      this.registrarEvento({
        tipo: 'SALIDA_REPLAY',
        entidad: 'MOVIMIENTO',
        entidadId: dto.idMov,
        resumen: `Reintento de salida ${dto.idMov}: ya estaba registrada; se devolvió el resultado sin descontar stock nuevamente.`,
        idMov: dto.idMov,
        detalle: { sku: dto.sku, cantidad: dto.cantidad },
      });
      return this.resultadoDesdeMovimiento(existente, { replay: true });
    }

    const producto = this.producto(dto.sku);
    if (!producto) throw new ErrorApi('PRODUCTO_NO_ENCONTRADO', `No se encontró el producto ${dto.sku}.`, 404);
    const saldo = this.estado.saldos[dto.sku];
    const disponible = saldo ? r3(saldo.saldoLogico - saldo.enRevision) : 0;
    if (!saldo || dto.cantidad > disponible + EPS) {
      throw new ErrorApi(
        'STOCK_INSUFICIENTE',
        `No hay existencias disponibles para venta suficientes: se solicitó ${formatearCantidad(dto.cantidad)} u. y el disponible es ${formatearCantidad(disponible)} u.`,
        422,
        { sku: dto.sku, cantidadSolicitada: dto.cantidad, disponibleVenta: disponible },
      );
    }

    const logicoAnterior = saldo.saldoLogico;
    const logicoPosterior = r3(logicoAnterior - dto.cantidad);
    saldo.saldoLogico = logicoPosterior;

    const motivo = (dto.motivo || 'Salida por despacho').slice(0, 300);
    const movimiento: DemoMovimiento = {
      idMov: dto.idMov,
      fecha: this.ahora(),
      tipo: 'SALIDA',
      sku: dto.sku,
      producto: producto.nombre,
      unidad: producto.unidad,
      ubicacion: DEMO_UBICACION.nombre,
      cantidad: r3(-dto.cantidad),
      saldoAnterior: logicoAnterior,
      saldoPosterior: logicoPosterior,
      motivo,
      idOc: null,
      numLinea: null,
      registradoPor: this.actor.id,
      costoUnitario: null,
      idDiscrepancia: null,
      idMovReferencia: null,
    };
    this.estado.movimientos.push(movimiento);

    const alertas = this.evaluarAlertas(dto.sku, dto.idMov);
    this.registrarEvento({
      tipo: 'SALIDA_REGISTRADA',
      entidad: 'MOVIMIENTO',
      entidadId: dto.idMov,
      resumen: `Salida ${dto.idMov} registrada: ${formatearCantidad(dto.cantidad)} u. de ${dto.sku} (saldo ${formatearCantidad(logicoAnterior)} → ${formatearCantidad(logicoPosterior)}${alertas.activadas > 0 ? '; alerta de stock bajo activada' : ''}).`,
      idMov: dto.idMov,
      detalle: {
        sku: dto.sku,
        cantidad: dto.cantidad,
        saldoAnterior: logicoAnterior,
        saldoPosterior: logicoPosterior,
        motivo,
        alertasActivadas: alertas.activadas,
        alertasResueltas: alertas.resueltas,
      },
    });
    return this.resultadoDesdeMovimiento(movimiento);
  }

  private verificarPerdidaSimulada(): void {
    if (this.estado.simularPerdidaProxima) {
      this.estado.simularPerdidaProxima = false;
      throw new ErrorApi(
        'TIEMPO_AGOTADO',
        'La operación se registró correctamente, pero se perdió la respuesta por un tiempo de espera agotado. Use «Recuperar resultado» para confirmarla sin duplicar el movimiento.',
        504,
      );
    }
  }

  async recuperarMovimiento(idMov: string): Promise<MovimientoResultado> {
    const normalizado = String(idMov ?? '').trim().toUpperCase();
    const movimiento = this.estado.movimientos.find((m) => m.idMov === normalizado);
    if (!movimiento) {
      throw new ErrorApi(
        'MOVIMIENTO_NO_ENCONTRADO',
        `No se encontró una operación registrada con el identificador ${normalizado}.`,
        404,
      );
    }
    return this.resultadoDesdeMovimiento(movimiento, { recuperado: true });
  }

  async listarMovimientos(filtros: FiltrosMovimientos = {}): Promise<MovimientoKardex[]> {
    const limite = filtros.limite ?? 100;
    const sku = filtros.sku?.trim().toUpperCase();
    return this.estado.movimientos
      .filter((m) => (!sku || m.sku === sku) && (!filtros.tipo || m.tipo === filtros.tipo))
      .sort((a, b) => b.fecha.localeCompare(a.fecha) || b.idMov.localeCompare(a.idMov))
      .slice(0, limite)
      .map((m) => ({
        idMov: m.idMov,
        fecha: m.fecha,
        tipo: m.tipo,
        sku: m.sku,
        producto: m.producto,
        unidad: m.unidad,
        ubicacion: m.ubicacion,
        cantidad: m.cantidad,
        saldoAnterior: m.saldoAnterior,
        saldoPosterior: m.saldoPosterior,
        motivo: m.motivo,
        idOc: m.idOc,
        numLinea: m.numLinea,
      }));
  }

  /* ───────────────────────── Conteos y discrepancias ───────────────────────── */

  private mapearDiscrepancia(d: DemoDiscrepancia): Discrepancia {
    const producto = this.producto(d.sku)!;
    const saldo = this.estado.saldos[d.sku];
    return {
      id: d.id,
      sku: d.sku,
      producto: producto.nombre,
      unidad: producto.unidad,
      ubicacion: DEMO_UBICACION.nombre,
      cantidadLogica: d.cantidadLogica,
      cantidadFisica: d.cantidadFisica,
      diferencia: d.diferencia,
      cantidadEnRevision: d.cantidadEnRevision,
      estado: d.estado,
      motivo: d.motivo,
      detectadaPor: this.usuarioPorId(d.detectadaPor)?.nombre ?? 'Usuario',
      detectadaEn: d.detectadaEn,
      resueltaPor: d.resueltaPor ? (this.usuarioPorId(d.resueltaPor)?.nombre ?? null) : null,
      resueltaEn: d.resueltaEn,
      decision: d.decision,
      observacionResolucion: d.observacionResolucion,
      idMovAjuste: d.idMovAjuste,
      saldoLogicoActual: saldo?.saldoLogico ?? 0,
      disponibleVentaActual: saldo ? r3(saldo.saldoLogico - saldo.enRevision) : 0,
      enRevisionActual: saldo?.enRevision ?? 0,
    };
  }

  async registrarConteo(input: ConteoInput): Promise<Discrepancia> {
    this.exigirRol(['ALMACEN', 'ADMIN'], 'POST /conteos');
    const data = (input ?? {}) as Partial<ConteoInput>;
    const sku = validarSku(data.sku, 'sku');
    const fisica = validarCantidadNoNegativa(data.cantidadFisica, 'cantidadFisica');
    const observacion = validarTextoOpcional(data.observacion, 'observacion', 300);

    try {
      if (!this.producto(sku)) {
        throw new ErrorApi('PRODUCTO_NO_ENCONTRADO', `No se encontró el producto ${sku}.`, 404);
      }
      const saldo = this.estado.saldos[sku];
      if (!saldo) {
        throw new ErrorApi(
          'SIN_EXISTENCIAS',
          'El producto no tiene existencias registradas en la ubicación; no es posible registrar un conteo.',
          422,
        );
      }
      const abierta = this.estado.discrepancias.find((d) => d.sku === sku && d.estado === 'EN_REVISION');
      if (abierta) {
        throw new ErrorApi(
          'REVISION_ABIERTA',
          `Ya existe una revisión física abierta para ${sku}. Resuélvala antes de registrar un nuevo conteo.`,
          409,
          { idDiscrepancia: abierta.id },
        );
      }
      const logica = saldo.saldoLogico;
      const diferencia = r3(fisica - logica);
      if (Math.abs(diferencia) < EPS) {
        throw new ErrorApi(
          'SIN_DIFERENCIA',
          'El conteo físico coincide con el saldo del sistema; no hay diferencia que registrar.',
          422,
          { sku, saldoLogico: logica, cantidadFisica: fisica },
        );
      }
      const bloqueo = diferencia < 0 ? r3(Math.abs(diferencia)) : 0;
      if (bloqueo > 0 && r3(saldo.enRevision + bloqueo) > logica + EPS) {
        throw new ErrorApi(
          'REVISION_INVALIDA',
          'Las unidades en revisión superarían el saldo lógico del producto.',
          422,
        );
      }

      const id = this.estado.siguienteDiscrepanciaId++;
      const motivo =
        observacion ?? (diferencia < 0 ? 'Faltante detectado en conteo físico' : 'Sobrante detectado en conteo físico');
      const nueva: DemoDiscrepancia = {
        id,
        sku,
        cantidadLogica: logica,
        cantidadFisica: fisica,
        diferencia,
        cantidadEnRevision: bloqueo,
        estado: 'EN_REVISION',
        motivo,
        detectadaPor: this.actor.id,
        detectadaEn: this.ahora(),
        resueltaPor: null,
        resueltaEn: null,
        decision: null,
        observacionResolucion: null,
        idMovAjuste: null,
      };
      this.estado.discrepancias.push(nueva);
      if (bloqueo > 0) saldo.enRevision = r3(saldo.enRevision + bloqueo);

      this.registrarEvento({
        tipo: 'DISCREPANCIA_REGISTRADA',
        entidad: 'DISCREPANCIA',
        entidadId: String(id),
        resumen:
          diferencia < 0
            ? `Conteo físico de ${sku} con faltante de ${formatearCantidad(bloqueo)} u.: saldo ${formatearCantidad(logica)} u., conteo ${formatearCantidad(fisica)} u., ${formatearCantidad(bloqueo)} u. en revisión.`
            : `Conteo físico de ${sku} con sobrante de ${formatearCantidad(diferencia)} u.: saldo ${formatearCantidad(logica)} u., conteo ${formatearCantidad(fisica)} u.`,
        detalle: { idDiscrepancia: id, sku, cantidadLogica: logica, cantidadFisica: fisica, diferencia, cantidadEnRevision: bloqueo, motivo: observacion ?? null },
      });
      return this.mapearDiscrepancia(nueva);
    } catch (error) {
      if (esErrorApi(error)) {
        this.registrarEvento({
          tipo: 'DISCREPANCIA_RECHAZADA',
          entidad: 'PRODUCTO',
          entidadId: sku,
          resultado: 'RECHAZADO',
          codigoError: error.codigo,
          resumen: `Conteo físico de ${sku} rechazado: ${error.message}`,
          detalle: { sku, cantidadFisica: fisica, codigo: error.codigo, motivo: error.message },
        });
      }
      throw error;
    }
  }

  async listarDiscrepancias(): Promise<Discrepancia[]> {
    this.exigirRol(['ADMIN'], 'GET /auditoria/discrepancias');
    return [...this.estado.discrepancias]
      .sort((a, b) => {
        if (a.estado !== b.estado) return a.estado === 'EN_REVISION' ? -1 : 1;
        return b.detectadaEn.localeCompare(a.detectadaEn) || b.id - a.id;
      })
      .slice(0, 200)
      .map((d) => this.mapearDiscrepancia(d));
  }

  async resolverDiscrepancia(id: number, input: ResolucionDiscrepanciaInput): Promise<Discrepancia> {
    this.exigirRol(['ADMIN'], `POST /auditoria/discrepancias/${id}/resolver`);
    const data = (input ?? {}) as Partial<ResolucionDiscrepanciaInput>;
    const decision = data.decision;
    if (decision !== 'AJUSTAR' && decision !== 'MANTENER') {
      datosInvalidos('decision', 'La decisión debe ser AJUSTAR o MANTENER.');
    }
    if (typeof data.observacion !== 'string') datosInvalidos('observacion', 'Debe indicar una observación de resolución.');
    const observacion = data.observacion.trim();
    if (observacion.length < 5) datosInvalidos('observacion', 'La observación debe tener al menos 5 caracteres.');
    if (observacion.length > 500) datosInvalidos('observacion', 'La observación admite como máximo 500 caracteres.');
    if (!Number.isInteger(id) || id <= 0) datosInvalidos('id', 'El identificador no es válido.');

    try {
      const disc = this.estado.discrepancias.find((d) => d.id === id);
      if (!disc) {
        throw new ErrorApi('REVISION_NO_ENCONTRADA', `No se encontró la revisión física n.º ${id}.`, 404);
      }
      if (disc.estado !== 'EN_REVISION') {
        throw new ErrorApi('REVISION_YA_RESUELTA', 'Esta revisión física ya fue resuelta.', 409);
      }
      const saldo = this.estado.saldos[disc.sku];
      if (!saldo) throw new ErrorApi('ERROR_INTERNO', 'No se encontró el saldo asociado a la revisión.', 500);

      const logicoAnterior = saldo.saldoLogico;
      const enRevisionAnterior = saldo.enRevision;
      const cantidadLiberada = disc.cantidadEnRevision;
      const nuevaEnRevision = r3(enRevisionAnterior - cantidadLiberada);
      if (nuevaEnRevision < -EPS) {
        throw new ErrorApi(
          'REVISION_INCONSISTENTE',
          'Las unidades en revisión del saldo no coinciden con la revisión física abierta.',
          422,
        );
      }

      let logicoPosterior = logicoAnterior;
      let idMovAjuste: string | null = null;
      let resumen: string;
      const producto = this.producto(disc.sku)!;

      if (decision === 'AJUSTAR') {
        const ajuste = disc.diferencia;
        logicoPosterior = r3(logicoAnterior + ajuste);
        if (logicoPosterior < -EPS || logicoPosterior < nuevaEnRevision - EPS) {
          throw new ErrorApi(
            'AJUSTE_INVALIDO',
            'El ajuste dejaría el saldo lógico por debajo de las unidades en revisión o en negativo.',
            422,
            { saldoLogicoActual: logicoAnterior, ajuste, enRevisionRestante: Math.max(0, nuevaEnRevision) },
          );
        }
        idMovAjuste = `AJU-${nuevoUuid()}`;
        const tipo: TipoMovimiento = ajuste > 0 ? 'AJUSTE_POSITIVO' : 'AJUSTE_NEGATIVO';
        const movimiento: DemoMovimiento = {
          idMov: idMovAjuste,
          fecha: this.ahora(),
          tipo,
          sku: disc.sku,
          producto: producto.nombre,
          unidad: producto.unidad,
          ubicacion: DEMO_UBICACION.nombre,
          cantidad: ajuste,
          saldoAnterior: logicoAnterior,
          saldoPosterior: logicoPosterior,
          motivo: 'Ajuste por conteo físico',
          idOc: null,
          numLinea: null,
          registradoPor: this.actor.id,
          costoUnitario: null,
          idDiscrepancia: disc.id,
          idMovReferencia: null,
        };
        this.estado.movimientos.push(movimiento);
        resumen = `Diferencia de ${disc.sku} resuelta con ajuste de ${formatearCantidad(ajuste)} u. (saldo ${formatearCantidad(logicoAnterior)} → ${formatearCantidad(logicoPosterior)}); se liberaron ${formatearCantidad(cantidadLiberada)} u. en revisión.`;
      } else {
        resumen = `Diferencia de ${disc.sku} resuelta sin ajuste de saldo; se liberaron ${formatearCantidad(cantidadLiberada)} u. en revisión.`;
      }

      saldo.saldoLogico = logicoPosterior;
      saldo.enRevision = Math.max(0, nuevaEnRevision);
      disc.estado = 'RESUELTA';
      disc.resueltaPor = this.actor.id;
      disc.resueltaEn = this.ahora();
      disc.decision = decision as DecisionDiscrepancia;
      disc.observacionResolucion = observacion;
      disc.idMovAjuste = idMovAjuste;

      let alertas = { resueltas: 0, activadas: 0 };
      const umbral = this.estado.parametros[disc.sku]?.umbralCritico ?? null;
      if (umbral !== null && (!igual(logicoPosterior, logicoAnterior) || cantidadLiberada > 0)) {
        alertas = this.evaluarAlertas(disc.sku, idMovAjuste);
      }

      this.registrarEvento({
        tipo: 'DISCREPANCIA_RESUELTA',
        entidad: 'DISCREPANCIA',
        entidadId: String(disc.id),
        resumen,
        idMov: idMovAjuste,
        detalle: {
          idDiscrepancia: disc.id,
          sku: disc.sku,
          decision,
          diferencia: disc.diferencia,
          saldoAnterior: logicoAnterior,
          saldoPosterior: logicoPosterior,
          cantidadEnRevisionLiberada: cantidadLiberada,
          enRevisionRestante: saldo.enRevision,
          idMovAjuste,
          observacion,
          alertasResueltas: alertas.resueltas,
          alertasActivadas: alertas.activadas,
        },
      });
      return this.mapearDiscrepancia(disc);
    } catch (error) {
      if (esErrorApi(error)) {
        this.registrarEvento({
          tipo: 'DISCREPANCIA_RECHAZADA',
          entidad: 'DISCREPANCIA',
          entidadId: String(id),
          resultado: 'RECHAZADO',
          codigoError: error.codigo,
          resumen: `Resolución de la revisión n.º ${id} rechazada: ${error.message}`,
          detalle: { idDiscrepancia: id, decision, codigo: error.codigo, motivo: error.message },
        });
      }
      throw error;
    }
  }

  /* ───────────────────────── Reposición ───────────────────────── */

  private construirReposicion(): ReposicionProducto[] {
    const skus = new Set<string>();
    for (const sku of Object.keys(this.estado.saldos)) skus.add(sku);
    for (const [sku, p] of Object.entries(this.estado.parametros)) if (p !== null) skus.add(sku);
    for (const o of this.estado.ordenes) for (const l of o.lineas) skus.add(l.sku);

    const items: ReposicionProducto[] = [];
    for (const sku of skus) {
      const producto = this.producto(sku);
      if (!producto) continue;
      const saldo = this.estado.saldos[sku];
      const posicion = {
        disponibleVenta: saldo ? r3(saldo.saldoLogico - saldo.enRevision) : 0,
        enTransito: this.enTransito(sku),
        reservado: saldo?.reservado ?? 0,
      };
      const parametros = this.estado.parametros[sku] ?? null;
      const calculo = calcularReposicion({
        ...posicion,
        demandaDiaria: parametros?.demandaDiaria ?? null,
        plazoEntregaDias: parametros?.plazoEntregaDias ?? null,
        stockSeguridad: parametros?.stockSeguridad ?? null,
        coberturaAdicionalDias: parametros?.coberturaAdicionalDias ?? null,
        umbralCritico: parametros?.umbralCritico ?? null,
        loteMinimo: parametros?.loteMinimo ?? null,
        multiplo: parametros?.multiplo ?? null,
      });
      items.push({
        sku,
        nombre: producto.nombre,
        unidad: producto.unidad,
        posicion,
        parametros: parametros ? { ...parametros } : null,
        calculo,
        alertaStockBajo: this.alertaActiva(sku),
      });
    }

    const rango = (item: ReposicionProducto): number => {
      if (item.calculo.estado === 'CALCULADO' && item.calculo.resultado?.sugerencia === 'SUGERIR_COMPRA') {
        return item.calculo.resultado.prioridad === 'CRITICA' ? 0 : 1;
      }
      return item.calculo.estado === 'DATOS_INCOMPLETOS' ? 2 : 3;
    };
    return items.sort((a, b) => rango(a) - rango(b) || a.sku.localeCompare(b.sku));
  }

  async listarReposicion(): Promise<ReposicionProducto[]> {
    return this.construirReposicion();
  }

  async calcularReposicion(input: CalculoReposicionInput): Promise<CalculoReposicion> {
    const data = (input ?? {}) as Partial<CalculoReposicionInput>;
    const disponibleVenta = validarCantidadNoNegativa(data.disponibleVenta, 'disponibleVenta');
    const enTransito = validarCantidadNoNegativa(data.enTransito, 'enTransito');
    const reservado = validarCantidadNoNegativa(data.reservado, 'reservado');

    const opcionalPositivo = (campo: keyof CalculoReposicionInput): number | null => {
      const v = data[campo];
      if (v === undefined || v === null) return null;
      if (!esNumero(v)) datosInvalidos(campo, 'Debe indicar un número.');
      if (v <= 0) datosInvalidos(campo, 'Debe ser mayor que cero.');
      if (v > MAX_NUM) datosInvalidos(campo, 'El valor excede el máximo permitido.');
      return v;
    };
    const opcionalNoNegativo = (campo: keyof CalculoReposicionInput): number | null => {
      const v = data[campo];
      if (v === undefined || v === null) return null;
      return validarCantidadNoNegativa(v, campo);
    };

    return calcularReposicion({
      disponibleVenta,
      enTransito,
      reservado,
      demandaDiaria: opcionalPositivo('demandaDiaria'),
      plazoEntregaDias: opcionalPositivo('plazoEntregaDias'),
      stockSeguridad: opcionalNoNegativo('stockSeguridad'),
      coberturaAdicionalDias: opcionalNoNegativo('coberturaAdicionalDias'),
      umbralCritico: opcionalNoNegativo('umbralCritico'),
      loteMinimo: opcionalNoNegativo('loteMinimo'),
      multiplo: opcionalPositivo('multiplo'),
    });
  }

  async guardarParametros(skuParam: string, parametros: ParametrosReposicion): Promise<ReposicionProducto> {
    this.exigirRol(['COMPRAS', 'ADMIN'], `PUT /reposicion/parametros/${skuParam}`);
    const sku = validarSku(skuParam, 'sku');
    const data = (parametros ?? {}) as Partial<ParametrosReposicion>;
    const limpios: ParametrosReposicion = {
      demandaDiaria: validarNumeroPositivo(data.demandaDiaria, 'demandaDiaria'),
      plazoEntregaDias: validarNumeroPositivo(data.plazoEntregaDias, 'plazoEntregaDias'),
      stockSeguridad: validarCantidadNoNegativa(data.stockSeguridad, 'stockSeguridad'),
      coberturaAdicionalDias: validarCantidadNoNegativa(data.coberturaAdicionalDias, 'coberturaAdicionalDias'),
      umbralCritico: validarCantidadNoNegativa(data.umbralCritico, 'umbralCritico'),
      loteMinimo: validarCantidadNoNegativa(data.loteMinimo, 'loteMinimo'),
      multiplo: validarNumeroPositivo(data.multiplo, 'multiplo'),
    };
    const producto = this.producto(sku);
    if (!producto) throw new ErrorApi('PRODUCTO_NO_ENCONTRADO', `No se encontró el producto ${sku}.`, 404);

    this.estado.parametros[sku] = limpios;
    this.registrarEvento({
      tipo: 'PARAMETROS_REPOSICION_ACTUALIZADOS',
      entidad: 'PRODUCTO',
      entidadId: sku,
      resumen: `Parámetros de reposición de ${sku} actualizados: demanda diaria ${formatearCantidad(limpios.demandaDiaria)}, plazo de entrega ${formatearCantidad(limpios.plazoEntregaDias)} días, stock de seguridad ${formatearCantidad(limpios.stockSeguridad)}, cobertura adicional ${formatearCantidad(limpios.coberturaAdicionalDias)} días, umbral crítico ${formatearCantidad(limpios.umbralCritico)}, lote mínimo ${formatearCantidad(limpios.loteMinimo)}, múltiplo ${formatearCantidad(limpios.multiplo)}.`,
      detalle: { sku, ...limpios },
    });
    const actualizado = this.construirReposicion().find((i) => i.sku === sku);
    if (!actualizado) throw new ErrorApi('ERROR_INTERNO', 'No se pudo recalcular la reposición del producto.', 500);
    return actualizado;
  }

  /* ───────────────────────── Asistente ───────────────────────── */

  async consultarAsistente(pregunta: string): Promise<RespuestaAsistente> {
    if (typeof pregunta !== 'string') datosInvalidos('pregunta', 'Escriba su consulta.');
    const limpia = pregunta.trim();
    if (limpia.length < 2) datosInvalidos('pregunta', 'Escriba una consulta de al menos 2 caracteres.');
    if (limpia.length > 500) datosInvalidos('pregunta', 'La consulta admite como máximo 500 caracteres.');
    return responderConsulta(limpia, {
      existencias: this.construirExistencias(),
      ordenes: this.ordenesOrdenadas(),
      reposicion: this.construirReposicion(),
    });
  }

  /* ───────────────────────── Auditoría ───────────────────────── */

  async listarEventos(filtros: FiltrosEventos = {}): Promise<EventoAuditoria[]> {
    this.exigirRol(['ADMIN'], 'GET /auditoria/eventos');
    const limite = filtros.limite ?? 100;
    return this.estado.eventos
      .filter((e) => (!filtros.resultado || e.resultado === filtros.resultado) && (!filtros.tipo || e.tipo === filtros.tipo))
      .sort((a, b) => b.fecha.localeCompare(a.fecha) || b.id - a.id)
      .slice(0, limite)
      .map((e) => ({ ...e, detalle: e.detalle ? { ...e.detalle } : null }));
  }

  async listarAjustes(limite = 100): Promise<AjusteAuditoria[]> {
    this.exigirRol(['ADMIN'], 'GET /auditoria/ajustes');
    return this.estado.movimientos
      .filter((m) => m.tipo === 'AJUSTE_POSITIVO' || m.tipo === 'AJUSTE_NEGATIVO')
      .sort((a, b) => b.fecha.localeCompare(a.fecha) || b.idMov.localeCompare(a.idMov))
      .slice(0, limite)
      .map((m) => ({
        idMov: m.idMov,
        fecha: m.fecha,
        tipo: m.tipo,
        sku: m.sku,
        producto: m.producto,
        unidad: m.unidad,
        ubicacion: m.ubicacion,
        cantidad: m.cantidad,
        saldoAnterior: m.saldoAnterior,
        saldoPosterior: m.saldoPosterior,
        motivo: m.motivo,
        idOc: m.idOc,
        numLinea: m.numLinea,
        costoUnitario: m.costoUnitario,
        registradoPor: this.usuarioPorId(m.registradoPor)?.nombre ?? 'Usuario',
        idDiscrepancia: m.idDiscrepancia,
        idMovReferencia: m.idMovReferencia,
      }));
  }
}
