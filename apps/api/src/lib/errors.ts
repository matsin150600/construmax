/**
 * Errores HTTP tipados. El manejador central los serializa con el contrato:
 *   { error: { codigo, mensaje, detalles? } }
 */
export class HttpError extends Error {
  readonly status: number;
  readonly codigo: string;
  readonly detalles?: unknown;

  constructor(status: number, codigo: string, mensaje: string, detalles?: unknown) {
    super(mensaje);
    this.name = 'HttpError';
    this.status = status;
    this.codigo = codigo;
    this.detalles = detalles;
  }
}

export const errores = {
  noAutenticado: (mensaje = 'Debe iniciar sesión para continuar.') =>
    new HttpError(401, 'NO_AUTENTICADO', mensaje),
  credencialesInvalidas: () =>
    new HttpError(401, 'CREDENCIALES_INVALIDAS', 'Correo o contraseña incorrectos.'),
  prohibido: (mensaje = 'No tiene permisos para realizar esta acción.') =>
    new HttpError(403, 'ACCESO_DENEGADO', mensaje),
  noEncontrado: (codigo: string, mensaje: string) => new HttpError(404, codigo, mensaje),
  conflicto: (codigo: string, mensaje: string, detalles?: unknown) =>
    new HttpError(409, codigo, mensaje, detalles),
  inprocesable: (codigo: string, mensaje: string, detalles?: unknown) =>
    new HttpError(422, codigo, mensaje, detalles),
};

export function esHttpError(error: unknown): error is HttpError {
  return error instanceof HttpError;
}
