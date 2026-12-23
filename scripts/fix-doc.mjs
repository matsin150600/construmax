import fs from 'node:fs';
let s = fs.readFileSync('docs/API.md','utf8');
const old = ## 3. �"rdenes de compra y proveedores

| MǸtodo | Ruta | Autenticaci��n | Rol | Descripci��n |
| --- | --- | --- | --- | --- |
| POST | \/api/ordenes-compra\ | sesi��n | COMPRAS, ADMIN | Emite una orden en estado \EMITIDA\. Body: \{ "idMov"?: "OC-2026-0007", "idProveedor": 1, "observacion"?: "�?�", "lineas": [{ "sku": "CEM-001", "cantidad": 25, "precioUnitario": 28.5 }] }\. Al menos una l��nea, mǭximo 30 l��neas; el mismo SKU no puede repetirse en la orden. |
| GET | \/api/proveedores\ | sesi��n | COMPRAS, ADMIN | Lista proveedores. |;
if(!s.includes(old)){
  // try simpler marker
  const marker = "| GET | /api/proveedores | sesi��n | COMPRAS, ADMIN | Lista proveedores. |";
  if(!s.includes(marker)) { console.log('NOT FOUND'); process.exit(2); }
  s = s.replace(marker, marker + "\n| POST | /api/proveedores | sesión | COMPRAS, ADMIN | Crea proveedor (RUC único). Body: { ruc, razonSocial, contacto?, telefono?, email?, plazoEntregaDias?, loteMinimo?, condiciones?, activo? }. |\n| PUT | /api/proveedores/:id | sesión | COMPRAS, ADMIN | Actualiza proveedor (activación/desactivación lógica). |");
} else {
  s = s.replace(old, old.replace('| GET | /api/proveedores | sesi��n | COMPRAS, ADMIN | Lista proveedores. |', | GET | \/api/proveedores\ | sesión | COMPRAS, ADMIN | Lista proveedores (detalle). |
| POST | \/api/proveedores\ | sesión | COMPRAS, ADMIN | Crea proveedor (RUC único). Body: \{ ruc, razonSocial, contacto?, telefono?, email?, plazoEntregaDias?, loteMinimo?, condiciones?, activo? }\. |
| PUT | \/api/proveedores/:id\ | sesión | COMPRAS, ADMIN | Actualiza proveedor (activación/desactivación lógica, datos comerciales). |));
}
const extra = 

## 3.1 Catálogos maestros

| Método | Ruta | Autenticación | Rol | Descripción |
| --- | --- | --- | --- | --- |
| GET | \/api/categorias\ | sesión | autenticado | Lista categorías. |
| POST | \/api/categorias\ | sesión | COMPRAS, ADMIN | Crea categoría. |
| PUT | \/api/categorias/:id\ | sesión | COMPRAS, ADMIN | Actualiza categoría. |
| GET | \/api/productos\ | sesión | autenticado | Lista productos (SKU, categoría, unidad, factor de conversión, estado). |
| POST | \/api/productos\ | sesión | COMPRAS, ADMIN | Crea producto. SKU duplicado -> \409\. |
| PUT | \/api/productos/:id\ | sesión | COMPRAS, ADMIN | Actualiza producto / desactivación lógica. |
| GET | \/api/unidades\ | sesión | autenticado | Lista unidades de medida. |
| GET | \/api/ubicaciones\ | sesión | autenticado | Lista ubicaciones/almacenes. |
| POST | \/api/ubicaciones\ | sesión | ADMIN | Crea ubicación. |
| PUT | \/api/ubicaciones/:id\ | sesión | ADMIN | Actualiza/activa-desactiva ubicación. |

## 3.2 Administración de usuarios (solo Administrador)

| Método | Ruta | Autenticación | Rol | Descripción |
| --- | --- | --- | --- | --- |
| GET | \/api/admin/usuarios\ | sesión | ADMIN | Lista usuarios (sin exponer hash de contraseña). |
| POST | \/api/admin/usuarios\ | sesión | ADMIN | Crea usuario. Body: \{ email, nombre, rol, password, debeCambiarPassword? }\. |
| PUT | \/api/admin/usuarios/:id\ | sesión | ADMIN | Edita usuario: datos, rol, activar/desactivar, bloquear/desbloquear, forzar cambio de contraseña, rotar contraseña (\passwordNueva\). |

Reglas: no hay borrado destructivo; no se permite auto-desactivación, autobloqueo ni autocambio de rol; el sistema no permite quedar sin al menos un \ADMIN\ activo. Los cambios se registran en auditoría.
;
if(!s.includes('## 3.1 Catálogos maestros')){
  s = s.replace('## 4. Recepciones y salidas (escrituras idempotentes)', extra + '## 4. Recepciones y salidas (escrituras idempotentes)');
}
fs.writeFileSync('docs/API.md', s);
console.log('ok');
