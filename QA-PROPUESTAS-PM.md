# Propuestas de producto — BeautySpot

Dos campañas: la de **2026-08-22**, con nueve propuestas ya construidas, y la de
**2026-09-04**, con tres mejoras aún por decidir (al final del documento).

## Campaña 2026-08-22

Los nueve hallazgos del informe marcados `[PM]`: los que no son un fallo que
corregir sino una función que falta, y por tanto una decisión de producto. **Los
nueve están decididos y construidos.**

Cada propuesta trae **lo que hay hoy verificado contra el código**, no lo que el
informe suponía. Cuatro veces no coinciden, y en dos de ellas la diferencia
cambia el coste por completo — están marcadas con ⚠️.

Origen: `QA-REPORT-BeautySpot-2026-08-22.md`. Las correcciones ya aplicadas están
en `QA-REMEDIATION-PLAN.md`.

## Resumen

| ID     | Qué falta                                   | Backend  | Interfaz  | Esfuerzo | Orden |
| ------ | ------------------------------------------- | -------- | --------- | -------- | ----- |
| BS-003 | Pantalla de facturas y tasa de impuesto     | Hecho    | **Hecha** | —        | ✅    |
| BS-002 | Devolver un cobro                           | Hecho    | **Hecha** | —        | ✅    |
| BS-006 | Precio y duración por profesional           | Hecho    | **Hecha** | —        | ✅    |
| BS-028 | Sembrar el negocio nuevo según su tipo      | Hecho    | **Hecha** | —        | ✅    |
| BS-024 | Exigir un contacto en la reserva pública    | Hecho    | **Hecha** | —        | ✅    |
| BS-013 | Alta de walk-in retroactivo                 | Hecho    | **Hecha** | —        | ✅    |
| BS-021 | Fusión de fichas duplicadas                 | Hecho    | **Hecha** | —        | ✅    |
| BS-005 | Descuento, propina y pago mixto             | Hecho ⚠️ | **Hecha** | —        | ✅    |
| BS-025 | Aviso de edición simultánea (409 optimista) | Hecho    | **Hecha** | —        | ✅    |

El orden era de impacto comercial frente a coste. Los tres primeros compartían un
rasgo que los ponía arriba —**la función ya estaba construida y pagada en el
backend, y solo faltaba la pantalla que la alcanzara**—, y hoy la tienen. BS-005
era el único que había que construir entero, y se construyó el último.

---

## 1 · BS-003 · Facturas: emitir, listar y descargar ✅ (implementado)

**Qué hay hoy.** El módulo entero. `invoices.controller.ts` expone `POST /`
(OWNER/ADMIN), `GET /`, `GET /:id`, `PATCH /:id/status` y **`GET /:id/pdf`**, con
su gemela para el cliente final (`/mine`). La entidad congela `subtotal`,
`taxRate`, `tax` y `total` al emitir —con el comentario de por qué: el IVA cambia
por ley y una factura de hoy no puede reimprimirse mañana con el tipo nuevo— y la
numeración reserva el siguiente número de la serie del negocio sin dejar huecos
(`invoice_sequences`, con `ON CONFLICT`). En el panel no hay ninguna pantalla que
lo use: la única ruta de facturas del frontend es la del cliente final.

⚠️ **Corrección al informe.** La tasa **no** es configurable ni sale de la ficha
del negocio: es la constante `IVA = 0.19` de `@beautyspot/shared-constants`,
leída directamente por `invoices.service.ts`. Configuración → Facturación guarda
razón social, NIT, dirección fiscal y serie, y ahí acaba. Un negocio exento, o
uno que facture con otro tipo, hoy no puede.

**Hecho.** Pantalla «Facturas» en el panel —listado con filtros por estado,
detalle con el desglose congelado, PDF y cambio de estado ofreciendo solo las
transiciones que el servicio acepta—, emisión desde un cobro (`paymentId` en el
DTO y columna, con índice único que impide facturarlo dos veces) y la tasa
configurable en Configuración → Facturación, que admite el cero.

