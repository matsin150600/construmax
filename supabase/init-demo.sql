-- =============================================================================
-- CONSTRUMAX - Script consolidado
-- Generado a partir de supabase/migrations y supabase/seed.sql.
-- Ejecute este archivo en el SQL editor de Supabase.
-- =============================================================================

-- ESQUEMA + DATOS DE DEMOSTRACION (no aplicar en produccion).

-- >>> 20261218000100_esquema_operativo.sql
-- =============================================================================
-- CONSTRUMAX · 0001 · Esquema operativo de inventario y abastecimiento
-- =============================================================================
-- Modelo normalizado (3FN):
--   · Catálogos separados: categorias, unidades_medida, proveedores, ubicaciones.
--   · productos depende de su categoría y unidad (sin dependencias transitivas).
--   · La orden de compra se divide en cabecera (ordenes_compra) y detalle
--     (lineas_orden_compra). El precio pactado es un hecho de la línea.
--   · Los saldos se guardan por (sku, id_ubicacion) con valores atómicos.
--     `disponible_venta` es una columna generada (saldo_logico - en_revision).
--   · Los parámetros de reposición viven en su propia tabla por (sku, ubicación).
--   · movimientos_kardex es la bitácora contable append-only. El costo unitario
--     de una recepción es un hecho histórico del movimiento (no se recalcula).
--
-- Restricciones por fila (NOT NULL, PK, UNIQUE, CHECK, FK) viven aquí.
-- Las validaciones acumuladas (p. ej. cantidad recibida <= pendiente de la línea,
-- unicidad de la operación, transición de estados) las coordina el servicio
-- dentro de una transacción con SELECT ... FOR UPDATE.
-- =============================================================================

-- ───────────────────────────── Catálogos ────────────────────────────────────

CREATE TABLE categorias (
  id_categoria  INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  nombre        VARCHAR(80)  NOT NULL,
  descripcion   VARCHAR(240),
  CONSTRAINT uq_categorias_nombre UNIQUE (nombre),
  CONSTRAINT ck_categorias_nombre_no_vacio CHECK (btrim(nombre) <> '')
);

CREATE TABLE unidades_medida (
  id_unidad  INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  codigo     VARCHAR(12) NOT NULL,
  nombre     VARCHAR(60) NOT NULL,
  CONSTRAINT uq_unidades_codigo UNIQUE (codigo),
  CONSTRAINT ck_unidades_codigo_mayuscula CHECK (codigo = upper(codigo)),
  CONSTRAINT ck_unidades_nombre_no_vacio CHECK (btrim(nombre) <> '')
);

CREATE TABLE proveedores (
  id_proveedor  INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ruc           VARCHAR(11)  NOT NULL,
  razon_social  VARCHAR(160) NOT NULL,
  contacto      VARCHAR(120),
  telefono      VARCHAR(30),
  email         VARCHAR(160),
  activo        BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_proveedores_ruc UNIQUE (ruc),
  CONSTRAINT ck_proveedores_ruc CHECK (ruc ~ '^[0-9]{11}$'),
  CONSTRAINT ck_proveedores_razon_social CHECK (btrim(razon_social) <> '')
);

CREATE TABLE productos (
  id_producto   INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sku           VARCHAR(32)  NOT NULL,
  nombre        VARCHAR(160) NOT NULL,
  id_categoria  INTEGER NOT NULL REFERENCES categorias(id_categoria) ON DELETE RESTRICT,
  id_unidad     INTEGER NOT NULL REFERENCES unidades_medida(id_unidad) ON DELETE RESTRICT,
  activo        BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_productos_sku UNIQUE (sku),
  CONSTRAINT ck_productos_sku CHECK (sku ~ '^[A-Z0-9][A-Z0-9-]{1,31}$'),
  CONSTRAINT ck_productos_nombre CHECK (btrim(nombre) <> '')
);

CREATE TABLE ubicaciones (
  id_ubicacion  INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  codigo        VARCHAR(16)  NOT NULL,
  nombre        VARCHAR(120) NOT NULL,
  tipo          VARCHAR(16)  NOT NULL,
  activo        BOOLEAN NOT NULL DEFAULT TRUE,
  CONSTRAINT uq_ubicaciones_codigo UNIQUE (codigo),
  CONSTRAINT ck_ubicaciones_tipo CHECK (tipo IN ('BODEGA', 'OBRA', 'TIENDA')),
  CONSTRAINT ck_ubicaciones_codigo CHECK (codigo = upper(codigo)),
  CONSTRAINT ck_ubicaciones_nombre CHECK (btrim(nombre) <> '')
);

CREATE TABLE usuarios (
  id_usuario    BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email         VARCHAR(160) NOT NULL,
  nombre        VARCHAR(120) NOT NULL,
  rol           VARCHAR(16)  NOT NULL,
  password_hash TEXT         NOT NULL,
  activo        BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en     TIMESTAMPTZ NOT NULL DEFAULT now(),
  ultimo_acceso TIMESTAMPTZ,
  CONSTRAINT uq_usuarios_email UNIQUE (email),
  CONSTRAINT ck_usuarios_rol CHECK (rol IN ('ALMACEN', 'COMPRAS', 'VENTAS', 'ADMIN')),
  CONSTRAINT ck_usuarios_email CHECK (email = lower(email) AND position('@' IN email) > 1),
  CONSTRAINT ck_usuarios_nombre CHECK (btrim(nombre) <> '')
);

-- ───────────────────────── Órdenes de compra ────────────────────────────────

