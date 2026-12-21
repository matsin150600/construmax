import type { Pool } from 'pg';
import type {
  EstadoOrdenCompra,
  LineaOrdenCompra,
  NuevaOrdenCompraInput,
  OrdenCompra,
  Proveedor,
  UsuarioSesion,
} from '@construmax/domain';
import { enTransaccion } from '../../db/pool';
import { q, type Db } from '../../db/query';
import { errores } from '../../lib/errors';
import { aNumero, aTresDecimales, dec } from '../../lib/numeros';
import { registrarEvento } from '../auditoria/auditoria.repo';
import { obtenerUbicacionPrincipal } from '../inventario/ubicaciones.repo';

interface FilaOrden {
  id_oc: string;
  id_proveedor: number;
  proveedor: string;
  ubicacion: string;
  estado: EstadoOrdenCompra;
  emitida_en: Date;
  emitida_por: string;
  observacion: string | null;
  id_mov_origen: string | null;
}

interface FilaLinea {
  id_oc: string;
  num_linea: number;
  sku: string;
  producto: string;
  unidad: string;
  cantidad_ordenada: string;
  cantidad_recibida: string;
  cantidad_pendiente: string;
  precio_unitario: string;
}

async function armarOrdenes(db: Db, where: string, params: unknown[]): Promise<OrdenCompra[]> {
  const ordenes = await q<FilaOrden>(
    db,
    `SELECT o.id_oc, o.id_proveedor, p.razon_social AS proveedor, ub.nombre AS ubicacion,
            o.estado, o.emitida_en, u.nombre AS emitida_por, o.observacion, o.id_mov_origen
     FROM ordenes_compra o
     JOIN proveedores p ON p.id_proveedor = o.id_proveedor
     JOIN ubicaciones ub ON ub.id_ubicacion = o.id_ubicacion
     JOIN usuarios u ON u.id_usuario = o.emitida_por
     ${where}
     ORDER BY CASE o.estado WHEN 'EMITIDA' THEN 0 WHEN 'PARCIAL' THEN 1 ELSE 2 END,
              o.emitida_en DESC, o.id_oc DESC`,
    params,
  );
  if (ordenes.rows.length === 0) return [];

  const ids = ordenes.rows.map((o) => o.id_oc);
  const lineas = await q<FilaLinea>(
    db,
    `SELECT l.id_oc, l.num_linea, l.sku, p.nombre AS producto, um.codigo AS unidad,
            l.cantidad_ordenada, l.cantidad_recibida, l.cantidad_pendiente, l.precio_unitario
     FROM lineas_orden_compra l
     JOIN productos p ON p.sku = l.sku
     JOIN unidades_medida um ON um.id_unidad = p.id_unidad
     WHERE l.id_oc = ANY($1::varchar[])
     ORDER BY l.id_oc, l.num_linea`,
    [ids],
  );

  const porOrden = new Map<string, LineaOrdenCompra[]>();
  for (const l of lineas.rows) {
    const lista = porOrden.get(l.id_oc) ?? [];
    lista.push({
      numLinea: Number(l.num_linea),
      sku: l.sku,
      producto: l.producto,
      unidad: l.unidad,
      cantidadOrdenada: aNumero(l.cantidad_ordenada),
      cantidadRecibida: aNumero(l.cantidad_recibida),
      cantidadPendiente: aNumero(l.cantidad_pendiente),
      precioUnitario: aNumero(l.precio_unitario),
    });
    porOrden.set(l.id_oc, lista);
  }

  return ordenes.rows.map((o) => ({
    idOc: o.id_oc,
    idProveedor: Number(o.id_proveedor),
    proveedor: o.proveedor,
    ubicacion: o.ubicacion,
    estado: o.estado,
    emitidaEn: new Date(o.emitida_en).toISOString(),
    emitidaPor: o.emitida_por,
    observacion: o.observacion,
    lineas: porOrden.get(o.id_oc) ?? [],
    idMovOrigen: o.id_mov_origen,
  }));
}