Al emitir desde un cobro apareció algo que la propuesta no había visto: **lo
cobrado en el mostrador lleva el impuesto dentro**. Sumárselo encima habría hecho
que la factura pidiera más de lo que el cliente ya pagó, así que la base se
calcula descontándolo y el impuesto sale por diferencia; el total coincide al
peso con lo cobrado. Y si los precios de la cita no suman lo cobrado —un
descuento, un canje de puntos— se emite una sola línea antes que publicar un
desglose que no cuadra.

**Qué queda por decidir.** Si se permite agrupar varios cobros en una factura
(hoy es uno a uno) y qué pasa al devolver un cobro ya facturado: nota de crédito,
anular la factura, o nada por ahora. Facturar a mano, sin cobro detrás, sigue
siendo posible por API pero no tiene pantalla.

**Cómo se sabe que sirvió.** Un salón con NIT puede cerrar el mes sin salirse del
producto. Hoy no puede empezarlo.

---

## 2 · BS-002 · Devolver un cobro ✅ (implementado)

**Qué hay hoy.** Más de lo que el informe apunta. `POST /payments/:id/refund`
admite **devolución parcial** (`refundAmount`), exige que el cobro esté
`COMPLETED`, registra la **contrapartida en la caja abierta**
(`registrarSalidaEnCaja`) dentro de la misma transacción, guarda motivo y quién
la hizo, y publica el evento para analytics.

⚠️ **Anular no existe, y el hallazgo nuevo #5 estaba mal planteado.** Se anotó
que `PATCH /payments/:id/status` no toca la caja y que por tanto anular un cobro
en efectivo dejaba su entrada en el arqueo. Al construir la pantalla resultó que
ese camino no se puede recorrer: un cobro nace `COMPLETED` —`CreatePaymentDto` no
admite estado— y `TRANSICIONES_DE_PAGO[COMPLETED]` está vacío, así que un cobro
completado no admite cambio de estado. La única transición que la ruta acepta es
`PENDING → CANCELLED`, y un cobro pendiente no se puede crear. **Deshacer un
cobro es devolverlo**, y eso sí mueve la caja.

**Hecho.** «Devolver» por fila en Pagos, total o parcial y con motivo
obligatorio. El listado muestra lo devuelto y su motivo bajo el importe —una
devolución parcial deja el cobro vivo por el resto, y sin decir cuánto volvió la
cifra de arriba engaña— y deja de ofrecer la acción sobre lo ya devuelto.

Dos límites del servicio que la pantalla dice **antes** de que alguien pulse: la
**ventana de 30 días** (`REFUND_WINDOW_DAYS`), pasada la cual la acción no se
ofrece, y que **el efectivo sale de la caja abierta** —sin ninguna abierta el
servicio responde 400, así que el diálogo lo advierte al devolver en efectivo y,
si aun así ocurre, el motivo se lee donde se pulsó y no en un aviso que se va
solo—.

En el catálogo de permisos, `payments_void` pasa a `payments_refund`: prometía
una anulación que el backend no admite.

**Qué queda por decidir.** Quién puede devolver: hoy dueño y administrador, como
el backend; abrirlo a recepción es dejar que se devuelva dinero sin supervisión.
Y si los 30 días son la política que se quiere o un número que quedó puesto.

**Cómo se sabe que sirvió.** Deja de haber movimientos de caja sueltos
compensando cobros malos, que es lo que hoy descuadra los informes de ingresos.

---

## 3 · BS-006 · Precio y duración por profesional ✅ (implementado)

⚠️ **El informe se equivoca aquí, y a favor: ya está construido.** Existe la
entidad `professional_services` (`professional_id`, `service_id`,
`custom_price`, `custom_duration`, único por par), las rutas que la gestionan
—`POST`, `GET` y `DELETE /core/professionals/:id/services`, documentadas en
`docs/API.md`— y la resolución en el momento de reservar:
`POST /internal/services/resolve` recibe el profesional y devuelve
`propio?.customPrice ?? servicio.price`, con la duración igual y cuidando que la
ventana de procesado siga cabiendo. La agenda ya pide una resolución **por cada
profesional** de la cita.

