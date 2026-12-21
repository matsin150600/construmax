# INFORME DE CONTINUIDAD — CONSTRUMAX

Este documento registra el estado del proyecto CONSTRUMAX, las correcciones
de auditoría aplicadas y lo que queda pendiente para continuar el desarrollo.

- Referencia visual (solo): `maqueta_documentacion/index.html` (también
  copiada en `docs/reference/index.html`).
- Este archivo: `maqueta_documentacion/INFORME_CONTINUIDAD.md`.

## 1. Objetivo

CONSTRUMAX es una plataforma operativa de inventario construida como un
monorepo npm workspaces:

- **Web**: Next.js 15 (App Router, standalone output) + React 19 + TypeScript.
- **API**: Node/Express 5 + PostgreSQL (`pg`) + Zod 4 (DTO), `jose`
  (JWT HS256), decimal.js, pino, helmet, cors, express-rate-limit.
- **Base de datos**: PostgreSQL 16 con SQL migratorio versionado
  (`supabase/migrations`) y datos de ejemplo (`supabase/seed.sql`).
- **Dominio compartido**: `@construmax/domain` (tipos, etiquetas de negocio,
  formateo de cantidades y motor de reposición puro).

El sistema cumple las reglas de negocio descritas en `README.md`,
`docs/API.md` y `docs/ARCHITECTURE.md`: recepciones parciales con
transacciones ACID y bloqueos `SELECT … FOR UPDATE`, idempotencia por `idMov`,
kardex append-only, ajustes auditados, precisión de 3 decimales, reposición
calculada en el backend sin estimar datos faltantes, revisiones de conteo
físico con decisiones `AJUSTAR`/`MANTENER`, y UI en español con etiquetas de
negocio (nunca códigos internos del mockup).

## 2. Resumen del estado

Toda la parte de producto, pruebas, documentación y artefactos de despliegue
está implementada y verificada:

- Monorepo, dependencias instaladas y scripts raíz (`dev`, `build`,
  `typecheck`, `test`, `test:unit`, `test:integration`, `db:migrate`,
  `db:seed`, `db:reset`).
- `packages/domain`: 14 pruebas (1 archivo).
- `apps/web`: 80 pruebas (7 archivos: demo-client, jwt-web, session,
  middleware, api-client, login-route y proxy-route).
- `apps/api`: 121 pruebas (17 archivos: 44 unitarias + 77 de integración).
- **Total: 215 pruebas en 25 archivos** (138 unitarias + 77 de integración).
- `npm run typecheck` pasa en domain, api y web; `npm test` pasa completo;
  `npm run build` pasa (API con tsup; web con Next.js standalone).
- Arranque standalone de la web verificado con `.env` raíz: `/login` → 200,
  assets `/_next/static/...` → 200, `GET /api/proxy/auth/me` sin cookie →
  401 `NO_AUTENTICADO` con borrado de cookie `HttpOnly`.
- Artefactos de despliegue materializados en `deploy/` y documentados en
  `docs/DEPLOYMENT.md`.

## 3. Trabajo realizado por frentes

### 3.1 Estructura del monorepo

Carpetas: `apps/api`, `apps/web`, `packages/domain`, `supabase/`, `docs/`,
`deploy/`, `maqueta_documentacion/`, `README.md`, `.env.example`,
`.dockerignore`.

### 3.2 `@construmax/domain`

- `tipos.ts`: tipos de dominio (sesión, existencias, órdenes con
  `idMovOrigen` y `replay`, líneas, recepción/salida, movimiento kardex,
  discrepancia, reposición, respuesta del asistente con `origen`
  `DETERMINISTA | IA`, evento de auditoría).
- `roles.ts`: roles (`ALMACEN`, `COMPRAS`, `VENTAS`, `ADMIN`), etiquetas de
  rol, `puedeVerAuditoria`.
- `etiquetas.ts`: etiquetas de negocio (estados de orden, tipos de
  movimiento, estados/decisiones de discrepancia, prioridades de
  reposición, eventos de auditoría).
