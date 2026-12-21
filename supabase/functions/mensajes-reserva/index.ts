// ============================================================================
//  mensajes-reserva — contestar al cliente desde el panel (17/12/2026)
// ----------------------------------------------------------------------------
//  POST { reserva_id, texto, responder_a?, asunto? }
//    · Usuario con permiso de EDICIÓN en Reservas (exigirPermiso). Sin él, 403.
//    · responder_a = id de un mensaje ENTRANTE de esa reserva: se le contesta a
//      quien lo mandó, con «Re: <su asunto>» e In-Reply-To/References con su
//      Message-ID, para que en su correo quede en el mismo hilo.
//      Sin responder_a: correo nuevo al email de la reserva con `asunto`.
//    · Remitente RESEND_FROM_EMAIL (con el nombre del negocio de la reserva) y el
//      mismo reply_to de la reserva (reserva-<token>@RESERVAS_REPLY_DOMAIN): si
//      vuelve a contestar, también llega al panel.
//    · No escribe a direcciones bloqueadas (direcciones_email_suprimidas).
//    · Lo guarda como 'saliente' (enviado o fallido) en mensajes_reserva.
//  Respuesta: { ok, id, estado } o { ok: false, error }.
// ============================================================================
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient as createClientBase } from "https://esm.sh/@supabase/supabase-js@2";
import { clienteConAuditoria, conAuditoriaDePeticion } from "../_shared/audit-client.ts";
import { exigirPermiso } from "../_shared/autorizacion.ts";
import { dominioRespuestas } from "../_shared/reply-to-reserva.ts";
import { envioPermitido } from "../_shared/correos-demo.ts";
import { corsHeaders, manejar } from "./logica.ts";

const createClient = clienteConAuditoria(createClientBase, "mensajes-reserva");

serve(conAuditoriaDePeticion("mensajes-reserva", createClientBase, (req: Request) =>
  manejar(req, {
    autorizar: (r) => exigirPermiso(r, "reservas", "edit", { crearCliente: createClient, corsHeaders }),
    supabase: () =>
      createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", {
        auth: { persistSession: false, autoRefreshToken: false },
      }),
    fetch,
    resendApiKey: Deno.env.get("RESEND_API_KEY") ?? "",
    resendFrom: Deno.env.get("RESEND_FROM_EMAIL") || "Casa Tomás <onboarding@resend.dev>",
    dominioRespuestas: dominioRespuestas(),
    permitido: (email) => envioPermitido([email]),
  })
));
