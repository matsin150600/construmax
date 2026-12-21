-- =============================================================================
-- CONSTRUMAX · Usuarios de prueba (QA) para un entorno real
-- =============================================================================
-- ⚠ Solo para validación manual de roles y flujos. No forma parte del esquema
--   (`supabase/init.sql`) ni debe dejarse activo indefinidamente en producción.
--   Desactívelos al terminar las pruebas (ver el final del archivo).
--
-- Requiere que el esquema ya exista (`supabase/init.sql` o `init-demo.sql`).
-- Es idempotente: si el correo ya existe, actualiza nombre, rol, clave y lo
-- reactiva. No toca otros usuarios ni datos operativos.
--
-- Credenciales de prueba (contraseñas en texto plano solo para QA):
--   qa.almacen@construmax.pe / QaAlmacen#2026   (ALMACEN)
--   qa.compras@construmax.pe / QaCompras#2026   (COMPRAS)
--   qa.ventas@construmax.pe  / QaVentas#2026    (VENTAS)
--   qa.admin@construmax.pe   / QaAdmin#2026     (ADMIN)
--
-- Los hashes usan el formato del API (`scrypt$<salHex>$<claveHex>` con
-- scrypt N=16384, r=8, p=1, keylen=64). Se pueden pegar en el SQL Editor de
-- Supabase tal cual.
-- =============================================================================

INSERT INTO usuarios (email, nombre, rol, password_hash, activo) VALUES
  ('qa.almacen@construmax.pe', 'QA Almacén', 'ALMACEN',
   'scrypt$8543b802508e9f30e8e8b9277a1cb45a$7b80ff1264084debf330c5215925db42506ad33199e20573b7610d027935220b2c2ad436933a7a172f91ef82bd08cb8517d700503757fd35cb9c7d911274bd51',
   TRUE),
  ('qa.compras@construmax.pe', 'QA Compras', 'COMPRAS',
   'scrypt$32a8e8d79b720ae3855390dfa76e1bd6$130bd332731d7cafb8ee2638ea754226fa71966c32cf6d0bffdfbd65aa0d1097bafeaec6c0df61c8511276eeb2be824f0b89ba71b9186c3f4750bdd9b9a81986',
   TRUE),
  ('qa.ventas@construmax.pe', 'QA Ventas', 'VENTAS',
   'scrypt$6c20dd76f3e571f32d86b801918a1559$88e0890a7391d9fde29d6bac80b3d5943566c44a401d6622c3078b479b35ce1fb6506e808907482aae29cfb2fa18a36953cc99fe831a6c92155495d636e19f07',
   TRUE),
  ('qa.admin@construmax.pe', 'QA Admin', 'ADMIN',
   'scrypt$1262310ffdfcd1fdcbd6a1ed9d8a81ed$c93d45c42e7f1f5ac11abc1193261640021974726b8358b1919a1c88bf7aea43376496860af30e279ae0f992817064340944b2c6626336ab973ced919ac5307b',
   TRUE)
ON CONFLICT (email) DO UPDATE SET
  nombre        = EXCLUDED.nombre,
  rol           = EXCLUDED.rol,
  password_hash = EXCLUDED.password_hash,
  activo        = TRUE;

-- Verificación de los usuarios QA creados:
SELECT id_usuario, email, nombre, rol, activo
FROM usuarios
WHERE email LIKE 'qa.%@construmax.pe'
ORDER BY id_usuario;

-- ─────────────────────────── Limpieza (ejecutar al terminar) ────────────────
-- Se recomienda desactivar en lugar de borrar: si los usuarios QA ya emitieron
-- órdenes o registraron movimientos, las claves foráneas impiden borrarlos.
--
-- UPDATE usuarios SET activo = FALSE
-- WHERE email IN (
--   'qa.almacen@construmax.pe',
--   'qa.compras@construmax.pe',
--   'qa.ventas@construmax.pe',
--   'qa.admin@construmax.pe'
-- );
