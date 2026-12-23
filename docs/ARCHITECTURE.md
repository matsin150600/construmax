# Arquitectura de CONSTRUMAX

Este documento describe la arquitectura del monorepo, los módulos de cada
pieza, los flujos principales y las consideraciones de integración.

## 1. Visión y principios

CONSTRUMAX es una plataforma operativa de inventario compuesta por:

- **Web** (Next.js 15, App Router, React 19): interfaz comercial en español,
  con sesión por cookie httpOnly, proxy hacia la API y un modo demostración
  offline (`/demo`).
- **API** (Express 5, `pg`, Zod 4, `jose`): es el **único punto de escritura**
  de todo el inventario. Todas las rutas de escritura validan DTO con Zod,
  aplican RBAC por rol y emiten errores tipados con contrato fijo.
- **Dominio compartido** (`@construmax/domain`): tipos, etiquetas de negocio,
  formateo de cantidades y el motor de reposición (lógica pura, usa decimal.js).

Principios transversales:

- La UI **nunca muestra códigos internos** del mockup (P1–P7, RN-01, CU-03,
  RF-16, 3FN, UML-01, DISC-003, E02–E08); solo etiquetas de negocio
  ("En revisión física", "Disponible para venta", etc.).
- Las operaciones de recepción/salida son **idempotentes** y recuperables
  tras pérdida de respuesta.
- El kardex es **append-only**; las correcciones se hacen con ajustes
  auditados.
- Todos los montos/cantidades usan precisión de 3 decimales
  (`NUMERIC(12,3)`).
- Las revisiones de conteo físico y la auditoría son de solo
  Supervisor de Administración / ADMIN.
- Ningún dato faltante en reposición se estima: se devuelve un estado
  `DATOS_INCOMPLETOS` con la lista de campos faltantes.

## 2. Estructura del monorepo

```
construmax/
├── package.json            # scripts raíz (workspaces, typecheck, test, db:*)
├── .env.example
├── .gitignore
├── apps/
│   ├── api/
│   │   ├── src/
│   │   │   ├── app.ts            # crearApp(): Express + helmet/cors/pino
│   │   │   ├── server.ts         # arranque del servidor HTTP
│   │   │   ├── routes.ts         # registro de rutas y middleware por endpoint
│   │   │   ├── config/env.ts      # variables de entorno validadas (zod)
│   │   │   ├── db/               # pool, query, transacciones
│   │   │   ├── lib/               # errores HTTP tipados, JWT, validación, logger
│   │   │   ├── scripts/          # migrate.ts, seed.ts (CLI de base de datos)
│   │   │   └── modules/           # auth, existencias, órdenes, recepciones,
│   │   │                           # salidas, movimientos/kardex, conteos,
│   │   │                           # reposición, asistente, auditoría
│   │   └── tests/                # unit (validación, seguridad, entorno,
│   │       │                     # errores, asistente/IA) + integration
│   │       ├── integration/      # auth/rbac, concurrencia, idempotencia,
│   │       │                     # idempotencia-oc, snapshots, integridad,
│   │       │                     # recepciones, salidas, reposición,
│   │       │                     # discrepancias, asistente, flujo-completo
│   │       └── helpers/entorno.ts # prepara la BD de prueba
│   └── web/
│       ├── src/
│       │   ├── middleware.ts       # verifica el JWT de la cookie
│       │   ├── app/
│       │   │   ├── layout.tsx
│       │   │   ├── login/page.tsx
│       │   │   ├── (app)/layout.tsx + páginas (existencias, recepciones,
│       │   │   │                     reposición, asistente, movimientos)
│       │   │   ├── demo/page.tsx
│       │   │   └── api/            # auth/login, auth/logout, proxy a la API
│       │   ├── components/
│       │   │   ├── AppShell.tsx, OnlineShell.tsx
│       │   │   ├── AuditDrawer.tsx, Modal.tsx
│       │   │   └── views/          # ExistenciasView, RecepcionView,
│       │   │                       # ReposicionView, AsistenteView,
│       │   │                       # MovimientosView
│       │   ├── lib/                # api-client.ts, session.ts, jwt-web.ts,
│       │   │                       # demo-client.ts, demo-seed.ts,
│       │   │                       # demo-asistente.ts
│       │   └── globals.css
│       ├── scripts/start-standalone.mjs # arranque standalone (WEB_PORT,
│       │                                # copia estáticos, carga .env raíz)
│       └── next.config.ts           # standalone + dotenv de la raíz
├── packages/domain/
│   └── src/
│       ├── index.ts, tipos.ts, roles.ts, etiquetas.ts, format.ts,
│       ├── reposicion.ts (+ reposicion.test.ts)
├── supabase/
│   ├── migrations/ (esquema operativo, kardex+RLS, vistas consulta)
│   ├── seed.sql
│   ├── init.sql       # solo esquema (producción / Supabase)
│   └── init-demo.sql  # esquema + datos de ejemplo (solo demo/desarrollo)
├── docs/
│   ├── ARCHITECTURE.md, API.md, DEPLOYMENT.md, PRUEBAS.md
│   └── reference/index.html
├── maqueta_documentacion/  # HTML de referencia visual
└── deploy/                 # Dockerfiles, compose, nginx, systemd y backup
```

