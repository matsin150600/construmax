import type { Pool } from 'pg';
import type { ExistenciaItem, ExistenciasRespuesta } from '@construmax/domain';
import { q } from '../../db/query';
import { aNumeroONull, aNumero } from '../../lib/numeros';
import { obtenerUbicacionPrincipal } from './ubicaciones.repo';

interface FilaExistencia {
  sku: string;
  producto: string;
  categoria: string;
  unidad: string;
  id_ubicacion: number;
  ubicacion: string;
  saldo_logico: string;
  en_revision: string;
  disponible_venta: string;
  reservado: string;
  en_transito: string;
  umbral_critico: string | null;
  alerta_stock_bajo: boolean;
  sin_movimientos: boolean;
  ultimo_movimiento_en: Date | null;
}

function escaparLike(texto: string): string {
  return texto.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * Consulta consolidada de existencias por producto en la ubicación principal.
 * Separa saldo lógico, unidades en revisión física y disponible para venta.
 * Los productos sin movimientos se devuelven con `sinMovimientos: true`.
 */
export async function listarExistencias(pool: Pool, texto?: string): Promise<ExistenciasRespuesta> {
  const ubicacion = await obtenerUbicacionPrincipal(pool);
  const termino = (texto ?? '').trim();
  const params: unknown[] = [ubicacion.id];
  let filtro = '';
  if (termino) {
    params.push(`%${escaparLike(termino)}%`);
    filtro = ` AND (e.sku ILIKE $2 ESCAPE '\\' OR e.producto ILIKE $2 ESCAPE '\\' OR e.categoria ILIKE $2 ESCAPE '\\')`;
  }

  const { rows } = await q<FilaExistencia>(
    pool,
    `SELECT e.sku, e.producto, e.categoria, e.unidad_codigo AS unidad, e.id_ubicacion, e.ubicacion,
            e.saldo_logico, e.en_revision, e.disponible_venta, e.reservado, e.en_transito,
            e.umbral_critico, e.alerta_stock_bajo, e.sin_movimientos, e.ultimo_movimiento_en
     FROM v_existencias e
     WHERE e.id_ubicacion = $1 ${filtro}
     ORDER BY e.alerta_stock_bajo DESC, (e.en_revision > 0) DESC, e.sin_movimientos ASC, e.sku ASC
     LIMIT 200`,
    params,
  );

  const items: ExistenciaItem[] = rows.map((f) => ({
    sku: f.sku,
    nombre: f.producto,
    categoria: f.categoria,
    unidad: f.unidad,
    ubicacionId: Number(f.id_ubicacion),
    ubicacion: f.ubicacion,
    saldoLogico: aNumero(f.saldo_logico),
    enRevision: aNumero(f.en_revision),
    disponibleVenta: aNumero(f.disponible_venta),
    reservado: aNumero(f.reservado),
    enTransito: aNumero(f.en_transito),
    umbralCritico: aNumeroONull(f.umbral_critico),
    alertaStockBajo: Boolean(f.alerta_stock_bajo),
    sinMovimientos: Boolean(f.sin_movimientos),
    ultimoMovimientoEn: f.ultimo_movimiento_en ? new Date(f.ultimo_movimiento_en).toISOString() : null,
  }));

  return {
    items,
    ubicacion: { id: ubicacion.id, codigo: ubicacion.codigo, nombre: ubicacion.nombre },
    actualizadoEn: new Date().toISOString(),
  };
}
