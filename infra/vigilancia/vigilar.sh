#!/usr/bin/env bash
# Vigilancia de BeautySpot en el propio servidor: comprueba lo que un monitor
# externo no ve y avisa al móvil (ntfy) cuando algo cruza su umbral.
#
#   sudo infra/vigilancia/vigilar.sh            # comprueba y avisa
#   sudo infra/vigilancia/vigilar.sh --probar   # manda un aviso de prueba
#
# Pensado para cron cada 15 minutos (DEPLOY.md §8). Un mismo problema se avisa
# una vez y se recuerda cada 6 horas; cuando se resuelve, se avisa también.
set -uo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
if grep -q '^COMPOSE_FILE=' "$RAIZ/.env" 2>/dev/null; then
  COMPOSE=(docker compose --project-directory "$RAIZ")
else
  COMPOSE=(docker compose -f "$RAIZ/docker-compose.prod.yml" --project-directory "$RAIZ")
fi

CONFIG="${BEAUTYSPOT_VIGILANCIA_ENV:-/etc/beautyspot/vigilancia.env}"
if [[ ! -r "$CONFIG" ]]; then
  echo "Falta $CONFIG (plantilla: infra/vigilancia/vigilancia.env.example)" >&2
  exit 2
fi
set -a
# shellcheck source=/dev/null
source "$CONFIG"
set +a
: "${ALERTA_URL:?falta ALERTA_URL en $CONFIG}"
UMBRAL_DISCO="${UMBRAL_DISCO:-85}"
DIAS_CERTIFICADO="${DIAS_CERTIFICADO:-14}"
HORAS_COPIA="${HORAS_COPIA:-26}"
ESTADO="${ESTADO_DIR:-/var/lib/beautyspot}/ultima-alerta"
RECORDAR_CADA=$((6 * 3600))

avisar() { # $1 título, $2 prioridad (default|high), $3 cuerpo
  curl -fsS -m 20 -H "Title: $1" -H "Priority: $2" -H "Tags: beautyspot" \
    --data-binary "$3" "$ALERTA_URL" >/dev/null
}

if [[ "${1:-}" == "--probar" ]]; then
  avisar "BeautySpot: prueba" default "Si lees esto, los avisos llegan."
  echo "Aviso de prueba enviado"
  exit 0
fi

problemas=()

# Disco: lleno, Postgres no puede escribir su WAL y se cae todo.
uso=$(df -P / | awk 'NR==2 { gsub("%", "", $5); print $5 }')
if ((uso >= UMBRAL_DISCO)); then
  problemas+=("Disco al ${uso}% (umbral ${UMBRAL_DISCO}%)")
fi

# Contenedores que no están sanos o no están en marcha.
while read -r servicio estado salud; do
  [[ -z "$servicio" ]] && continue
  if [[ "$estado" != running ]]; then
    problemas+=("$servicio está $estado")
  elif [[ "$salud" == unhealthy ]]; then
    problemas+=("$servicio no está sano")
  fi
done < <("${COMPOSE[@]}" ps -a --format '{{.Service}} {{.State}} {{.Health}}' 2>/dev/null)

# Outbox: un PENDING de más de 5 minutos es un relay que no publica; un DEAD es
# un evento que agotó sus intentos y no llegó a nadie.
for db in auth core booking payment marketplace; do
  fila=$("${COMPOSE[@]}" exec -T postgres sh -c \
    "psql -U \"\$POSTGRES_USER\" -d beautyspot_$db -tAF' ' -c \"SELECT count(*) FILTER (WHERE status = 'PENDING' AND created_at < now() - interval '5 minutes'), count(*) FILTER (WHERE status = 'DEAD') FROM outbox_messages\"" 2>/dev/null)
  if [[ -z "$fila" ]]; then
    problemas+=("No se pudo leer el outbox de $db")
    continue
  fi
  read -r atascados muertos <<<"$fila"
  ((atascados > 0)) && problemas+=("$db: $atascados eventos sin publicar desde hace más de 5 min")
  ((muertos > 0)) && problemas+=("$db: $muertos eventos DEAD en el outbox")
done

# Cola de fallidos: eventos que un consumidor rechazó tras sus reintentos.
dlq=$("${COMPOSE[@]}" exec -T rabbitmq rabbitmqctl -q list_queues name messages 2>/dev/null |
  awk '$1 == "beautyspot.dlx.dead" { print $2 }')
if [[ -z "$dlq" ]]; then
  problemas+=("No se pudo leer la cola de fallidos de RabbitMQ")
elif ((dlq > 0)); then
  problemas+=("$dlq eventos en la cola de fallidos (tools/dlq)")
fi

# Certificado del dominio público.
if [[ -n "${DOMINIO:-}" ]]; then
  caduca=$(echo | openssl s_client -servername "$DOMINIO" -connect "$DOMINIO:443" 2>/dev/null |
    openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2)
  if [[ -z "$caduca" ]]; then
    problemas+=("No se pudo leer el certificado de $DOMINIO")
  else
    dias=$((($(date -d "$caduca" +%s) - $(date +%s)) / 86400))
    ((dias < DIAS_CERTIFICADO)) && problemas+=("El certificado de $DOMINIO caduca en $dias días")
  fi
fi

# Copias de seguridad: la última no puede tener más de un día y pico.
COPIAS="${BEAUTYSPOT_BACKUP_ENV:-/etc/beautyspot/backup.env}"
if [[ -r "$COPIAS" ]]; then
  ultima=$(set -a && source "$COPIAS" && set +a &&
    restic snapshots --tag beautyspot --host beautyspot --latest 1 --json 2>/dev/null |
    grep -o '"time":"[^"]*"' | tail -1 | cut -d'"' -f4)
  if [[ -z "$ultima" ]]; then
    problemas+=("No hay ninguna copia de seguridad, o restic no responde")
  else
    horas=$((($(date +%s) - $(date -d "$ultima" +%s)) / 3600))
    ((horas > HORAS_COPIA)) && problemas+=("La última copia de seguridad tiene $horas horas")
  fi
fi

# Avisar solo de lo nuevo, recordar lo que sigue y decir cuándo se resolvió.
mkdir -p "$(dirname "$ESTADO")"
resumen=$(printf '%s\n' "${problemas[@]+"${problemas[@]}"}")
anterior=$(cat "$ESTADO" 2>/dev/null || true)
edad=$(($(date +%s) - $(stat -c %Y "$ESTADO" 2>/dev/null || echo 0)))

if ((${#problemas[@]} == 0)); then
  if [[ -n "$anterior" ]]; then
    avisar "BeautySpot: todo en orden de nuevo" default "Se resolvió:
$anterior"
    : >"$ESTADO"
  fi
  echo "[$(date '+%F %T')] Sin problemas"
  exit 0
fi

if [[ "$resumen" != "$anterior" ]] || ((edad >= RECORDAR_CADA)); then
  avisar "BeautySpot: ${#problemas[@]} problema(s)" high "$resumen"
  printf '%s' "$resumen" >"$ESTADO"
fi
echo "[$(date '+%F %T')] ${#problemas[@]} problema(s):"
echo "$resumen"
exit 1