Lo que faltaba era la pantalla, **y ya está**: la ficha del profesional gana
«Servicios», con el catálogo del negocio, un interruptor por servicio y precio y
duración propios opcionales sobre el valor del catálogo. Asignar es ahora
idempotente —cambiar la tarifa de un servicio ya asignado chocaba contra el
único (profesional, servicio) y salía como error del servidor— y dejar los
campos en blanco significa cobrar y durar lo del catálogo.

**Había un fallo real escondido detrás, ya corregido.** La reserva pública
listaba los servicios con el precio del catálogo y sin aceptar profesional,
mientras booking cobraba el efectivo del par: en cuanto alguien usara tarifas
propias, el escaparate enseñaría un precio y el negocio cobraría otro, y la
duración —de la que salen los huecos ofrecidos— tenía el mismo desajuste.
`GET /core/public/businesses/:id/services` admite ahora `professionalId` y
devuelve la tarifa de ese profesional; sin él marca los servicios cuyo precio
depende de quién atienda, que la reserva y la ficha pública pintan como «desde».
La regla de la tarifa efectiva vive en `PreciosService`, compartida con la ruta
interna, para que las dos no puedan discrepar.

**Qué queda.** Nada de ingeniería, una decisión comercial: si el «desde» del
escaparate basta o se prefiere enseñar el rango de precios del servicio. Hoy se
muestra el del catálogo como punto de partida.

Y una pregunta de producto que la pantalla deja servida: hoy asignar servicios es
**opcional** —un profesional sin ninguno asignado sigue pudiendo atenderlos
todos, al precio del catálogo—. Si en algún momento se quiere que la agenda solo
ofrezca a quien presta el servicio, esa es otra regla y hay que decidirla.

**Cómo se sabe que sirvió.** Un salón con escalafón deja de tener que duplicar
servicios («Corte senior», «Corte junior»), y la rentabilidad por servicio vuelve
a comparar peras con peras.

---

## 4 · BS-028 · Sembrar el negocio nuevo según su tipo ✅ (implementado)

**Qué hay hoy.** El tipo se pide al crear el negocio, se guarda y viaja en el
evento `core.business.created` (`businessType` va en el payload). No siembra
nada: un spa nace con 0 servicios, 0 categorías, 0 profesionales y 0 tramos
horarios, y con el mismo menú de quince entradas que una barbería. El catálogo de
tipos ya existe en `TIPOS_DE_NEGOCIO` (barbería, salón, spa, belleza).

**Hecho.** Una plantilla por tipo —servicios típicos con duración y precio
orientativo, categorías de servicio y de profesional, y un horario de apertura—
que se aplica en la misma transacción que el alta: o nace entero o no nace. Nada
se marca como sembrado: en cuanto el dueño lo toca es suyo, y puede borrarlo
entero. El alta ofrece **empezar en blanco**, y un tipo sin plantilla no siembra
nada sin que el alta falle.

**Qué queda por decidir, y es de producto.** El contenido: los precios son
referencias del mercado colombiano puestas para que haya algo defendible el
primer día, no una postura comercial. Viven en un solo archivo
(`plantillas-por-tipo.ts`), cambiarlos no toca ningún negocio ya creado, y
merecen una pasada de alguien que venda en el sector.

Se sembró **sin profesional**: una ficha con el nombre de una persona real en un
salón donde el dueño no atiende molesta más que una silla vacía. Si se quiere,
es una línea más en la plantilla.

**Cómo se sabe que sirvió.** El dueño llega a su primera cita sin pasar por
Servicios, Categorías, Equipo y Horarios antes.

---

