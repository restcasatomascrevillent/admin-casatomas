# Mensajes con el cliente desde la reserva

Petición del dueño (17/12/2026): que los clientes puedan **responder a los correos de reserva** y que esas respuestas lleguen al panel, donde el personal las lee y las contesta sin salir de la interfaz.

## Qué ve el personal

- **Ficha de la reserva › Mensajes**: la conversación por orden. Los correos automáticos que se le mandaron (confirmada, recordatorio…), las respuestas del cliente y lo que se le ha contestado. Con respuestas sin leer, la sección se abre sola y al abrirla quedan leídas.
- Debajo, una caja para escribir y el botón **Enviar** (o Ctrl/Cmd + Enter). Si el cliente ha escrito, se le contesta a su último mensaje y le llega **en el mismo hilo** de su correo. Si no ha escrito nunca, sale un correo nuevo con asunto («Sobre tu reserva del 24 de diciembre»).
- **Reservas › pestaña Mensajes**, con el contador de no leídos. Filtros **Sin leer**, **Sin asignar** y **Todos**. Al pulsar un mensaje se abre su reserva. Los **sin asignar** (llegaron a una dirección que no es de ninguna reserva) se pueden leer ahí y **asignar** a una reserva buscándola por nombre, email o teléfono.
- **Aviso en la campana** («Laura ha respondido a un correo»), de prioridad alta. Si Telegram está activo, también una línea «✉️ Respuesta del cliente», **sin nombre ni texto** (RGPD); el mensaje se lee en el panel.
- Lo que manda el cliente se enseña en un **iframe aislado** (sin scripts, sin formularios, con CSP) y con «Ver solo el texto». Lo que cita del correo original va aparte («Ver el correo citado»).

Solo quien puede **ver Reservas** lee los mensajes, y solo quien puede **editar Reservas** contesta o asigna.

## Cómo funciona

| Pieza | Qué hace |
| --- | --- |
| `reservas.token_respuesta` (migración `20270101100000`) | Token aleatorio de 32 caracteres por reserva (no se deduce del id ni del teléfono). Se rellena solo para las reservas que ya existen. |
| `reply_to` | `emails-reserva` pone `reserva-<token>@<RESERVAS_REPLY_DOMAIN>` en **todos** los correos de una reserva. `reservas-web` pone `respuestas@<dominio>` en el aviso de solicitud no procesada (no hay reserva). Sin el secreto `RESERVAS_REPLY_DOMAIN` no se pone nada y todo funciona como antes. |
| `resend-webhook` (evento `email.received`) | Verifica la firma como siempre. Pide el correo a Resend (`GET /emails/receiving/{id}`), saca el token del `to`, busca la reserva y lo guarda en `mensajes_reserva` (separa la cita, sanea el HTML). Token desconocido o sin token: se guarda **sin asignar**, nunca se descarta. Si Resend repite el evento, no se duplica (`resend_email_id` único). |
| `mensajes_reserva` | Una fila por correo: `entrante` (del cliente) o `saliente` (nuestro), con `de`, `para`, `asunto`, `texto`, `texto_citado`, `html_saneado`, `message_id`, `in_reply_to`, `referencias`, `leido`, `enviado_por`. RLS: leer con permiso de ver Reservas; marcar leído con permiso de editar; nadie inserta ni borra desde el panel (solo las funciones). Asignar: `mensajes_reserva_asignar()`. |
| `mensajes-reserva` (función nueva) | La usa el botón **Enviar**. Comprueba el permiso de editar Reservas, manda con Resend desde `RESEND_FROM_EMAIL`, con el mismo `reply_to` y las cabeceras `In-Reply-To` / `References` del mensaje del cliente, y lo guarda como `saliente` (o `fallido` si Resend no lo acepta). No escribe a direcciones bloqueadas por rebote o spam. |
| Avisos | `notificaciones_dashboard` tipo `reserva_mensaje` (sección Reservas). Telegram: `avisos_telegram_reservas` con evento `respuesta`. |

## Cómo se activa (dueño)

1. **Resend › Domains**: añade y verifica `recibir.restaurantecasatomascrevillente.es` y pulsa **Enable Receiving**.
2. **Hostinger › DNS**: crea un registro **MX** con nombre `recibir` y el valor y la prioridad que enseña Resend. **No toques el MX de la raíz** (el correo normal del restaurante sigue en Hostinger).
3. **Resend › Webhooks**: en el webhook que ya existe (el de `resend-webhook`), marca también **email.received**.
4. **Supabase › Edge Functions › Secrets**: `RESERVAS_REPLY_DOMAIN=recibir.restaurantecasatomascrevillente.es`. Primero en la demo, luego en producción.

Ojo: en el plan gratuito de Resend cada correo **recibido** también cuenta en el cupo de 100 al día.

## Cómo probarlo

1. Crea una reserva con tu email y responde al correo que te llega.
2. La respuesta sale en la ficha (Mensajes) y hay aviso en la campana.
3. Contesta desde el panel y comprueba que te llega en el mismo hilo.
4. Escribe a `reserva-loquesea@recibir.restaurantecasatomascrevillente.es`: debe salir en Reservas › Mensajes › **Sin asignar**, y se puede asignar a una reserva.

## Vuelta atrás

`supabase/rollbacks/20270101100000_mensajes_reserva_ROLLBACK.sql` (borra la tabla, la función de asignar y el token, y deja los avisos como estaban). Quitar el secreto `RESERVAS_REPLY_DOMAIN` basta para que los correos dejen de llevar `reply_to`.
