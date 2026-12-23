-- =============================================================================
-- CONSTRUMAX - Script consolidado
-- Generado a partir de supabase/migrations.
-- Ejecute este archivo en el SQL editor de Supabase.
-- =============================================================================

-- SOLO ESQUEMA (migraciones 0001-0004). No contiene datos de demostracion.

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