export async function listarOrdenesCompra(pool: Pool): Promise<OrdenCompra[]> {
  return armarOrdenes(pool, '', []);
}

export async function obtenerOrdenCompra(db: Db, idOc: string): Promise<OrdenCompra | null> {
  const ordenes = await armarOrdenes(db, 'WHERE o.id_oc = $1', [idOc]);
  return ordenes[0] ?? null;
}

export async function listarProveedores(pool: Pool): Promise<Proveedor[]> {
  const { rows } = await q<{ id_proveedor: number; ruc: string; razon_social: string }>(
    pool,
    `SELECT id_proveedor, ruc, razon_social FROM proveedores WHERE activo ORDER BY razon_social`,
  );
  return rows.map((r) => ({ id: Number(r.id_proveedor), ruc: r.ruc, razonSocial: r.razon_social }));
}

function mismaOrden(orden: OrdenCompra, input: NuevaOrdenCompraInput): boolean {
  const observacion = input.observacion?.trim() || null;
  if (orden.idProveedor !== input.idProveedor || orden.observacion !== observacion) return false;
  if (orden.lineas.length !== input.lineas.length) return false;
  return orden.lineas.every((linea, i) => {
    const solicitada = input.lineas[i]!;
    return (
      linea.numLinea === i + 1 &&
      linea.sku === solicitada.sku &&
      dec(linea.cantidadOrdenada).equals(dec(solicitada.cantidad)) &&
      dec(linea.precioUnitario).equals(dec(solicitada.precioUnitario))
    );
  });
}

/**
 * Emite una orden de compra en estado EMITIDA con sus líneas.
 * El correlativo se genera bajo un lock de asesoría transaccional para evitar
 * colisiones entre emisiones concurrentes.
 *
 * Si el cliente envía `idMov`, la emisión es idempotente: un reintento con el
 * mismo identificador y el mismo contenido devuelve la orden original
 * (`replay: true`) sin consumir correlativo; con contenido distinto devuelve
 * 409 ID_MOVIMIENTO_CONFLICTO.
 */
