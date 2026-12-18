import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Localiza el directorio `supabase/` del monorepo subiendo desde el directorio
 * actual y desde la ubicación del módulo (funciona con tsx y con el bundle).
 */
export function buscarDirectorioSupabase(): string {
  const aqui = path.dirname(fileURLToPath(import.meta.url));
  const bases = [process.env.SUPABASE_DIR, process.cwd(), aqui].filter((b): b is string => Boolean(b));

  for (const base of bases) {
    let actual = path.resolve(base);
    for (let nivel = 0; nivel < 7; nivel += 1) {
      if (fs.existsSync(path.join(actual, 'migrations'))) return actual;
      const candidato = path.join(actual, 'supabase');
      if (fs.existsSync(path.join(candidato, 'migrations'))) return candidato;
      const padre = path.dirname(actual);
      if (padre === actual) break;
      actual = padre;
    }
  }
  throw new Error('No se encontró el directorio supabase/migrations. Defina SUPABASE_DIR.');
}

export function leerMigraciones(): Array<{ nombre: string; sql: string }> {
  const dir = path.join(buscarDirectorioSupabase(), 'migrations');
  return fs
    .readdirSync(dir)
    .filter((archivo) => archivo.endsWith('.sql'))
    .sort()
    .map((nombre) => ({ nombre, sql: fs.readFileSync(path.join(dir, nombre), 'utf8') }));
}

export function leerSeedSql(): string {
  const archivo = path.join(buscarDirectorioSupabase(), 'seed.sql');
  return fs.readFileSync(archivo, 'utf8');
}
