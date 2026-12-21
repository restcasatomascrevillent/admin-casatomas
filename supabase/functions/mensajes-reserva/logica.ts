// Lógica de mensajes-reserva (ver index.ts), con sus dependencias inyectables para probarla sin red.
import { negocioParaMarca } from "../emails-reserva/plantillas.ts";
import {
  asuntoRespuesta,
  construirHtmlMensaje,
  direccionRespuesta,
  idMensaje,
  referenciasRespuesta,
  resumenReserva,
  soloEmail,
  validarMensaje,
} from "../_shared/mensajes-reserva.ts";

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const TIMEOUT_MS = 15000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Cliente = any;

export interface Dependencias {
  /** exigirPermiso(req, "reservas", "edit") ya atado a su cliente. */
  autorizar: (req: Request) => Promise<{ ok: true; userId: string; email: string | null } | { ok: false; response: Response }>;
  /** Cliente con service role. */
  supabase: () => Cliente;
  fetch: typeof fetch;
  resendApiKey: string;
  resendFrom: string;
  /** RESERVAS_REPLY_DOMAIN ya normalizado (o null). */
  dominioRespuestas: string | null;
  uuid?: () => string;
  /** Demo (19/12/2026): ¿puede salir a este destinatario? (correos-demo.ts). Por defecto, sí. */
  permitido?: (email: string) => boolean;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

export async function manejar(req: Request, deps: Dependencias): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);

  const auth = await deps.autorizar(req);
  if (!auth.ok) return auth.response;
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: "json_invalido" }, 400);
  }
  const reservaId = typeof body.reserva_id === "string" && UUID.test(body.reserva_id) ? body.reserva_id : null;
  if (!reservaId) return json({ ok: false, error: "reserva_id_requerido" }, 400);
  const responderA = typeof body.responder_a === "string" && UUID.test(body.responder_a) ? body.responder_a : null;
  if (body.responder_a != null && !responderA) return json({ ok: false, error: "responder_a_invalido" }, 400);

  const supabase = deps.supabase();

  const { data: reserva, error: errReserva } = await supabase
    .from("reservas")
    .select("id, nombre, email, fecha, hora, numero_comensales, marca, token_respuesta")
    .eq("id", reservaId)
    .maybeSingle();
  if (errReserva) {
    console.error("[mensajes-reserva] Error leyendo la reserva:", errReserva.message);
    return json({ ok: false, error: "error_leyendo_reserva" }, 500);
  }
  if (!reserva) return json({ ok: false, error: "reserva_no_encontrada" }, 404);

  // A qué se contesta.
  let original: { id: string; de: string | null; asunto: string; message_id: string | null; referencias: string | null } | null = null;
  if (responderA) {
    const { data } = await supabase
      .from("mensajes_reserva")
      .select("id, de, asunto, message_id, referencias, reserva_id, direccion")
      .eq("id", responderA)
      .maybeSingle();
    if (!data || data.reserva_id !== reserva.id || data.direccion !== "entrante") {
      return json({ ok: false, error: "mensaje_no_encontrado" }, 404);
    }
    original = data;
  }

  const validacion = validarMensaje(original ? asuntoRespuesta(original.asunto) : body.asunto, body.texto);
  if (!validacion.ok) return json({ ok: false, error: validacion.error }, 400);

  const destinatario = soloEmail(original?.de) ?? soloEmail(reserva.email);
  if (!destinatario) return json({ ok: false, error: "reserva_sin_email" }, 400);
  if (!deps.resendApiKey) return json({ ok: false, error: "resend_sin_configurar" }, 503);
  if (deps.permitido && !deps.permitido(destinatario)) return json({ ok: false, error: "demo_destinatario_no_permitido" }, 409);

  const { data: suprimida } = await supabase.from("direcciones_email_suprimidas").select("motivo").eq("email", destinatario).maybeSingle();
  if (suprimida) return json({ ok: false, error: "email_suprimido" }, 409);

  const negocio = negocioParaMarca(reserva.marca);
  const html = construirHtmlMensaje({
    negocio,
    texto: validacion.texto,
    resumenReserva: resumenReserva(reserva.fecha, reserva.hora, reserva.numero_comensales),
  });
  const replyTo = direccionRespuesta(reserva.token_respuesta, deps.dominioRespuestas);
  const inReplyTo = idMensaje(original?.message_id);
  const referencias = original ? referenciasRespuesta(original.referencias, original.message_id) : null;
  const correoRemitente = soloEmail(deps.resendFrom);
  const remitente = correoRemitente ? `${negocio.nombre} <${correoRemitente}>` : deps.resendFrom;
  const id = (deps.uuid ?? (() => crypto.randomUUID()))();

  let resendId: string | null = null;
  let error: string | null = null;
  const controller = new AbortController();
  const temporizador = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const r = await deps.fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${deps.resendApiKey}`, "Idempotency-Key": `mensaje-reserva/${id}` },
      body: JSON.stringify({
        from: remitente,
        to: [destinatario],
        subject: validacion.asunto,
        html,
        text: validacion.texto,
        ...(replyTo ? { reply_to: replyTo } : {}),
        ...(inReplyTo ? { headers: { "In-Reply-To": inReplyTo, References: referencias ?? inReplyTo } } : {}),
        tags: [{ name: "tipo", value: "mensaje_reserva" }],
      }),
      signal: controller.signal,
    });
    const cuerpo = (await r.json().catch(() => null)) as Record<string, unknown> | null;
    if (r.ok && typeof cuerpo?.id === "string") resendId = cuerpo.id;
    else error = (typeof cuerpo?.message === "string" && cuerpo.message) || `HTTP ${r.status}`;
  } catch (e) {
    error = e instanceof Error ? e.message : "sin_respuesta";
  } finally {
    clearTimeout(temporizador);
  }

  const estado = resendId ? "enviado" : "fallido";
  const { error: errInsert } = await supabase.from("mensajes_reserva").insert({
    id,
    reserva_id: reserva.id,
    direccion: "saliente",
    estado,
    de: correoRemitente,
    para: destinatario,
    asunto: validacion.asunto,
    texto: validacion.texto,
    resend_email_id: resendId,
    in_reply_to: inReplyTo,
    referencias,
    error,
    leido: true,
    enviado_por: auth.userId,
    enviado_por_email: auth.email,
  });
  if (errInsert) console.error("[mensajes-reserva] No se pudo guardar el mensaje enviado:", errInsert.message);

  if (!resendId) {
    console.error(`[mensajes-reserva] Resend no aceptó el correo de la reserva ${reserva.id}:`, error);
    return json({ ok: false, id, estado, error: "envio_fallido", detalle: error }, 502);
  }
  return json({ ok: true, id, estado, respuestas_en_panel: !!replyTo });
}
