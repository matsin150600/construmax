#!/usr/bin/env bash
# =============================================================================
# CONSTRUMAX · Respaldo lógico de PostgreSQL
# =============================================================================
# Uso:
#   deploy/scripts/backup.sh [directorio_destino]
# Variables (se leen del entorno o de .env en la raíz):
#   DIRECT_URL | DATABASE_URL   URL de conexión (se prefiere DIRECT_URL)
#   DB_SSL=require              fuerza PGSSLMODE=require para pg_dump
#   BACKUP_RETENTION_DAYS       días a conservar (por defecto 14)
# Requiere: pg_dump (PostgreSQL client) en el PATH.
# =============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"

if [ -f "$ROOT_DIR/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  . "$ROOT_DIR/.env"
  set +a
fi

DB_URL="${DIRECT_URL:-${DATABASE_URL:-}}"
if [ -z "$DB_URL" ]; then
  echo "Error: defina DIRECT_URL o DATABASE_URL para el respaldo." >&2
  exit 1
fi
if [ "${DB_SSL:-auto}" = "require" ]; then
  export PGSSLMODE=require
fi

DEST_DIR="${1:-$ROOT_DIR/backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
STAMP="$(date -u +%Y%m%d-%H%M%S)"
ARCHIVO="$DEST_DIR/construmax-$STAMP.dump"

mkdir -p "$DEST_DIR"
echo "Respaldando base de datos en $ARCHIVO…"
pg_dump --format=custom --no-owner --no-privileges --file="$ARCHIVO" "$DB_URL"
echo "Respaldo completado: $(du -h "$ARCHIVO" | cut -f1)"

if [ "$RETENTION_DAYS" -gt 0 ] 2>/dev/null; then
  find "$DEST_DIR" -maxdepth 1 -type f -name 'construmax-*.dump' -mtime +"$RETENTION_DAYS" -print -delete
fi
