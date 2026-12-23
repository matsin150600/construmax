# CONSTRUMAX · Plataforma de inventario, abastecimiento y reposición

CONSTRUMAX es una plataforma operativa de inventario construida como un monorepo
npm workspaces con tres piezas:

- **Interfaz web** (Next.js 15 + React 19 + TypeScript, App Router).
- **API** (Node/Express 5 + PostgreSQL vía `pg`, DTO validados con Zod, RBAC por rol).
- **Dominio compartido** (`@construmax/domain`): tipos, etiquetas de negocio,
  formateo de cantidades y el motor de reposición (decimal.js).

La base de datos es PostgreSQL con SQL migratorio versionado en `supabase/migrations`
y datos de ejemplo en `supabase/seed.sql` (demo) / `sql/seed_produccion_real.sql` (real).

> La carpeta `maqueta_documentacion/` y `docs/reference/` contiene únicamente la
> referencia visual del proyecto (HTML). No es funcional.

## Estructura del monorepo

```
construmax/
├── package.json            # scripts raíz (workspaces, typecheck, test, db:*)
├── .env.example            # plantilla de variables de entorno
├── .gitignore
├── apps/
│   ├── api/                # Express REST (único punto de escritura)
│   └── web/                # Next.js (standalone output)
├── packages/
│   └── domain/             # @construmax/domain (tipos, etiquetas, reposición)
├── supabase/
│   ├── migrations/         # esquema (3 archivos)
│   ├── seed.sql            # datos de ejemplo (roles, productos, órdenes, kardex)
│   ├── init.sql            # solo esquema (para Supabase / producción)
│   └── init-demo.sql       # esquema + datos de ejemplo (solo demo/desarrollo)
├── docs/
│   ├── ARCHITECTURE.md, API.md, DEPLOYMENT.md, PRUEBAS.md
│   └── reference/index.html
├── maqueta_documentacion/  # HTML de referencia visual
└── deploy/                 # Dockerfiles, docker-compose, nginx, systemd y backup
```

## Stack

| Área | Tecnología |
| --- | --- |
| Web | Next.js 15.5 (App Router), React 19, TypeScript, standalone output |
| API | Express 5, `pg` (Pool), Zod 4, `jose` (JWT HS256), decimal.js, pino, helmet, cors, express-rate-limit |
| Base de datos | PostgreSQL 16 (migraciones + RLS) |
| Pruebas | Vitest (unitarias y de integración), Supertest para la API, cobertura del dominio y de la web |

## Requisitos

- Node.js >= 22 (npm incluido).
- PostgreSQL 16 (o Docker con la imagen `postgres:16-alpine`).

Ejemplo de PostgreSQL local:

```bash
docker run -d --name construmax-pg -p 5433:5432 \
  -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=postgres \
  postgres:16-alpine
```

## Puesta en marcha (desarrollo local)

1. Instale dependencias:

   ```bash
   npm install
   ```

2. Copie la plantilla de entorno y ajuste los valores:

   ```bash
   cp .env.example .env
   ```

   Valores mínimos esperados:

   - `DATABASE_URL=postgres://postgres:postgres@localhost:5433/construmax`
   - `JWT_SECRET` con al menos 32 caracteres (compartido por API y web)
   - `API_URL=http://localhost:4000` (para la web)
   - `ENABLE_DEMO=true` (para habilitar `/demo`)
   - Opcionales: `DIRECT_URL` (conexión para migraciones/semillas; si falta se
     usa `DATABASE_URL`), `DB_SSL=auto|require|disable` (por defecto `auto`,
     activa TLS en hosts de Supabase o con `sslmode=require`) y las variables
     `AI_*` del asistente (capa de IA opcional; sin `AI_API_KEY` el asistente
     es 100 % determinista).

   En **Supabase**, use el *transaction pooler* (puerto 6543, IPv4) en
   `DATABASE_URL` para la API y el *session pooler* (puerto 5432, IPv4) en
   `DIRECT_URL` para migrar/sembrar; el host directo
   `db.<ref>.supabase.co` es IPv6-only en planes gratuitos. Ejecute
   `supabase/init.sql` (solo esquema) o `supabase/init-demo.sql` (esquema +
   demo, nunca en producción). Ver `supabase/README.md`.

