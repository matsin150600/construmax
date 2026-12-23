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

## 10. Actualización posterior (admin/catálogos/seed real)

Cambios aplicados después del estado descrito en las secciones 1-9:

- **Migración 0004** (`supabase/migrations/20261218000400_admin_catalogos.sql`): agrega rol `AUDITORIA` a constraints de usuarios/auditoría; campos de administración en usuarios (`bloqueado`, `debe_cambiar_password`, `actualizado_en`); campos comerciales en proveedores (`plazo_entrega_dias`, `lote_minimo`, `condiciones`); `factor_conversion` en productos; índices de apoyo.
- **Roles:** dominio/API/web soportan `ALMACEN, COMPRAS, VENTAS, AUDITORIA, ADMIN`. Auditoría visible para `ADMIN` y `AUDITORIA`; resolución de discrepancias y panel de administración solo `ADMIN`.
- **API (nuevos endpoints):** `GET/POST/PUT /api/proveedores`, `GET/POST/PUT /api/categorias`, `GET/POST/PUT /api/productos`, `GET /api/unidades`, `GET/POST/PUT /api/ubicaciones`, `GET/POST/PUT /api/admin/usuarios`. RBAC en servidor y validación Zod.
- **Usuarios admin:** crear/editar/activar-desactivar/bloquear, asignar rol, rotar contraseña/forzar cambio, auditoría de cambios. Sin borrado destructivo; sin auto-desactivación/autobloqueo/autocambio de rol; no permite dejar el sistema sin al menos un `ADMIN` activo.
- **Catálogos:** CRUD de proveedores/productos/categorías/ubicaciones con activación/desactivación lógica y validaciones (RUC/SKU/código únicos, `409` por conflicto).
- **Seed real independiente:** `sql/seed_produccion_real.sql` (y copia `supabase/seed_real.sql`), idempotente, sin datos demo; incluye admin inicial `admin@construmax.local` (contraseña temporal `Cambiar#2026`, `debe_cambiar_password=TRUE`).
- **Web:** nueva ruta `/administracion` (solo ADMIN) con gestión de usuarios y catálogos maestros; navegación actualizada.
- **Docs/init:** `supabase/init.sql` e `init-demo.sql` regenerados para incluir 0001-0004. Se actualizó `docs/API.md` y `supabase/README.md`; README/DEPLOYMENT/ARCHITECTURE/PRUEBAS quedan alineados en esta pasada.
- **Verificación de esta actualización:** `npm run typecheck` OK (domain/api/web), `npm run test:unit -w @construmax/api` OK (44), `npm run test -w @construmax/web` OK (80), `npm run test:unit -w @construmax/domain` OK (14). No se agregaron pruebas nuevas ni se ejecutaron integraciones Docker/Supabase real en esta pasada.
- **Pendientes vigentes:** aplicar migración 0004 en la BD activa antes de usar login/admin (error observado: columna `bloqueado` inexistente si falta migración); pruebas de integración/CI; validación Docker/nginx/systemd en host Linux; validación contra Supabase real; agregar pruebas automatizadas para CRUD admin/catálogos/RBAC nuevos.

## 11. Pase DevOps: empaquetado Docker / Compose / nginx / respaldos

Fecha: 2026-12-22. Continúa la sección 10.

