// ============================================================================
//  correo-cliente-reserva — el personal escribe al cliente desde la reserva
// ----------------------------------------------------------------------------
//  Petición del dueño (17/12/2026): «desde la visión de una reserva, ponerse en
//  contacto con el cliente y enviarle un correo para notificarle».
//
//  POST { reserva_id, asunto, mensaje }
//    · Usuario con permiso de EDICIÓN en Reservas (exigirPermiso).
//    · Lee el correo del cliente de la reserva (nunca del body: no se puede
//      usar para escribir a cualquiera).
//    · No escribe a una dirección bloqueada (direcciones_email_suprimidas: rebotó
//      o se quejó antes).
//    · Lo manda por Resend con el marco de los correos de reserva y, si está el
//      secreto RESEND_DOMINIO_RESPUESTAS, con «Responder a» = reserva-<id>@<dominio>:
//      la respuesta vuelve a resend-webhook (email.received) y se ve en la ficha.
//      Sin ese secreto, «Responder a» es el correo del restaurante
//      (RESEND_RESPONDER_A, si está) y la respuesta no llega al panel.
//    · Guarda el mensaje (enviado o fallido) en mensajes_cliente_reserva.
//
//  Respuesta: { ok, id, estado: 'enviado'|'fallido', respuestas_en_panel, error? }
// ============================================================================
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient as createClientBase } from "https://esm.sh/@supabase/supabase-js@2";
import { clienteConAuditoria, conAuditoriaDePeticion } from "../_shared/audit-client.ts";
import { exigirPermiso } from "../_shared/autorizacion.ts";
import { negocioParaMarca } from "../emails-reserva/plantillas.ts";
import {
  construirHtmlMensaje,
  direccionRespuesta,
  resumenReserva,
  soloEmail,
  validarMensaje,
} from "../_shared/mensajes-cliente.ts";

const createClient = clienteConAuditoria(createClientBase, "correo-cliente-reserva");

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") ?? "";
const RESEND_FROM_EMAIL = Deno.env.get("RESEND_FROM_EMAIL") || "Casa Tomás <onboarding@resend.dev>";
const DOMINIO_RESPUESTAS = Deno.env.get("RESEND_DOMINIO_RESPUESTAS") ?? "";
const RESPONDER_A_RESTAURANTE = Deno.env.get("RESEND_RESPONDER_A") ?? "";
const TIMEOUT_MS = 15000;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

/** Remitente con el nombre del negocio de la reserva (Touza en El Reservado), misma dirección. */
function remitenteParaNegocio(nombreNegocio: string): string {
  const email = soloEmail(RESEND_FROM_EMAIL);
  return email ? `${nombreNegocio} <${email}>` : RESEND_FROM_EMAIL;
}

serve(conAuditoriaDePeticion("correo-cliente-reserva", createClientBase, async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);

  const auth = await exigirPermiso(req, "reservas", "edit", { crearCliente: createClient, corsHeaders });
  if (!auth.ok) return auth.response;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: "json_invalido" }, 400);
  }
  const reservaId = typeof body.reserva_id === "string" ? body.reserva_id : "";
  if (!/^[0-9a-f-]{36}$/i.test(reservaId)) return json({ ok: false, error: "reserva_id_requerido" }, 400);
  const validacion = validarMensaje(body.asunto, body.mensaje);
  if (!validacion.ok) return json({ ok: false, error: validacion.error }, 400);
  if (!RESEND_API_KEY) return json({ ok: false, error: "resend_sin_configurar" }, 503);

  const supabase = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: reserva, error: errReserva } = await supabase
    .from("reservas")
    .select("id, nombre, email, fecha, hora, numero_comensales, marca")
    .eq("id", reservaId)
    .maybeSingle();
  if (errReserva) {
    console.error("[correo-cliente-reserva] Error leyendo la reserva:", errReserva.message);
    return json({ ok: false, error: "error_leyendo_reserva" }, 500);
  }
  if (!reserva) return json({ ok: false, error: "reserva_no_encontrada" }, 404);
  const destinatario = soloEmail(reserva.email);
  if (!destinatario) return json({ ok: false, error: "reserva_sin_email" }, 400);

  const { data: suprimida } = await supabase
    .from("direcciones_email_suprimidas")
    .select("motivo")
    .eq("email", destinatario)
    .maybeSingle();
  if (suprimida) return json({ ok: false, error: "email_suprimido", motivo: suprimida.motivo ?? null }, 409);

  const negocio = negocioParaMarca(reserva.marca);
  const html = construirHtmlMensaje({
    negocio,
    nombre: reserva.nombre ?? null,
    mensaje: validacion.mensaje,
    resumenReserva: resumenReserva(reserva.fecha, reserva.hora, reserva.numero_comensales),
  });
  const replyTo = direccionRespuesta(reserva.id, DOMINIO_RESPUESTAS) ?? soloEmail(RESPONDER_A_RESTAURANTE);
  const id = crypto.randomUUID();
  const remitente = remitenteParaNegocio(negocio.nombre);

  let resendId: string | null = null;
  let error: string | null = null;
  const controller = new AbortController();
  const temporizador = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const respuesta = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${RESEND_API_KEY}`,
        "Idempotency-Key": `mensaje-cliente/${id}`,
      },
      body: JSON.stringify({
        from: remitente,
        to: [destinatario],
        subject: validacion.asunto,
        html,
        text: validacion.mensaje,
        ...(replyTo ? { reply_to: replyTo } : {}),
        tags: [{ name: "tipo", value: "mensaje_cliente" }],
      }),
      signal: controller.signal,
    });
    const cuerpo = (await respuesta.json().catch(() => null)) as Record<string, unknown> | null;
    if (respuesta.ok && typeof cuerpo?.id === "string") {
      resendId = cuerpo.id;
    } else {
      error = (typeof cuerpo?.message === "string" && cuerpo.message) || `HTTP ${respuesta.status}`;
    }
  } catch (e) {
    error = e instanceof Error ? e.message : "sin_respuesta";
  } finally {
    clearTimeout(temporizador);
  }

  const estado = resendId ? "enviado" : "fallido";
  const { error: errInsert } = await supabase.from("mensajes_cliente_reserva").insert({
    id,
    reserva_id: reserva.id,
    direccion: "saliente",
    estado,
    asunto: validacion.asunto,
    texto: validacion.mensaje,
    html,
    remitente,
    destinatario,
    resend_id: resendId,
    error,
    enviado_por: auth.userId,
    enviado_por_email: auth.email,
  });
  if (errInsert) {
    // El correo ya salió (o no): no se repite. Solo se pierde el apunte en la ficha.
    console.error("[correo-cliente-reserva] No se pudo guardar el mensaje (¿migración sin aplicar?):", errInsert.message);
  }

  if (!resendId) {
    console.error(`[correo-cliente-reserva] Resend no aceptó el correo de la reserva ${reserva.id}:`, error);
    return json({ ok: false, id, estado, error: "envio_fallido", detalle: error }, 502);
  }
  return json({ ok: true, id, estado, respuestas_en_panel: !!direccionRespuesta(reserva.id, DOMINIO_RESPUESTAS) });
}));
