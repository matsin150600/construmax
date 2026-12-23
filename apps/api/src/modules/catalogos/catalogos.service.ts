import { z } from 'zod';
import type { Pool } from 'pg';
import type { Categoria, Producto, ProveedorDetalle, Ubicacion, UsuarioSesion } from '@construmax/domain';
import { q } from '../../db/query';
import { errores } from '../../lib/errors';
import { registrarEvento } from '../auditoria/auditoria.repo';

/* ───────────────────────────── Categorías ───────────────────────────── */

export const categoriaSchema = z.object({
  nombre: z.string().trim().min(2, 'El nombre de la categoría es obligatorio.').max(80),
  descripcion: z.string().trim().max(240).optional().nullable(),
});

export async function listarCategorias(pool: Pool): Promise<Categoria[]> {
  const { rows } = await q<{ id_categoria: number; nombre: string; descripcion: string | null }>(
    pool,
    `SELECT id_categoria, nombre, descripcion FROM categorias ORDER BY nombre`,
  );
  return rows.map((r) => ({ id: Number(r.id_categoria), nombre: r.nombre, descripcion: r.descripcion }));
}

export async function crearCategoria(pool: Pool, input: unknown, actor: UsuarioSesion): Promise<Categoria> {
  const dto = categoriaSchema.parse(input);
  try {
    const { rows } = await q<{ id_categoria: number; nombre: string; descripcion: string | null }>(
      pool,
      `INSERT INTO categorias (nombre, descripcion) VALUES ($1, $2) RETURNING id_categoria, nombre, descripcion`,
      [dto.nombre, dto.descripcion ?? null],
    );
    const c = rows[0]!;
    await registrarEvento(pool, { tipo: 'CATEGORIA_CREADA', entidad: 'CATEGORIA', entidadId: String(c.id_categoria), actor, resumen: `Categoría creada: ${c.nombre}.`, detalle: { nombre: c.nombre } });
    return { id: Number(c.id_categoria), nombre: c.nombre, descripcion: c.descripcion };
  } catch (e: any) {
    if (e?.code === '23505') throw errores.conflicto('CATEGORIA_DUPLICADA', 'Ya existe una categoría con ese nombre.');
    throw e;
  }
}

export async function actualizarCategoria(pool: Pool, id: number, input: unknown, actor: UsuarioSesion): Promise<Categoria> {
  const dto = categoriaSchema.parse(input);
  try {
    const { rows } = await q<{ id_categoria: number; nombre: string; descripcion: string | null }>(
      pool,
      `UPDATE categorias SET nombre=$1, descripcion=$2 WHERE id_categoria=$3 RETURNING id_categoria, nombre, descripcion`,
      [dto.nombre, dto.descripcion ?? null, id],
    );
    const c = rows[0];
    if (!c) throw errores.noEncontrado('CATEGORIA_NO_ENCONTRADA', 'No se encontró la categoría solicitada.');
    await registrarEvento(pool, { tipo: 'CATEGORIA_ACTUALIZADA', entidad: 'CATEGORIA', entidadId: String(id), actor, resumen: `Categoría actualizada: ${c.nombre}.`, detalle: { nombre: c.nombre } });
    return { id: Number(c.id_categoria), nombre: c.nombre, descripcion: c.descripcion };
  } catch (e: any) {
    if (e?.code === '23505') throw errores.conflicto('CATEGORIA_DUPLICADA', 'Ya existe una categoría con ese nombre.');
    throw e;
  }
}

/* ───────────────────────────── Proveedores ──────────────────────────── */

export const proveedorSchema = z.object({
  ruc: z.string().trim().regex(/^[0-9]{11}$/, 'El RUC debe tener 11 dígitos.'),
  razonSocial: z.string().trim().min(2, 'La razón social es obligatoria.').max(160),
  contacto: z.string().trim().max(120).optional().nullable(),
  telefono: z.string().trim().max(30).optional().nullable(),
  email: z.string().trim().email('Ingrese un correo válido.').max(160).optional().nullable().or(z.literal('')),
  plazoEntregaDias: z.coerce.number().int().min(0).max(3650).optional().nullable(),
  loteMinimo: z.coerce.number().min(0).optional().nullable(),
  condiciones: z.string().trim().max(500).optional().nullable(),
  activo: z.boolean().optional(),
});

