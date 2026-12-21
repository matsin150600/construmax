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
