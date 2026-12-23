-- =============================================================================
-- CONSTRUMAX - Datos iniciales para base real (idempotente)
-- =============================================================================
-- Este script es INDEPENDIENTE de la semilla de demostración.
-- Puede ejecutarse varias veces sin duplicar registros (usa ON CONFLICT).
--
-- Contenido:
-- - Categorías, unidades de medida y ubicación/almacén principal
-- - Proveedores reales de arranque
-- - Productos/SKU iniciales
-- - Saldos iniciales (0) y parámetros de reposición base
-- - Usuario administrador inicial
--
-- Usuario administrador inicial:
--   Correo: admin@construmax.local
--   Contraseña temporal: Cambiar#2026
--   Debe cambiar la contraseña al primer acceso administrativo.
-- (La contraseña está almacenada como hash scrypt; no se guarda en texto plano).
-- =============================================================================

-- Categorías
INSERT INTO categorias (nombre, descripcion) VALUES
  ('Cemento y aglomerantes', 'Cementos, morteros y aglomerantes para obra'),
  ('Acero y fierro', 'Barras, mallas y perfiles de acero'),
  ('Tuberías y accesorios', 'Tuberías, conexiones y válvulas'),
  ('Agregados', 'Arena, piedra y agregados'),
  ('Pinturas y acabados', 'Pinturas, selladores y acabados')
ON CONFLICT (nombre) DO UPDATE SET descripcion = EXCLUDED.descripcion;

-- Unidades de medida
INSERT INTO unidades_medida (codigo, nombre) VALUES
  ('BOL', 'Bolsa'),
  ('UND', 'Unidad'),
  ('M', 'Metro'),
  ('KG', 'Kilogramo'),
  ('M3', 'Metro cúbico'),
  ('GLN', 'Galón')
ON CONFLICT (codigo) DO UPDATE SET nombre = EXCLUDED.nombre;

-- Ubicación / almacén principal
INSERT INTO ubicaciones (codigo, nombre, tipo, activo) VALUES
  ('ALM-PRINCIPAL', 'Almacén principal', 'BODEGA', TRUE)
ON CONFLICT (codigo) DO UPDATE SET nombre = EXCLUDED.nombre, tipo = EXCLUDED.tipo, activo = EXCLUDED.activo;

-- Proveedores
INSERT INTO proveedores (ruc, razon_social, contacto, telefono, email, plazo_entrega_dias, lote_minimo, condiciones, activo)
VALUES
  ('20100000001', 'Distribuidora Industrial del Norte S.A.C.', 'Mesa comercial', '01-555-0001', 'ventas@dinorte.pe', 3, 10, 'Pago a 30 días. Entrega en almacén.', TRUE),
  ('20100000002', 'Aceros y Materiales Pacífico S.R.L.', 'Ventas', '01-555-0002', 'ventas@aceros-pacifico.pe', 5, 20, 'Contado/transferencia. Entrega coordinada.', TRUE),
  ('20100000003', 'Suministros Técnicos Andinos E.I.R.L.', 'Atención comercial', '01-555-0003', 'contacto@standinos.pe', 2, 5, 'Pago a 15 días.', TRUE)
ON CONFLICT (ruc) DO UPDATE SET
  razon_social = EXCLUDED.razon_social,
  contacto = EXCLUDED.contacto,
  telefono = EXCLUDED.telefono,
  email = EXCLUDED.email,
  plazo_entrega_dias = EXCLUDED.plazo_entrega_dias,
  lote_minimo = EXCLUDED.lote_minimo,
  condiciones = EXCLUDED.condiciones,
  activo = EXCLUDED.activo;

