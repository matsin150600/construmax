# Contrato de la API CONSTRUMAX

La API (`apps/api`) expone las rutas de datos bajo el prefijo `/api` y
también dos sondas de salud en la raíz: `GET /healthz` (sin verificar la
base de datos) y `GET /readyz` (verifica la base de datos). Excepciones a
la autenticación: `/healthz`, `/readyz`, `GET /api/salud` (verifica la
base de datos) y `POST /api/auth/login`. Todas las demás rutas de datos
requieren un token de sesión en la cabecera:

```
Authorization: Bearer <token>
```

El token se obtiene en `POST /api/auth/login` con las credenciales del
usuario. El login está limitado a 30 intentos cada 15 minutos (HTTP 429
`DEMASIADOS_INTENTOS`). El resto de errores usa el contrato:

```json
{ "error": { "codigo": "...", "mensaje": "...", "detalles": { } } }
```

Respuestas de éxito son `200` (o `201` para creaciones) con el cuerpo del
recurso; en las escrituras de recepción/salida la respuesta incluye el
movimiento registrado (ver `MovimientoResultado` en `@construmax/domain`).

Cualquier ruta inexistente devuelve `404 RUTA_NO_ENCONTRADA`.

## 1. Salud y sesión

| Método | Ruta | Autenticación | Descripción |
| --- | --- | --- | --- |
| GET | `/healthz` | pública | Estado básico de la API (no depende de BD). |
| GET | `/readyz` | pública | Estado de la base de datos (`200` si conectada, `503` si no). |
| GET | `/api/salud` | pública | Comprueba la base de datos (igual que `/readyz`): `200` si conectada, `503` si no. |
| POST | `/api/auth/login` | pública | Inicia sesión; rate limit 30/15 min. Body: `{ "email": "…", "password": "…" }`. Devuelve `{ token, expiraEn, usuario }`. |
| GET | `/api/auth/me` | sesión | Devuelve `{ usuario }`. |

Sondas de salud: `/healthz` responde `200` con
`{ "estado": "ok", "servicio": "construmax-api", "hora": "…" }`.
`/readyz` responde `200` con
`{ "estado": "listo", "baseDatos": "conectada", "hora": "…" }` o
`503` con `estado: "no_listo"` si la base de datos no responde.
`/api/salud` responde `200` con `estado: "ok"` o `503` con
`estado: "degradado"` según la conexión a la base de datos.

## 2. Existencias y consulta

| Método | Ruta | Autenticación | Parámetros/query | Descripción |
| --- | --- | --- | --- | --- |
| GET | `/api/existencias` | sesión | `q` (texto, opcional) | Productos con saldo lógico, en revisión física, disponible para venta, reservado, en tránsito, umbral crítico y bandera de alerta. |
| GET | `/api/ordenes-compra` | sesión | — | Todas las órdenes con sus líneas y avance de recepción. |
| GET | `/api/movimientos` | sesión | `limite` (default 100), `sku`, `tipo` (`RECEPCION`, `SALIDA`, `AJUSTE_POSITIVO`, `AJUSTE_NEGATIVO`) | Kardex (append-only). |
| GET | `/api/movimientos/:idMov` | sesión | — | Recupera una operación por su identificador (usar tras pérdida de respuesta). Devuelve el resultado histórico guardado en `movimientos_resultados`; los movimientos legacy sin snapshot se calculan con el estado vigente. |
| POST | `/api/asistente/consulta` | sesión | — | `{ "pregunta": "…" }`. Responde solo con datos registrados. Si la capa de IA opcional está configurada y la consulta es de tipo `CONSULTA`, la respuesta puede incluir `origen: "IA"`; ante error/timeout/JSON inválido devuelve el texto determinista. |

## 3. Órdenes de compra y proveedores

