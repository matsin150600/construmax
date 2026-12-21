# Base de datos CONSTRUMAX (`supabase/`)

Este directorio contiene el esquema de PostgreSQL (SQL migratorio versionado)
y los datos de arranque para desarrollo/demostración.

## Archivos

| Archivo | Contenido |
| --- | --- |
| `migrations/20261218000100_esquema_operativo.sql` | Esquema normalizado del dominio: categorías, unidades de medida, proveedores, ubicaciones, productos, usuarios, órdenes de compra (con `id_mov_origen` único para idempotencia) y sus líneas, saldos por ubicación (`disponible_venta` generada como `saldo_logico - en_revision`), parámetros de reposición, discrepancias, kardex, `movimientos_resultados` (snapshot JSON del resultado de cada operación), alertas de stock. Valores `NUMERIC(12,3)`; claves y constraints por fila; índice compuesto `idx_movimientos_oc_linea_sku (id_oc, num_linea, sku)`. |
| `migrations/20261218000200_kardex_inmutable_auditoria_rls.sql` | Inmutabilidad del kardex y de la bitácora de auditoría (triggers que prohíben UPDATE/DELETE/TRUNCATE) y políticas RLS en todas las tablas, incluida `movimientos_resultados`. |
| `migrations/20261218000300_vistas_consulta.sql` | Vista de consulta `v_existencias` (solo lectura, `security_invoker = true`) con permisos revocados a `PUBLIC`, `anon` y `authenticated`. |
| `seed.sql` | Datos de arranque: roles, usuarios, catálogos, ubicación `BC-01`, productos, proveedores, parámetros de reposición, órdenes de compra, kardex histórico (9 movimientos), alerta de stock bajo activa en CEM-001 y una discrepancia de TUB-004 en revisión física. |
| `init.sql` | **Solo esquema**: las 3 migraciones consolidadas, sin datos de demostración. Úselo en Supabase para un entorno real. |
| `init-demo.sql` | Esquema + `seed.sql` consolidados, para demos o desarrollo en el SQL editor de Supabase. **No aplicar en producción.** |
| `usuarios-prueba.sql` | Usuarios QA (`qa.almacen@`, `qa.compras@`, `qa.ventas@`, `qa.admin@construmax.pe`) con hashes scrypt, idempotente. Solo para validación manual en un entorno real; desactivar al terminar. |
| `datos-prueba-minimos.sql` | Catálogo mínimo QA (productos `QA-001` y `QA-002`, almacén `QA-01`, proveedor y parámetros) para probar la app tras aplicar solo `init.sql`. Idempotente; no usar en producción con datos reales. |

Las migraciones y el seed **no incluyen `BEGIN`/`COMMIT`**: las transacciones
las controla el runner (`apps/api/src/scripts/migrate.ts`, `seed.ts` y
`tests/helpers/entorno.ts`), de modo que cada archivo puede ejecutarse también
desde el SQL editor de Supabase sin anidar transacciones.

## Aplicar / reiniciar

Desde la raíz del monorepo:

```bash
npm run db:migrate   # aplica las migraciones pendientes
npm run db:seed      # siembra datos de ejemplo (bloqueado con NODE_ENV=production)
npm run db:reset     # db:migrate --reset + db:seed (recrea el esquema público)
```

Las migraciones y semillas usan `DIRECT_URL` si está definida y, si no,
`DATABASE_URL`. Ambos scripts crean la base de datos en UTF8 si no existe
(conectándose a la base `postgres` del mismo servidor).

El script de seed se niega a ejecutarse con `NODE_ENV=production` salvo que se
defina `FORCE_SEED=1`; es solo para desarrollo/demostración.

Los tests de integración de la API usan una base `construmax_test`
(configurable con `TEST_DATABASE_URL`), la crean si falta y recrean el esquema
`public` al inicio de cada archivo de test.

## Supabase

1. En **Project Settings → Database → Connection string** copie:
   - **Transaction pooler** (puerto `6543`, IPv4) → `DATABASE_URL` (runtime de la API).
   - **Session pooler** (puerto `5432`, IPv4) → `DIRECT_URL` (migraciones/semillas).
   El host directo `db.<ref>.supabase.co` es IPv6-only en planes gratuitos; use
   los poolers si su red no tiene IPv6.
2. Aplique el esquema con `supabase/init.sql` (SQL editor) o `npm run db:migrate`.
   Para una demo, use `supabase/init-demo.sql` o `npm run db:seed` (nunca en producción).
3. Deje `DB_SSL=auto` (o `require`): el API detecta los hosts de Supabase y
   activa TLS automáticamente.

## Seguridad en la base de datos

- RLS habilitado en todas las tablas y **DENY por defecto** para los roles
  `anon` y `authenticated` (no se crean políticas permisivas). Además se
  revocan privilegios sobre tablas, secuencias y la vista `v_existencias`.
- La API se conecta con el usuario propietario (`postgres` en Supabase, que
  tiene `BYPASSRLS`) o un rol de servicio equivalente mediante `DATABASE_URL`.
  La clave `service_role` existe solo para tareas administrativas de Supabase;
  **nunca debe usarse** desde el navegador ni en `apps/web`. La única escritura
  de negocio es a través de la API (`apps/api`).
- `movimientos_kardex` y `eventos_auditoria` son append-only (triggers de
  restricción para UPDATE/DELETE/TRUNCATE). Las correcciones se registran como
  movimientos de ajuste auditados (`AJU-…`) con `id_mov_referencia`/`id_discrepancia`.
- `movimientos_resultados` guarda una copia JSON del resultado original de cada
  movimiento para que reintentos idempotentes y recuperaciones devuelvan el
  mismo estado histórico sin reescribir el kardex.
- Validaciones por fila (CHECK, NOT NULL, unicidad, claves foráneas) viven en
  la migración; las validaciones acumuladas (cantidad recibida ≤ pendiente,
  idempotencia de `idMov`, transiciones de estado de orden) las coordina el
  servicio dentro de una transacción con `SELECT … FOR UPDATE`.

## Datos de ejemplo (desarrollo)

Usuarios (contraseñas en texto plano solo en este README, hashes scrypt en la
base):

| Usuario | Contraseña |
| --- | --- |
| `almacen@construmax.pe` | `Almacen#2026` |
| `compras@construmax.pe` | `Compras#2026` |
| `ventas@construmax.pe` | `Ventas#2026` |
| `admin@construmax.pe` | `Admin#2026` |

Roles: `ALMACEN`, `COMPRAS`, `VENTAS`, `ADMIN`.

El detalle de la estructura (tablas, columnas y constraints) está en
`migrations/20261218000100_esquema_operativo.sql`.
