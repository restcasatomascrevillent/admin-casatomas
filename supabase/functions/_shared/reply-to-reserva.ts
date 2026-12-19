// ============================================================================
//  reply_to de los correos de reserva (17/12/2026)
// ----------------------------------------------------------------------------
//  reserva-<reservas.token_respuesta>@<RESERVAS_REPLY_DOMAIN>, para que la
//  respuesta del cliente llegue a resend-webhook y de ahí al panel.
//
//  NUNCA rompe un envío: sin el secreto, sin la columna (migración
//  20270101100000 sin aplicar) o ante cualquier error, devuelve null y el
//  correo sale como siempre, sin reply_to.
// ============================================================================
import { direccionRespuesta, normalizarDominio } from "./mensajes-reserva.ts";

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Cliente = { from: (tabla: string) => any };

/** Dominio de respuestas configurado (secreto RESERVAS_REPLY_DOMAIN), o null. */
export function dominioRespuestas(env: (n: string) => string | undefined = (n) => Deno.env.get(n)): string | null {
  return normalizarDominio(env("RESERVAS_REPLY_DOMAIN"));
}

/** reply_to de la reserva, o null. `token` ya leído si se tiene; si no, se lee. */
export async function replyToDeReserva(
  supabase: Cliente,
  reservaId: string | null | undefined,
  dominio: string | null = dominioRespuestas(),
): Promise<string | null> {
  if (!dominio || !reservaId) return null;
  try {
    const { data, error } = await supabase.from("reservas").select("token_respuesta").eq("id", reservaId).maybeSingle();
    if (error) {
      console.warn("[reply-to-reserva] Sin token de respuesta (¿migración sin aplicar?):", error.message);
      return null;
    }
    return direccionRespuesta((data as { token_respuesta?: string } | null)?.token_respuesta, dominio);
  } catch (e) {
    console.warn("[reply-to-reserva] Error leyendo el token:", e instanceof Error ? e.message : e);
    return null;
  }
}
