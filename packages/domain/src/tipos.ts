import type { Rol } from './roles';

/* ───────────────────────────── Sesión ───────────────────────────── */

export interface UsuarioSesion {
  id: number;
  email: string;
  nombre: string;
  rol: Rol;
}

export interface LoginInput {
  email: string;
  password: string;
}

export interface LoginRespuesta {
  token: string;
  expiraEn: string;
  usuario: UsuarioSesion;
}

/* ─────────────────────────── Existencias ────────────────────────── */

export interface ExistenciaItem {
  sku: string;
  nombre: string;
  categoria: string;
  unidad: string;
  ubicacionId: number;
  ubicacion: string;
  saldoLogico: number;
  enRevision: number;
  disponibleVenta: number;
  reservado: number;
  enTransito: number;
  umbralCritico: number | null;
  alertaStockBajo: boolean;
  sinMovimientos: boolean;
  ultimoMovimientoEn: string | null;
}

export interface ExistenciasRespuesta {
  items: ExistenciaItem[];
  ubicacion: { id: number; codigo: string; nombre: string };
  actualizadoEn: string;
}

/* ───────────────────────── Órdenes de compra ────────────────────── */

export type EstadoOrdenCompra = 'EMITIDA' | 'PARCIAL' | 'CERRADA';

export interface LineaOrdenCompra {
  numLinea: number;
  sku: string;
  producto: string;
  unidad: string;
  cantidadOrdenada: number;
  cantidadRecibida: number;
  cantidadPendiente: number;
  precioUnitario: number;
}

export interface OrdenCompra {
  idOc: string;
  idProveedor: number;
  proveedor: string;
  ubicacion: string;
  estado: EstadoOrdenCompra;
  emitidaEn: string;
  emitidaPor: string;
  observacion: string | null;
  lineas: LineaOrdenCompra[];
  /** Identificador idempotente opcional con el que se emitió la orden. */
  idMovOrigen?: string | null;
  /** `true` cuando la respuesta corresponde a un reintento de emisión ya registrado. */
  replay?: boolean;
}

export interface Proveedor {
  id: number;
  ruc: string;
  razonSocial: string;
}

export interface NuevaOrdenCompraInput {
  /** Identificador idempotente opcional: reenviar la misma emisión devuelve la orden original. */
  idMov?: string;
  idProveedor: number;
  observacion?: string;
  lineas: Array<{ sku: string; cantidad: number; precioUnitario: number }>;
}

/* ─────────────────────── Recepciones y salidas ──────────────────── */

export type TipoMovimiento = 'RECEPCION' | 'SALIDA' | 'AJUSTE_POSITIVO' | 'AJUSTE_NEGATIVO';

export interface RecepcionInput {
  /** Identificador único de la operación. Reenviarlo nunca duplica el ingreso. */
  idMov: string;
  idOc: string;
  numLinea: number;
  cantidad: number;
  observacion?: string;
}

export interface SalidaInput {
  idMov: string;
  sku: string;
  cantidad: number;
  motivo?: string;
}

export interface MovimientoKardex {
  idMov: string;
  fecha: string;
  tipo: TipoMovimiento;
  sku: string;
  producto: string;
  unidad: string;
  ubicacion: string;
  cantidad: number;
  saldoAnterior: number;
  saldoPosterior: number;
  motivo: string | null;
  idOc: string | null;
  numLinea: number | null;
}

export interface MovimientoResultado {
  idMov: string;
  tipo: TipoMovimiento;
  idOc: string | null;
  numLinea: number | null;
  sku: string;
  producto: string;
  unidad: string;
  ubicacion: string;
  cantidad: number;
  saldoAnterior: number;
  saldoPosterior: number;
  disponibleVenta: number;
  motivo: string | null;
  estadoOrdenCompra: EstadoOrdenCompra | null;
  pendienteLinea: number | null;
  pendienteOrden: number | null;
  alertasResueltas: number;
  alertasActivadas: number;
  registradoEn: string;
  /** `true` cuando la respuesta proviene de una operación ya registrada con el mismo identificador. */
  replay?: boolean;
  /** `true` cuando se recuperó mediante la consulta de movimiento. */
  recuperado?: boolean;
}

/* ──────────────────────────── Discrepancias ─────────────────────── */

export type EstadoDiscrepancia = 'EN_REVISION' | 'RESUELTA';
export type DecisionDiscrepancia = 'AJUSTAR' | 'MANTENER';

export interface Discrepancia {
  id: number;
  sku: string;
  producto: string;
  unidad: string;
  ubicacion: string;
  cantidadLogica: number;
  cantidadFisica: number;
  diferencia: number;
  cantidadEnRevision: number;
  estado: EstadoDiscrepancia;
  motivo: string | null;
  detectadaPor: string;
  detectadaEn: string;
  resueltaPor: string | null;
  resueltaEn: string | null;
  decision: DecisionDiscrepancia | null;
  observacionResolucion: string | null;
  idMovAjuste: string | null;
  saldoLogicoActual: number;
  disponibleVentaActual: number;
  enRevisionActual: number;
}

export interface ConteoInput {
  sku: string;
  cantidadFisica: number;
  observacion?: string;
}

export interface ResolucionDiscrepanciaInput {
  decision: DecisionDiscrepancia;
  observacion: string;
}

/* ───────────────────────────── Reposición ───────────────────────── */

export interface ParametrosReposicion {
  demandaDiaria: number | null;
  plazoEntregaDias: number | null;
  stockSeguridad: number | null;
  coberturaAdicionalDias: number | null;
  umbralCritico: number | null;
  loteMinimo: number | null;
  multiplo: number | null;
}