### Auditoría previa y cambios aplicados
- **`deploy/Dockerfile.api`**: antes el runtime copiaba `/app` completo (incluía dependencias de desarrollo y de la web). Ahora es multi-stage `deps → build → prod-deps → runtime`: compila la API con tsup (empaqueta `@construmax/domain` por `noExternal` y genera `dist/scripts/{migrate,seed}.js`), instala solo dependencias de producción de la API (`npm ci --omit=dev --workspace @construmax/api`), y copia `dist`, `package.json`, `supabase/{migrations,seed.sql,seed_real.sql}`; usuario `node`, `SUPABASE_DIR=/app/supabase`, healthcheck `/healthz`. Nuevo `deploy/docker-entrypoint.api.sh` aplica migraciones pendientes con control (`migraciones_aplicadas`) antes de arrancar (`RUN_MIGRATIONS=false` lo omite).
- **`deploy/Dockerfile.web`**: multi-stage `deps → build → runtime`; copia solo `.next/standalone`, `.next/static`, `scripts/start-standalone.mjs` y `dotenv` (única dependencia del script de arranque). Mantiene `WEB_PORT=3000`, `HOSTNAME=0.0.0.0`, carga opcional de `.env` raíz, estáticos y healthcheck `/login`; usuario `node`.
- **`deploy/docker-compose.yml`**: ya no monta `supabase/init.sql` en `docker-entrypoint-initdb.d`; las migraciones `0001`-`0004` las aplica el entrypoint de la API con tracking. Redes `backend` (`internal: true`, solo `db`↔`api`) y `frontend` (`api`↔`web`); `db` sin puerto publicado; `api`/`web` solo en `127.0.0.1`; volumen `construmax_pgdata`; `ENABLE_DEMO` respetado desde `.env` (default `false`); variables `COMPOSE_DATABASE_URL/DIRECT_URL/DB_SSL/RUN_MIGRATIONS`; semillas real y demo separadas y explícitas (no automáticas).
- **`deploy/docker-compose.supabase.yml`** (nuevo): override para usar Supabase sin `db` (`!reset` de `depends_on`, `COMPOSE_*`, `DB_SSL=auto|require`, `db` en perfil no activado).
- **`.env.example`**: documenta puertos, variables Compose y alternancia PostgreSQL en contenedor vs Supabase (transaction pooler 6543 runtime / session pooler 5432 `DIRECT_URL`, SSL, comando de levantamiento).
- **`deploy/nginx/construmax.conf`**: `map` de upgrade para keepalive real, `server_tokens off`, cabeceras de seguridad, `X-Forwarded-Host`, timeouts, y bloque HTTPS comentado separado (`TLSv1.2/1.3`, HSTS, redirección 80→443).
- **`deploy/scripts/backup.sh`**: `umask 077`, chequeo de `pg_dump`, detección SSL `auto` para Supabase/`sslmode=require`, validación de retención, archivo `.partial` atómico, verificación de dump no vacío y limpieza ante error.
- **`apps/api/tests/integration/auth-rbac.test.ts`**: se actualizó una aserción obsoleta de `/api/proveedores` (el proveedor ahora devuelve también los campos comerciales de la migración 0004) usando `objectContaining`; el conteo de pruebas no cambia.
- **`docs/DEPLOYMENT.md`**: secciones 1, 4, 5, 7 y 9 actualizadas al nuevo empaquetado, Compose, Supabase, nginx, respaldo y verificación.

### Verificación ejecutada
- `npm run typecheck` OK (domain, api, web).
- `npm test` OK: **215 pruebas / 25 archivos** (domain 14, web 80, api 121 = 44 unitarias + 77 integración contra `construmax_test` local en 5433). Conteos sin cambios respecto de `docs/PRUEBAS.md`.
- `npm run build` OK (API tsup + web Next standalone; genera `apps/web/.next/standalone/apps/web/server.js`).
- `docker compose -p construmax-pase --env-file .env -f deploy/docker-compose.yml up -d --build` OK en Docker Desktop (Engine 29.7.2, Compose 5.4.0), con `API_PORT=4100`, `WEB_PORT=3100` y `CORS_ORIGINS=http://localhost:3100`:
  - Imágenes construidas: `construmax-api:local` y `construmax-web:local`; contenido runtime `/app`: ~19 MB API y ~68 MB web; ambos ejecutan como usuario `node`.
  - `db`, `api` y `web` en estado `healthy`; `db` sin puerto en el host (verificado que 55432 no escucha).
  - Logs de API: aplicadas `0001`-`0004` en el primer arranque; tras reinicio: `No hay migraciones pendientes.`.
  - `sql/seed_produccion_real.sql` aplicado dos veces en el contenedor `db`: exit 0 ambas, sin duplicados.
  - HTTP web/API: `GET :4100/healthz` 200, `GET :4100/readyz` 200; `GET :3100/login` 200, `GET :3100/demo` 200 y assets `/_next/static/...` 200; sin cookie `GET :3100/api/proxy/auth/me` 401 con `Set-Cookie: construmax_sesion=; Max-Age=0; HttpOnly; SameSite=lax`; `GET :3100/administracion` 307 a login; login con `admin@construmax.local` 200 + cookie y `/api/proxy/auth/me` 200 (`Administrador inicial`, rol ADMIN).
  - `nginx -t` OK con `nginx:1.27-alpine` sobre `deploy/nginx/construmax.conf`.
  - `deploy/scripts/backup.sh`: `bash -n` OK y prueba real contra `db` del compose con contenedor temporal `postgres:16-alpine` (`bash` instalado en el contenedor): dump custom de ~71 KB y `pg_restore --list` OK (166 entradas TOC).
  - `docker compose config -q` OK en modo local y con el override Supabase (variables `COMPOSE_*` de prueba).
- Contenedores/volumen/redes de prueba eliminados al finalizar (`down -v`).

### Pendientes / bloqueos
- Supabase real no se validó en esta pasada (no se usaron credenciales ni tráfico contra Supabase; solo se validó configuración/override).
- TLS real con certificados, nginx, systemd y cron de respaldos no se ejecutaron en un host Linux productivo; `nginx -t` valida sintaxis, no el certificado ni el proxy en vivo.
- Pendiente recomendado para CI: servicio PostgreSQL 16 en el pipeline para `npm test` de integración, `docker compose config` y build de ambas imágenes.
