import type {
  AjusteAuditoria,
  CalculoReposicion,
  CalculoReposicionInput,
  Categoria,
  CategoriaInput,
  ConteoInput,
  CrearUsuarioInput,
  Discrepancia,
  ErrorApiCuerpo,
  EventoAuditoria,
  ExistenciasRespuesta,
  MovimientoKardex,
  MovimientoResultado,
  NuevaOrdenCompraInput,
  OrdenCompra,
  ParametrosReposicion,
  Producto,
  ProductoInput,
  ProveedorDetalle,
  RecepcionInput,
  ReposicionProducto,
  RespuestaAsistente,
  ResultadoEvento,
  ResolucionDiscrepanciaInput,
  SalidaInput,
  TipoMovimiento,
  Ubicacion,
  UbicacionInput,
  ActualizarUsuarioInput,
  UsuarioAdmin,
  UsuarioSesion,
} from '@construmax/domain';

/** Error normalizado de la API o del modo demostración. */
export class ErrorApi extends Error {
  readonly codigo: string;
  readonly status: number;
  readonly detalles?: unknown;

  constructor(codigo: string, mensaje: string, status: number, detalles?: unknown) {
    super(mensaje);
    this.name = 'ErrorApi';
    this.codigo = codigo;
    this.status = status;
    this.detalles = detalles;
  }
}

export function esErrorApi(error: unknown): error is ErrorApi {
  return error instanceof ErrorApi || (error instanceof Error && error.name === 'ErrorApi');
}

export function mensajeDeError(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return 'Ocurrió un error inesperado. Intente nuevamente.';
}

export interface FiltrosMovimientos {
  limite?: number;
  sku?: string;
  tipo?: TipoMovimiento;
}

export interface FiltrosEventos {
  limite?: number;
  resultado?: ResultadoEvento;
  tipo?: string;
}

/**
 * Contrato único que consumen las vistas. Lo implementan el cliente HTTP real
 * (a través del proxy autenticado) y el cliente en memoria de /demo.
 */
export interface ConstrumaxClient {
  obtenerSesion(): Promise<{ usuario: UsuarioSesion }>;
  listarExistencias(q?: string): Promise<ExistenciasRespuesta>;
  listarOrdenesCompra(): Promise<OrdenCompra[]>;
  listarProveedores(): Promise<ProveedorDetalle[]>;
  crearProveedor(input: unknown): Promise<ProveedorDetalle>;
  actualizarProveedor(id: number, input: unknown): Promise<ProveedorDetalle>;
  listarCategorias(): Promise<Categoria[]>;
  crearCategoria(input: CategoriaInput): Promise<Categoria>;
  actualizarCategoria(id: number, input: CategoriaInput): Promise<Categoria>;
  listarProductos(): Promise<Producto[]>;
  crearProducto(input: ProductoInput): Promise<Producto>;
  actualizarProducto(id: number, input: ProductoInput): Promise<Producto>;
  listarUnidades(): Promise<{ id: number; codigo: string; nombre: string }[]>;
  listarUbicaciones(): Promise<Ubicacion[]>;
  crearUbicacion(input: UbicacionInput): Promise<Ubicacion>;
  actualizarUbicacion(id: number, input: UbicacionInput): Promise<Ubicacion>;
  listarUsuarios(): Promise<UsuarioAdmin[]>;
  crearUsuario(input: CrearUsuarioInput): Promise<UsuarioAdmin>;
  actualizarUsuario(id: number, input: ActualizarUsuarioInput): Promise<UsuarioAdmin>;
  emitirOrdenCompra(input: NuevaOrdenCompraInput): Promise<OrdenCompra>;
  registrarRecepcion(input: RecepcionInput): Promise<MovimientoResultado>;
  registrarSalida(input: SalidaInput): Promise<MovimientoResultado>;
  recuperarMovimiento(idMov: string): Promise<MovimientoResultado>;
  listarMovimientos(filtros?: FiltrosMovimientos): Promise<MovimientoKardex[]>;
  registrarConteo(input: ConteoInput): Promise<Discrepancia>;
  listarReposicion(): Promise<ReposicionProducto[]>;
  calcularReposicion(input: CalculoReposicionInput): Promise<CalculoReposicion>;
  guardarParametros(sku: string, parametros: ParametrosReposicion): Promise<ReposicionProducto>;
  consultarAsistente(pregunta: string): Promise<RespuestaAsistente>;
  listarDiscrepancias(): Promise<Discrepancia[]>;
  resolverDiscrepancia(id: number, input: ResolucionDiscrepanciaInput): Promise<Discrepancia>;
  listarEventos(filtros?: FiltrosEventos): Promise<EventoAuditoria[]>;
  listarAjustes(limite?: number): Promise<AjusteAuditoria[]>;
}