-- Productos
INSERT INTO productos (sku, nombre, id_categoria, id_unidad, factor_conversion, activo)
SELECT v.sku, v.nombre, c.id_categoria, u.id_unidad, v.factor_conversion, TRUE
FROM (VALUES
  ('CEM-001', 'Cemento Portland Tipo I 42.5 kg', 'Cemento y aglomerantes', 'BOL', 1::numeric),
  ('FIE-003', 'Fierro corrugado 1/2" x 9 m', 'Acero y fierro', 'UND', 1::numeric),
  ('TUB-010', 'Tubería PVC SAP 4"', 'Tuberías y accesorios', 'UND', 1::numeric),
  ('ARE-001', 'Arena gruesa m3', 'Agregados', 'M3', 1::numeric),
  ('PIN-001', 'Pintura látex blanco', 'Pinturas y acabados', 'GLN', 1::numeric)
) AS v(sku, nombre, categoria, unidad_codigo, factor_conversion)
JOIN categorias c ON c.nombre = v.categoria
JOIN unidades_medida u ON u.codigo = v.unidad_codigo
ON CONFLICT (sku) DO UPDATE SET
  nombre = EXCLUDED.nombre,
  id_categoria = EXCLUDED.id_categoria,
  id_unidad = EXCLUDED.id_unidad,
  factor_conversion = EXCLUDED.factor_conversion,
  activo = EXCLUDED.activo;

-- Saldos iniciales (0) por producto en almacén principal
INSERT INTO saldos_inventario (sku, id_ubicacion, saldo_logico, en_revision, reservado, actualizado_en)
SELECT p.sku, ub.id_ubicacion, 0, 0, 0, now()
FROM productos p
JOIN ubicaciones ub ON ub.codigo = 'ALM-PRINCIPAL'
WHERE p.sku IN ('CEM-001','FIE-003','TUB-010','ARE-001','PIN-001')
ON CONFLICT (sku, id_ubicacion) DO NOTHING;

-- Parámetros de reposición base (ajustar según operación real)
INSERT INTO parametros_reposicion (sku, id_ubicacion, demanda_diaria, plazo_entrega_dias, stock_seguridad, cobertura_adicional_dias, umbral_critico, lote_minimo, multiplo, actualizado_en)
SELECT v.sku, ub.id_ubicacion, v.demanda_diaria, v.plazo_entrega_dias, v.stock_seguridad, v.cobertura_adicional_dias, v.umbral_critico, v.lote_minimo, v.multiplo, now()
FROM (VALUES
  ('CEM-001', 10.000, 3.000, 20.000, 2.000, 15.000, 10.000, 5.000),
  ('FIE-003',  2.000, 5.000, 10.000, 2.000,  8.000, 10.000, 1.000),
  ('TUB-010',  1.000, 2.000,  5.000, 1.000,  4.000,  5.000, 1.000),
  ('ARE-001',  0.500, 2.000,  1.000, 1.000,  1.000,  1.000, 0.500),
  ('PIN-001',  0.500, 3.000,  2.000, 1.000,  2.000,  1.000, 1.000)
) AS v(sku, demanda_diaria, plazo_entrega_dias, stock_seguridad, cobertura_adicional_dias, umbral_critico, lote_minimo, multiplo)
JOIN ubicaciones ub ON ub.codigo = 'ALM-PRINCIPAL'
ON CONFLICT (sku, id_ubicacion) DO UPDATE SET
  demanda_diaria = EXCLUDED.demanda_diaria,
  plazo_entrega_dias = EXCLUDED.plazo_entrega_dias,
  stock_seguridad = EXCLUDED.stock_seguridad,
  cobertura_adicional_dias = EXCLUDED.cobertura_adicional_dias,
  umbral_critico = EXCLUDED.umbral_critico,
  lote_minimo = EXCLUDED.lote_minimo,
  multiplo = EXCLUDED.multiplo,
  actualizado_en = now();

-- Usuario administrador inicial (idempotente por email)
INSERT INTO usuarios (email, nombre, rol, password_hash, activo, bloqueado, debe_cambiar_password, actualizado_en)
VALUES (
  'admin@construmax.local',
  'Administrador inicial',
  'ADMIN',
  'scrypt$27945acfe41acb7865e94fab5bcc54b8$b6a632442d97bc0cea3d8c0b24f2676b3f8ae022dfae8d41854542204f36cd98bf9f95d0445ea4beafc25f19a01c38ca85503240468a0341e40ef83974432efc',
  TRUE,
  FALSE,
  TRUE,
  now()
)
ON CONFLICT (email) DO UPDATE SET
  nombre = EXCLUDED.nombre,
  rol = EXCLUDED.rol,
  activo = TRUE,
  bloqueado = FALSE,
  -- No se sobreescribe password_hash para no pisar una credencial ya gestionada.
  debe_cambiar_password = usuarios.debe_cambiar_password,
  actualizado_en = now();
