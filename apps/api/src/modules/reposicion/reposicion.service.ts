import type { Pool } from 'pg';
import { z } from 'zod';
import {
  calcularReposicion,
  type CalculoReposicion,
  type ParametrosReposicion,
  type ReposicionProducto,
  type UsuarioSesion,
} from '@construmax/domain';
import { enTransaccion } from '../../db/pool';
import { q } from '../../db/query';
import { errores } from '../../lib/errors';
import { aNumero, aNumeroONull, aTresDecimales, fmt } from '../../lib/numeros';
import { cantidadNoNegativa, numeroPositivo } from '../../lib/validation';
import { registrarEvento } from '../auditoria/auditoria.repo';
import { obtenerUbicacionPrincipal } from '../inventario/ubicaciones.repo';

const opcionalPositivo = numeroPositivo
  .nullable()
  .optional()
  .transform((v) => v ?? null);
const opcionalNoNegativo = cantidadNoNegativa
  .nullable()
  .optional()
  .transform((v) => v ?? null);

/** Simulador: los campos nulos o ausentes representan datos faltantes. */
export const simulacionSchema = z.object({
  disponibleVenta: cantidadNoNegativa,
  enTransito: cantidadNoNegativa,
  reservado: cantidadNoNegativa,
  demandaDiaria: opcionalPositivo,
  plazoEntregaDias: opcionalPositivo,
  stockSeguridad: opcionalNoNegativo,
  coberturaAdicionalDias: opcionalNoNegativo,
  umbralCritico: opcionalNoNegativo,
  loteMinimo: opcionalNoNegativo,
  multiplo: opcionalPositivo,
});
export type SimulacionDto = z.infer<typeof simulacionSchema>;

/** Guardar parámetros del producto: todos los valores son obligatorios y válidos. */
export const parametrosSchema = z.object({
  demandaDiaria: numeroPositivo,
  plazoEntregaDias: numeroPositivo,
  stockSeguridad: cantidadNoNegativa,
  coberturaAdicionalDias: cantidadNoNegativa,
  umbralCritico: cantidadNoNegativa,
  loteMinimo: cantidadNoNegativa,
  multiplo: numeroPositivo,
});
export type ParametrosDto = z.infer<typeof parametrosSchema>;

interface FilaReposicion {
  sku: string;
  producto: string;
  unidad: string;
  disponible_venta: string;
  reservado: string;
  en_transito: string;
  tiene_parametros: boolean;
  demanda_diaria: string | null;
  plazo_entrega_dias: string | null;
  stock_seguridad: string | null;
  cobertura_adicional_dias: string | null;
  umbral_critico: string | null;
  lote_minimo: string | null;
  multiplo: string | null;
  alerta_stock_bajo: boolean;
}

function rangoOrden(item: ReposicionProducto): number {
  if (item.calculo.estado === 'CALCULADO' && item.calculo.resultado?.sugerencia === 'SUGERIR_COMPRA') {
    return item.calculo.resultado.prioridad === 'CRITICA' ? 0 : 1;
  }
  return item.calculo.estado === 'DATOS_INCOMPLETOS' ? 2 : 3;
}

/**
 * Calcula la reposición de todos los productos activos con sus parámetros
 * guardados por producto/ubicación y la posición de stock vigente.
 * Los productos sin parámetros suficientes devuelven DATOS_INCOMPLETOS.
 */
export async function listarReposicion(pool: Pool): Promise<ReposicionProducto[]> {
  const ubicacion = await obtenerUbicacionPrincipal(pool);
  const { rows } = await q<FilaReposicion>(
    pool,
    `SELECT p.sku, p.nombre AS producto, um.codigo AS unidad,
            COALESCE(s.disponible_venta, 0) AS disponible_venta,
            COALESCE(s.reservado, 0) AS reservado,
            COALESCE(t.en_transito, 0) AS en_transito,
            (pr.sku IS NOT NULL) AS tiene_parametros,
            pr.demanda_diaria, pr.plazo_entrega_dias, pr.stock_seguridad,
            pr.cobertura_adicional_dias, pr.umbral_critico, pr.lote_minimo, pr.multiplo,
            (a.id_alerta IS NOT NULL) AS alerta_stock_bajo
     FROM productos p
     JOIN unidades_medida um ON um.id_unidad = p.id_unidad
     LEFT JOIN saldos_inventario s ON s.sku = p.sku AND s.id_ubicacion = $1
     LEFT JOIN parametros_reposicion pr ON pr.sku = p.sku AND pr.id_ubicacion = $1
     LEFT JOIN (
       SELECT l.sku, SUM(l.cantidad_pendiente) AS en_transito
       FROM lineas_orden_compra l
       JOIN ordenes_compra o ON o.id_oc = l.id_oc
       WHERE o.estado IN ('EMITIDA', 'PARCIAL') AND o.id_ubicacion = $1
       GROUP BY l.sku
     ) t ON t.sku = p.sku
     LEFT JOIN alertas_stock a ON a.sku = p.sku AND a.id_ubicacion = $1 AND a.estado = 'ACTIVA'
     WHERE p.activo AND p.sku IN (
       SELECT sku FROM saldos_inventario WHERE id_ubicacion = $1
       UNION
       SELECT sku FROM parametros_reposicion WHERE id_ubicacion = $1
       UNION
       SELECT l.sku FROM lineas_orden_compra l JOIN ordenes_compra o ON o.id_oc = l.id_oc WHERE o.id_ubicacion = $1
     )
     ORDER BY p.sku`,
    [ubicacion.id],
  );

  const items = rows.map<ReposicionProducto>((f) => {
    const parametros: ParametrosReposicion | null = f.tiene_parametros
      ? {
          demandaDiaria: aNumeroONull(f.demanda_diaria),
          plazoEntregaDias: aNumeroONull(f.plazo_entrega_dias),
          stockSeguridad: aNumeroONull(f.stock_seguridad),
          coberturaAdicionalDias: aNumeroONull(f.cobertura_adicional_dias),
          umbralCritico: aNumeroONull(f.umbral_critico),
          loteMinimo: aNumeroONull(f.lote_minimo),
          multiplo: aNumeroONull(f.multiplo),
        }
      : null;

    const posicion = {
      disponibleVenta: aNumero(f.disponible_venta),
      enTransito: aNumero(f.en_transito),
      reservado: aNumero(f.reservado),
    };

    const calculo: CalculoReposicion = calcularReposicion({
      ...posicion,
      demandaDiaria: parametros?.demandaDiaria ?? null,
      plazoEntregaDias: parametros?.plazoEntregaDias ?? null,
      stockSeguridad: parametros?.stockSeguridad ?? null,
      coberturaAdicionalDias: parametros?.coberturaAdicionalDias ?? null,
      umbralCritico: parametros?.umbralCritico ?? null,
      loteMinimo: parametros?.loteMinimo ?? null,
      multiplo: parametros?.multiplo ?? null,
    });

    return {
      sku: f.sku,
      nombre: f.producto,
      unidad: f.unidad,
      posicion,
      parametros,
      calculo,
      alertaStockBajo: Boolean(f.alerta_stock_bajo),
    };
  });

  return items.sort((a, b) => rangoOrden(a) - rangoOrden(b) || a.sku.localeCompare(b.sku));
}