function construirQuery(params: Record<string, string | number | undefined | null>): string {
  const search = new URLSearchParams();
  for (const [clave, valor] of Object.entries(params)) {
    if (valor !== undefined && valor !== null && valor !== '') search.set(clave, String(valor));
  }
  const texto = search.toString();
  return texto ? `?${texto}` : '';
}

/** Cliente HTTP real: todas las llamadas pasan por /api/proxy (cookie httpOnly). */
export class HttpConstrumaxClient implements ConstrumaxClient {
  private async solicitar<T>(ruta: string, opciones: { method?: string; body?: unknown } = {}): Promise<T> {
    let respuesta: Response;
    try {
      respuesta = await fetch(`/api/proxy${ruta}`, {
        method: opciones.method ?? 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: {
          accept: 'application/json',
          ...(opciones.body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        body: opciones.body !== undefined ? JSON.stringify(opciones.body) : undefined,
      });
    } catch {
      throw new ErrorApi(
        'API_NO_DISPONIBLE',
        'No se pudo contactar con el servicio de CONSTRUMAX. Verifique su conexión e intente nuevamente.',
        0,
      );
    }

    const texto = await respuesta.text();
    let datos: unknown = null;
    try {
      datos = texto ? JSON.parse(texto) : null;
    } catch {
      datos = null;
    }

    if (!respuesta.ok) {
      const cuerpo = datos as Partial<ErrorApiCuerpo> | null;
      const codigo = cuerpo?.error?.codigo ?? 'ERROR_INTERNO';
      const mensaje = cuerpo?.error?.mensaje ?? 'No se pudo completar la operación. Intente nuevamente.';
      if (respuesta.status === 401 && typeof window !== 'undefined' && !window.location.pathname.startsWith('/login')) {
        const siguiente = `${window.location.pathname}${window.location.search}`;
        window.location.assign(`/login${siguiente && siguiente !== '/' ? `?next=${encodeURIComponent(siguiente)}` : ''}`);
      }
      throw new ErrorApi(codigo, mensaje, respuesta.status, cuerpo?.error?.detalles);
    }
    return datos as T;
  }

  obtenerSesion() {
    return this.solicitar<{ usuario: UsuarioSesion }>('/auth/me');
  }

  listarExistencias(q?: string) {
    return this.solicitar<ExistenciasRespuesta>(`/existencias${construirQuery({ q })}`);
  }

  listarOrdenesCompra() {
    return this.solicitar<OrdenCompra[]>('/ordenes-compra');
  }

  listarProveedores() {
    return this.solicitar<ProveedorDetalle[]>('/proveedores');
  }
  crearProveedor(input: unknown) { return this.solicitar<ProveedorDetalle>('/proveedores', { method: 'POST', body: input }); }
  actualizarProveedor(id: number, input: unknown) { return this.solicitar<ProveedorDetalle>(`/proveedores/${id}`, { method: 'PUT', body: input }); }
  listarCategorias() { return this.solicitar<Categoria[]>('/categorias'); }
  crearCategoria(input: CategoriaInput) { return this.solicitar<Categoria>('/categorias', { method: 'POST', body: input }); }
  actualizarCategoria(id: number, input: CategoriaInput) { return this.solicitar<Categoria>(`/categorias/${id}`, { method: 'PUT', body: input }); }
  listarProductos() { return this.solicitar<Producto[]>('/productos'); }
  crearProducto(input: ProductoInput) { return this.solicitar<Producto>('/productos', { method: 'POST', body: input }); }
  actualizarProducto(id: number, input: ProductoInput) { return this.solicitar<Producto>(`/productos/${id}`, { method: 'PUT', body: input }); }
  listarUnidades() { return this.solicitar<{ id: number; codigo: string; nombre: string }[]>('/unidades'); }
  listarUbicaciones() { return this.solicitar<Ubicacion[]>('/ubicaciones'); }
  crearUbicacion(input: UbicacionInput) { return this.solicitar<Ubicacion>('/ubicaciones', { method: 'POST', body: input }); }
  actualizarUbicacion(id: number, input: UbicacionInput) { return this.solicitar<Ubicacion>(`/ubicaciones/${id}`, { method: 'PUT', body: input }); }
  listarUsuarios() { return this.solicitar<UsuarioAdmin[]>('/admin/usuarios'); }
  crearUsuario(input: CrearUsuarioInput) { return this.solicitar<UsuarioAdmin>('/admin/usuarios', { method: 'POST', body: input }); }
  actualizarUsuario(id: number, input: ActualizarUsuarioInput) { return this.solicitar<UsuarioAdmin>(`/admin/usuarios/${id}`, { method: 'PUT', body: input }); }

  emitirOrdenCompra(input: NuevaOrdenCompraInput) {
    return this.solicitar<OrdenCompra>('/ordenes-compra', { method: 'POST', body: input });
  }

  registrarRecepcion(input: RecepcionInput) {
    return this.solicitar<MovimientoResultado>('/recepciones', { method: 'POST', body: input });
  }

  registrarSalida(input: SalidaInput) {
    return this.solicitar<MovimientoResultado>('/salidas', { method: 'POST', body: input });
  }

  recuperarMovimiento(idMov: string) {
    return this.solicitar<MovimientoResultado>(`/movimientos/${encodeURIComponent(idMov)}`);
  }

  listarMovimientos(filtros: FiltrosMovimientos = {}) {
    return this.solicitar<MovimientoKardex[]>(`/movimientos${construirQuery({ ...filtros })}`);
  }

  registrarConteo(input: ConteoInput) {
    return this.solicitar<Discrepancia>('/conteos', { method: 'POST', body: input });
  }

  listarReposicion() {
    return this.solicitar<ReposicionProducto[]>('/reposicion');
  }

  calcularReposicion(input: CalculoReposicionInput) {
    return this.solicitar<CalculoReposicion>('/reposicion/calcular', { method: 'POST', body: input });
  }

  guardarParametros(sku: string, parametros: ParametrosReposicion) {
    return this.solicitar<ReposicionProducto>(`/reposicion/parametros/${encodeURIComponent(sku)}`, {
      method: 'PUT',
      body: parametros,
    });
  }

  consultarAsistente(pregunta: string) {
    return this.solicitar<RespuestaAsistente>('/asistente/consulta', { method: 'POST', body: { pregunta } });
  }

  listarDiscrepancias() {
    return this.solicitar<Discrepancia[]>('/auditoria/discrepancias');
  }

  resolverDiscrepancia(id: number, input: ResolucionDiscrepanciaInput) {
    return this.solicitar<Discrepancia>(`/auditoria/discrepancias/${id}/resolver`, { method: 'POST', body: input });
  }

  listarEventos(filtros: FiltrosEventos = {}) {
    return this.solicitar<EventoAuditoria[]>(`/auditoria/eventos${construirQuery({ ...filtros })}`);
  }

  listarAjustes(limite?: number) {
    return this.solicitar<AjusteAuditoria[]>(`/auditoria/ajustes${construirQuery({ limite })}`);
  }
}