| Método | Ruta | Autenticación | Rol | Descripción |
| --- | --- | --- | --- | --- |
| POST | `/api/ordenes-compra` | sesión | COMPRAS, ADMIN | Emite una orden en estado `EMITIDA`. Body: `{ "idMov"?: "OC-2026-0007", "idProveedor": 1, "observacion"?: "…", "lineas": [{ "sku": "CEM-001", "cantidad": 25, "precioUnitario": 28.5 }] }`. Al menos una línea, máximo 30 líneas; el mismo SKU no puede repetirse en la orden. |
| GET | `/api/proveedores` | sesión | COMPRAS, ADMIN | Lista proveedores (detalle). |
| POST | `/api/proveedores` | sesión | COMPRAS, ADMIN | Crea proveedor (RUC único). |
| PUT | `/api/proveedores/:id` | sesión | COMPRAS, ADMIN | Actualiza proveedor (activación/desactivación lógica y datos comerciales). |

La emisión de OC es idempotente cuando se envía `idMov` (ver 4.5). La orden
devuelta incluye `idMovOrigen` (el `idMov` usado, o `null` si no se envió).

## 3.1 Catálogos maestros

| Método | Ruta | Autenticación | Rol | Descripción |
| --- | --- | --- | --- | --- |
| GET | `/api/categorias` | sesión | autenticado | Lista categorías. |
| POST | `/api/categorias` | sesión | COMPRAS, ADMIN | Crea categoría. |
| PUT | `/api/categorias/:id` | sesión | COMPRAS, ADMIN | Actualiza categoría. |
| GET | `/api/productos` | sesión | autenticado | Lista productos (SKU, categoría, unidad, factor de conversión, estado). |
| POST | `/api/productos` | sesión | COMPRAS, ADMIN | Crea producto. SKU duplicado -> `409`. |
| PUT | `/api/productos/:id` | sesión | COMPRAS, ADMIN | Actualiza producto / desactivación lógica. |
| GET | `/api/unidades` | sesión | autenticado | Lista unidades de medida. |
| GET | `/api/ubicaciones` | sesión | autenticado | Lista ubicaciones/almacenes. |
| POST | `/api/ubicaciones` | sesión | ADMIN | Crea ubicación. |
| PUT | `/api/ubicaciones/:id` | sesión | ADMIN | Actualiza/activa-desactiva ubicación. |

## 3.2 Administración de usuarios (solo Administrador)

| Método | Ruta | Autenticación | Rol | Descripción |
| --- | --- | --- | --- | --- |
| GET | `/api/admin/usuarios` | sesión | ADMIN | Lista usuarios (sin exponer hash de contraseña). |
| POST | `/api/admin/usuarios` | sesión | ADMIN | Crea usuario. Body: `{ email, nombre, rol, password, debeCambiarPassword? }`. |
| PUT | `/api/admin/usuarios/:id` | sesión | ADMIN | Edita usuario: datos, rol, activar/desactivar, bloquear/desbloquear, forzar cambio de contraseña, rotar contraseña (`passwordNueva`). |

Reglas: no hay borrado destructivo; no se permite auto-desactivación, autobloqueo ni autocambio de rol; el sistema no permite quedar sin al menos un `ADMIN` activo. Los cambios se registran en auditoría.

## 4. Recepciones y salidas (escrituras idempotentes)

### 4.1 `POST /api/recepciones`

Body (DTO validado):

```json
{
  "idMov": "REC-20261218-R6MQDA",
  "idOc": "OC-2026-0001",
  "numLinea": 1,
  "cantidad": 10,
  "observacion": "Entrega parcial en dos vehículos"
}
```

- El `idMov` es el identificador general del movimiento (los ejemplos usan el prefijo `REC-…`); `idOc` el formato `OC-AAAA-NNNN`.
- La operación se ejecuta en una transacción ACID con bloqueo
  `SELECT … FOR UPDATE` sobre la cabecera de la OC, la línea de la orden y
  el saldo de la ubicación.
- Reglas: `0 < cantidad <= pendiente de la línea`; la cantidad admite como
  máximo 3 decimales. Si `cantidad > pendiente` → `422 CANTIDAD_EXCEDE_PENDIENTE`; si `cantidad <= 0` → `422 CANTIDAD_INVALIDA`.
