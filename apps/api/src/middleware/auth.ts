import type { RequestHandler } from 'express';
import type { Pool } from 'pg';
import type { Rol } from '@construmax/domain';
import { errores } from '../lib/errors';
import { verificarToken } from '../lib/jwt';
import { obtenerUsuarioActivo } from '../modules/auth/auth.service';

/**
 * Verifica el token Bearer, comprueba que el usuario siga activo en la base de
 * datos y adjunta `req.usuario`. El rol SIEMPRE se toma de la base de datos,
 * no del token, para que un cambio de rol surta efecto de inmediato.
 */
export function autenticar(pool: Pool, jwtSecret: string): RequestHandler {
  return async (req, _res, next) => {
    try {
      const cabecera = req.headers.authorization;
      if (!cabecera || !cabecera.startsWith('Bearer ')) {
        throw errores.noAutenticado();
      }
      const token = cabecera.slice('Bearer '.length).trim();
      const payload = await verificarToken(token, jwtSecret);
      if (!payload) {
        throw errores.noAutenticado('Su sesión expiró o no es válida. Inicie sesión nuevamente.');
      }
      const usuario = await obtenerUsuarioActivo(pool, payload.id);
      if (!usuario) {
        throw errores.noAutenticado('Su usuario ya no está activo.');
      }
      req.usuario = usuario;
      next();
    } catch (error) {
      next(error);
    }
  };
}

/** Control de acceso por rol en el servidor (nunca se confía en el cliente). */
export function requerirRol(...roles: Rol[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.usuario) {
      next(errores.noAutenticado());
      return;
    }
    if (!roles.includes(req.usuario.rol)) {
      next(errores.prohibido('Su rol no tiene permisos para realizar esta acción.'));
      return;
    }
    next();
  };
}
