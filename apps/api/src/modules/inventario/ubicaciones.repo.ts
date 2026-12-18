import { q, type Db } from '../../db/query';
import { errores } from '../../lib/errors';

export interface UbicacionPrincipal {
  id: number;
  codigo: string;
  nombre: string;
}

/** Ubicación activa por defecto (Bodega Central en la operación actual). */
export async function obtenerUbicacionPrincipal(db: Db): Promise<UbicacionPrincipal> {
  const { rows } = await q<{ id_ubicacion: number; codigo: string; nombre: string }>(
    db,
    `SELECT id_ubicacion, codigo, nombre
     FROM ubicaciones
     WHERE activo
     ORDER BY CASE WHEN tipo = 'BODEGA' THEN 0 ELSE 1 END, id_ubicacion
     LIMIT 1`,
  );
  const fila = rows[0];
  if (!fila) {
    throw errores.noEncontrado('UBICACION_NO_CONFIGURADA', 'No hay una ubicación activa configurada.');
  }
  return { id: Number(fila.id_ubicacion), codigo: fila.codigo, nombre: fila.nombre };
}
