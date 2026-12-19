# Plan de remediación — BeautySpot

Rama de trabajo: `fix/tanda-24-auditoria` para las tres primeras campañas y
`fix/responsive-movil` para las cuatro siguientes. Doce campañas, en orden:

1. **`QA-REPORT-BeautySpot-2026-08-22`** — 28 hallazgos `BS-001`…`BS-028`
   (1 bloqueante, 5 altos, 15 medios, 7 bajos). Cerrada.
2. **`QA-REPORT-BeautySpot-2026-09-04`** — 15 hallazgos `BS-029`…`BS-043`
   (7 altos, 7 medios, 1 bajo). Cerrada.
3. **Auditoría de código 2026-09-13** — 16 hallazgos `BS-044`…`BS-059`
   (4 altos, 11 medios, 1 bajo). Al final del documento. Sin informe previo:
   los hallazgos salen de leer el repositorio, no de recorrer la interfaz.
4. **Uso desde el celular 2026-10-24** — 17 hallazgos `BS-060`…`BS-076`
   (8 altos, 8 medios, 1 bajo).
5. **Pendientes del informe UX/UI 2026-09-10 y de las propuestas** — 13
   hallazgos `BS-077`…`BS-089` (6 medios, 7 bajos).
6. **Correos 2026-10-24** — 8 hallazgos `BS-090`…`BS-097` (2 altos, 4 medios,
   2 bajos).
7. **Imágenes 2026-10-24** — 7 hallazgos `BS-098`…`BS-104` (3 altos, 3 medios,
   1 bajo).
8. **Seguridad del runtime 2026-10-24** — 2 hallazgos `BS-105`…`BS-106` (1 alto,
   1 bajo), en la rama
   `chore/node-26`.
9. **Cumpleaños del cliente 2026-10-25** — 1 hallazgo `BS-107` (medio), en la
   rama `feat/cumpleanos-del-cliente`.
10. **Fondo del diálogo 2026-10-25** — 1 hallazgo `BS-108` (alto), en la rama
    `fix/fondo-del-dialogo`. Al final del documento.
11. **Toma de cuentas 2026-10-25** — 6 hallazgos `BS-109`…`BS-114` (crítico de
    seguridad), en la rama `fix/toma-de-cuentas`. Punto 1 de la auditoría del
    2026-10-25. Sin informe previo: salen de leer el repositorio.
12. **`QA-REPORT-BeautySpot-2026-12-13`** · auditoría integral — 69 hallazgos
    `BS-115`…`BS-183` (4 críticos, 25 altos, 34 medios, 6 bajos), en los grupos
    `G10`…`G19`. Recoge los puntos 2 a 4 de la auditoría del 2026-10-25. Al final
    del documento.

Estados: ⬜ pendiente · 🟨 en curso · ✅ corregido y verificado · 📋 propuesta `[PM]` (no se implementa) · ❓ necesita aclaración

## Decisiones tomadas

| Tema    | Decisión                                                                          |
| ------- | --------------------------------------------------------------------------------- |
| BS-001  | Implementar `PATCH /payments/:id` con traza y ajuste del movimiento de caja       |
| BS-025  | Los campos modificados primero; el 409 optimista después, en clientes y servicios |
| BS-020  | Normalizar a E.164 de aquí en adelante, **sin** migración de datos                |
| Rama    | Todo se acumula en `fix/tanda-22-next-16`; el PR lo abre el usuario               |
| Esquema | Aprobadas 3 columnas aditivas en `payments` para la traza de BS-001               |
| BS-012  | Los minutos de madrugada cuentan en el **día natural**, no en el de apertura      |
| BS-019  | Recepción pasa a poder **leer** el horario; escribirlo sigue en OWNER/ADMIN       |
| BS-023  | Columna `published_at`: «Recién llegados» mide la llegada al escaparate           |

## Agrupación por causa raíz

Los 28 hallazgos se reducen a 9 causas. Corregir la causa cierra todos sus hallazgos.

| Causa                                                                          | Hallazgos                                   |
| ------------------------------------------------------------------------------ | ------------------------------------------- |
| G1 · Componente de servidor que ejecuta hooks de cliente                       | BS-022                                      |
| G2 · El cliente reenvía la entidad entera que recibió de la API                | BS-015, BS-025                              |
| G3 · El texto crudo del framework llega al usuario                             | toasts de BS-001 y BS-015                   |
| G4 · Las métricas se derivan de las filas presentes, no del rango ni del total | BS-009, BS-010                              |
| G5 · La regla de negocio vive solo en el cliente                               | BS-004, BS-016, BS-026                      |
| G6 · Los minutos de madrugada se atribuyen a dos días                          | BS-012 (denominador de BS-011)              |
| G7 · La vista Semana es un componente aislado con estado propio                | BS-017, BS-019                              |
| G8 · El escaparate ordena por el criterio equivocado                           | BS-023                                      |
| G9 · Tildes ausentes en textos de cara al usuario                              | BS-014, BS-023, BS-024(texto), deuda visual |

## Tablero

| ID     | Sev        | Módulo           | Causa raíz                                                                                   | Esfuerzo | Riesgo | Lote | Estado |
| ------ | ---------- | ---------------- | -------------------------------------------------------------------------------------------- | -------- | ------ | ---- | ------ |
| BS-022 | Bloqueante | Marketplace      | G1 · `business-profile.tsx` ejecuta 5 `useApiPublic` sin `"use client"` (lo quitó `62cde4f`) | XS       | Bajo   | 1    | ✅     |
| BS-015 | Alta       | Configuración    | G2 · el formulario siembra con la entidad y la reenvía; el DTO rechaza los campos de más     | S        | Bajo   | 2    | ✅     |
| BS-001 | Alta       | Pagos            | Ruta `PATCH /payments/:id` inexistente                                                       | M        | Medio  | 2    | ✅     |
| BS-009 | Alta       | Métricas         | G4 · numerador filtrado por `ventas > 0`, denominador sin filtrar                            | M        | Medio  | 3    | ✅     |
| BS-002 | Alta       | Pagos            | Falta pantalla; `POST /:id/refund` ya existe                                                 | M        | —      | 6    | ✅     |
| BS-003 | Alta       | Facturación      | Falta pantalla; backend completo con PDF                                                     | M        | —      | 6    | ✅     |
| BS-011 | Media      | Métricas         | `CapacidadWorker` no materializa hasta la primera hora                                       | S        | Bajo   | 3    | ✅     |
| BS-012 | Media      | Agenda           | G6 · el tramo que cruza medianoche se cuenta en dos días                                     | S        | Medio  | 3    | ✅     |
| BS-010 | Media      | Dashboard        | G4 · la serie se arma con las filas existentes                                               | XS       | Bajo   | 3    | ✅     |
| BS-020 | Media      | Clientes         | `normalizarTelefono` no reconcilia el prefijo internacional                                  | S        | Medio  | 4    | ✅     |
| BS-004 | Media      | Pagos            | G5 · `@Min(0)` admite el cobro de cero                                                       | XS       | Bajo   | 4    | ✅     |
| BS-026 | Media      | Clientes         | G5 · `name` sin `trim` ni `@IsNotEmpty`                                                      | XS       | Bajo   | 4    | ✅     |
| BS-016 | Media      | Agenda           | G5 · `markNoShow` no comprueba la fecha; `complete` sí                                       | XS       | Bajo   | 4    | ✅     |
| BS-025 | Media      | Transversal      | G2 · el formulario envía todos los campos                                                    | S        | Bajo   | 4    | ✅     |
| BS-024 | Media      | Marketplace      | Texto: promete un correo a quien no lo dejó (la regla es `[PM]`)                             | XS       | Bajo   | 4    | ✅     |
| BS-007 | Media      | Servicios        | Categoría del catálogo y campo libre `category` pintados igual                               | S        | Bajo   | 5    | ✅     |
| BS-017 | Media      | Agenda           | G7 · `CalendarView` no recibe bloqueos                                                       | S        | Bajo   | 5    | ✅     |
| BS-005 | Media      | Pagos            | Sin descuento, propina ni pago mixto                                                         | L        | —      | 6    | ✅     |
| BS-006 | Media      | Servicios/Equipo | El precio no varía por profesional                                                           | L        | —      | 6    | ✅     |
| BS-013 | Media      | Agenda           | No hay alta de walk-in retroactivo                                                           | M        | —      | 6    | ✅     |
| BS-021 | Media      | Clientes         | No hay fusión de fichas                                                                      | M        | —      | 6    | ✅     |
| BS-028 | Media      | Onboarding       | El tipo de negocio no siembra nada                                                           | S        | —      | 6    | ✅     |
| BS-008 | Baja       | Caja             | El KPI «Total esperado» queda visible tras el modal                                          | XS       | Bajo   | 5    | ✅     |
| BS-014 | Baja       | Métricas         | G9 · cabeceras del CSV sin tildes; variación vacía                                           | XS       | Bajo   | 5    | ✅     |
| BS-018 | Baja       | Agenda           | Las citas solapadas no reparten el ancho                                                     | S        | Bajo   | 5    | ✅     |
| BS-019 | Baja       | Agenda           | G7 · `CalendarView` tiene su propio `weekOffset`                                             | S        | Bajo   | 5    | ✅     |
| BS-023 | Baja       | Marketplace      | G8 · `findRecent` ordena por completitud; `findTopRated` no exige reseñas                    | S        | Bajo   | 5    | ✅     |
| BS-027 | Baja       | Accesibilidad    | Las tarjetas usan `focus-within` en vez de `focus-visible`                                   | XS       | Bajo   | 5    | ✅     |

---

## Lote 1 — Desbloquear el PR ✅

### BS-022 · La ficha pública del negocio no carga ✅

**Causa raíz.** `apps/frontend/src/app/marketplace/business/[slug]/business-profile.tsx`
llama cinco veces a `useApiPublic` (L57, L67, L72, L95, L103) y el commit `62cde4f`
le quitó la directiva `"use client"`, así que Next lo renderiza en el servidor y
falla al invocar un hook de cliente.

**Corrección.** Devolver `"use client"` a ese archivo. La intención del commit se
conserva igualmente: `page.tsx` ya resuelve el perfil en el servidor con
`fetchPublic` y lo pasa como `initialProfile`, que SWR usa de `fallbackData`, de
modo que la primera pintura y la metadata siguen siendo de servidor.

**Barrido de la regresión.** De los cinco archivos a los que `62cde4f` quitó la
directiva, las cuatro secciones (`location`, `services`, `story`, `team`) no usan
hooks y quedan correctamente como componentes de servidor.

**Archivos tocados**

- `apps/frontend/src/app/marketplace/business/[slug]/business-profile.tsx` — directiva restaurada.
- `apps/frontend/src/lib/use-crud-resource.ts` — misma causa, detectado por la prueba nueva (ver Hallazgos nuevos #1).
- `apps/frontend/src/__tests__/directiva-de-cliente.test.ts` — **nuevo**, guarda de la causa G1.
- `apps/frontend/src/app/marketplace/business/[slug]/__tests__/business-profile.test.tsx` — **nuevo**, renderiza la ficha publicada.

**Cómo verificarlo**

- `cd apps/frontend && npx jest directiva-de-cliente` — falla si un archivo con
  hooks pierde la directiva. Comprobado: revirtiendo BS-022 la prueba señala el
  archivo por su ruta.
- `cd apps/frontend && npx jest business-profile` — la ficha publicada pinta
  nombre, servicios, equipo y el acceso a reservar.
- Manual: `/marketplace/business/<slug>` muestra la ficha, no «No se pudo cargar esta sección».

> **Nota sobre el valor de cada prueba.** La prueba de render **no** habría
> detectado BS-022: Jest no aplica la frontera servidor/cliente, así que el
> componente roto se renderiza igual en jsdom. La que cubre el fallo es la guarda
> de la directiva, que mira el código fuente. La de render cubre lo otro que pedía
> el informe: que la ficha publicada se pinte de punta a punta.

**Suite:** 53 suites / 410 pruebas en verde (`npx jest` en `apps/frontend`).

---

## Lote 2 — Los tres fallos de contrato cliente-servidor ✅

### BS-015 · El horario del negocio se guarda una vez y nunca más ✅

**Causa raíz.** El formulario se sembraba con las entidades tal como llegan de la
API y las reenviaba enteras. `businessHourSchema` declara `id`, así que Zod lo
conserva al validar (los demás campos de la entidad sí los descarta), y el
`ValidationPipe` global tiene `forbidNonWhitelisted: true`: ese único campo de
más basta para un 400. Un negocio virgen guardaba bien la primera vez —no había
`id` todavía— y no volvía a poder cambiarlo nunca.

**Corrección.** La siembra pasa por `sembrarHorarios`, que copia solo los campos
del DTO, y el estado del formulario se tipa como `BusinessHourForm`
(`Omit<BusinessHour, "id">`), de modo que el compilador impide que el campo
vuelva a colarse. La regla queda fuera del componente y por tanto es probable.

**Archivos tocados:** `settings/schemas.ts` (`BusinessHourForm`, `sembrarHorarios`),
`settings/page.tsx`, `settings/hours-tab.tsx`,
`settings/__tests__/sembrar-horarios.test.ts` (**nuevo**).

**Cómo verificarlo:** `npx jest sembrar-horarios`. Comprobado que las dos pruebas
de forma fallan si la función devuelve la entidad guardada tal cual. Manual:
guardar horarios, recargar y **volver a guardar**.

### BS-025 · Dos ediciones a la vez ✅

**Causa raíz.** Misma que BS-015 vista del otro lado: la ficha de cliente enviaba
todos los campos, así que guardar desde una pestaña con datos viejos revertía en
silencio lo que otra persona acababa de guardar.

**Corrección, en dos pasos.** Primero la versión mínima: `openEdit` guarda la
ficha tal como se cargó y `cambiosDelCliente` compara para enviar solo lo
modificado; sin cambios no se llama al servidor. Eso acotó el choque al mismo
campo, donde la última escritura seguía ganando en silencio.

Después la detección de conflicto, que era el resto del hallazgo: el formulario
manda el `updatedAt` con el que cargó, `TenantCrudService.update` lo coteja con
la fila bloqueada dentro de una transacción y responde **409** si ya no coincide.
Alcance decidido: **la ficha de cliente y los servicios**, enteros —también el
guardado de la ficha configurable, que manda el objeto completo—; la
configuración del negocio, que edita una sola persona, se queda fuera a
propósito, igual que las categorías (`CatalogoTenantService` tiene su propio
`update`) y `PATCH /clients/me`.

Tres decisiones que no se ven en el diff:

- **La marca se compara en JavaScript, no en un `WHERE updated_at = …`.** La
  columna es `timestamptz` (microsegundos) y lo que viaja al navegador y vuelve
  llega en milisegundos: el `WHERE` daría 409 siempre en las filas con
  microsegundos. Los dos lados se comparan tras el mismo redondeo del driver.
- **El 409 lleva código propio** (`EDICION_SIMULTANEA`, en `shared-constants`
  porque lo escribe el backend y lo lee el navegador). El otro 409, el del
  contacto repetido, se resuelve corrigiendo el formulario; este, recargando.
- **El aviso va dentro del formulario, no en un toast.** El que se va solo deja
  a quien guardaba sin saber qué pasó con lo que escribió, y aquí hay algo que
  decidir: lo escrito sigue en pantalla hasta que se pulsa Recargar.

**Archivos tocados:** `nest-common/database/tenant-crud.service.ts` (+ spec),
`shared-constants/index.ts`, `core-service` clientes y servicios (controlador,
servicio y DTO de cada uno, + specs),
`core-service/src/test/edicion-simultanea.int-test.ts` (**nuevo**),
`lib/api-error.ts`, `lib/api.ts`, `components/ui/aviso-de-conflicto.tsx`
(**nuevo**), `clients/` y `services/` (schemas, página y diálogo de cada uno),
`clients/__tests__/aviso-de-edicion-simultanea.test.tsx` (**nuevo**) y las
pruebas de `lib` de las tres funciones tocadas.

**Cómo verificarlo:** `npm run test:int --workspace @beautyspot/core-service`
(`edicion-simultanea`) es el que demuestra lo de la precisión contra Postgres.
Manual: la misma ficha en dos pestañas, guardar el teléfono en una y el nombre
en la otra.

### BS-001 · «Editar pago» llamaba a una ruta que no existe ✅

**Causa raíz.** El frontend llamaba `PATCH /payment/payments/:id`, que el
controlador no expone.

**Corrección** (decidida: implementar la ruta). `PATCH /payments/:id` en
payment-service, con estas reglas:

- Solo un cobro `COMPLETED`.
- **Solo mientras la sesión de caja que recogió el cobro siga abierta.** Cerrada
  la caja el arqueo ya está firmado y reescribir el importe lo descuadraría hacia
  atrás sin que nadie lo note; el rechazo remite a la devolución.
- El movimiento de caja se ajusta en la misma transacción, con el bloqueo
  pesimista de la sesión que ya usaba el cobro. Si el método deja de ser efectivo
  el movimiento se borra (la sesión no está arqueada, así que no se falsea nada);
  si pasa a serlo, se registra la entrada.
- Traza en `edited_at` / `edited_by` / `edit_reason`, con el motivo obligatorio.

**Consecuencia que hubo que resolver, y conviene señalarla:** permitir cambiar el
importe sin avisar a nadie habría creado exactamente el descuadre que castiga
BS-009, porque analytics ya sumó el importe viejo a `daily_metrics`. Se añadió el
evento `payment.payment.corrected`, que lleva **la diferencia** y **el día del
cobro original** —no el día en que se corrige— y un consumidor en analytics que
ajusta los ingresos de ese día sin tocar el contador de ventas, porque la venta
es la misma.

**Esquema.** Migración `1700000000018-CorreccionDeCobros`, aditiva y con las tres
columnas anulables, más su declaración en la entidad (doble declaración, como
exige el repositorio).

**Archivos tocados:** `payments.controller.ts` (`UpdatePaymentDto`, `PATCH :id`),
`payments.service.ts` (`correctPayment`, `ajustarCajaDeLaCorreccion`),
`payment.entity.ts`, la migración, `packages/event-types/src/index.ts`,
`analytics-event-listeners.service.ts`, `payments.service.spec.ts`,
`dashboard/payments/{page,payment-dialogs,schemas}.tsx`, `docs/API.md`.

### BS-004 · Cobro de $0 como «Completado» ✅

**Aclaración que cambió el arreglo previsto.** El informe pedía `@IsPositive` en
el DTO, pero `amount` es lo que el cliente paga **después** del descuento por
puntos: un servicio cubierto entero con puntos es legítimamente cero. La regla es
cruzada, así que vive en el servicio: se rechaza el cero **salvo** si hay puntos
canjeados. En el formulario el mínimo es 1, y 0 solo cuando se canjean puntos.

### G3 · El aviso de error ya no vuelca el texto del framework ✅

Dos reglas nuevas en `mensajeDeError`, cada una con su porqué: un `message` con
forma de ruta de Nest (`Cannot PATCH /…`) se trata como opaco, y los detalles de
validación sin redactar (`… should not exist`) se descartan por ser un desajuste
de contrato y no algo que el usuario pueda corregir. Se añadió además
«Error de validación» a la lista de mensajes opacos: es el título que acompaña a
los detalles y por sí solo repite el código de estado. Los motivos que el backend
sí redacta en español siguen llegando intactos.

**Suite al cerrar el lote:** `npm run build` en verde (15/15, incluida la
compilación de producción del frontend) y `npm run test:coverage` **exit 0** —
183 suites, **2382 pruebas**, cobertura 92.28 sentencias / 93.5 líneas /
82.37 funciones / 81.09 ramas, por encima de los cuatro pisos.

---

## Lote 3 — Que las cifras no mientan ✅

Los cuatro se resumen en lo mismo: la métrica prefiere publicar un número
plausible antes que admitir que no lo tiene.

### BS-012 · La capacidad cuenta dos veces la madrugada ✅

**Decisión previa.** El informe admitía dos reglas —atribuir la madrugada al día
de apertura o al día natural— y proponía la primera. Se implementa la **segunda**,
porque es la que el resto del sistema ya aplica: `calcularFranjas`
(`availability-query.service.ts:536`) descarta los inicios pasada la medianoche y
los ofrece bajo el día siguiente, así que una cita de la jornada del viernes a las
00:30 se guarda con fecha **sábado** y `minutos_vendidos` —el numerador de la
ocupación— cae en sábado. Con la regla del día de apertura el denominador del
sábado dejaría fuera esa madrugada mientras el numerador la incluye, y la
ocupación podría pasar del 100 %.

**Causa raíz.** `capacidadDelDia` mezclaba las dos escalas: contaba la jornada
propia con `finExtendido` (hasta las "26:00") **y además** le sumaba el arrastre
del día anterior. Los minutos de madrugada entraban dos veces.

**Corrección.** `minutosDisponibles` recorta cada trozo en la medianoche
(`hastaMedianoche`). La madrugada la sigue aportando el arrastre del día que la
abre, una sola vez.

| Día (horario Vi–Sá 20:00–02:00, Do cerrado) | Antes | Ahora |
| ------------------------------------------- | ----- | ----- |
| Lunes 09:00–20:00                           | 660   | 660   |
| Viernes                                     | 360   | 240   |
| Sábado                                      | 480   | 360   |
| Domingo (cerrado, con la madrugada del sáb) | 120   | 120   |
| **Semana**                                  | 3.600 | 3.360 |

El viernes y el domingo se apartan de la tabla del informe justo por la regla
elegida: la semana suma los 3.360 minutos reales en los dos casos, y lo que
cambia es en qué día cae cada madrugada.

**Archivos tocados:** `booking-service/.../availability-query.service.ts`,
`availability-query.service.spec.ts`.

**Cómo verificarlo:** `cd services/booking-service && npx jest availability-query`.
Comprobado que las tres pruebas nuevas de la barbería nocturna fallan si se quita
el recorte; la de la semana entera es la que fija los 720 minutos de las dos
jornadas.

### BS-011 · «Ocupación de agenda» siempre 0 % ✅

**Causa raíz.** `CapacidadWorker` solo materializaba dentro de un `setInterval` de
una hora, sin pasada en `onModuleInit`: un servicio que se reinicia antes nunca
llegaba a escribir en `capacity_daily`.

**Corrección.** `onModuleInit` hace una primera pasada (`pasada()`, cuyo fallo se
registra y no se propaga, para no tumbar el arranque) y deja el intervalo. Y la
ocupación deja de ser un cero mudo: `ocupacion` responde `null` cuando no hay ni
un minuto de capacidad materializada, y la pantalla escribe «Sin datos aún» en vez
de «0 %», que es lo que el informe pedía distinguir.

**Archivos tocados:** `capacidad.worker.ts`, `dashboard.service.ts`,
`analytics/textos.ts` (**nuevo**), `analytics/page.tsx`, `lib/schemas/kpis.ts`, y
los `.spec` de los tres primeros más `analytics/__tests__/textos.test.ts`
(**nuevo**).

### BS-009 · El ticket medio publica una cifra falsa ✅

**Causa raíz.** El numerador filtraba por `ventas > 0`
(`SUM(total_revenue) FILTER (WHERE m.ventas > 0)`), así que un día con ingresos
cuyo contador de ventas se quedó a cero —un consumidor caído, un reproceso— salía
del cálculo **en silencio**. Los $471.000 del 12-ago desaparecían y el ticket
quedaba en $31.000 en vez de $52.167.

**Corrección.** El filtro desaparece: el ticket es `totalRevenue / ventas` sobre
el periodo entero. Y el descuadre deja de esconderse — la consulta cuenta los
`diasDescuadrados` (`COUNT(*) FILTER (WHERE m.ventas = 0 AND m.total_revenue > 0)`)
y, mientras haya alguno, `avgTicket` responde `null` con `ticketDescuadrado: true`.
La pantalla lo dice con palabras: «Sin calcular: hay ingresos sin cobro asociado»,
que es distinto de «Sin cobros aún».

El mismo criterio se aplica en las dos superficies que lo publican, `dashboard`
(el panel y Reportes) y `reports/revenue`, para que no puedan discrepar.

**Archivos tocados:** `dashboard.service.ts`, `reports.service.ts`, sus `.spec`,
`analytics/textos.ts`, `lib/schemas/kpis.ts`.

**Nota.** Esto hace visible el descuadre, no lo repara. La causa que lo produce
sigue anotada como hallazgo nuevo #6 (analytics sella la métrica con el día de
proceso, no con el del cobro) y no se ha tocado en este lote.

