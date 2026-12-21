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

/** Convierte cadenas vacías del .env (p. ej. `AI_API_KEY=`) en `undefined`. */
const vacioAUndefined = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((valor) => {
    if (typeof valor === 'string' && valor.trim() === '') return undefined;
    return valor;
  }, schema);

const dbSslSchema = z.enum(['auto', 'require', 'disable']);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL es obligatoria'),
  // URL directa (session pooler 5432 en Supabase) para migraciones y semillas.
  DIRECT_URL: vacioAUndefined(z.string().min(1).optional()),
  DB_SSL: vacioAUndefined(dbSslSchema.optional()).default('auto'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET debe tener al menos 32 caracteres'),
  SESSION_TTL_MINUTES: z.coerce.number().int().positive().default(480),
  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  // Capa de IA opcional del asistente. Sin AI_API_KEY el asistente es 100 % determinista.
  AI_API_URL: vacioAUndefined(z.string().url('AI_API_URL debe ser una URL válida').optional()),
  AI_API_KEY: vacioAUndefined(z.string().min(1).optional()),
  AI_MODEL: vacioAUndefined(z.string().min(1).optional()).default('gpt-4o-mini'),
  AI_TIMEOUT_MS: z.coerce.number().int().positive().max(60_000).default(8000),
});

export type DbSslMode = z.infer<typeof dbSslSchema>;

export interface ConfigIa {
  apiUrl: string | null;
  apiKey: string | null;
  modelo: string;
  timeoutMs: number;
}

export interface ConfigApi {
  nodeEnv: 'development' | 'test' | 'production';
  puerto: number;
  databaseUrl: string;
  directUrl?: string;
  dbSsl: DbSslMode;
  jwtSecret: string;
  sessionTtlMinutos: number;
  corsOrigins: string[];
  logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
  trustProxy: number;
  ai: ConfigIa;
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
    directUrl: v.DIRECT_URL,
    dbSsl: v.DB_SSL,
    jwtSecret: v.JWT_SECRET,
    sessionTtlMinutos: v.SESSION_TTL_MINUTES,
    corsOrigins: v.CORS_ORIGINS.split(',')
      .map((o) => o.trim())
      .filter(Boolean),
    logLevel: v.LOG_LEVEL,
    trustProxy: v.TRUST_PROXY,
    ai: {
      apiUrl: v.AI_API_URL ?? null,
      apiKey: v.AI_API_KEY ?? null,
      modelo: v.AI_MODEL,
      timeoutMs: v.AI_TIMEOUT_MS,
    },
  };
}

export function obtenerSslMode(env: NodeJS.ProcessEnv = process.env): DbSslMode {
  const parseado = dbSslSchema.safeParse(env.DB_SSL);
  return parseado.success ? parseado.data : 'auto';
}

export function obtenerDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  cargarArchivosEnv();
  const url = env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL es obligatoria para ejecutar este comando.');
  return url;
}

/**
 * URL para migraciones y semillas: prefiere DIRECT_URL (conexión directa o
 * session pooler en Supabase) y cae a DATABASE_URL en local.
 */
export function obtenerDirectDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  cargarArchivosEnv();
  const url = env.DIRECT_URL || env.DATABASE_URL;
  if (!url) throw new Error('DIRECT_URL o DATABASE_URL es obligatoria para ejecutar este comando.');
  return url;
}