3. Aplique migraciones y datos de ejemplo:

   ```bash
   npm run db:reset
   ```

   Esto aplica las migraciones de `supabase/migrations` a la base `construmax`
   (creada si no existe) y siembra los datos de ejemplo. `npm run db:seed` se
   niega a ejecutarse con `NODE_ENV=production` salvo `FORCE_SEED=1`.

4. Construya los paquetes:

   ```bash
   npm run build
   ```

5. Levante los servidores:

   ```bash
   npm run start:api   # http://localhost:4000 (salud: /healthz, /readyz, /api/salud)
   npm run start:web   # http://localhost:3000 (WEB_PORT)
   ```

   `npm run start:web` ejecuta `apps/web/scripts/start-standalone.mjs`, que
   carga el `.env` de la raíz (sin sobrescribir variables ya exportadas),
   copia `.next/static` y `public/` dentro del build standalone y usa
   `WEB_PORT` (por defecto 3000) para no chocar con el `PORT=4000` de la API.
   En producción use `WEB_PORT`, `HOSTNAME` y `API_URL` en el entorno del
   servicio. Ver `docs/DEPLOYMENT.md`.

### Cuentas de ejemplo (rol, usuario / contraseña)

| Rol | Usuario | Contraseña |
| --- | --- | --- |
| ALMACEN | `almacen@construmax.pe` | `Almacen#2026` |
| COMPRAS | `compras@construmax.pe` | `Compras#2026` |
| VENTAS | `ventas@construmax.pe` | `Ventas#2026` |
| AUDITORIA | (crear desde Administración o SQL) | (definida al crear) |
| ADMIN | `admin@construmax.pe` | `Admin#2026` |

La API valida credenciales contra la base (inicio de sesión con
`scrypt`), emite un JWT HS256 en una cookie httpOnly (`construmax_sesion` en
la web; el middleware de la web verifica el token antes de servir rutas de
operación) y aplica límites de intentos de login (30 por 15 minutos).
En la página de inicio de sesión, las cuentas de ejemplo y el enlace a
`/demo` solo se muestran cuando `ENABLE_DEMO` no es `false`.

### Modo demostración (/demo)

La ruta `/demo` es opcional, funciona sin conexión y no depende de la base de
datos. Está disponible solo si `ENABLE_DEMO` no es `false`. Usa una copia
en memoria (`DemoClient`) con su propio rol y reset, por lo que los datos de
la demostración nunca se mezclan con los datos en línea.

## Scripts

| Comando | Descripción |
| --- | --- |
| `npm run dev` | Levanta API y web en modo desarrollo |
| `npm run build` | Compila API (tsup) y web (Next.js) |
| `npm run start:api` / `npm run start:web` | Arranca los servidores de producción local |
| `npm run typecheck` | `tsc --noEmit` en domain, api y web |
| `npm test` | Todas las pruebas (domain, web, api) |
| `npm run test:unit` | Solo pruebas unitarias |
| `npm run test:integration` | Pruebas de integración de la API |
| `npm run db:migrate` | Aplica migraciones |
| `npm run db:seed` | Siembra datos de ejemplo |
| `npm run db:reset` | Migración + seed (borra y recrea el esquema público) |

Los tests de integración de la API se ejecutan contra `construmax_test`
(configurable con `TEST_DATABASE_URL`; la base se crea si no existe y se
recrea el esquema `public` por archivo de test) y la limitación de login es
de 30 intentos cada 15 minutos.

## Pruebas

- `@construmax/domain`: 14 pruebas (motor de reposición, formateo, etiquetas, roles).
- `apps/web`: 80 pruebas (motor de demostración con paridad API, RBAC,
  idempotencia de movimientos y OC, snapshots, recuperación de salida perdida,
  reposición, asistente, auditoría; JWT/sesión/middleware; login y proxy de
  Next; cliente HTTP).
- `apps/api`: 121 pruebas (44 unitarias: validación, seguridad, entorno/SSL,
  errores de unicidad, asistente/IA; 77 de integración: auth/RBAC,
  concurrencia y bloqueos ACID, idempotencia de movimientos y de OC,
  snapshots históricos, integridad append-only/RLS/revokes, recepciones
  parciales, salidas, conteos/revisiones, reposición, discrepancias,
  asistente y flujo E2E completo).