function mapProveedor(r: any): ProveedorDetalle {
  return {
    id: Number(r.id_proveedor),
    ruc: r.ruc,
    razonSocial: r.razon_social,
    contacto: r.contacto ?? null,
    telefono: r.telefono ?? null,
    email: r.email ?? null,
    plazoEntregaDias: r.plazo_entrega_dias === null ? null : Number(r.plazo_entrega_dias),
    loteMinimo: r.lote_minimo === null ? null : Number(r.lote_minimo),
    condiciones: r.condiciones ?? null,
    activo: !!r.activo,
    creadoEn: new Date(r.creado_en).toISOString(),
  };
}

const SELECT_PROV = `SELECT id_proveedor, ruc, razon_social, contacto, telefono, email, plazo_entrega_dias, lote_minimo, condiciones, activo, creado_en FROM proveedores`;

export async function listarProveedoresDetalle(pool: Pool): Promise<ProveedorDetalle[]> {
  const { rows } = await q(pool, `${SELECT_PROV} ORDER BY razon_social`);
  return rows.map(mapProveedor);
}

export async function crearProveedor(pool: Pool, input: unknown, actor: UsuarioSesion): Promise<ProveedorDetalle> {
  const dto = proveedorSchema.parse(input);
  try {
    const { rows } = await q(pool,
      `INSERT INTO proveedores (ruc, razon_social, contacto, telefono, email, plazo_entrega_dias, lote_minimo, condiciones, activo)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id_proveedor, ruc, razon_social, contacto, telefono, email, plazo_entrega_dias, lote_minimo, condiciones, activo, creado_en`,
      [dto.ruc, dto.razonSocial, dto.contacto ?? null, dto.telefono ?? null, dto.email || null, dto.plazoEntregaDias ?? null, dto.loteMinimo ?? null, dto.condiciones ?? null, dto.activo ?? true]);
    const p = mapProveedor(rows[0]);
    await registrarEvento(pool, { tipo: 'PROVEEDOR_CREADO', entidad: 'PROVEEDOR', entidadId: String(p.id), actor, resumen: `Proveedor creado: ${p.razonSocial} (RUC ${p.ruc}).`, detalle: { ruc: p.ruc } });
    return p;
  } catch (e: any) {
    if (e?.code === '23505') throw errores.conflicto('PROVEEDOR_DUPLICADO', 'Ya existe un proveedor con ese RUC.');
    throw e;
  }
}

export async function actualizarProveedor(pool: Pool, id: number, input: unknown, actor: UsuarioSesion): Promise<ProveedorDetalle> {
  const dto = proveedorSchema.partial().refine((v) => Object.keys(v).length > 0, { message: 'Debe enviar al menos un campo para actualizar.' }).parse(input);
  const actual = await q(pool, `${SELECT_PROV} WHERE id_proveedor=$1`, [id]);
  if (!actual.rows[0]) throw errores.noEncontrado('PROVEEDOR_NO_ENCONTRADO', 'No se encontró el proveedor solicitado.');
  const a = mapProveedor(actual.rows[0]);
  const merged = {
    ruc: dto.ruc ?? a.ruc,
    razonSocial: dto.razonSocial ?? a.razonSocial,
    contacto: dto.contacto === undefined ? a.contacto : dto.contacto,
    telefono: dto.telefono === undefined ? a.telefono : dto.telefono,
    email: dto.email === undefined ? a.email : (dto.email || null),
    plazoEntregaDias: dto.plazoEntregaDias === undefined ? a.plazoEntregaDias : dto.plazoEntregaDias,
    loteMinimo: dto.loteMinimo === undefined ? a.loteMinimo : dto.loteMinimo,
    condiciones: dto.condiciones === undefined ? a.condiciones : dto.condiciones,
    activo: dto.activo === undefined ? a.activo : dto.activo,
  };
  try {
    const { rows } = await q(pool,
      `UPDATE proveedores SET ruc=$1, razon_social=$2, contacto=$3, telefono=$4, email=$5, plazo_entrega_dias=$6, lote_minimo=$7, condiciones=$8, activo=$9
       WHERE id_proveedor=$10 RETURNING id_proveedor, ruc, razon_social, contacto, telefono, email, plazo_entrega_dias, lote_minimo, condiciones, activo, creado_en`,
      [merged.ruc, merged.razonSocial, merged.contacto, merged.telefono, merged.email, merged.plazoEntregaDias, merged.loteMinimo, merged.condiciones, merged.activo, id]);
    const p = mapProveedor(rows[0]);
    await registrarEvento(pool, { tipo: 'PROVEEDOR_ACTUALIZADO', entidad: 'PROVEEDOR', entidadId: String(id), actor, resumen: `Proveedor actualizado: ${p.razonSocial} (RUC ${p.ruc}).`, detalle: { activo: p.activo } });
    return p;
  } catch (e: any) {
    if (e?.code === '23505') throw errores.conflicto('PROVEEDOR_DUPLICADO', 'Ya existe un proveedor con ese RUC.');
    throw e;
  }
}

