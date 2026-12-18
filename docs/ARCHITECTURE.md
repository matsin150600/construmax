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
│   │   └── tests/                # unit (validación, seguridad) + integration
│   │       ├── integration/      # auth/rbac, concurrencia, idempotencia,
│   │       │                     # recepciones, salidas, reposición,
│   │       │                     # discrepancias, asistente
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
├── packages/domain/
│   └── src/
│       ├── index.ts, tipos.ts, roles.ts, etiquetas.ts, format.ts,
│       ├── reposicion.ts (+ reposicion.test.ts)
└── supabase/
    ├── migrations/ (esquema operativo, kardex+RLS, vistas consulta)
    └── seed.sql
├── docs/
│   └── reference/index.html
├── maqueta_documentacion/  # HTML de referencia visual
└── deploy/                 # artefactos de despliegue (pendientes)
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
  `TRUST_PROXY`) con Zod. Carga `.env` desde `cwd` o desde la raíz del
  monorepo.
- `src/db/pool.ts`: `Pool` de `pg`; `src/db/query.ts`: helpers de consulta;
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
| `POST /api/ordenes-compra`, `GET /api/proveedores`, `PUT /api/reposicion/parametros/:sku` | COMPRAS, ADMIN |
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
  compra (`nuevaOrdenSchema`), cotización histórica por línea
  (`precioUnitario` se conserva en `lineas_orden_compra`).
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
  cliente no recibió la respuesta.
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
  devuelve `DATOS_NO_REGISTRADOS` para datos inexistentes.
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
- 409: `ID_MOVIMIENTO_CONFLICTO`, `REVISION_ABIERTA`, `REVISION_YA_RESUELTA`, `TRANSICION_INVALIDA`, `CONFLICTO_CONCURRENTE`
- 422: `DATOS_INVALIDOS`, `JSON_INVALIDO`, `CANTIDAD_INVALIDA`, `CANTIDAD_EXCEDE_PENDIENTE`, `ORDEN_CERRADA`, `STOCK_INSUFICIENTE`, `SIN_EXISTENCIAS`, `SIN_DIFERENCIA`, `REVISION_INVALIDA`, `REVISION_INCONSISTENTE`, `AJUSTE_INVALIDO`, `LINEAS_DUPLICADAS`, `PROVEEDOR_NO_ENCONTRADO`, `REGLA_DE_DATOS`, `DEMASIADOS_INTENTOS` (429)…
- 500: `ERROR_INTERNO`

El detalle de stock insuficiente para salida incluye `{ sku, cantidadSolicitada, disponibleVenta }`.

### 4.5 Idempotencia y recuperación

- `POST /api/recepciones` y `POST /api/salidas` aceptan un `idMov`.
  Si el mismo `idMov` se repite con el mismo payload (definido por tipo de
  operación, id del OC/línea o sku, y la cantidad) responde `200` con la
  cabecera `Idempotent-Replay: true` y el cuerpo `replay: true`; con un
  payload distinto responde `409 ID_MOVIMIENTO_CONFLICTO`.
- `GET /api/movimientos/:idMov` devuelve la operación ya registrada sin
  ejecutarla de nuevo; el cliente usa esta vía si la respuesta original se
  perdió.

## 5. Web (`apps/web`)

Stack: Next.js 15 (App Router), React 19, TypeScript; `output: standalone`;
`transpilePackages: ['@construmax/domain']`.

### 5.1 Sesión

- Login en `/login`: el formulario llama a `POST /api/auth/login` del route
  handler (`app/api/auth/login/route.ts`), que hace proxy hacia `API_URL`
  con la URL del API, valida las credenciales y establece la cookie
  httpOnly `construmax_sesion` con un JWT (HS256, firmado con
  `JWT_SECRET`). Las cuentas de ejemplo y el enlace a `/demo` solo se
  muestran cuando `ENABLE_DEMO` no es `false`.
- `src/middleware.ts` (Edge runtime) verifica el JWT de la cookie en cada
  petición; sin token redirige a `/login`.
- Rutas de la API (existencias, recepciones, salidas, kardex, reposición,
  asistente, auditoría) se sirven a través del proxy
  `/api/proxy/[...path]` que reenvía con `Authorization: Bearer <token>`.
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
  con código 504 y el flujo de recuperación se ejecuta igual).
