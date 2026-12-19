# @beautyspot/dlq

Inspecciona y reprocesa la cola de eventos fallidos (`beautyspot.dlx.dead`):
los que un consumidor rechazó después de agotar sus reintentos.

## Uso

```bash
npm run dlq                          # lista lo que hay, sin tocarlo
npm run dlq -- --comprobar           # solo cuenta; código 1 si no está vacía
npm run dlq -- --reprocesar          # reenvía todo a su consumidor
npm run dlq -- --reprocesar --evento booking.appointment.created
npm run dlq -- --ayuda               # el resto de filtros (--cola, --id, --desde, --hasta, --limite)
```

`RABBITMQ_URL` dice a qué broker conectarse.

Sin `--reprocesar` no cambia nada: lee los mensajes y los devuelve a la cola.

## Qué hace al reprocesar

Cada mensaje vuelve **a la cola del consumidor que lo rechazó**, no al exchange
de eventos, para que no lo reciban otra vez los servicios que ya lo
procesaron. Solo cuando no se sabe qué cola fue se publica en el exchange con
su routing key, y entonces cada consumidor descarta por `eventId` lo que ya
había aplicado.

Vuelve sin las cabeceras `x-*` (el rastro de muertes y el contador), así que
tiene otra vez todos sus reintentos. Un mensaje solo sale de la cola de
fallidos cuando el broker confirma que se publicó en su destino.

## Como alerta

`--comprobar` está pensado para un cron en el servidor: sale con código 1 si
hay algo en la cola, y con 2 si no pudo conectarse.

```bash
*/15 * * * * cd /ruta/a/beautyspot && npm run dlq -- --comprobar || <aviso>
```
