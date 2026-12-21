import type {
  EstadoOrdenCompra,
  MovimientoKardex,
  MovimientoResultado,
  TipoMovimiento,
} from '@construmax/domain';
import { q, type Db } from '../../db/query';
import { aNumero, aNumeroONull } from '../../lib/numeros';

interface FilaMovimientoResultado {
  id_mov: string;
  tipo: TipoMovimiento;
  id_oc: string | null;
  num_linea: number | null;
  sku: string;
  id_ubicacion: number;
  producto: string;
  unidad: string;
  ubicacion: string;
  cantidad: string;
  saldo_anterior: string;
  saldo_posterior: string;
  motivo: string | null;
  registrado_en: Date;
  estado_oc: EstadoOrdenCompra | null;
  pendiente_linea: string | null;
  pendiente_orden: string | null;
  en_revision: string;
  alertas_resueltas: string;
  alertas_activadas: string;
}

const SQL_RESULTADO = `
  SELECT m.id_mov, m.tipo, m.id_oc, m.num_linea, m.sku, m.id_ubicacion,
         p.nombre AS producto, um.codigo AS unidad, ub.nombre AS ubicacion,
         m.cantidad, m.saldo_anterior, m.saldo_posterior, m.motivo, m.registrado_en,
         oc.estado AS estado_oc,
         l.cantidad_pendiente AS pendiente_linea,
         CASE WHEN m.id_oc IS NULL THEN NULL
              ELSE (SELECT COALESCE(SUM(l2.cantidad_pendiente), 0)
                    FROM lineas_orden_compra l2 WHERE l2.id_oc = m.id_oc) END AS pendiente_orden,
         COALESCE(s.en_revision, 0) AS en_revision,
         (SELECT COUNT(*) FROM eventos_auditoria ea
           WHERE ea.id_mov = m.id_mov AND ea.tipo = 'ALERTA_RESUELTA') AS alertas_resueltas,
         (SELECT COUNT(*) FROM eventos_auditoria ea
           WHERE ea.id_mov = m.id_mov AND ea.tipo = 'ALERTA_ACTIVADA') AS alertas_activadas
  FROM movimientos_kardex m
  JOIN productos p ON p.sku = m.sku
  JOIN unidades_medida um ON um.id_unidad = p.id_unidad
  JOIN ubicaciones ub ON ub.id_ubicacion = m.id_ubicacion
  LEFT JOIN lineas_orden_compra l ON l.id_oc = m.id_oc AND l.num_linea = m.num_linea
  LEFT JOIN ordenes_compra oc ON oc.id_oc = m.id_oc
  LEFT JOIN saldos_inventario s ON s.sku = m.sku AND s.id_ubicacion = m.id_ubicacion
  WHERE m.id_mov = $1
`;

function mapResultado(fila: FilaMovimientoResultado, extras?: { replay?: boolean; recuperado?: boolean }): MovimientoResultado {
  const disponibleVenta = aNumero(fila.saldo_posterior) - aNumero(fila.en_revision);
  const resultado: MovimientoResultado = {
    idMov: fila.id_mov,
    tipo: fila.tipo,
    idOc: fila.id_oc,
    numLinea: fila.num_linea,
    sku: fila.sku,
    producto: fila.producto,
    unidad: fila.unidad,
    ubicacion: fila.ubicacion,
    cantidad: aNumero(fila.cantidad),
    saldoAnterior: aNumero(fila.saldo_anterior),
    saldoPosterior: aNumero(fila.saldo_posterior),
    disponibleVenta,
    motivo: fila.motivo,
    estadoOrdenCompra: fila.estado_oc,
    pendienteLinea: aNumeroONull(fila.pendiente_linea),
    pendienteOrden: aNumeroONull(fila.pendiente_orden),
    alertasResueltas: Number(fila.alertas_resueltas),
    alertasActivadas: Number(fila.alertas_activadas),
    registradoEn: new Date(fila.registrado_en).toISOString(),
  };
  if (extras?.replay) resultado.replay = true;
  if (extras?.recuperado) resultado.recuperado = true;
  return resultado;
}

