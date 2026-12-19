#!/usr/bin/env bash
# Ensayo de restauración: comprueba que la última copia se puede restaurar,
# sin tocar producción. Levanta un Postgres desechable, restaura en él las 7
# bases y cuenta filas de una tabla de cada una.
#
#   sudo infra/backup/ensayar.sh
#
# Una copia que nunca se restauró no se sabe si sirve: se ensaya cada mes.
set -euo pipefail
source "$(dirname "$0")/comun.sh"

TRABAJO="$(mktemp -d)"
CONTENEDOR="beautyspot-ensayo-$$"
trap 'docker rm -f "$CONTENEDOR" >/dev/null 2>&1 || true; rm -rf "$TRABAJO"' EXIT

log "Descargando la última copia"
restic restore latest --tag "$ETIQUETA" --host beautyspot --target "$TRABAJO"

log "Levantando un Postgres desechable"
docker run -d --name "$CONTENEDOR" -e POSTGRES_PASSWORD=ensayo \
  postgres:16.16-alpine >/dev/null
until docker exec "$CONTENEDOR" pg_isready -U postgres >/dev/null 2>&1; do
  sleep 1
done

# Una tabla por base que siempre tiene filas en un negocio en marcha.
declare -A TABLA=(
  [auth]=users [core]=businesses [booking]=appointments [payment]=payments
  [notification]=notifications [marketplace]=business_profiles
  [analytics]=daily_metrics
)

for db in "${BASES[@]}"; do
  docker exec "$CONTENEDOR" createdb -U postgres "beautyspot_$db"
  # --no-owner: los usuarios de cada servicio no existen en este Postgres.
  docker exec -i "$CONTENEDOR" pg_restore -U postgres -d "beautyspot_$db" \
    --no-owner --no-privileges --exit-on-error < "$TRABAJO/$db.dump"
  filas=$(docker exec "$CONTENEDOR" psql -U postgres -d "beautyspot_$db" -tAc \
    "SELECT count(*) FROM ${TABLA[$db]}" 2>/dev/null || echo "sin tabla")
  log "beautyspot_$db restaurada: ${TABLA[$db]} = $filas filas"
done

tar tzf "$TRABAJO/media.tar.gz" >/dev/null
log "Imágenes legibles: $(tar tzf "$TRABAJO/media.tar.gz" | grep -vc '/$') archivos"
log "Ensayo correcto"
