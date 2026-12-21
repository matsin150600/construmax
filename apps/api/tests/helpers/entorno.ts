import pg from 'pg';
import request from 'supertest';
import type { Express } from 'express';
import { crearApp } from '../../src/app';
import type { ConfigApi } from '../../src/config/env';
import { leerMigraciones, leerSeedSql } from '../../src/db/paths';
import { asegurarBaseDatos, configuracionConexion, crearPool } from '../../src/db/pool';
import { obtenerSslMode } from '../../src/config/env';
import { crearLogger } from '../../src/lib/logger';

/**
 * Pruebas de integración contra un PostgreSQL real.
 * Variables:
 *   TEST_DATABASE_URL  (por defecto postgres://postgres:postgres@localhost:5433/construmax_test)
 * El esquema public de esa base se recrea al inicio de cada archivo de prueba.
 */
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5433/construmax_test';

export const configPrueba: ConfigApi = {
  nodeEnv: 'test',
  puerto: 0,
  databaseUrl: TEST_DATABASE_URL,
  dbSsl: 'auto',
  jwtSecret: 'secreto-de-pruebas-construmax-2026-0123456789abcdef',
  sessionTtlMinutos: 60,
  corsOrigins: [],
  logLevel: 'silent',
  trustProxy: 0,
  ai: { apiUrl: null, apiKey: null, modelo: 'gpt-4o-mini', timeoutMs: 8000 },
};

export const CREDENCIALES = {
  ALMACEN: { email: 'almacen@construmax.pe', password: 'Almacen#2026' },
  COMPRAS: { email: 'compras@construmax.pe', password: 'Compras#2026' },
  VENTAS: { email: 'ventas@construmax.pe', password: 'Ventas#2026' },
  ADMIN: { email: 'admin@construmax.pe', password: 'Admin#2026' },
} as const;

export type RolPrueba = keyof typeof CREDENCIALES;

export interface EntornoPrueba {
  pool: pg.Pool;
  app: Express;
  /** Vuelve a dejar la base exactamente en el estado de la semilla. */
  reiniciar(): Promise<void>;
  cerrar(): Promise<void>;
}

export async function crearEntorno(): Promise<EntornoPrueba> {
  const sslMode = obtenerSslMode();
  await asegurarBaseDatos(TEST_DATABASE_URL, sslMode);

  const admin = new pg.Client(
    configuracionConexion(TEST_DATABASE_URL, sslMode, 'construmax-test-admin'),
  );
  await admin.connect();
  await admin.query('DROP SCHEMA IF EXISTS public CASCADE');
  await admin.query('CREATE SCHEMA public');
  await admin.end();

  const pool = crearPool(TEST_DATABASE_URL, 20, sslMode);
  const client = await pool.connect();
  try {
    for (const migracion of leerMigraciones()) {
      await client.query('BEGIN');
      try {
        await client.query(migracion.sql);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }
  } finally {
    client.release();
  }

  const app = crearApp({ pool, config: configPrueba, logger: crearLogger('silent') });
  const seedSql = leerSeedSql();

  const reiniciar = async (): Promise<void> => {
    const conexion = await pool.connect();
    try {
      await conexion.query('BEGIN');
      try {
        await conexion.query(seedSql);
        await conexion.query('COMMIT');
      } catch (error) {
        await conexion.query('ROLLBACK');
        throw error;
      }
    } finally {
      conexion.release();
    }
  };

  await reiniciar();

  return {
    pool,
    app,
    reiniciar,
    cerrar: async () => {
      await pool.end();
    },
  };
}

export async function iniciarSesion(app: Express, rol: RolPrueba): Promise<string> {
  const { email, password } = CREDENCIALES[rol];
  const res = await request(app).post('/api/auth/login').send({ email, password });
  if (res.status !== 200 || typeof res.body?.token !== 'string') {
    throw new Error(`No se pudo iniciar sesión como ${rol}: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.token as string;
}

export async function tokensPorRol(app: Express): Promise<Record<RolPrueba, string>> {
  const [ALMACEN, COMPRAS, VENTAS, ADMIN] = await Promise.all([
    iniciarSesion(app, 'ALMACEN'),
    iniciarSesion(app, 'COMPRAS'),
    iniciarSesion(app, 'VENTAS'),
    iniciarSesion(app, 'ADMIN'),
  ]);
  return { ALMACEN, COMPRAS, VENTAS, ADMIN };
}

export function auth(token: string): { Authorization: string } {
  return { Authorization: `Bearer ${token}` };
}

/** Ejecuta una consulta SQL directa para verificar el estado persistido. */
export async function sql<T extends pg.QueryResultRow = pg.QueryResultRow>(
  pool: pg.Pool,
  texto: string,
  params: unknown[] = [],
): Promise<T[]> {
  const res = await pool.query<T>(texto, params);
  return res.rows;
}
