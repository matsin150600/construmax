# Despliegue de CONSTRUMAX

Este documento describe cómo desplegar la plataforma: en local en modo
producción (servidor standalone de la web), en Supabase y con los artefactos
materializados en `deploy/` (Docker Compose, Nginx, systemd y respaldo).

## 1. Variables de entorno

La plantilla está en `.env.example` (raíz del monorepo). El `.env` real de la
raíz lo cargan tanto la API como la web (`next.config.ts` y
`apps/web/scripts/start-standalone.mjs` con `override: false`, sin
sobrescribir variables ya exportadas por el entorno, systemd o Docker).

**API (`apps/api`)**

| Variable | Obligatoria | Ejemplo / default |
| --- | --- | --- |
| `NODE_ENV` | no | `production` |
| `PORT` | no | `4000` (puerto de la API; no usar para la web) |
| `DATABASE_URL` | sí | PostgreSQL de runtime. Local: `postgres://postgres:postgres@localhost:5433/construmax`. Supabase: *transaction pooler* (`...pooler.supabase.com:6543/postgres?pgbouncer=true`). |
| `DIRECT_URL` | no | Conexión para migraciones/semillas; si falta se usa `DATABASE_URL`. Supabase: *session pooler* (`...pooler.supabase.com:5432/postgres`). |
| `DB_SSL` | no | `auto` (default), `require` o `disable`. `auto` activa TLS en hosts de Supabase o con `sslmode=require`. |
| `JWT_SECRET` | sí (mínimo 32 caracteres) | secreto compartido con la web |
| `SESSION_TTL_MINUTES` | no | `480` |
| `CORS_ORIGINS` | no | lista separada por coma (`http://localhost:3000`) |
| `LOG_LEVEL` | no | `info` |
| `TRUST_PROXY` | no | `0` en local; `1` con un proxy inverso delante (nginx) |
| `AI_API_URL` | no | endpoint compatible OpenAI; vacío = IA deshabilitada |
| `AI_API_KEY` | no | sin clave el asistente es 100 % determinista |
| `AI_MODEL` | no | `gpt-4o-mini` |
| `AI_TIMEOUT_MS` | no | `8000` |

**Web (`apps/web`)**

| Variable | Obligatoria | Ejemplo / default |
| --- | --- | --- |
| `API_URL` | sí (para el proxy hacia la API) | `http://localhost:4000` |
| `JWT_SECRET` | sí (mismo que la API) | mínimo 32 caracteres |
| `ENABLE_DEMO` | no | `true`; usar `false` en producción para deshabilitar `/demo` |
| `COOKIE_SECURE` | no | `true` cuando se sirve por HTTPS |
| `WEB_PORT` | no | `3000` (puerto de la web standalone; evita chocar con `PORT=4000`) |
| `HOSTNAME` | no | `localhost` en local; `127.0.0.1` con nginx/systemd; `0.0.0.0` en Docker |

**Pruebas (solo desarrollo/CI)**

| Variable | Obligatoria | Ejemplo / default |
| --- | --- | --- |
| `TEST_DATABASE_URL` | no | `postgres://postgres:postgres@localhost:5433/construmax_test` |
| `DB_SSL` | no | `auto`; se aplica también a la conexión de pruebas |

Notas:

- Las cadenas vacías en el `.env` se tratan como variables no definidas.
- `JWT_SECRET` es uno solo y debe ser el mismo para API y web (la web firma y
  verifica los tokens del login web; el proxy reenvía el token de la cookie
  como `Authorization: Bearer`).
- En producción con HTTPS, `COOKIE_SECURE=true` para que la cookie de sesión
  (`construmax_sesion`) solo se envíe por HTTPS.
- `PORT` pertenece a la API y `WEB_PORT` a la web standalone; no comparten
  variable.
- La capa de IA del asistente es opcional: si `AI_API_KEY` está vacía no se
  hacen llamadas externas y las respuestas son deterministas.

## 2. Ejecución local en modo producción (standalone)

Después de `npm install` y `npm run build`:

1. La API genera `apps/api/dist/server.js` (tsup) y los scripts
   `dist/scripts/migrate.js`, `dist/scripts/seed.js`.
2. La web genera el build standalone en `apps/web/.next/standalone/apps/web/`.
3. Aplique migraciones y datos de ejemplo (si aún no lo hizo):

   ```bash
   npm run db:reset
   ```

4. Arranque ambos servicios (leen el `.env` de la raíz):

   ```bash
   npm run start:api   # API en http://localhost:4000
   npm run start:web   # Web standalone en http://localhost:3000 (WEB_PORT)
   ```

`npm run start:web` ejecuta `apps/web/scripts/start-standalone.mjs`, que:

- Carga `.env`/`.env.local` de la raíz y de `apps/web` sin sobrescribir
  variables ya presentes en el entorno.
- Copia `.next/static` y `public/` (si existe) dentro del directorio
  standalone.