- Actualiza el saldo lógico y la cantidad recibida/pendiente de la línea
  **antes** de evaluar alertas de stock; el estado de la orden avanza
  `EMITIDA → PARCIAL → CERRADA` y las alertas se resuelven/activan
  según el disponible para venta.
- La respuesta es el movimiento registrado (`MovimientoResultado`), con
  `idMov`, `tipo: "RECEPCION"`, `cantidad`, `saldoAnterior`, `saldoPosterior`,
  `disponibleVenta`, `estadoOrdenCompra`, `pendienteLinea`, `pendienteOrden`,
  `alertasResueltas`, `alertasActivadas`, `registradoEn`.
- Precio histórico: se conserva el `precio_unitario` de la línea como costo.

### 4.2 Idempotencia de recepción

Si se reenvía el mismo `idMov` **con el mismo payload** (`RECEPCION`,
`idOc`, `numLinea`, `cantidad` iguales), la API responde `200` con la
cabecera `Idempotent-Replay: true` y el cuerpo incluye `replay: true`; no se
crea un movimiento nuevo y se devuelve el resultado histórico del snapshot
original. Si el mismo `idMov` se usa con otro payload, se responde
`409 ID_MOVIMIENTO_CONFLICTO`.

### 4.3 `POST /api/salidas`

Body:

```json
{ "idMov": "SAL-20261218-TDVG65", "sku": "TUB-004", "cantidad": 4, "motivo": "Despacho a obra" }
```

- Solo se descuenta el **disponible para venta** (saldo lógico menos
  unidades en revisión física).
- Si `cantidad > disponible para venta`, la operación se rechaza con
  `422 STOCK_INSUFICIENTE` y detalle `{ "sku", "cantidadSolicitada", "disponibleVenta" }`.
- Idempotencia análoga: mismo `idMov` + mismo (`sku`, `abs(cantidad)`)
  → `200` con `Idempotent-Replay: true` y `replay: true`; distinto →
  `409 ID_MOVIMIENTO_CONFLICTO`.

### 4.4 Recuperación tras pérdida de respuesta

Con el `idMov` de una recepción o salida ya enviada:

```
GET /api/movimientos/REC-20261218-R6MQDA
```

devuelve el movimiento registrado (`recuperado: true`) sin volver a
ejecutar la operación. Si el movimiento tiene snapshot en
`movimientos_resultados`, devuelve exactamente el resultado original
(saldos, disponible, estado/pendientes de la OC y alertas de ese momento).

### 4.5 Idempotencia de emisión de órdenes de compra

`POST /api/ordenes-compra` acepta `idMov` opcional:

- Primera emisión con un `idMov` nuevo → `201` con la orden creada
  (`idMovOrigen` igual al `idMov` normalizado).
- Reintento con el mismo `idMov` y el mismo contenido (proveedor,
  observación y líneas: SKU, cantidad y precio en el mismo orden) → `200` con
  la cabecera `Idempotent-Replay: true`, `replay: true` y la orden original;
  no se crea otra orden, no se consume correlativo y no se duplica la
  auditoría de emisión.
- Mismo `idMov` con contenido distinto → `409 ID_MOVIMIENTO_CONFLICTO` con
  detalle `{ idMov, idOc }`.
- Sin `idMov` cada petición crea una orden nueva con `idMovOrigen: null`.
- La emisión usa un lock de asesoría por `idMov` y la restricción única
  `uq_oc_id_mov_origen`, por lo que peticiones concurrentes con el mismo
  identificador producen una única orden (`201`) y replays (`200`).

## 5. Conteos y revisiones físicas