- `format.ts`: formateo de cantidades (3 decimales).
- `reposicion.ts`: motor de reposición puro (`calcularReposicion`) con
  decimal.js; detecta datos faltantes (`DATOS_INCOMPLETOS`, equivalente
  conceptual a `PENDIENTE_DATO` del mockup) y calcula posición, punto de
  pedido, nivel objetivo, brecha y cantidad sugerida (redondeo al lote mínimo
  y al múltiplo).
- Pruebas: `reposicion.test.ts` (14).

### 3.3 API (`apps/api`)

Fuentes:

- `src/app.ts`: `crearApp()` (sin abrir el puerto; usado también por
  Supertest). helmet, CORS (orígenes permitidos), JSON limitado a 256 kb,
  pino-http (request id `X-Request-Id`, nivel por status), `/healthz` y
  `/readyz`; monta las rutas bajo `/api`.
- `src/server.ts`: arranque HTTP, cierre ordenado (SIGTERM/SIGINT), TLS
  automático según `DB_SSL`/host.
- `src/routes.ts`: registro de rutas y middleware por endpoint (auth JWT,
  `requerirRol`, rate limit de login 30/15 min).
- `src/config/env.ts`: validación de entorno con Zod; `DIRECT_URL` opcional,
  `DB_SSL=auto|require|disable`, `TRUST_PROXY=0` por defecto, bloque `AI_*`
  opcional, cadenas vacías tratadas como no definidas.
- `src/db/`: pool con detección TLS (`crearPool`), `asegurarBaseDatos` (crea
  la BD en UTF-8 con `TEMPLATE template0`), query helpers y transacciones
  ACID (`enTransaccion`).
- `src/lib/`: errores HTTP tipados (`HttpError`, contrato
  `{ error: { codigo, mensaje, detalles? } }`), mapeo de `23505`
  (`ID_MOVIMIENTO_CONFLICTO` / `CONFLICTO_UNICIDAD`), JWT HS256, validación
  con Zod, logger.
- `src/modules/`:
  - `auth`: login (scrypt), JWT, `/api/auth/me`.
  - `inventario`: existencias, conteos y discrepancias (revisiones físicas).
  - `recepciones`: emisión idempotente de órdenes de compra (`idMov`
    opcional, lock de asesoría por `idMov`, correlativo no consumido en
    replay, `Idempotent-Replay` / 200 replay / 201 nuevo / 409 conflicto);
    recepciones parciales/totales con snapshot del resultado.
  - `movimientos`: salidas y kardex (listado, recuperación por `idMov` desde
    `movimientos_resultados`, con fallback SQL para legacy/seed).
  - `reposicion`: listado, simulador (`POST /api/reposicion/calcular`) y
    guardado de parámetros (`PUT /api/reposicion/parametros/:sku`).
  - `asistente`: consultas deterministas en lenguaje natural (solo datos
    registrados) y capa de IA opcional (`asistente.ai.ts`) que solo reformula
    respuestas `CONSULTA` ya calculadas, valida `{ respuesta }` con Zod y cae
    al texto determinista ante error, timeout o JSON inválido.
  - `auditoria`: discrepancias, resolución, eventos y ajustes.
- Esquema y seguridad en `supabase/migrations` (ver `supabase/README.md`).

### 3.4 Web (`apps/web`)

Fuentes principales:

- `src/middleware.ts`: verifica el JWT de la cookie `construmax_sesion`
  (Edge runtime) antes de servir rutas de operación.
- `src/app/api/auth/login/route.ts`: proxy a `API_URL`; passthrough de
  estado/cuerpo si la API rechaza; `502 API_NO_DISPONIBLE` si no responde;
  `502 RESPUESTA_API_INVALIDA` si responde OK sin token válido (incluye token
  vacío o solo espacios); cookie `httpOnly`/`SameSite=Lax`/`Secure` con
  `maxAge` acotado (8 h si `expiraEn` es inválido, mínimo 60 s).