- Arranca el servidor con `WEB_PORT` (default `3000`) y `HOSTNAME`.

Health checks:

- API: `GET /healthz` → `{"estado":"ok",...}` (no depende de la BD);
  `GET /readyz` y `GET /api/salud` comprueban la base de datos (`200` si
  conectada, `503` si no).
- Web: `/login` debe responder `200` y los assets `/_next/static/...`
  también; el proxy `/api/proxy/*` depende de la API.

## 3. Supabase

Supabase es PostgreSQL gestionado; la API sigue siendo el único punto de
escritura.

1. En el SQL editor de Supabase ejecute **uno** de estos archivos (sin
   `BEGIN`/`COMMIT` para no anidar transacciones):
   - `supabase/init.sql`: solo esquema (migraciones `0001`–`0003`), para
     producción o entornos reales.
   - `supabase/init-demo.sql`: esquema + `seed.sql`, solo para demostración o
     desarrollo. **Nunca** en producción.
2. Configure las conexiones en el servidor de la API:
   - `DATABASE_URL`: *transaction pooler* (puerto `6543`, IPv4) para el
     runtime de la API.
   - `DIRECT_URL`: *session pooler* (puerto `5432`, IPv4) para
     `npm run db:migrate`, `npm run db:seed` y respaldos. El host directo
     `db.<ref>.supabase.co` es solo IPv6 en planes gratuitos.
   - `DB_SSL=auto` detecta TLS por el host de Supabase; también puede forzar
     `require` o `disable`.
3. La API se conecta como propietario/`postgres` (BYPASSRLS). Las migraciones
   revocan privilegios a `PUBLIC`, `anon` y `authenticated` sobre tablas,
   secuencias y la vista `v_existencias`, y dejan RLS en modo denegar todo.
   No se revoca `service_role` (conserva BYPASSRLS), pero **nunca** debe
   usarse en el navegador ni en `apps/web`; solo en tareas administrativas del
   servidor.
4. Para generar el JWT de sesión la API y la web usan el mismo `JWT_SECRET`
   propio de CONSTRUMAX; no se usa la clave anónima de Supabase para la
   sesión de la aplicación.

Detalle del esquema, RLS y roles en `supabase/README.md`.

## 4. Docker Compose

Artefactos materializados:

- `deploy/Dockerfile.api`: build multi-stage de la API (contexto: raíz del
  monorepo), `node apps/api/dist/server.js`, healthcheck `/healthz`.
- `deploy/Dockerfile.web`: build multi-stage de la web standalone,
  `node apps/web/scripts/start-standalone.mjs`, healthcheck `/login`.
- `deploy/docker-compose.yml`: servicios `db`, `api` y `web`.
- `.dockerignore` en la raíz para excluir `node_modules`, `.next`, `.env`,
  `docs`, `maqueta_documentacion`, backups, etc.

Uso desde la raíz del monorepo (con `.env` con al menos `JWT_SECRET`):

```bash
docker compose --env-file .env -f deploy/docker-compose.yml up -d --build
```

Servicios:

| Servicio | Imagen / comando | Dependencias | Notas |
| --- | --- | --- | --- |
| `db` | `postgres:16-alpine` | — | Volumen `construmax_pgdata`; en la primera inicialización aplica `supabase/init.sql` (solo esquema). Healthcheck `pg_isready`. |
| `api` | `deploy/Dockerfile.api` | `db` healthy | `DB_SSL=disable` dentro de la red del compose, `TRUST_PROXY=1`, puerto `API_PORT` (4000). |
| `web` | `deploy/Dockerfile.web` | `api` healthy | `API_URL=http://api:4000`, `WEB_PORT=3000`, `HOSTNAME=0.0.0.0`, puerto `WEB_PORT` (3000). |

Variables del compose: `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`,
`POSTGRES_PORT`, `API_PORT`, `WEB_PORT`, `JWT_SECRET` (obligatoria),
`SESSION_TTL_MINUTES`, `CORS_ORIGINS`, `LOG_LEVEL`, `ENABLE_DEMO`
(default `false` en compose), `COOKIE_SECURE` y `AI_*`.

Para cargar datos de demostración en el contenedor (solo desarrollo/demo):

```bash
docker compose --env-file .env -f deploy/docker-compose.yml exec \
  -e FORCE_SEED=1 api node apps/api/dist/scripts/seed.js
```

## 5. Nginx (proxy inverso y TLS)

Configuración en `deploy/nginx/construmax.conf`:

- `upstream construmax_web` → `127.0.0.1:3000` y `upstream construmax_api` →
  `127.0.0.1:4000`.
- `/healthz` y `/readyz` van directos a la API; el resto (`/`, `/login`,
  `/api/auth/*`, `/api/proxy/*`, estáticos) lo sirve Next.js.