## 3. `@construmax/domain`

Paquete puro (`type: module`, sin dependencias de runtime) consumido por la API
y la web. Exporta:

- `tipos.ts`: tipos de dominio (`UsuarioSesion`, `LoginInput`,
  `ExistenciaItem`, `OrdenCompra`, `LineaOrdenCompra`, `RecepcionInput`,
  `SalidaInput`, `MovimientoKardex`, `ParametrosReposicion`, cálculos de
  reposición, etc.).
- `roles.ts`: constantes de roles (`ALMACEN`, `COMPRAS`, `VENTAS`, `ADMIN`),
  etiquetas de rol y `puedeVerAuditoria`.
- `etiquetas.ts`: etiquetas de negocio para estados de orden
  ("Emitida", "Recepción parcial", "Cerrada"), tipos de movimiento,
  estados de discrepancia, decisiones de resolución, prioridades de
  reposición y etiquetas de eventos de auditoría.
- `format.ts`: formateo de cantidades con precisión de 3 decimales.
- `reposicion.ts`: motor de reposición puro (`calcularReposicion`) con
  decimal.js: detecta datos faltantes, calcula posición, punto de pedido,
  nivel objetivo, brecha y cantidad sugerida (redondeo al lote mínimo y al
  múltiplo), y prioridad (`CRITICA`/`ALTA`/`NINGUNA`). Incluye sus pruebas
  (14 en total en el paquete).

## 4. API (`apps/api`)

### 4.1 Arranque y app

- `src/config/env.ts`: valida variables (`NODE_ENV`, `PORT`, `DATABASE_URL`,
  `JWT_SECRET >= 32`, `SESSION_TTL_MINUTES`, `CORS_ORIGINS`, `LOG_LEVEL`,
  `TRUST_PROXY` con default `0`) con Zod. Carga `.env` desde `cwd` o desde la
  raíz del monorepo. Variables opcionales: `DIRECT_URL` (migraciones/semillas;
  si falta se usa `DATABASE_URL`), `DB_SSL=auto|require|disable` (default
  `auto`) y la capa de IA del asistente (`AI_API_URL`, `AI_API_KEY`,
  `AI_MODEL`, `AI_TIMEOUT_MS`). Las cadenas vacías se tratan como no
  definidas.
- `src/db/pool.ts`: `Pool` de `pg` con detección TLS (`usaSsl`: hosts de
  Supabase o `sslmode=require`), `crearPool(url, max, sslMode)` y
  `asegurarBaseDatos(url, sslMode)` (crea la base en UTF-8 con
  `TEMPLATE template0` si no existe). `src/db/query.ts`: helpers de consulta;
  `enTransaccion(client)` para transacciones ACID.
- `src/app.ts`: `crearApp({ pool, config, logger })` (sin abrir el puerto,
  usado también por Supertest). Configura helmet, CORS (orígenes permitidos),
  JSON limitado a 256 kb, pino-http (request id, niveles por status) y
  expone `/healthz` y `/readyz`. Monta las rutas bajo `/api`.
- `src/server.ts`: arranca el servidor HTTP en `config.puerto`, maneja
  SIGTERM/SIGINT con cierre ordenado.

### 4.2 Middleware de autenticación y autorización

- `src/middleware/auth.ts`: verifica el JWT (HS256) de la cabecera
  `Authorization: Bearer …`; los roles protegen rutas con `requerirRol(...)`.
