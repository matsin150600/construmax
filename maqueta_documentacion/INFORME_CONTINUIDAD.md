# INFORME DE CONTINUIDAD — CONSTRUMAX

Este documento registra todo el trabajo realizado en el proyecto CONSTRUMAX y
lo que sigue pendiente para que otro agente pueda continuar el desarrollo.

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

El sistema debe cumplir las reglas de negocio descritas en
`README.md` y `docs/API.md`: recepciones parciales con transacciones ACID y
bloqueos `SELECT … FOR UPDATE`, idempotencia por `idMov`, kardex append-only,
ajustes auditados, precisión de 3 decimales, reposición calculada en el
backend sin estimar datos faltantes, revisiones de conteo físico con
decisiones `AJUSTAR`/`MANTENER`, y UI en español con etiquetas de negocio
(nunca códigos internos del mockup).

## 2. Resumen del estado

Toda la parte de producto y de pruebas está implementada y verificada:

- Monorepo, dependencias instaladas y scripts raíz (`dev`, `build`,
  `typecheck`, `test`, `test:unit`, `test:integration`, `db:migrate`,
  `db:seed`, `db:reset`).
- `packages/domain`: 14 pruebas (motor de reposición, formataje, etiquetas,
  roles).
- `apps/api`: 80 pruebas (unitarias de validación y seguridad; integración:
  auth/RBAC, concurrencia, idempotencia, recepciones, salidas, reposición,
  discrepancias, asistente).
- `apps/web`: 36 pruebas del motor de demostración
  (`src/lib/demo-client.test.ts`: paridad con la API, RBAC, idempotencia,
  recuperación de salida perdida, reposición, asistente, auditoría, control de
  rol/reset de la demo).
- `npm run typecheck` pasa en domain, api y web; `npm run build` pasa
  (API con tsup; web con Next.js standalone).
- La verificación end-to-end en navegador (API + web en local) se completó
  para: login por rol, existencias, recepción parcial (10 + 20 que cierra la
  OC-2026-0001 y resuelve la alerta de CEM-001), salida rechazada por
  cantidad mayor que el disponible (15 > 13 para TUB-004), salida de 4
  (TUB-004 pasa de 13 a 9, activando la alerta de stock bajo), conteo con
  sobrante en CEM-001 (40 vs 38 → discrepancia, resuelta con
  `MANTENER`), discrepancia de TUB-004 resuelta con `AJUSTAR` (ajuste
  `AJU-…` de -3), emisión de orden por COMPRAS (OC-2026-0005, validación
  de SKU duplicado rechazada), completado de parámetros de reposición de
  ACR-002 por COMPRAS, simulador de reposición con ejemplo válido y con
  ejemplo de datos faltantes, asistente (venta no disponible, dato no
  registrado, reposición), filtros de kardex, drawer de auditoría (tabs:
  revisiones físicas, trazabilidad de eventos, historial de ajustes) y
  acceso restringido de VENTAS en `/recepcion`.

## 3. Trabajo realizado por frentes

### 3.1 Estructura del monorepo

Carpetas: `apps/api`, `apps/web`, `packages/domain`, `supabase/`,
`docs/reference`, `maqueta_documentacion`, `deploy/` (vacío, ver
pendiente), `README.md`, `.env.example`.

### 3.2 `@construmax/domain`

- `tipos.ts`: tipos de dominio (sesión, existencias, órdenes, líneas,
  recepción/salida, movimiento kardex, discrepancia, reposición, respuesta
  del asistente, evento de auditoría).
- `roles.ts`: roles (`ALMACEN`, `COMPRAS`, `VENTAS`, `ADMIN`), etiquetas de
  rol, `puedeVerAuditoria`.
- `etiquetas.ts`: etiquetas de negocio (estados de orden, tipos de
  movimiento, estados/decisiones de discrepancia, prioridades de
  reposición, eventos de auditoría).
- `format.ts`: formateo de cantidades (3 decimales).
- `reposicion.ts`: motor de reposición puro (`calcularReposicion`) con
  decimal.js; detecta datos faltantes (`DATOS_INCOMPLETOS`) y calcula
  posición, punto de pedido, nivel objetivo, brecha y cantidad sugerida
  (redondeo al lote mínimo y al múltiplo).
- Pruebas: `reposicion.test.ts` (14).

### 3.3 API (`apps/api`)

Fuentes:

- `src/app.ts`: `crearApp()` (sin abrir el puerto; usado también por
  Supertest). helmet, CORS (orígenes permitidos), JSON limitado a 256 kb,
  pino-http (request id `X-Request-Id`, nivel por status), `/healthz` y
  `/readyz`; monta las rutas bajo `/api`.