## 5 · BS-024 · Exigir un contacto en la reserva pública ✅ (implementado)

**Qué hay hoy.** `PublicBookingDto` pide `guestName` y deja `guestEmail` y
`guestPhone` como opcionales, los dos. Una reserva sin ningún dato de contacto se
acepta y crea una ficha en la cartera del negocio con los dos campos vacíos. El
texto de la confirmación ya se corrigió y no promete un correo imposible; lo que
queda es la regla.

**Hecho.** Hace falta teléfono **o** correo, uno de los dos, en el formulario
—que lo dice antes de pedirlo y no habilita el botón hasta tenerlo— y en el DTO.
De paso, el teléfono del invitado se valida con el mismo formato que la ficha de
cliente, que es de donde sale: un número mal formado no se coteja con nada, y de
ese cotejo depende que la misma persona no acabe con dos fichas (BS-020).

> Un detalle que casi se cuela: la regla cuelga del **nombre** y no del correo,
> porque `@IsOptional` se salta todos los validadores de su propiedad cuando el
> valor no llega. Colgada del correo se habría desactivado justo en la reserva
> que no trae ninguno —el caso entero del hallazgo—. Hay prueba de eso.

**Qué queda por decidir, y hay que medirlo.** Exigir un dato más en un
formulario público cuesta alguna reserva: hay quien abandona. La defensa contra
el no-show vale más que eso, pero si el abandono sube más de lo esperado la
alternativa es exigirlo solo cuando la reserva es a más de 24 horas vista —a la
de dentro de dos horas se le puede esperar sin poder avisar; a la del jueves que
viene, no—.

**Cómo se sabe que sirvió.** Deja de haber fichas sin nombre ni contacto en la
cartera —que además son indeduplicables, ver BS-021— y el negocio puede confirmar
la víspera.

---

## 6 · BS-013 · Alta de walk-in ✅ (implementado)

**Qué hay hoy.** `AppointmentsService.create` rechaza el pasado
(`esInstantePasadoEn` → «No se puede agendar una cita en el pasado»), y el
formulario ni siquiera deja escribir la fecha de ayer. La validación es correcta
para una **reserva**; el problema es que el otro concepto no existe. Hoy, para
dejar constancia de un walk-in hay que inventar una hora futura y mentir sobre
cuándo ocurrió, o cobrar sin cita —y entonces el cobro queda desligado del
servicio y del profesional, que es exactamente por qué «Rentabilidad por
servicio» e «Ingresos por profesional» se quedan sin datos.

**Hecho.** `POST /booking/appointments/walk-in`: sin fecha —la pone el servicio,
y solo admite el día en curso del negocio—, con una hora ya pasada, y sin pasar
por la disponibilidad ni por el control de solapes, porque el hueco no se pide,
ya se ocupó en la silla. Nace `COMPLETED`, con su hora de inicio real y sus
puntos, y publica los eventos de cita creada **y** atendida, que es lo que hace
que las métricas cuenten. En la agenda, un botón propio con la hora de ahora ya
puesta y el cobro en el mismo paso; el efectivo se comprueba contra la caja
abierta **antes** de registrar nada, para no dejar la cita anotada y el cobro
sin hacer.

Las dos decisiones que la propuesta dejaba abiertas, resueltas: **solo el día en
curso** —el de ayer tiene su arqueo cerrado y sus informes mirados— y **el solape
se admite**, porque rechazarlo obligaría a mentir con la hora para poder anotarlo
y la agenda ya sabe pintar citas solapadas repartiendo el ancho (BS-018).

**Cómo se sabe que sirvió.** Las métricas por profesional y por servicio dejan de
estar vacías en negocios donde media clientela entra sin cita.

---

## 7 · BS-021 · Fusión de fichas duplicadas ✅ (implementado)

**Qué hay hoy.** Nada. Las acciones de la ficha son editar y suprimir datos. Con
BS-020 corregido —el mismo teléfono con y sin indicativo ya no crea dos fichas—
los duplicados siguen apareciendo por las otras vías: otro teléfono, el correo
del trabajo, un nombre mal tecleado.