- `src/app/api/auth/logout/route.ts`: borra la cookie.
- `src/app/api/proxy/[...path]/route.ts`: proxy autenticado hacia la API;
  reenvía cookie como `Authorization: Bearer`, query, cuerpo,
  `idempotency-key` y `content-type` solo en métodos con cuerpo
  (`POST`/`PUT`/`PATCH`/`DELETE`); propaga `Idempotent-Replay`; limpia la
  cookie en `401`; `502 API_NO_DISPONIBLE` si la API no responde.
- `next.config.ts`: `output: standalone`, `transpilePackages`, cabeceras de
  seguridad y carga del `.env` de la raíz con `dotenv` (`override: false`).
- `scripts/start-standalone.mjs`: arranque standalone; carga `.env` raíz,
  copia `.next/static`/`public` y usa `WEB_PORT` (default 3000) y `HOSTNAME`.
- Páginas: `/login`, `/` (existencias), `/recepcion`, `/reposicion`,
  `/asistente`, `/movimientos`, `/demo` (opcional; deshabilitada si
  `ENABLE_DEMO=false`), `/api/auth/*`, `/api/proxy/*`, 404.
- `src/components/`: `AppShell`, `OnlineShell`, `AuditDrawer`, `Modal`,
  `providers.tsx` (`AppProvider`, `useApp`, `useToast`, `useBloqueoScroll`)
  y vistas `ExistenciasView`, `RecepcionView`, `ReposicionView`,
  `AsistenteView`, `MovimientosView`.
- `src/lib/`: `api-client.ts` (interfaz `ConstrumaxClient` e
  `HttpConstrumaxClient`), `session.ts`, `jwt-web.ts`, `navegacion.ts`,
  `demo-client.ts`, `demo-seed.ts`, `demo-asistente.ts`.
- Modo demostración `/demo`: `DemoApp` con `DemoClient` en memoria
  (`demo-seed.ts` reproduce datos de la API), selector de rol y reset; la
  simulación de pérdida de respuesta (`TIEMPO_AGOTADO`) se recupera con
  `GET /api/movimientos/:idMov`; incluye idempotencia de OC y snapshots
  históricos con paridad respecto a la API.

### 3.5 Base de datos (`supabase/`)

- `migrations/20261218000100_esquema_operativo.sql`: esquema 3FN,
  `NUMERIC(12,3)`, `id_mov_origen` único en `ordenes_compra`, tabla
  `movimientos_resultados` (snapshot JSONB por `id_mov`), índices (incluido
  `idx_movimientos_oc_linea_sku`), constraints por fila. Sin
  `BEGIN`/`COMMIT`.
- `migrations/20261218000200_kardex_inmutable_auditoria_rls.sql`: kardex y
  eventos de auditoría append-only (triggers UPDATE/DELETE/TRUNCATE con rama
  `TRUNCATE`), roles creados condicionalmente, RLS en todas las tablas
  (incluida `movimientos_resultados`), deny por defecto para
  `anon`/`authenticated`, revokes a `PUBLIC`/`anon`/`authenticated` en tablas
  y secuencias (sin revocar `service_role`). Sin `BEGIN`/`COMMIT`.
- `migrations/20261218000300_vistas_consulta.sql`: vista `v_existencias` con
  `security_invoker = true` y privilegios revocados a
  `PUBLIC`/`anon`/`authenticated`. Sin `BEGIN`/`COMMIT`.
- `seed.sql`: usuarios de desarrollo (ver tabla de cuentas), ubicación
  `BC-01`, productos, proveedores, parámetros de reposición, órdenes de
  compra, 9 movimientos de kardex, alerta de stock bajo activa en CEM-001 y
  discrepancia de TUB-004 en revisión física. Sin `BEGIN`/`COMMIT` (la
  transacción la abren `migrate.ts`, `seed.ts` y los tests).
- `init.sql`: solo las 3 migraciones (esquema) para Supabase/producción.
- `init-demo.sql`: migraciones + seed (solo demo/desarrollo; nunca en
  producción).
- Detalle y seguridad en `supabase/README.md`.

### 3.6 Despliegue (`deploy/`)

Materializado y documentado en `docs/DEPLOYMENT.md`:

- `.dockerignore` (raíz).
- `deploy/Dockerfile.api` y `deploy/Dockerfile.web` (multi-stage Node 22,
  healthchecks).
- `deploy/docker-compose.yml` (`db`, `api`, `web`; `init.sql` como esquema;
  seed opcional con `FORCE_SEED=1`).
- `deploy/nginx/construmax.conf` (upstreams, sondas directas a la API, bloque
  TLS comentado).
- `deploy/systemd/construmax-api.service` y `construmax-web.service`.
- `deploy/scripts/backup.sh` (prefiere `DIRECT_URL`, `DB_SSL=require`,
  retención configurable).

### 3.7 Documentación

- `README.md`: estructura, puesta en marcha, cuentas, scripts, reglas de
  negocio, conteos de pruebas y mapa de documentación.
- `.env.example`: plantilla completa (API, Supabase, `DIRECT_URL`, `DB_SSL`,
  pruebas, IA opcional, web) con `JWT_SECRET` definido una sola vez.
- `docs/ARCHITECTURE.md`: arquitectura, módulos, flujos, idempotencia,
  snapshots, IA opcional, reglas y notas de integración.
- `docs/API.md`: endpoints, DTOs, idempotencia de movimientos y de OC,
  snapshots, catálogo de errores y `DATOS_INCOMPLETOS` como equivalente a
  `PENDIENTE_DATO`.
- `docs/DEPLOYMENT.md`: variables, standalone, Supabase, Docker Compose,
  nginx, systemd, respaldo y verificación.
- `docs/PRUEBAS.md`: plan de pruebas, matriz `M01`–`M06` (módulos/unitarias)
  e `I01`–`I07` (integración), comandos y verificación manual.
- `supabase/README.md`: esquema, RLS/append-only, `init.sql`/`init-demo.sql`
  y datos.

## 4. Correcciones de auditoría aplicadas

Hallazgos resueltos (`B-01`..`B-04`, `A-01`..`A-06`, `M-01`..`M-06`):

1. **SQL/Supabase**: migraciones, seed e `init` sin `BEGIN`/`COMMIT`
   (evita transacciones anidadas en Supabase); `init.sql` separado (solo
   esquema) de `init-demo.sql` (esquema + demo); `DIRECT_URL` opcional para
   migrar/sembrar vía session pooler IPv4; `DB_SSL=auto` detecta TLS en
   Supabase/`sslmode=require`; `asegurarBaseDatos` crea la BD UTF-8 con
   `TEMPLATE template0`; triggers `TRUNCATE` corregidos con rama
   `TG_OP='TRUNCATE'`; RLS incluye `movimientos_resultados`; revokes a
   `PUBLIC`/`anon`/`authenticated` en tablas, secuencias y `v_existencias`
   sin revocar `service_role`.
2. **Idempotencia de OC**: `idMov` opcional en `NuevaOrdenCompraInput` y
   `nuevaOrdenSchema`; `id_mov_origen` único en `ordenes_compra`; lock de
   asesoría por `idMov`; `201` nuevo / `200` replay con
   `Idempotent-Replay: true` / `409 ID_MOVIMIENTO_CONFLICTO` con payload
   distinto; el replay no consume correlativo ni duplica auditoría; mapeo de
   `23505` en `error-handler.ts`; paridad en `DemoClient`.
3. **Snapshots históricos**: tabla `movimientos_resultados (id_mov PK,
   resultado JSONB)`; recepciones, salidas y ajustes de discrepancia guardan
   el resultado en la misma transacción; recuperación y replay devuelven el
   estado histórico y solo caen al cálculo SQL para legacy/seed; paridad en
   `DemoClient`.
4. **Asistente/IA (P7)**: capa de IA opcional (`AI_API_URL`, `AI_API_KEY`,
   `AI_MODEL`, `AI_TIMEOUT_MS`) que solo reformula respuestas `CONSULTA` ya
   calculadas por `responderConsulta()`; exige JSON `{ respuesta }` validado
   con Zod; fallback determinista ante error/timeout/JSON inválido;
   deshabilitada sin `AI_API_KEY`; `origen: 'IA'` solo cuando reformula.