- `POST /api/auth/login` tiene límite de rate limit (30 intentos / 15 minutos) y
  devuelve un JWT con la sesión del usuario.
- El resto de rutas exige sesión (`auth`) salvo las de salud (`/healthz`,
  `/readyz`, `/api/salud`) y el login.

Matriz de acceso (ver también `docs/API.md`):

| Endpoint | Rol requerido |
| --- | --- |
| `GET /healthz`, `GET /readyz`, `GET /api/salud`, `POST /api/auth/login` | público (login limitado) |
| `GET /api/existencias`, `GET /api/ordenes-compra`, `GET /api/movimientos`, `GET /api/movimientos/:idMov`, `GET /api/reposicion`, `POST /api/reposicion/calcular`, `POST /api/asistente/consulta`, `GET /api/auth/me` | cualquier rol autenticado |
| `POST /api/ordenes-compra`, `GET/POST/PUT /api/proveedores`, `GET/POST/PUT /api/productos`, `GET/POST/PUT /api/categorias`, `PUT /api/reposicion/parametros/:sku` | COMPRAS, ADMIN |
| `POST /api/recepciones`, `POST /api/salidas`, `POST /api/conteos` | ALMACEN, ADMIN |
| `GET /api/auditoria/discrepancias`, `POST /api/auditoria/discrepancias/:id/resolver`, `GET /api/auditoria/eventos`, `GET /api/auditoria/ajustes` | ADMIN |

La UI replica esta matriz (sidebar y vistas de acceso restringido).

### 4.3 Módulos por dominio

- **auth** (`modules/auth`): login con credenciales (scrypt), emisión de
  token, `/api/auth/me`.
- **inventario/existencias** (`modules/inventario`): existencias con
  saldo lógico, en revisión física y disponible para venta; búsqueda por
  texto.
- **recepciones/ordenes** (`modules/recepciones`): emisión de órdenes de
  compra (`nuevaOrdenSchema`, con `idMov` opcional), cotización histórica por
  línea (`precioUnitario` se conserva en `lineas_orden_compra`). La emisión
  es idempotente por `idMov` (`id_mov_origen` único en `ordenes_compra`, lock
  de asesoría por identificador): `201` la primera vez, `200` con
  `Idempotent-Replay: true` / `replay: true` en un reintento idéntico y `409
  ID_MOVIMIENTO_CONFLICTO` si el payload cambia. El replay no consume
  correlativo ni audita una emisión duplicada.
- **recepciones/recepciones** (`modules/recepciones/recepciones.service.ts`):
  recepciones parciales/totales en una transacción ACID. Se bloquea la
  cabecera de la OC, la línea de la orden y el saldo de la
  ubicación (`SELECT … FOR UPDATE` en ese orden) para evitar
  interbloqueos; se validan `cantidad > 0`, `cantidad <= pendiente`,
  idempotencia por `idMov`; se actualizan saldo, pendiente de la línea y el
  estado de la orden (`EMITIDA → PARCIAL → CERRADA`) y se evalúan alertas
  de stock bajo después de actualizar saldo y línea.
- **movimientos/salidas** (`modules/movimientos/salidas.service.ts`): salidas
  solo sobre disponible para venta; error `STOCK_INSUFICIENTE` si no hay
  suficiente (con detalle de disponible).
- **movimientos/movimientos.repo.ts**: listado del kardex (filtros
  `limite`, `sku`, `tipo`) y recuperación por `idMov`
  (`GET /api/movimientos/:idMov`) para recuperar una operación cuyo
  cliente no recibió la respuesta. Cada movimiento guarda su resultado
  original en `movimientos_resultados` (snapshot JSONB); la recuperación y el
  replay leen ese snapshot y solo caen al cálculo SQL para movimientos
  históricos sin snapshot (seed/legacy).
- **inventario/discrepancias.service.ts**: conteos físicos
  (`POST /api/conteos`) que producen una discrepancia cuando difieren del saldo;
  la apertura de una discrepancia con diferencia en revisión. Resolución
  solo con `decision: AJUSTAR | MANTENER` y observación de 5 a 500
  caracteres. `AJUSTAR` crea un movimiento de ajuste en el kardex
  (`AJU-<UUID en mayúsculas>`) por la diferencia y libera la revisión;
  `MANTENER` solo libera la revisión sin tocar el saldo.
