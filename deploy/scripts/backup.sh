#!/usr/bin/env bash
# =============================================================================
# CONSTRUMAX · Respaldo lógico de PostgreSQL
# =============================================================================
# Uso:
#   deploy/scripts/backup.sh [directorio_destino]
# Variables (se leen del entorno o de .env en la raíz):
#   DIRECT_URL | DATABASE_URL   URL de conexión (se prefiere DIRECT_URL)
#   DB_SSL=auto|require|disable TLS para pg_dump. En `auto` se activa para
#                               hosts de Supabase o si la URL trae sslmode=require
#   BACKUP_RETENTION_DAYS       días a conservar (por defecto 14; 0 = no borrar)
# Requiere: pg_dump (cliente PostgreSQL 16) en el PATH.
# El dump se escribe primero en un archivo .partial y solo se renombra al
# finalizar correctamente (evita respaldos truncados con nombre definitivo).
# =============================================================================
set -euo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"

if [ -f "$ROOT_DIR/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  . "$ROOT_DIR/.env"
  set +a
fi

if ! command -v pg_dump >/dev/null 2>&1; then
  echo "Error: pg_dump no está instalado o no está en el PATH (instale postgresql-client-16)." >&2
  exit 1
fi

DB_URL="${DIRECT_URL:-${DATABASE_URL:-}}"
if [ -z "$DB_URL" ]; then
  echo "Error: defina DIRECT_URL o DATABASE_URL para el respaldo." >&2
  exit 1
fi

DB_SSL="${DB_SSL:-auto}"
case "$DB_SSL" in
  require)
    export PGSSLMODE=require
    ;;
  disable)
    export PGSSLMODE=disable
    ;;
  auto)
    url_lower="$(printf '%s' "$DB_URL" | tr '[:upper:]' '[:lower:]')"
    case "$url_lower" in
      *".supabase.co"*|*".supabase.com"*|*"sslmode=require"*)
        export PGSSLMODE=require
        ;;
    esac
    ;;
  *)
    echo "Error: DB_SSL debe ser auto, require o disable (valor actual: $DB_SSL)." >&2
    exit 1
    ;;
esac

DEST_DIR="${1:-$ROOT_DIR/backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
if ! [[ "$RETENTION_DAYS" =~ ^[0-9]+$ ]]; then
  echo "Error: BACKUP_RETENTION_DAYS debe ser un entero no negativo." >&2
  exit 1
fi

STAMP="$(date -u +%Y%m%d-%H%M%S)"
ARCHIVO="$DEST_DIR/construmax-$STAMP.dump"
PARCIAL="$ARCHIVO.partial"

mkdir -p "$DEST_DIR"
cleanup() {
  rm -f "$PARCIAL"
}
trap cleanup EXIT

echo "Respaldando base de datos en $ARCHIVO…"
pg_dump --format=custom --no-owner --no-privileges --file="$PARCIAL" "$DB_URL"

if [ ! -s "$PARCIAL" ]; then
  echo "Error: pg_dump generó un archivo vacío; respaldo abortado." >&2
  exit 1
fi

mv -f "$PARCIAL" "$ARCHIVO"
trap - EXIT
echo "Respaldo completado: $ARCHIVO ($(du -h "$ARCHIVO" | cut -f1))"

if [ "$RETENTION_DAYS" -gt 0 ]; then
  find "$DEST_DIR" -maxdepth 1 -type f -name 'construmax-*.dump' -mtime +"$RETENTION_DAYS" -print -delete
fi