5. **Web standalone**: `apps/web/scripts/start-standalone.mjs` carga `.env`
   raíz, copia `.next/static`/`public` y usa `WEB_PORT` (default 3000) para
   no chocar con `PORT=4000`; `next.config.ts` carga `.env` raíz con
   `dotenv`; `npm run start:web` funciona en producción.
6. **Endurecimiento web**: login con passthrough de errores de la API, `502`
   si la API cae o responde sin token válido (incluido token vacío), `maxAge`
   acotado; proxy reenvía `content-type` solo con cuerpo, propaga
   `Idempotent-Replay`, limpia cookie en `401` y devuelve `502` si la API no
   responde.
7. **Documentación**: `PENDIENTE_DATO` documentado como equivalente
   conceptual a `DATOS_INCOMPLETOS` sin renombrar el estado funcional;
   `docs/PRUEBAS.md` con la matriz de pruebas; conteos actualizados;
   `docs/DEPLOYMENT.md` con los artefactos reales; `.env.example` sin
   duplicar `JWT_SECRET`.
8. **Pruebas nuevas**: API unitarias (`errores`, `asistente-ia`, `entorno`);
   API integración (`integridad`, `idempotencia-oc`, `snapshots`,
   `flujo-completo`); web (`jwt-web`, `session`, `middleware`, `api-client`,
   `login-route`, `proxy-route`) y `demo-client.test.ts` ampliado con
   idempotencia de OC y snapshots.

## 5. Cómo ejecutar (desarrollo local)

Requisitos: Node >= 22 (npm incluido), PostgreSQL 16 (o Docker).

```bash
npm install
cp .env.example .env      # ajuste DATABASE_URL, JWT_SECRET (>= 32 caracteres)
docker run -d --name construmax-pg -p 5433:5432 \
  -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=postgres \
  postgres:16-alpine
npm run db:reset          # migraciones + seed en la base construmax
npm run build
npm run start:api         # http://localhost:4000
npm run start:web         # http://localhost:3000 (WEB_PORT)
```

Cuentas de ejemplo (ver `README.md`):

| Rol | Usuario | Contraseña |
| --- | --- | --- |
| ALMACEN | `almacen@construmax.pe` | `Almacen#2026` |
| COMPRAS | `compras@construmax.pe` | `Compras#2026` |
| VENTAS | `ventas@construmax.pe` | `Ventas#2026` |
| ADMIN | `admin@construmax.pe` | `Admin#2026` |

`/demo` está disponible solo si `ENABLE_DEMO != 'false'`.

Comandos de verificación: `npm run typecheck`, `npm test`,
`npm run test:unit`, `npm run test:integration`, `npm run build`. Detalle en
`docs/PRUEBAS.md`.

## 6. Reglas de negocio clave (resumen)

- Stock: saldo lógico, en revisión física y disponible para venta =
  saldo lógico − en revisión física.
- Recepciones parciales: transacción ACID con bloqueo `FOR UPDATE` sobre la
  cabecera de la OC, la línea y el saldo; `0 < cantidad <= pendiente`; se
  actualizan saldo y pendiente de la línea antes de evaluar alertas; el
  estado avanza `EMITIDA → PARCIAL → CERRADA`.
- Idempotencia: recepciones/salidas y emisión de OC aceptan `idMov`; mismo
  payload → replay `200` con `Idempotent-Replay: true` y `replay: true`
  (primera emisión de OC `201`); otro payload → `409
  ID_MOVIMIENTO_CONFLICTO`; recuperación con `GET /api/movimientos/:idMov`;
  snapshots históricos en `movimientos_resultados`.
- Kardex append-only; correcciones = ajustes auditados (`AJU-…`).
- Precisión de 3 decimales (`NUMERIC(12,3)`).
- Alertas de stock bajo: activar cuando el disponible para venta está en o
  por debajo del umbral (sin alerta activa); resolver cuando supera el
  umbral.
