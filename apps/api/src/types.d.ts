import type { UsuarioSesion } from '@construmax/domain';

declare global {
  namespace Express {
    interface Request {
      usuario?: UsuarioSesion;
    }
  }
}

export {};