### BS-010 · «Ingresos últimos 7 días» se salta los días sin fila ✅

**Causa raíz.** Dos fallos en `getRevenueChart`. La serie se armaba mapeando las
filas encontradas, así que un día sin actividad no tenía fila y desaparecía del
eje; y el rango pedía `fechaHaceDias(zona, days)`, que con `days = 7` abre una
ventana de **ocho** días —de ahí la barra del 15-ago.

**Corrección.** El rango es `days - 1` hacia atrás, hoy incluido, y la serie
recorre el rango rellenando con cero los días sin fila.

**Archivos tocados:** `dashboard.service.ts`, `dashboard.service.spec.ts`.

**Cómo verificarlo:** `cd services/analytics-service && npx jest dashboard.service`.
Las tres pruebas de `getRevenueChart` fijan la fecha del sistema, de modo que el
rango es comprobable: siete puntos del 10 al 16, con los huecos a cero.

**Suite al cerrar el lote:** `npm run build` en verde y `npm run test:coverage`
**exit 0** — 184 suites, **2401 pruebas**, cobertura 92.37 sentencias /
93.60 líneas / 82.53 funciones / 81.56 ramas, por encima de los cuatro pisos.

---

## Lote 4 — Las reglas que solo vivían en la pantalla ✅

Tres de los cuatro son la misma causa **G5**: la interfaz respeta la regla y el
servicio no, así que cualquier integración, reintento o llamada directa la salta.

### BS-020 · El mismo teléfono con y sin prefijo país crea dos clientes ✅

**Causa raíz.** `normalizarTelefono` quitaba separadores y conservaba el `+`,
pero no reconciliaba el prefijo internacional: `+573009998877`,
`00573009998877` y `3009998877` eran tres cadenas distintas y el cotejo comparaba
por igualdad. Y `ClientsService.update` no normalizaba ni cotejaba nada, así que
**editar** el teléfono esquivaba el control entero — la mitad del hallazgo que el
informe no llegó a probar.

**Corrección.** Tres piezas y media:

- `normalizarTelefono` devuelve E.164: resuelve el `00`, respeta el `+` y aplica
  `INDICATIVO_POR_DEFECTO` (`+57`, junto a `MONEDA_POR_DEFECTO`) cuando el número
  se escribió sin él. Un número más largo que uno nacional y que no empieza por el
  indicativo se deja como está: antes no tocar un número extranjero que
  inventarle un país.
- `variantesDeTelefono` (nueva) da las formas equivalentes del mismo número. Es
  lo que hace innecesaria la migración de datos, que era la decisión tomada: una
  ficha antigua guardada sin indicativo se sigue reconociendo.
- El cotejo por variantes se aplica en los dos sitios que buscan por contacto:
  `ClientsService.buscarPorContacto` y `findExistingClient` de la ruta interna,
  que es la vía de la reserva pública.
- `update` pasa por la misma canonización y el mismo cotejo que el alta,
  excluyéndose a sí misma.