- `src/lib/demo-asistente.ts` implementa las mismas respuestas de consulta.

## 6. Base de datos (`supabase/`)

Migrations (en `supabase/migrations`):

1. `20261218000100_esquema_operativo.sql` — tablas del dominio: productos,
   unidades de medida, ubicaciones, proveedores, usuarios/roles, saldos por
   ubicación, parámetros de reposición, órdenes de compra y sus líneas,
   alertas de stock bajo, discrepancias de inventario, eventos de
   auditoría, kardex; tipos numéricos `NUMERIC(12,3)`; claves y
   constraints; índices (incluido el índice compuesto
   `(id_oc, num_linea, sku)`).
2. `20261218000200_kardex_inmutable_auditoria_rls.sql` — kardex
   append-only (prohibición de UPDATE/DELETE sobre el kardex) y políticas
   RLS: se niegan acceso a `anon` y `authenticated`; solo los roles
   aplicables (servidor de la API con su rol de servicio) acceden.
3. `20261218000300_vistas_consulta.sql` — vistas de consulta.

`supabase/seed.sql` crea los roles condicionalmente, usuarios de ejemplo
( contraseñas en texto plano solo para desarrollo, hash scrypt), ubicación
`BC-01`, productos, proveedores, parámetros de reposición, órdenes de
compra y kardex (9 movimientos), alerta de stock bajo activa en CEM-001 y
una discrepancia de TUB-004 en revisión física.

Importante: el cliente web nunca usa `service_role`; todas las escrituras
van por la API (que usa su propio rol).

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
- Reposición: posición = disponible para venta + en tránsito − reservado;
  punto de pedido = demanda × plazo de entrega + stock de seguridad;
  nivel objetivo = punto de pedido + demanda × cobertura adicional; si
  la posición supera el punto de pedido no se compra; si no, la cantidad
  sugerida es la brecha llevada al lote mínimo y redondeada al múltiplo.
  Faltan datos → `DATOS_INCOMPLETOS` (sin estimar).
- Discrepancias: conteo ≠ saldo abre revisión; `AJUSTAR` genera ajuste
  auditado por la diferencia y libera la revisión; `MANTENER` solo libera;
  la segunda resolución → 409 `REVISION_YA_RESUELTA`.

## 8. Pruebas

- `@construmax/domain`: `src/reposicion.test.ts` (motor de reposición,
  datos faltantes, redondeos).
- `apps/web`: `src/lib/demo-client.test.ts` (36 pruebas): paridad de datos
  con la API, matriz de roles, emisión de órdenes, recepciones parciales,
  alertas, transiciones de orden, idempotencia, recuperación de salida perdida,
  kardex/filtros, conteos, discrepancias, reposición/simulador, asistente y
  control de rol/reset de la demo.
- `apps/api`: 80 pruebas (unitarias: validación y seguridad; integración:
  auth/RBAC, concurrencia con bloqueos, idempotencia, recepciones parciales,
  salidas, reposición, discrepancias y asistente).

Comandos: `npm run typecheck`, `npm test`, `npm run test:unit`,
`npm run test:integration`.

## 9. Notas de integración y correcciones realizadas

- Con `output: standalone` en Next.js, `next start` emite un aviso: para
  producción usar `node apps/web/.next/standalone/apps/web/server.js` con
  `PORT` y `HOSTNAME` en el entorno, y copiar `.next/static` a
  `.next/standalone/apps/web/.next/static` (no hay carpeta `public`).
- Next.js no carga el `.env` de la raíz; las variables de la web
  (`JWT_SECRET`, `API_URL`, `ENABLE_DEMO`, `COOKIE_SECURE`) deben estar en el
  entorno del proceso de la web.
- Corrección de UI detectada durante la verificación manual: el
  `AuditDrawer` se renderizaba siempre para roles con acceso a auditoría
  (aunque `abierto` fuera false). Ahora solo se monta el portal cuando
  `abierto` es true; al abrirse vuelve a cargar las revisiones/eventos/ajustes.
- Las páginas de operación en línea están bajo `app/(app)` y redirigen a
  `/login` si no hay sesión; `/demo` está deshabilitada si
  `ENABLE_DEMO=false`.
- El puerto de la API de desarrollo local es 4000; la web (proxy y login) usa
  el puerto 3000.