- **reposicion** (`modules/reposicion`): listado con KPIs (productos que
  requieren compra, prioridad crítica, con datos incompletos, sin compra
  requerida), simulador (`POST /api/reposicion/calcular`, todos los parámetros
  opcionales/nullables = dato faltante) y guardado de parámetros
  (`PUT /api/reposicion/parametros/:sku`, todos obligatorios y validados).
- **asistente** (`modules/asistente`): `POST /api/asistente/consulta` con
  preguntas en lenguaje natural; responde solo con datos registrados y
  devuelve `DATOS_NO_REGISTRADOS` para datos inexistentes. La lógica es
  determinista; si se configura `AI_API_KEY` (y `AI_API_URL`), una capa de
  IA opcional reformula únicamente respuestas `CONSULTA` ya calculadas,
  exige un JSON `{ respuesta }` validado con Zod y cae al texto determinista
  ante error, timeout o JSON inválido (`origen: 'IA'` solo cuando reformula).
- **auditoria** (`modules/auditoria`): discrepancias, resolución, eventos y
  ajustes; escritura de eventos de auditoría para cada operación válida o
  rechazada.

### 4.4 Errores y contrato

Todos los errores se serializan como:

```json
{ "error": { "codigo": "ID_MOVIMIENTO_CONFLICTO", "mensaje": "…", "detalles": { } } }
```

Códigos por categoría:

- 401: `NO_AUTENTICADO`, `CREDENCIALES_INVALIDAS`
- 403: `ACCESO_DENEGADO`
- 404: `MOVIMIENTO_NO_ENCONTRADO`, `ORDEN_NO_ENCONTRADO`, `LINEA_NO_ENCONTRADA`, `PRODUCTO_NO_ENCONTRADO`, `RUTA_NO_ENCONTRADA`
- 409: `ID_MOVIMIENTO_CONFLICTO` (incluye conflictos de `idMov` en OC),
  `CONFLICTO_UNICIDAD`, `REVISION_ABIERTA`, `REVISION_YA_RESUELTA`,
  `TRANSICION_INVALIDA`, `CONFLICTO_CONCURRENTE`
- 422: `DATOS_INVALIDOS`, `JSON_INVALIDO`, `CANTIDAD_INVALIDA`, `CANTIDAD_EXCEDE_PENDIENTE`, `ORDEN_CERRADA`, `STOCK_INSUFICIENTE`, `SIN_EXISTENCIAS`, `SIN_DIFERENCIA`, `REVISION_INVALIDA`, `REVISION_INCONSISTENTE`, `AJUSTE_INVALIDO`, `LINEAS_DUPLICADAS`, `PROVEEDOR_NO_ENCONTRADO`, `REGLA_DE_DATOS`, `DEMASIADOS_INTENTOS` (429)…
- 500: `ERROR_INTERNO`

El detalle de stock insuficiente para salida incluye `{ sku, cantidadSolicitada, disponibleVenta }`.

### 4.5 Idempotencia y recuperación

- `POST /api/recepciones` y `POST /api/salidas` aceptan un `idMov`.
  Si el mismo `idMov` se repite con el mismo payload (definido por tipo de
  operación, id del OC/línea o sku, y la cantidad) responde `200` con la
  cabecera `Idempotent-Replay: true` y el cuerpo `replay: true`; con un
  payload distinto responde `409 ID_MOVIMIENTO_CONFLICTO`.
- `POST /api/ordenes-compra` acepta un `idMov` opcional: la primera emisión
  responde `201`; un reintento con el mismo `idMov` y el mismo contenido
  (proveedor, observación y líneas) responde `200` con
  `Idempotent-Replay: true` y `replay: true` sin crear otra orden ni consumir
  correlativo; con contenido distinto responde `409 ID_MOVIMIENTO_CONFLICTO`.
- Cada movimiento guarda su resultado original en `movimientos_resultados`
  (snapshot JSONB) dentro de la misma transacción. El replay y
  `GET /api/movimientos/:idMov` devuelven el estado histórico (saldos,
  disponible, estado/pendientes de OC, alertas) aunque la orden o el stock
  hayan cambiado después; los movimientos legacy sin snapshot se calculan con
  el estado vigente.
