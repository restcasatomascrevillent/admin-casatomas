// deno-lint-ignore-file no-explicit-any
import {
  cabecera,
  extracto,
  idMensaje,
  sanearHtml,
  separarCita,
  soloEmail,
  tokenDeDirecciones,
} from "../_shared/mensajes-reserva.ts";
import { ORIGEN_RESEND_WEBHOOK } from "./eventos.ts";

/** Lo que este módulo usa del evento de Resend (email.received). */
export interface EventoRecibido {
  type: string;
  data: {
    email_id?: string;
    from?: string;
    to?: string[];
    cc?: string[];
    received_for?: string[];
    message_id?: string;
    subject?: string;
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseClient = any;

export interface DependenciasRespuesta {
  /** GET /emails/receiving/{id}; null si no se pudo. */
  leerCorreo?: (emailId: string) => Promise<Record<string, unknown> | null>;
}

// ==============================================================================
// RESPUESTAS DEL CLIENTE — email.received (Resend Inbound, 17/12/2026)
// ------------------------------------------------------------------------------
// Los correos de reserva salen con reply_to = reserva-<token>@<RESERVAS_REPLY_DOMAIN>
// (reservas.token_respuesta, ver _shared/reply-to-reserva.ts). Aquí:
//   1. El webhook solo trae metadatos: el texto, el HTML y las cabeceras se
//      piden a GET /emails/receiving/{email_id}.
//   2. El token sale de to / cc / received_for y se busca la reserva. Si no
//      hay token o no es de ninguna, el mensaje se guarda igual SIN reserva
//      («sin asignar»): no se descarta nunca.
//   3. Se separa la cita del correo original (texto_citado) y se sanea el
//      HTML (es contenido de fuera: el panel además lo pinta aislado).
//   4. resend_email_id es único: si Resend repite el evento, no se duplica ni
//      se vuelve a avisar.
//   5. Aviso en la campana (abre la reserva, o Reservas › Mensajes si está sin
//      asignar) y, con Telegram activo, un paso 'respuesta' en Telegram ›
//      Reservas (sin nombre ni texto del cliente, como el resto de Telegram).
// Devuelve 'reserva:<id>', 'sin_asignar' o 'repetido'.
// ==============================================================================

const TIMEOUT_RECEPCION_MS = 10_000;

export async function leerCorreoRecibido(emailId: string): Promise<Record<string, unknown> | null> {
  const apiKey = typeof Deno !== "undefined" ? Deno.env.get("RESEND_API_KEY") : undefined;
  if (!apiKey) {
    console.error("[resend-webhook] Falta RESEND_API_KEY: la respuesta se guarda sin texto.");
    return null;
  }
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), TIMEOUT_RECEPCION_MS);
  try {
    const r = await fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: controller.signal,
    });
    if (!r.ok) {
      console.error(`[resend-webhook] No se pudo leer el correo recibido ${emailId}: HTTP ${r.status}`);
      return null;
    }
    return (await r.json()) as Record<string, unknown>;
  } catch (e) {
    console.error(`[resend-webhook] Error leyendo el correo recibido ${emailId}:`, e instanceof Error ? e.message : e);
    return null;
  } finally {
    clearTimeout(t);
  }
}