CREATE TABLE ordenes_compra (
  id_oc            VARCHAR(24) PRIMARY KEY,
  id_proveedor     INTEGER NOT NULL REFERENCES proveedores(id_proveedor) ON DELETE RESTRICT,
  id_ubicacion     INTEGER NOT NULL REFERENCES ubicaciones(id_ubicacion) ON DELETE RESTRICT,
  estado           VARCHAR(12) NOT NULL DEFAULT 'EMITIDA',
  emitida_por      BIGINT NOT NULL REFERENCES usuarios(id_usuario) ON DELETE RESTRICT,
  emitida_en       TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizada_en   TIMESTAMPTZ NOT NULL DEFAULT now(),
  observacion      VARCHAR(500),
  -- Identificador idempotente opcional enviado por el cliente al emitir la OC.
  -- La unicidad permite devolver la misma orden ante un reintento sin duplicarla.
  id_mov_origen    VARCHAR(48),
  CONSTRAINT uq_oc_id_mov_origen UNIQUE (id_mov_origen),
  CONSTRAINT ck_oc_id CHECK (id_oc ~ '^OC-[0-9]{4}-[0-9]{4,6}$'),
  CONSTRAINT ck_oc_estado CHECK (estado IN ('EMITIDA', 'PARCIAL', 'CERRADA')),
  CONSTRAINT ck_oc_id_mov_origen CHECK (id_mov_origen IS NULL OR id_mov_origen ~ '^[A-Z0-9][A-Z0-9._-]{3,47}$')
);

CREATE INDEX idx_oc_estado ON ordenes_compra (estado);
CREATE INDEX idx_oc_proveedor ON ordenes_compra (id_proveedor);

CREATE TABLE lineas_orden_compra (
  id_oc               VARCHAR(24) NOT NULL REFERENCES ordenes_compra(id_oc) ON DELETE RESTRICT,
  num_linea           SMALLINT NOT NULL,
  sku                 VARCHAR(32) NOT NULL REFERENCES productos(sku) ON DELETE RESTRICT,
  cantidad_ordenada   NUMERIC(12,3) NOT NULL,
  cantidad_recibida   NUMERIC(12,3) NOT NULL DEFAULT 0,
  precio_unitario     NUMERIC(12,3) NOT NULL,
  cantidad_pendiente  NUMERIC(12,3) GENERATED ALWAYS AS (cantidad_ordenada - cantidad_recibida) STORED,
  PRIMARY KEY (id_oc, num_linea),
  CONSTRAINT ck_loc_num_linea CHECK (num_linea >= 1),
  CONSTRAINT ck_loc_ordenada CHECK (cantidad_ordenada > 0),
  CONSTRAINT ck_loc_recibida CHECK (cantidad_recibida >= 0),
  CONSTRAINT ck_loc_recibida_tope CHECK (cantidad_recibida <= cantidad_ordenada),
  CONSTRAINT ck_loc_precio CHECK (precio_unitario >= 0)
);

CREATE INDEX idx_loc_sku ON lineas_orden_compra (sku);

-- ───────────────────────── Existencias y parámetros ─────────────────────────

CREATE TABLE saldos_inventario (
  id_saldo          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sku               VARCHAR(32) NOT NULL REFERENCES productos(sku) ON DELETE RESTRICT,
  id_ubicacion      INTEGER NOT NULL REFERENCES ubicaciones(id_ubicacion) ON DELETE RESTRICT,
  saldo_logico      NUMERIC(12,3) NOT NULL DEFAULT 0,
  en_revision       NUMERIC(12,3) NOT NULL DEFAULT 0,
  reservado         NUMERIC(12,3) NOT NULL DEFAULT 0,
  disponible_venta  NUMERIC(12,3) GENERATED ALWAYS AS (saldo_logico - en_revision) STORED,
  actualizado_en    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_saldos_sku_ubicacion UNIQUE (sku, id_ubicacion),
  CONSTRAINT ck_saldos_logico CHECK (saldo_logico >= 0),
  CONSTRAINT ck_saldos_revision CHECK (en_revision >= 0),
  CONSTRAINT ck_saldos_revision_tope CHECK (en_revision <= saldo_logico),
  CONSTRAINT ck_saldos_reservado CHECK (reservado >= 0)
);

CREATE TABLE parametros_reposicion (
  id_parametro                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sku                         VARCHAR(32) NOT NULL REFERENCES productos(sku) ON DELETE CASCADE,
  id_ubicacion                INTEGER NOT NULL REFERENCES ubicaciones(id_ubicacion) ON DELETE CASCADE,
  demanda_diaria              NUMERIC(12,3),
  plazo_entrega_dias          NUMERIC(12,3),
  stock_seguridad             NUMERIC(12,3),
  cobertura_adicional_dias    NUMERIC(12,3),
  umbral_critico              NUMERIC(12,3),
  lote_minimo                 NUMERIC(12,3),
  multiplo                    NUMERIC(12,3),
  actualizado_por             BIGINT REFERENCES usuarios(id_usuario) ON DELETE SET NULL,
  actualizado_en              TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_parametros_sku_ubicacion UNIQUE (sku, id_ubicacion),
  -- Los parámetros son opcionales a nivel de fila: si faltan, el servicio
  -- devuelve un estado explícito de dato faltante en lugar de estimar.
  CONSTRAINT ck_param_demanda CHECK (demanda_diaria IS NULL OR demanda_diaria > 0),
  CONSTRAINT ck_param_plazo CHECK (plazo_entrega_dias IS NULL OR plazo_entrega_dias > 0),
  CONSTRAINT ck_param_seguridad CHECK (stock_seguridad IS NULL OR stock_seguridad >= 0),
  CONSTRAINT ck_param_cobertura CHECK (cobertura_adicional_dias IS NULL OR cobertura_adicional_dias >= 0),
  CONSTRAINT ck_param_umbral CHECK (umbral_critico IS NULL OR umbral_critico >= 0),
  CONSTRAINT ck_param_lote CHECK (lote_minimo IS NULL OR lote_minimo >= 0),
  CONSTRAINT ck_param_multiplo CHECK (multiplo IS NULL OR multiplo > 0)
);

-- ───────────────────── Discrepancias y movimientos (Kardex) ─────────────────

