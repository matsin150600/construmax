# CONSTRUMAX · Plataforma de inventario, abastecimiento y reposición

CONSTRUMAX es una plataforma operativa de inventario construida como un monorepo
npm workspaces con tres piezas:

- **Interfaz web** (Next.js 15 + React 19 + TypeScript, App Router).
- **API** (Node/Express 5 + PostgreSQL vía `pg`, DTO validados con Zod, RBAC por rol).
- **Dominio compartido** (`@construmax/domain`): tipos, etiquetas de negocio,
  formateo de cantidades y el motor de reposición (decimal.js).

La base de datos es PostgreSQL con SQL migratorio versionado en `supabase/migrations`
y datos de ejemplo en `supabase/seed.sql`.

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
│   └── seed.sql            # datos de ejemplo (roles, productos, órdenes, kardex)
├── docs/
│   └── reference/index.html
├── maqueta_documentacion/  # HTML de referencia visual
└── deploy/                 # artefactos de despliegue (pendientes de materializar)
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

3. Aplique migraciones y datos de ejemplo:

   ```bash
   npm run db:reset
   ```

   Esto aplica las migraciones de `supabase/migrations` a la base `construmax`
   (creada si no existe) y siembra los datos de ejemplo.

4. Construya los paquetes:

   ```bash
   npm run build
   ```

5. Levante los servidores:

   ```bash
   npm run start:api   # http://localhost:4000 (salud: /healthz, /readyz, /api/salud)
   npm run start:web   # http://localhost:3000
   ```

   Nota: con `output: standalone` en Next.js, `next start` emite el aviso
   *"does not work with output: standalone"*. Para producción use el servidor
   standalone: `node apps/web/.next/standalone/apps/web/server.js` con
   `PORT` y `HOSTNAME` en el entorno (y copiando `.next/static` a
   `.next/standalone/apps/web/.next/static` si necesita assets estáticos).
   Ver `docs/DEPLOYMENT.md`.

### Cuentas de ejemplo (rol, usuario / contraseña)

| Rol | Usuario | Contraseña |
| --- | --- | --- |
| ALMACEN | `almacen@construmax.pe` | `Almacen#2026` |
| COMPRAS | `compras@construmax.pe` | `Compras#2026` |
| VENTAS | `ventas@construmax.pe` | `Ventas#2026` |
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
(creación/eliminación del esquema `public` por archivo de test) y la
limitación de login es de 30 intentos cada 15 minutos.

## Pruebas

- `@construmax/domain`: 14 pruebas (motor de reposición, formataje, etiquetas, roles).
- `apps/web`: 36 pruebas del motor de demostración (paridad con la API, RBAC, idempotencia, recuperación de salida perdida, reposición, asistente, auditoría).
- `apps/api`: 80 pruebas (unitarias de seguridad y validación; integración: auth/RBAC, concurrencia y bloqueos ACID, idempotencia, recepciones parciales, salidas, conteos/revisiones, reposición, discrepancias, asistente).

Ejecución completa:

```bash
npm run typecheck
npm test
```

## Reglas de negocio resumidas

- El stock se divide en **saldo lógico**, **en revisión física** y
  **disponible para venta** = saldo lógico − en revisión física.
- Las recepciones pueden ser parciales; la operación es transaccional
  (ACID) y bloquea con `SELECT … FOR UPDATE` la cabecera de la OC, la línea
  de la orden y el saldo;
  la cantidad debe ser mayor que zero y no superar el pendiente; el estado de
  la orden avanza `EMITIDA → PARCIAL → CERRADA`.
- Idempotencia: las escrituras de recepción/salida se identifican por
  `idMov`; repetir el mismo identificador con el mismo payload responde
  `200` con cabecera `Idempotent-Replay: true` y `replay: true`; con un
  payload distinto responde `409 ID_MOVIMIENTO_CONFLICTO`. La recuperación
  tras pérdida de respuesta se hace con `GET /api/movimientos/:idMov`.
- El kardex es **append-only** (no se edita ni elimina); las correcciones se
  registran como ajustes auditados (`AJU-…`).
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
  sin estimar.
- La UI muestra solo etiquetas de negocio; nunca los códigos internos del
  mockup (P1–P7, RN-01, CU-03, RF-16, 3FN, UML-01, DISC-003, E02–E08).

## Documentación

- `README.md` (este archivo)
- `docs/ARCHITECTURE.md` — arquitectura, módulos, flujos y reglas.
- `docs/API.md` — contrato de la API (endpoints, DTOs, errores, idempotencia).
- `docs/DEPLOYMENT.md` — despliegue (Docker, nginx, systemd) y variables de entorno.
- `supabase/README.md` — base de datos: migraciones, RLS, roles y seguridad.
- `maqueta_documentacion/INFORME_CONTINUIDAD.md` — registro de todo lo hecho
  y lo pendiente para continuar el proyecto.

## Créditos / referencia visual

La referencia visual está en `maqueta_documentacion/index.html` (también
copiada en `docs/reference/index.html`). No es parte de la implementación.
