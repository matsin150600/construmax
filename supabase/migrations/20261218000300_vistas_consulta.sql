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
