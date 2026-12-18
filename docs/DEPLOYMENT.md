# Despliegue de CONSTRUMAX

Este documento describe cómo desplegar la plataforma: en local en modo
producción (servidor standalone de la web), con Docker Compose (diseño) y con
systemd en un host Linux. Los artefactos de Docker/systemd/nginx aún no
están materializados; esta sección define el diseño objetivo y el procedimiento
conocido.

## 1. Variables de entorno

La plantilla está en `.env.example` (raíz del monorepo). Resumen:

**API (`apps/api`)**

| Variable | Obligatoria | Ejemplo / default |
| --- | --- | --- |
| `NODE_ENV` | no | `production` |
| `PORT` | no | `4000` |
| `DATABASE_URL` | sí | `postgres://user:pass@host:5432/construmax` |
| `JWT_SECRET` | sí (mínimo 32 caracteres) | secreto compartido con la web |
| `SESSION_TTL_MINUTES` | no | `480` |
| `CORS_ORIGINS` | no | lista separada por coma |
| `LOG_LEVEL` | no | `info` |
| `TRUST_PROXY` | no | `1` (proxy inverso delante) |

**Web (`apps/web`)**

| Variable | Obligatoria | Ejemplo / default |
| --- | --- | --- |
| `API_URL` | sí (para el proxy hacia la API) | `http://localhost:4000` |
| `JWT_SECRET` | sí (mismo que la API) | mínimo 32 caracteres |
| `ENABLE_DEMO` | no | `true`; usar `false` en producción para deshabilitar `/demo` |
| `COOKIE_SECURE` | no | `true` cuando se sirve por HTTPS |
| `PORT` / `HOSTNAME` | solo para el servidor standalone | `3000` / `localhost` |

Notas:

- Next.js no carga el `.env` de la raíz; las variables de la web deben estar
  en el entorno del proceso de la web.
- `JWT_SECRET` debe ser el mismo para la API y la web (la web firma y verifica
  los tokens del login web; el proxy reenvía el token de la cookie como
  `Authorization: Bearer`).
- En producción con HTTPS, `COOKIE_SECURE=true` para que la cookie de sesión
  (`construmax_sesion`) solo se envíe por HTTPS.

## 2. Ejecución local en modo producción (standalone)

Después de `npm run build`:

1. La API genera `apps/api/dist/server.js` (tsup) y los scripts
   `dist/scripts/migrate.js`, `dist/scripts/seed.js`.
2. La web genera el build standalone en `apps/web/.next/standalone/apps/web/`.
   Antes de arrancar el servidor standalone hay que copiar los estáticos:

```bash
cp -r apps/web/.next/static apps/web/.next/standalone/apps/web/.next/static
```

   (no existe carpeta `public`; no se usa).

3. Arrancar la API:

```bash
node apps/api/dist/server.js
```

4. Arrancar la web (standalone), con las variables de la web en el entorno:

```bash
PORT=3000 HOSTNAME=localhost API_URL=http://localhost:4000 \
JWT_SECRET=<mismo que la API> ENABLE_DEMO=true node \
  apps/web/.next/standalone/apps/web/server.js
```

Ojo: `next start` emite el aviso *"does not work with output: standalone"*;
es esperado con esta configuración.

Health checks:

- API: `GET /healthz` → `{"estado":"ok",...}` (no depende de la BD); `GET /readyz`
  y `GET /api/salud` comprueban la base de datos (`200` si conectada,
  `503` si no).
- Web: el proxy `/api/proxy/*` depende de la API; `/login` debe responder
  `200`.

## 3. Docker Compose (diseño)

Servicios previstos en `docker-compose.yml` (por crear):

| Servicio | Imagen / comando | Dependencias | Healthcheck |
| --- | --- | --- | --- |
| `db` | `postgres:16-alpine` | — | `pg_isready -U $POSTGRES_USER -d $POSTGRES_DB` |
| `migrador` | `node:22-alpine`, `node apps/api/dist/scripts/migrate.js` | `db` | — |
| `seed` | `node:22-alpine`, `node apps/api/dist/scripts/seed.js` | `db`, `migrador` | — |
| `api` | `node:22-alpine`, `node apps/api/dist/server.js` | `db` | `wget -qO- http://localhost:4000/healthz` (o `/readyz`) |
| `web` | `node:22-alpine`, `node apps/web/.next/standalone/apps/web/server.js` (con `.next/static` copiado) | `api` | petición HTTP al `/login` |
| `nginx` | `nginx:alpine` | `web`, `api` | — (configurada con TLS) |

Pasos previos en el compose: `npm install`, `npm run build` (API y web),
aplicar migraciones/seed al crear la base `construmax` (el servicio `migrador`
y `seed` pueden ejecutarse como uno solo).

Configuración de nginx (`deploy/nginx/construmax.conf`, por crear): TLS con
certificados (mounted), proxy de `/api/` → `api:4000`, `/api/proxy/` →
`web:3000`, resto `/` → `web:3000`; `proxy_set_header X-Forwarded-For
$proxy_add_x_forwarded_for;` y `X-Forwarded-Proto $scheme;`.

## 4. systemd (diseño, por crear)

Unidades previstas en `deploy/systemd/`:

- `construmax-api.service`:

```
[Unit]
Description=CONSTRUMAX API
After=network-online.target db.service
Requires=db.service

[Service]
EnvironmentFile=/etc/construmax/construmax.env
WorkingDirectory=/opt/construmax/apps/api
ExecStart=/usr/bin/node dist/server.js
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
```

- `construmax-web.service`: similar, ejecutando el servidor standalone de la
  web (`node apps/web/.next/standalone/apps/web/server.js`), con
  `EnvironmentFile=/etc/construmax/construmax.env`, `WorkingDirectory=/opt/construmax/apps/web`.

## 5. Backup

`deploy/scripts/backup.sh` (por crear): usa `pg_dump` sobre `DATABASE_URL`
y guarda un archivo con marca de tiempo en un directorio de backups, por
ejemplo:

```bash
pg_dump "postgres://user:pass@host:5432/construmax" \
  > backup/construmax-$(date +%Y%m%d-%H%M%S).sql
```

Recomendación adicional: respaldar el volumen de PostgreSQL y los archivos
de configuración (`JWT_SECRET`, certificados TLS, `.env`).

## 6. Seguridad en despliegue

- `COOKIE_SECURE=true` en producción (HTTPS).
- `JWT_SECRET` compartido y con al menos 32 caracteres.
- Nunca usar `service_role` en el navegador ni en `apps/web`; la web solo
  consume `/api/proxy` y la API es el único punto de escritura.
- La API aplica helmet, CORS restringido a `CORS_ORIGINS` y rate limit en el
  login (30 intentos / 15 minutos).
- `/demo` debe deshabilitarse en producción (`ENABLE_DEMO=false`).
- El kardex y la bitácora de auditoría son append-only a nivel de base.

## 7. Pendientes de materialización

Artefactos definidos en el diseño pero aún no creados:

- `apps/api/Dockerfile`
- `apps/web/Dockerfile`
- `docker-compose.yml` (raíz)
- `deploy/nginx/construmax.conf`
- `deploy/systemd/construmax-api.service`
- `deploy/systemd/construmax-web.service`
- `deploy/scripts/backup.sh`
