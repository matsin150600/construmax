#!/usr/bin/env node
/**
 * Arranque del servidor standalone de Next.js para CONSTRUMAX.
 *
 *  · Carga .env desde la raíz del monorepo y desde apps/web (sin sobreescribir
 *    variables ya exportadas por el entorno/systemd/Docker).
 *  · Copia `.next/static` y `public/` dentro del directorio standalone, que es
 *    lo que Next no incluye automáticamente en el build.
 *  · Usa WEB_PORT (por defecto 3000) para no chocar con PORT=4000 de la API
 *    cuando ambos leen el mismo .env raíz.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import dotenv from 'dotenv';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(scriptDir, '..');
const rootDir = path.resolve(appDir, '../..');

for (const archivo of [
  path.join(rootDir, '.env'),
  path.join(rootDir, '.env.local'),
  path.join(appDir, '.env.local'),
  path.join(appDir, '.env'),
]) {
  if (fs.existsSync(archivo)) {
    dotenv.config({ path: archivo, override: false, quiet: true });
  }
}

// El standalone lee PORT/HOSTNAME. En el monorepo PORT pertenece a la API.
process.env.PORT = process.env.WEB_PORT || '3000';
process.env.HOSTNAME = process.env.HOSTNAME || '0.0.0.0';
process.env.NODE_ENV = process.env.NODE_ENV || 'production';

const standaloneDir = path.join(appDir, '.next', 'standalone');
const serverCandidates = [
  path.join(standaloneDir, 'apps', 'web', 'server.js'),
  path.join(standaloneDir, 'server.js'),
];
const serverFile = serverCandidates.find((candidato) => fs.existsSync(candidato));
if (!serverFile) {
  console.error(
    'No se encontró el servidor standalone. Ejecute primero "npm run build -w @construmax/web" (o "npm run build").',
  );
  process.exit(1);
}

function copiarSiExiste(origen, destino) {
  if (!fs.existsSync(origen)) return;
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  fs.cpSync(origen, destino, { recursive: true, force: true });
}

const appStandaloneDir = path.dirname(serverFile);
copiarSiExiste(path.join(appDir, '.next', 'static'), path.join(appStandaloneDir, '.next', 'static'));
copiarSiExiste(path.join(appDir, 'public'), path.join(appStandaloneDir, 'public'));

console.log(
  `CONSTRUMAX web (standalone) escuchando en http://${process.env.HOSTNAME}:${process.env.PORT} (API: ${process.env.API_URL ?? 'http://localhost:4000'})`,
);
await import(pathToFileURL(serverFile).href);