**Lo que hace esta propuesta cara** es que el cliente no vive en un solo sitio.
`clientId` está en cinco entidades de cuatro servicios: `appointments`
(booking), `payments` e `invoices` (payment), `reviews` (marketplace) y
`client_metrics` (analytics), además de lo que guarda core: puntos de fidelidad,
ficha configurable, etiquetas y el vínculo con la cuenta de usuario.

**Hecho.** `POST /core/clients/:id/merge` deja la ficha de la ruta con todo:
suma los puntos, rellena lo que tenga vacío, combina la ficha configurable sin
pisar lo que ya había y hereda como **alias** el teléfono y el correo de la
absorbida —el cotejo de duplicados los mira, así que la siguiente reserva con el
contacto viejo cae en la ficha buena—. La absorbida queda marcada y fuera de la
cartera, no borrada.

Cada servicio reasigna lo suyo al consumir `core.client.merged`: citas, cobros y
facturas, reseñas e historial agregado. Dos cosas que aparecieron al hacerlo:

- **Analytics no puede reasignar, tiene que sumar.** `client_metrics` guarda una
  fila por cliente y negocio, con índice único: mover la de la absorbida chocaría
  contra la de la superviviente, y quedarse con las dos contaría dos veces las
  visitas de la misma persona. Se suman visitas y gasto, y las fechas se estiran
  a la primera y la última de las dos.
- **payment-service estrena consumidor.** Hasta ahora solo publicaba eventos, así
  que hubo que montarle el módulo de escucha; es el único de los cuatro que no lo
  tenía.

Las tres decisiones, tomadas: **definitiva** con el aviso en el diálogo antes de
pulsar; **dueño y administrador**, como la supresión de datos; y **se rechaza**
cuando cada ficha tiene una cuenta de usuario distinta.

**Y el complemento barato, también hecho:** el alta avisa de las fichas
parecidas mientras se teclea el nombre, con su contacto y un acceso para abrir la
que ya existe en vez de crear la segunda. No bloquea —dos personas pueden
llamarse igual— y se apoya en la búsqueda que ya ignora tildes y mayúsculas, así
que «Ana Gomez» encuentra a «Ana Gómez». El contacto repetido lo sigue rechazando
el servidor; esto atrapa al duplicado que no comparte ninguno, que es justo el
que acababa pidiendo una fusión.

**Cómo se sabe que sirvió.** En un centro estético, que la ficha de alergias y la
fórmula de color de una clienta dejen de estar partidas en dos historiales a
medias. Ese es el riesgo real, y no es de datos.

---

## 8 · BS-005 · Descuento, propina y pago mixto ✅ (implementado)

**Qué había.** El cobro admitía cliente, importe, **un** método y notas.

⚠️ **Corrección al informe, y en contra.** El informe daba el descuento por medio
construido («`discount` aparece en `payment.entity.ts`») y lo proponía como el
más barato de los tres. No era así. Hay una columna `descuento` en la entidad,
pero es **lo que rebajaron los puntos canjeados** (`puntosUsados *
VALOR_DEL_PUNTO`), y el `discount` del servicio es ese mismo importe en el
payload del evento de canje. El descuento comercial —la promoción del martes, el
10 % del cliente fiel— no se guardaba en ninguna parte, así que necesitaba
migración igual que los otros dos.

**Propuesta, por orden de coste/beneficio.**

1. **Descuento**: importe o porcentaje, con motivo. Dos columnas en `payments` y
   el campo en el formulario. Recupera un dato que el negocio hoy pierde entero:
   cuánto descontó y por qué. Hay un precedente cerca —el canje de puntos ya
   rebaja el importe— del que conviene no separarse: que el descuento comercial y
   el de puntos se sumen de forma legible en el mismo cobro.
