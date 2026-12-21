import { z } from 'zod';
import { cantidadPositiva, idMovimientoSchema } from '../../lib/validation';

export const recepcionSchema = z.object({
  idMov: idMovimientoSchema,
  idOc: z
    .string({ error: 'Debe indicar la orden de compra.' })
    .trim()
    .transform((v) => v.toUpperCase())
    .refine((v) => /^OC-[0-9]{4}-[0-9]{4,6}$/.test(v), 'La orden de compra debe tener el formato OC-AAAA-NNNN.'),
  numLinea: z
    .number({ error: 'Debe indicar el número de línea.' })
    .int('El número de línea debe ser entero.')
    .min(1, 'El número de línea debe ser mayor o igual a 1.')
    .max(32767, 'El número de línea excede el máximo permitido.'),
  cantidad: cantidadPositiva,
  observacion: z.string().trim().max(300, 'La observación admite como máximo 300 caracteres.').optional(),
});

export type RecepcionDto = z.infer<typeof recepcionSchema>;

export const salidaSchema = z.object({
  idMov: idMovimientoSchema,
  sku: z
    .string({ error: 'Debe indicar el producto.' })
    .trim()
    .transform((v) => v.toUpperCase())
    .refine((v) => /^[A-Z0-9][A-Z0-9-]{1,31}$/.test(v), 'El código de producto no es válido.'),
  cantidad: cantidadPositiva,
  motivo: z.string().trim().max(300, 'El motivo admite como máximo 300 caracteres.').optional(),
});

export type SalidaDto = z.infer<typeof salidaSchema>;

export const nuevaOrdenSchema = z.object({
  idMov: idMovimientoSchema.optional(),
  idProveedor: z
    .number({ error: 'Debe seleccionar un proveedor.' })
    .int('El proveedor no es válido.')
    .positive('Debe seleccionar un proveedor.'),
  observacion: z.string().trim().max(500, 'La observación admite como máximo 500 caracteres.').optional(),
  lineas: z
    .array(
      z.object({
        sku: z
          .string({ error: 'Debe indicar el producto.' })
          .trim()
          .transform((v) => v.toUpperCase())
          .refine((v) => /^[A-Z0-9][A-Z0-9-]{1,31}$/.test(v), 'El código de producto no es válido.'),
        cantidad: cantidadPositiva,
        precioUnitario: z
          .number({ error: 'Debe indicar el precio unitario.' })
          .refine((v) => Number.isFinite(v), 'El precio debe ser un número válido.')
          .nonnegative('El precio unitario no puede ser negativo.')
          .max(999_999_999.999, 'El precio excede el máximo permitido.')
          .refine((v) => Math.abs(v * 1000 - Math.round(v * 1000)) < 1e-6, 'El precio admite como máximo 3 decimales.'),
      }),
    )
    .min(1, 'La orden debe tener al menos una línea.')
    .max(30, 'La orden admite como máximo 30 líneas.'),
});

export type NuevaOrdenDto = z.infer<typeof nuevaOrdenSchema>;
