import pg from 'pg';
import { cargarArchivosEnv, obtenerDatabaseUrl } from '../config/env';
import { leerSeedSql } from '../db/paths';

const { Client } = pg;

async function main(): Promise<void> {
  cargarArchivosEnv();
  const databaseUrl = obtenerDatabaseUrl();

  // Los datos de ejemplo NUNCA deben cargarse en producción por accidente.
  if (process.env.NODE_ENV === 'production' && process.env.FORCE_SEED !== '1') {
    console.error('Semilla bloqueada: NODE_ENV=production. Use FORCE_SEED=1 solo si realmente desea reiniciar los datos de demostración.');
    process.exit(1);
  }

  const client = new Client({ connectionString: databaseUrl, application_name: 'construmax-seed' });
  await client.connect();
  try {
    const sql = leerSeedSql();
    await client.query('BEGIN');
    try {
      await client.query(sql);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
    console.log('Semilla aplicada correctamente (datos de demostración).');
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error('Error al aplicar la semilla:', error instanceof Error ? error.message : error);
  process.exit(1);
});