/** Cálculo del simulador: se ejecuta siempre en el backend con la lógica pura. */
export function calcularSimulacion(dto: SimulacionDto): CalculoReposicion {
  return calcularReposicion({
    disponibleVenta: dto.disponibleVenta,
    enTransito: dto.enTransito,
    reservado: dto.reservado,
    demandaDiaria: dto.demandaDiaria,
    plazoEntregaDias: dto.plazoEntregaDias,
    stockSeguridad: dto.stockSeguridad,
    coberturaAdicionalDias: dto.coberturaAdicionalDias,
    umbralCritico: dto.umbralCritico,
    loteMinimo: dto.loteMinimo,
    multiplo: dto.multiplo,
  });
}

/**
 * Guarda (upsert) los parámetros de reposición de un producto en la ubicación
 * principal. Solo Responsable de Compras o Supervisor de Administración.
 */
export async function guardarParametrosReposicion(
  pool: Pool,
  sku: string,
  dto: ParametrosDto,
  actor: UsuarioSesion,
): Promise<ReposicionProducto> {
  await enTransaccion(pool, async (client) => {
    const ubicacion = await obtenerUbicacionPrincipal(client);
    const producto = await q<{ sku: string }>(
      client,
      `SELECT sku FROM productos WHERE sku = $1 AND activo`,
      [sku],
    );
    if (!producto.rows[0]) {
      throw errores.noEncontrado('PRODUCTO_NO_ENCONTRADO', `No se encontró el producto ${sku}.`);
    }

    await q(
      client,
      `INSERT INTO parametros_reposicion
         (sku, id_ubicacion, demanda_diaria, plazo_entrega_dias, stock_seguridad,
          cobertura_adicional_dias, umbral_critico, lote_minimo, multiplo, actualizado_por, actualizado_en)
       VALUES ($1, $2, $3::numeric, $4::numeric, $5::numeric, $6::numeric, $7::numeric, $8::numeric, $9::numeric, $10, now())
       ON CONFLICT (sku, id_ubicacion) DO UPDATE SET
         demanda_diaria = EXCLUDED.demanda_diaria,
         plazo_entrega_dias = EXCLUDED.plazo_entrega_dias,
         stock_seguridad = EXCLUDED.stock_seguridad,
         cobertura_adicional_dias = EXCLUDED.cobertura_adicional_dias,
         umbral_critico = EXCLUDED.umbral_critico,
         lote_minimo = EXCLUDED.lote_minimo,
         multiplo = EXCLUDED.multiplo,
         actualizado_por = EXCLUDED.actualizado_por,
         actualizado_en = now()`,
      [
        sku,
        ubicacion.id,
        aTresDecimales(dto.demandaDiaria),
        aTresDecimales(dto.plazoEntregaDias),
        aTresDecimales(dto.stockSeguridad),
        aTresDecimales(dto.coberturaAdicionalDias),
        aTresDecimales(dto.umbralCritico),
        aTresDecimales(dto.loteMinimo),
        aTresDecimales(dto.multiplo),
        actor.id,
      ],
    );

    await registrarEvento(client, {
      tipo: 'PARAMETROS_REPOSICION_ACTUALIZADOS',
      entidad: 'PRODUCTO',
      entidadId: sku,
      actor,
      resumen: `Parámetros de reposición de ${sku} actualizados: demanda diaria ${fmt(dto.demandaDiaria)}, plazo de entrega ${fmt(dto.plazoEntregaDias)} días, stock de seguridad ${fmt(dto.stockSeguridad)}, cobertura adicional ${fmt(dto.coberturaAdicionalDias)} días, umbral crítico ${fmt(dto.umbralCritico)}, lote mínimo ${fmt(dto.loteMinimo)}, múltiplo ${fmt(dto.multiplo)}.`,
      detalle: { sku, ...dto },
    });
  });

  const items = await listarReposicion(pool);
  const actualizado = items.find((i) => i.sku === sku);
  if (!actualizado) throw new Error('No se pudo recalcular la reposición del producto.');
  return actualizado;
}
