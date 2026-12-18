import pino from 'pino';

export type Logger = pino.Logger;

export function crearLogger(level: string): Logger {
  return pino({
    level,
    base: { servicio: 'construmax-api' },
    redact: {
      paths: ['req.headers.authorization', 'req.headers.cookie', 'password', '*.password', '*.password_hash'],
      censor: '[redactado]',
    },
  });
}