CREATE TABLE discrepancias (
  id_discrepancia        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sku                    VARCHAR(32) NOT NULL REFERENCES productos(sku) ON DELETE RESTRICT,
  id_ubicacion           INTEGER NOT NULL REFERENCES ubicaciones(id_ubicacion) ON DELETE RESTRICT,
  cantidad_logica        NUMERIC(12,3) NOT NULL,
  cantidad_fisica        NUMERIC(12,3) NOT NULL,
  diferencia             NUMERIC(12,3) GENERATED ALWAYS AS (cantidad_fisica - cantidad_logica) STORED,
  cantidad_en_revision   NUMERIC(12,3) NOT NULL DEFAULT 0,
  estado                 VARCHAR(12) NOT NULL DEFAULT 'EN_REVISION',
  motivo                 VARCHAR(300),
  detectada_por          BIGINT NOT NULL REFERENCES usuarios(id_usuario) ON DELETE RESTRICT,
  detectada_en           TIMESTAMPTZ NOT NULL DEFAULT now(),
  resuelta_por           BIGINT REFERENCES usuarios(id_usuario) ON DELETE RESTRICT,
  resuelta_en            TIMESTAMPTZ,
  decision               VARCHAR(12),
  observacion_resolucion VARCHAR(500),
  id_mov_ajuste          VARCHAR(48),
  CONSTRAINT ck_disc_logica CHECK (cantidad_logica >= 0),
  CONSTRAINT ck_disc_fisica CHECK (cantidad_fisica >= 0),
  CONSTRAINT ck_disc_diferencia CHECK (diferencia <> 0),
  CONSTRAINT ck_disc_revision CHECK (cantidad_en_revision >= 0),
  CONSTRAINT ck_disc_revision_coherente CHECK (
    (diferencia < 0 AND cantidad_en_revision > 0) OR (diferencia > 0 AND cantidad_en_revision = 0)
  ),
  CONSTRAINT ck_disc_estado CHECK (estado IN ('EN_REVISION', 'RESUELTA')),
  CONSTRAINT ck_disc_decision CHECK (decision IS NULL OR decision IN ('AJUSTAR', 'MANTENER')),
  CONSTRAINT ck_disc_resolucion CHECK (
    (estado = 'EN_REVISION' AND resuelta_por IS NULL AND resuelta_en IS NULL AND decision IS NULL AND id_mov_ajuste IS NULL)
    OR
    (estado = 'RESUELTA' AND resuelta_por IS NOT NULL AND resuelta_en IS NOT NULL AND decision IS NOT NULL
      AND ((decision = 'AJUSTAR' AND id_mov_ajuste IS NOT NULL) OR (decision = 'MANTENER' AND id_mov_ajuste IS NULL)))
  )
);

-- Solo puede existir una revisión abierta por producto y ubicación.
CREATE UNIQUE INDEX uq_discrepancia_abierta
  ON discrepancias (sku, id_ubicacion)
  WHERE estado = 'EN_REVISION';

CREATE INDEX idx_discrepancias_estado ON discrepancias (estado, detectada_en DESC);

CREATE TABLE movimientos_kardex (
  id_mov           VARCHAR(48) PRIMARY KEY,
  tipo             VARCHAR(20) NOT NULL,
  id_oc            VARCHAR(24),
  num_linea        SMALLINT,
  sku              VARCHAR(32) NOT NULL REFERENCES productos(sku) ON DELETE RESTRICT,
  id_ubicacion     INTEGER NOT NULL REFERENCES ubicaciones(id_ubicacion) ON DELETE RESTRICT,
  cantidad         NUMERIC(12,3) NOT NULL,
  saldo_anterior   NUMERIC(12,3) NOT NULL,
  saldo_posterior  NUMERIC(12,3) NOT NULL,
  costo_unitario   NUMERIC(12,3),
  id_discrepancia  BIGINT REFERENCES discrepancias(id_discrepancia) ON DELETE RESTRICT,
  id_mov_referencia VARCHAR(48) REFERENCES movimientos_kardex(id_mov) ON DELETE RESTRICT,
  motivo           VARCHAR(300),
  registrado_por   BIGINT NOT NULL REFERENCES usuarios(id_usuario) ON DELETE RESTRICT,
  registrado_en    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_mov_linea_oc FOREIGN KEY (id_oc, num_linea)
    REFERENCES lineas_orden_compra (id_oc, num_linea) ON DELETE RESTRICT,
  CONSTRAINT ck_mov_id CHECK (id_mov ~ '^[A-Z0-9][A-Z0-9._-]{3,47}$'),
  CONSTRAINT ck_mov_tipo CHECK (tipo IN ('RECEPCION', 'SALIDA', 'AJUSTE_POSITIVO', 'AJUSTE_NEGATIVO')),
  CONSTRAINT ck_mov_signo CHECK (
    (tipo IN ('RECEPCION', 'AJUSTE_POSITIVO') AND cantidad > 0)
    OR (tipo IN ('SALIDA', 'AJUSTE_NEGATIVO') AND cantidad < 0)
  ),
  CONSTRAINT ck_mov_saldos CHECK (saldo_anterior >= 0 AND saldo_posterior >= 0),
  CONSTRAINT ck_mov_cuadre CHECK (saldo_posterior = saldo_anterior + cantidad),
  CONSTRAINT ck_mov_linea_recepcion CHECK (
    (tipo = 'RECEPCION' AND id_oc IS NOT NULL AND num_linea IS NOT NULL AND costo_unitario IS NOT NULL)
    OR (tipo <> 'RECEPCION' AND id_oc IS NULL AND num_linea IS NULL)
  ),
  CONSTRAINT ck_mov_costo CHECK (costo_unitario IS NULL OR costo_unitario >= 0),
  CONSTRAINT ck_mov_ajuste_discrepancia CHECK (
    (tipo IN ('AJUSTE_POSITIVO', 'AJUSTE_NEGATIVO') AND id_discrepancia IS NOT NULL)
    OR (tipo IN ('RECEPCION', 'SALIDA') AND id_discrepancia IS NULL)
  )
);

