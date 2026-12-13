#!/usr/bin/env bash
# Copia de seguridad de BeautySpot: las 7 bases y las imágenes de los negocios,
# cifradas por restic y guardadas fuera del servidor.
#
#   sudo infra/backup/backup.sh
#
# Pensado para cron (DEPLOY.md §8). Termina con código distinto de 0 si algo
# falla, y entonces no borra ninguna copia anterior.
set -euo pipefail
source "$(dirname "$0")/comun.sh"

TRABAJO="$(mktemp -d)"
trap 'rm -rf "$TRABAJO"' EXIT

for db in "${BASES[@]}"; do
  log "Volcando beautyspot_$db"
  # -Fc: formato propio de Postgres, comprimido y restaurable por partes con
  # pg_restore. El usuario es el de la imagen, no uno escrito aquí.
  "${COMPOSE[@]}" exec -T postgres \
    sh -c "pg_dump -U \"\$POSTGRES_USER\" -Fc beautyspot_$db" \
    > "$TRABAJO/$db.dump"
  # Un volcado vacío es un fallo aunque pg_dump no lo diga.
  if [[ ! -s "$TRABAJO/$db.dump" ]]; then
    log "El volcado de beautyspot_$db salió vacío"
    exit 1
  fi
done

log "Empaquetando las imágenes de los negocios"
"${COMPOSE[@]}" exec -T core-service tar czf - -C /data/media . \
  > "$TRABAJO/media.tar.gz"

log "Subiendo a $RESTIC_REPOSITORY"
# Las rutas guardadas son las de $TRABAJO: se sube desde dentro para que la
# instantánea tenga siempre los mismos nombres.
(cd "$TRABAJO" && restic backup --tag "$ETIQUETA" --host beautyspot .)

log "Aplicando la retención (7 diarias, 4 semanales, 12 mensuales)"
restic forget --tag "$ETIQUETA" --host beautyspot \
  --keep-daily 7 --keep-weekly 4 --keep-monthly 12 --prune

log "Copia terminada"
