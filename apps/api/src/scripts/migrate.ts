import pg from 'pg';
import { cargarArchivosEnv, obtenerDirectDatabaseUrl, obtenerSslMode } from '../config/env';
import { leerMigraciones } from '../db/paths';
import { asegurarBaseDatos, configuracionConexion } from '../db/pool';

const { Client } = pg;

async function main(): Promise<void> {
  cargarArchivosEnv();
  const databaseUrl = obtenerDirectDatabaseUrl();
  const sslMode = obtenerSslMode();
  const reset = process.argv.includes('--reset');

  await asegurarBaseDatos(databaseUrl, sslMode);

  const client = new Client(configuracionConexion(databaseUrl, sslMode, 'construmax-migrate'));
  await client.connect();

  try {
    if (reset) {
      console.log('Reiniciando esquema public (--reset)…');
      await client.query('DROP SCHEMA IF EXISTS public CASCADE');
      await client.query('CREATE SCHEMA public');
    }

    await client.query(`
      CREATE TABLE IF NOT EXISTS public.migraciones_aplicadas (
        nombre       text PRIMARY KEY,
        aplicada_en  timestamptz NOT NULL DEFAULT now()
      )
    `);

    const aplicadas = await client.query<{ nombre: string }>('SELECT nombre FROM public.migraciones_aplicadas');
    const yaAplicadas = new Set(aplicadas.rows.map((f) => f.nombre));
    const migraciones = leerMigraciones();

    // Si la tabla de control está vacía pero el esquema ya tiene tablas (por
    // ejemplo, una base creada antes de existir el control de migraciones), no
    // se reaplica nada a ciegas: se avisa y se sale.
    let pendientes = migraciones.filter((m) => !yaAplicadas.has(m.nombre));
    if (!reset && yaAplicadas.size === 0) {
      const existentes = await client.query<{ existe: boolean }>(
        "SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'productos') AS existe",
      );
      if (existentes.rows[0]?.existe) {
        console.log('El esquema ya contiene tablas pero no hay registro de migraciones. Use --reset en desarrollo.');
        pendientes = [];
      }
    }

    for (const migracion of pendientes) {
      await client.query('BEGIN');
      try {
        await client.query(migracion.sql);
        await client.query('INSERT INTO public.migraciones_aplicadas (nombre) VALUES ($1)', [migracion.nombre]);
        await client.query('COMMIT');
        console.log(`Aplicada: ${migracion.nombre}`);
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }

    if (pendientes.length === 0) {
      console.log('No hay migraciones pendientes.');
    } else {
      console.log(`Migraciones aplicadas: ${pendientes.length}`);
    }
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error('Error al migrar:', error instanceof Error ? error.message : error);
  process.exit(1);
});
