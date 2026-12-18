import crypto from 'node:crypto';
import express, { type Express } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { pinoHttp } from 'pino-http';
import type { Pool } from 'pg';
import type { ConfigApi } from './config/env';
import { baseDatosDisponible } from './db/pool';
import { crearLogger, type Logger } from './lib/logger';
import { manejadorErrores, manejadorNoEncontrado } from './middleware/error-handler';
import { crearRutas } from './routes';

export interface OpcionesApp {
  pool: Pool;
  config: ConfigApi;
  logger?: Logger;
}

/**
 * Construye la aplicación Express completa (sin abrir el puerto). Se usa tanto
 * en `server.ts` como en las pruebas de integración con Supertest.
 */
export function crearApp({ pool, config, logger }: OpcionesApp): Express {
  const log = logger ?? crearLogger(config.logLevel);
  const app = express();

  app.disable('x-powered-by');
  // Detrás del proxy inverso (Nginx) se confía en X-Forwarded-* para IP y HTTPS.
  if (config.trustProxy > 0) app.set('trust proxy', config.trustProxy);

  app.use(helmet());
  app.use(
    cors({
      origin(origin, callback) {
        // Las llamadas sin Origin son servidor-a-servidor (proxy de Next) o herramientas.
        if (!origin || config.corsOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      methods: ['GET', 'POST', 'PUT', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key'],
      exposedHeaders: ['Idempotent-Replay'],
      maxAge: 600,
    }),
  );
  app.use(express.json({ limit: '256kb' }));

  if (config.logLevel !== 'silent') {
    app.use(
      pinoHttp({
        logger: log,
        genReqId: (req, res) => {
          const existente = req.headers['x-request-id'];
          const id = typeof existente === 'string' && existente.length <= 64 ? existente : crypto.randomUUID();
          res.setHeader('X-Request-Id', id);
          return id;
        },
        autoLogging: {
          ignore: (req) => req.url === '/healthz' || req.url === '/readyz',
        },
        customLogLevel: (_req, res, err) => {
          if (err || res.statusCode >= 500) return 'error';
          if (res.statusCode >= 400) return 'warn';
          return 'info';
        },
        serializers: {
          req(req) {
            return { id: req.id, method: req.method, url: req.url };
          },
          res(res) {
            return { statusCode: res.statusCode };
          },
        },
      }),
    );
  }

  /* ────────────────────── Sondas de salud ─────────────────────── */

  app.get('/healthz', (_req, res) => {
    res.json({ estado: 'ok', servicio: 'construmax-api', hora: new Date().toISOString() });
  });

  app.get('/readyz', async (_req, res) => {
    const ok = await baseDatosDisponible(pool);
    res.status(ok ? 200 : 503).json({
      estado: ok ? 'listo' : 'no_listo',
      baseDatos: ok ? 'conectada' : 'no disponible',
      hora: new Date().toISOString(),
    });
  });

  /* ───────────────────────── API REST ─────────────────────────── */

  app.use('/api', crearRutas(pool, config, log));

  app.use(manejadorNoEncontrado());
  app.use(manejadorErrores(pool, log));

  return app;
}