export async function emitirOrdenCompra(
  pool: Pool,
  input: NuevaOrdenCompraInput,
  actor: UsuarioSesion,
): Promise<OrdenCompra> {
  const skus = input.lineas.map((l) => l.sku);
  const duplicados = skus.filter((sku, i) => skus.indexOf(sku) !== i);
  if (duplicados.length > 0) {
    throw errores.inprocesable(
      'LINEAS_DUPLICADAS',
      `Un producto no puede repetirse en la misma orden: ${[...new Set(duplicados)].join(', ')}.`,
      { skusDuplicados: [...new Set(duplicados)] },
    );
  }

  const idMov = input.idMov?.trim().toUpperCase() || null;
  if (idMov && !/^[A-Z0-9][A-Z0-9._-]{3,47}$/.test(idMov)) {
    throw errores.inprocesable(
      'ID_MOV_INVALIDO',
      'Use entre 4 y 48 caracteres: letras, números, punto, guion o guion bajo (sin espacios).',
    );
  }

  const salida = await enTransaccion(pool, async (client) => {
    // Serializa reintentos concurrentes con el mismo identificador idempotente.
    if (idMov) {
      await q(client, `SELECT pg_advisory_xact_lock(hashtext($1))`, [`construmax_oc_idempotencia:${idMov}`]);
      const previa = await q<{ id_oc: string }>(
        client,
        `SELECT id_oc FROM ordenes_compra WHERE id_mov_origen = $1`,
        [idMov],
      );
      if (previa.rows[0]) {
        const existente = await obtenerOrdenCompra(client, previa.rows[0].id_oc);
        if (!existente) throw new Error('No se pudo recuperar la orden asociada al identificador idempotente.');
        if (!mismaOrden(existente, input)) {
          throw errores.conflicto(
            'ID_MOVIMIENTO_CONFLICTO',
            `El identificador ${idMov} ya fue utilizado para emitir otra orden de compra con datos distintos.`,
            { idMov, idOc: existente.idOc },
          );
        }
        return { idOc: existente.idOc, replay: true };
      }
    }

    const ubicacion = await obtenerUbicacionPrincipal(client);

    const proveedor = await q<{ id_proveedor: number; razon_social: string }>(
      client,
      `SELECT id_proveedor, razon_social FROM proveedores WHERE id_proveedor = $1 AND activo`,
      [input.idProveedor],
    );
    if (!proveedor.rows[0]) {
      throw errores.inprocesable('PROVEEDOR_NO_ENCONTRADO', 'El proveedor seleccionado no existe o está inactivo.');
    }

    const productos = await q<{ sku: string }>(
      client,
      `SELECT sku FROM productos WHERE sku = ANY($1::varchar[]) AND activo`,
      [skus],
    );
    const existentes = new Set(productos.rows.map((p) => p.sku));
    const inexistentes = skus.filter((sku) => !existentes.has(sku));
    if (inexistentes.length > 0) {
      throw errores.inprocesable(
        'PRODUCTO_NO_ENCONTRADO',
        `No se encontraron los productos: ${inexistentes.join(', ')}.`,
        { skusInexistentes: inexistentes },
      );
    }

    // Correlativo anual seguro ante concurrencia.
    await q(client, `SELECT pg_advisory_xact_lock(hashtext('construmax_oc_correlativo'))`);
    const anio = new Date().getUTCFullYear();
    const correlativo = await q<{ maximo: number }>(
      client,
      `SELECT COALESCE(MAX(CAST(split_part(id_oc, '-', 3) AS INTEGER)), 0) AS maximo
       FROM ordenes_compra
       WHERE id_oc LIKE $1`,
      [`OC-${anio}-%`],
    );
    const siguiente = Number(correlativo.rows[0]?.maximo ?? 0) + 1;
    const nuevoId = `OC-${anio}-${String(siguiente).padStart(4, '0')}`;

    await q(
      client,
      `INSERT INTO ordenes_compra (id_oc, id_proveedor, id_ubicacion, estado, emitida_por, observacion, id_mov_origen)
       VALUES ($1, $2, $3, 'EMITIDA', $4, $5, $6)`,
      [nuevoId, input.idProveedor, ubicacion.id, actor.id, input.observacion?.trim() || null, idMov],
    );

    for (const [indice, linea] of input.lineas.entries()) {
      await q(
        client,
        `INSERT INTO lineas_orden_compra (id_oc, num_linea, sku, cantidad_ordenada, precio_unitario)
         VALUES ($1, $2, $3, $4::numeric, $5::numeric)`,
        [nuevoId, indice + 1, linea.sku, aTresDecimales(linea.cantidad), aTresDecimales(linea.precioUnitario)],
      );
    }

    await registrarEvento(client, {
      tipo: 'ORDEN_COMPRA_EMITIDA',
      entidad: 'ORDEN_COMPRA',
      entidadId: nuevoId,
      actor,
      resumen: `Orden de compra ${nuevoId} emitida a ${proveedor.rows[0].razon_social} por ${input.lineas.length} línea(s).`,
      detalle: {
        idOc: nuevoId,
        proveedor: proveedor.rows[0].razon_social,
        ubicacion: ubicacion.nombre,
        lineas: input.lineas.map((l, i) => ({
          numLinea: i + 1,
          sku: l.sku,
          cantidad: l.cantidad,
          precioUnitario: l.precioUnitario,
        })),
        observacion: input.observacion ?? null,
        idMovOrigen: idMov,
      },
    });

    return { idOc: nuevoId, replay: false };
  });

  const orden = await obtenerOrdenCompra(pool, salida.idOc);
  if (!orden) throw new Error('No se pudo recuperar la orden recién emitida.');
  return salida.replay ? { ...orden, replay: true } : orden;
}
