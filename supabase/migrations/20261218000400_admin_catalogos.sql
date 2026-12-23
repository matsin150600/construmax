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