- Reenvía `Host`, `X-Real-IP`, `X-Forwarded-For`, `X-Forwarded-Proto` y
  cabeceras de upgrade; `client_max_body_size 1m`.
- Incluye un bloque TLS comentado (`listen 443 ssl http2`, certificados,
  `TLSv1.2/1.3`, HSTS) para descomentar tras obtener los certificados.

Con nginx delante mantenga `TRUST_PROXY=1` en la API y
`COOKIE_SECURE=true` cuando el acceso sea por HTTPS.

## 6. systemd (host Linux)

Unidades en `deploy/systemd/`:

- `construmax-api.service`: `WorkingDirectory=/opt/construmax`,
  `EnvironmentFile=/opt/construmax/.env`, `NODE_ENV=production`,
  `ExecStart=/usr/bin/node /opt/construmax/apps/api/dist/server.js`,
  `Restart=on-failure`, usuario `construmax` y endurecimiento
  (`NoNewPrivileges`, `PrivateTmp`, `ProtectSystem=full`, `ProtectHome`).
- `construmax-web.service`: `After/Wants=construmax-api.service`,
  `Environment=HOSTNAME=127.0.0.1`, `ExecStart=/usr/bin/node
  /opt/construmax/apps/web/scripts/start-standalone.mjs`.

Instalación resumida:

```bash
sudo useradd --system --create-home --home-dir /opt/construmax construmax
# copiar el monorepo en /opt/construmax, npm ci, npm run build y crear /opt/construmax/.env
sudo cp deploy/systemd/construmax-*.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now construmax-api construmax-web
```

El script `start-standalone.mjs` copia los estáticos y lee el `.env` de la
raíz; la web escucha en `127.0.0.1:3000` (`WEB_PORT`) y la API en `:4000`
(`PORT`). Nginx delante según la sección 5.

## 7. Respaldo y restauración

`deploy/scripts/backup.sh`:

- Lee `.env` de la raíz (o usa variables del entorno).
- Prefiere `DIRECT_URL` sobre `DATABASE_URL`.
- Si `DB_SSL=require`, exporta `PGSSLMODE=require`.
- Guarda un dump en formato custom (`pg_dump --format=custom --no-owner
  --no-privileges`) en el directorio destino (por defecto `backups/`).
- Borra respaldos `construmax-*.dump` con más de `BACKUP_RETENTION_DAYS`
  días (default `14`).

```bash
deploy/scripts/backup.sh                 # guarda en ./backups
deploy/scripts/backup.sh /var/backups/construmax
```

Ejemplo de cron diario a las 02:30:

```cron
30 2 * * * cd /opt/construmax && BACKUP_RETENTION_DAYS=14 deploy/scripts/backup.sh /var/backups/construmax >> /var/log/construmax-backup.log 2>&1
```

Restauración (base vacía):

```bash
pg_restore --clean --if-exists --no-owner --dbname "$DATABASE_URL" backups/construmax-AAAAMMDD-HHMMSS.dump
```

Recomendación adicional: respaldar el volumen de PostgreSQL (si es local),
los archivos de configuración (`.env`, `JWT_SECRET`, certificados TLS) y
verificar periódicamente que el dump se puede restaurar.

## 8. Seguridad en despliegue

- `COOKIE_SECURE=true` en producción (HTTPS).
- `JWT_SECRET` compartido y con al menos 32 caracteres.
- `ENABLE_DEMO=false` en producción (deshabilita `/demo`).
- Nunca usar `service_role` en el navegador ni en `apps/web`; la web solo
  consume `/api/proxy` y la API es el único punto de escritura.
- La API aplica helmet, CORS restringido a `CORS_ORIGINS` y rate limit en el
  login (30 intentos / 15 minutos).
- La API escucha sin exponer credenciales; el JWT viaja en cookie `httpOnly`
  (`SameSite=Lax`) y nunca se devuelve al navegador en el cuerpo del login.
- `TRUST_PROXY=0` por defecto; use `1` solo detrás de nginx/proxy inverso.
- El kardex y la bitácora de auditoría son append-only a nivel de base;
  `anon`/`authenticated` no tienen privilegios sobre tablas ni vistas.
- El seed se niega a ejecutarse con `NODE_ENV=production` salvo
  `FORCE_SEED=1` explícito; `supabase/init.sql` no incluye datos de demo.

## 9. Verificación del despliegue

1. `npm run typecheck`, `npm test` y `npm run build` en verde.
2. `GET /healthz` → `200`; `GET /readyz` → `200` con la BD conectada.
3. Web: `/login` → `200` y assets `/_next/static/...` → `200`.
4. Sin cookie, `GET /api/proxy/auth/me` → `401 NO_AUTENTICADO` y borra la
   cookie (`Max-Age=0`, `HttpOnly`).
5. Login con una cuenta de ejemplo → cookie `HttpOnly` y acceso a las
   pantallas según rol.
6. `deploy/scripts/backup.sh` genera un dump restaurable.
