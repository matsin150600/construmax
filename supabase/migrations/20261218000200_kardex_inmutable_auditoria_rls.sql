-- =============================================================================
-- CONSTRUMAX · 0002 · Kardex append-only, auditoría y seguridad por filas (RLS)
-- =============================================================================
-- Notas de seguridad
-- ------------------
-- · `apps/api` es el ÚNICO punto de escritura. Se conecta a PostgreSQL como
--   propietario de las tablas (`postgres` en Supabase, que tiene BYPASSRLS) o
--   con un rol de servicio equivalente vía `DATABASE_URL`. Nunca expone
--   credenciales al cliente.
-- · La clave `service_role` de Supabase OMITE RLS y NUNCA debe usarse en el
--   navegador ni en apps/web. No se referencia en ningún archivo del cliente.
--   Tampoco se revocan sus permisos: en Supabase puede usarse únicamente en
--   tareas administrativas del servidor (migraciones/backup), nunca en la web.
-- · RLS queda habilitado en todas las tablas y, por defecto, es DENEGAR TODO
--   para los roles `anon` y `authenticated` (no se crean políticas permisivas).
--   Así, aunque alguien tenga la clave pública `anon`, PostgREST no devuelve
--   datos. El API accede con un rol propietario/BYPASSRLS a través de `pg`.
-- · Si en el futuro se habilita lectura directa con supabase-js, deben añadirse
--   políticas explícitas por rol y vistas que no expongan datos sensibles.
--
-- Inmutabilidad
-- -------------
-- · movimientos_kardex y eventos_auditoria son append-only: los triggers
--   impiden UPDATE, DELETE y TRUNCATE. Las correcciones se registran como
--   nuevos movimientos de ajuste (contra-asientos) con id_mov_referencia.
-- =============================================================================

-- ─────────────────────────── Bitácora de auditoría ──────────────────────────

CREATE TABLE eventos_auditoria (
  id_evento     BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tipo          VARCHAR(48) NOT NULL,
  entidad       VARCHAR(32) NOT NULL,
  entidad_id    VARCHAR(64) NOT NULL,
  actor_id      BIGINT,
  actor_email   VARCHAR(160),
  actor_rol     VARCHAR(16),
  resultado     VARCHAR(10) NOT NULL DEFAULT 'OK',
  codigo_error  VARCHAR(48),
  resumen       VARCHAR(400) NOT NULL,
  id_mov        VARCHAR(48),
  detalle       JSONB,
  creado_en     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ck_evento_resultado CHECK (resultado IN ('OK', 'RECHAZADO')),
  CONSTRAINT ck_evento_rol CHECK (actor_rol IS NULL OR actor_rol IN ('ALMACEN', 'COMPRAS', 'VENTAS', 'ADMIN')),
  CONSTRAINT ck_evento_resumen CHECK (btrim(resumen) <> '')
);

CREATE INDEX idx_eventos_auditoria_fecha ON eventos_auditoria (creado_en DESC);
CREATE INDEX idx_eventos_auditoria_tipo ON eventos_auditoria (tipo, creado_en DESC);
CREATE INDEX idx_eventos_auditoria_mov ON eventos_auditoria (id_mov) WHERE id_mov IS NOT NULL;
CREATE INDEX idx_eventos_auditoria_resultado ON eventos_auditoria (resultado) WHERE resultado = 'RECHAZADO';

-- ───────────────────── Función de inmutabilidad (append-only) ───────────────

CREATE OR REPLACE FUNCTION fn_bloquear_modificacion()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  registro TEXT;
BEGIN
  -- Los triggers de TRUNCATE son a nivel de sentencia: no tienen OLD.
  IF TG_OP = 'TRUNCATE' THEN
    registro := 'tabla completa';
  ELSIF TG_TABLE_NAME = 'movimientos_kardex' THEN
    registro := COALESCE(OLD.id_mov, 'desconocido');
  ELSE
    registro := COALESCE(OLD.id_evento::text, 'desconocido');
  END IF;

  RAISE EXCEPTION 'La tabla % es append-only: no se permite % (registro %). Use un movimiento de ajuste auditado.',
    TG_TABLE_NAME, TG_OP, registro
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER trg_kardex_sin_update_delete
  BEFORE UPDATE OR DELETE ON movimientos_kardex
  FOR EACH ROW EXECUTE FUNCTION fn_bloquear_modificacion();

CREATE TRIGGER trg_kardex_sin_truncate
  BEFORE TRUNCATE ON movimientos_kardex
  FOR EACH STATEMENT EXECUTE FUNCTION fn_bloquear_modificacion();

CREATE TRIGGER trg_auditoria_sin_update_delete
  BEFORE UPDATE OR DELETE ON eventos_auditoria
  FOR EACH ROW EXECUTE FUNCTION fn_bloquear_modificacion();

CREATE TRIGGER trg_auditoria_sin_truncate
  BEFORE TRUNCATE ON eventos_auditoria
  FOR EACH STATEMENT EXECUTE FUNCTION fn_bloquear_modificacion();

-- ───────────────────────────── Roles y RLS ──────────────────────────────────

-- En Supabase estos roles ya existen; en PostgreSQL propio se crean sin login
-- para que las políticas RLS sean portables.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS;
  END IF;
END;
$$;

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'categorias', 'unidades_medida', 'proveedores', 'productos', 'ubicaciones',
    'usuarios', 'ordenes_compra', 'lineas_orden_compra', 'saldos_inventario',
    'parametros_reposicion', 'discrepancias', 'movimientos_kardex',
    'movimientos_resultados', 'alertas_stock', 'eventos_auditoria'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END;
$$;

-- Denegar por defecto a los roles expuestos por la API REST de Supabase.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;

-- service_role se mantiene para tareas administrativas de Supabase; el API de
-- CONSTRUMAX no lo utiliza desde la web.

-- ─────────────────────── Documentación en base de datos ─────────────────────

COMMENT ON TABLE movimientos_kardex IS
  'Kardex append-only. Prohibido UPDATE/DELETE (trigger). Correcciones mediante ajustes con id_mov_referencia.';
COMMENT ON TABLE eventos_auditoria IS
  'Trazabilidad de acciones aceptadas y rechazadas. Append-only. Solo lectura para el rol ADMIN vía API.';
COMMENT ON COLUMN movimientos_kardex.costo_unitario IS
  'Precio pactado de la línea de orden de compra copiado al momento de la recepción (hecho histórico).';
COMMENT ON COLUMN saldos_inventario.disponible_venta IS
  'Columna generada: saldo_logico - en_revision. Nunca se actualiza manualmente.';
COMMENT ON COLUMN saldos_inventario.en_revision IS
  'Unidades bloqueadas por una diferencia física abierta. No disponibles para venta ni despacho.';
COMMENT ON COLUMN discrepancias.cantidad_en_revision IS
  'Unidades bloqueadas al detectar un faltante. Se liberan al resolver la revisión.';
COMMENT ON TABLE alertas_stock IS
  'Alertas de stock bajo. Se resuelven DESPUÉS de actualizar saldo y pendiente de línea en la misma transacción.';
COMMENT ON TABLE parametros_reposicion IS
  'Parámetros por producto y ubicación. Valores NULL representan datos faltantes (no se estiman).';
