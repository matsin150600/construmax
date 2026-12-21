import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import type { NextConfig } from 'next';

// La plantilla y el .env real viven en la raíz del monorepo. Next.js solo lee
// por defecto los .env de apps/web, así que cargamos también los de la raíz
// (sin sobreescribir variables ya definidas en el entorno del proceso).
const raizMonorepo = path.join(__dirname, '../..');
for (const archivo of [
  path.join(raizMonorepo, '.env'),
  path.join(raizMonorepo, '.env.local'),
  path.join(__dirname, '.env.local'),
  path.join(__dirname, '.env'),
]) {
  if (fs.existsSync(archivo)) {
    dotenv.config({ path: archivo, override: false, quiet: true });
  }
}

const nextConfig: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: raizMonorepo,
  poweredByHeader: false,
  reactStrictMode: true,
  transpilePackages: ['@construmax/domain'],
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ];
  },
};

export default nextConfig;