- Reposición: posición = disponible para venta + en tránsito − reservado;
  punto de pedido = demanda × plazo de entrega + stock de seguridad;
  nivel objetivo = punto de pedido + demanda × cobertura adicional; si
  la posición supera el punto de pedido no se compra; si no, la cantidad
  sugerida = brecha llevada al lote mínimo y redondeada al múltiplo.
  Faltan datos → `DATOS_INCOMPLETOS` (sin estimar; equivalente conceptual a
  `PENDIENTE_DATO` del mockup).
- Discrepancias: conteo ≠ saldo abre revisión; `AJUSTAR` crea ajuste en el
  kardex por la diferencia y libera la revisión; `MANTENER` solo libera;
  segunda resolución → `409 REVISION_YA_RESUELTA`.
- Asistente: responde solo con datos registrados; la IA opcional únicamente
  reformula respuestas `CONSULTA` con fallback determinista.

Detalle completo en `docs/API.md`, `docs/ARCHITECTURE.md` y
`docs/PRUEBAS.md`.

## 7. Estado de la base de desarrollo

Los tests de integración usan su propia base (`construmax_test`,
configurable con `TEST_DATABASE_URL`) y recrean el esquema por archivo; no
tocan la base de desarrollo `construmax`. Si desea volver al estado de
semilla en desarrollo:

```bash
npm run db:reset
```

La verificación funcional previa en navegador cubrió: login por rol,
existencias, recepción parcial (10 + 20 que cierra la OC-2026-0001 y resuelve
la alerta de CEM-001), salida rechazada por cantidad mayor que el disponible
(15 > 13 para TUB-004), salida de 4 (TUB-004 de 13 a 9, activando alerta),
conteo con sobrante en CEM-001 resuelto con `MANTENER`, discrepancia de
TUB-004 resuelta con `AJUSTAR` (`AJU-…` de -3), emisión de orden por COMPRAS
(OC-2026-0005, SKU duplicado rechazado), parámetros de reposición de ACR-002,
simulador de reposición (válido y con datos faltantes), asistente (venta no
disponible, dato no registrado, reposición), filtros de kardex, drawer de
auditoría (revisiones, trazabilidad, ajustes) y acceso restringido de VENTAS
en `/recepcion`.

## 8. Pendiente para continuar

Checklist real tras la auditoría:

1. **Pruebas manuales en navegador de `/demo`**: cambiar rol (ALMACEN,
   COMPRAS, VENTAS, ADMIN), reiniciar datos, alternar la simulación de
   pérdida de respuesta y verificar la recuperación; el comportamiento está
   cubierto por `demo-client.test.ts` (80 pruebas web en total).
2. **Validación en host real de Docker Compose, nginx y systemd**: los
   artefactos están materializados y documentados, pero no se ejecutaron
   `docker compose up --build` ni `systemctl` en esta máquina Windows.
   Probar en un host Linux/CI con Docker.
3. **Validación contra un proyecto Supabase real**: aplicar
   `supabase/init.sql` / `init-demo.sql` en el SQL editor y probar
   `DATABASE_URL` (transaction pooler) + `DIRECT_URL` (session pooler) con
   credenciales reales; no hay credenciales en el repositorio.
4. **Capa de IA opcional**: probar con una `AI_API_KEY` real (el flujo y el
   fallback están cubiertos con mocks en `asistente-ia.test.ts`).
5. Mantener `npm run typecheck`, `npm test` y `npm run build` en verde tras
   cualquier cambio y actualizar los conteos de `README.md` y
   `docs/PRUEBAS.md` si se añaden o quitan pruebas.

## 9. Referencias

- `README.md`
- `docs/ARCHITECTURE.md`
- `docs/API.md`
- `docs/DEPLOYMENT.md`
- `docs/PRUEBAS.md`
- `supabase/README.md`
- `apps/api/src/`, `apps/web/src/`, `packages/domain/src/` (código fuente)
- `deploy/` (Dockerfiles, compose, nginx, systemd, backup)
- `maqueta_documentacion/index.html`, `docs/reference/index.html`
  (referencia visual)
