# Plan y matriz de pruebas — CONSTRUMAX

Este documento resume la estrategia de pruebas automatizadas del monorepo y
la matriz de cobertura por módulo (`M01`–`M06`) y por integración
(`I01`–`I07`). Todas las pruebas se ejecutan con **Vitest**; la API usa
**Supertest** contra la app Express y una base PostgreSQL real para las
pruebas de integración.

## 1. Comandos

Desde la raíz del monorepo:

```bash
npm run typecheck        # tsc --noEmit en domain, api y web
npm run test:unit        # domain + web + unitarias de api (sin PostgreSQL)
npm test                 # todo: domain + web + api (unitarias + integración)
npm run test:integration # solo integración de api (requiere PostgreSQL)
npm run build            # compila api (tsup) y web (Next.js standalone)
```

Conteos actuales:

| Workspace | Archivos | Pruebas |
| --- | ---: | ---: |
| `@construmax/domain` | 1 | 14 |
| `apps/web` | 7 | 80 |
| `apps/api` (unitarias) | 5 | 44 |
| `apps/api` (integración) | 12 | 77 |
| **Total (`npm test`)** | **25** | **215** |

### Requisitos de las pruebas de integración

- PostgreSQL 16 accesible por `TEST_DATABASE_URL` (por defecto
  `postgres://postgres:postgres@localhost:5433/construmax_test`).
- La base se crea automáticamente si no existe (UTF-8, `TEMPLATE template0`).
- Cada archivo recrea el esquema `public` al inicio y aplica las migraciones
  `0001`–`0003` y `seed.sql` dentro de una transacción; cada prueba reinicia
  los datos con el seed.
- `DB_SSL=auto` detecta TLS para Supabase o `sslmode=require`; en local usa
  conexión sin TLS. `TEST_DATABASE_URL` puede apuntar a un PostgreSQL propio
  con `DB_SSL=require` o `disable` si hace falta.
- El login tiene rate limit de 30 intentos / 15 minutos; los helpers inician
  sesión una sola vez por archivo para no agotarlo.

## 2. Matriz de módulos y unitarias (`M01`–`M06`)

| ID | Módulo / objetivo | Archivos de prueba | Cobertura principal |
| --- | --- | --- | --- |
| `M01` | Dominio y motor de reposición | `packages/domain/src/reposicion.test.ts` | Fórmulas de posición, punto de pedido, nivel objetivo, brecha, redondeo a lote mínimo y múltiplo, prioridades, datos faltantes sin estimar, formateo de cantidades, etiquetas de negocio y roles. |
| `M02` | Configuración de entorno y TLS | `apps/api/tests/unit/entorno.test.ts` | Valores por defecto seguros (`TRUST_PROXY=0`, `DB_SSL=auto`, IA deshabilitada), cadenas vacías tratadas como no definidas, lectura de `DIRECT_URL`/`AI_*`, rechazo de configuración inválida, detección de SSL por host Supabase/`sslmode` y `DB_SSL=require|disable`. |
| `M03` | Seguridad, sesión y validación | `apps/api/tests/unit/seguridad.test.ts`, `apps/api/tests/unit/validacion.test.ts` | Hash scrypt con sal aleatoria, verificación de contraseña, firma/verificación JWT HS256 (emisor, audiencia, expiración), validación y normalización de DTO con Zod (cantidades de 3 decimales, identificadores, límites), errores tipados y lógica determinista del asistente. |
| `M04` | Errores de unicidad | `apps/api/tests/unit/errores.test.ts` | Mapeo de PostgreSQL `23505` a `409 ID_MOVIMIENTO_CONFLICTO` (PK del kardex y `uq_oc_id_mov_origen`) y a `409 CONFLICTO_UNICIDAD` para el resto; no intercepta otros códigos. |
| `M05` | Asistente y capa de IA opcional | `apps/api/tests/unit/asistente-ia.test.ts` | Deshabilitada sin `AI_API_KEY`/`AI_API_URL`; llamada compatible OpenAI solo para respuestas `CONSULTA` ya calculadas; validación Zod de `{ respuesta }`; fallback determinista ante JSON inválido, error HTTP o timeout; nunca reenvía `DATOS_NO_REGISTRADOS` ni `AYUDA`; marca `origen: 'IA'` solo cuando reformula. |
| `M06` | Web: sesión, proxy y clientes | `apps/web/src/lib/jwt-web.test.ts`, `session.test.ts`, `middleware.test.ts`, `api-client.test.ts`, `demo-client.test.ts`, `__tests__/login-route.test.ts`, `__tests__/proxy-route.test.ts` | Verificación del JWT de la cookie httpOnly; lectura de sesión en servidor; redirecciones y matcher del middleware; login con cookie `HttpOnly`/`SameSite=Lax`/`Secure`, passthrough de errores, `502` si la API cae o responde sin token y `maxAge` acotado; proxy con Bearer, body, `idempotency-key`, propagación de `Idempotent-Replay`, limpieza de cookie en `401` y `502` si la API cae; `HttpConstrumaxClient` (URLs, query, encoding, errores, red); `DemoClient` (paridad con la API, RBAC, idempotencia de movimientos y de OC, snapshots, recuperación, reposición, asistente y auditoría). |