/* ───────────────────────────── Productos ────────────────────────────── */

export const productoSchema = z.object({
  sku: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9-]{1,31}$/, 'El SKU debe usar letras/números/guiones (2 a 32 caracteres).'),
  nombre: z.string().trim().min(2, 'El nombre del producto es obligatorio.').max(160),
  idCategoria: z.coerce.number().int().positive(),
  idUnidad: z.coerce.number().int().positive(),
  factorConversion: z.coerce.number().positive().default(1),
  activo: z.boolean().optional(),
});

function mapProducto(r: any): Producto {
  return {
    id: Number(r.id_producto),
    sku: r.sku,
    nombre: r.nombre,
    idCategoria: Number(r.id_categoria),
    categoria: r.categoria,
    idUnidad: Number(r.id_unidad),
    unidadCodigo: r.unidad_codigo,
    unidad: r.unidad,
    factorConversion: Number(r.factor_conversion),
    activo: !!r.activo,
    creadoEn: new Date(r.creado_en).toISOString(),
  };
}

const SELECT_PROD = `SELECT p.id_producto, p.sku, p.nombre, p.id_categoria, c.nombre AS categoria, p.id_unidad, um.codigo AS unidad_codigo, um.nombre AS unidad, p.factor_conversion, p.activo, p.creado_en
  FROM productos p JOIN categorias c ON c.id_categoria=p.id_categoria JOIN unidades_medida um ON um.id_unidad=p.id_unidad`;

export async function listarProductos(pool: Pool): Promise<Producto[]> {
  const { rows } = await q(pool, `${SELECT_PROD} ORDER BY p.sku`);
  return rows.map(mapProducto);
}

export async function listarUnidades(pool: Pool): Promise<{ id: number; codigo: string; nombre: string }[]> {
  const { rows } = await q<{ id_unidad: number; codigo: string; nombre: string }>(pool, `SELECT id_unidad, codigo, nombre FROM unidades_medida ORDER BY codigo`);
  return rows.map((r) => ({ id: Number(r.id_unidad), codigo: r.codigo, nombre: r.nombre }));
}

export async function crearProducto(pool: Pool, input: unknown, actor: UsuarioSesion): Promise<Producto> {
  const dto = productoSchema.parse(input);
  try {
    const { rows } = await q(pool,
      `INSERT INTO productos (sku, nombre, id_categoria, id_unidad, factor_conversion, activo)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id_producto`,
      [dto.sku, dto.nombre, dto.idCategoria, dto.idUnidad, dto.factorConversion ?? 1, dto.activo ?? true]);
    const id = Number(rows[0]!.id_producto);
    const prod = (await q(pool, `${SELECT_PROD} WHERE p.id_producto=$1`, [id])).rows[0];
    const p = mapProducto(prod);
    await registrarEvento(pool, { tipo: 'PRODUCTO_CREADO', entidad: 'PRODUCTO', entidadId: p.sku, actor, resumen: `Producto creado: ${p.sku} - ${p.nombre}.`, detalle: { sku: p.sku } });
    return p;
  } catch (e: any) {
    if (e?.code === '23505') throw errores.conflicto('SKU_DUPLICADO', 'Ya existe un producto con ese SKU.');
    if (e?.code === '23503') throw errores.inprocesable('CATALOGO_NO_ENCONTRADO', 'La categoría o unidad indicada no existe.');
    throw e;
  }
}

export async function actualizarProducto(pool: Pool, id: number, input: unknown, actor: UsuarioSesion): Promise<Producto> {
  const dto = productoSchema.partial().refine((v) => Object.keys(v).length > 0, { message: 'Debe enviar al menos un campo para actualizar.' }).parse(input);
  const actual = (await q(pool, `${SELECT_PROD} WHERE p.id_producto=$1`, [id])).rows[0];
  if (!actual) throw errores.noEncontrado('PRODUCTO_NO_ENCONTRADO', 'No se encontró el producto solicitado.');
  const a = mapProducto(actual);
  const merged = {
    sku: dto.sku ?? a.sku,
    nombre: dto.nombre ?? a.nombre,
    idCategoria: dto.idCategoria ?? a.idCategoria,
    idUnidad: dto.idUnidad ?? a.idUnidad,
    factorConversion: dto.factorConversion ?? a.factorConversion,
    activo: dto.activo ?? a.activo,
  };
  try {
    await q(pool,
      `UPDATE productos SET sku=$1, nombre=$2, id_categoria=$3, id_unidad=$4, factor_conversion=$5, activo=$6 WHERE id_producto=$7`,
      [merged.sku, merged.nombre, merged.idCategoria, merged.idUnidad, merged.factorConversion, merged.activo, id]);
    const prod = (await q(pool, `${SELECT_PROD} WHERE p.id_producto=$1`, [id])).rows[0];
    const p = mapProducto(prod);
    await registrarEvento(pool, { tipo: 'PRODUCTO_ACTUALIZADO', entidad: 'PRODUCTO', entidadId: p.sku, actor, resumen: `Producto actualizado: ${p.sku} - ${p.nombre}.`, detalle: { activo: p.activo } });
    return p;
  } catch (e: any) {
    if (e?.code === '23505') throw errores.conflicto('SKU_DUPLICADO', 'Ya existe un producto con ese SKU.');
    if (e?.code === '23503') throw errores.inprocesable('CATALOGO_NO_ENCONTRADO', 'La categoría o unidad indicada no existe.');
    throw e;
  }
}

