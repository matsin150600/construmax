#!/bin/sh
# Punto de entrada de la API CONSTRUMAX en contenedor.
# Aplica migraciones pendientes (con tabla migraciones_aplicadas) y arranca el
# servidor. Si las migraciones fallan, el contenedor sale con error para que
# la política de reinicio reintente una vez la BD esté disponible.
set -eu

if [ "${RUN_MIGRATIONS:-true}" = "true" ]; then
  echo "[construmax-api] Aplicando migraciones pendientes…"
  node apps/api/dist/scripts/migrate.js
fi

exec node apps/api/dist/server.js