Total: **215 pruebas** (138 unitarias + 77 de integración, sin cambios en esta actualización de admin/catálogos). La matriz
detallada M01–M06 / I01–I07 está en `docs/PRUEBAS.md`.

Ejecución completa:

```bash
npm run typecheck
npm test
npm run build
```

## Reglas de negocio resumidas

- El stock se divide en **saldo lógico**, **en revisión física** y
  **disponible para venta** = saldo lógico − en revisión física.
- Las recepciones pueden ser parciales; la operación es transaccional
  (ACID) y bloquea con `SELECT … FOR UPDATE` la cabecera de la OC, la línea
  de la orden y el saldo;
  la cantidad debe ser mayor que zero y no superar el pendiente; el estado de
  la orden avanza `EMITIDA → PARCIAL → CERRADA`.
- Idempotencia: las escrituras de recepción/salida y la emisión de órdenes
  de compra aceptan un `idMov` opcional. Repetir el mismo identificador con
  el mismo payload responde `200` con cabecera `Idempotent-Replay: true` y
  `replay: true` (la primera emisión de OC responde `201`); con un payload
  distinto responde `409 ID_MOVIMIENTO_CONFLICTO`. El correlativo de OC no
  se consume en un replay. La recuperación tras pérdida de respuesta se hace
  con `GET /api/movimientos/:idMov`.
- Snapshots históricos: cada movimiento guarda su resultado original en
  `movimientos_resultados`; el replay y la recuperación devuelven el estado
  de la orden, saldo, disponible y alertas de ese momento aunque los datos
  vigentes hayan cambiado después.
- El kardex es **append-only** (no se edita ni elimina); las correcciones se
  registran como ajustes auditados (`AJU-…`).
- El asistente responde siempre con datos registrados (determinista). La
  capa de IA es opcional (`AI_API_URL`, `AI_API_KEY`, `AI_MODEL`,
  `AI_TIMEOUT_MS`): solo reformula respuestas `CONSULTA` ya calculadas y cae
  al texto determinista ante error, timeout o JSON inválido.
- Todos los números usan precisión de 3 decimales (`NUMERIC(12,3)`).
- Las alertas de stock bajo se activan cuando el disponible para venta está en
  o por debajo del umbral (y no hay alerta activa) y se resuelven cuando el
  disponible supera el umbral.
- Las revisiones de conteo físico se resuelven con `AJUSTAR` (genera un
  ajuste en el kardex por la diferencia y libera la revisión) o `MANTENER`
  (libera la revisión sin tocar el saldo). La segunda resolución da
  `409 REVISION_YA_RESUELTA`.
- La reposición se calcula en el backend: posición = disponible para venta +
  en tránsito − reservado; punto de pedido = demanda × plazo de entrega +
  stock de seguridad; nivel objetivo = punto de pedido + demanda ×
  cobertura adicional; si la posición supera el punto de pedido no se
  compra; si no, la cantidad sugerida es la brecha llevada al lote mínimo y
  redondeada al múltiplo. Con datos faltantes devuelve `DATOS_INCOMPLETOS`
  sin estimar (equivalente conceptual a `PENDIENTE_DATO` en la nomenclatura
  del mockup; el estado funcional no se renombra).
- La UI muestra solo etiquetas de negocio; nunca los códigos internos del
  mockup (P1–P7, RN-01, CU-03, RF-16, 3FN, UML-01, DISC-003, E02–E08).

## Documentación

- `README.md` (este archivo)
- `docs/ARCHITECTURE.md` — arquitectura, módulos, flujos y reglas.
- `docs/API.md` — contrato de la API (endpoints, DTOs, errores, idempotencia).
- `docs/DEPLOYMENT.md` — despliegue (Docker, nginx, systemd) y variables de entorno.
- `docs/PRUEBAS.md` — plan de pruebas, matriz M01–M06 / I01–I07 y comandos.
- `supabase/README.md` — base de datos: migraciones, RLS, roles y seguridad.
- `maqueta_documentacion/INFORME_CONTINUIDAD.md` — registro de todo lo hecho
  y lo pendiente para continuar el proyecto.

## Créditos / referencia visual

La referencia visual está en `maqueta_documentacion/index.html` (también
copiada en `docs/reference/index.html`). No es parte de la implementación.