- `GET /api/movimientos/:idMov` devuelve la operación ya registrada sin
  ejecutarla de nuevo; el cliente usa esta vía si la respuesta original se
  perdió.

## 5. Web (`apps/web`)

Stack: Next.js 15 (App Router), React 19, TypeScript; `output: standalone`;
`transpilePackages: ['@construmax/domain']`.

### 5.1 Sesión

- Login en `/login`: el formulario llama a `POST /api/auth/login` del route
  handler (`app/api/auth/login/route.ts`), que hace proxy hacia `API_URL` con
  la URL del API, valida las credenciales y establece la cookie httpOnly
  `construmax_sesion` con un JWT (HS256, firmado con `JWT_SECRET`). El
  handler hace passthrough del estado/cuerpo cuando la API rechaza, devuelve
  `502 API_NO_DISPONIBLE` si no puede contactarla, `502 RESPUESTA_API_INVALIDA`
  si responde OK sin token válido y acota `maxAge` (8 h si `expiraEn` es
  inválido, mínimo 60 s). Las cuentas de ejemplo y el enlace a `/demo` solo se
  muestran cuando `ENABLE_DEMO` no es `false`.
- `src/middleware.ts` (Edge runtime) verifica el JWT de la cookie en cada
  petición; sin token redirige a `/login`.
- Rutas de la API (existencias, recepciones, salidas, kardex, reposición,
  asistente, auditoría) se sirven a través del proxy
  `/api/proxy/[...path]` que reenvía con `Authorization: Bearer <token>`,
  cuerpo, `content-type` e `idempotency-key`; propaga `Idempotent-Replay`,
  limpia la cookie si la API responde `401` y devuelve `502
  API_NO_DISPONIBLE` si la API no responde.
- `next.config.ts` carga el `.env` de la raíz del monorepo con `dotenv`
  (`override: false`), y `scripts/start-standalone.mjs` hace lo mismo al
  arrancar el servidor standalone, copia `.next/static`/`public` y usa
  `WEB_PORT` (default 3000) para no chocar con `PORT=4000` de la API.
- Logout en `POST /api/auth/logout` borra la cookie.

### 5.2 Arquitectura de componentes

- `AppShell`: navegación (Existencias y alertas, Recepciones, Reposición,
  Asistente operativo, Movimientos), zona de usuario, botón Auditoría
  (visible solo para roles con auditoría: ADMIN) y cierre de sesión.
- `OnlineShell`: envuelve las páginas de operación en línea; la navegación
  usa la URL (`router.push`) y las páginas de la sección de recepciones
  muestran un aviso de acceso restringido para roles sin permiso.