- `src/server.ts`: arranque HTTP, cierre ordenado (SIGTERM/SIGINT).
- `src/routes.ts`: registro de rutas y middleware por endpoint (auth JWT,
  `requerirRol`, rate limit de login 30/15 min).
- `src/config/env.ts`: validación de entorno con Zod.
- `src/db/`: pool, query helpers, transacciones ACID (`enTransaccion`).
- `src/lib/`: errores HTTP tipados (`HttpError`, contrato
  `{ error: { codigo, mensaje, detalles? } }`), JWT HS256, validación con
  Zod, logger.
- `src/modules/`:
  - `auth`: login (scrypt), JWT, `/api/auth/me`.
  - `inventario`: existencias, conteos y discrepancias (revisiones físicas).
  - `recepciones`: emisión de órdenes de compra; recepciones parciales/totales.
  - `movimientos`: salidas y kardex (listado, recuperación por `idMov`).
  - `reposicion`: listado, simulador (`POST /api/reposicion/calcular`) y
    guardado de parámetros (`PUT /api/reposicion/parametros/:sku`).
  - `asistente`: consultas en lenguaje natural (solo datos registrados).
  - `auditoria`: discrepancias, resolución, eventos y ajustes.
- Esquema y seguridad en `supabase/migrations` (ver `supabase/README.md`).

### 3.4 Web (`apps/web`)

Fuentes principales:

- `src/middleware.ts`: verifica el JWT de la cookie `construmax_sesion`
  (Edge runtime) antes de servir rutas de operación.
- `src/app/api/auth/login/route.ts`: hace proxy a `API_URL` y establece la
  cookie httpOnly `construmax_sesion` con el token (secure según
  `COOKIE_SECURE`/`NODE_ENV=production`).
- `src/app/api/auth/logout/route.ts`: borra la cookie.
- `src/app/api/proxy/[...path]/route.ts`: proxy autenticado hacia la API
  reenvía la cookie como `Authorization: Bearer`; propaga `Idempotent-Replay`.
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
  `GET /api/movimientos/:idMov`.

### 3.5 Base de datos

- `supabase/migrations/20261218000100_esquema_operativo.sql`: esquema
  3FN, `NUMERIC(12,3)`, índices (incluido
  `(id_oc, num_linea, sku)`), constraints por fila.
- `supabase/migrations/20261218000200_kardex_inmutable_auditoria_rls.sql`:
  kardex y eventos de auditoría append-only (triggers), RLS deny-all para
  `anon`/`authenticated`, roles creados condicionalmente.
- `supabase/migrations/20261218000300_vistas_consulta.sql`: vista
  `v_existencias`.
- `supabase/seed.sql`: usuarios de desarrollo (ver tabla de cuentas),
  ubicación `BC-01`, productos, proveedores, parámetros de reposición,
  órdenes de compra, 9 movimientos de kardex, alerta de stock bajo activa en
  CEM-001 y discrepancia de TUB-004 en revisión física.
- Detalle y seguridad en `supabase/README.md`.

### 3.6 Documentación

Creada/actualizada:

- `README.md` (raíz): descripción, estructura, stack, puesta en marcha,
  cuentas de ejemplo, scripts, reglas de negocio resumidas, mapa de
  documentación.
- `.env.example` (raíz).
- `docs/ARCHITECTURE.md`: arquitectura, módulos, flujos, reglas,
  notas de integración.
- `docs/API.md`: endpoints, DTOs, idempotencia, recuperación, catálogo de
  errores.
- `docs/DEPLOYMENT.md`: variables, ejecución standalone, diseño Docker,
  nginx con TLS/HTTPS, systemd, backup y pendientes.
- `supabase/README.md`: esquema, seguridad RLS/append-only, datos.

### 3.7 Verificación y correcciones

Durante la verificación en navegador se detectaron y se corrigieron:

1. **Bug de la UI**: el `AuditDrawer` se renderizaba siempre para roles con
   acceso a auditoría (aunque `abierto` fuera false), por lo que el cajón
   no se podía cerrar. Corrección en
   `apps/web/src/components/AuditDrawer.tsx`: el portal solo se monta cuando
   `abierto` es true (`if (!montado || !abierto) return null;`).
2. Se verificó que el `next start` emite el aviso
   *"does not work with output: standalone"*; para producción se debe usar
   el servidor standalone (`node
   apps/web/.next/standalone/apps/web/server.js`) con `.next/static`
   copiado a `.next/standalone/apps/web/.next/static`.
3. Se creó `.env.example` como plantilla de variables (el `.env` real
   está ignorado).