2. **Pago mixto**: «te doy 20.000 en efectivo y el resto con tarjeta». Es el más
   caro de los tres porque rompe la forma del cobro: hoy `method` es una columna,
   y pasa a ser una lista de importes por método. Toca el arqueo de caja (solo la
   parte en efectivo entra al cajón), el resumen diario y los informes por método.
   A cambio, deja de hacer falta inventar dos cobros sueltos, que es lo que hoy
   hace mentir al conteo de ventas del día.
3. **Propina**: línea aparte que **no** cuenta como ingreso del negocio. Duele
   sobre todo con datáfono, porque el dinero entra al negocio y hay que sacarlo
   para el profesional; sin esto, o se le regala al negocio o se apunta en papel.

**Lo decidido, y lo construido.** Los tres.

- **Descuento comercial** en columna propia, con motivo obligatorio, separado del
  de puntos para que el negocio sepa cuánto regaló por cada vía. Lo conceden
  OWNER y ADMIN; a recepción el servidor le responde 403 y la pantalla ni le
  ofrece el campo.
- **Propina** en su columna, atribuida al profesional de la cita. No es ingreso:
  no suma a las ventas ni entra en la factura, pero sí en el cajón cuando se deja
  en efectivo. Sin liquidación ni acumulado, que es lo que encadenaría con las
  comisiones.
- **Pago mixto** en líneas hijas (`payment_splits`), que suman el importe más la
  propina. El cobro se marca `MIXED` y la caja recibe **un movimiento por medio**,
  de modo que el arqueo sigue cuadrando el cajón solo contra el efectivo sin
  tocarlo. `MIXED` no entra en el catálogo de los movimientos: por el cajón el
  dinero pasa por un medio concreto.

Lo que **no** entra: corregir un cobro repartido con `PATCH /:id` —tiene varias
partes y varios movimientos detrás, así que la vía es la devolución— y el
«Método de Pago» del PDF de factura, que sigue siendo un guion fijo porque nunca
llegó a rellenarse.

---

## 9 · BS-025 · Aviso de edición simultánea ✅ (implementado)

**Qué hay.** Control de concurrencia optimista en **la ficha de cliente y los
servicios**: el formulario manda el `updatedAt` con el que cargó y el servicio
responde **409** si la fila ya cambió, con un aviso dentro del propio formulario
y un botón para recargar. El cotejo vive en `TenantCrudService.update`, así que
es un solo sitio para las dos entidades: lee la fila bloqueada dentro de una
transacción, compara y solo entonces escribe.

**La decisión de alcance, tomada.** Se cubren enteras las dos pantallas donde
varias personas editan lo mismo —incluido el guardado de la ficha configurable,
que manda el objeto completo—, y se dejan fuera la configuración del negocio, las
categorías y `PATCH /clients/me`, que tienen un solo editor. Hacerlo a medias
dentro de una misma pantalla era lo que había que evitar: el usuario aprende que
el producto avisa y confía en que avisará siempre.

**Dos cosas que aparecieron al construirlo.** Que la marca no se puede comparar
en SQL —la columna guarda microsegundos y al navegador llegan milisegundos, así
que el `WHERE` daría conflicto siempre—, y que el 409 necesitaba código propio
(`EDICION_SIMULTANEA`) para no confundirse con el del contacto repetido, que ya
existía en la misma pantalla y se resuelve al revés: uno recargando, el otro
corrigiendo.

**Cómo se sabe que sirvió.** Nadie se entera de que el teléfono era el viejo
cuando ya está llamando al cliente.

---

## Lo que no está aquí

Dos cosas que el informe menciona y no tienen ficha propia, por si se quieren
recoger al planificar:

- **Comisiones por profesional.** Documentadas como ausentes y no evaluadas en la
  campaña. Es la pareja natural de BS-006: si el precio varía por profesional, el
  paso siguiente es liquidar lo que le corresponde. Y es lo que BS-005 necesita
  para poder repartir la propina.
