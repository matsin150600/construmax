import { z } from 'zod';
import { errores } from './errors';

/** Valida un DTO con Zod y lanza 422 DATOS_INVALIDOS con el detalle por campo. */
export function validar<T>(schema: z.ZodType<T>, data: unknown): T {
  const resultado = schema.safeParse(data ?? {});
  if (!resultado.success) {
    const detalles = resultado.error.issues.map((issue) => ({
      campo: issue.path.length ? issue.path.join('.') : '(cuerpo)',
      mensaje: issue.message,
    }));
    throw errores.inprocesable(
      'DATOS_INVALIDOS',
      'Los datos enviados no son válidos. Revise los campos indicados.',
      detalles,
    );
  }
  return resultado.data;
}

const admiteTresDecimales = (valor: number): boolean => Math.abs(valor * 1000 - Math.round(valor * 1000)) < 1e-6;
const esFinito = (valor: number): boolean => Number.isFinite(valor);
const MAX_NUMERICO = 999_999_999.999;

export const cantidadPositiva = z
  .number({ error: 'Debe indicar una cantidad numérica.' })
  .refine(esFinito, 'La cantidad debe ser un número válido.')
  .positive('La cantidad debe ser mayor que cero.')
  .max(MAX_NUMERICO, 'La cantidad excede el máximo permitido.')
  .refine(admiteTresDecimales, 'La cantidad admite como máximo 3 decimales.');

export const cantidadNoNegativa = z
  .number({ error: 'Debe indicar un número.' })
  .refine(esFinito, 'Debe ser un número válido.')
  .nonnegative('El valor no puede ser negativo.')
  .max(MAX_NUMERICO, 'El valor excede el máximo permitido.')
  .refine(admiteTresDecimales, 'El valor admite como máximo 3 decimales.');

export const numeroPositivo = z
  .number({ error: 'Debe indicar un número.' })
  .refine(esFinito, 'Debe ser un número válido.')
  .positive('Debe ser mayor que cero.')
  .max(MAX_NUMERICO, 'El valor excede el máximo permitido.');

export const idMovimientoSchema = z
  .string({ error: 'Debe indicar el identificador de la operación.' })
  .trim()
  .min(4, 'El identificador debe tener al menos 4 caracteres.')
  .max(48, 'El identificador admite como máximo 48 caracteres.')
  .transform((v) => v.toUpperCase())
  .refine(
    (v) => /^[A-Z0-9][A-Z0-9._-]{3,47}$/.test(v),
    'Use entre 4 y 48 caracteres: letras, números, punto, guion o guion bajo (sin espacios).',
  );

export const limiteQuerySchema = z.coerce
  .number({ error: 'El límite debe ser numérico.' })
  .int('Debe ser un número entero.')
  .min(1, 'Debe ser al menos 1.')
  .max(500, 'El máximo es 500.')
  .default(100);
