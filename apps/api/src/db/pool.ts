import pg from 'pg';
import type { DbSslMode } from '../config/env';
import { q, type Db } from './query';

const { Pool } = pg;

// NUMERIC(12,3) se devuelve como string para no perder precisión; los servicios
// lo convierten con Decimal.js / helpers de numeros.ts.
pg.types.setTypeParser(1700, (valor) => valor);

/**
 * Decide si la conexión debe usar TLS.
 *  · `disable` → sin SSL.
 *  · `require` → SSL (certificado no verificado, habitual en poolers gestionados).
 *  · `auto`    → SSL si el host es de Supabase o la URL trae `sslmode=require`.
 */
export function usaSsl(databaseUrl: string, sslMode: DbSslMode = 'auto'): boolean {
  if (sslMode === 'disable') return false;
  if (sslMode === 'require') return true;
  if (/[?&]sslmode=(require|verify-ca|verify-full)/i.test(databaseUrl)) return true;
  try {
    const host = new URL(databaseUrl).hostname.toLowerCase();
    return host.endsWith('.supabase.co') || host.endsWith('.supabase.com') || host.endsWith('.pooler.supabase.com');
  } catch {
    return false;
  }
}

/** Configuración común de conexión para Pool/Client (SSL + application_name). */
export function configuracionConexion(
  databaseUrl: string,
  sslMode: DbSslMode = 'auto',
  applicationName = 'construmax-api',
): pg.ClientConfig {
  return {
    connectionString: databaseUrl,
    application_name: applicationName,
    ...(usaSsl(databaseUrl, sslMode) ? { ssl: { rejectUnauthorized: false } } : {}),
  };
}

export function crearPool(databaseUrl: string, max = 10, sslMode: DbSslMode = 'auto'): pg.Pool {
  return new Pool({
    ...configuracionConexion(databaseUrl, sslMode, 'construmax-api'),
    max,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
}

/**
 * Garantiza que exista la base de datos indicada (p. ej. `construmax` o
 * `construmax_test`). Se conecta a la base de mantenimiento `postgres` del
 * mismo servidor y la crea en UTF8 si falta. Si la base ya existe no requiere
 * privilegios de creación.
 */
export async function asegurarBaseDatos(databaseUrl: string, sslMode: DbSslMode = 'auto'): Promise<void> {
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    return; // URL no estándar: la conexión normal reportará el error.
  }
  const nombre = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!nombre || nombre === 'postgres' || nombre === 'template1') return;
  if (!/^[A-Za-z0-9_][A-Za-z0-9_-]*$/.test(nombre)) return;

  const adminUrl = new URL(databaseUrl);
  adminUrl.pathname = '/postgres';
  const admin = new pg.Client(configuracionConexion(adminUrl.toString(), sslMode, 'construmax-db-admin'));
  await admin.connect();
  try {
    const existe = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [nombre]);
    if ((existe.rowCount ?? 0) === 0) {
      await admin.query(`CREATE DATABASE "${nombre}" WITH ENCODING 'UTF8' TEMPLATE template0`);
    }
  } finally {
    await admin.end();
  }
}

/**
 * Ejecuta `fn` dentro de una transacción ACID. Ante cualquier error hace
 * ROLLBACK y propaga la excepción original.
 */
export async function enTransaccion<T>(pool: pg.Pool, fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const resultado = await fn(client);
    await client.query('COMMIT');
    return resultado;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Si la conexión ya está rota, el ROLLBACK implícito lo hace PostgreSQL.
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function baseDatosDisponible(pool: pg.Pool): Promise<boolean> {
  try {
    await q(pool as unknown as Db, 'SELECT 1');
    return true;
  } catch {
    return false;
  }
}

export type { Db };