- **La fidelización funciona y nadie la está contando.** Los puntos se acumulan
  solos y hay niveles configurables, pero en el panel del negocio no aparecen
  fuera de Configuración. Es una función de retención ya construida y sin
  escaparate — el mismo patrón que BS-002, BS-003 y BS-006, ya resueltos, que con
  ella son cuatro de los nueve hallazgos de este documento.

---

## Campaña 2026-09-04

La campaña de septiembre no trajo hallazgos marcados `[PM]`: sus 15 defectos son
todos fallos que corregir, y están cerrados en `QA-REMEDIATION-PLAN.md`. Lo que
sí trajo son **tres mejoras de producto**, que son decisiones, no defectos, y por
eso viven aquí sin implementar.

Como en la campaña anterior, cada una dice **lo que hay hoy verificado contra el
código**, no lo que el informe supuso.

### Resumen

| #   | Mejora                                     | Impacto  | Esfuerzo | Estado   |
| --- | ------------------------------------------ | -------- | -------- | -------- |
| P-1 | Buscador en el selector de cliente         | **Alto** | S        | ✅ hecha |
| P-2 | Explicar los ingresos no atribuibles       | Medio    | XS       | ✅ hecha |
| P-3 | Avisar cuando el descuento supera al cobro | Medio    | XS       | ✅ hecha |

### P-1 · Buscador en el selector de cliente ✅

**Hecho.** Agenda, Pagos y Walk-in eligen al cliente con `SelectorDeEntidad`,
que busca contra el servidor en vez de cargar la cartera entera.

**Lo que hay hoy.** En _Agenda_ y en _Pagos_ el cliente se elige en un `<select>`
plano que carga la cartera entera y solo se recorre con el desplegable. La
pantalla de _Clientes_ **sí** tiene un buscador bueno —tolerante a tildes y
mayúsculas, y desde esta tanda también a los alias de una fusión y a cualquier
formato del teléfono (BS-033, BS-034)—, así que la capacidad existe y está
probada; lo que no se ha hecho es llevarla a donde más se usa.

**Por qué importa.** Es el punto en el que el producto deja de ser usable justo
cuando el negocio empieza a valer como cliente: con 3.000 fichas —un salón de
tres años— cobrar exige bajar por una lista de 3.000 nombres con la clienta
delante esperando. Y arrastra un coste de red que hoy no se ve, porque el
`<select>` pide la cartera completa cada vez que se abre el formulario.

**Coste.** S. El endpoint ya pagina y ya busca; el trabajo es un componente de
selección con búsqueda, reutilizable en las dos pantallas.

### P-2 · Explicar los ingresos no atribuibles ✅

**Hecho (BS-086), con un cambio sobre la propuesta.** No hay fila «Sin
profesional asignado»: el ingreso de cada profesional es el precio de lo que
atendió y el total es lo cobrado, así que la diferencia mezcla cobros sin cita,
descuentos, devoluciones y citas sin cobrar, y puede ir en los dos sentidos.
Bajo la tabla se dice cuánto suma el equipo, cuánto se cobró y de dónde sale
la diferencia.

**Lo que hay hoy.** El informe del periodo muestra «Total del periodo $686.000»
junto a «Ana Restrepo · $30.000» sin decir que la diferencia son cobros sin cita.
Los números **son correctos** —la atribución por profesional cuadra con el conteo
manual—, pero un dueño puede leer que su mejor profesional aporta el 4 % del
negocio.

**Nota.** Parte de ese vacío lo alimentaba **BS-035**: con el walk-in roto, la
clientela sin cita volvía a registrarse como cobro suelto. Corregido ese fallo,
la diferencia debería encogerse sola, así que conviene volver a medirla antes de
decidir el tamaño de la mejora.

**Propuesta.** Una fila «Sin profesional asignado · $656.000» en el ranking, para
que deje de parecer roto.

**Coste.** XS.

### P-3 · Avisar cuando el descuento supera al cobro ✅

