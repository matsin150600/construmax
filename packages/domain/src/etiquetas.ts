import type {
  DecisionDiscrepancia,
  EstadoDiscrepancia,
  EstadoOrdenCompra,
  PrioridadReposicion,
  TipoMovimiento,
} from './tipos';

/** Etiquetas de negocio. La interfaz operativa nunca muestra códigos técnicos. */

export const ETIQUETA_ESTADO_OC: Record<EstadoOrdenCompra, string> = {
  EMITIDA: 'Emitida',
  PARCIAL: 'Recepción parcial',
  CERRADA: 'Cerrada',
};

export const DESCRIPCION_ESTADO_OC: Record<EstadoOrdenCompra, string> = {
  EMITIDA: 'Sin unidades recibidas todavía.',
  PARCIAL: 'Recibida una parte; aún quedan unidades pendientes.',
  CERRADA: 'Todas las líneas fueron recibidas en su totalidad.',
};

export const ETIQUETA_TIPO_MOVIMIENTO: Record<TipoMovimiento, string> = {
  RECEPCION: 'Recepción de compra',
  SALIDA: 'Salida por despacho',
  AJUSTE_POSITIVO: 'Ajuste de inventario (sobrante)',
  AJUSTE_NEGATIVO: 'Ajuste de inventario (faltante)',
};

export const ETIQUETA_ESTADO_DISCREPANCIA: Record<EstadoDiscrepancia, string> = {
  EN_REVISION: 'En revisión física',
  RESUELTA: 'Resuelta',
};

export const ETIQUETA_DECISION: Record<DecisionDiscrepancia, string> = {
  AJUSTAR: 'Ajustar el saldo del sistema al conteo físico',
  MANTENER: 'Mantener el saldo del sistema y liberar la revisión',
};

export const ETIQUETA_PRIORIDAD: Record<PrioridadReposicion, string> = {
  CRITICA: 'Crítica',
  ALTA: 'Alta',
  NINGUNA: 'Sin prioridad',
};

/** Etiquetas legibles para los tipos de evento de auditoría. */
export const ETIQUETA_EVENTO_AUDITORIA: Record<string, string> = {
  RECEPCION_CONFIRMADA: 'Recepción confirmada',
  RECEPCION_RECHAZADA: 'Recepción rechazada',
  RECEPCION_REPLAY: 'Reintento de recepción ya registrada',
  SALIDA_REGISTRADA: 'Salida registrada',
  SALIDA_RECHAZADA: 'Salida rechazada',
  SALIDA_REPLAY: 'Reintento de salida ya registrada',
  ORDEN_COMPRA_EMITIDA: 'Orden de compra emitida',
  DISCREPANCIA_REGISTRADA: 'Conteo físico con diferencia',
  DISCREPANCIA_RESUELTA: 'Diferencia de inventario resuelta',
  DISCREPANCIA_RECHAZADA: 'Resolución de diferencia rechazada',
  ALERTA_ACTIVADA: 'Alerta de stock bajo activada',
  ALERTA_RESUELTA: 'Alerta de stock bajo resuelta',
  PARAMETROS_REPOSICION_ACTUALIZADOS: 'Parámetros de reposición actualizados',
  INICIO_SESION: 'Inicio de sesión',
  ACCESO_DENEGADO: 'Acceso denegado',
};
