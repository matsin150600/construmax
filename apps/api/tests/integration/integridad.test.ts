import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { crearEntorno, sql, type EntornoPrueba } from '../helpers/entorno';

let entorno: EntornoPrueba;

beforeAll(async () => {
  entorno = await crearEntorno();
});

beforeEach(async () => {
  await entorno.reiniciar();
});

afterAll(async () => {
  await entorno.cerrar();
});

interface ErrorPg {
  code?: string;
  message?: string;
}

async function errorDe(promesa: Promise<unknown>): Promise<ErrorPg> {
  try {
    await promesa;
  } catch (error) {
    return error as ErrorPg;
  }
  throw new Error('La consulta debía fallar y no falló.');
}

describe('kardex y auditoría append-only', () => {
  it('rechaza UPDATE, DELETE y TRUNCATE sobre movimientos_kardex', async () => {
    const { pool } = entorno;

    const update = await errorDe(
      pool.query(`UPDATE movimientos_kardex SET motivo = 'alterado' WHERE id_mov = 'REC-2026-0001'`),
    );
    expect(update.code).toBe('23001');
    expect(update.message).toMatch(/append-only/i);

    const del = await errorDe(pool.query(`DELETE FROM movimientos_kardex WHERE id_mov = 'REC-2026-0001'`));
    expect(del.code).toBe('23001');
    expect(del.message).toMatch(/append-only/i);

    // CASCADE es necesario porque discrepancias referencia a movimientos_kardex;
    // el trigger BEFORE TRUNCATE se dispara antes de modificar nada.
    const truncate = await errorDe(pool.query('TRUNCATE TABLE movimientos_kardex CASCADE'));
    expect(truncate.code).toBe('23001');
    expect(truncate.message).toMatch(/append-only/i);

    const filas = await sql<{ total: string }>(pool, 'SELECT COUNT(*) AS total FROM movimientos_kardex');
    expect(Number(filas[0]?.total)).toBe(9);
  });

  it('rechaza UPDATE, DELETE y TRUNCATE sobre eventos_auditoria', async () => {
    const { pool } = entorno;

    const update = await errorDe(pool.query(`UPDATE eventos_auditoria SET resumen = 'alterado'`));
    expect(update.code).toBe('23001');
    expect(update.message).toMatch(/append-only/i);

    const del = await errorDe(pool.query('DELETE FROM eventos_auditoria'));
    expect(del.code).toBe('23001');

    const truncate = await errorDe(pool.query('TRUNCATE TABLE eventos_auditoria'));
    expect(truncate.code).toBe('23001');

    const filas = await sql<{ total: string }>(pool, 'SELECT COUNT(*) AS total FROM eventos_auditoria');
    expect(Number(filas[0]?.total)).toBeGreaterThan(0);
  });

  it('el seed puede reaplicarse (reiniciar) sin dejar los triggers deshabilitados', async () => {
    const { pool } = entorno;

    await entorno.reiniciar();
    await entorno.reiniciar();

    const triggers = await sql<{ tgname: string; tgenabled: string }>(
      pool,
      `SELECT tgname, tgenabled FROM pg_trigger
       WHERE NOT tgisinternal AND tgname LIKE 'trg_%'
       ORDER BY tgname`,
    );
    expect(triggers.map((t) => t.tgname)).toEqual([
      'trg_auditoria_sin_truncate',
      'trg_auditoria_sin_update_delete',
      'trg_kardex_sin_truncate',
      'trg_kardex_sin_update_delete',
    ]);
    expect(triggers.every((t) => t.tgenabled === 'O')).toBe(true);

    const update = await errorDe(pool.query(`UPDATE movimientos_kardex SET motivo = 'x'`));
    expect(update.code).toBe('23001');
  });
});

describe('RLS y permisos para anon/authenticated', () => {
  it('tiene RLS habilitado en todas las tablas del dominio', async () => {
    const { pool } = entorno;
    const sinRls = await sql<{ relname: string }>(
      pool,
      `SELECT c.relname
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity
       ORDER BY c.relname`,
    );
    expect(sinRls).toEqual([]);
  });

  it('revoca privilegios de anon y authenticated sobre tablas, secuencias y v_existencias', async () => {
    const { pool } = entorno;

    for (const rol of ['anon', 'authenticated']) {
      for (const tabla of [
        'productos',
        'ordenes_compra',
        'movimientos_kardex',
        'movimientos_resultados',
        'eventos_auditoria',
        'v_existencias',
      ]) {
        for (const accion of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
          const res = await pool.query<{ ok: boolean }>('SELECT has_table_privilege($1, $2, $3) AS ok', [
            rol,
            `public.${tabla}`,
            accion,
          ]);
          expect(res.rows[0]?.ok, `${rol} ${accion} ${tabla}`).toBe(false);
        }
      }
      const secuencia = await pool.query<{ ok: boolean }>('SELECT has_sequence_privilege($1, $2, $3) AS ok', [
        rol,
        'public.eventos_auditoria_id_evento_seq',
        'USAGE',
      ]);
      expect(secuencia.rows[0]?.ok, `${rol} USAGE secuencia`).toBe(false);
    }
  });

  it('un SET ROLE anon o authenticated no puede leer ni escribir datos', async () => {
    const { pool } = entorno;

    for (const rol of ['anon', 'authenticated'] as const) {
      for (const consulta of [
        'SELECT COUNT(*) FROM public.productos',
        'SELECT COUNT(*) FROM public.movimientos_kardex',
        'SELECT COUNT(*) FROM public.v_existencias',
        `INSERT INTO public.productos (sku, nombre, id_categoria, id_unidad) VALUES ('HACK-01', 'x', 1, 1)`,
      ]) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          await client.query(`SET LOCAL ROLE ${rol}`);
          const error = await errorDe(client.query(consulta));
          expect(error.code, `${rol}: ${consulta}`).toBe('42501');
        } finally {
          await client.query('ROLLBACK').catch(() => undefined);
          client.release();
        }
      }
    }
  });

  it('v_existencias usa security_invoker y service_role conserva BYPASSRLS', async () => {
    const { pool } = entorno;

    const vista = await sql<{ reloptions: string[] | null }>(
      pool,
      `SELECT c.reloptions FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relname = 'v_existencias'`,
    );
    expect(vista[0]?.reloptions ?? []).toContain('security_invoker=true');

    const rol = await sql<{ rolbypassrls: boolean }>(
      pool,
      `SELECT rolbypassrls FROM pg_roles WHERE rolname = 'service_role'`,
    );
    expect(rol[0]?.rolbypassrls).toBe(true);
  });
});