export interface PosicionStock {
  disponibleVenta: number;
  enTransito: number;
  reservado: number;
}

export interface CalculoReposicionInput extends ParametrosReposicion, PosicionStock {}

export type CampoParametroReposicion = keyof ParametrosReposicion;

export interface DatoFaltante {
  campo: CampoParametroReposicion;
  etiqueta: string;
}

export type PrioridadReposicion = 'CRITICA' | 'ALTA' | 'NINGUNA';

export interface ResultadoCalculoReposicion {
  posicion: number;
  puntoPedido: number;
  nivelObjetivo: number;
  brecha: number;
  sugerencia: 'SUGERIR_COMPRA' | 'NO_REQUIERE_COMPRA';
  cantidadSugerida: number;
  prioridad: PrioridadReposicion;
}

export interface CalculoReposicion {
  estado: 'CALCULADO' | 'DATOS_INCOMPLETOS';
  faltantes: DatoFaltante[];
  mensaje?: string;
  resultado?: ResultadoCalculoReposicion;
  parametros?: ParametrosReposicion;
}

export interface ReposicionProducto {
  sku: string;
  nombre: string;
  unidad: string;
  posicion: PosicionStock;
  parametros: ParametrosReposicion | null;
  calculo: CalculoReposicion;
  alertaStockBajo: boolean;
}

/* ───────────────────────────── Asistente ────────────────────────── */

export interface RespuestaAsistente {
  respuesta: string;
  tipo: 'CONSULTA' | 'DATOS_NO_REGISTRADOS' | 'AYUDA';
  sugerencias: string[];
  /** Indica si la redacción final provino de la capa de IA opcional. */
  origen?: 'DETERMINISTA' | 'IA';
}

/* ───────────────────────────── Auditoría ────────────────────────── */

export type ResultadoEvento = 'OK' | 'RECHAZADO';

export interface EventoAuditoria {
  id: number;
  fecha: string;
  tipo: string;
  entidad: string;
  entidadId: string;
  actor: string | null;
  rol: Rol | null;
  resultado: ResultadoEvento;
  codigoError: string | null;
  resumen: string;
  idMov: string | null;
  detalle: Record<string, unknown> | null;
}

export interface AjusteAuditoria extends MovimientoKardex {
  costoUnitario: number | null;
  registradoPor: string;
  idDiscrepancia: number | null;
  idMovReferencia: string | null;
}

/* ───────────────────────── Errores de API ───────────────────────── */

export interface ErrorApiCuerpo {
  error: {
    codigo: string;
    mensaje: string;
    detalles?: unknown;
  };
}

/* ─────────────────────────── Administración de usuarios ─────────── */

export type EstadoUsuario = 'ACTIVO' | 'INACTIVO' | 'BLOQUEADO';

export interface UsuarioAdmin {
  id: number;
  email: string;
  nombre: string;
  rol: Rol;
  activo: boolean;
  bloqueado: boolean;
  debeCambiarPassword: boolean;
  creadoEn: string;
  actualizadoEn: string | null;
  ultimoAcceso: string | null;
}

export interface CrearUsuarioInput {
  email: string;
  nombre: string;
  rol: Rol;
  password: string;
  debeCambiarPassword?: boolean;
}

export interface ActualizarUsuarioInput {
  email?: string;
  nombre?: string;
  rol?: Rol;
  activo?: boolean;
  bloqueado?: boolean;
  debeCambiarPassword?: boolean;
  passwordNueva?: string;
}

/* ─────────────────────────────── Catálogos ──────────────────────── */

export interface Categoria {
  id: number;
  nombre: string;
  descripcion: string | null;
}

export interface CategoriaInput {
  nombre: string;
  descripcion?: string | null;
}

export interface UnidadMedida {
  id: number;
  codigo: string;
  nombre: string;
}

export interface ProveedorDetalle extends Proveedor {
  contacto: string | null;
  telefono: string | null;
  email: string | null;
  plazoEntregaDias: number | null;
  loteMinimo: number | null;
  condiciones: string | null;
  activo: boolean;
  creadoEn: string;
}

export interface ProveedorInput {
  ruc: string;
  razonSocial: string;
  contacto?: string | null;
  telefono?: string | null;
  email?: string | null;
  plazoEntregaDias?: number | null;
  loteMinimo?: number | null;
  condiciones?: string | null;
  activo?: boolean;
}

export interface Producto {
  id: number;
  sku: string;
  nombre: string;
  idCategoria: number;
  categoria: string;
  idUnidad: number;
  unidadCodigo: string;
  unidad: string;
  factorConversion: number;
  activo: boolean;
  creadoEn: string;
}

export interface ProductoInput {
  sku: string;
  nombre: string;
  idCategoria: number;
  idUnidad: number;
  factorConversion?: number;
  activo?: boolean;
}

export interface Ubicacion {
  id: number;
  codigo: string;
  nombre: string;
  tipo: 'BODEGA' | 'OBRA' | 'TIENDA';
  activo: boolean;
}

export interface UbicacionInput {
  codigo: string;
  nombre: string;
  tipo: 'BODEGA' | 'OBRA' | 'TIENDA';
  activo?: boolean;
}

export interface AjusteManualInput {
  idMov: string;
  sku: string;
  idUbicacion?: number;
  cantidad: number;
  motivo: string;
  tipo: 'AJUSTE_POSITIVO' | 'AJUSTE_NEGATIVO';
}