**Índice único detrás del control** (cierra el hallazgo nuevo #4). El cotejo
previo no separa dos altas simultáneas: entre la consulta y la escritura cabe
otra transacción. Se añaden `uq_clients_email_por_negocio` y
`uq_clients_telefono_por_negocio`, únicos parciales, en la entidad y en la
migración —la doble declaración que exige el repo—, dejando fuera el nulo **y la
cadena vacía**, que es lo que guarda la reserva pública del invitado sin
contacto. El 23505 se traduce con `esViolacionDeUnicidad` al mismo 409 en
castellano que ya daba el servicio.

**Archivos tocados:** `packages/shared-utils/src/index.ts` (+ spec),
`clients.service.ts` (+ spec), `internal-clients.controller.ts`,
`client.entity.ts`, `migrations/1700000000016-ContactoUnicoPorNegocio.ts`
(**nuevo**).

**Cómo verificarlo:** `npx jest index` en `packages/shared-utils` y
`npx jest clients.service` en core. Manual: alta con `3009998877` y segunda alta
con `+57 300 999 8877` → 409; editar una ficha y ponerle el teléfono de otra →
409, donde antes respondía 200.

> Antes de aplicar la migración en un entorno con datos, comprobar que no haya
> duplicados exactos ya guardados, o el `CREATE UNIQUE INDEX` falla:
>
> ```sql
> SELECT business_id, phone, count(*) FROM clients
> WHERE phone IS NOT NULL AND phone <> '' GROUP BY 1,2 HAVING count(*) > 1;
> ```

### BS-026 · Un nombre de solo espacios crea una ficha sin identidad ✅

**Causa raíz.** `name` era `@IsString @MaxLength(200)`: `"   "` es una cadena
válida.

**Corrección.** Se recorta antes de validar y se exige no vacío, en el alta y en
la edición. En el formulario, donde el `required` del campo se conformaba con
espacios, el botón de guardar no se habilita sin nombre y lo que se envía va
recortado — así, añadir espacios alrededor deja de contar como un cambio.

**Archivos tocados:** `clients/dto/client.dto.ts` (+ spec),
`clients/client-form-dialog.tsx`, `clients/page.tsx`, `clients/schemas.ts`
(+ spec).

### BS-016 · Se puede marcar «no asistió» una cita futura ✅

**Causa raíz.** `markNoShow` validaba el estado pero no la fecha; `complete` sí
la valida.

**Corrección.** La misma comprobación que `complete`, con la zona horaria del
negocio y su propio mensaje. La regla existía —el botón solo aparece cuando la
cita ya empezó— pero vivía en el cliente, y de ella cuelgan la tasa de asistencia
de los informes, el historial del cliente y el depósito por no-show previsto.

**Archivos tocados:** `appointments.service.ts` (+ spec).

### BS-024 · La confirmación promete un correo imposible ✅ (solo el texto)

**Causa raíz.** El aviso era fijo: «Recibiras un correo de confirmacion», sin
tildes y para todo el mundo, incluido quien reservó dejando solo el nombre.

**Corrección.** El aviso depende de lo que el cliente dejó: el correo con su
dirección, la llamada del negocio si solo dio teléfono, y si no dejó nada, que
anote la fecha y la hora. Exigir un contacto para reservar sigue siendo propuesta
`[PM]`.

**Archivos tocados:** `book/booking-confirmation.tsx`, `book/page.tsx`,
`book/__tests__/booking-confirmation.test.tsx` (**nuevo**).

**Suite al cerrar el lote:** `npm run build`, `npm run lint` y `npm run type-check`
en verde; `npm run test:coverage` **exit 0** — 185 suites, **2422 pruebas**.

---

## Lote 5 — Lo que la pantalla cuenta mal ✅

Ocho hallazgos menores por severidad, pero todos en pantallas de uso diario. Dos
pedían una decisión que se tomó al empezar: abrir la lectura del horario a
recepción, y guardar la fecha de publicación del perfil.

### BS-017 · Los bloqueos no se veían en la vista Semana ✅

**Causa raíz.** G7. La ruta `GET /booking/blocked-slots` solo servía un día, así
que la página solo los pedía en la vista día y `CalendarView` ni los recibía. La
semana es la pantalla con la que se responde al teléfono: la tarde de quien está
de vacaciones se veía libre.

**Corrección.** La ruta admite un `hasta` opcional (`Between`, mismo orden), la
página pide los siete días cuando está en semana, y la rejilla pinta cada bloqueo
sobre las franjas que ocupa —antes que las citas— con su motivo, de quién es y su
horario en el `title`.

**Archivos tocados:** `blocked-slots.{controller,service,dto}` (+ spec),
`calendar-view.tsx`, `appointments/page.tsx`, `docs/API.md`.

### BS-019 · Cambiar de vista perdía el día que estabas mirando ✅

**Causa raíz.** G7. `CalendarView` llevaba su propio `weekOffset`, sin relación
con el `dia` de la página que usa la vista día.

**Corrección.** La semana se deriva de `date`, que ahora es un solo estado para
las dos vistas; navegar de semana mueve ese día. Los helpers de fecha
(`desplazarDia`, `fechasDeLaSemana`) viven en `lib/utils` y los comparten las dos
vistas y la página, en vez de duplicarse.

**El domingo cerrado**, que el informe agrupaba aquí: las dos vistas marcan como
cerrados los días sin horario. Para eso `GET /core/business-hours` pasa a
admitir **RECEPTIONIST** —leer a qué hora abre el negocio no es dato sensible y
es quien atiende el teléfono la que lo necesita; escribirlo sigue siendo de dueño
y administrador—. Sin horario cargado no se afirma que nada esté cerrado.

**Archivos tocados:** `calendar-view.tsx`, `day-view.tsx`, `lib/utils.ts`,
`appointments/page.tsx`, `business-hours.controller.ts`, `docs/API.md`,
`__tests__/calendar-view.test.tsx` (**nuevo**).

### BS-018 · Las citas solapadas se tapaban ✅

**Causa raíz.** Cada cita se posicionaba con `inset-x-0.5`: todas ocupaban el
ancho entero de la columna y la última pintada quedaba encima.

**Corrección.** `repartirSolapes` agrupa las citas encadenadas por solape y
reparte el ancho en tantas columnas como haga falta, reutilizando la que ya quedó
libre. Es una función pura y se prueba como tal, además de por el render.

**Archivos tocados:** `day-view.tsx` (+ spec).

### BS-023 · El escaparate ordenaba por el criterio equivocado ✅

**Causa raíz.** G8, en dos secciones. «Recién llegados» filtraba por
`created_at` del perfil —la fila nace con el borrador, no al publicarse— y
ordenaba por completitud, que no es la antigüedad de nadie; «Mejor calificados»
no exigía reseñas, así que un negocio estrenado figuraba con la nota a cero.

**Corrección.** Columna `published_at` (aditiva, con migración que sella los ya
publicados con su `created_at`), escrita la primera vez que se publica: retirar
el perfil y volver no devuelve a nadie a la sección. La sección filtra y ordena
por ella. «Mejor calificados» exige al menos una reseña y desempata por número de
reseñas; mismo criterio en los profesionales destacados, que tenían el mismo
hueco. Y el rótulo recupera la tilde.

> La lista de excepciones de `aislamiento-de-tenant.spec.ts` pierde la entrada de
> `findTopRated`: al pasar a query builder, el barrido ya no la cuenta como
> consulta sin filtro de negocio. La prueba que vigila las excepciones huérfanas
> lo detectó sola.

**Archivos tocados:** `business-profile.entity.ts`,
`business-profiles.service.ts` (+ spec), `professional-profiles.service.ts`
(+ spec), `feed.service.ts`, `migrations/1700000000011-PublicacionDelPerfil.ts`
(**nuevo**), `aislamiento-de-tenant.spec.ts`.

### BS-007 · Categoría y etiqueta heredada pintadas igual ✅

**Causa raíz.** `CategoryBadge` ya las distinguía por variante, pero las dos
seguían siendo insignias: el filtro contaba «Sin categoría (3)» sobre tarjetas
que lucían una etiqueta bien visible.

**Corrección.** La etiqueta heredada deja de tener forma de categoría: texto con
su rótulo, diciendo que ese servicio no tiene categoría y cuál es la etiqueta. El
componente es el mismo que usan las fichas del equipo, así que las dos pantallas
quedan corregidas a la vez.

**Archivos tocados:** `ui/category-badge.tsx` (+ spec).

### BS-008 · El total esperado quedaba a la vista tras el modal ✅

**Corrección.** Mientras el modal de cierre está abierto, la tarjeta oculta la
cifra y dice por qué. El arqueo a ciegas es un control anti-fraude, y el modal ya
hacía bien su parte.

**Archivos tocados:** `cash-register/page.tsx`.

### BS-014 · El CSV sin tildes y con la variación vacía ✅

**Corrección.** Las cabeceras y los indicadores llevan sus tildes —el archivo ya
llevaba BOM UTF-8 puesto a propósito para eso—, y la variación deja de ser una
celda en blanco: «nuevo» cuando el indicador arranca de cero y un guion cuando no
hay comparación posible.

**Archivos tocados:** `analytics/export.ts` (+ spec).

### BS-027 · Las tarjetas no mostraban el foco ✅

**Causa raíz.** El anillo estaba en la tarjeta con `focus-within` y el botón que
la abre se lo quitaba con `focus:outline-none`.

**Corrección.** El anillo va en el botón y con `focus-visible`, como en el resto
del panel; de paso deja de pintarse al hacer clic con el ratón.

**Archivos tocados:** `clients/page.tsx`.

**Suite al cerrar el lote:** `npm run build`, `npm run lint` y `npm run type-check`
en verde; `npm run test:coverage` **exit 0** — 186 suites, **2451 pruebas**.

---

## Propuestas `[PM]`

Redactadas en **[QA-PROPUESTAS-PM.md](QA-PROPUESTAS-PM.md)**: los nueve hallazgos
que no son un fallo que corregir sino una función que falta — BS-002, BS-003,
BS-005, BS-006, BS-013, BS-021, BS-024 (la regla de contacto obligatorio), BS-028
y BS-025 en su versión completa (409 optimista), ordenados por impacto frente a
coste y con lo que hay que decidir en cada uno.

Al contrastarlas con el código aparecieron cuatro diferencias con lo que el
informe suponía, dos de ellas determinantes:

- **BS-006 ya está construido en el backend.** Existe `professional_services` con
  `custom_price`/`custom_duration`, sus rutas en `/core/professionals/:id/services`
  y la resolución por profesional en `/internal/services/resolve`, que la agenda
  ya usa. Falta la pantalla. Y detrás asoma un fallo real: la reserva pública
  enseña el precio del catálogo mientras booking cobra el efectivo, así que en
  cuanto alguien use tarifas propias el marketplace mostrará un precio y el
  negocio cobrará otro.
- **BS-005 no tiene nada construido.** El `discount` que el informe da por rastro
  en la entidad es un campo del payload del evento de canje de puntos; el
  descuento comercial no se guarda en ninguna parte, así que era el más barato de
  los tres y no lo es.
- **BS-002** tiene más backend del que el informe apunta (devolución parcial y
  contrapartida en caja), con dos límites que la pantalla debe respetar: la
  ventana de 30 días y que la anulación por estado no toca la caja.
- **BS-003** no puede configurar la tasa de impuesto: es la constante `IVA` de
  `shared-constants`, no un ajuste del negocio.

## Hallazgos nuevos

Detectados durante la remediación, no estaban en el informe.

1. **`apps/frontend/src/lib/use-crud-resource.ts` usaba hooks sin `"use client"`.**
   Misma causa que BS-022. Hoy no falla porque todos sus consumidores son páginas
   de cliente, así que hereda la directiva; pero el primer server component que lo
   importe reproduce el bloqueante. **Corregido** junto a BS-022, ya que es
   literalmente lo que el informe pedía barrer.
2. **`BatchUpsertDto.hours`** no declaraba `@IsArray()` ni `@ArrayMaxSize`. Un
   `hours` que no fuera array entraba en `@ValidateNested({ each: true })` sin
   garantía de forma: la validación de cada elemento no encuentra nada que
   recorrer y da el campo por bueno. **Corregido**, con un tope de 500 tramos.
3. **`BusinessHourItemDto.openTime`/`closeTime`** eran `@IsString @MaxLength(5)`
   sin patrón de hora, así que cualquier cadena de cinco caracteres llegaba al
   servicio. **Corregido**: el DTO exige la forma `HH:MM` y el rango se queda en
   `business-hours.service.ts:83`, que es quien distingue la apertura (hasta
   23:59) del cierre (hasta 24:00, el día completo) y explica cada caso.
4. **Alta de clientes sin índice único detrás.** `rechazarSiYaExiste` comprobaba
   y luego insertaba, sin índice único que lo respaldara — el resto del repositorio
   usa insertar-y-traducir-el-23505 (`esViolacionDeUnicidad`). Dos altas simultáneas
   con el mismo teléfono se colaban. **Corregido** con BS-020, que es la mitad del
   hallazgo que tenía que sostener la base de datos.
5. ~~**`PATCH /payments/:id/status` no toca la caja**: anular un pago en efectivo
   deja su entrada en el arqueo.~~ **No es alcanzable, y el hallazgo estaba mal
   planteado.** Un cobro nace `COMPLETED` —`CreatePaymentDto` no admite estado— y
   `TRANSICIONES_DE_PAGO[COMPLETED]` está vacío: un cobro completado no se puede
   anular por esa ruta. La única transición que acepta es `PENDING → CANCELLED`,
   y un cobro pendiente no se puede crear. Era **código muerto**;
   deshacer un cobro es devolverlo, y la devolución sí mueve la caja.
   **Retirada**, con su DTO, el método del servicio, el catálogo de transiciones
   que solo él usaba y su fila en `docs/API.md`.
6. **Analytics sellaba la métrica con el día de proceso, no con el del cobro**
   (`analytics-event-listeners.service.ts` usaba `hoyPara(businessId)`). Un
   evento reprocesado al día siguiente contaba en el día equivocado: es una vía
   plausible del descuadre que produce BS-009. **Corregido**: el cobro viaja con
   su `date` —igual que ya hacía la corrección— y lo que no lo traiga se fecha
   con el instante en que se emitió el evento, nunca con el de su proceso. La
   reseña, que no lleva fecha propia, se fecha también por el evento.

## Deuda técnica detectada

Anotada, **no corregida** (fuera del alcance de los hallazgos).

- **Pruebas de `login` y `registro` sensibles al tiempo.** Con el timeout por
  defecto de 5 s, en una ejecución completa en frío se agotan por contención de CPU
  (reproducido una vez; en verde al repetir y al ejecutarlas aisladas). Son las
  únicas del frontend que dependen de temporizadores reales sobre `global.fetch`.
  Merecen un timeout explícito o temporizadores falsos antes de que molesten en CI.
- **Los DTO de pagos viven dentro de `payments.controller.ts`** (L34-98), a
  diferencia de facturas y caja, que sí tienen carpeta `dto/`.
- **`collectCoverageFrom` del frontend solo mide `src/lib/**`\*\*: las páginas y
  componentes no suman ni restan cobertura, así que las correcciones de interfaz no
  quedan protegidas por la puerta de cobertura.
- **`coverage/coverage-summary.json` queda obsoleto y engaña.** Los
  `coverageReporters` de la raíz son `json, lcov, text, clover`, sin
  `json-summary`, así que ese fichero no se regenera: el que hay en `coverage/`
  es de una corrida antigua y leerlo para comprobar la puerta da cifras falsas.
  Las buenas salen de `coverage-final.json` o del propio código de salida de
  `npm run test:coverage`, que es quien decide.

---

# Campaña 2026-09-04 — `BS-029`…`BS-043`

Origen: `QA-REPORT-BeautySpot-2026-09-04.md`, ocho fases contra el navegador.
15 hallazgos: **7 Alta, 7 Media, 1 Baja**. Ninguna brecha de aislamiento ni de
permisos: la matriz de los seis roles es la que el producto declara.

El patrón que ordena la campaña es que **lo que falla está en el borde de
presentación, no en el cálculo**. El backend hace su parte y la pantalla
descarta el resultado (BS-036), no recibe los datos (BS-030, BS-035), no tiene
sitio donde pintarlos (BS-041) o los rotula mal (BS-043). Las dos excepciones
—BS-042 y el desglose del cobro repartido— sí son de backend.

## Correcciones al informe

Dos cosas que el informe daba por ciertas y el repositorio contradice:

1. **BS-031 no es una doble declaración incompleta.** `payment.entity.ts:37-40`
   **sí** declara `@Check("CHK_payments_method", …)` con `MIXED`, igual que la
   migración, así que un volumen nuevo nace bien. El `CHECK` viejo sobrevivía
   solo en un volumen de desarrollo anterior, porque `synchronize` no recrea una
   restricción que ya existe. No faltaba declararlo: faltaba que el 23514 no se
   tradujera a 500 y que alguna prueba registrara un cobro repartido.
2. **BS-032 era peor de lo descrito.** Reportes pintaba la tasa **cruda**, así
   que quitar el redondeo del backend sin tocar el frontend habría mostrado
   `66.66666666666667%`. Los dos lados iban juntos.

## Decisiones tomadas

| Tema    | Decisión                                                                                            |
| ------- | --------------------------------------------------------------------------------------------------- |
| BS-042  | Ruta autenticada `POST /booking/appointments/mine`; el usuario sale **del token**, nunca del cuerpo |
| BS-043  | El correo enseña el **motivo tipificado**; la nota se queda en el historial interno                 |
| BS-038  | `NO_SHOW` es terminal en `cancel`; no se añade acción de rectificar                                 |
| BS-037  | `byMethod` cuenta la **venta** por medio, prorrateando la propina con reparto entero que cuadra     |
| Alcance | El **responsive** queda fuera: necesita emulación de dispositivo, que este entorno no da            |

## Agrupación por causa raíz

| Causa                                                                        | Hallazgos      |
| ---------------------------------------------------------------------------- | -------------- |
| H1 · La pantalla rehace un cálculo que el backend ya le entrega              | BS-036         |
| H2 · Respuesta paginada validada como array plano, y el fallo pintado vacío  | BS-030         |
| H3 · Petición condicionada al estado del formulario equivocado               | BS-035         |
| H4 · El `Input` compartido no blinda el campo numérico                       | BS-040         |
| H5 · La rejilla de la semana tiene la franja de horas fija                   | BS-041         |
| H6 · El reparto no llega a las superficies que agrupan por `payments.method` | BS-037         |
| H7 · La entrada sin validar llega cruda hasta Postgres                       | BS-039, BS-031 |
| H8 · La búsqueda de clientes ni normaliza el término ni mira los alias       | BS-033, BS-034 |
| H9 · `cancel` usa lista negra donde el resto usa lista blanca                | BS-038         |
| H10 · El correo toma el campo equivocado y no formatea                       | BS-043         |
| H11 · Un instante UTC crudo en una superficie que las demás localizan        | BS-029         |
| H12 · Precisión perdida en el backend y formato divergente en dos pantallas  | BS-032         |
| H13 · No hay ruta autenticada de reserva para el cliente                     | BS-042         |

## Tablero

| ID     | Sev   | Módulo         | Causa | Esfuerzo | Lote | Estado |
| ------ | ----- | -------------- | ----- | -------- | ---- | ------ |
| BS-040 | Alta  | Caja / Pagos   | H4    | XS       | 1    | ✅     |
| BS-039 | Media | Transversal    | H7    | M        | 1    | ✅     |
| BS-031 | Alta  | Pagos          | H7    | S        | 1    | ✅     |
| BS-036 | Alta  | Caja           | H1    | S        | 2    | ✅     |
| BS-037 | Media | Pagos          | H6    | M        | 2    | ✅     |
| BS-029 | Media | Pagos          | H11   | XS       | 2    | ✅     |
| BS-035 | Alta  | Agenda         | H3    | XS       | 3    | ✅     |
| BS-041 | Alta  | Agenda         | H5    | M        | 3    | ✅     |
| BS-038 | Media | Agenda         | H9    | XS       | 3    | ✅     |
| BS-033 | Media | Clientes       | H8    | S        | 4    | ✅     |
| BS-034 | Media | Clientes       | H8    | S        | 4    | ✅     |
| BS-030 | Alta  | Facturación    | H2    | S        | 5    | ✅     |
| BS-032 | Baja  | Métricas       | H12   | S        | 5    | ✅     |
| BS-042 | Alta  | Marketplace    | H13   | L        | 6    | ✅     |
| BS-043 | Media | Notificaciones | H10   | M        | 7    | ✅     |

## Lote 1 — Transversal ✅

### BS-040 · La rueda del ratón cambia los importes ✅

Un `input[type=number]` enfocado trata la rueda como un tick del selector, así
que bajar por la página para pulsar _Cerrar caja_ —la única forma de cerrarla—
restaba pesos al conteo sin que nadie lo tecleara. El `Input` compartido suelta
el foco al girar la rueda, lo que cubre **los 22 campos de dinero** de una vez y
los que vengan. Encadena el `onWheel` que le pasen, para no pisar a quien lo use.

### BS-039 · Un id mal formado responde 500 ✅

Dos capas, porque el hallazgo es de clase:

- `ParseUUIDPipe` en los parámetros que son identificadores, en **18
  controladores** de booking, core y payment. Quedan fuera a propósito los
  `@Param("slug")` de `businesses` y `public`, y el `publicId` de `images`, que
  es una clave de S3.
- Como red de seguridad, el filtro compartido traduce ahora **22P02 → 400**
  («El identificador no es válido») y **23514 → 400** nombrando la restricción,
  junto a `esViolacionDeUnicidad`. Un `QueryFailedError` no es `HttpException`,
  así que caía al 500 genérico.

### BS-031 · El pago mixto responde 500 ✅

Ver _Correcciones al informe_: no había nada que declarar. Lo que faltaba era la
traducción del 23514 (arriba, que hace legible el rechazo) y **una prueba de
integración que registre un cobro repartido contra Postgres real** —
`cobro-repartido.int-test.ts`: `MIXED` admitido, dos líneas en `payment_splits` y
un solo movimiento de efectivo en el cajón—. Es lo único que lo habría detectado.

## Lote 2 — Caja y pagos ✅

### BS-036 · El cobro repartido descuadra la caja ✅

El backend hacía lo correcto: `getSessionSummary` ya devolvía `expectedTotal`
contando **solo** el efectivo y lo anotado a mano, más `porMetodo`. La pantalla
descartaba ese cálculo y rehacía la suma de todos los movimientos sin mirar el
medio, así que la parte con datáfono entraba en el cajón y el arqueo exigía
justificar un descuadre de $20.000 que no existía. Ahora consume el arqueo del
servicio y **enseña el desglose por medio**, que es para lo que se guarda un
movimiento por línea. El desglose se oculta mientras se cuenta, como el resto
del arqueo ciego.

### BS-037 · El día con un cobro repartido queda sin desglose ✅

`getDailySummary` agrupaba por `p.method`, que en un reparto vale `MIXED`: los
tres medios salían a cero mientras el total no lo estaba, y el filtro _Efectivo_
escondía el cobro entero. Ahora el desglose sale de las líneas del reparto y el
filtro las alcanza con un `EXISTS` sobre `payment_splits`.

Las líneas llevan la propina dentro y el importe no, así que la venta de cada
medio es **su parte proporcional del importe**, repartida en pesos enteros con
`repartirProporcional` (mayor resto, en `shared-utils`): el desglose suma
siempre el total por construcción, y un cobro de un solo método da exactamente
lo de antes.

### BS-029 · La fecha del cobro cambia entre el listado y el modal ✅

El modal de devolución recortaba el ISO a sus diez primeros caracteres, que es
el día **en UTC**: pasadas las siete de la tarde en Colombia fechaba el cobro un
día después que el listado. `formatDate` ya acepta el instante entero.

## Lote 3 — Agenda ✅

### BS-035 · El walk-in abre sin clientes ni servicios ✅

Las dos peticiones se condicionaban a `showForm`, que es el formulario de _nueva
cita_; el walk-in usa `walkInDialog` y se quedó fuera de esa cuenta. Con la
clave en `null`, SWR no devuelve ni lo cacheado, así que el diálogo salía con el
desplegable vacío y total en $0. El único rodeo era abrir antes la nueva cita y
no cerrarla.

### BS-041 · La vista Semana acaba a las 18:00 ✅

`calendar-view` fijaba `HOURS = 7…18` mientras `day-view` la calculaba, así que
una barbería que abre de 20:00 a 02:00 veía **la semana entera en blanco** —con
aspecto de disponible— aunque el dato llegase: no había fila donde dibujarlo.

El cálculo se extrae a `lib/franja-horaria.ts` —en `lib/` a propósito, que es
donde mide la puerta de cobertura del frontend—, lo comparten las dos vistas y
ahora **también lo abre el horario del negocio**, contando la madrugada como
continuación del mismo día (un cierre menor o igual que la apertura es del día
siguiente, la convención que ya usa `hora-de-cierre`).

### BS-038 · Una cita `NO_SHOW` se puede cancelar ✅

`cancel` era la única transición escrita como **lista negra**
(`COMPLETED`/`CANCELLED`), así que aceptaba un no-show: el plantón desaparecía
del informe mientras el contador de la ficha seguía en pie, y las dos
superficies se contradecían sin que se supiera cuál mentía. Pasa a lista blanca
(`PENDING`, `CONFIRMED`, `IN_PROGRESS`), como confirmar, completar y el propio
no-show. Se decidió **no** añadir una acción de rectificar.

## Lote 4 — Clientes ✅

### BS-033 · Buscar con `+57` pierde fichas ✅ · BS-034 · Los alias de una fusión no encuentran a nadie ✅

Los dos son el mismo `OR` de `findByBusiness`, que comparaba el texto crudo con
`ILIKE` sobre `name`, `email` y `phone`:

- El término se normaliza ahora con `variantesDeTelefono()`, como ya hacía el
  alta. `3101112233` es subcadena de `+573101112233` pero no al revés, y el
  prefijo internacional es justo el formato que sale del móvil y de WhatsApp.
- La búsqueda mira `alias_emails` y `alias_phones`, que es lo que la fusión
  acaba de rellenar y lo que **el propio diálogo promete por escrito**. Sin eso
  la recepcionista volvía a crear el duplicado que acababa de unir.

Cubierto además con un `int-test` sobre una ficha fusionada: el `@>` de arrays
solo lo confirma Postgres.

## Lote 5 — Facturación y métricas ✅

### BS-030 · No se puede emitir ninguna factura ✅

`/payment/payments` y `/core/clients` son rutas **paginadas** y se validaban con
`z.array(...)`: el parseo fallaba, SWR dejaba los datos en `undefined` y el
diálogo lo pintaba como «No hay cobros completados que facturar». Con 15 cobros
delante no se podía emitir ni una factura.

Además del schema, lo que hacía invisible el defecto: el `error` de esos hooks
no se leía nunca, así que **un incumplimiento de contrato se presentaba como
lista vacía** y el dueño concluía que aún no tenía nada que facturar. El diálogo
distingue ahora las dos cosas, apoyándose en que `mensajeDeError` ya reconoce el
`ZodError`.

### BS-032 · La tasa de completado se redondea a entero ✅

El helper `percentage` estaba duplicado en dashboard y reports, los dos con
`Math.round`. Unificado en `common/porcentaje.ts` y con **un decimal**: el entero
borraba justo el movimiento que la tasa sirve para vigilar (una caída del 92,4 %
al 91,6 % se leía «92 % → 92 %»). Afecta también a `cancellationRate`,
`noShowRate`, `ocupacion` y `tasaDeRetorno`.

En el frontend, `formatPorcentaje` en `lib/utils.ts` lo escribe igual en las dos
pantallas y en el CSV, con decimal solo cuando lo hay.

## Lote 6 — El área del cliente ✅

### BS-042 · El cliente que reserva con su cuenta no ve la reserva ✅

Reservar desde el escaparate con sesión iba por la ruta pública, que **a
propósito** no acepta el id del usuario. La cita quedaba ligada a la ficha
correcta, pero esa ficha nacía con `user_id` a NULL, y como `/appointments/mine`
resuelve por usuario, el panel salía en cero. De ahí colgaba todo el portal:
_Mis Citas_, _Mis Facturas_, cancelar y reagendar, y **las reseñas** —se exige
una cita del propio usuario, así que ningún cliente podía escribir ninguna, que
es lo que explica las 0 reseñas del escaparate y lo que dejaba **H-038 sin poder
verificarse**—.

Se añade `POST /booking/appointments/mine` (`@Roles(CLIENT)`,
`@SkipBusinessScope()`), que toma el usuario **del token** y lo pasa al
`find-or-create` del core, que ya sabía vincular la ficha sin pisar un vínculo
existente. Reutiliza `PublicBookingService` en vez de duplicarlo. El escaparate
la usa cuando hay sesión y sigue reservando por la pública como invitado.
`docs/API.md` actualizado en el mismo cambio.

## Lote 7 — Notificaciones ✅

### BS-043 · El correo de cancelación manda la nota interna ✅

Tres defectos en el mismo correo:

1. **El «Motivo» era la nota interna.** El producto le pide al personal una nota
   «para el historial» y luego se la mandaba al cliente: quien escriba «la
   clienta ya nos plantó dos veces» estaba redactando, sin saberlo, el correo que
   iba a recibir esa clienta. El evento ya llevaba `cancelReasonType`, traducido
   y pensado justo para enseñarse, y el listener ni lo desestructuraba. La
   redacción de cara al cliente vive ahora en `shared-types`
   (`motivoParaElCliente`), separada del desplegable del personal porque las dos
   audiencias no leen lo mismo.
2. **«Fecha cancelación» era la fecha de la cita.** El evento lleva ahora
   `cancelledAt` —el mismo instante que se escribe en la fila— y la plantilla
   distingue «Fecha de la cita» de «Cancelada el».
3. **Fechas en formato técnico.** Las plantillas interpolaban `2026-08-25` y
   `20:00`, que es como viajan por el bus. El servicio no registraba ningún
   ayudante de Handlebars; ahora tiene los de fecha y hora, aplicados a los cinco
   correos de agenda, así que dicen «5 de sept de 2026, 8:00 pm» como el panel.
   Los avisos in-app del mismo listener también.

## Deuda visual ✅

Toda la anotada en el informe, en un solo cambio: la fecha ISO de _Bloqueos_,
las dos tildes del escaparate («asignará», «Estás»), el «⭐ 0.0 (0)» de un
profesional sin reseñas —la lección de BS-014, ya aplicada al CSV y al
escaparate— y el estado vacío de _Reportes_ que contradecía al aviso de periodo
inválido.

## Lo que queda fuera

- **Responsive**: el informe no pudo medirlo (la ventana no baja de 1536 px) y
  esta tanda tampoco lo aborda. Necesita emulación de dispositivo. Es lo primero
  que habría que retomar: una recepcionista trabaja con tablet.
- Las tres **mejoras de producto** del informe (buscador en el selector de
  cliente, explicar los ingresos no atribuibles, relacionar descuento e importe)
  son decisiones de producto, no defectos: van a `QA-PROPUESTAS-PM.md`.
- Las observaciones 2, 3, 5 y 6 del informe siguen en seguimiento; la 4 se cerró
  al abrirse como BS-040.

---

# Campaña 2026-09-13 — `BS-044`…`BS-059`

Origen: auditoría de código sobre el repositorio, sin informe que la preceda.
Las dos campañas anteriores salieron de recorrer la interfaz; ésta, de leer lo
que hay detrás, así que el reparto es otro: **nada de lo que cae aquí se ve en
pantalla**. Son dos fugas de datos entre cuentas, un endpoint que dejó de
validarse, reglas de negocio que una segunda implementación no respeta, y un
grupo grande de consultas y cachés que hacen su trabajo de más.

16 hallazgos: **4 Alta, 11 Media, 1 Baja**.

## Decisiones tomadas

| Tema   | Decisión                                                                                              |
| ------ | ----------------------------------------------------------------------------------------------------- |
| BS-045 | La identidad de quien reserva con sesión sale **del token**; el contacto del formulario solo avisa    |
| BS-045 | La reserva de invitado sigue deduplicando por contacto: es la premisa de reservar sin cuenta          |
| BS-044 | El fichero se saca del repositorio y se cierra la regla; **no** se rota el secreto (es de desarrollo) |
| BS-054 | Las cachés se invalidan por evento del bus; sin guarda de idempotencia, olvidar dos veces es olvidar  |
| BS-059 | El catálogo de servicios y los datos fiscales **no** se cachean: de ahí sale lo que se congela        |
| BS-058 | Las transacciones por cita del sondeo se quedan: son la garantía de no avisar dos veces               |

## Agrupación por causa raíz

| Causa                                                                       | Hallazgos              |
| --------------------------------------------------------------------------- | ---------------------- |
| I1 · Un fichero de entorno con secretos que ninguna regla del ignore cubría | BS-044                 |
| I2 · La identidad de quien llama se toma del cuerpo y no del token          | BS-045                 |
| I3 · Se devuelve la fila cruda, sin proyectar ni acotar a quien pregunta    | BS-046                 |
| I4 · El metatipo del handler deja al ValidationPipe sin nada que validar    | BS-047                 |
| I5 · Una segunda implementación de una regla que ya tiene dueño             | BS-048                 |
| I6 · El instante lo pone el reloj del proceso y no el huso del negocio      | BS-049                 |
| I7 · El `catch` traduce cualquier fallo a una negativa de negocio           | BS-050                 |
| I8 · Escritura concurrente sin reintento ni cotejo de versión               | BS-051, BS-053         |
| I9 · El consumidor da por consumido lo que no pudo escribir                 | BS-052                 |
| I10 · Caché que solo caduca por tiempo, sin aviso de quien escribe          | BS-054, BS-059         |
| I11 · Se sale a la red con un bloqueo de fila puesto                        | BS-055                 |
| I12 · Consulta recurrente sin índice utilizable, o que multiplica sus filas | BS-056, BS-057, BS-058 |

## Tablero

| ID     | Sev   | Módulo          | Causa | Esfuerzo | Estado |
| ------ | ----- | --------------- | ----- | -------- | ------ |
| BS-044 | Alta  | Infraestructura | I1    | XS       | ✅     |
| BS-045 | Alta  | Clientes        | I2    | M        | ✅     |
| BS-046 | Alta  | Marketplace     | I3    | S        | ✅     |
| BS-047 | Alta  | Sesión          | I4    | S        | ✅     |
| BS-048 | Media | Agenda          | I5    | M        | ✅     |
| BS-049 | Media | Facturación     | I6    | S        | ✅     |
| BS-050 | Media | Pagos           | I7    | S        | ✅     |
| BS-051 | Media | Agenda          | I8    | M        | ✅     |
| BS-052 | Media | Métricas        | I9    | S        | ✅     |
| BS-053 | Media | Marketplace     | I8    | M        | ✅     |
| BS-054 | Media | Agenda          | I10   | M        | ✅     |
| BS-055 | Media | Caja            | I11   | XS       | ✅     |
| BS-056 | Media | Clientes        | I12   | S        | ✅     |
| BS-057 | Media | Marketplace     | I12   | XS       | ✅     |
| BS-058 | Media | Agenda          | I12   | S        | ✅     |
| BS-059 | Baja  | Métricas        | I10   | S        | ✅     |

## Detalle

### BS-044 · Un fichero de entorno con secretos viajaba en el repositorio ✅

`services/notification-service/.env.bak-qa` llevaba las credenciales de
desarrollo y el `JWT_SECRET` que comparten los ocho servicios en local. Ninguna
regla del `.gitignore` cubría el sufijo: `.env` casa por nombre exacto y
`env/*.env` solo mira esa carpeta. La regla pasa a cubrir cualquier variante y
las copias de seguridad, salvando las plantillas y los `.env.test`.

### BS-045 · Quien sabía un correo ajeno se quedaba con la ficha ✅

Quien reservaba con sesión mandaba su contacto en el cuerpo y el core lo usaba
para **identificar**: buscaba la ficha del negocio por correo o teléfono y, si la
encontraba sin dueño, se la ataba a la cuenta que llamaba. Con eso se heredaba el
historial de citas, las facturas y el poder de cancelar y reagendar. La ficha sin
dueño es el caso corriente: así nacen la reserva de invitado y la que abre el
mostrador. Ahora la identidad sale del token, y el contacto del formulario vuelve
a ser lo que su DTO decía: cómo avisar.

### BS-046 · La reseña de una cita la veía cualquiera ✅

`GET /reviews/appointment/:id` devolvía la fila cruda de cualquier reseña de esa
cita: con un id, cualquier cliente autenticado veía quién opinó, si su reseña
estaba oculta y cuántas denuncias llevaba. Se acota a las suyas y se proyecta,
como ya hacía `findById`.

### BS-047 · El alta interna de membresías no validaba nada ✅

El handler declaraba el cuerpo como `CreateMembershipDto & { invitedBy?: string }`,
y de un tipo intersección TypeScript emite `Object` como metadato. Con ese
metatipo el ValidationPipe se salta el handler entero: ni el rol asignable, ni
`whitelist`, ni `forbidNonWhitelisted`. Es el endpoint que concede roles. Pasa a
un DTO propio que declara `invitedBy`.

### BS-048 · La reserva del escaparate no respetaba el horario ✅

`primerProfesionalLibre` vivía en `PublicBookingService` rehaciendo a mano lo que
el motor de la agenda ya resuelve, y se dejaba tres reglas: la apertura del
negocio —se podía reservar un día cerrado—, el arrastre de la madrugada y las
jornadas partidas, de las que solo evaluaba un tramo. El método pasa al motor.

### BS-049 · La factura llevaba el día del servidor ✅

Emisión y vencimiento salían del reloj del proceso en UTC, así que en Bogotá una
factura de las 20:00 se fechaba al día siguiente. Salen del huso del negocio,
como ya hacía el cobro, y el vencimiento cuenta desde la emisión.

### BS-050 · Un core caído se le contaba al cajero como falta de puntos ✅

El canje atrapaba el fallo con un `catch` vacío y lo convertía siempre en «el
cliente no tiene puntos suficientes», sin dejar rastro del error real. Solo el
409 de core es su negativa razonada: el cliente HTTP interno pasa a lanzar
`ErrorDeServicioInterno`, que lleva el estado del otro lado.

### BS-051 · Reagendar daba un 500 donde bastaba repetir ✅

El alta envolvía su transacción SERIALIZABLE en `withSerializableRetry`; el
reagendado abría la misma sin él, así que dos personas moviendo citas a la vez
recibían un 500. El helper además reintentaba de inmediato: ahora espera entre
intentos, doblando el tope y repartiendo al azar.

### BS-052 · Una métrica que fallaba se perdía en silencio ✅

`aplicar` registraba el error y daba el mensaje por consumido, así que la métrica
se perdía y el panel quedaba mintiendo sin que nadie supiera desde cuándo. Ahora
lo relanza y el mensaje se aparta en la cola de fallidos.

### BS-053 · Dos personas editando el perfil se pisaban en silencio ✅

El guardado del perfil inmersivo era un lee-modifica-escribe: la segunda persona
en guardar borraba lo de la primera. Pasa al mismo trato que la ficha de cliente:
el formulario manda la versión con la que se abrió y el servidor coteja bajo
bloqueo.

### BS-054 · Cambiar el horario tardaba en notarse en la reserva ✅

La apertura y la política de reserva se cachean diez minutos, el huso una hora, y
solo caducaban por tiempo: durante ese rato el escaparate seguía vendiendo horas
que el negocio ya no tenía. Core no anunciaba ninguno de los dos cambios. Se
añaden `core.business-hours.updated` y `core.business-config.updated`, por el
outbox, y booking los escucha y olvida lo que tenga.

### BS-055 · Cobrar salía a la red con el cajón bloqueado ✅

`registrar` resolvía el huso dentro de su transacción, y esa transacción sostiene
el bloqueo sobre la única sesión de caja abierta de la sede. Con la caché fría
son hasta cinco segundos con todos los cobros de la sede esperando detrás.

### BS-056 · Buscar un cliente recorría la tabla entera ✅

El listado compara `translate(lower(columna), …) LIKE '%texto%'`, a lo que solo
responde un GIN de trigramas sobre esa expresión. El sondeo de cumpleaños filtra
por `EXTRACT`, que deja fuera el índice sobre `birth_date`. Medido con 59.500
fichas: búsqueda de 469 ms a 5,8 ms; cumpleaños de 24,7 ms a 2,4 ms.

### BS-057 · Cargar un negocio multiplicaba sus filas ✅

`findById` pedía cinco colecciones uno-a-muchos hermanas y `findBySlug` tres, que
con la estrategia por defecto es un LEFT JOIN con todas a la vez. Cada colección
pasa a pedirse en su propia consulta.

### BS-058 · El sondeo de recordatorios preguntaba el huso por cita ✅

Hasta diez mil consultas por ciclo, cada minuto, en serie, para responder siempre
lo mismo. El huso es dato del negocio: se resuelve una vez por negocio de la
página y en paralelo.

### BS-059 · El panel repetía seis agregados en cada recarga ✅

Ninguna cifra del panel se cacheaba. Pasan por la caché un minuto, con el negocio
y el periodo ya resuelto en la clave. Las sedes del negocio, que se piden en cada
alta de cita, se cachean cinco minutos.

## Deuda técnica saldada de paso

No son hallazgos: son duplicaciones que las correcciones dejaron a la vista y se
cerraron en la misma tanda.

| Commit    | Qué se unificó                                                                       |
| --------- | ------------------------------------------------------------------------------------ |
| `e5148fc` | La resolución de la ficha de una reserva, del controlador interno a `ClientsService` |
| `312285c` | El 409 de edición simultánea, de `TenantCrudService` a `rechazarSiOtroGuardoAntes`   |
| `d97d53e` | El sobre `{data, meta}` de la página vacía y el día de la semana, en el backend      |
| `b8961e5` | El día de la semana y «¿abre ese día?» en el frontend, a `lib/utils`                 |
| `ad572bf` | Las fichas de cliente de un usuario, a `FichasDelUsuarioService` en nest-common      |
| `5642822` | Los comentarios de la tanda: de 218 líneas a 86, sin justificaciones ni historia     |

## Verificación

`npm run type-check` en los 22 workspaces, Prettier sobre los 105 ficheros que
cambian respecto a `main`, y la suite completa: **212 suites, 2942 pruebas**. Los
tests de integración no se han ejecutado en local —Docker no está disponible en
esta máquina—; los corre CI.

---

# Campaña 2026-10-24 — `BS-060`…`BS-076`

Origen: el negocio que no tiene computador gestiona todo desde el celular, y en
las pruebas la agenda y la configuración no se dejaban usar. Se mapeó el resto
leyendo cada pantalla a 360–414 px y midiendo en la demo, a 394 px, qué
elementos se salían del ancho.

17 hallazgos: **8 Alta, 8 Media, 1 Baja**.

## Decisiones tomadas

| Tema    | Decisión                                                                                                    |
| ------- | ----------------------------------------------------------------------------------------------------------- |
| Agenda  | Vista propia en móvil: el día, de un profesional a la vez; la semana, como lista de días                    |
| Tablas  | En móvil las acciones de cada fila se agrupan en un menú «⋯» con texto (`AccionesDeFila`)                   |
| Tablas  | Lo secundario de cada fila (estado, cliente, teléfono, fecha) pasa bajo el nombre en móvil                  |
| Estilos | Todo es mobile-first: la base es el celular y `sm:`/`md:` devuelven lo que ya se veía en escritorio         |
| Tarjeta | El relleno de `Card` no se toca en la primitiva: muchas pantallas lo sobrescriben y cambiaría el escritorio |

## Agrupación por causa raíz

| Causa                                                                  | Hallazgos                      |
| ---------------------------------------------------------------------- | ------------------------------ |
| M1 · La barra de pestañas no sabe desplazarse cuando no cabe           | BS-063, BS-064                 |
| M2 · Filas de botones o controles que no se parten                     | BS-060, BS-071, BS-072, BS-073 |
| M3 · Rejillas de tiempo pensadas solo para escritorio                  | BS-061, BS-062                 |
| M4 · Anchos fijos en píxeles sin base para móvil                       | BS-065, BS-074                 |
| M5 · Tablas cuyo único formato en móvil es desplazarse de lado         | BS-066                         |
| M6 · Campos de formulario de menos de 16 px, que iOS amplía al enfocar | BS-067                         |
| M7 · Capas fijas medidas en `vh`, que el navegador del celular tapa    | BS-068                         |
| M8 · Controles hechos a mano que no heredan el área táctil de `Button` | BS-069                         |
| M9 · Acciones que solo aparecen al pasar el ratón                      | BS-070                         |
| M10 · Texto variable dentro de una capa de altura fija                 | BS-075                         |
| M11 · Textos de usuario sin corte de palabra                           | BS-076                         |

## Tablero

| ID     | Sev   | Módulo        | Causa | Esfuerzo | Estado |
| ------ | ----- | ------------- | ----- | -------- | ------ |
| BS-060 | Alta  | Agenda        | M2    | XS       | ✅     |
| BS-061 | Alta  | Agenda        | M3    | M        | ✅     |
| BS-062 | Alta  | Agenda        | M3    | M        | ✅     |
| BS-063 | Alta  | Configuración | M1    | XS       | ✅     |
| BS-064 | Media | Marketplace   | M1    | XS       | ✅     |
| BS-065 | Alta  | Configuración | M4    | S        | ✅     |
| BS-066 | Alta  | Listados      | M5    | M        | ✅     |
| BS-067 | Media | Formularios   | M6    | XS       | ✅     |
| BS-068 | Media | Navegación    | M7    | XS       | ✅     |
| BS-069 | Media | Varios        | M8    | S        | ✅     |
| BS-070 | Alta  | Marketplace   | M9    | XS       | ✅     |
| BS-071 | Media | Pagos y caja  | M2    | S        | ✅     |
| BS-072 | Alta  | Área cliente  | M2    | XS       | ✅     |
| BS-073 | Media | Área cliente  | M2    | S        | ✅     |
| BS-074 | Media | Reserva       | M4    | S        | ✅     |
| BS-075 | Media | Marketplace   | M10   | S        | ✅     |
| BS-076 | Baja  | Varios        | M11   | XS       | ✅     |

## Detalle

### BS-060 · La cabecera de la agenda empujaba «Nueva cita» fuera de la pantalla ✅

Lista/Día/Semana, Walk-in y Nueva cita iban en una fila que no se partía: 508 px
medidos en una pantalla de 394, con toda la página desplazándose de lado.

### BS-061 · La vista Día no dejaba ver más de un profesional y medio ✅

Rejilla con `min-w-[640px]` y columnas de 140 px por profesional, sin cabecera
ni horas fijas al desplazarse, citas cortas de 18 px de alto y el bloqueo de una
franja ofrecido solo con el ratón.

### BS-062 · La vista Semana enseñaba menos de la mitad de la semana ✅

`min-w-[700px]` en 300 px visibles: siete columnas de 91 px de las que se veían
dos y media, con las horas desplazándose junto con los días.

### BS-063 · Tres pestañas de la configuración no se alcanzaban ✅

Las siete pestañas sumaban 780 px y la barra ni se partía ni se desplazaba:
Fidelidad, Facturación y Reservas quedaban fuera.

### BS-064 · La primera pestaña del marketplace quedaba cortada ✅

La barra se desplazaba, pero centrada: lo que sobraba por la izquierda no se
podía alcanzar.

### BS-065 · El horario no cabía en su tarjeta ✅

La fila «desde – a – hasta» medía entre 298 y 350 px con anchos fijos, en el
horario del negocio y en el de cada profesional, y la X de quitar el tramo
quedaba fuera.

### BS-066 · Las acciones de los listados quedaban fuera de la pantalla ✅

Once tablas (citas, cobros, facturas y su detalle, clientes, servicios, equipo,
cuentas, categorías, caja, bloqueos) medían entre 470 y 720 px en táctil, con
los botones de 44 px al final de la fila.

### BS-067 · Enfocar cualquier campo ampliaba la página en iOS ✅

Los campos, selectores y áreas de texto usaban 14 px, y Safari amplía la página
al enfocar un campo de menos de 16 px.

### BS-068 · El menú lateral y los diálogos quedaban bajo la barra del navegador ✅

Medidos en `vh`, que en el celular incluye lo que tapan las barras del
navegador: «Cerrar sesión» y el pie de los diálogos quedaban debajo. Los avisos,
además, se salían 16 px por la izquierda.

### BS-069 · Botones que no se dejaban tocar ✅

Controles hechos a mano con áreas de 12 a 28 px: cerrar el menú y los diálogos,
los chips de filtro, los interruptores, las flechas de orden de las secciones,
marcar una notificación como leída, el ojo de la contraseña, «Denunciar» y
«Dejar reseña».

### BS-070 · En el celular no había forma de borrar una imagen de la galería ✅

El botón solo aparecía al pasar el ratón por encima.

### BS-071 · Barras y formularios del negocio que se salían del ancho ✅

El rango de fechas de los cobros, el reparto del cobro entre métodos, los
botones de la caja, el formulario de cliente y el de servicio en dos columnas
fijas, los niveles de fidelidad.

### BS-072 · Guardar una reseña o un reagendamiento quedaba fuera ✅

Las filas de botones del área del cliente no se partían: al editar una reseña
sumaban 414 px y «Guardar cambios» no se veía.

### BS-073 · El panel del cliente no tenía versión para celular ✅

La tarjeta de la próxima cita, el aviso de «Reservar ahora» y los filtros de
Mis citas (364 px) estaban pensados para escritorio.

### BS-074 · El paso a paso de la reserva se salía ✅

El indicador de pasos desbordaba a 360 px y la tira de días se partía en dos
filas desiguales.

### BS-075 · La portada del perfil público tapaba «Volver» ✅

El bloque del nombre iba anclado al pie de una portada de altura fija; en el
celular el texto ocupa más líneas y crecía hacia arriba hasta tapar el botón.

### BS-076 · Correos y comentarios largos rompían el ancho ✅

Emails en el perfil, la reserva y el acceso, y comentarios de reseñas, sin corte
de palabra.

## Lo que queda fuera

- `next/image` sin `sizes` en la galería y la historia del perfil público: no
  rompe el ancho, pero en un celular de alta densidad baja la imagen grande.
  Es rendimiento, no uso.
- La reseña de una cita muestra el identificador del profesional en vez de su
  nombre. Se ve en cualquier ancho; en el celular ahora se corta en vez de
  salirse.

## Verificación

En el navegador, a 402 px (lo mínimo que deja abrir la ventana), sobre la base
local sembrada: las 18 rutas del dueño, las 6 del cliente y el marketplace con
su reserva, midiendo en cada una que ningún elemento pasa del ancho de la
pantalla salvo las filas que se desplazan a propósito (pestañas, chips de
categoría y de profesional, carrusel). El día enseña un profesional a la vez
con citas de 28 px, la semana sale como lista, se llega a la séptima pestaña de
la configuración y el horario cabe en su tarjeta.

`npm run type-check` y `lint` del frontend, Prettier sobre los ficheros que
cambian respecto a `main`, y la suite completa con el umbral de cobertura:
**223 suites, 3048 pruebas**. El modo de escritorio del navegador no emula el
puntero táctil (`pointer: coarse`): los tamaños de 44 px se ven en un celular
de verdad.

---

# Campaña 2026-10-24 (2) — `BS-077`…`BS-089`

Origen: el informe `UX-UI-REPORT-BeautySpot-2026-09-10`, que nunca se pasó a
este tablero, y las tres propuestas `[PM]` de la campaña del 2026-09-04. Se
cotejó cada hallazgo con el código: de los 64, **54 ya estaban corregidos** de
paso por otras tandas (sobre todo `719b753`) y quedaban 10 a medias. Aquí van
esos diez, agrupados, más las dos propuestas sin terminar y un fallo que
apareció al revisar la agenda.

Correspondencia con el informe: BS-077 ← BS-UI-024 · BS-078 ← BS-UI-015 ·
BS-079 ← BS-UI-043 · BS-080 ← BS-UI-022 · BS-081 ← BS-UI-026 · BS-082 ←
BS-UI-027 · BS-083 ← BS-UI-025 · BS-084 ← BS-UI-040 · BS-085 ← BS-UI-036 y
BS-UI-044 · BS-086 ← P-2 · BS-087 ← P-3 · BS-089 ← BS-UI-049.

13 hallazgos: **6 Media, 7 Baja**.

## Decisiones tomadas

| Tema      | Decisión                                                                                                                                |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| BS-UI-049 | Notificaciones también va en `TablaDeRegistros`, aunque no se gestione: la interfaz lista igual en todas partes (BS-089)                |
| BS-087    | El descuento mayor que el cobro sigue **bloqueado** (BS-QA-015); lo que falta es decirlo en pantalla                                    |
| BS-082    | Los diálogos animan también la salida; con `prefers-reduced-motion` no anima nada                                                       |
| P-1       | Ya hecho: Agenda, Pagos y Walk-in eligen al cliente con `SelectorDeEntidad`, que busca                                                  |
| BS-086    | Sin fila «sin profesional»: la diferencia mezcla cobros sin cita, descuentos, devoluciones y citas sin cobrar; se explica bajo la tabla |

## Agrupación por causa raíz

| Causa                                                                 | Hallazgos              |
| --------------------------------------------------------------------- | ---------------------- |
| N1 · Guardar no confirma nada en la mitad de los módulos              | BS-077                 |
| N2 · El error de un formulario no se ata al campo que lo provoca      | BS-078, BS-087         |
| N3 · Cada pantalla escribe la duración a su manera                    | BS-079                 |
| N4 · Controles que no heredan el área táctil de `Button`              | BS-080                 |
| N5 · Confirmaciones y acciones que no dicen sobre qué ni cuánto pesan | BS-081, BS-083, BS-084 |
| N6 · Diálogos que desaparecen sin transición                          | BS-082                 |
| N7 · Vocabulario que no es el del menú                                | BS-085                 |
| N8 · Un dato del informe que no se puede leer sin la pieza que falta  | BS-086                 |
| N9 · Una rejilla que no mira el horario del negocio                   | BS-088                 |
| N10 · Un listado que no usa la tabla común                            | BS-089                 |

## Tablero

| ID     | Sev   | Módulo         | Causa | Esfuerzo | Estado |
| ------ | ----- | -------------- | ----- | -------- | ------ |
| BS-077 | Media | Varios         | N1    | S        | ✅     |
| BS-078 | Media | Acceso         | N2    | S        | ✅     |
| BS-079 | Media | Varios         | N3    | S        | ✅     |
| BS-080 | Media | Varios         | N4    | XS       | ✅     |
| BS-081 | Baja  | Bloqueos       | N5    | XS       | ✅     |
| BS-082 | Baja  | Interfaz       | N6    | S        | ✅     |
| BS-083 | Baja  | Listados       | N5    | XS       | ✅     |
| BS-084 | Baja  | Caja           | N5    | XS       | ✅     |
| BS-085 | Baja  | Varios         | N7    | XS       | ✅     |
| BS-086 | Media | Reportes       | N8    | S        | ✅     |
| BS-087 | Baja  | Pagos          | N2    | XS       | ✅     |
| BS-088 | Media | Agenda         | N9    | XS       | ✅     |
| BS-089 | Baja  | Notificaciones | N10   | S        | ✅     |

## Detalle

### BS-077 · Guardar no avisaba de que se había guardado ✅

Caja, Pagos, Profesionales, Cuentas, el alta del negocio, el perfil del cliente
y el alta y la edición de servicios cerraban el diálogo sin decir nada: quien
guarda no sabe si se guardó o si se le cerró la ventana.

### BS-078 · El error del acceso no decía qué campo fallaba ✅

Un solo mensaje encima del botón, y todos los campos en rojo a la vez aunque
solo uno estuviera mal.

### BS-079 · Las duraciones se leían en minutos sueltos ✅

«90 min», «150 min»: cada pantalla escribía la duración por su cuenta y ninguna
la pasaba a horas.

### BS-080 · Campos y enlaces del acceso por debajo de 44 px ✅

Los campos de texto, los enlaces «Regístrate» y «¿Olvidaste tu contraseña?» y
los chips de filtro no llegaban al mínimo táctil.

### BS-081 · Borrar un bloqueo no decía cuál ✅

El único diálogo destructivo que no nombraba el registro ni seguía el patrón de
`ConfirmDialog`.

### BS-082 · Los diálogos se cerraban de golpe ✅

Entraban animados y salían sin transición; los avisos no animaban.

### BS-083 · Las acciones de cada fila iban a 4 px ✅

Editar y desactivar quedaban pegados en escritorio.

### BS-084 · «Cerrar caja» se pintaba como borrar ✅

Es el cierre normal del día, no una acción destructiva.

### BS-085 · Textos que no decían lo mismo que el menú ✅

«Dashboard» donde el menú dice «Resumen», «Agregar» sin decir qué, «No hay datos
disponibles», «Nuestro Equipo» y «Gestiona tus profesionales».

### BS-086 · Reportes no explicaba los ingresos sin profesional ✅

El total del periodo no cuadraba con la suma del ranking y nada decía que la
diferencia son cobros sin cita.

### BS-087 · El tope del descuento no se explicaba ✅

El formulario frenaba un descuento mayor que el importe con el `max` del campo,
sin decir por qué no se podía cobrar.

### BS-088 · La vista Día no seguía el horario del negocio ✅

Pintaba siempre de 7:00 a 21:00; un negocio que abre de 20:00 a 02:00 veía una
rejilla que no era su jornada. La semana sí lo tenía en cuenta.

### BS-089 · Las notificaciones no se listaban como el resto ✅

Era la única pantalla que seguía con tarjetas sueltas. Pasa a la tabla común
con aviso, fecha, estado y la acción de marcar como leído; el mensaje se lee
entero y en el celular la fecha y el estado van bajo el aviso.

## Verificación

En el navegador, contra la base local: el acceso vacío marca solo el email
con su mensaje 8 px por debajo; un diálogo cerrado sigue en pantalla unos
150 ms con la animación de salida y se vuelve a abrir limpio; la vista Día de
un sábado de 09:00 a 20:00 pinta de 08:00 a 21:00; Reportes explica una
diferencia de $91.000 entre lo atendido y lo cobrado; las notificaciones caben
en la tabla a 422 px sin desplazarse de lado.

`type-check` y `lint` del frontend, Prettier sobre lo que cambia respecto a
`main`, y la suite con el umbral de cobertura: **223 suites, 3057 pruebas**.

---

# Campaña 2026-10-24 (3) — `BS-090`…`BS-097` · Correos

Origen: con el dominio de correo ya activo, el usuario probó los correos y
llegaban genéricos, con colores ajenos al sistema y la bienvenida sin estilo. Se
bocetaron los 13 en dos direcciones y se eligió la **B · De marca** para todos.

8 hallazgos: **2 Alta, 4 Media, 2 Baja**.

## Decisiones tomadas

| Tema     | Decisión                                                                                                                  |
| -------- | ------------------------------------------------------------------------------------------------------------------------- |
| Diseño   | Dirección B: banda violeta con la marca, icono del tipo de correo a caballo y pie dentro de la tarjeta                    |
| Firma    | Los correos de una cita los firma el negocio («Barbería La Noche vía BeautySpot»); los de cuenta, BeautySpot              |
| Imágenes | PNG a doble resolución en `apps/frontend/public/correo`, generados por `scripts/iconos-de-correo.mjs`: Gmail no pinta SVG |
| Reservar | «Reservar otra cita» busca el negocio por su nombre en el marketplace: aún no hay un enlace público estable que dar       |
| Factura  | Lleva adjunto el PDF de la factura emitida, pedido a payment al enviar; el recibo de un cobro no tiene PDF                |
| Reporte  | El reporte mensual queda diseñado; activar su envío se decide aparte                                                      |

## Agrupación por causa raíz

| Causa                                                                 | Hallazgos              |
| --------------------------------------------------------------------- | ---------------------- |
| C1 · Cada plantilla repetía su HTML y su CSS, sin base ni marca común | BS-090, BS-092, BS-094 |
| C2 · Plantillas que piden ayudantes o datos que nadie registra o pasa | BS-091, BS-094, BS-097 |
| C3 · El correo no distingue a quién le escribe                        | BS-093, BS-095         |
| C4 · Los correos informaban sin dar nada que hacer                    | BS-096                 |

## Tablero

| ID     | Sev   | Módulo  | Causa | Esfuerzo | Estado |
| ------ | ----- | ------- | ----- | -------- | ------ |
| BS-090 | Alta  | Correos | C1    | XS       | ✅     |
| BS-091 | Alta  | Correos | C2    | S        | ✅     |
| BS-092 | Media | Correos | C1    | L        | ✅     |
| BS-093 | Media | Correos | C3    | M        | ✅     |
| BS-094 | Media | Correos | C1    | S        | ✅     |
| BS-095 | Baja  | Correos | C3    | XS       | ✅     |
| BS-096 | Baja  | Correos | C4    | S        | ✅     |
| BS-097 | Media | Correos | C2    | S        | ✅     |

## Detalle

### BS-090 · La bienvenida llegaba sin ningún estilo ✅

`welcome-email.hbs` tenía `box      shadow` en vez de `box-shadow`, y Gmail
descarta el `<style>` entero ante un CSS inválido.

### BS-091 · La factura no llegaba nunca ✅

Usaba los ayudantes `formatPrice` y `formatCurrency`, que no estaban
registrados: el render fallaba siempre y el trabajo acababa en
`notification.email.failed`. Tampoco recibía la fecha, el subtotal ni el
impuesto.

### BS-092 · Los correos no se parecían al producto ✅

Trece plantillas con unas ocho paletas distintas, ninguna con el violeta de la
marca ni su logo; degradados que Outlook pinta en blanco, `display:flex` y
emojis como iconos.

### BS-093 · Todos recibían la misma bienvenida ✅

Le hablaba de «dashboard y reportes» a quien solo viene a reservar, y quien se
sumaba al equipo de un negocio recibía la de un cliente. El dueño no recibía
nada al crear su negocio.

### BS-094 · Datos que salían mal en el correo ✅

El año del pie no se pasaba nunca, la dirección y el teléfono vacíos dejaban
filas sin valor, el pie enlazaba a un dominio que no es el de producción y el
texto plano llevaba el CSS dentro.

### BS-095 · La reseña de un invitado llevaba a un panel cerrado ✅

Quien reservó sin cuenta recibía un enlace al panel del cliente, que lo dejaba
en la pantalla de acceso.

### BS-096 · Los correos no daban nada que hacer ✅

Ni ver la cita, ni añadirla al calendario, ni cómo llegar, ni volver a reservar;
y los de una cita los firmaba la plataforma, no el negocio.

### BS-097 · La factura llegaba sin su PDF ✅

El correo daba el total y los conceptos, pero no el documento. Ahora lo pide a
payment al enviarse (`GET /internal/invoices/:id/pdf`) y lo adjunta; si payment
no responde se reintenta, y en el último intento sale sin él antes que no
llegar.

## Lo que queda fuera

- El reporte mensual no lo envía ningún proceso; queda diseñado.
- La bienvenida sale al crear la cuenta, no al confirmar el correo: auth no
  emite un evento al confirmarlo.

## Verificación

Los quince correos, con datos completos y con los mínimos de un invitado sin
dirección ni teléfono, se pintan sin marcas sueltas, enlaces vacíos ni filas
huecas (`plantillas.render.spec.ts`); se revisaron en el navegador con
`npm run correos:vista-previa`. Suite completa con el umbral de cobertura:
**226 suites, 3107 pruebas**.

Pendiente de ver en un buzón real, tras desplegar: las imágenes se sirven desde
`APP_URL/correo` y hasta entonces responden 404.

---

# Campaña 2026-10-24 (4) — `BS-098`…`BS-104` · Imágenes

Origen: el usuario pidió que las imágenes del escaparate y las fotos del equipo
se adjunten como archivo y no como una URL pegada. Al revisarlo apareció que el
código de subida de core existía a medias y que nadie podía llegar a él.

7 hallazgos: **3 Alta, 3 Media, 1 Baja**.

## Decisiones tomadas

| Tema      | Decisión                                                                                                        |
| --------- | --------------------------------------------------------------------------------------------------------------- |
| Alcance   | Se suben logo, portada, galería, historia y foto del profesional                                                |
| Reseñas   | Solo estrellas y comentario: el almacén es de los negocios, no de los clientes                                  |
| Almacén   | En el VPS, volumen `media_data` de core-service; `MEDIA_DRIVER=s3` lo lleva a R2/S3 sin tocar código            |
| Procesado | Se valida por contenido, se gira, se reduce al tamaño de su uso y se guarda en WebP sin metadatos               |
| Servicio  | Mismo origen, `/media/…` reescrito al gateway, con caché inmutable: next/image no necesita declarar ningún host |
| Antiguas  | Las URLs externas ya guardadas se siguen viendo y se aceptan sin cambios; solo se impide poner una nueva        |
| Galería   | Hasta 24 fotos                                                                                                  |
| Vídeos    | Se dejan para una entrega aparte: conversión con ffmpeg en cola y servidos por Caddy, sin pasar por el gateway  |

## Agrupación por causa raíz

| Causa                                                              | Hallazgos      |
| ------------------------------------------------------------------ | -------------- |
| I1 · No había forma de subir un archivo de punta a punta           | BS-098, BS-099 |
| I2 · Lo que se guarda como imagen no se comprobaba                 | BS-100, BS-101 |
| I3 · Copias de las imágenes en marketplace que no se ponían al día | BS-102, BS-103 |
| I4 · La imagen de producción del frontend no llevaba lo estático   | BS-104         |

## Tablero

| ID     | Sev   | Módulo                 | Causa | Esfuerzo | Estado |
| ------ | ----- | ---------------------- | ----- | -------- | ------ |
| BS-098 | Alta  | Escaparate · Equipo    | I1    | L        | ✅     |
| BS-099 | Alta  | Gateway                | I1    | S        | ✅     |
| BS-100 | Alta  | Escaparate · Seguridad | I2    | M        | ✅     |
| BS-101 | Media | Escaparate · Reseñas   | I2    | S        | ✅     |
| BS-102 | Media | Escaparate             | I3    | S        | ✅     |
| BS-103 | Media | Escaparate             | I3    | XS       | ✅     |
| BS-104 | Baja  | Despliegue             | I4    | XS       | ✅     |

## Detalle

### BS-098 · Las imágenes se pegaban como URL ✅

Logo, portada, galería, historia y foto del profesional pedían una dirección
`https://…`: un negocio no tiene dónde alojar sus fotos, así que no las ponía.
Ahora cada campo es un selector de archivo que se puede tocar, arrastrar o, en
el celular, abrir la cámara (`CampoDeImagen`). El navegador reduce las fotos
pesadas y convierte las HEIC del iPhone antes de subirlas; core las valida por
su contenido, las gira, las reduce al tamaño de su uso y las guarda en WebP sin
metadatos (`POST /core/images`).

### BS-099 · El gateway no dejaba pasar un archivo ✅

El proxy serializaba siempre el cuerpo como JSON y forzaba
`content-type: application/json`, así que un multipart llegaba destrozado. Lo
reenvía en streaming con su tipo, corta con 413 lo que declare más de 6 MB,
espera 30 s a la subida y la cuenta en un presupuesto de subidas propio.
Además devuelve `Cache-Control` y `ETag`, que antes se perdían.

### BS-100 · Cualquier URL llegaba al optimizador de imágenes ✅

Logo, portada e historia solo exigían texto, y la galería cualquier URL. Al
guardar, los servicios aceptan solo imágenes subidas por el propio negocio
(400 si es externa, 403 si es de otro negocio). Las imágenes se sirven desde el
mismo origen, de modo que `next/image` no necesita abrir ningún host.

### BS-101 · La galería no tenía tope y las reseñas pedían URLs ✅

La galería admitía imágenes sin límite: ahora hasta 24, comprobado en el DTO y
en el servicio. Las reseñas dejaban pegar tres URLs de fotos: pasan a ser solo
estrellas y comentario, y las fotos ya guardadas dejan de mostrarse.

### BS-102 · La foto del profesional no llegaba al escaparate ✅

`professional_profiles` copia nombre y foto de core, pero ningún proceso la
actualizaba. Core emite `core.professional.updated` por el outbox al editar un
profesional y marketplace actualiza la copia.

### BS-103 · El logo puesto antes de crear el escaparate no aparecía ✅

Marketplace solo recibe los cambios del negocio, así que el logo y la portada
que ya existían al dar de alta el perfil se quedaban fuera. El alta los pide a
core (`GET /internal/businesses/:id/imagenes`).

### BS-104 · La imagen del frontend no llevaba `public/` ✅

El Dockerfile copiaba `.next` pero no `public/`: en producción respondían 404
los iconos y las imágenes de los correos.

## Lo que queda fuera

- Las subidas que se abandonan sin guardar quedan como archivos sueltos en el
  almacén; las acotan el tamaño máximo y el límite de subidas.
- Vídeos en la galería: entrega aparte.

## Verificación

Unitarias de almacén (disco y S3), procesado con sharp real (EXIF girado,
metadatos fuera, archivos falsos y dañados), reglas de propiedad, proxy
multipart, límite de subidas, galería, historia, listener del profesional,
`api.upload`, `imagenes.ts` y `CampoDeImagen`. Suite completa con el umbral de
cobertura: **233 suites, 3155 pruebas**.

En el stack local, con el owner de Barbería La Noche: subida de portada desde
Configuración y de dos fotos a la galería, vistas en el escaparate público por
`/_next/image`; URL externa rechazada con 400, imagen de Spa Aurora con 403; el
logo reemplazado responde 404; un HTML renombrado a `.jpg` se rechaza; la foto
de un profesional llega a `professional_profiles` por el evento. A 375 px el
formulario no desborda.

---

# Campaña 2026-10-24 (5) — `BS-105`…`BS-106` · Seguridad del runtime

Origen: el 21 de octubre de 2026 Node.js publicó parches para 10 CVE, cuatro
altos (Brotli con posible ejecución remota, dos saltos de la validación de
hostname TLS y DNS con bytes NUL), solo para las líneas 22, 24 y 26. El usuario
pidió subir a la versión con el parche.

## Decisiones tomadas

| Tema    | Decisión                                                                                          |
| ------- | ------------------------------------------------------------------------------------------------- |
| Versión | Node **26.12.1** (LTS desde el 28 de octubre de 2026) y npm 11.20.0                               |
| Fijado  | Versión exacta en `.nvmrc` y en las 9 imágenes `node:26.12.1-alpine`; `engines` avisa al instalar |

## Tablero

| ID     | Sev  | Módulo     | Causa | Esfuerzo | Estado |
| ------ | ---- | ---------- | ----- | -------- | ------ |
| BS-105 | Alta | Plataforma | —     | S        | ✅     |
| BS-106 | Baja | Plataforma | —     | S        | ✅     |

## Detalle

### BS-105 · El sistema corría en Node 20, sin soporte ni parches ✅

Node 20 terminó su soporte en marzo de 2026 y no recibió los parches de octubre.
Las 9 imágenes de producción, la integración continua y la documentación lo
usaban. Ahora todo sale de `.nvmrc` (26.12.1): las imágenes usan
`node:26.12.1-alpine`, CI lee `node-version-file`, el `package.json` raíz declara
`engines` y `packageManager: npm@11.20.0`, y `@types/node` pasa a la línea 26 en
todos los workspaces. Ninguna dependencia usa las APIs que Node 26 retiró
(`http.writeHeader()`, los módulos `_stream_*`); la única nativa, sharp, va por
N-API.

### BS-106 · Dependencias que Node ya trae de serie ✅

`uuid` y `dotenv` hacían lo que Node ya trae: `crypto.randomUUID()` y
`process.loadEnvFile()` / `util.parseEnv()`. Salen de siete y nueve workspaces
respectivamente; cada dependencia de menos es una vía menos para la próxima
vulnerabilidad. El proxy del gateway pasa a `AbortSignal.timeout` y los
servicios compilan con `lib` ES2023. Los paquetes que comparte el navegador
siguen en ES2022, y el frontend no usa `toSorted` porque Next 16 aún soporta
Firefox 111–114.

## Verificación

Con Node 26.12.1 y npm 11.20.0 en local, instalación limpia: `format:check`,
`build`, `lint` y `type-check` en verde, y **233 suites, 3157 pruebas** con el
umbral de cobertura. Los 8 servicios y el frontend arrancan; login, subida de
imagen (sharp), PDF de factura, agenda y escaparate público responden bien.

Pendiente en el servidor: reconstruir las 9 imágenes con `--pull` y comprobar
`node -v` en cada contenedor.

# Campaña 2026-10-25 — `BS-107` · Cumpleaños del cliente

Origen: el usuario vio que se envía una felicitación de cumpleaños pero el
registro del cliente nunca pide la fecha de nacimiento.

## Decisiones tomadas

| Tema     | Decisión                                                                               |
| -------- | -------------------------------------------------------------------------------------- |
| Registro | Opcional, con el motivo a la vista: «Solo la usamos para felicitarte en tu cumpleaños» |
| Dónde    | En el registro y en «Mi perfil»; la reserva como invitado no la pide                   |
| Dueño    | Es un dato de la cuenta (auth) que se copia a sus fichas en cada negocio               |

## Tablero

| ID     | Sev   | Módulo   | Causa | Esfuerzo | Estado |
| ------ | ----- | -------- | ----- | -------- | ------ |
| BS-107 | Media | Clientes | —     | M        | ✅     |

## Detalle

### BS-107 · La felicitación de cumpleaños no tenía de dónde salir ✅

El sondeo de core felicita a las fichas con `birth_date`, pero solo el personal
podía ponerla desde la ficha: ni el registro, ni la reserva, ni «Mi perfil» la
pedían, y la cuenta de auth no tenía dónde guardarla. Ahora:

- `users.birth_date` en auth, con migración, se pide opcional en el registro y
  se edita en «Mi perfil». Un validador compartido (`@EsFechaDeNacimiento`)
  rechaza días que no existen, futuros o de hace más de 120 años, igual en auth
  y en core.
- `PATCH /auth/users/me` publica `auth.user.profile-updated` y core copia
  nombre, teléfono y fecha a todas las fichas de la cuenta. La que cambia de
  fecha vuelve a poder recibir la felicitación del año; la que chocaría por
  teléfono con otra del negocio conserva el suyo.
- La ficha que nace al reservar, o la que se vincula sin fecha, toma la de la
  cuenta.
- «Mi perfil» guarda en la cuenta, que es la fuente, y deja de escribir primero
  en la ficha.

## Verificación

Unitarias del validador, del registro y el perfil en auth, de la copia a las
fichas y del listener en core, y del campo en el frontend. Suite completa con el
umbral de cobertura: **235 suites, 3173 pruebas**.

En el stack local: el registro rechaza una fecha futura y guarda una válida; la
ficha que nace al reservar trae la fecha de la cuenta; cambiarla en «Mi perfil»
la copia a la ficha; con la fecha de hoy, el sondeo publica
`core.client.birthday` y llega el aviso en la app. A 375 px el formulario no
desborda.

## Visto de paso

Tras una caída de la conexión con RabbitMQ, un servicio que confirma un mensaje
por el canal ya cerrado se cae (`IllegalOperationError: Channel closed`). Pasó
en notification durante la prueba; queda para revisarlo aparte.

# Campaña 2026-10-25 (2) — `BS-108` · Fondo del diálogo

Origen: el usuario vio en `demo.appbeautyspot.com` todos los formularios en
diálogo oscurecidos y borrosos, sin poder usarlos.

## Tablero

| ID     | Sev  | Módulo   | Causa | Esfuerzo | Estado |
| ------ | ---- | -------- | ----- | -------- | ------ |
| BS-108 | Alta | Interfaz | N6    | XS       | ✅     |

## Detalle

### BS-108 · El fondo del diálogo tapaba el formulario ✅

Radix envuelve cada hijo del portal en su propio `Presence` y toma la clave de
ese hijo. La clave por apertura de BS-082 iba en el cuerpo del diálogo, así que
cada apertura estrenaba un `Presence` ya montado, mientras el del fondo tenía
que pasar de desmontado a montado: el formulario entraba en el `body` un render
antes que el fondo y, con los dos en `z-50`, el fondo quedaba encima. Ahora el
hijo del portal tiene clave estable y la clave de cada apertura va un nivel por
dentro, en el contenido, que sigue estrenando estado y animando la salida.

## Verificación

Prueba nueva que pinta el diálogo cerrado, lo abre dos veces y exige que el
fondo vaya antes que el formulario en el documento: falla sin el arreglo y pasa
con él. Otra comprueba que al reabrir no queda lo escrito. Frontend completo:
**84 suites, 729 pruebas**, con `lint` y `type-check` en verde.

En local, «Nuevo servicio» abierto, cerrado y reabierto: el formulario se ve
nítido y `elementsFromPoint` en el centro da el formulario, no el fondo.

Pendiente en el servidor: desplegar el frontend para que llegue a demo.

# Campaña 2026-10-25 (3) — `BS-109`…`BS-114` · Toma de cuentas

Origen: punto 1 de la auditoría del 2026-10-25. Un conjunto de agujeros en
`auth-service` que, encadenados, dejaban a un administrador de un negocio tomar
cuentas ajenas. Sin informe de interfaz: salen de leer el repositorio.

## Tablero

| ID     | Sev     | Módulo | Causa                                            | Esfuerzo | Estado |
| ------ | ------- | ------ | ------------------------------------------------ | -------- | ------ |
| BS-109 | Crítica | Sesión | El admin fijaba la contraseña global de otro     | M        | ✅     |
| BS-110 | Crítica | Sesión | `updateStaff` cambiaba el correo del OWNER       | S        | ✅     |
| BS-111 | Alta    | Sesión | Un ADMIN podía conceder el rol OWNER             | S        | ✅     |
| BS-112 | Alta    | Sesión | Membresía sin aceptación: alta de `userId` ajeno | M        | ✅     |
| BS-113 | Media   | Sesión | Rutas de escritura sin filtrar por `active`      | XS       | ✅     |
| BS-114 | Media   | Sesión | Correos sin normalizar (índice único sensible)   | S        | ✅     |

## Decisiones tomadas

| Tema   | Decisión                                                                             |
| ------ | ------------------------------------------------------------------------------------ |
| BS-109 | El admin no fija contraseñas: dispara el enlace de recuperación al titular           |
| BS-110 | Al cambiar el correo se fuerza reverificación (sin verificar + sesiones fuera)       |
| BS-112 | `createStaff` sigue aceptando de una vez; la aceptación aplica a `POST /memberships` |
| BS-114 | Normalizar de aquí en adelante, sin migrar los correos ya guardados                  |

## Detalle

### BS-109 · El admin fijaba la contraseña global de un miembro ✅

`adminResetPassword` hacía `update(userId, { password })`, y la contraseña es
global. Un ADMIN reseteaba la de cualquier no-OWNER de su negocio y entraba con
ella. Ahora el endpoint no recibe contraseña: dispara el correo de recuperación
al titular (reutiliza `AuthService.forgotPassword`), que es quien la cambia. En
el frontend, la edición de un miembro ofrece «enviar enlace de restablecimiento»
en vez de un campo de contraseña.

### BS-110 · `updateStaff` cambiaba el correo del dueño ✅

`updateStaff` no protegía al OWNER (a diferencia de reset y baja): un ADMIN le
cambiaba el correo y luego pedía «olvidé mi contraseña» a su propia dirección.
Ahora no se puede editar al OWNER desde la gestión de staff, y cambiar el correo
de cualquier miembro lo deja sin verificar, cierra sus sesiones y manda la
verificación a la dirección nueva: el titular tiene que probar que la controla.

### BS-111 · Un ADMIN podía conceder el rol OWNER ✅

`ASSIGNABLE_ROLES` incluía OWNER y `POST /memberships` admitía ADMIN sin
comprobar nada en el servicio. Nuevo `puedeAsignarRol(actor, destino)`: solo el
OWNER o el SUPER_ADMIN conceden OWNER. Se aplica en `create`, `updateRole` y
`createStaff`.

### BS-112 · Membresía sin aceptación ✅

`POST /memberships` vinculaba cualquier `userId` a un negocio sin consentimiento.
Ahora nace **pendiente** (`acceptedAt: null`): no concede acceso ni aparece en el
token hasta que el invitado la acepta con `POST /memberships/:id/accept` (solo él
puede). Los listados de equipo y el token excluyen las pendientes. El auto-alta
del dueño al registrar su negocio (vía interna) y `createStaff` siguen aceptando
de una vez. La columna `accepted_at` ya era nullable: sin migración.

### BS-113 · Rutas de escritura sin filtrar por `active` ✅

`updateStaff` y `adminResetPassword` encontraban también membresías inactivas, de
modo que un miembro desactivado seguía siendo blanco. Ahora exigen `active: true`;
`toggleActive` se queda igual, porque necesita hallar la inactiva para reactivar.

### BS-114 · Correos sin normalizar ✅

El índice único de `users.email` distingue mayúsculas y espacios, así que
`A@x.com` y `a@x.com` eran dos cuentas. Nuevo decorador `EsEmailNormalizado`
(recorta y pasa a minúsculas antes de validar), aplicado en registro, login,
recuperación y alta/edición de staff. Sin migrar los correos existentes.

## Verificación

`auth-service`: **12 suites, 205 pruebas** en verde, con `lint` y `type-check`
limpios; frontend con `type-check` y `lint` de la pantalla de staff en verde.
Pendiente de reproducir en el navegador con las cuentas sembradas (owner/admin de
Barbería La Noche) y de desplegar para que llegue al servidor.

---

# Campaña 2026-12-13 — `BS-115`…`BS-183` · Auditoría integral

Origen: revisión de código completa en ocho dimensiones (arquitectura, seguridad,
base de datos, lógica y TypeScript, errores silenciosos y eventos, frontend,
calidad de los tests y operación), con los agentes de ECC. Detalle, evidencia y
escenario de cada fila en `QA-REPORT-BeautySpot-2026-12-13.md`. Recoge los
puntos 2 (dinero), 3 (bus de eventos) y 4 (operación) de la auditoría del
2026-10-25. El punto 5 (producto) va a `QA-PROPUESTAS-PM.md`.

Grupos por causa raíz:

| Grupo | Causa                                                   |
| ----- | ------------------------------------------------------- |
| G10   | El bus de eventos no garantiza la entrega               |
| G11   | Estado y dinero sin guarda de concurrencia              |
| G12   | Degradación mal aplicada: el respaldo se vuelve dato    |
| G13   | Gateway y llamadas internas                             |
| G14   | Aislamiento y autorización                              |
| G15   | Consistencia de datos (esquema, transacciones, índices) |
| G16   | Analytics no refleja reembolsos ni reprogramaciones     |
| G17   | Operación: backups, persistencia, alertas, despliegue   |
| G18   | Tests que no protegen lo crítico                        |
| G19   | Calidad de código y documentación                       |

## Tablero

Además de los estados de siempre, ⏸️ marca un hallazgo aceptado sin corregir
por decisión del usuario; la razón está en «Decisiones tomadas».

| ID     | Sev     | Grupo | Módulo       | Causa                                                          | Esfuerzo | Estado |
| ------ | ------- | ----- | ------------ | -------------------------------------------------------------- | -------- | ------ |
| BS-115 | Crítica | G10   | Eventos      | Consumidor que falla reencola en bucle; la DLX nunca se usa    | S        | ✅     |
| BS-116 | Crítica | G10   | Eventos      | El outbox marca PROCESSED lo que el broker no confirmó         | M        | ✅     |
| BS-117 | Alta    | G10   | Eventos      | Los eventos caducan a los 5 minutos                            | XS       | ✅     |
| BS-118 | Alta    | G10   | Eventos      | El canal de publicación no se recupera; health en verde        | M        | ✅     |
| BS-119 | Alta    | G10   | Eventos      | La DLQ no tiene reproceso ni alerta                            | M        | ✅     |
| BS-120 | Media   | G10   | Eventos      | Eventos sin cola enlazada se pierden (sin `mandatory`)         | M        | ✅     |
| BS-121 | Media   | G10   | Eventos      | El relay publica en paralelo y rompe el orden por agregado     | S        | ✅     |
| BS-122 | Media   | G10   | Eventos      | Reclamo del outbox sin lease; purga sin índice                 | S        | ✅     |
| BS-123 | Media   | G10   | Eventos      | `timestamp` del evento = momento de publicar                   | XS       | ✅     |
| BS-124 | Baja    | G10   | Eventos      | Config de RabbitMQ copiada 8 veces; eventos sin dueño          | S        | ✅     |
| BS-125 | Alta    | G11   | Agenda       | Transiciones de cita sin guarda: doble evento y puntos         | S        | ✅     |
| BS-126 | Alta    | G11   | Pagos        | Se puede cobrar una cita cancelada o no asistida               | XS       | ✅     |
| BS-127 | Alta    | G11   | Caja         | Movimiento manual entra en una sesión ya cerrada               | XS       | ✅     |
| BS-128 | Alta    | G11   | Pagos        | Un reembolso parcial marca todo el pago REFUNDED               | M        | ✅     |
| BS-129 | Alta    | G11   | Pagos        | Corregir un cobro compite con reembolsarlo                     | S        | ✅     |
| BS-130 | Media   | G11   | Pagos        | Cobrar dos veces la misma cita responde 500                    | XS       | ✅     |
| BS-131 | Media   | G11   | Pagos        | Canje de puntos: saga sin compensación duradera                | M        | ✅     |
| BS-132 | Media   | G11   | Pagos        | Dinero en coma flotante; faltan CHECK de dominio               | S        | ✅     |
| BS-133 | Alta    | G12   | Común        | La caché guarda el valor de respaldo (zona, política, horario) | S        | ✅     |
| BS-134 | Alta    | G12   | Facturas     | Factura con serie e IVA por defecto si core no responde        | XS       | ✅     |
| BS-135 | Alta    | G12   | Avisos       | Avisos perdidos y marcados como procesados                     | S        | ✅     |
| BS-136 | Media   | G12   | Común        | `pedirONulo` en lecturas que cambian el dato guardado          | S        | ✅     |
| BS-137 | Crítica | G13   | Gateway      | Cualquier cliente abre el circuit breaker de un servicio       | S        | ✅     |
| BS-138 | Alta    | G13   | Común        | `InternalHttpClient` convierte todo 4xx en 503                 | S        | ✅     |
| BS-139 | Media   | G13   | Gateway      | Timeouts internos que no caben en el del gateway               | M        | ✅     |
| BS-140 | Media   | G13   | Gateway      | Rutas públicas duplicadas a mano en el gateway                 | M        | ✅     |
| BS-141 | Baja    | G13   | Gateway      | Breaker half-open, `/health` sin caché, cookie `%` → 500       | S        | ✅     |
| BS-142 | Media   | G13   | Común        | El `requestId` no cruza las llamadas internas ni el outbox     | S        | ✅     |
| BS-143 | Alta    | G14   | Sesión       | ADMIN toma la cuenta global de un miembro de varios negocios   | M        | ✅     |
| BS-144 | Alta    | G14   | Clientes     | Ficha de otro negocio usable y legible (`resolve` sin tenant)  | S        | ✅     |
| BS-145 | Media   | G14   | Agenda       | PROFESSIONAL extrae contactos buscando en la agenda            | S        | ✅     |
| BS-146 | Media   | G14   | Negocio      | Un ADMIN puede dar de baja el negocio                          | XS       | ✅     |
| BS-147 | Alta    | G14   | Sesión       | Bloqueo por intentos evadible con peticiones en paralelo       | S        | ✅     |
| BS-148 | Media   | G14   | Sesión       | Bloqueo dirigido de cuenta ajena que el reseteo no levanta     | S        | ✅     |
| BS-149 | Media   | G14   | Sesión       | Pre-secuestro de cuenta con un correo ajeno                    | S        | ✅     |
| BS-150 | Baja    | G14   | Varios       | Staff de otro negocio, campos sin tope, imágenes externas      | XS       | ✅     |
| BS-151 | Alta    | G15   | Clientes     | Fusionar fichas con contactos complementarios da 500           | S        | ✅     |
| BS-152 | Alta    | G15   | Marketplace  | Los perfiles de profesional no se crean en producción          | M        | ✅     |
| BS-153 | Media   | G15   | Agenda       | La reserva serializable choca entre profesionales              | M        | ✅     |
| BS-154 | Media   | G15   | Agenda       | Bloqueos y reservas no se excluyen                             | M        | ✅     |
| BS-155 | Media   | G15   | Sesión       | Re-invitar a un miembro dado de baja da 500                    | S        | ✅     |
| BS-156 | Media   | G15   | Marketplace  | Reseñas: votos no atómicos, huérfanos, rating perdido          | S        | ✅     |
| BS-157 | Media   | G15   | Común        | Paginación sin desempate estable                               | XS       | ✅     |
| BS-158 | Media   | G15   | Común        | Índices que faltan para las consultas reales                   | S        | ✅     |
| BS-159 | Media   | G15   | Común        | Migraciones de producción con `statement_timeout` de 30 s      | XS       | ✅     |
| BS-160 | Media   | G15   | Común        | El log de TypeORM imprime parámetros (tokens, hashes)          | S        | ✅     |
| BS-161 | Media   | G15   | Negocio      | Alta de negocio llama a auth dentro de la transacción          | M        | ✅     |
| BS-162 | Baja    | G15   | Varios       | Preferencias sin unicidad, `take: 100`, purgas, 409 perdido    | S        | ✅     |
| BS-163 | Alta    | G16   | Analytics    | Reembolsos y reprogramaciones no llegan a los KPI              | M        | ✅     |
| BS-164 | Crítica | G17   | Operación    | Sin backups automáticos, externos ni probados                  | M        | ✅     |
| BS-165 | Alta    | G17   | Operación    | Redis sin AOF: perderlo revoca todas las sesiones              | XS       | ✅     |
| BS-166 | Alta    | G17   | Operación    | Sin métricas ni alertas                                        | S        | ✅     |
| BS-167 | Alta    | G17   | Operación    | Logs de Docker sin rotación                                    | XS       | ✅     |
| BS-168 | Alta    | G17   | Operación    | Sin vuelta atrás de versión                                    | M        | ✅     |
| BS-169 | Media   | G17   | Operación    | Contenedores como root y sin límites de recursos               | S        | ✅     |
| BS-170 | Media   | G17   | Operación    | Nada impide arrancar sin migrar                                | S        | ✅     |
| BS-171 | Media   | G17   | Operación    | El health del gateway da 200 degradado y sin Redis             | S        | ✅     |
| BS-172 | Media   | G17   | Operación    | Build no reproducible; cadena de suministro sin vigilar        | M        | ✅     |
| BS-173 | Media   | G17   | Operación    | Sin procedimiento de rotación de secretos                      | S        | ✅     |
| BS-174 | Baja    | G17   | Operación    | Imágenes sin fijar, corte al desplegar, Caddyfile fuera        | XS       | ✅     |
| BS-175 | Alta    | G18   | Tests        | Nadie prueba el aislamiento entre negocios con datos reales    | L        | ✅     |
| BS-176 | Alta    | G18   | Tests        | Outbox → RabbitMQ → consumidor nunca se ejecuta                | L        | ✅     |
| BS-177 | Alta    | G18   | Tests        | Rate limit y sesión solo con Redis simulado                    | M        | ✅     |
| BS-178 | Media   | G18   | Tests        | `schema-migrations` no prueba índices parciales ni CHECK       | M        | ✅     |
| BS-179 | Media   | G18   | Tests        | Asserts débiles y tests que dependen del reloj                 | S        | ✅     |
| BS-180 | Media   | G19   | Código       | Servicios dios y controladores de categorías clonados          | M        | ✅     |
| BS-181 | Media   | G19   | Docs         | Documentos 🟢 que contradicen el código                        | XS       | ✅     |
| BS-182 | Media   | G19   | Arquitectura | Acoplamiento síncrono en ciclo (core↔booking, core↔auth)       | M        | ⏸️     |
| BS-183 | Baja    | G19   | Frontend     | Descarga de PDF, `window.open`, `key={index}`, settings        | S        | ✅     |
| BS-184 | Media   | G14   | Caja         | Recepción abre la caja pero el panel no le deja cerrarla       | XS       | ✅     |
| BS-185 | Media   | G17   | Operación    | `main` no exige el check `ci`: se puede fusionar en rojo       | XS       | ✅     |

## Decisiones tomadas

| Tema   | Decisión                                                                                                                               |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| Ronda  | Primero auditar; el usuario elige qué grupos se corrigen y en qué orden                                                                |
| Ramas  | Un grupo por rama `fix/<tema>` (o `chore/` para G17), con su `docs(qa):`                                                               |
| BS-115 | El consumidor que falla aparca el evento en una cola de espera: reintento cada 60 s, 5 veces, y después a la cola de fallidos          |
| BS-116 | El reintento de publicación es del outbox; `emit` ya no publica en la DLQ                                                              |
| BS-119 | `tools/dlq` reprocesa a la cola del consumidor que rechazó; la alerta es `--comprobar` en un cron                                      |
| BS-124 | Los eventos sin consumidor dejan de publicarse y salen del catálogo; uno nuevo entra junto con quien lo consume                        |
| BS-138 | 401/403/408/429 de otro servicio siguen siendo 503: hablan de la llamada entre servicios, no de la petición                            |
| BS-128 | Estado `PARTIALLY_REFUNDED` (no tabla de reembolsos): `refund_amount` acumula; motivo, fecha y autor son los de la última devolución   |
| BS-128 | Un cobro devuelto en parte se factura por lo que se quedó el negocio                                                                   |
| BS-125 | El cambio de estado de una cita que otro acaba de cambiar responde 409, no 400                                                         |
| BS-145 | Un PROFESSIONAL ve toda la agenda pero solo opera sus citas (las que atiende o donde tiene una línea); con las demás, 403              |
| BS-145 | El PROFESSIONAL busca citas solo por el nombre del cliente, nunca por correo ni teléfono                                               |
| BS-143 | Activar y desactivar desde el staff toca la membresía; la cuenta global solo la edita su titular si trabaja en más de un negocio       |
| BS-171 | Sin autoheal: reiniciar un contenedor `unhealthy` exige montar `docker.sock`; lo avisa la vigilancia y lo decide una persona           |
| BS-168 | La vuelta atrás es a las imágenes de la versión anterior, que se quedan en el servidor; las migraciones no se revierten                |
| BS-172 | typeorm se queda en 0.3: sus avisos (glob, minimatch) solo afectan a rutas de la configuración, no a datos del usuario                 |
| BS-174 | Infraestructura fijada a parche (Postgres 16.16, Redis 7.4.12, RabbitMQ 3.13.7); RabbitMQ 4 se hace con Docker a mano                  |
| BS-133 | El respaldo se usa pero no se cachea; huso, política y horario siguen fallando en abierto mientras core no responda                    |
| BS-136 | Cierre de caja sin nombres y ficha sin cumpleaños se aceptan: lo primero se resuelve al leer, lo segundo en la siguiente reserva       |
| BS-172 | Dependabot sin el ecosistema Docker: la versión de Node está fijada a la vez en `.nvmrc` y en las imágenes                             |
| BS-152 | Los profesionales anteriores reciben perfil en su primera edición en core, no con un relleno masivo                                    |
| BS-152 | La baja oculta el perfil (`active`) sin borrar lo que el negocio configuró; si vuelve, reaparece como estaba                           |
| BS-163 | La devolución resta ingresos en el día del cobro y no descuenta la venta; el ingreso por profesional no se toca                        |
| BS-159 | `lock_timeout` 10 s en app y migraciones; `idle_in_transaction_session_timeout` 60 s solo en producción                                |
| BS-175 | Agenda y bloqueos por profesional aceptan un id ajeno: booking no sabe de quién es y solo lee y escribe en el negocio de quien llama   |
| BS-175 | Votar útil y denunciar una reseña publicada son de cualquier usuario, también de otro negocio                                          |
| BS-175 | Borrar un recurso ajeno responde 404, como leerlo, y no 200 con cero filas tocadas                                                     |
| BS-179 | Un error con código propio se lanza en el sobre `{ error: { code, message } }`, el único que el filtro respeta                         |
| BS-139 | Deadline propagado (`x-deadline`) en vez de bajar los timeouts: cada llamada interna espera lo que quede, y booking no escribe sin él  |
| BS-140 | El gateway autentica de forma opcional; qué ruta es pública lo decide cada servicio con `@Public()`, sin lista en el gateway           |
| BS-140 | Un token caducado o no válido no da 401 en el gateway: sigue anónima, y así login y renovación funcionan con la cookie vieja           |
| BS-131 | La reserva de puntos vive en core por intento de cobro (`solicitudId`), con estado; el evento del cobro la confirma                    |
| BS-131 | La compensación duradera es un barrido en core: a los 15 min pregunta a payment; sin respuesta no devuelve nada                        |
| BS-132 | Las migraciones de los CHECK se detienen si hay filas que los incumplen: los datos de dinero no se corrigen a ciegas                   |
| BS-148 | El bloqueo por fallos es por cuenta+IP (5) con un tope de cuenta entera (50), y avisa al titular; sin CAPTCHA ni servicio externo      |
| BS-149 | La contraseña se elige al confirmar el correo; la del alta no sobrevive a la confirmación                                              |
| BS-149 | El alta de staff no lleva contraseña: la persona la elige desde un enlace de 72 h que también confirma su correo                       |
| BS-155 | Invitar a quien fue dado de baja reactiva su membresía con el rol nuevo, otra vez pendiente de aceptar                                 |
| BS-156 | La media de negocio y profesional sigue contando las reseñas ocultas; se calcula en el mismo UPDATE que la escribe                     |
| BS-156 | `reviews.client_id` es el `userId` del autor: la fusión de fichas no toca las reseñas y su consumidor se retira                        |
| BS-161 | La membresía del dueño se pide a auth después de confirmar el negocio, y auth la asegura también al consumir `core.business.created`   |
| BS-162 | Una migración de índice único deduplica sola si hay una fila que manda (la última preferencia) y se detiene si son cobros              |
| BS-162 | Métricas por profesional: periodo de hasta 366 días, todas las filas, en vez de cortar en 100                                          |
| BS-162 | Purgas de auth: enlaces caducados a los 7 días y bloqueos sin actividad a los 30                                                       |
| BS-153 | Reservar, reagendar y bloquear toman un advisory lock por profesional en vez de SERIALIZABLE sobre el día del negocio                  |
| BS-154 | Los bloqueos se vuelven a comprobar dentro de la transacción de la reserva, con la agenda tomada                                       |
| BS-162 | Avisos: los leídos se borran a los 90 días y cualquiera al año; auditoría a los 365 días; los tres plazos por entorno                  |
| BS-120 | `mandatory`: un evento sin cola es un fallo que reintenta el outbox y acaba en DEAD, en vez de darse por publicado                     |
| BS-180 | Se separan los contratos internos de booking; payments y clients se quedan enteros: son una sola entidad con su ciclo de vida          |
| BS-183 | La clave de cada tramo de horario vive en el panel y no se envía; settings comparte un manejador de guardado y no se parte más         |
| BS-182 | Se acepta: las dos llamadas de core a booking fallan con un error claro, y replicar quién atendió a quién cuesta más que lo que evita  |
| BS-174 | RabbitMQ 4.4.2: las colas clásicas se pasan al formato 2 antes del salto, o la 4.x las arranca vacías                                  |
| BS-172 | Las imágenes se publican en GHCR solo desde un tag que pasó la CI entera; construir en el servidor sigue siendo posible                |
| BS-184 | Cierra la caja quien la abre (OWNER, ADMIN, RECEPTIONIST), como ya permitía el backend; la diferencia del arqueo queda en el historial |
| BS-185 | `ci` obligatorio en `main`, publicado por GitHub Actions; el dueño conserva el bypass (`enforce_admins` desactivado)                   |

## Pendiente de decidir

Nada en esta campaña.

## Detalle

### G10 · Bus de eventos (BS-115…BS-124, BS-135) ✅

- **Consumidores (BS-115):** `opcionesDeRabbitMQ` (`nest-common`) es la
  configuración de los ocho servicios. Un handler que lanza deja el evento en
  `beautyspot.reintentos.espera`. Vuelve a su cola al minuto y, al quinto
  intento, va a `beautyspot.dlx.dead`.
- **Publicación (BS-116, BS-117, BS-118):** canal de confirmación y sin
  `expiration`. `emit` lanza siempre que el broker no confirma, así que la fila
  sigue PENDING y la reintenta el outbox. Conexión y canal escuchan
  `error`/`close` y se reabren. El health check intenta reconectar y
  solo da verde con un canal vivo.
- **Relay (BS-121, BS-122, BS-123):** publica en orden por agregado y reclama
  los lotes con plazo. La purga va por lotes (`borrarEnLotes`) con índice
  (migraciones `IndicesDelBus`). El `timestamp` es el `createdAt` de la fila.
- **DLQ (BS-119):** `npm run dlq` lista, filtra y reprocesa (ver
  `tools/dlq/README.md`). `--comprobar` sale con 1 si la cola no está vacía.
- **Avisos (BS-135):** un fallo al enviar el correo o al dejar el aviso hace
  fallar el evento, que se reintenta. Sin destinatario no se encola nada
  (`CorreoSinDestinatario`).
- **Sin cola (BS-120):** `emit` publica con `mandatory`; si el broker lo
  devuelve (`basic.return` llega antes que el ack), lanza «Ninguna cola recibe»
  y el outbox lo reintenta hasta que el consumidor declare su cola. Probado
  contra RabbitMQ real (`evento-sin-cola`, auth).
- **Sin dueño (BS-124):** dejan de publicarse `auth.user.logged-in`,
  `auth.membership.created`/`role-changed`, `payment.cash.session.closed` y las
  trazas `notification.email.*`, que además llevaban el correo al bus. Salen de
  `EventNames` con `core.service.*` y `marketplace.review.updated`: quedan 29,
  todos con consumidor. La conexión de emergencia a la DLQ ya no existía.

### G11 · Dinero y estados (BS-125…BS-130) ✅

- **Citas (BS-125):** `transicionar` (booking) escribe con el estado de origen
  en el WHERE. Si no toca ninguna fila responde 409 y no encola el evento.
  Cubre confirmar, empezar, completar, cancelar, no presentado y reagendar.
- **Cobro de cita (BS-126, BS-130):** el contrato con booking trae `status`; se
  rechazan CANCELLED y NO_SHOW. El choque con `uq_payments_cita_viva` es 409.
- **Caja (BS-127):** `registerMovement` bloquea la sesión (`pessimistic_write`)
  dentro de una transacción, como el cierre. El importe tiene que ser > 0.
- **Devoluciones (BS-128):** `PARTIALLY_REFUNDED` entra en el CHECK y en
  `uq_payments_cita_viva` (migración `DevolucionParcial`, que también pasa a
  ese estado los REFUNDED con `refund_amount < amount`). La salida de efectivo
  descuenta lo que ya salió en devoluciones anteriores. El evento lleva lo
  devuelto esa vez.
- **Corrección (BS-129):** devolución y corrección releen el cobro con
  `pessimistic_write` y revalidan el estado dentro de la transacción.
- **Tests de integración:** `transiciones-concurrentes` (booking) y
  `devoluciones-concurrentes` (payment). Están escritos y compilan, pero no se
  han ejecutado: Docker no estaba levantado.

### G18 · Tests (BS-175…BS-179) ✅

- **Aislamiento por HTTP (BS-175):** una matriz por servicio (core, booking,
  payment, marketplace) levanta la aplicación real (módulos, guards globales,
  pipes) sobre la base de integración. Saca las rutas con parámetros de los
  propios controladores y el dueño del negocio B pide cada una sobre los
  recursos del negocio A: tiene que recibir 404 o 403. Un control comprueba que
  el dueño de A sí llega, y una ruta nueva que la matriz no sepa resolver hace
  fallar la prueba. Lo común está en `@beautyspot/nest-common`
  (`rutasConParametros`, `tokenDePrueba`, `pedirComo`). La matriz encontró
  que desactivar un recurso ajeno respondía 200 sin tocar nada (base de
  `TenantCrudService`, servicios y horario): ahora es 404.
- **Bus de punta a punta (BS-176):** `recorrido-del-bus` en analytics: outbox,
  relay, RabbitMQ real y consumidor, con cobro, redelivery deduplicado,
  devolución y reagendado. Los nombres de evento de `suscripcion` y del outbox
  se tipan contra `EventNames`.
- **Redis real (BS-177):** el límite de peticiones del gateway (por IP, por
  cuenta, concurrencia, TTL del script, ventana y Redis caído: cierra en
  credenciales y reserva pública, abre en lo demás) y los refresh vivos de auth.
- **Invariantes (BS-178):** `insertarFila` en `@beautyspot/database` rellena las
  columnas obligatorias y devuelve el código de Postgres. Cada
  `schema-migrations` comprueba que sus índices únicos parciales y sus CHECK
  rechazan lo que dicen, y dejan pasar lo que no cuentan (un cobro devuelto,
  una factura anulada, un correo vacío).
- **Asserts y reloj (BS-179):** auth comprueba qué se audita y sobre quién;
  crear una cita, el evento que encola. Los bloqueos cuentan las fechas desde
  el día del negocio. `doble-reserva-concurrente` ya usaba el día del negocio.
  La prueba nueva de `InternalHttpClient` contra un controlador `@Internal`
  real destapó que el guard del secreto rechazaba sin el sobre que el filtro
  respeta, así que el reintento con el secreto anterior no se disparaba nunca
  durante una rotación: corregido.

### G15 / G16 · Consistencia (BS-151, BS-152, BS-157…BS-160, BS-163) ✅

- **Fusión de fichas (BS-151):** la fusión bloquea las dos fichas en orden de
  id y las revalida dentro de la transacción. Vacía correo, teléfono y puntos
  de la absorbida antes de guardar la superviviente, así que los índices únicos
  por negocio ya no rechazan el caso más habitual (una ficha con teléfono y otra
  con correo). El canje rechaza las fichas fusionadas. El int-test
  `fusion-de-fichas` está escrito pero no se ha ejecutado aquí.
- **Perfiles de profesional (BS-152):** marketplace consume
  `core.professional.created` y `updated` con un `sincronizar` idempotente.
  Core publica también la baja (`active` y `specialties` en el payload).
  Índice único `(business_id, professional_id)`, con migración que conserva el
  perfil más antiguo. Fuera las rutas internas `sync` y `deactivate`, que
  nadie llamaba.
- **Paginación (BS-157):** `paginate` y `paginarQueryBuilder` desempatan por
  la clave primaria cuando el orden no la incluye.
- **Índices (BS-158):** entidad y migración en booking (citas abiertas, negocio
  y estado), payment (movimientos por cobro, cobros y facturas por cliente),
  auth (reseteos y verificaciones por usuario) y core (profesionales por sede y
  categoría, servicios por categoría, asignaciones por servicio).
- **Migraciones (BS-159):** el DataSource de migraciones quita
  `statement_timeout` y `query_timeout` y pone `lock_timeout` de 10 s.
- **Log (BS-160):** `RegistroSinParametros` escribe el SQL sin sus parámetros.
- **Analytics (BS-163):** las devoluciones restan de los ingresos del día del
  cobro (el payload lleva ese día) y las citas reagendadas pasan del día viejo
  al nuevo.
- **Pendientes del grupo:** ninguno; BS-153/154 y la retención de BS-162 se
  cerraron en «G15 · Consistencia, resto».

### G15 · Consistencia, resto (BS-153, BS-154, BS-155, BS-156, BS-161, BS-162)

- **Agenda (BS-153, BS-154):** `tomarAgendas` toma con
  `pg_advisory_xact_lock` la agenda de cada profesional implicado, en orden.
  El alta y el reagendado de citas lo hacen en una transacción READ COMMITTED
  (fuera SERIALIZABLE y su reintento) y, con la agenda tomada, repiten la
  comprobación de solapes y la de bloqueos (`hayBloqueoEn`). El alta de
  bloqueos toma la misma agenda antes de mirar las citas y guardar.
- **Re-invitar (BS-155):** `MembershipsService.create` busca la membresía del
  usuario en el negocio con bloqueo, activa o no: si está dada de baja la
  reactiva con el rol nuevo; si ya es miembro activo, 403; si otra alta
  simultánea gana el único, 409.
- **Reseñas (BS-156):**
  - El voto de «útil» se inserta con `ON CONFLICT DO NOTHING` y solo suma
    quien lo inserta; quitarlo resta solo si borra el voto. Todo en una
    transacción, y votar una reseña que no existe da 404 sin dejar el voto.
  - `remove` borra votos y denuncias con la reseña.
  - `updateRating` de negocio y profesional es un único
    `UPDATE … FROM (SELECT AVG, COUNT)`.
  - Fuera `handleClientMerged` de marketplace; DEPLOY.md indica borrar la
    cola `marketplace.core.client.merged`.
- **Alta de negocio (BS-161):** `createWithOwner` confirma negocio, siembra y
  evento sin llamar a auth; después pide la membresía OWNER y, si falla, lo
  deja en el log. Auth la asegura (`MembershipsService.asegurar`, idempotente)
  por `POST /internal/memberships` y al consumir `core.business.created`
  (`AuthEventListeners`).
- **Detalles (BS-162):**
  - `notification_preferences`: índice único `uq_notification_preferences` y
    guardado con `ON CONFLICT`; la migración `PreferenciaUnica` deja la última
    escrita de cada grupo repetido.
  - `DevolucionParcial` (payment) se detiene nombrando las citas que
    quedarían con dos cobros vivos, en vez de fallar al crear el índice.
  - `GET /analytics/metrics`: sin `take: 100`; periodo de hasta 366 días.
  - `PATCH /core/professionals/:id` admite `updatedAt` y responde 409
    `EDICION_SIMULTANEA`; el formulario del panel lo manda y ofrece recargar.
  - Los avisos de notification ya se escribían con el `manager` de `once`.
  - Fuera los índices simples de (negocio, correo) y (negocio, teléfono) de
    `clients`: los únicos parciales sirven la búsqueda (comprobado con
    EXPLAIN).
  - `PurgaDeCaducadosWorker` (auth) borra cada 6 h los enlaces caducados hace
    más de 7 días y los bloqueos sin actividad en 30.
  - La misma purga borra la auditoría de más de 365 días
    (`AUDIT_LOGS_RETENTION_DAYS`); `PurgaDeNotificacionesWorker` borra cada
    6 h los avisos leídos de más de 90 días y cualquiera de más de un año.
    Las dos tablas tienen índice por fecha.
- **Integración:** `doble-reserva-concurrente` (booking: seis profesionales
  a la vez y bloqueo contra reserva), `resenas-concurrentes` (marketplace),
  `preferencias-unicas` y `purga-de-notificaciones` (notification), `migracion-devolucion-parcial`
  (payment), `purga-de-caducados` y `dueno-del-negocio` (auth).

### G12 · Degradación (BS-133, BS-134, BS-136) ✅

- **Caché (BS-133):** `sinCachear(valor)` (nest-common) hace que `remember`
  entregue un respaldo sin guardarlo. Lo usan el huso del negocio
  (`ZonaDelNegocioService`), la política de reserva y el horario (booking): un
  fallo de core ya no deja una hora el día equivocado ni diez minutos sin límite
  de horario. Solo se cachea lo que core respondió de verdad.
- **Facturas (BS-134):** `datosFiscalesDe` usa `pedir`: sin core, `POST
/invoices` responde 503 antes de reservar número.
- **Lecturas (BS-136):**
  - La búsqueda de citas con `search` responde 503 sin core, en vez de buscar
    solo por servicio.
  - `FichasDelUsuarioService` falla ante una respuesta que no es una lista.
  - El worker de capacidad usa `pedir` y registra el fallo; cada pasada repasa
    siete días, así que el hueco se rellena en la siguiente.
  - Los nombres de negocio en auth registran el fallo antes de seguir sin
    ellos.
  - El error de red del cliente interno conserva su `cause`.
  - `INTERNAL_API_SECRET` ya se validaba al arrancar (`REQUISITOS_COMUNES` de
    la fábrica y el `main.ts` del gateway): no cambia.
  - El cierre de caja sin nombres y la ficha sin cumpleaños se aceptan (ver
    decisiones).

### G17 · Operación (BS-164…BS-174) ✅

- **Copias (BS-164):** `infra/backup/backup.sh` vuelca las 7 bases con
  `pg_dump -Fc` y empaqueta `media_data`. Lo sube cifrado con restic a un
  bucket externo, con retención 7/4/12. `restaurar.sh` usa
  `pg_restore --clean --if-exists --single-transaction`, y `ensayar.sh` restaura
  la última copia en un Postgres desechable. DEPLOY.md §8 trae la puesta en
  marcha paso a paso y las líneas de cron. Los scripts no se han ejecutado contra
  un repositorio real: el primer `backup.sh` en el VPS es su prueba.
- **Redis (BS-165):**
  - Usa `--appendonly yes --appendfsync everysec --maxmemory 256mb
--maxmemory-policy noeviction`.
  - La contraseña va en `REDISCLI_AUTH`, así que el healthcheck ya no la
    lleva (parte de BS-174), y `${REDIS_PASSWORD:?}` impide arrancar sin ella.
  - DEPLOY.md explica cómo activar AOF en caliente en un Redis que ya corría, para
    que nadie pierda la sesión.
- **Logs (BS-167):** el ancla `x-logging` (json-file, 5 × 20 MB) se aplica a los
  12 contenedores.
- **Vigilancia (BS-166):** dos piezas.
  - Un monitor externo sobre `/api/health`.
  - `infra/vigilancia/vigilar.sh` en el cron, que revisa disco, contenedores,
    outbox (PENDING de más de 5 min o DEAD), cola de fallidos, certificado y
    antigüedad de la última copia.
  - Avisa por ntfy una vez por problema, recuerda cada 6 h y avisa al
    resolverse.
  - Probado con `docker`, `df` y `curl` simulados; en un servidor, todavía no.
- **Vuelta atrás (BS-168):** DEPLOY.md §8.
  - La actualización exige una copia antes de migrar.
  - Volver es poner la `VERSION` anterior: sus imágenes siguen en el
    servidor y arrancan con las migraciones nuevas aplicadas, porque el
    arranque solo exige las suyas.
  - Si una migración rompió datos, se restaura la copia con el gateway parado.
- **Contenedores (BS-169):**
  - Las 9 imágenes corren como `node`.
  - El ancla `x-app` aplica `cap_drop: [ALL]`, `no-new-privileges` y
    `stop_grace_period: 30s`.
  - Cada contenedor tiene `mem_limit`.
  - Un volumen `media_data` ya creado hay que darlo a `1000:1000` una vez
    (DEPLOY.md).
- **Migraciones (BS-170):** `exigirMigracionesAlDia` (nest-common) compara, en
  producción, `dist/migrations` con la tabla `migrations` y aborta el arranque
  si falta alguna.
- **Health (BS-171):** el gateway responde 503 si algún servicio o Redis falla, e
  incluye Redis con un `ping` de 1 s. Sin autoheal (ver decisiones).
- **Dependencias (BS-172, en parte):**
  - `npm audit fix` sin `--force` y nodemailer 10.6.7: de 17 vulnerabilidades
    de producción (4 críticas, 1 alta) quedan 3 moderadas de typeorm 0.3
    (glob, minimatch), que no reciben datos del usuario.
  - CI y las 9 imágenes usan `npm ci`; el workflow declara `permissions:
contents: read`; `npm audit --omit=dev --audit-level=critical` corre en
    `quality`.
  - Las actions van fijadas por SHA, y Dependabot vigila npm (semanal, sin
    mayores) y las actions.
  - Las imágenes de los servicios podan las devDependencies y migran desde
    `dist/` (`migration:run:dist`). El patrón de migraciones toma `.js` o
    `.ts`, nunca los `.d.ts`.
  - El frontend corre el servidor `standalone`. La traza incluye las
    bibliotecas de libvips: sin ellas sharp no carga y el optimizador sirve las
    imágenes sin convertir.
  - Comprobado en local: las 7 bases cargan sus migraciones desde `dist`,
    ningún `require` cae fuera de producción, el standalone sirve AVIF y
    nodemailer entrega contra un SMTP de prueba. Las imágenes no se han
    construido: Docker estaba apagado, lo hará el job `docker-build` de CI.
  - Un tag `v*.*.*` pasa la CI entera y el job `publicar` sube las 9 imágenes
    a GHCR. El compose de producción toma el prefijo de `IMAGENES`
    (`beautyspot` para construir en el servidor). Sin probar contra GHCR:
    hace falta empujar un tag.
- **Secretos (BS-173):**
  - `JWT_SECRET`, `JWT_REFRESH_SECRET` e `INTERNAL_API_SECRET` aceptan un
    `<SECRETO>_ANTERIOR`: se firma con el actual y se acepta también el
    anterior.
  - El guard interno rechaza con `INTERNAL_SECRET_REJECTED`, y el cliente
    repite con el anterior solo ante ese código, así que el orden de reinicio da
    igual.
  - El arranque valida el anterior como al actual.
  - El gateway fija HS256.
  - DEPLOY.md trae el procedimiento, también para Postgres, RabbitMQ y Redis.
- **Despliegue (BS-174):**
  - `stop_grace_period` puesto, y el relay del outbox deja de reclamar al
    parar y espera al sondeo en curso, hasta 20 s.
  - La contraseña de Redis ya no va en el healthcheck.
  - Postgres 16.16, Redis 7.4.12 y RabbitMQ 4.4.2, los mismos en los tres
    compose y en CI. DEPLOY.md §8 explica cómo subir de versión mayor.
  - RabbitMQ 4 se ensayó sobre un volumen de la 3.13 con colas y mensajes: sin
    pasar antes las colas clásicas al formato 2 (una política), la 4.x las
    arranca vacías. Con la política conserva colas, argumentos y mensajes, y
    los tests de integración de los ocho servicios pasan contra ella.
  - El broker tiene `hostname` fijo, porque guarda sus datos en
    `rabbit@<hostname>` y cada recreación del contenedor arrancaba un nodo
    vacío. `infra/docker/rabbitmq/memoria.conf` le da sus 512 MB: calculaba el
    umbral sobre la RAM de la máquina.
  - `infra/caddy/Caddyfile` versionado y DEPLOY.md §6 con la lista del
    servidor (cortafuegos, SSH con clave, parches automáticos).

### G14 · Aislamiento y sesión (BS-143…BS-150) ✅

- **Staff (BS-143):** `exigirCuentaSoloDeEsteNegocio` (auth) rechaza editar a
  quien es OWNER de algún negocio o tiene otra membresía activa. `toggleActive`
  cambia solo la membresía; al reactivar, la cuenta se reactiva únicamente si
  no tiene otra membresía.
- **Fichas (BS-144):** `/internal/profiles/resolve` exige `businessId` y busca
  cliente y profesional dentro de él. `exigirClienteDelNegocio` (nest-common)
  valida la ficha contra core en el alta de citas, walk-ins, cobros sin cita y
  facturas a mano. El cobro de una cita exige que sea al cliente de la cita, y
  los ids de `CreatePaymentDto` y `CreateInvoiceDto` son `@IsUUID`.
- **Agenda (BS-145):** `exigirCitaPropia` (booking) consulta a core
  `/internal/profiles/professional-by-user`. Si falla, no se opera la cita. El
  PROFESSIONAL busca con `soloNombre`. El frontend oculta las acciones sobre
  citas ajenas (`citasQuePuedeOperar`).
- **Negocio (BS-146):** `DELETE /businesses/:id` es solo de OWNER y SUPER_ADMIN, y
  el `active` del PATCH también.
- **Acceso (BS-147, BS-148):**
  - El contador de fallos se incrementa en la base, con `RETURNING`, y el
    bloqueo lo escribe un único UPDATE condicionado.
  - El reseteo consume el token con `WHERE used_at IS NULL` y limpia el bloqueo.
  - El bucket de cuenta del gateway es por operación.
  - Los fallos se cuentan por cuenta e IP en `bloqueos_de_acceso`
    (`BloqueosDeAccesoService`): a los 5 se bloquea esa IP, con la escalada de
    siempre, y la cuenta entera a los 50. El gateway manda `x-client-ip`
    (`@IpDelCliente`) y descarta la del cliente. Cada bloqueo encola
    `auth.cuenta.bloqueada` (plantilla `cuenta-bloqueada`), a lo sumo uno por
    hora. El reseteo levanta los de todas las IP.
- **Pre-secuestro (BS-149):** `POST /auth/verify-email` recibe `{ token,
password }` y la contraseña elegida sustituye a la del alta; el token se
  gasta con un UPDATE condicionado y anula los demás. La página
  `/verify-email` pide la contraseña. `createStaff` crea la cuenta sin
  contraseña usable y sin confirmar, y `auth.staff.alta` lleva un enlace de
  72 h en la bienvenida de equipo; `resetPassword` confirma el correo.
- **Fugas menores (BS-150):** `GET /memberships/business/:id` solo para el
  negocio activo. Topes en `notes` (1000), `guestName` y `serviceName` (200).
  La imagen de servicio pasa por `asegurarImagenPropia` y el avatar por
  `@EsImagenSubida`. Los compose publican los puertos en `127.0.0.1`.
- **Integración:** `schema-migrations` de auth con `bloqueos_de_acceso` y
  `bloqueos-de-acceso` pasan.

### G11 · Dinero (BS-131, BS-132) ✅

- **Canje de puntos (BS-131):** core guarda cada canje en `canjes_de_puntos`,
  uno por `(business_id, solicitud_id)` con estado RESERVADO, CONFIRMADO o
  DEVUELTO (`CanjesService`). `puntos/reservar` con el mismo intento no
  descuenta de nuevo (una reserva simultánea choca con el único y su
  transacción se deshace); `puntos/devolver` solo actúa sobre lo reservado.
  `payment.points.redeemed` lleva el `solicitudId` y confirma el canje.
  `CanjesHuerfanosWorker` (cada 5 min, `CANJES_BARRIDO_INTERVAL_MS`) revisa
  los reservados de más de 15 min contra `GET
/internal/payments/por-solicitud/:solicitudId`. Payment exige `solicitudId`
  para canjear, y un reenvío que devuelve el cobro previo ya no devuelve sus
  puntos.
- **Redondeo (BS-132):** `redondearAPesos` en `@beautyspot/shared-utils` (con
  `Number.EPSILON`). La factura manual redondea por línea; el arqueo, al
  acumular y antes de comparar.
- **CHECK (BS-132):** `CHK_payments_importes`, `CHK_clients_loyalty_points` y
  `CHK_reviews_rating`, en la entidad y en la migración. `insertarFila`
  rellena los numéricos con 1.
- **Integración:** las tres `schema-migrations` y `canje-de-puntos` de core y
  de payment pasan.

### G13 · Gateway y llamadas internas (BS-139…BS-142) ✅

- **Deadline (BS-139):** el gateway manda `x-deadline`, su tiempo límite menos
  `PROXY_MARGEN_DEADLINE_MS`. `requestContextMiddleware` lo guarda en el
  contexto (tope de 30 s). `InternalHttpClient` recorta cada llamada a lo que
  quede, lo reenvía y no llama si ya no queda nada. `exigirTiempoRestante()`
  da 503 antes de escribir: booking lo aplica al crear y al reagendar.
- **Rutas públicas (BS-140):** `AuthGatewayGuard` ya no tiene lista. Con un
  token válido adjunta el usuario (y de él sale `x-business-id`); sin token, o
  con uno que no vale, la petición sigue anónima. El `JwtAuthGuard` global de
  cada servicio da 401 a lo que no lleva `@Public()`.
- **Menores (BS-141):** el breaker normaliza la clave (`nombreDeServicio`),
  limita las pruebas en vuelo en HALF_OPEN, reabre ante un fallo y limpia los
  contadores en cada transición. `/health` público cachea 5 s con una sola
  medición en vuelo. `leerCookie` no lanza con un `%`. En producción, el
  gateway no arranca sin `TRUST_PROXY` entero (`enterosEnProduccion`).
- **Correlación (BS-142):** `x-request-id` solo se acepta con forma de id (64
  caracteres alfanuméricos y guiones) y viaja en las llamadas internas. El
  outbox lo guarda en `correlation_id` (migración `CorrelacionDelOutbox` en
  auth, core, booking, marketplace y payment) y el relay lo publica como
  `correlationId`, también en las propiedades AMQP.
  `ContextoDeEventoInterceptor` ejecuta cada handler de evento con ese id.
- **Integración:** pasan, también `schema-migrations` con la migración
  nueva.

### G13 · Breaker del gateway (BS-137, BS-138) ✅

- **Gateway (BS-137):** `prepararReenvio` resuelve destino y cabeceras y valida
  la subida antes de `circuitBreaker.execute`. El breaker ignora toda
  `HttpException` 4xx (`esFalloDelServicio`): ni suma fallo ni cuenta como
  éxito.
- **Llamadas internas (BS-138):** `ErrorDeServicioInterno` es una
  `HttpException` con el estado del otro lado cuando es un rechazo de la
  petición (`esRechazoDeLaPeticion`: 4xx salvo 401, 403, 408 y 429), con el
  mensaje y el código de su sobre. Lo demás sigue siendo 503. El texto técnico
  (servicio, estado, ruta) queda en `message` para los logs.

### G19 · Código y documentación (BS-180, BS-181, BS-183 ✅, BS-182 ⏸️)

- **Categorías (BS-180):** las de servicio y de profesional paginan con
  `paginacionDeCatalogo` (página y límite acotados, sin `NaN`) y reordenan con
  `ReordenarCatalogoDto` (uuids, posiciones ≥ 0, sin repetidos, hasta 500).
  `professionals-count` pasa a GET; fuera un `@Roles` repetido.
- **Casts (BS-180):** la tarifa propia de `ProfessionalService` es nullable en
  el tipo; los casts que quedan sobre TypeORM llevan comentario.
- **Servicios grandes (BS-180):** `ContratosInternosDeCitasService` atiende
  `internal/appointments`; `AppointmentsService` queda para la agenda.
- **Documentos (BS-181):** 04-ARQUITECTURA (elección de negocio con
  `x-business-id`, 5xx que llega tal cual, propiedad de datos) y DEPLOY (pools
  de 15 y 10, `@Internal()`, arranque con colas sin declarar).
- **Panel (BS-183):** la descarga de PDF hace clic con el enlace en el
  documento y revoca la URL al minuto; «Ver perfil público» con `noopener` y
  slug codificado; los tramos del horario llevan clave propia.
- **Acoplamiento (BS-182), aceptado:** core llama a booking para borrar un
  profesional (si tiene historial) y para la lista de clientes de un
  profesional; booking llama a core para casi todo. Las dos llamadas de core
  fallan cerradas y con un error claro. Romperlo pediría replicar en core, por
  eventos, quién ha atendido a quién, con una carga inicial desde booking.

### Revisión de la documentación (BS-184, BS-185) ✅

Salieron al revisar los documentos contra el código.

- **Caja (BS-184):** `cash_register_close` del panel incluye RECEPTIONIST,
  como el `@Roles` del controlador. Con una sola caja abierta por sede, una que
  recepción no podía cerrar bloqueaba la apertura del día siguiente. Un test de
  `permissions` exige que abrir y cerrar tengan los mismos roles.
- **CI (BS-185):** la protección de `main` exige el check `ci` (app GitHub
  Actions); se conservan el bloqueo de force-push y de borrado.