-- Índice compuesto exigido para acelerar el cálculo de recepciones acumuladas
-- por línea de orden de compra y producto.
CREATE INDEX idx_movimientos_oc_linea_sku
  ON movimientos_kardex (id_oc, num_linea, sku);

CREATE INDEX idx_movimientos_sku_fecha
  ON movimientos_kardex (sku, id_ubicacion, registrado_en DESC);

CREATE INDEX idx_movimientos_fecha
  ON movimientos_kardex (registrado_en DESC);

CREATE INDEX idx_movimientos_tipo
  ON movimientos_kardex (tipo, registrado_en DESC);

ALTER TABLE discrepancias
  ADD CONSTRAINT fk_disc_mov_ajuste
  FOREIGN KEY (id_mov_ajuste) REFERENCES movimientos_kardex (id_mov) ON DELETE RESTRICT;

-- ─────────────── Resultados históricos de movimientos (snapshot) ────────────
-- El kardex es append-only y no debe reescribirse. Para que un reintento
-- idempotente o una recuperación devuelvan exactamente el resultado original
-- (estado de la OC, pendientes, alertas, disponible) aunque después hayan
-- ocurrido otras operaciones, se guarda una copia JSON del resultado en el
-- momento de registrar el movimiento. Los movimientos históricos sin snapshot
-- (p. ej. semilla) se calculan con la consulta vigente.

