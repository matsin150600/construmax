import type { ErrorRequestHandler, RequestHandler } from 'express';
import type { Pool } from 'pg';
import { esHttpError } from '../lib/errors';
import type { Logger } from '../lib/logger';
import { registrarEventoAislado } from '../modules/auditoria/auditoria.repo';

export function manejadorNoEncontrado(): RequestHandler {
  return (req, res) => {
    res.status(404).json({
      error: {
        codigo: 'RUTA_NO_ENCONTRADA',
        mensaje: `No existe la ruta ${req.method} ${req.path}.`,
      },
    });
  };
}

function esErrorJsonMalFormado(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { type?: string }).type === 'entity.parse.failed'
  );
}

/**
 * Manejador central de errores. Contrato de salida:
 *   { error: { codigo, mensaje, detalles? } }
 *  · 401 no autenticado / credenciales inválidas
 *  · 403 rol sin permisos (se registra en auditoría como acceso denegado)
 *  · 404 recurso inexistente
 *  · 409 conflicto de estado o idempotencia
 *  · 422 validación de DTO o regla de negocio
 *  · 500 error inesperado (se registra sin exponer detalles internos)
 */
export function manejadorErrores(pool: Pool, logger: Logger): ErrorRequestHandler {
  return (err, req, res, _next) => {
    if (res.headersSent) return;

    if (esErrorJsonMalFormado(err)) {
      res.status(422).json({
        error: { codigo: 'JSON_INVALIDO', mensaje: 'El cuerpo de la solicitud no es un JSON válido.' },
      });
      return;
    }

    if (esHttpError(err)) {
      if (err.status === 403 && req.usuario) {
        void registrarEventoAislado(pool, {
          tipo: 'ACCESO_DENEGADO',
          entidad: 'RUTA',
          entidadId: `${req.method} ${req.path}`.slice(0, 64),
          actor: req.usuario,
          resultado: 'RECHAZADO',
          codigoError: err.codigo,
          resumen: `Acceso denegado a ${req.method} ${req.path}: ${err.message}`,
          detalle: { metodo: req.method, ruta: req.path, rol: req.usuario.rol },
        });
      }
      res.status(err.status).json({
        error: {
          codigo: err.codigo,
          mensaje: err.message,
          ...(err.detalles !== undefined ? { detalles: err.detalles } : {}),
        },
      });
      return;
    }

    const pgError = err as { code?: string; constraint?: string; detail?: string };

    // Salvaguarda ante carreras exóticas sobre la PK del kardex.
    if (pgError?.code === '23505' && pgError.constraint === 'movimientos_kardex_pkey') {
      res.status(409).json({
        error: {
          codigo: 'ID_MOVIMIENTO_CONFLICTO',
          mensaje: 'El identificador de la operación ya fue utilizado. Consulte el movimiento para recuperar el resultado.',
        },
      });
      return;
    }

    // Interbloqueos o fallos de serialización: el cliente puede reintentar con
    // el mismo identificador de operación sin duplicar el ingreso.
    if (pgError?.code === '40P01' || pgError?.code === '40001') {
      res.status(409).json({
        error: {
          codigo: 'CONFLICTO_CONCURRENTE',
          mensaje: 'La operación coincidió con otro cambio simultáneo. Reintente con el mismo identificador.',
        },
      });
      return;
    }

    // Restricciones de integridad de la base de datos (última línea de defensa).
    if (pgError?.code && ['23502', '23503', '23514', '22P02', '22003'].includes(pgError.code)) {
      logger.warn({ codigo: pgError.code, restriccion: pgError.constraint }, 'Restricción de base de datos violada');
      res.status(422).json({
        error: {
          codigo: 'REGLA_DE_DATOS',
          mensaje: 'La operación no cumple una regla de integridad de los datos.',
        },
      });
      return;
    }

    logger.error({ err }, 'Error no controlado');
    res.status(500).json({
      error: { codigo: 'ERROR_INTERNO', mensaje: 'Ocurrió un error inesperado. Intente nuevamente.' },
    });
  };
}
