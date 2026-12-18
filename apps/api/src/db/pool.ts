import pg from 'pg';
import { q, type Db } from './query';

const { Pool } = pg;

// NUMERIC(12,3) se devuelve como string para no perder precisión; los servicios
// lo convierten con Decimal.js / helpers de numeros.ts.
pg.types.setTypeParser(1700, (valor) => valor);

export function crearPool(databaseUrl: string, max = 10): pg.Pool {
  return new Pool({
    connectionString: databaseUrl,
    max,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    application_name: 'construmax-api',
  });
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