CREATE TABLE movimientos_resultados (
  id_mov      VARCHAR(48) PRIMARY KEY REFERENCES movimientos_kardex(id_mov) ON DELETE RESTRICT,
  resultado   JSONB NOT NULL,
  creado_en   TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE movimientos_resultados IS
  'Snapshot JSON del resultado de una operación registrada en el kardex (replay/recuperación idempotente).';

-- ───────────────────────────── Alertas de stock ─────────────────────────────

CREATE TABLE alertas_stock (
  id_alerta             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sku                   VARCHAR(32) NOT NULL REFERENCES productos(sku) ON DELETE RESTRICT,
  id_ubicacion          INTEGER NOT NULL REFERENCES ubicaciones(id_ubicacion) ON DELETE RESTRICT,
  umbral                NUMERIC(12,3) NOT NULL,
  saldo_al_activar      NUMERIC(12,3) NOT NULL,
  estado                VARCHAR(10) NOT NULL DEFAULT 'ACTIVA',
  id_mov_activacion     VARCHAR(48) REFERENCES movimientos_kardex(id_mov) ON DELETE RESTRICT,
  activada_en           TIMESTAMPTZ NOT NULL DEFAULT now(),
  resuelta_en           TIMESTAMPTZ,
  id_mov_resolucion     VARCHAR(48) REFERENCES movimientos_kardex(id_mov) ON DELETE RESTRICT,
  motivo_resolucion     VARCHAR(300),
  CONSTRAINT ck_alerta_umbral CHECK (umbral >= 0),
  CONSTRAINT ck_alerta_estado CHECK (estado IN ('ACTIVA', 'RESUELTA')),
  CONSTRAINT ck_alerta_cierre CHECK (
    (estado = 'ACTIVA' AND resuelta_en IS NULL AND id_mov_resolucion IS NULL)
    OR (estado = 'RESUELTA' AND resuelta_en IS NOT NULL)
  )
);

-- Una sola alerta activa por producto y ubicación.
CREATE UNIQUE INDEX uq_alerta_activa
  ON alertas_stock (sku, id_ubicacion)
  WHERE estado = 'ACTIVA';

CREATE INDEX idx_alertas_estado ON alertas_stock (estado, activada_en DESC);

-- >>> 20261218000200_kardex_inmutable_auditoria_rls.sql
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

-- >>> 20261218000300_vistas_consulta.sql
-- =============================================================================
-- CONSTRUMAX · 0003 · Vistas de consulta (solo lectura)
-- =============================================================================
-- `v_existencias` consolida, por producto y ubicación activos:
--   · Saldo lógico, unidades en revisión física y disponible comercial.
--   · Stock en tránsito (unidades pendientes de órdenes emitidas o parciales).
--   · Umbral crítico y si existe una alerta de stock bajo activa.
--   · Si el producto aún no tiene movimientos registrados en la ubicación.
--
-- Las vistas usan `security_invoker = true` para respetar las políticas RLS del
-- rol que consulta. El API las usa como capa de lectura; las escrituras las
-- siguen haciendo los servicios con bloqueos de fila sobre las tablas base.
-- =============================================================================

CREATE OR REPLACE VIEW v_existencias
WITH (security_invoker = true) AS
SELECT
  p.sku,
  p.nombre                         AS producto,
  c.nombre                         AS categoria,
  u.codigo                         AS unidad_codigo,
  u.nombre                         AS unidad,
  ub.id_ubicacion,
  ub.codigo                        AS ubicacion_codigo,
  ub.nombre                        AS ubicacion,
  COALESCE(s.saldo_logico, 0::numeric)     AS saldo_logico,
  COALESCE(s.en_revision, 0::numeric)      AS en_revision,
  COALESCE(s.disponible_venta, 0::numeric) AS disponible_venta,
  COALESCE(s.reservado, 0::numeric)        AS reservado,
  COALESCE(t.en_transito, 0::numeric)      AS en_transito,
  pr.umbral_critico,
  (a.id_alerta IS NOT NULL)        AS alerta_stock_bajo,
  (m.ultimo_movimiento IS NULL)    AS sin_movimientos,
  m.ultimo_movimiento              AS ultimo_movimiento_en
FROM productos p
JOIN categorias c            ON c.id_categoria = p.id_categoria
JOIN unidades_medida u       ON u.id_unidad = p.id_unidad
CROSS JOIN ubicaciones ub
LEFT JOIN saldos_inventario s
  ON s.sku = p.sku AND s.id_ubicacion = ub.id_ubicacion
LEFT JOIN parametros_reposicion pr
  ON pr.sku = p.sku AND pr.id_ubicacion = ub.id_ubicacion
LEFT JOIN (
  SELECT l.sku, o.id_ubicacion, SUM(l.cantidad_pendiente) AS en_transito
  FROM lineas_orden_compra l
  JOIN ordenes_compra o ON o.id_oc = l.id_oc
  WHERE o.estado IN ('EMITIDA', 'PARCIAL')
  GROUP BY l.sku, o.id_ubicacion
) t ON t.sku = p.sku AND t.id_ubicacion = ub.id_ubicacion
LEFT JOIN (
  SELECT m2.sku, m2.id_ubicacion, MAX(m2.registrado_en) AS ultimo_movimiento
  FROM movimientos_kardex m2
  GROUP BY m2.sku, m2.id_ubicacion
) m ON m.sku = p.sku AND m.id_ubicacion = ub.id_ubicacion
LEFT JOIN alertas_stock a
  ON a.sku = p.sku AND a.id_ubicacion = ub.id_ubicacion AND a.estado = 'ACTIVA'
WHERE p.activo AND ub.activo;

COMMENT ON VIEW v_existencias IS
  'Consulta consolidada de existencias por producto y ubicación. Solo lectura.';

-- Las vistas de PostgreSQL conceden SELECT a PUBLIC por defecto. Se revoca para
-- que anon/authenticated no puedan leerlas aunque RLS esté activo en las tablas
-- base; el API (propietario) y service_role conservan el acceso.
REVOKE ALL ON v_existencias FROM PUBLIC, anon, authenticated;

-- >>> 20261218000400_admin_catalogos.sql
-- =============================================================================
-- CONSTRUMAX - 0004 - Administracion, catalogos y ajustes operativos
-- =============================================================================
-- Extiende el esquema para:
-- - Soportar el rol AUDITORIA y estado de bloqueo/cambio de contrasena en usuarios.
-- - Completar datos maestros de proveedores (plazo, lote minimo, condiciones).
-- - Agregar factor de conversion base en productos.
-- - Mantener compatibilidad con datos existentes.
-- =============================================================================

-- Roles de usuario: agregar AUDITORIA.
ALTER TABLE usuarios DROP CONSTRAINT IF EXISTS ck_usuarios_rol;
ALTER TABLE usuarios
  ADD CONSTRAINT ck_usuarios_rol
  CHECK (rol IN ('ALMACEN', 'COMPRAS', 'VENTAS', 'AUDITORIA', 'ADMIN'));

-- Roles visibles en auditoria de eventos.
ALTER TABLE eventos_auditoria DROP CONSTRAINT IF EXISTS ck_evento_rol;
ALTER TABLE eventos_auditoria
  ADD CONSTRAINT ck_evento_rol
  CHECK (actor_rol IS NULL OR actor_rol IN ('ALMACEN', 'COMPRAS', 'VENTAS', 'AUDITORIA', 'ADMIN'));

-- Estado administrativo de usuarios.
ALTER TABLE usuarios
  ADD COLUMN IF NOT EXISTS bloqueado BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS debe_cambiar_password BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now();

-- Datos maestros de proveedores.
ALTER TABLE proveedores
  ADD COLUMN IF NOT EXISTS plazo_entrega_dias NUMERIC(6,0),
  ADD COLUMN IF NOT EXISTS lote_minimo NUMERIC(12,3),
  ADD COLUMN IF NOT EXISTS condiciones VARCHAR(500);

ALTER TABLE proveedores DROP CONSTRAINT IF EXISTS ck_proveedores_plazo;
ALTER TABLE proveedores
  ADD CONSTRAINT ck_proveedores_plazo
  CHECK (plazo_entrega_dias IS NULL OR plazo_entrega_dias >= 0);

ALTER TABLE proveedores DROP CONSTRAINT IF EXISTS ck_proveedores_lote_minimo;
ALTER TABLE proveedores
  ADD CONSTRAINT ck_proveedores_lote_minimo
  CHECK (lote_minimo IS NULL OR lote_minimo >= 0);

-- Factor de conversion base del producto (unidad base = 1).
ALTER TABLE productos
  ADD COLUMN IF NOT EXISTS factor_conversion NUMERIC(12,6) NOT NULL DEFAULT 1;

ALTER TABLE productos DROP CONSTRAINT IF EXISTS ck_productos_factor_conversion;
ALTER TABLE productos
  ADD CONSTRAINT ck_productos_factor_conversion
  CHECK (factor_conversion > 0);

CREATE INDEX IF NOT EXISTS idx_productos_categoria ON productos (id_categoria);
CREATE INDEX IF NOT EXISTS idx_proveedores_activo ON proveedores (activo);
CREATE INDEX IF NOT EXISTS idx_usuarios_activo ON usuarios (activo, bloqueado);

COMMENT ON COLUMN usuarios.bloqueado IS 'Bloqueo administrativo. Un usuario bloqueado o inactivo no puede iniciar sesion.';
COMMENT ON COLUMN usuarios.debe_cambiar_password IS 'Marca que obliga a rotar contrasena en el proximo acceso (flujo administrativo).';
COMMENT ON COLUMN proveedores.plazo_entrega_dias IS 'Plazo comercial de entrega informado por el proveedor (dias calendario).';
COMMENT ON COLUMN proveedores.lote_minimo IS 'Lote minimo comercial del proveedor.';
COMMENT ON COLUMN proveedores.condiciones IS 'Condiciones comerciales resumidas (pago, entrega, observaciones).';
COMMENT ON COLUMN productos.factor_conversion IS 'Factor de conversion respecto de la unidad base (la unidad base del producto equivale a 1).';

-- >>> seed.sql
-- =============================================================================
-- CONSTRUMAX · Datos de arranque para desarrollo y demostración
-- =============================================================================
-- ⚠ Este archivo NO debe aplicarse en producción. Contiene usuarios y claves
--   de demostración. El script `npm run db:seed` se niega a ejecutarse con
--   NODE_ENV=production salvo que se indique FORCE_SEED=1 de forma explícita.
--
-- Las claves se almacenan con scrypt (sal aleatoria por usuario):
--   almacen@construmax.pe / Almacen#2026
--   compras@construmax.pe / Compras#2026
--   ventas@construmax.pe  / Ventas#2026
--   admin@construmax.pe   / Admin#2026
-- =============================================================================

-- La bitácora y el kardex son append-only. Para reiniciar un entorno de
-- desarrollo se desactivan sus triggers de protección solo dentro de esta
-- transacción y se vuelven a activar inmediatamente después del TRUNCATE.
ALTER TABLE eventos_auditoria  DISABLE TRIGGER USER;
ALTER TABLE movimientos_kardex DISABLE TRIGGER USER;

TRUNCATE TABLE
  eventos_auditoria, alertas_stock, discrepancias, movimientos_resultados,
  movimientos_kardex, parametros_reposicion, saldos_inventario,
  lineas_orden_compra, ordenes_compra, usuarios, ubicaciones, productos,
  proveedores, unidades_medida, categorias
RESTART IDENTITY CASCADE;

ALTER TABLE eventos_auditoria  ENABLE TRIGGER USER;
ALTER TABLE movimientos_kardex ENABLE TRIGGER USER;

-- ───────────────────────────── Catálogos ────────────────────────────────────

INSERT INTO categorias (id_categoria, nombre, descripcion) OVERRIDING SYSTEM VALUE VALUES
  (1, 'Cementos y mezclas',   'Cementos, morteros y mezclas listas'),
  (2, 'Tuberías y desagüe',   'Tuberías, conexiones y accesorios sanitarios'),
  (3, 'Acero de refuerzo',    'Varillas corrugadas y mallas'),
  (4, 'Amarres y accesorios', 'Alambres y elementos de fijación'),
  (5, 'Yesos y acabados',     'Yesos, pastas y acabados de construcción');

INSERT INTO unidades_medida (id_unidad, codigo, nombre) OVERRIDING SYSTEM VALUE VALUES
  (1, 'BOLSA', 'Bolsa'),
  (2, 'UNID',  'Unidad'),
  (3, 'VAR',   'Varilla'),
  (4, 'ROLLO', 'Rollo');

INSERT INTO proveedores (id_proveedor, ruc, razon_social, contacto, telefono, email) OVERRIDING SYSTEM VALUE VALUES
  (1, '20123456781', 'Cementos Andinos S.A.C.',                 'Lucía Ramírez',   '+51 1 555 0101', 'ventas@cementosandinos.pe'),
  (2, '20234567892', 'Distribuidora Ferretera del Norte S.A.C.', 'Jorge Salazar',   '+51 44 555 0202', 'pedidos@ferreteranorte.pe'),
  (3, '20345678903', 'Aceros Industriales del Pacífico S.A.C.',  'María Fernández', '+51 1 555 0303', 'comercial@acerospacifico.pe');

INSERT INTO ubicaciones (id_ubicacion, codigo, nombre, tipo) OVERRIDING SYSTEM VALUE VALUES
  (1, 'BC-01', 'Bodega Central', 'BODEGA');

INSERT INTO usuarios (id_usuario, email, nombre, rol, password_hash) OVERRIDING SYSTEM VALUE VALUES
  (1, 'almacen@construmax.pe', 'Carlos Mendoza', 'ALMACEN',
   'scrypt$3f4a8b3a0bec91cd5fd915cc2b46d515$0b6b07cf3f2bd7a46951fa7c9f4b9a0263bc5f7d7881d3926e06c18e8d182beaf853294f2be73e8a7d9927291e9532a22e04c12a8cb3074f3aedd5b083f93798'),
  (2, 'compras@construmax.pe', 'Rosa Delgado', 'COMPRAS',
   'scrypt$439a44a00eed6c96bc70093dba92eb75$270e27a6e40bd8da550b94b04518e601fb644f8f069b688d667f3f63bdab714ba44b014fb8d057c691890b4556d073a7dc95c9dbd4006293628985595df6879e'),
  (3, 'ventas@construmax.pe', 'Diego Torres', 'VENTAS',
   'scrypt$c6c9701eee75a26dd4c5a42ebd7829a6$e57734acdf0283b00b47c1fd1f038ceff9c7580c4b7ae97690767256d87c3b35681cf389d01dc8be4c07ca9934840e5dba91046b3eb63e726fa686b53efbaccb'),
  (4, 'admin@construmax.pe', 'Patricia Vega', 'ADMIN',
   'scrypt$b36cddc1cf89f6fb2aae9c6e7cf44ad0$38d57a40aa565560a2ba47d9a5cecfee491f028c887fdfde60cce23f4c8f8ab59de89941465b9ba0b48deea817834776bf8c0cbb478749f14d2855ffc11253f0');

INSERT INTO productos (id_producto, sku, nombre, id_categoria, id_unidad) OVERRIDING SYSTEM VALUE VALUES
  (1, 'CEM-001', 'Cemento Portland Tipo I (42,5 kg)',      1, 1),
  (2, 'TUB-004', 'Tubo PVC Sanitario 4" x 3 m',            2, 2),
  (3, 'ACR-002', 'Acero corrugado 3/8" x 9 m',             3, 3),
  (4, 'ALM-016', 'Alambre de amarre N.º 16 (rollo 100 kg)', 4, 4),
  (5, 'YES-020', 'Yeso cerámico 40 kg',                    5, 1);

-- ───────────────────────── Existencias iniciales ────────────────────────────

INSERT INTO saldos_inventario (sku, id_ubicacion, saldo_logico, en_revision, reservado, actualizado_en) VALUES
  ('CEM-001', 1,  8, 0, 0, '2026-12-03 09:50:00-05'),
  ('TUB-004', 1, 16, 3, 0, '2026-12-16 17:10:00-05'),
  ('ACR-002', 1, 45, 0, 0, '2026-12-08 12:35:00-05'),
  ('ALM-016', 1, 60, 0, 0, '2026-12-06 10:10:00-05');

INSERT INTO parametros_reposicion
  (sku, id_ubicacion, demanda_diaria, plazo_entrega_dias, stock_seguridad, cobertura_adicional_dias, umbral_critico, lote_minimo, multiplo, actualizado_por) VALUES
  ('CEM-001', 1, 8,    4,    14, 5, 18, 20, 10, 2),
  ('TUB-004', 1, 6,    5,    10, 6, 10, 15,  5, 2),
  ('ACR-002', 1, 3,    NULL,  6, 7, 12, 25, 25, 2),
  ('ALM-016', 1, 2,    7,     5, 5,  8, 10, 10, 2);

-- ───────────────────────── Órdenes de compra ────────────────────────────────

INSERT INTO ordenes_compra (id_oc, id_proveedor, id_ubicacion, estado, emitida_por, emitida_en, actualizada_en, observacion) VALUES
  ('OC-2025-0148', 1, 1, 'CERRADA', 2, '2026-11-20 09:00:00-05', '2026-11-24 10:05:00-05', 'Reposición programada de cemento'),
  ('OC-2025-0151', 2, 1, 'CERRADA', 2, '2026-11-25 11:30:00-05', '2026-11-28 09:40:00-05', 'Reposición de tubería PVC'),
  ('OC-2026-0003', 3, 1, 'CERRADA', 2, '2026-12-01 10:15:00-05', '2026-12-05 16:20:00-05', 'Compra programada de acero'),
  ('OC-2026-0004', 3, 1, 'CERRADA', 2, '2026-12-02 15:40:00-05', '2026-12-06 10:10:00-05', 'Compra de alambre de amarre'),
  ('OC-2026-0001', 1, 1, 'EMITIDA', 2, '2026-12-10 09:20:00-05', '2026-12-10 09:20:00-05', 'Compra mensual de cemento'),
  ('OC-2026-0002', 2, 1, 'PARCIAL', 2, '2026-12-12 14:05:00-05', '2026-12-14 09:25:00-05', 'Reposición de tubería PVC');

INSERT INTO lineas_orden_compra (id_oc, num_linea, sku, cantidad_ordenada, cantidad_recibida, precio_unitario) VALUES
  ('OC-2025-0148', 1, 'CEM-001', 60, 60, 25.900),
  ('OC-2025-0151', 1, 'TUB-004', 20, 20, 17.500),
  ('OC-2026-0003', 1, 'ACR-002', 50, 50, 32.400),
  ('OC-2026-0004', 1, 'ALM-016', 60, 60,  6.800),
  ('OC-2026-0001', 1, 'CEM-001', 30,  0, 27.500),
  ('OC-2026-0002', 1, 'TUB-004', 30, 12, 18.900);

-- ───────────────────── Kardex histórico (append-only) ───────────────────────

INSERT INTO movimientos_kardex
  (id_mov, tipo, id_oc, num_linea, sku, id_ubicacion, cantidad, saldo_anterior, saldo_posterior, costo_unitario, motivo, registrado_por, registrado_en) VALUES
  ('REC-2026-0001', 'RECEPCION', 'OC-2025-0148', 1, 'CEM-001', 1,  60,  0, 60, 25.900, 'Recepción de compra', 1, '2026-11-24 10:05:00-05'),
  ('REC-2026-0002', 'RECEPCION', 'OC-2025-0151', 1, 'TUB-004', 1,  20,  0, 20, 17.500, 'Recepción de compra', 1, '2026-11-28 09:40:00-05'),
  ('SAL-2026-0001', 'SALIDA',    NULL, NULL, 'CEM-001', 1, -40, 60, 20, NULL, 'Despacho a obra', 1, '2026-12-01 11:20:00-05'),
  ('SAL-2026-0002', 'SALIDA',    NULL, NULL, 'TUB-004', 1, -16, 20,  4, NULL, 'Despacho a obra', 1, '2026-12-01 15:05:00-05'),
  ('SAL-2026-0003', 'SALIDA',    NULL, NULL, 'CEM-001', 1, -12, 20,  8, NULL, 'Despacho a obra', 1, '2026-12-03 09:50:00-05'),
  ('REC-2026-0003', 'RECEPCION', 'OC-2026-0003', 1, 'ACR-002', 1,  50,  0, 50, 32.400, 'Recepción de compra', 1, '2026-12-05 16:20:00-05'),
  ('REC-2026-0004', 'RECEPCION', 'OC-2026-0004', 1, 'ALM-016', 1,  60,  0, 60,  6.800, 'Recepción de compra', 1, '2026-12-06 10:10:00-05'),
  ('SAL-2026-0004', 'SALIDA',    NULL, NULL, 'ACR-002', 1,  -5, 50, 45, NULL, 'Despacho a obra', 1, '2026-12-08 12:35:00-05'),
  ('REC-2026-0005', 'RECEPCION', 'OC-2026-0002', 1, 'TUB-004', 1,  12,  4, 16, 18.900, 'Recepción de compra', 1, '2026-12-14 09:25:00-05');

-- ───────────────────── Revisión física abierta y alertas ────────────────────

INSERT INTO discrepancias
  (id_discrepancia, sku, id_ubicacion, cantidad_logica, cantidad_fisica, cantidad_en_revision, estado, motivo, detectada_por, detectada_en) OVERRIDING SYSTEM VALUE VALUES
  (1, 'TUB-004', 1, 16, 13, 3, 'EN_REVISION', 'Faltante detectado en conteo cíclico', 1, '2026-12-16 17:10:00-05');

INSERT INTO alertas_stock
  (id_alerta, sku, id_ubicacion, umbral, saldo_al_activar, estado, id_mov_activacion, activada_en) OVERRIDING SYSTEM VALUE VALUES
  (1, 'CEM-001', 1, 18, 8, 'ACTIVA', 'SAL-2026-0003', '2026-12-03 09:50:00-05');

-- ───────────────────────── Trazabilidad inicial ─────────────────────────────

INSERT INTO eventos_auditoria
  (tipo, entidad, entidad_id, actor_id, actor_email, actor_rol, resultado, resumen, id_mov, detalle, creado_en)
SELECT
  CASE WHEN m.tipo = 'RECEPCION' THEN 'RECEPCION_CONFIRMADA' ELSE 'SALIDA_REGISTRADA' END,
  'MOVIMIENTO',
  m.id_mov,
  u.id_usuario,
  u.email,
  u.rol,
  'OK',
  CASE WHEN m.tipo = 'RECEPCION'
    THEN format('Recepción %s confirmada: %s u. de %s (saldo %s → %s).', m.id_mov, m.cantidad, m.sku, m.saldo_anterior, m.saldo_posterior)
    ELSE format('Salida %s registrada: %s u. de %s (saldo %s → %s).', m.id_mov, abs(m.cantidad), m.sku, m.saldo_anterior, m.saldo_posterior)
  END,
  m.id_mov,
  jsonb_build_object(
    'tipo', m.tipo, 'sku', m.sku, 'cantidad', m.cantidad,
    'saldoAnterior', m.saldo_anterior, 'saldoPosterior', m.saldo_posterior,
    'idOc', m.id_oc, 'numLinea', m.num_linea, 'costoUnitario', m.costo_unitario, 'motivo', m.motivo
  ),
  m.registrado_en
FROM movimientos_kardex m
JOIN usuarios u ON u.id_usuario = m.registrado_por
ORDER BY m.registrado_en;

INSERT INTO eventos_auditoria
  (tipo, entidad, entidad_id, actor_id, actor_email, actor_rol, resultado, resumen, id_mov, detalle, creado_en)
SELECT
  'ALERTA_ACTIVADA', 'ALERTA', a.id_alerta::text, u.id_usuario, u.email, u.rol, 'OK',
  format('Alerta de stock bajo activada para %s: disponible %s u. (umbral %s u.).', a.sku, a.saldo_al_activar, a.umbral),
  a.id_mov_activacion,
  jsonb_build_object('sku', a.sku, 'umbral', a.umbral, 'disponible', a.saldo_al_activar),
  a.activada_en
FROM alertas_stock a
JOIN usuarios u ON u.id_usuario = 1;

INSERT INTO eventos_auditoria
  (tipo, entidad, entidad_id, actor_id, actor_email, actor_rol, resultado, resumen, id_mov, detalle, creado_en)
SELECT
  'DISCREPANCIA_REGISTRADA', 'DISCREPANCIA', d.id_discrepancia::text, u.id_usuario, u.email, u.rol, 'OK',
  format('Conteo físico de %s con faltante de %s u.: saldo %s u., conteo %s u., %s u. en revisión.',
         d.sku, abs(d.diferencia), d.cantidad_logica, d.cantidad_fisica, d.cantidad_en_revision),
  NULL,
  jsonb_build_object('sku', d.sku, 'cantidadLogica', d.cantidad_logica, 'cantidadFisica', d.cantidad_fisica,
                     'diferencia', d.diferencia, 'cantidadEnRevision', d.cantidad_en_revision, 'motivo', d.motivo),
  d.detectada_en
FROM discrepancias d
JOIN usuarios u ON u.id_usuario = d.detectada_por;

INSERT INTO eventos_auditoria
  (tipo, entidad, entidad_id, actor_id, actor_email, actor_rol, resultado, resumen, id_mov, detalle, creado_en)
SELECT
  'ORDEN_COMPRA_EMITIDA', 'ORDEN_COMPRA', o.id_oc, u.id_usuario, u.email, u.rol, 'OK',
  format('Orden de compra %s emitida a %s.', o.id_oc, p.razon_social),
  NULL,
  jsonb_build_object('idOc', o.id_oc, 'proveedor', p.razon_social, 'estado', o.estado, 'observacion', o.observacion),
  o.emitida_en
FROM ordenes_compra o
JOIN proveedores p ON p.id_proveedor = o.id_proveedor
JOIN usuarios u ON u.id_usuario = o.emitida_por;

-- ─────────────────── Sincronizar secuencias de identidad ────────────────────

SELECT setval(pg_get_serial_sequence('categorias', 'id_categoria'),        (SELECT MAX(id_categoria) FROM categorias));
SELECT setval(pg_get_serial_sequence('unidades_medida', 'id_unidad'),      (SELECT MAX(id_unidad) FROM unidades_medida));
SELECT setval(pg_get_serial_sequence('proveedores', 'id_proveedor'),       (SELECT MAX(id_proveedor) FROM proveedores));
SELECT setval(pg_get_serial_sequence('ubicaciones', 'id_ubicacion'),       (SELECT MAX(id_ubicacion) FROM ubicaciones));
SELECT setval(pg_get_serial_sequence('usuarios', 'id_usuario'),            (SELECT MAX(id_usuario) FROM usuarios));
SELECT setval(pg_get_serial_sequence('productos', 'id_producto'),          (SELECT MAX(id_producto) FROM productos));
SELECT setval(pg_get_serial_sequence('saldos_inventario', 'id_saldo'),     (SELECT MAX(id_saldo) FROM saldos_inventario));
SELECT setval(pg_get_serial_sequence('parametros_reposicion', 'id_parametro'), (SELECT MAX(id_parametro) FROM parametros_reposicion));
SELECT setval(pg_get_serial_sequence('discrepancias', 'id_discrepancia'),  (SELECT MAX(id_discrepancia) FROM discrepancias));
SELECT setval(pg_get_serial_sequence('alertas_stock', 'id_alerta'),        (SELECT MAX(id_alerta) FROM alertas_stock));
SELECT setval(pg_get_serial_sequence('eventos_auditoria', 'id_evento'),    (SELECT MAX(id_evento) FROM eventos_auditoria));