## 4. Cómo ejecutar (desarrollo local)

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
npm run start:web         # http://localhost:3000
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
`npm run test:unit`, `npm run test:integration`.

## 5. Reglas de negocio clave (resumen)

- Stock: saldo lógico, en revisión física y disponible para venta =
  saldo lógico − en revisión física.
- Recepciones parciales: transacción ACID con bloqueo `FOR UPDATE` sobre la
  cabecera de la OC, la línea y el saldo; `0 < cantidad <= pendiente`; se
  actualizan saldo y pendiente de la línea antes de evaluar alertas; el
  estado avanza `EMITIDA → PARCIAL → CERRADA`.
- Idempotencia: mismo `idMov` + mismo payload → `200` con `Idempotent-Replay: true` y `replay: true`; otro payload → `409 ID_MOVIMIENTO_CONFLICTO`. Recuperación con `GET /api/movimientos/:idMov`.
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
  Faltan datos → `DATOS_INCOMPLETOS` (sin estimar).
- Discrepancias: conteo ≠ saldo abre revisión; `AJUSTAR` crea ajuste en el
  kardex por la diferencia y libera la revisión; `MANTENER` solo libera;
  segunda resolución → `409 REVISION_YA_RESUELTA`.

Detalle completo en `docs/API.md` y `docs/ARCHITECTURE.md`.

## 6. Estado de la base de desarrollo

Tras la verificación en navegador, la base local `construmax` quedó
modificada respecto al seed. Para volver al estado de semilla:

```bash
npm run db:reset
```

Cambios observados en la verificación (para referencia):

- Se recibieron 10 y luego 20 unidades de CEM-001 sobre OC-2026-0001
  (movimientos `REC-20261218-R6MQDA`, `REC-20261218-97EJSQ`); la OC-2026-0001
  pasó a `CERRADA` y la alerta de stock bajo de CEM-001 se resolvió.
- Se registró una salida de 4 UNID de TUB-004 (`SAL-20261218-TDVG65`);
  TUB-004 quedó con saldo lógico 9 UNID (13 − 4) y disponible 9 UNID,
  activando la alerta de stock bajo (umbral 10).
- Discrepancia de TUB-004 (faltante de 3) se resolvió con `AJUSTAR`
  (ajuste `AJU-A9498244-42AA-4026-8DF8-926CDAB2B927`, saldo 16 → 13).
- Conteo de CEM-001 con conteo 40 vs saldo 38 abrió una discrepancia
  (sobrante de 2) que se resolvió con `MANTENER` (sin movimiento en el
  kardex).
- Se emitió la orden OC-2026-0005 por COMPRAS (1 línea: CEM-001, 25 u.,
  precio 28.50).
- Los parámetros de reposición de ACR-002 se completaron (plazo de entrega
  20 días), de modo que ACR-002 pasó de `DATOS_INCOMPLETOS` a cálculo.

## 7. Pendiente para continuar

Checklist de trabajo pendiente:

1. **Artefactos de despliegue** (diseñados en `docs/DEPLOYMENT.md`):
   - `apps/api/Dockerfile`
   - `apps/web/Dockerfile`
   - `docker-compose.yml` (raíz): db, migrador/seed, api, web, nginx.
   - `deploy/nginx/construmax.conf` (TLS/HTTPS).
   - `deploy/systemd/construmax-api.service` y
     `deploy/systemd/construmax-web.service`.
   - `deploy/scripts/backup.sh`.
2. **Verificación manual de `/demo`** en navegador: cambiar rol (ALMACEN,
   COMPRAS, VENTAS, ADMIN), reiniciar datos, alternar la simulación de
   pérdida de respuesta y verificar la recuperación de la recepción/salida
   perdida (el comportamiento ya está cubierto por las 36 pruebas de
   `apps/web/src/lib/demo-client.test.ts`).
3. **Empaquetado del build standalone de la web**: al construir la imagen o
   ejecutar el contenedor, copiar `.next/static` a
   `.next/standalone/apps/web/.next/static` (ver `docs/DEPLOYMENT.md`).
4. **Documentación pendiente de despliegue**: los archivos del punto 1
   deben documentarse en `docs/DEPLOYMENT.md` como "materializados" una vez
   creados.
5. Mantener `npm run typecheck`, `npm test` y `npm run build` en verde
   tras cualquier cambio.

## 8. Referencias

- `README.md`
- `docs/ARCHITECTURE.md`
- `docs/API.md`
- `docs/DEPLOYMENT.md`
- `supabase/README.md`
- `apps/api/src/`, `apps/web/src/`, `packages/domain/src/` (código fuente
  de referencia)
- `maqueta_documentacion/index.html`, `docs/reference/index.html`
  (referencia visual)
