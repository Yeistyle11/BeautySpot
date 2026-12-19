# Lo que comparten backup.sh, restaurar.sh y ensayar.sh. Se carga con `source`.

# Las 7 bases, una por servicio con datos (el gateway no tiene).
BASES=(auth core booking payment notification marketplace analytics)

# La raíz del repo en el servidor, donde está docker-compose.prod.yml.
RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# Si el .env del servidor fija COMPOSE_FILE (y COMPOSE_PROJECT_NAME), manda él:
# forzar -f lo ignoraría y apuntaría a otro proyecto con otros volúmenes.
if grep -q '^COMPOSE_FILE=' "$RAIZ/.env" 2>/dev/null; then
  COMPOSE=(docker compose --project-directory "$RAIZ")
else
  COMPOSE=(docker compose -f "$RAIZ/docker-compose.prod.yml" --project-directory "$RAIZ")
fi

# Repositorio de restic y sus credenciales: fuera del repo y legible solo por
# root, porque con la contraseña se descifran todas las copias.
CONFIG="${BEAUTYSPOT_BACKUP_ENV:-/etc/beautyspot/backup.env}"
if [[ ! -r "$CONFIG" ]]; then
  echo "Falta $CONFIG (plantilla: infra/backup/backup.env.example)" >&2
  exit 1
fi
set -a
# shellcheck source=/dev/null
source "$CONFIG"
set +a
: "${RESTIC_REPOSITORY:?falta RESTIC_REPOSITORY en $CONFIG}"
: "${RESTIC_PASSWORD:?falta RESTIC_PASSWORD en $CONFIG}"

# Etiqueta de las instantáneas: la retención y la restauración solo miran estas.
ETIQUETA=beautyspot

log() { echo "[$(date '+%F %T')] $*"; }
