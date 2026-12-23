import type { Rol } from '@construmax/domain';
import type { IconoNombre } from '@/components/icons';

export type VistaId = 'existencias' | 'recepcion' | 'reposicion' | 'asistente' | 'movimientos' | 'administracion';

export interface DefinicionVista {
  id: VistaId;
  titulo: string;
  subtitulo: string;
  icono: IconoNombre;
  ruta: string;
  /** Roles que pueden abrir la vista. Si se omite, todos los roles autenticados. */
  roles?: Rol[];
}

export const VISTAS: DefinicionVista[] = [
  {
    id: 'existencias',
    titulo: 'Existencias y alertas',
    subtitulo: 'Saldos por producto, revisión física y disponible para venta',
    icono: 'caja',
    ruta: '/',
  },
  {
    id: 'recepcion',
    titulo: 'Recepciones',
    subtitulo: 'Ingreso parcial o total de órdenes de compra',
    icono: 'recepcion',
    ruta: '/recepcion',
    roles: ['ALMACEN', 'COMPRAS', 'ADMIN'],
  },
  {
    id: 'reposicion',
    titulo: 'Reposición',
    subtitulo: 'Sugerencias de compra calculadas por producto y ubicación',
    icono: 'calculadora',
    ruta: '/reposicion',
  },
  {
    id: 'asistente',
    titulo: 'Asistente operativo',
    subtitulo: 'Consultas respondidas solo con datos registrados',
    icono: 'chat',
    ruta: '/asistente',
  },
  {
    id: 'movimientos',
    titulo: 'Movimientos',
    subtitulo: 'Kardex append-only: recepciones, salidas y ajustes',
    icono: 'lista',
    ruta: '/movimientos',
  },
  {
    id: 'administracion',
    titulo: 'Administración',
    subtitulo: 'Usuarios, roles y catálogos maestros',
    icono: 'escudo',
    ruta: '/administracion',
    roles: ['ADMIN'],
  },
];

export function definicionVista(id: VistaId): DefinicionVista {
  return VISTAS.find((v) => v.id === id)!;
}

export function vistaDesdeRuta(pathname: string): VistaId {
  const encontrada = VISTAS.find((v) => v.ruta === pathname);
  return encontrada?.id ?? 'existencias';
}

export function puedeVerVista(rol: Rol, id: VistaId): boolean {
  const vista = definicionVista(id);
  return !vista.roles || vista.roles.includes(rol);
}

export function vistasPermitidas(rol: Rol): DefinicionVista[] {
  return VISTAS.filter((v) => !v.roles || v.roles.includes(rol));
}