| Método | Ruta | Autenticación | Rol | Descripción |
| --- | --- | --- | --- | --- |
| POST | `/api/conteos` | sesión | ALMACEN, ADMIN | Body: `{ "sku": "TUB-004", "cantidadFisica": 13, "observacion"?: "…" }`. Si el conteo coincide con el saldo → `422 SIN_DIFERENCIA`; si difieren, se abre una discrepancia en revisión física (las unidades faltantes pasan a en revisión física; el sobrante no). |
| GET | `/api/auditoria/discrepancias` | sesión | ADMIN | Lista discrepancias. |
| POST | `/api/auditoria/discrepancias/:id/resolver` | sesión | ADMIN | Body: `{ "decision": "AJUSTAR" o "MANTENER", "observacion": "…" }` (observación de 5 a 500 caracteres). |

- `AJUSTAR`: crea un ajuste en el kardex (`AJU-<UUID en mayúsculas>`) por
  la diferencia respecto al saldo lógico, aplica el saldo resultante y
  libera las unidades en revisión.
- `MANTENER`: no modifica el saldo; solo libera la revisión.
- Resolver una revisión ya resuelta → `409 REVISION_YA_RESUELTA`.
- Si ya existe una revisión en curso para el mismo producto en la misma
  ubicación, el conteo se rechaza con `409 REVISION_ABIERTA`.

## 6. Reposición

| Método | Ruta | Autenticación | Rol | Descripción |
| --- | --- | --- | --- | --- |
| GET | `/api/reposicion` | sesión | cualquier rol | Lista productos con su posición, parámetros y cálculo. Orden: productos que requieren compra (los CRITICA antes que los ALTA), luego los que tienen datos incompletos, luego los que no requieren compra. |
| POST | `/api/reposicion/calcular` | sesión | cualquier rol | Simula con `{ "disponibleVenta", "enTransito", "reservado", "demandaDiaria"?, "plazoEntregaDias"?, "stockSeguridad"?, "coberturaAdicionalDias"?, "umbralCritico"?, "loteMinimo"?, "multiplo"? }`. Parámetros ausentes, nulos o inválidos = dato faltante (los campos `demandaDiaria`, `plazoEntregaDias` y `multiplo` deben ser mayores que cero; los demás no negativos). |
| PUT | `/api/reposicion/parametros/:sku` | sesión | COMPRAS, ADMIN | Guarda parámetros del producto en la ubicación principal; todos los campos obligatorios y válidos. |

Fórmulas (mismas que en `@construmax/domain`):

```
P     = disponible para venta + en tránsito - reservado
s     = demanda diaria * plazo de entrega + stock de seguridad
S     = s + demanda diaria * cobertura adicional
```

- Si P > s → `NO_REQUIERE_COMPRA`, cantidad 0, prioridad `NINGUNA`.
- Si P <= s → brecha = max(0, S - P); cantidad = ceil(max(brecha, loteMinimo) / múltiplo) * múltiplo; prioridad `CRITICA` si P <= umbral crítico, si no `ALTA`.
- Si falta algún parámetro (o la posición es inválida) → estado `DATOS_INCOMPLETOS` con la lista de campos faltantes (`faltantes`: [{ campo, etiqueta }]) y mensaje; no se estima nada. `DATOS_INCOMPLETOS` es el equivalente conceptual a `PENDIENTE_DATO` en la nomenclatura del mockup; el estado funcional no se renombra.

## 7. Auditoría (ADMIN / AUDITORIA)

| Método | Ruta | Descripción |
| --- | --- | --- |
| GET | `/api/auditoria/discrepancias` | Lista discrepancias (estado EN_REVISION / RESUELTA). (ADMIN/AUDITORIA) |
| POST | `/api/auditoria/discrepancias/:id/resolver` | Resuelve discrepancia (`AJUSTAR`/`MANTENER`, observación obligatoria). (solo ADMIN) |
| GET | `/api/auditoria/eventos` | Eventos de auditoría (filtros opcionales `limite`, `resultado`, `tipo`). (ADMIN/AUDITORIA) |
| GET | `/api/auditoria/ajustes` | Ajustes auditados (vía movimientos de tipo AJUSTE_*). (ADMIN/AUDITORIA) |

