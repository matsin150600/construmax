export const ROLES = ['ALMACEN', 'COMPRAS', 'VENTAS', 'ADMIN'] as const;

export type Rol = (typeof ROLES)[number];

/** Etiquetas de negocio visibles para el usuario final. */
export const ETIQUETA_ROL: Record<Rol, string> = {
  ALMACEN: 'Encargado de Almacén',
  COMPRAS: 'Responsable de Compras',
  VENTAS: 'Ejecutivo de Ventas',
  ADMIN: 'Supervisor de Administración',
};

export const DESCRIPCION_ROL: Record<Rol, string> = {
  ALMACEN: 'Registra recepciones, salidas y conteos físicos.',
  COMPRAS: 'Emite órdenes de compra y mantiene los parámetros de reposición.',
  VENTAS: 'Consulta existencias disponibles y sugerencias de abastecimiento.',
  ADMIN: 'Supervisa la operación, resuelve diferencias de inventario y revisa la auditoría.',
};

/** Roles con acceso al cajón de auditoría (discrepancias, trazabilidad e historial de ajustes). */
export const ROLES_AUDITORIA: readonly Rol[] = ['ADMIN'];

export function puedeVerAuditoria(rol: Rol): boolean {
  return ROLES_AUDITORIA.includes(rol);
}

export function esRolValido(valor: unknown): valor is Rol {
  return typeof valor === 'string' && (ROLES as readonly string[]).includes(valor);
}
