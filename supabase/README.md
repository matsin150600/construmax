# Base de datos CONSTRUMAX (`supabase/`)

Este directorio contiene el esquema de PostgreSQL (SQL migratorio versionado)
y los datos de arranque para desarrollo/demostración.

## Archivos

| Archivo | Contenido |
| --- | --- |
| `migrations/20261218000100_esquema_operativo.sql` | Esquema normalizado (3FN): catálogos, productos, usuarios, órdenes/líneas, saldos, parámetros de reposición, discrepancias, kardex, `movimientos_resultados`, alertas. `NUMERIC(12,3)` e índice `idx_movimientos_oc_linea_sku`. |
| `migrations/20261218000200_kardex_inmutable_auditoria_rls.sql` | Inmutabilidad append-only (UPDATE/DELETE/TRUNCATE) para kardex/auditoría y RLS deny-all para `anon/authenticated`. |
| `migrations/20261218000300_vistas_consulta.sql` | Vista `v_existencias` (solo lectura, `security_invoker = true`) con permisos revocados a `PUBLIC/anon/authenticated`. |
| `migrations/20261218000400_admin_catalogos.sql` | Rol `AUDITORIA`, bloqueo/cambio de contraseña en usuarios, campos comerciales de proveedores y factor de conversión en productos. |
| `seed.sql` | Datos de demostración/desarrollo. **No usar en producción.** |
| `seed_real.sql` | Datos iniciales para base real (idempotente, sin demo): catálogos, productos, saldos iniciales, parámetros y administrador inicial. |
| `init.sql` | **Solo esquema** (migraciones 0001-0004 consolidadas), sin datos demo. Para entorno real/Supabase nuevo. |
| `init-demo.sql` | Esquema + `seed.sql` para demo/desarrollo. **No aplicar en producción.** |
| `usuarios-prueba.sql` | Usuarios QA (idempotente). Solo validación manual; desactivar al terminar. |
| `datos-prueba-minimos.sql` | Catálogo mínimo QA (idempotente). No usar en producción con datos reales. |

Las migraciones y semillas **no incluyen `BEGIN`/`COMMIT`**: las transacciones
las controla el runner (`apps/api/src/scripts/migrate.ts`, `seed.ts` y
`tests/helpers/entorno.ts`), de modo que también pueden ejecutarse en el SQL
editor de Supabase sin anidar transacciones.

## Aplicar / reiniciar

Desde la raíz del monorepo:

```bash
npm run db:migrate   # aplica las migraciones pendientes
npm run db:seed      # siembra datos demo (bloqueado con NODE_ENV=production)
npm run db:reset     # db:migrate --reset + db:seed (recrea el esquema público)
```

Para una **base real** (Supabase/VM): aplicar `init.sql` (o migraciones) y luego
ejecutar `sql/seed_produccion_real.sql` (o `supabase/seed_real.sql`). No usar
`seed.sql`/`init-demo.sql` en producción.

`DATABASE_URL` = runtime (transaction pooler 6543 en Supabase). `DIRECT_URL` =
migrar/sembrar/backup (session pooler 5432). `DB_SSL=auto|require|disable`.

## Seguridad (Supabase)

- RLS habilitado en todas las tablas; políticas deny-all para `anon` y `authenticated`.
- Se revocan privilegios a `PUBLIC`, `anon` y `authenticated` en tablas, secuencias y `v_existencias`.
- `service_role` no se revoca y **nunca** debe exponerse en el cliente/web.
- La API se conecta como rol propietario/`postgres` (BYPASSRLS) mediante `DATABASE_URL`.
- `movimientos_kardex` y `eventos_auditoria` son append-only (triggers UPDATE/DELETE/TRUNCATE).

## Modelo de datos (resumen)

- **Catálogos:** `categorias`, `unidades_medida`, `proveedores`, `ubicaciones`, `productos`.
- **Usuarios:** `usuarios` (rol `ALMACEN|COMPRAS|VENTAS|AUDITORIA|ADMIN`, activo/bloqueado, forzar cambio de contraseña).
- **Órdenes:** `ordenes_compra` (cabecera, `id_mov_origen` único idempotente) + `lineas_orden_compra` (detalle, precio pactado).
- **Inventario:** `saldos_inventario` (`disponible_venta` generado), `parametros_reposicion` (NULL = dato faltante), `discrepancias`, `movimientos_kardex` (append-only), `movimientos_resultados` (snapshot), `alertas_stock`.
- **Auditoría:** `eventos_auditoria` (append-only).
- **Consulta:** vista `v_existencias`.