Cada operación válida o rechazada (inicio de sesión, recepción, salida, orden
de compra, conteo/revisión de discrepancia, parámetros de reposición, alertas
de stock, y rechazos por DTO/RBAC o acceso denegado) queda registrada en
el evento de auditoría. Los tipos de evento incluyen: `INICIO_SESION`,
`RECEPCION_CONFIRMADA`, `RECEPCION_REPLAY`, `RECEPCION_RECHAZADA`,
`SALIDA_REGISTRADA`, `SALIDA_REPLAY`, `SALIDA_RECHAZADA`,
`ORDEN_COMPRA_EMITIDA`, `DISCREPANCIA_REGISTRADA`, `DISCREPANCIA_RECHAZADA`,
`DISCREPANCIA_RESUELTA`, `PARAMETROS_REPOSICION_ACTUALIZADOS`,
`ALERTA_ACTIVADA`, `ALERTA_RESUELTA` y `ACCESO_DENEGADO`. Consulte
`GET /api/auditoria/eventos` para el historial.

## 8. Códigos de error

Catálogo completo:

| HTTP | Código | Cuándo |
| --- | --- | --- |
| 401 | `NO_AUTENTICADO` | Falta token de sesión. |
| 401 | `CREDENCIALES_INVALIDAS` | Login incorrecto. |
| 403 | `ACCESO_DENEGADO` | Rol sin permiso para la ruta. |
| 404 | `MOVIMIENTO_NO_ENCONTRADO` | `GET /api/movimientos/:idMov` inexistente. |
| 404 | `ORDEN_NO_ENCONTRADO` | OC inexistente en recepción. |
| 404 | `LINEA_NO_ENCONTRADA` | Línea inexistente en recepción. |
| 404 | `PRODUCTO_NO_ENCONTRADO` | Producto/sku inexistente. |
| 404 | `RUTA_NO_ENCONTRADA` | Ruta no definida. |
| 409 | `ID_MOVIMIENTO_CONFLICTO` | `idMov` repetido con otro payload (recepción, salida u OC). |
| 409 | `CONFLICTO_UNICIDAD` | Otra violación de unicidad no clasificada. |
| 409 | `REVISION_ABIERTA` | Operación que requiere revisión ya abierta. |
| 409 | `REVISION_YA_RESUELTA` | Segunda resolución de la misma discrepancia. |
| 409 | `TRANSICION_INVALIDA` | Transición de estado de orden no permitida. |
| 409 | `CONFLICTO_CONCURRENTE` | Condición de carrera detectada. |
| 422 | `DATOS_INVALIDOS`, `JSON_INVALIDO` | Body/query inválido. |
| 422 | `CANTIDAD_INVALIDA` | Cantidad <= 0. |
| 422 | `CANTIDAD_EXCEDE_PENDIENTE` | Recibir más de lo pendiente de la línea. |
| 422 | `ORDEN_CERRADA` | Recepción sobre orden cerrada. |
| 422 | `STOCK_INSUFICIENTE` | Salida mayor que el disponible para venta (detalle con disponible). |
| 422 | `SIN_EXISTENCIAS` | Operación sobre producto sin saldo. |
| 422 | `SIN_DIFERENCIA` | Conteo igual al saldo. |
| 422 | `REVISION_INVALIDA` / `REVISION_INCONSISTENTE` | Resolución inválida o inconsistente. |
| 422 | `AJUSTE_INVALIDO` | Ajuste de inventario mal formado. |
| 422 | `LINEAS_DUPLICADAS` | Mismo SKU repetido en una orden. |
| 422 | `PROVEEDOR_NO_ENCONTRADO` | Proveedor inexistente. |
| 422 | `REGLA_DE_DATOS` | Regla de dominio violada. |
| 429 | `DEMASIADOS_INTENTOS` | Demasiados intentos de login (30/15 min). |
| 500 | `ERROR_INTERNO` | Error interno no controlado. |

Detalles de ejemplo: `CANTIDAD_EXCEDE_PENDIENTE` incluye `{ idOc, numLinea, cantidadSolicitada, cantidadPendiente }`; `STOCK_INSUFICIENTE` incluye `{ sku, cantidadSolicitada, disponibleVenta }`.
