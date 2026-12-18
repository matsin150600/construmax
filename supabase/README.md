# Base de datos CONSTRUMAX (`supabase/`)

Este directorio contiene el esquema de PostgreSQL (SQL migratorio versionado)
y los datos de arranque para desarrollo/demostración.

## Archivos

| Archivo | Contenido |
| --- | --- |
| `migrations/20261218000100_esquema_operativo.sql` | Esquema normalizado del dominio: categorías, unidades de medida, proveedores, ubicaciones, productos, usuarios, órdenes de compra y sus líneas, saldos por ubicación (`disponible_venta` generada como `saldo_logico - en_revision`), parámetros de reposición, discrepancias, kardex, alertas de stock. Valores `NUMERIC(12,3)`; claves y constraints por fila; índice compuesto `idx_movimientos_oc_linea_sku (id_oc, num_linea, sku)`. |
| `migrations/20261218000200_kardex_inmutable_auditoria_rls.sql` | Inmutabilidad del kardex y de la bitácora de auditoría (triggers que prohíben UPDATE/DELETE/TRUNCATE) y políticas RLS. |
| `migrations/20261218000300_vistas_consulta.sql` | Vista de consulta `v_existencias` (solo lectura, `security_invoker = true`). |
| `seed.sql` | Datos de arranque: roles, usuarios, catálogos, ubicación `BC-01`, productos, proveedores, parámetros de reposición, órdenes de compra, kardex histórico (9 movimientos), alerta de stock bajo activa en CEM-001 y una discrepancia de TUB-004 en revisión física. |

## Aplicar / reiniciar

Desde la raíz del monorepo:

```bash
npm run db:migrate   # aplica las migraciones
npm run db:seed      # siembra datos de ejemplo
npm run db:reset     # db:migrate --reset + db:seed (recrea el esquema público)
```

El script de seed se niega a ejecutarse con `NODE_ENV=production` salvo que se
defina `FORCE_SEED=1`; es solo para desarrollo/demostración.

Los tests de integración de la API usan una base `construmax_test` y
recrean el esquema `public` por archivo de test.

## Seguridad en la base de datos

- RLS habilitado en todas las tablas y **DENY por defecto** para los roles
  `anon` y `authenticated` (no se crean políticas permisivas).
- El rol `service_role` existe solo para tareas administrativas de Supabase
  (`BYPASSRLS`); **nunca debe usarse** desde el navegador ni en `apps/web`.
  La única escritura autorizada es a través de la API (`apps/api`), que se
  conecta con su propio rol vía `DATABASE_URL`.
- `movimientos_kardex` y `eventos_auditoria` son append-only (triggers de
  restricción). Las correcciones se registran como movimientos de ajuste
  auditados (`AJU-…`) con `id_mov_referencia`/`id_discrepancia`.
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
