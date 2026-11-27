/**
 * Manual de uso de la app (calendario y Caja Diaria), escrito a partir del código el 27/11/2026.
 * Lo usa la pestaña "Cómo hago" del panel de consultas. Si cambia una pantalla, actualizar acá.
 * Los comentarios <!-- archivo:línea --> indican de dónde sale cada paso (no se muestran).
 */
export const MANUAL = `# Manual de la app — Calendario y Caja Diaria

Basado en el código de \`src/components/calendario/*\` y \`src/app/(dashboard)/caja/page.tsx\`. Los textos entre comillas son los que aparecen tal cual en pantalla.

## Calendario

### Quién ve qué (roles)
1. **Recepción / staff / admin**: ven todo, pueden crear, editar, mover, bloquear y usar Recordatorios / Reenganche.
2. **Profesional** (usuario cuyo email coincide con el de una profesional y que no es admin): modo **solo lectura**. Ve solo su propia columna, no puede crear turnos ni moverlos, no ve los botones "Bloquear / Habilitar", "Recordatorios" ni "Reenganche", y al tocar un turno se abre el panel de detalle (sin "Editar", "Anular" ni WhatsApp).
3. No hay ninguna otra restricción admin vs staff dentro del calendario.
<!-- CalendarioView.tsx:207-218, 240-244, 359-406, 444-489, 539-557; CitaDetailPanel.tsx:150, 281-312 -->

### Qué muestra la grilla
1. Vista de un día, de 8:00 a 21:00, una columna por profesional (solo profesionales activas y visibles en calendario).
2. Arriba de cada columna: franjas libres en verde (ej. "10:00 – 12:30", huecos de 30 min o más), "Sin disponibilidad" en rojo, o "No trabaja hoy". Al lado del nombre, un número con la cantidad de turnos del día.
3. Zonas rayadas en rojo = fuera del horario laboral. Recuadros rojos punteados = bloqueos ("Bloqueado" o el motivo). Franjas verdes = horario habilitado extra (etiqueta "Habilitado HH:MM-HH:MM" o el motivo).
4. Cada turno muestra hora, clienta ("Sin cliente" si no tiene) y servicio. Si tiene seña paga aparece "💰 Seña" (o "💰" en turnos cortos).
5. En computadora, al pasar el mouse sobre un turno aparece una ficha con estado, servicio, horario, duración, precio, método de pago y notas ("Clic para ver detalle").
6. Línea roja = hora actual (solo hoy).
7. **Importante**: la grilla solo muestra turnos en estado **Pendiente** o **Confirmada**. Los turnos Completados, Cancelados o No asistió desaparecen del calendario.
<!-- CalendarioResourceDayView.tsx:26-27, 543-581, 632-713, 751-768, 798-863; CalendarioView.tsx:127-135 -->

### Cambiar de día / volver a hoy
1. **Computadora**: usá las flechas ‹ › para ir al día anterior/siguiente, o el botón con ícono de calendario para elegir una fecha. El título muestra "Calendario — <día dd/mm/aa>".
2. **Celular**: flechas ‹ › a los costados; tocá la fecha del medio para abrir el calendario y elegir día.
3. Si no estás en el día de hoy aparece el botón "Hoy" para volver.
<!-- CalendarioView.tsx:317-338, 407-411, 416-443, 490-494 -->

### Ver por profesional
1. **Computadora**: a la derecha del encabezado hay filtros: "Todos" (muestra/oculta todas) y un botón por profesional para prender/apagar su columna. Si apagás todas aparece "Seleccioná al menos un profesional para ver el calendario."
2. **Celular**: se ve **una sola profesional** por vez. Elegila tocando su nombre en la fila de pestañas, o deslizá el dedo a izquierda/derecha sobre la grilla para pasar a la siguiente/anterior.
<!-- FiltrosProfesional.tsx:21-64; CalendarioView.tsx:339-357, 496-502, 513-529, 546-549 -->

### Crear un turno
1. **Desde la grilla** (computadora o celular): tocá un espacio vacío en la columna de la profesional, a la hora deseada (cuadrícula de 15 minutos). Se abre "Nueva cita" con la profesional y la fecha/hora ya cargadas. Funciona también dentro de una franja verde "Habilitado".
2. **Desde el botón "+"**: solo existe en **celular** (botón redondo abajo a la derecha). Abre "Nueva cita" con la profesional de la pestaña elegida. En computadora no hay botón "+": se crea tocando la grilla. (verificar: al abrir con "+" el formulario no se reinicia, así que revisá "Fecha y hora" y "Profesional" antes de guardar.)
3. Completá los campos (ver subsecciones siguientes): "Cliente", "Profesional", "Servicio", "Método de pago", "Monto a cobrar", seña (opcional), "Fecha y hora", "Notas (opcional)".
4. Tocá "Crear cita". Aparece "Cita creada".
5. Avisos antes de guardar (podés aceptar y guardar igual):
   - Si la profesional no trabaja ese día: "⚠️ <Nombre> no trabaja este día. ¿Guardar de todas formas?"
   - Si está fuera de su horario: "⚠️ Este horario está FUERA del bloque laboral de <Nombre>. Trabaja: <rangos>. ¿Guardar de todas formas?"
   - Si cae en un bloqueo: "⚠️ Este horario cae dentro de un BLOQUEO de <Nombre> (HH:MM-HH:MM). ¿Guardar de todas formas?"
   - Si la clienta ya tiene otro turno superpuesto: "⚠️ Este cliente ya tiene otro turno reservado a las HH:MM con <Profesional>. ¿Confirmar de todas formas?"
6. La duración la pone el servicio (si no hay servicio, 30 min). El turno queda en estado "Pendiente" (verificar: valor por defecto de la base).
<!-- CalendarioView.tsx:220-234, 606-619; CitaDialog.tsx:177-194, 300-383, 413-429, 926-929 -->

### Elegir clienta o crear una nueva
1. En "Cliente" escribí en "Buscar por nombre o teléfono..." y elegí de la lista (busca por nombre, apellido o teléfono; muestra hasta 20).
2. Si no existe, tocá "+ Nuevo cliente", completá "Nombre", "Apellido" y "Teléfono (ej: 5491112345678)" y tocá "Crear" (o "Cancelar").
3. Nombre y teléfono son obligatorios ("Completá nombre y teléfono"). Si el teléfono es inválido: "Teléfono inválido".
4. Si ya hay una clienta con ese teléfono aparece: "⚠️ Ya existe un cliente con ese teléfono: "<nombre>". ¿Querés usarlo para esta cita? (Aceptar = usar el existente / Cancelar = revisar el número)".
5. La clienta es opcional: se puede guardar un turno sin clienta (se ve "Sin cliente").
<!-- CitaDialog.tsx:215-228, 477-537, 590-673; validators.ts:37-44 -->

### Elegir servicio y profesional
1. En "Servicio" escribí en "Buscar servicio..." y elegí (muestra la duración en min). El servicio es opcional para guardar.
2. Al elegir un servicio, el "Monto a cobrar" se completa solo con el precio del servicio para el método de pago marcado.
3. En "Profesional" elegí de la lista ("Seleccionar profesional"). Si ya elegiste servicio, solo aparecen las profesionales que lo hacen. La profesional es obligatoria.
<!-- CitaDialog.tsx:100-106, 230-239, 675-746 -->

### Método de pago y cómo cambia el precio
1. En "Método de pago" hay tres botones: "Efectivo", "MP" y "Transf.", cada uno con el precio del servicio entre paréntesis.
2. "Efectivo" y "Transf." usan el **precio efectivo** del servicio; "MP" usa el **precio Mercado Pago**.
3. Al cambiar de método, el "Monto a cobrar" se actualiza solo (con promo si corresponde), **salvo** que lo hayas escrito a mano: en ese caso no se pisa.
4. Por defecto un turno nuevo arranca en "Efectivo".
<!-- CitaDialog.tsx:108-112, 241-268, 748-777 -->

### Monto a cobrar
1. El campo "Monto a cobrar" ($) siempre se puede editar a mano.
2. Si lo cambiaste y difiere del precio del servicio aparece "Restablecer ($ precio)" para volver al precio de lista.
3. Si lo dejás vacío, al guardar se usa el precio del servicio para ese método.
<!-- CitaDialog.tsx:141-145, 356, 818-848 -->

### Promociones
1. Si hay una promo activa que aplica a ese servicio, horario, profesional y método, aparece el cartel "Promo aplicable: <nombre>" con precio tachado → precio final y "(ahorro $...)".
2. Tocá "Aplicar" para poner el precio de promo en "Monto a cobrar". (Al cambiar el método de pago, si el precio venía calculado, ya se pone el de promo automáticamente.)
3. La promo queda registrada en el turno solo si el monto guardado coincide exactamente con el precio de promo.
4. Al editar un turno que tenía promo, si ya no aplica aparece "La promo original ya no aplica — Probablemente cambió el método de pago o el horario. El precio se ajustó al valor sin descuento; revisá antes de guardar." (verificar: el precio no se ajusta solo, revisalo a mano.)
<!-- CitaDialog.tsx:114-139, 385-388, 779-816 -->

### Editar un turno
1. Tocá el turno en la grilla: se abre directamente "Editar cita" (para staff no se abre el panel de detalle).
2. Arriba se ve el estado, el método de pago y, si la clienta tiene teléfono, el botón "WhatsApp".
3. Cambiá lo que necesites (clienta, profesional, servicio, método, monto, fecha y hora, notas) y tocá "Actualizar cita". Aparece "Cita actualizada" y el calendario salta al día del turno.
4. Se aplican los mismos avisos de horario/bloqueo/superposición que al crear.
5. "Cancelar" (al lado de "Actualizar cita") cierra sin guardar. Ojo: la seña se guarda al instante aunque cierres sin actualizar.
<!-- CalendarioView.tsx:236-245, 290-297; CitaDialog.tsx:160-176, 390-411, 569-586, 926-933 -->

### Mover / reprogramar un turno
1. **Arrastrando** (solo computadora, con mouse): agarrá el turno y soltalo en otra hora y/o en la columna de otra profesional. Se ajusta a intervalos de 15 min y se ve un recuadro fucsia punteado de destino. Aparece "Cita movida".
2. Al arrastrar **no** hay avisos de horario laboral, bloqueo ni superposición: revisá vos que el lugar esté libre.
3. En **celular** no se puede arrastrar. Para reprogramar, abrí el turno y cambiá "Fecha y hora" (y/o "Profesional"), luego "Actualizar cita".
4. Para pasar el turno a otro día, cambiá "Fecha y hora" en "Editar cita".
5. La seña queda en el mismo turno al moverlo o reprogramarlo (es el mismo registro).
<!-- CalendarioResourceDayView.tsx:255-384; CalendarioView.tsx:272-288 -->

### Cambiar el estado (confirmar, completar, cancelar, no asistió)
1. Estados existentes: "Pendiente", "Confirmada", "Completada", "Cancelada", "No asistió".
2. Abrí el turno ("Editar cita") y abajo, en "Cambiar estado", tocá: "Confirmar", "Completar", "Cancelar" o "No asistió" (no aparece el del estado actual). Aparece "Cita marcada como <estado>".
3. No hay botón para volver a "Pendiente".
4. Al pasar a Completada, Cancelada o No asistió, el turno **desaparece de la grilla** (solo se muestran Pendiente y Confirmada).
<!-- constants.ts:140-146; CitaDialog.tsx:457-475, 936-965; CalendarioView.tsx:131 -->

### Cancelar un turno
1. Abrí el turno y en "Cambiar estado" tocá "Cancelar" (en rojo). Ojo: no confundir con el botón "Cancelar" de al lado de "Actualizar cita", que solo cierra la ventana.
2. Si el turno tiene seña paga aparece: "⚠️ Este turno tiene una SEÑA PAGA de $X. Si la clienta reprograma, registrásela en el turno nuevo. ¿Cancelar el turno igual?"
3. La seña **no** se pasa sola a otro turno: si la clienta saca un turno nuevo, registrá la seña en el turno nuevo a mano.
4. El turno cancelado deja de verse en el calendario.
<!-- CitaDialog.tsx:457-460, 926-933, 952-956 -->

### Completar / "cobrar" un turno y su relación con Caja Diaria
1. Abrí el turno y tocá "Completar" en "Cambiar estado".
2. Esto solo cambia el estado; **no** registra ningún cobro en Caja Diaria. Hoy la Caja Diaria solo suma cobros que vienen de la planilla (Google Sheets), no los turnos cargados en la app (ver Caja Diaria).
3. No existe un botón "Cobrar" ni "Marcar como cobrado" en el calendario.
<!-- CitaDialog.tsx:947-951; caja/page.tsx:40-42, 147-148 -->

### Señas
1. En "Nueva cita" o "Editar cita", si no hay seña definida aparecen dos botones: "¿Pagó seña? Registrarla" y "No se cobra".
2. **Registrar seña**: tocá "¿Pagó seña? Registrarla", revisá el monto en "Seña paga $" (viene $15.000), elegí el "Medio:" ("Mercado Pago", "Transferencia" o "Efectivo") y tocá "Registrar seña" ("Cancelar" para volver). Aviso: "Seña registrada". Si el monto está vacío: "Poné el monto de la seña".
3. Con seña cargada se ve "Seña paga $X · medio · dd/mm" y "Cobrar en el turno: $Y (precio − seña)". En la grilla el turno muestra "💰 Seña".
4. **No se cobra** (clienta habitual): tocá "No se cobra". Queda "Sin seña (no se le cobra)" con "Cambiar" para deshacerlo. Aviso: "Listo: sin seña".
5. **Quitar seña**: tocá "Quitar seña" y confirmá "¿Quitar la seña de este turno?". Aviso: "Seña quitada".
6. En un turno existente la seña se guarda **en el momento** (no hace falta "Actualizar cita"). En un turno nuevo se guarda al tocar "Crear cita".
7. La seña no se registra en Caja Diaria.
8. Cancelar: ver "Cancelar un turno". Reprogramar moviendo el mismo turno conserva la seña.
<!-- CitaDialog.tsx:27-31, 64-68, 440-455, 850-909 -->

### Botón WhatsApp de un turno
1. Abrí el turno ("Editar cita") y tocá "WhatsApp" (solo aparece si la clienta tiene teléfono).
2. Se abre WhatsApp con el mensaje: "Hola <nombre>, te recordamos tu cita para <servicio> el <fecha y hora>. ¡Te esperamos!". Usa el teléfono actual de la ficha de la clienta.
3. Este botón **no** marca el recordatorio como enviado (eso se hace en "Recordatorios").
<!-- CitaDialog.tsx:539-543, 579-584; whatsapp.ts:18-28 -->

### Panel de detalle vs. ventana de edición
1. **Staff/admin**: tocar un turno abre siempre "Editar cita" (la ventana de edición). El panel de detalle no se usa.
2. **Profesional (solo lectura)**: tocar un turno abre el panel de detalle: estado, fecha, clienta y teléfono, horario y duración, servicio y método, seña ("Cobrar en el turno"), "Monto cobrado" o "Precio del turno", profesional y notas. Solo tiene "Cerrar".
3. El panel tiene en el código botones "Editar", "Anular", "Eliminar permanentemente", "Enviar recordatorio por WhatsApp" y registrar/quitar seña, pero **en el calendario actual no se muestran** a nadie (solo se abre en modo solo lectura, donde están ocultos). (verificar)
<!-- CalendarioView.tsx:236-245, 552-558; CitaDetailPanel.tsx:150-160, 214-247, 279-312 -->

### Bloquear o habilitar horarios (modo bloqueo)
1. Tocá "Bloquear / Habilitar" (se pone rojo). Aparece: "Modo bloqueo activo: hacé click en un horario vacío para bloquearlo. Click en "Bloquear" para desactivar."
2. Tocá un horario vacío de la profesional. Se abre "Gestionar horario" con el nombre y la fecha.
3. Elegí "Habilitar" (agregar horario extra, por ej. un día que no trabaja o quedarse más tarde) o "Bloquear" (sacar un rango de su jornada). Si ese día no trabaja, viene marcado "Habilitar" y dice "Este profesional no trabaja este día normalmente."; si trabaja dice "Habilitá un horario extra o bloqueá uno de su jornada."
4. Elegí "Desde" y "Hasta" (cada 15 min, de 08:00 a 21:00) y opcionalmente "Motivo (opcional)".
5. Tocá "Habilitar horario" o "Bloquear horario". Avisos: "Horario habilitado" / "Horario bloqueado". Si el fin no es posterior al inicio: "La hora de fin debe ser posterior a la de inicio".
6. Para salir del modo, volvé a tocar "Bloquear / Habilitar". Mientras está activo, tocar un hueco abre el bloqueo en vez de un turno nuevo.
7. El bloqueo es de un solo día y una sola profesional por vez.
<!-- CalendarioView.tsx:220-228, 396-405, 446-454, 505-509; BloqueoDialog.tsx:54-131, 153-265 -->

### Quitar un bloqueo o una habilitación
1. **Bloqueo**: tocá el recuadro rojo (no hace falta el modo bloqueo). Se abre "Bloqueo existente"; tocá "Eliminar bloqueo". Aviso: "Bloqueo eliminado".
2. **Habilitación**: tocá la etiqueta verde de arriba a la derecha de la franja ("Editar o quitar la habilitación"). Se abre "Horario habilitado"; tocá "Quitar habilitación". Aviso: "Desbloqueo eliminado".
3. No piden confirmación. No se pueden editar horas ni motivo: hay que eliminar y crear de nuevo.
<!-- CalendarioResourceDayView.tsx:656-665, 698-710; BloqueoDialog.tsx:133-151, 268-311 -->

### Recordatorios (WhatsApp del día)
1. Tocá "Recordatorios" (el número verde indica cuántos turnos de **hoy** faltan recordar).
2. Se abre "Recordatorios" para el día que estás viendo en el calendario; podés cambiar de día con ‹ › y "Hoy".
3. Lista turnos Pendiente/Confirmada de ese día, **sin** los que se agendaron ese mismo día. Si una clienta tiene varios turnos, va en una sola fila (×N) y recibe un único mensaje.
4. Tocá "WA" para abrir WhatsApp con el mensaje (se edita desde Configuración). Al tocarlo se marca solo como enviado.
5. Con el tick de la columna "Enviado" marcás/desmarcás a mano ("Marcado como enviado" / "Desmarcado"), por ejemplo si el mensaje falló.
6. Si no hay turnos: "No hay turnos para este día."
<!-- CalendarioView.tsx:87-105, 583-590; RecordatoriosDialog.tsx:58-97, 146-197, 199-322 -->

### Reenganche (clientas para recontactar)
1. Tocá "Reenganche" (número fucsia = pendientes). Se abre "Recordatorio de servicios" con pestañas "Pendientes", "Programadas", "Enviados" y "💰 Señas".
2. **Pendientes**: clientas atendidas hace 21-28 días que no volvieron ni tienen turno, más recordatorios pospuestos que vencen hoy. Botones: "WhatsApp" (abre el mensaje y la marca como enviada), "Posponer", y la X "Ocultar sin enviar" (confirma: "Marcar a <nombre> como "no enviar" (no vuelve a aparecer)?").
3. **Posponer**: elegí "3 días", "1 semana", "2 semanas" o una fecha, nota opcional, y "Guardar". Aviso: "Te la recuerdo el <día>". La fecha debe ser posterior a hoy.
4. **Programadas**: recordatorios pospuestos; "Cambiar" la fecha o X "Quitar recordatorio" (confirma "¿Quitar el recordatorio de <nombre>?").
5. **Enviados**: contactadas en los últimos 60 días; "Reenviar" la devuelve a pendientes (confirma "Devolver a <nombre> a pendientes? Podrás volver a enviarle el WhatsApp.").
6. El mensaje se edita en "Configuración → Mensaje de reenganche".
<!-- CalendarioView.tsx:107-118, 592-598; ReenganchesDialog.tsx:32-46, 123-265, 267-279, 383-498 -->

### Señas pendientes (botón 💰)
1. El globito ámbar "💰N" sobre el botón "Reenganche" indica turnos de **diciembre 2026** (no cancelados) que todavía no tienen la seña definida.
2. Abrí "Reenganche" y andá a la pestaña "💰 Señas" (también aparecen arriba de "Pendientes" como "Pedir seña (N)").
3. Por cada turno: "WhatsApp" (pide seña de 15.000 al alias ka.ballester), "Recibida" (registra seña de $15.000 **como Mercado Pago** con fecha de hoy) o "No cobrar" (confirma "¿No cobrarle seña a <nombre>? Sale de esta lista.").
4. Si la seña fue por otro medio u otro monto, cargala desde el turno ("¿Pagó seña? Registrarla").
<!-- senas.ts:9-31; ReenganchesDialog.tsx:173-203, 281-318, 366-374; CalendarioView.tsx:389-393, 482-486 -->

### Importar turnos
1. Existe una ventana "Importar turnos desde CSV" en el código, pero **no hay ningún botón que la abra**: no está disponible para el usuario.
<!-- CalendarioView.tsx:61-62, 600-605; ImportarTurnosDialog.tsx:275 -->

## Caja Diaria

### Qué muestra y de dónde salen los números
1. Título "Caja Diaria". Navegás días con ‹ ›, el botón con la fecha (abre calendario) y "Hoy".
2. Tarjetas: "Efectivo", "Mercadopago" y "Total", cada una con "Cobros: $X | Movs: $Y". Total muestra "N cobros + N movs".
3. **Cobros**: solo turnos de ese día en estado Confirmada o Completada **cuyo origen es la planilla (Google Sheets)**. Los turnos cargados en la app (calendario) o reservados online **no cuentan hoy** en la caja (comentario del código: "Hoy solo 'sheets' (fuente de verdad)").
4. Los cobros con método Transferencia se suman en la tarjeta "Efectivo" (todo lo que no es Mercado Pago va a Efectivo).
5. **Movs**: los movimientos manuales del día (gastos restan, ingresos suman).
<!-- caja/page.tsx:40-42, 135-160, 166-199, 357-488 -->

### Cobros del día
1. Tabla "Cobros del día": Hora, Cliente, Servicio, Profesional, Estado, Pago ("Efectivo", "MP", "Transf.") y Monto. Si no hay: "Sin cobros este día".
2. Cliente y servicio de los cobros de la planilla salen de las notas ("[SSR]" / "[KW]").
<!-- caja/page.tsx:333-344, 490-557 -->

### Editar un turno/cobro desde la caja
1. En "Cobros del día" tocá el lápiz de la fila. Se abre la misma ventana "Editar cita" del calendario (estado, método, monto, seña, "Cambiar estado", etc.).
2. Guardá con "Actualizar cita".
3. Ojo: como estos cobros vienen de la planilla, la próxima sincronización los borra y los vuelve a cargar desde el Sheet, así que el cambio puede perderse. (verificar) Lo correcto es corregir en la planilla.
<!-- caja/page.tsx:309-312, 543-545, 672-680; sheets-sync.ts:322-326 -->

### Eliminar un cobro
1. Tocá la X de la fila en "Cobros del día" y confirmá "¿Eliminar este cobro del registro de hoy?". Aviso: "Cobro eliminado".
2. Borra el turno de la base. Si sigue en la planilla, vuelve en la próxima sincronización. (verificar)
<!-- caja/page.tsx:298-307, 546-548 -->

### Liquidación del día — A cobrar
1. Si hay cobros de la planilla con comisión, aparece "Liquidación del día — A cobrar" con la comisión por profesional y "Total a cobrar".
2. Sale de las notas de la planilla ("| com:"); no se puede editar en la app.
<!-- caja/page.tsx:201-216, 559-595 -->

### Cargar un ingreso o un gasto
1. Tocá "Nuevo movimiento" (en celular "Nuevo") en la tarjeta "Movimientos manuales", o el botón redondo "+" abajo a la derecha (está en celular y computadora).
2. Se abre "Nuevo movimiento" con la fecha del día que estás viendo (se carga en ese día, no necesariamente hoy).
3. Elegí "Ingreso" o "Gastos" (por defecto "Gastos").
4. Si es gasto, elegí "Categoría": "Gasto local", "Adelanto" (adelanto de comisión) o "Personal". Por defecto "Gasto local" (para Silvina viene "Personal").
5. Escribí el "Monto" (ej: 5000). Para gastos se guarda en negativo solo; no hace falta poner el signo.
6. Elegí "Medio de pago": "Efectivo" o "Mercadopago" (no hay Transferencia).
7. Tocá "Registrar gasto" / "Registrar ingreso" (o Enter). Avisos: "Gasto registrado" / "Ingreso registrado". Si el monto es 0 o vacío: "El monto no puede ser 0".
8. No hay campo de descripción: el movimiento se identifica por su categoría ("Gasto local", "Adelanto comisión", "Gasto personal" o "Ingreso").
9. Lo puede hacer cualquier usuario con acceso a la caja.
<!-- caja/page.tsx:49-62, 218-250, 597-616, 682-803 -->

### Ver y eliminar movimientos
1. La tabla "Movimientos manuales" muestra Descripción, Tipo (Efectivo/Mercadopago), Monto (rojo si es gasto, verde con "+" si es ingreso). Si no hay: "Sin gastos registrados".
2. Para borrar: tocá el tacho y confirmá "¿Eliminar este movimiento?". Aviso: "Movimiento eliminado".
3. **No se pueden editar** movimientos: hay que eliminar y cargarlo de nuevo.
4. Algunos movimientos pueden venir de la planilla (pestaña de gastos); esos se rehacen con cada sincronización. (verificar)
<!-- caja/page.tsx:286-296, 619-667; sheets-sync.ts:328-330 -->

### Exportar gastos al Sheet
1. Después de cada alta o baja de movimiento, la app actualiza sola (en segundo plano) la pestaña de prueba del Google Sheet. También corre un proceso automático diario (2 AM UTC = 23:00 hora argentina).
2. **Solo admin**: botón "Exportar al sheet" (en celular "Sheet") para forzarlo. Aviso: "<N> gasto(s) en "<hoja>" — local N · adelantos N · casa N".
3. Escribe en una pestaña de prueba ("PRUEBA - GASTOS APP"); nunca toca la hoja real de Gastos.
<!-- caja/page.tsx:252-284, 603-610; vercel.json:24-25; api/cron/exportar-gastos/route.ts:9, 50 -->

### Sincronizar con la planilla (Sync)
1. **Solo admin**: botón "Sync" arriba a la derecha ("Sincronizando..." mientras corre).
2. Trae cobros y movimientos desde Google Sheets. Aviso: "Sync OK — N citas, N movimientos importados". Error: "Error al sincronizar: ..." o "Error de red al sincronizar".
3. También corre solo todos los días a las 06:00 UTC (03:00 hora argentina).
<!-- caja/page.tsx:314-331, 362-376; api/admin/sync-sheets/route.ts:12; vercel.json:4-5 -->

### Disponible del mes (solo admin)
1. Los admin ven arriba "Disponible — <mes>" con "Efectivo" y "Mercadopago".
2. Sale de la hoja "Resumen caja diaria" del Google Sheet y es siempre del **mes actual**, aunque navegues a otro día.
<!-- caja/page.tsx:104-127, 378-396; api/resumen-caja/route.ts:51 -->

## No disponible en la app

- **Cobrar / marcar como cobrado** un turno: no existe. Lo más cercano es "Completar" en "Cambiar estado", que solo cambia el estado y **no** impacta en Caja Diaria.
- **Anular un cobro**: no existe "anular". Lo más cercano es la X en "Cobros del día" (borra el turno; puede volver con la sincronización) o corregirlo en la planilla.
- **Que los turnos cargados en la app sumen en Caja Diaria**: hoy no; la caja solo cuenta cobros de la planilla.
- **Eliminar un turno desde el calendario**: no hay botón visible; se cancela con "Cancelar" o "No asistió". (El "Eliminar permanentemente" del panel de detalle no está accesible.)
- **Volver un turno a "Pendiente"** o reabrir uno completado/cancelado desde el calendario: no hay botón, y esos turnos ya no se ven en la grilla.
- **Ver turnos completados, cancelados o no asistió en el calendario**: no se muestran.
- **Botón "+" para nuevo turno en computadora**: no hay; se toca la grilla.
- **Arrastrar turnos en celular**: no se puede.
- **Avisos de horario/bloqueo/superposición al arrastrar**: no hay.
- **Pasar la seña automáticamente a otro turno** al cancelar: no; hay que registrarla a mano en el turno nuevo.
- **Registrar la seña en Caja Diaria**: no se hace.
- **Editar un bloqueo o habilitación** (horas/motivo): no; solo eliminar y crear de nuevo. Tampoco bloqueos de varios días o de todas las profesionales juntas.
- **Turnos recurrentes / repetir turno**: no existe.
- **Importar turnos desde CSV**: la ventana existe en el código pero no hay botón para abrirla.
- **Editar un movimiento de caja**: no; solo eliminar y volver a cargar.
- **Descripción libre en movimientos**: no hay campo.
- **Transferencia como medio en movimientos manuales**: no; solo "Efectivo" o "Mercadopago".
- **Categoría en ingresos**: no; solo los gastos tienen categoría.
- **Sync, Exportar al sheet y Disponible del mes para no-admin**: no disponible.
- **Cierre de caja / arqueo / imprimir la caja**: no existe en esta pantalla.
- **Profesionales (modo solo lectura)**: no pueden crear, editar, mover ni cancelar turnos, ni usar Recordatorios/Reenganche/Bloqueos.
`