- Vistas (en `components/views`): Existencias (KPIs, búsqueda con
  "Limpiar filtros", tabla, estado por producto, botones de conteo),
  Recepciones (wizard de recepción por OC y línea, previsualización de
  efecto en inventario, paso de confirmación con identificador de operación
  e idempotencia), Reposición (KPIs, tarjetas por producto, edición de
  parámetros, simulador con ejemplo "producto por debajo del punto de
  pedido" y ejemplo "datos faltantes", estado de datos incompletos),
  Asistente (entrada de pregunta, sugerencias, respuestas) y Movimientos
  (KPIs, filtros por producto/tipo con "Limpiar filtros", kardex, registro
  de salida con cantidad máxima = disponible para venta, motivo y recuperación
  ante respuesta perdida).
- `AuditDrawer`: cajón con tres pestañas (Revisiones físicas,
  Trazabilidad de eventos, Historial de ajustes) y resolución de revisiones
  con decisiones AJUSTAR/MANTENER. Solo se renderiza cuando el rol autorizado
  lo abre (ver nota de corrección en la sección 9).
- `Modal`: modal accesible (cierre con Escape y clic en el fondo).
- Contextos (`providers.tsx`): `AppProvider` expone el cliente de datos
  (`ConstrumaxClient` implementado por `HttpConstrumaxClient` para datos en
  línea y por `DemoClient` para la demo), `useApp()` (usuario, modoDemo,
  version de datos, notificarCambio, cerrarSesion, demo) y `useToast()`
  (info/ok/warn/err). `useBloqueoScroll(activo)` bloquea el scroll mientras
  haya overlays abiertos.

### 5.3 Modo demostración (`/demo`)

- `src/app/demo/page.tsx` está deshabilitada si `ENABLE_DEMO === 'false'`.
- `DemoApp` mantiene `vista`, `rol` y `resetKey`; cambia el rol llamando a
  `cliente.cambiarRol(rol)` y reinicia con `cliente.reiniciar(rol)`.
- `src/lib/demo-client.ts` y `src/lib/demo-seed.ts` reproducen el motor de
  datos de la API sobre datos en memoria (mismos casos y semillas que la
  base de datos), incluido el comportamiento de pérdida de respuesta
  (`simularPerdida`) para probar la recuperación con
  `GET /api/movimientos/:idMov`
  (en la demo el cliente genera un error simulado tipo `TIEMPO_AGOTADO`
  con código 504 y el flujo de recuperación se ejecuta igual), la idempotencia
  de emisión de OC con `idMov` y los snapshots históricos de cada movimiento
  (`resultadoSnapshot`).
- `src/lib/demo-asistente.ts` implementa las mismas respuestas de consulta.

## 6. Base de datos (`supabase/`)

Migrations (en `supabase/migrations`):

1. `20261218000100_esquema_operativo.sql` — tablas del dominio: productos,
   unidades de medida, ubicaciones, proveedores, usuarios/roles, saldos por
   ubicación, parámetros de reposición, órdenes de compra (con
   `id_mov_origen` único para idempotencia) y sus líneas, alertas de stock
   bajo, discrepancias de inventario, eventos de auditoría, kardex y
   `movimientos_resultados` (snapshot JSONB del resultado); tipos numéricos
   `NUMERIC(12,3)`; claves y constraints; índices (incluido el índice
   compuesto `idx_movimientos_oc_linea_sku (id_oc, num_linea, sku)`).
2. `20261218000200_kardex_inmutable_auditoria_rls.sql` — roles `anon`,
   `authenticated` y `service_role` creados condicionalmente; kardex y
   auditoría append-only (triggers que prohíben UPDATE/DELETE y TRUNCATE);
   RLS habilitado en todas las tablas (incluida `movimientos_resultados`) y
   deny por defecto para `anon`/`authenticated`; revocación de privilegios
   sobre tablas y secuencias a `PUBLIC`, `anon` y `authenticated` (sin revocar
   `service_role`, que conserva `BYPASSRLS`).
3. `20261218000300_vistas_consulta.sql` — vista `v_existencias` con
   `security_invoker = true` y permisos revocados a `PUBLIC`, `anon` y
   `authenticated`.

Las migraciones y el seed no incluyen `BEGIN`/`COMMIT`: la transacción la
envuelven `migrate.ts`, `seed.ts` y `tests/helpers/entorno.ts`.

`supabase/seed.sql` carga usuarios de ejemplo (contraseñas con hash scrypt),
ubicación `BC-01`, productos, proveedores, parámetros de reposición, órdenes
de compra y kardex (9 movimientos), alerta de stock bajo activa en CEM-001 y
una discrepancia de TUB-004 en revisión física. Se niega a ejecutarse en
producción salvo `FORCE_SEED=1`.

`supabase/init.sql` contiene **solo las tres migraciones** (esquema) para un
entorno real/Supabase; `supabase/init-demo.sql` contiene migraciones + seed
para demos o desarrollo (nunca en producción). Ambos se pueden ejecutar en el
SQL editor de Supabase sin transacciones anidadas.

Importante: el cliente web nunca usa `service_role`; todas las escrituras
van por la API (que usa su propio rol propietario/BYPASSRLS).

## 7. Reglas de negocio en resumen

Ver `README.md` (resumen) y `docs/API.md` (contrato). Los puntos críticos:

- Stock: saldo lógico, en revisión física, disponible para venta =
  saldo lógico − en revisión física.
- Recepciones parciales: ACID + `SELECT … FOR UPDATE` sobre la línea de la
  orden y el saldo; `cantidad > 0`, `cantidad <= pendiente`; se actualizan
  saldo y pendiente de la línea antes de evaluar alertas; el estado avanza
  `EMITIDA → PARCIAL → CERRADA`.
- Alertas de stock bajo: se activan cuando el producto tiene umbral y el
  disponible para venta está en o por debajo del umbral (sin alerta
  activa); se resuelven cuando el disponible supera el umbral.
- Idempotencia y snapshots: recepciones/salidas y emisión de OC aceptan
  `idMov`; mismo payload → replay `200` (`Idempotent-Replay: true`), distinto
  → `409 ID_MOVIMIENTO_CONFLICTO`; recuperación y replay devuelven el estado
  histórico guardado en `movimientos_resultados`.
- Asistente: respuestas deterministas con datos registrados; capa de IA
  opcional solo reformula respuestas `CONSULTA` con fallback determinista.
- Reposición: posición = disponible para venta + en tránsito − reservado;
  punto de pedido = demanda × plazo de entrega + stock de seguridad;
  nivel objetivo = punto de pedido + demanda × cobertura adicional; si
  la posición supera el punto de pedido no se compra; si no, la cantidad
  sugerida es la brecha llevada al lote mínimo y redondeada al múltiplo.
  Faltan datos → `DATOS_INCOMPLETOS` (sin estimar; equivalente conceptual a
  `PENDIENTE_DATO` en el mockup, sin renombrar el estado funcional).
- Discrepancias: conteo ≠ saldo abre revisión; `AJUSTAR` genera ajuste
  auditado por la diferencia y libera la revisión; `MANTENER` solo libera;
  la segunda resolución → 409 `REVISION_YA_RESUELTA`.

## 8. Pruebas

- `@construmax/domain`: `src/reposicion.test.ts` (14 pruebas: motor de
  reposición, datos faltantes, redondeos, etiquetas, roles y formato).
- `apps/web`: 80 pruebas en 7 archivos: `demo-client.test.ts` (paridad de
  datos con la API, matriz de roles, emisión de órdenes, recepciones
  parciales, alertas, transiciones de orden, idempotencia de movimientos y de
  OC, snapshots, recuperación de salida perdida, kardex/filtros, conteos,
  discrepancias, reposición/simulador, asistente y control de rol/reset de la
  demo), `jwt-web.test.ts`, `session.test.ts`, `middleware.test.ts`,
  `api-client.test.ts`, `__tests__/login-route.test.ts` y
  `__tests__/proxy-route.test.ts`.
- `apps/api`: 121 pruebas en 17 archivos (44 unitarias: validación, seguridad,
  entorno/SSL, errores de unicidad, asistente/IA; 77 de integración:
  auth/RBAC, concurrencia con bloqueos, idempotencia de movimientos y OC,
  snapshots, integridad append-only/RLS/revokes, recepciones parciales,
  salidas, reposición, discrepancias, asistente y flujo E2E completo).

Total: 215 pruebas. La matriz detallada M01–M06 / I01–I07 está en
`docs/PRUEBAS.md`.

Comandos: `npm run typecheck`, `npm test`, `npm run test:unit`,
`npm run test:integration`, `npm run build`.

## 9. Notas de integración y correcciones realizadas

- Con `output: standalone` en Next.js, `next start` emite un aviso. Para
  producción use `npm run start:web` (`scripts/start-standalone.mjs`), que
  carga el `.env` de la raíz, copia `.next/static`/`public` al directorio
  standalone y usa `WEB_PORT`/`HOSTNAME`. También puede ejecutarse
  directamente `node apps/web/.next/standalone/apps/web/server.js` con las
  variables en el entorno.
- `next.config.ts` y `scripts/start-standalone.mjs` cargan el `.env` de la
  raíz (sin sobrescribir variables ya exportadas). `PORT` pertenece a la API;
  la web standalone usa `WEB_PORT` (default 3000).
- El login route endurecido devuelve `502 RESPUESTA_API_INVALIDA` si la API
  responde OK sin token, `502 API_NO_DISPONIBLE` si no responde y hace
  passthrough de errores de la API; el proxy limpia la cookie en `401` y
  reenvía `Idempotent-Replay`.
- Corrección de UI detectada durante la verificación manual: el
  `AuditDrawer` se renderizaba siempre para roles con acceso a auditoría
  (aunque `abierto` fuera false). Ahora solo se monta el portal cuando
  `abierto` es true; al abrirse vuelve a cargar las revisiones/eventos/ajustes.
- Las páginas de operación en línea están bajo `app/(app)` y redirigen a
  `/login` si no hay sesión; `/demo` está deshabilitada si
  `ENABLE_DEMO=false`.
- El puerto de la API de desarrollo local es 4000; la web (proxy y login) usa
  el puerto 3000.
