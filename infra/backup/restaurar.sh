#!/usr/bin/env bash
# Restaura una copia de seguridad sobre el despliegue en marcha.
#
#   sudo infra/backup/restaurar.sh                  # la última, todo
#   sudo infra/backup/restaurar.sh latest core      # la última, solo core
#   sudo infra/backup/restaurar.sh 1a2b3c4d payment # una instantánea concreta
#   sudo infra/backup/restaurar.sh latest media     # solo las imágenes
#
# Las instantáneas se listan con `restic snapshots`. Reemplaza lo que haya:
# detener antes los servicios afectados (DEPLOY.md §8).
set -euo pipefail
source "$(dirname "$0")/comun.sh"

INSTANTANEA="${1:-latest}"
shift || true
PEDIDAS=("$@")
if [[ ${#PEDIDAS[@]} -eq 0 ]]; then
  PEDIDAS=("${BASES[@]}" media)
fi

TRABAJO="$(mktemp -d)"
trap 'rm -rf "$TRABAJO"' EXIT

log "Descargando la instantánea $INSTANTANEA"
restic restore "$INSTANTANEA" --tag "$ETIQUETA" --host beautyspot \
  --target "$TRABAJO"

for pieza in "${PEDIDAS[@]}"; do
  if [[ "$pieza" == media ]]; then
    log "Restaurando las imágenes"
    "${COMPOSE[@]}" exec -T core-service tar xzf - -C /data/media \
      < "$TRABAJO/media.tar.gz"
    continue
  fi
  if [[ ! -f "$TRABAJO/$pieza.dump" ]]; then
    log "La instantánea no tiene $pieza (válidos: ${BASES[*]} media)"
    exit 1
  fi
  log "Restaurando beautyspot_$pieza"
  # --clean --if-exists borra cada objeto antes de recrearlo, así que se puede
  # restaurar sobre una base con datos; --single-transaction deja la base como
  # estaba si algo falla a medias.
  "${COMPOSE[@]}" exec -T postgres \
    sh -c "pg_restore -U \"\$POSTGRES_USER\" -d beautyspot_$pieza --clean --if-exists --single-transaction" \
    < "$TRABAJO/$pieza.dump"
done

log "Restauración terminada"