const listaTextos = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export async function guardarRespuestaCliente(
  supabase: SupabaseClient,
  event: EventoRecibido,
  deps: DependenciasRespuesta = {},
): Promise<string | null> {
  const emailId = event.data.email_id as string;

  // Repetido: ni se vuelve a pedir el correo ni se vuelve a avisar.
  const { data: yaEsta } = await supabase.from("mensajes_reserva").select("id").eq("resend_email_id", emailId).maybeSingle();
  if (yaEsta) return "repetido";

  const correo = await (deps.leerCorreo ?? leerCorreoRecibido)(emailId);
  const direcciones = [
    ...listaTextos(event.data.to), ...listaTextos(event.data.cc), ...listaTextos(event.data.received_for),
    ...listaTextos(correo?.to), ...listaTextos(correo?.cc), ...listaTextos(correo?.received_for),
  ];
  const token = tokenDeDirecciones(direcciones);

  let reserva: { id: string; nombre: string | null; email: string | null; estado: string | null } | null = null;
  if (token) {
    const { data, error } = await supabase.from("reservas").select("id, nombre, email, estado").eq("token_respuesta", token).maybeSingle();
    if (error) console.error("[resend-webhook] Error buscando la reserva del token:", error.message);
    reserva = (data as typeof reserva) ?? null;
  }

  const headers = correo?.headers;
  const de = soloEmail(cabecera(headers, "from")) ?? soloEmail(correo?.from) ?? soloEmail(event.data.from);
  const asunto = (typeof correo?.subject === "string" ? correo.subject : event.data.subject) ?? "";
  const { propio, citado } = separarCita(typeof correo?.text === "string" ? correo.text : "");
  const html = sanearHtml(correo?.html);

  const { data: insertadas, error: errInsert } = await supabase.from("mensajes_reserva").upsert(
    {
      reserva_id: reserva?.id ?? null,
      direccion: "entrante",
      estado: "recibido",
      de,
      para: direcciones[0] ?? null,
      asunto,
      texto: propio || null,
      texto_citado: citado,
      html_saneado: html,
      resend_email_id: emailId,
      message_id: idMensaje(correo?.message_id ?? event.data.message_id ?? cabecera(headers, "message-id")),
      in_reply_to: idMensaje(cabecera(headers, "in-reply-to")),
      referencias: cabecera(headers, "references")?.slice(0, 4000) ?? null,
    },
    { onConflict: "resend_email_id", ignoreDuplicates: true },
  ).select("id");
  if (errInsert) {
    console.error("[resend-webhook] No se pudo guardar la respuesta (¿migración sin aplicar?):", errInsert.message);
    return null;
  }
  if (!insertadas || insertadas.length === 0) return "repetido";

  // Aviso en la campana.
  const cuerpo = extracto(propio) || extracto(asunto) || "(sin texto)";
  const otroRemitente = reserva && de && soloEmail(reserva.email) && de !== soloEmail(reserva.email)
    ? ` Ojo: escribe desde ${de}, no desde el correo de la reserva.`
    : "";
  const { error: errAviso } = await supabase.from("notificaciones_dashboard").insert(
    reserva
      ? {
        tipo: "reserva_mensaje",
        origen: ORIGEN_RESEND_WEBHOOK,
        prioridad: "alta",
        titulo: `${reserva.nombre || de || "Un cliente"} ha respondido a un correo`,
        mensaje: `«${cuerpo}»${otroRemitente}`,
        referencia_id: reserva.id,
        referencia_tipo: "reserva",
      }
      : {
        tipo: "reserva_mensaje",
        origen: ORIGEN_RESEND_WEBHOOK,
        prioridad: "alta",
        titulo: `Correo sin asignar de ${de ?? "alguien"}`,
        mensaje: `«${cuerpo}» No se sabe de qué reserva es: asígnalo en Reservas › Mensajes.`,
        referencia_id: insertadas[0].id,
        referencia_tipo: "mensaje_sin_asignar",
      },
  );
  if (errAviso) console.error("[resend-webhook] No se pudo crear el aviso de la respuesta:", errAviso.message);

  // Telegram › Reservas (solo si Telegram está activo, como el trigger de reservas).
  if (reserva) {
    try {
      const { data: activo } = await supabase.from("avisos_telegram_config").select("activo").eq("id", true).maybeSingle();
      if (activo?.activo) {
        const { error: errTg } = await supabase.from("avisos_telegram_reservas").insert({
          reserva_id: reserva.id, evento: "respuesta", quien: "cliente", estado: reserva.estado,
        });
        if (errTg) console.error("[resend-webhook] No se pudo apuntar el aviso de Telegram:", errTg.message);
      }
    } catch (e) {
      console.error("[resend-webhook] Error con el aviso de Telegram:", e instanceof Error ? e.message : e);
    }
  }

  return reserva ? `reserva:${reserva.id}` : "sin_asignar";
}
