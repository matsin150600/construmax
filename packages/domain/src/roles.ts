export const ROLES = ['ALMACEN', 'COMPRAS', 'VENTAS', 'AUDITORIA', 'ADMIN'] as const;

export type Rol = (typeof ROLES)[number];

/** Etiquetas de negocio visibles para el usuario final. */
export const ETIQUETA_ROL: Record<Rol, string> = {
  ALMACEN: 'Encargado de Almacén',
  COMPRAS: 'Responsable de Compras',
  VENTAS: 'Ejecutivo de Ventas',
  AUDITORIA: 'Auditoría',
  ADMIN: 'Administrador',
};

export const DESCRIPCION_ROL: Record<Rol, string> = {
  ALMACEN: 'Registra recepciones, salidas, conteos físicos y ajustes de inventario.',
  COMPRAS: 'Emite órdenes de compra y mantiene parámetros y catálogos de abastecimiento.',
  VENTAS: 'Consulta existencias disponibles y sugerencias de abastecimiento.',
  AUDITORIA: 'Consulta la operación y revisa la trazabilidad y auditoría sin modificar datos.',
  ADMIN: 'Administra usuarios, catálogos y supervisa la operación y la auditoría.',
};

/** Roles con acceso al cajón de auditoría (discrepancias, trazabilidad e historial de ajustes). */
export const ROLES_AUDITORIA: readonly Rol[] = ['ADMIN', 'AUDITORIA'];

export function puedeVerAuditoria(rol: Rol): boolean {
  return ROLES_AUDITORIA.includes(rol);
}

export function esRolValido(valor: unknown): valor is Rol {
  return typeof valor === 'string' && (ROLES as readonly string[]).includes(valor);
}