**Hecho (BS-087), como regla y no como aviso.** Desde BS-QA-015 el servidor
rechaza el descuento mayor que el importe; el formulario ahora lo dice bajo el
campo, con el tope, y no deja enviar hasta corregirlo.

**Lo que hay hoy.** Se acepta un descuento de $50.000 sobre un cobro de $10.000.
El cálculo es correcto y está bien modelado: el importe es lo que se cobró y el
descuento es una anotación de margen, así que el total del día subió solo
$10.000. El descuento ya exige motivo escrito y lo concede solo el dueño o un
administrador, nunca recepción (BS-005).

**Lo que falta.** Nada relaciona las dos cifras, así que el margen declarado se
puede falsear sin que salte nada.

**Propuesta.** Un aviso —no un bloqueo— cuando el descuento supere al importe
cobrado. Que sea aviso y no regla es deliberado: hay cortesías legítimas que
superan el cobro, y convertirlo en error dejaría al mostrador sin salida.

**Coste.** XS.

### Lo que no está aquí

El **responsive** que el informe no pudo medir no es una propuesta de producto:
es cobertura de QA pendiente. Queda anotado en `QA-REMEDIATION-PLAN.md`.

## Campaña 2026-12-13

Punto 5 de la auditoría del 2026-10-25, recogido en la auditoría integral
(`QA-REPORT-BeautySpot-2026-12-13`). No son defectos sino producto que no
existe. Lo que el código hace hoy está comprobado contra el repositorio.

### P-4 · Recordatorios por WhatsApp 📋

**Lo que hay hoy.** Los recordatorios salen por correo y en la app.
`WHATSAPP` existe solo como valor del enum `notifications_channel_enum` en la
migración inicial de notification: ningún código lo usa ni hay proveedor
integrado.

**Propuesta.** Un canal de WhatsApp (API oficial de Meta o un proveedor como
Twilio) para la confirmación y el recordatorio de la víspera, que es donde se
pierden las citas.

**Coste.** L (proveedor, plantillas aprobadas, opt-in del cliente, coste por
mensaje).

### P-5 · Suscripción del SaaS 📋

**Lo que hay hoy.** `businesses.planId` existe como columna anulable y nada la
lee ni la escribe. No hay planes, límites, cobro recurrente ni período de
prueba: todo negocio tiene todo.

**Propuesta.** Planes con límites (sedes, profesionales, funciones), cobro
recurrente y un estado de la suscripción que la interfaz respete.

**Coste.** L.

### P-6 · Anticipos con pasarela de pago 📋

**Lo que hay hoy.** Los cobros son manuales (efectivo, tarjeta, transferencia
anotados a mano). No hay integración con ninguna pasarela (Wompi, MercadoPago).

**Propuesta.** Cobrar un anticipo al reservar desde el marketplace, para bajar
las inasistencias, con webhook de confirmación y reembolso por la misma vía.

**Coste.** L. Conviene después de BS-128 (reembolso parcial) y BS-116 (entrega
de eventos), porque la pasarela depende de los dos.

### P-7 · Facturación electrónica DIAN 📋

**Lo que hay hoy.** Las facturas son un PDF propio con serie y numeración
internas. No hay integración con la DIAN ni con un proveedor tecnológico (CUFE,
XML UBL, validación previa).

**Propuesta.** Emitir factura electrónica válida a través de un proveedor
autorizado. Requiere que los datos fiscales nunca degraden (BS-134).

**Coste.** L.

### P-8 · Comisiones de los profesionales 📋

**Lo que hay hoy.** No hay ningún cálculo ni configuración de comisiones. La
cita sí guarda el profesional de cada servicio y el cobro anota a quién va la
propina (`propina_profesional_id`), así que el dato base existe repartido entre
booking y payment.

**Propuesta.** Un porcentaje o un fijo por profesional y servicio, y un reporte
de liquidación por período.

**Coste.** M.