## 3. Matriz de integración (`I01`–`I07`)

| ID | Flujo integrado | Archivos de prueba | Cobertura principal |
| --- | --- | --- | --- |
| `I01` | Autenticación, sesión y RBAC | `apps/api/tests/integration/auth-rbac.test.ts` | Login válido/incorrecto, `/api/auth/me`, token ausente/inválido, matriz de permisos por rol (ALMACEN, COMPRAS, VENTAS, ADMIN) y eventos de acceso denegado. |
| `I02` | Recepciones, salidas, alertas y concurrencia | `recepciones.test.ts`, `inventario.test.ts`, `concurrencia.test.ts` | Recepciones parciales/totales y transición `EMITIDA → PARCIAL → CERRADA`, precio pactado histórico, topes de pendiente, salidas solo sobre disponible para venta, activación/resolución de alertas, bloqueo `SELECT … FOR UPDATE`, envíos concurrentes con el mismo `idMov` y serialización sin doble descuento. |
| `I03` | Idempotencia de movimientos y órdenes de compra | `idempotencia.test.ts`, `idempotencia-oc.test.ts` | Replay `200` + `Idempotent-Replay: true` / `replay: true` para recepciones, salidas y emisión de OC; `409 ID_MOVIMIENTO_CONFLICTO` ante payload distinto o cambio de tipo; emisión de OC con `idMov` opcional, conflicto de payload, concurrencia (un `201` y replays `200`), correlativo no consumido por replay, RBAC y listado con `idMovOrigen`. |
| `I04` | Snapshots históricos y recuperación | `snapshots.test.ts` | Persistencia de `movimientos_resultados` en la misma transacción del movimiento; `GET /api/movimientos/:idMov` y replay devuelven saldo, disponible, estado/pendientes de OC y alertas del momento original aunque la OC o el stock cambien después; movimientos legacy del seed sin snapshot se recuperan con el cálculo vigente. |
| `I05` | Integridad append-only, RLS y permisos | `integridad.test.ts` | `UPDATE`/`DELETE`/`TRUNCATE` rechazados con `23001` en `movimientos_kardex` y `eventos_auditoria`; seed reaplicable sin dejar triggers deshabilitados; RLS habilitado en todas las tablas; revokes a `PUBLIC`/`anon`/`authenticated` en tablas, secuencias y `v_existencias`; `SET LOCAL ROLE` denegado; vista `security_invoker`; `service_role` conserva `BYPASSRLS`. |
| `I06` | Reposición, discrepancias y asistente | `reposicion.test.ts`, `discrepancias.test.ts`, `asistente.test.ts` | Listado con KPIs, simulador con datos faltantes sin estimar, guardado de parámetros y RBAC; conteos con faltante/sobrante, bloqueo de unidades en revisión, resolución `AJUSTAR`/`MANTENER`, segunda resolución `409` y permisos ADMIN; asistente solo con datos registrados, `DATOS_NO_REGISTRADOS`, sugerencias y ayuda. |
| `I07` | Flujo operativo completo (E2E) | `flujo-completo.test.ts` | OC emitida con `idMov` y replay → recepciones parcial/total con cierre de OC y resolución de alerta → salida que reactiva alerta → conteo con faltante y bloqueo de venta en exceso → resolución `AJUSTAR` → eventos y ajuste en auditoría → kardex y snapshots → recuperación/replay históricos → consulta del asistente con datos reales. |

## 4. Verificación manual de arranque

Complemento recomendado a las pruebas automatizadas:

1. `npm run build` debe compilar API y web sin errores.
2. `npm run start:web` arranca el servidor standalone en `WEB_PORT`
   (3000 por defecto), carga el `.env` de la raíz y copia `.next/static` y
   `public/` al directorio standalone. Debe responder `200` en `/login` y
   servir los assets `/_next/static/...` con `200`.
3. Sin cookie de sesión, `GET /api/proxy/auth/me` responde `401
   NO_AUTENTICADO` y borra la cookie (`Max-Age=0`, `HttpOnly`).
4. `GET /healthz` de la API responde `200` sin depender de la base;
   `GET /readyz` y `GET /api/salud` responden `200` con la base conectada y
   `503` si no.
5. En Supabase, ejecutar `supabase/init.sql` (solo esquema) o
   `supabase/init-demo.sql` (esquema + demo, nunca en producción) y
   comprobar que `anon`/`authenticated` no pueden leer tablas ni
   `v_existencias`; la API conecta con el usuario propietario o
   `service_role` solo del lado servidor.

## 5. Convenciones al añadir pruebas

- Los archivos de pruebas de la web que importan rutas de Next deben vivir
  fuera de `apps/web/src/app` (por ejemplo en `src/lib/__tests__/`) para que
  Next no los interprete como rutas.
- Las pruebas de integración que modifiquen datos deben reiniciar el seed en
  `beforeEach` para ser independientes del orden.
- Las pruebas unitarias de la API no requieren PostgreSQL y deben seguir
  ejecutándose con `npm run test:unit`.
- Al añadir o quitar pruebas, actualice los conteos de este documento y de
  `README.md`.