/**
 * Guarda una copia histórica del resultado de la operación. El kardex es
 * append-only; este snapshot permite que un replay/recuperación posterior
 * devuelva exactamente el estado original (pendientes, alertas, disponible)
 * aunque hayan ocurrido otras operaciones después.
 */
export async function guardarResultadoMovimiento(
  db: Db,
  idMov: string,
  resultado: MovimientoResultado,
): Promise<void> {
  const { replay: _replay, recuperado: _recuperado, ...base } = resultado;
  await q(
    db,
    `INSERT INTO movimientos_resultados (id_mov, resultado)
     VALUES ($1, $2::jsonb)
     ON CONFLICT (id_mov) DO NOTHING`,
    [idMov, JSON.stringify(base)],
  );
}

export async function obtenerMovimientoResultado(
  db: Db,
  idMov: string,
  extras?: { replay?: boolean; recuperado?: boolean },
): Promise<MovimientoResultado | null> {
  const snapshot = await q<{ resultado: MovimientoResultado }>(
    db,
    `SELECT resultado FROM movimientos_resultados WHERE id_mov = $1`,
    [idMov],
  );
  const guardado = snapshot.rows[0]?.resultado;
  if (guardado) {
    const resultado: MovimientoResultado = { ...guardado };
    if (extras?.replay) resultado.replay = true;
    if (extras?.recuperado) resultado.recuperado = true;
    return resultado;
  }

  // Datos legacy o de la semilla sin snapshot: se calcula con el estado actual.
  const { rows } = await q<FilaMovimientoResultado>(db, SQL_RESULTADO, [idMov]);
  const fila = rows[0];
  return fila ? mapResultado(fila, extras) : null;
}

/** Recupera el resultado de una operación por su identificador (normaliza a mayúsculas). */
export async function recuperarMovimiento(db: Db, idMov: string): Promise<MovimientoResultado | null> {
  const normalizado = idMov.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9._-]{3,47}$/.test(normalizado)) return null;
  return obtenerMovimientoResultado(db, normalizado, { recuperado: true });
}

interface FilaKardex {
  id_mov: string;
  registrado_en: Date;
  tipo: TipoMovimiento;
  sku: string;
  producto: string;
  unidad: string;
  ubicacion: string;
  cantidad: string;
  saldo_anterior: string;
  saldo_posterior: string;
  motivo: string | null;
  id_oc: string | null;
  num_linea: number | null;
}

export async function listarMovimientosKardex(
  db: Db,
  filtros: { limite: number; sku?: string; tipo?: TipoMovimiento },
): Promise<MovimientoKardex[]> {
  const condiciones: string[] = [];
  const params: unknown[] = [];
  if (filtros.sku) {
    params.push(filtros.sku);
    condiciones.push(`m.sku = $${params.length}`);
  }
  if (filtros.tipo) {
    params.push(filtros.tipo);
    condiciones.push(`m.tipo = $${params.length}`);
  }
  params.push(filtros.limite);
  const where = condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '';
  const { rows } = await q<FilaKardex>(
    db,
    `SELECT m.id_mov, m.registrado_en, m.tipo, m.sku, p.nombre AS producto,
            um.codigo AS unidad, ub.nombre AS ubicacion, m.cantidad,
            m.saldo_anterior, m.saldo_posterior, m.motivo, m.id_oc, m.num_linea
     FROM movimientos_kardex m
     JOIN productos p ON p.sku = m.sku
     JOIN unidades_medida um ON um.id_unidad = p.id_unidad
     JOIN ubicaciones ub ON ub.id_ubicacion = m.id_ubicacion
     ${where}
     ORDER BY m.registrado_en DESC, m.id_mov DESC
     LIMIT $${params.length}`,
    params,
  );
  return rows.map((f) => ({
    idMov: f.id_mov,
    fecha: new Date(f.registrado_en).toISOString(),
    tipo: f.tipo,
    sku: f.sku,
    producto: f.producto,
    unidad: f.unidad,
    ubicacion: f.ubicacion,
    cantidad: aNumero(f.cantidad),
    saldoAnterior: aNumero(f.saldo_anterior),
    saldoPosterior: aNumero(f.saldo_posterior),
    motivo: f.motivo,
    idOc: f.id_oc,
    numLinea: f.num_linea,
  }));
}
