import path from 'node:path';
import fs from 'node:fs';
import dotenv from 'dotenv';
import { z } from 'zod';

/** Carga .env desde el directorio actual y, si no existe, desde la raíz del monorepo. */
export function cargarArchivosEnv(): void {
  const candidatos = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(process.cwd(), '.env.local'),
    path.resolve(process.cwd(), '..', '..', '.env'),
  ];
  for (const archivo of candidatos) {
    if (fs.existsSync(archivo)) {
      dotenv.config({ path: archivo, override: false, quiet: true });
    }
  }
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL es obligatoria'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET debe tener al menos 32 caracteres'),
  SESSION_TTL_MINUTES: z.coerce.number().int().positive().default(480),
  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  TRUST_PROXY: z.coerce.number().int().default(1),
});

export interface ConfigApi {
  nodeEnv: 'development' | 'test' | 'production';
  puerto: number;
  databaseUrl: string;
  jwtSecret: string;
  sessionTtlMinutos: number;
  corsOrigins: string[];
  logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
  trustProxy: number;
}

export function cargarConfig(env: NodeJS.ProcessEnv = process.env): ConfigApi {
  const parseado = envSchema.safeParse(env);
  if (!parseado.success) {
    const detalle = parseado.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Configuración de entorno inválida: ${detalle}`);
  }
  const v = parseado.data;
  return {
    nodeEnv: v.NODE_ENV,
    puerto: v.PORT,
    databaseUrl: v.DATABASE_URL,
    jwtSecret: v.JWT_SECRET,
    sessionTtlMinutos: v.SESSION_TTL_MINUTES,
    corsOrigins: v.CORS_ORIGINS.split(',')
      .map((o) => o.trim())
      .filter(Boolean),
    logLevel: v.LOG_LEVEL,
    trustProxy: v.TRUST_PROXY,
  };
}

export function obtenerDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  cargarArchivosEnv();
  const url = env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL es obligatoria para ejecutar este comando.');
  return url;
}
