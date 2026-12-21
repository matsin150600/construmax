-- =============================================================================
-- CONSTRUMAX · Datos operativos mínimos de prueba (QA)
-- =============================================================================
-- ⚠ Solo para probar la aplicación en un entorno real después de aplicar
--   `supabase/init.sql` (que no carga datos de demostración). No aplicar en
--   producción con datos reales.
--
-- Crea un catálogo mínimo e identificable (prefijo QA):
--   · Categoría "Pruebas QA", unidad UNID y almacén QA-01.
--   · Proveedor de Pruebas S.A.C. (RUC 20999999991).
--   · Producto QA-001 con stock inicial 100 y parámetros completos
--     (para probar reposición y simulador).
--   · Producto QA-002 con stock inicial 20 y sin parámetros
--     (para probar el estado DATOS_INCOMPLETOS sin estimación).
--
-- Requiere haber ejecutado antes `supabase/usuarios-prueba.sql` para que
-- `actualizado_por` apunte al usuario QA de COMPRAS (si no existe, queda NULL).
-- Es idempotente con ON CONFLICT DO NOTHING: no pisa datos ya creados.
-- =============================================================================

INSERT INTO categorias (nombre, descripcion)
VALUES ('Pruebas QA', 'Categoría para datos de prueba (QA)')
ON CONFLICT (nombre) DO NOTHING;

INSERT INTO unidades_medida (codigo, nombre)
VALUES ('UNID', 'Unidad')
ON CONFLICT (codigo) DO NOTHING;

INSERT INTO ubicaciones (codigo, nombre, tipo)
VALUES ('QA-01', 'Almacén de Pruebas', 'BODEGA')
ON CONFLICT (codigo) DO NOTHING;

INSERT INTO proveedores (ruc, razon_social, contacto, telefono, email)
VALUES ('20999999991', 'Proveedor de Pruebas S.A.C.', 'Contacto QA', '+51 1 555 9999', 'qa@proveedor.prueba')
ON CONFLICT (ruc) DO NOTHING;

INSERT INTO productos (sku, nombre, id_categoria, id_unidad)
SELECT 'QA-001', 'Producto de prueba QA (saco 25 kg)', c.id_categoria, u.id_unidad
FROM categorias c, unidades_medida u
WHERE c.nombre = 'Pruebas QA' AND u.codigo = 'UNID'
ON CONFLICT (sku) DO NOTHING;

INSERT INTO productos (sku, nombre, id_categoria, id_unidad)
SELECT 'QA-002', 'Producto de prueba QA sin parámetros', c.id_categoria, u.id_unidad
FROM categorias c, unidades_medida u
WHERE c.nombre = 'Pruebas QA' AND u.codigo = 'UNID'
ON CONFLICT (sku) DO NOTHING;

INSERT INTO saldos_inventario (sku, id_ubicacion, saldo_logico, en_revision, reservado)
SELECT 'QA-001', ub.id_ubicacion, 100, 0, 0
FROM ubicaciones ub
WHERE ub.codigo = 'QA-01'
ON CONFLICT (sku, id_ubicacion) DO NOTHING;

INSERT INTO saldos_inventario (sku, id_ubicacion, saldo_logico, en_revision, reservado)
SELECT 'QA-002', ub.id_ubicacion, 20, 0, 0
FROM ubicaciones ub
WHERE ub.codigo = 'QA-01'
ON CONFLICT (sku, id_ubicacion) DO NOTHING;

INSERT INTO parametros_reposicion
  (sku, id_ubicacion, demanda_diaria, plazo_entrega_dias, stock_seguridad,
   cobertura_adicional_dias, umbral_critico, lote_minimo, multiplo, actualizado_por)
SELECT
  'QA-001', ub.id_ubicacion, 5, 7, 10, 5, 15, 10, 10,
  (SELECT id_usuario FROM usuarios WHERE email = 'qa.compras@construmax.pe' LIMIT 1)
FROM ubicaciones ub
WHERE ub.codigo = 'QA-01'
ON CONFLICT (sku, id_ubicacion) DO NOTHING;

-- Verificación de los datos QA creados:
SELECT p.sku, p.nombre, s.saldo_logico, s.disponible_venta,
       pr.demanda_diaria, pr.plazo_entrega_dias
FROM productos p
JOIN saldos_inventario s ON s.sku = p.sku
JOIN ubicaciones ub ON ub.id_ubicacion = s.id_ubicacion
LEFT JOIN parametros_reposicion pr
  ON pr.sku = p.sku AND pr.id_ubicacion = s.id_ubicacion
WHERE p.sku IN ('QA-001', 'QA-002')
ORDER BY p.sku;

-- ─────────────────────────── Limpieza (ejecutar al terminar) ────────────────
-- Si desea eliminar los datos QA (solo si no tienen movimientos asociados):
--
-- DELETE FROM parametros_reposicion WHERE sku IN ('QA-001', 'QA-002');
-- DELETE FROM saldos_inventario WHERE sku IN ('QA-001', 'QA-002');
-- DELETE FROM productos WHERE sku IN ('QA-001', 'QA-002');
-- DELETE FROM proveedores WHERE ruc = '20999999991';
-- DELETE FROM ubicaciones WHERE codigo = 'QA-01';
-- DELETE FROM categorias WHERE nombre = 'Pruebas QA';
-- DELETE FROM unidades_medida WHERE codigo = 'UNID' AND NOT EXISTS (
--   SELECT 1 FROM productos WHERE id_unidad = unidades_medida.id_unidad
-- );