/* ───────────────────────────── Ubicaciones ──────────────────────────── */

export const ubicacionSchema = z.object({
  codigo: z.string().trim().toUpperCase().min(2).max(16),
  nombre: z.string().trim().min(2).max(120),
  tipo: z.enum(['BODEGA', 'OBRA', 'TIENDA']),
  activo: z.boolean().optional(),
});

function mapUbicacion(r: any): Ubicacion {
  return { id: Number(r.id_ubicacion), codigo: r.codigo, nombre: r.nombre, tipo: r.tipo, activo: !!r.activo };
}

export async function listarUbicaciones(pool: Pool): Promise<Ubicacion[]> {
  const { rows } = await q(pool, `SELECT id_ubicacion, codigo, nombre, tipo, activo FROM ubicaciones ORDER BY codigo`);
  return rows.map(mapUbicacion);
}

export async function crearUbicacion(pool: Pool, input: unknown, actor: UsuarioSesion): Promise<Ubicacion> {
  const dto = ubicacionSchema.parse(input);
  try {
    const { rows } = await q(pool,
      `INSERT INTO ubicaciones (codigo, nombre, tipo, activo) VALUES ($1,$2,$3,$4)
       RETURNING id_ubicacion, codigo, nombre, tipo, activo`,
      [dto.codigo, dto.nombre, dto.tipo, dto.activo ?? true]);
    const u = mapUbicacion(rows[0]);
    await registrarEvento(pool, { tipo: 'UBICACION_CREADA', entidad: 'UBICACION', entidadId: String(u.id), actor, resumen: `Ubicación creada: ${u.codigo} - ${u.nombre}.` });
    return u;
  } catch (e: any) {
    if (e?.code === '23505') throw errores.conflicto('UBICACION_DUPLICADA', 'Ya existe una ubicación con ese código.');
    throw e;
  }
}

export async function actualizarUbicacion(pool: Pool, id: number, input: unknown, actor: UsuarioSesion): Promise<Ubicacion> {
  const dto = ubicacionSchema.partial().refine((v) => Object.keys(v).length > 0, { message: 'Debe enviar al menos un campo para actualizar.' }).parse(input);
  const actual = (await q(pool, `SELECT id_ubicacion, codigo, nombre, tipo, activo FROM ubicaciones WHERE id_ubicacion=$1`, [id])).rows[0];
  if (!actual) throw errores.noEncontrado('UBICACION_NO_ENCONTRADA', 'No se encontró la ubicación solicitada.');
  const a = mapUbicacion(actual);
  const merged = { codigo: dto.codigo ?? a.codigo, nombre: dto.nombre ?? a.nombre, tipo: dto.tipo ?? a.tipo, activo: dto.activo ?? a.activo };
  try {
    const { rows } = await q(pool,
      `UPDATE ubicaciones SET codigo=$1, nombre=$2, tipo=$3, activo=$4 WHERE id_ubicacion=$5 RETURNING id_ubicacion, codigo, nombre, tipo, activo`,
      [merged.codigo, merged.nombre, merged.tipo, merged.activo, id]);
    const u = mapUbicacion(rows[0]);
    await registrarEvento(pool, { tipo: 'UBICACION_ACTUALIZADA', entidad: 'UBICACION', entidadId: String(id), actor, resumen: `Ubicación actualizada: ${u.codigo} - ${u.nombre}.`, detalle: { activo: u.activo } });
    return u;
  } catch (e: any) {
    if (e?.code === '23505') throw errores.conflicto('UBICACION_DUPLICADA', 'Ya existe una ubicación con ese código.');
    throw e;
  }
}
