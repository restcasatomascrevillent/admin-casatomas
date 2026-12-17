// ============================================================================
//  Correos entre el personal y el cliente de una reserva — partes puras
// ----------------------------------------------------------------------------
//  Petición del dueño (17/12/2026): escribir al cliente desde la ficha de la
//  reserva y ver su respuesta en el panel.
//
//  Cómo llega la respuesta a su reserva:
//    · El correo sale con «Responder a» = reserva-<id de la reserva>@<dominio>,
//      donde <dominio> es el dominio de recepción de Resend (secreto
//      RESEND_DOMINIO_RESPUESTAS: el <id>.resend.app de la cuenta o un
//      subdominio propio con su MX). Resend acepta cualquier dirección de ese
//      dominio y avisa a resend-webhook con `email.received`.
//    · resend-webhook saca el id de la dirección (`reservaDeDirecciones`). Si
//      el cliente contestó a otra dirección (p. ej. reenviando), se busca su
//      remitente entre los últimos mensajes enviados (lo hace el webhook).
//
//  Sin I/O: lo usan correo-cliente-reserva y resend-webhook, y los tests.
// ============================================================================

export const LIMITE_ASUNTO = 200;
export const LIMITE_MENSAJE = 5000;
/** Más que esto de HTML recibido (imágenes en línea) no se guarda: queda el texto. */
export const LIMITE_HTML_RECIBIDO = 1_500_000;

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const RE_DIRECCION_RESERVA = new RegExp(`(?:^|[<\\s])reserva-(${UUID})@`, "i");

/** Dominio de respuestas limpio (sin @ ni espacios), o null si no hay. */
export function normalizarDominio(dominio: string | null | undefined): string | null {
  const d = (dominio ?? "").trim().replace(/^@/, "").toLowerCase();
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d) ? d : null;
}

/** «Responder a» del correo: reserva-<id>@<dominio>, o null si no hay dominio de respuestas. */
export function direccionRespuesta(reservaId: string, dominio: string | null | undefined): string | null {
  const d = normalizarDominio(dominio);
  if (!d || !new RegExp(`^${UUID}$`, "i").test(reservaId)) return null;
  return `reserva-${reservaId.toLowerCase()}@${d}`;
}

/** Id de la reserva a partir de las direcciones a las que llegó el correo (to, received_for…). */
export function reservaDeDirecciones(direcciones: ReadonlyArray<unknown>): string | null {
  for (const d of direcciones) {
    if (typeof d !== "string") continue;
    const m = RE_DIRECCION_RESERVA.exec(d.trim());
    if (m) return m[1].toLowerCase();
  }
  return null;
}

/** Solo la dirección de un «Nombre <correo>» (en minúsculas). */
export function soloEmail(valor: unknown): string | null {
  if (typeof valor !== "string") return null;
  const m = /<([^>]+)>/.exec(valor);
  const e = (m ? m[1] : valor).trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null;
}

export type ValidacionMensaje =
  | { ok: true; asunto: string; mensaje: string }
  | { ok: false; error: "asunto_vacio" | "asunto_largo" | "mensaje_vacio" | "mensaje_largo" };

export function validarMensaje(asunto: unknown, mensaje: unknown): ValidacionMensaje {
  const a = typeof asunto === "string" ? asunto.replace(/\s+/g, " ").trim() : "";
  const m = typeof mensaje === "string" ? mensaje.replace(/\r\n?/g, "\n").trim() : "";
  if (!a) return { ok: false, error: "asunto_vacio" };
  if (a.length > LIMITE_ASUNTO) return { ok: false, error: "asunto_largo" };
  if (!m) return { ok: false, error: "mensaje_vacio" };
  if (m.length > LIMITE_MENSAJE) return { ok: false, error: "mensaje_largo" };
  return { ok: true, asunto: a, mensaje: m };
}

export function escaparHtml(valor: unknown): string {
  return String(valor ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface NegocioCorreo {
  nombre: string;
  localidad: string;
  direccion: string;
  telefonoTexto: string;
  telefonoDigits: string;
}

export interface DatosMensaje {
  negocio: NegocioCorreo;
  /** Nombre del cliente (para el saludo si el mensaje no lo trae). */
  nombre: string | null;
  mensaje: string;
  /** «martes, 24 de diciembre · 21:00 · 4 personas», ya formateado. */
  resumenReserva: string | null;
}

const ACENTO = "#B8936A";
const OSCURO = "#1C1F22";

/**
 * HTML del correo: el mismo marco que los correos de reserva (logo de texto,
 * localidad, pie con dirección y teléfono) con el mensaje del personal tal cual
 * (escapado; cada línea en blanco separa párrafos) y la reserva a la que se refiere.
 */
export function construirHtmlMensaje(d: DatosMensaje): string {
  const parrafos = d.mensaje
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 16px;font-size:15px;color:#3D3935;line-height:1.7;">${escaparHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("\n              ");
  const reserva = d.resumenReserva
    ? `
          <tr>
            <td style="padding:0 48px 28px;">
              <div style="background:#FFF9F0;border:1px solid ${ACENTO};padding:14px 18px;font-size:13px;color:#6B6560;line-height:1.6;">
                <div style="font-size:10px;letter-spacing:1.5px;text-transform:uppercase;color:${ACENTO};margin-bottom:4px;">Tu reserva</div>
                ${escaparHtml(d.resumenReserva)}
              </div>
            </td>
          </tr>`
    : "";
  const n = d.negocio;
  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escaparHtml(n.nombre)}</title>
</head>
<body style="margin:0;padding:0;background-color:#F7F3EE;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#F7F3EE;padding:40px 20px;">
    <tr>
      <td align="center">
        <table width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background-color:#FFFFFF;border-top:3px solid ${ACENTO};">
          <tr>
            <td style="padding:36px 48px 28px;text-align:center;border-bottom:1px solid #E8E0D5;">
              <div style="font-family:Georgia,'Times New Roman',serif;font-size:28px;letter-spacing:4px;color:${OSCURO};text-transform:uppercase;">${escaparHtml(n.nombre)}</div>
              <div style="width:40px;height:1px;background:${ACENTO};margin:14px auto 10px;"></div>
              <div style="font-size:10px;letter-spacing:3px;color:${ACENTO};text-transform:uppercase;">${escaparHtml(n.localidad)}</div>
            </td>
          </tr>
          <tr>
            <td style="padding:32px 48px 8px;">
              ${parrafos}
            </td>
          </tr>${reserva}
          <tr>
            <td style="padding:0 48px 24px;">
              <p style="margin:0;font-size:12px;color:#9B948E;text-align:center;line-height:1.6;">Puedes responder a este correo. ${escaparHtml(n.nombre)} · ${escaparHtml(n.direccion)}, ${escaparHtml(n.localidad)} · <a href="tel:${escaparHtml(n.telefonoDigits)}" style="color:#9B948E;">${escaparHtml(n.telefonoTexto)}</a></p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/**
 * HTML recibido, listo para guardar: sin <script>, sin manejadores on…= ni
 * enlaces javascript:. El panel además lo pinta en un iframe con `sandbox`
 * (sin scripts ni acceso al panel): esto es una segunda barrera. Si es
 * demasiado grande (imágenes en línea), null: se queda el texto.
 */
export function limpiarHtmlRecibido(html: unknown): string | null {
  if (typeof html !== "string" || !html.trim()) return null;
  if (html.length > LIMITE_HTML_RECIBIDO) return null;
  return html
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<script\b[^>]*>/gi, "")
    .replace(/<\/?(iframe|object|embed|frame|frameset|form|base)\b[^>]*>/gi, "")
    .replace(/<meta\b[^>]*http-equiv[^>]*>/gi, "")
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(href|src)\s*=\s*(["']?)\s*javascript:[^"'\s>]*\2/gi, '$1="#"');
}

/** Texto de la respuesta sin la cita del correo original (para avisos y vista rápida). */
export function textoSinCita(texto: unknown): string {
  if (typeof texto !== "string") return "";
  const lineas = texto.replace(/\r\n?/g, "\n").split("\n");
  const fuera: string[] = [];
  for (const l of lineas) {
    // «El mar, 17 dic 2026 a las 14:00, Casa Tomás <…> escribió:» / «On … wrote:» / «-----Original Message-----»
    if (/^\s*(El|On)\b.{0,200}(escribió|wrote)\s*:?\s*$/i.test(l)) break;
    if (/^\s*-{2,}\s*(Mensaje original|Original Message)/i.test(l)) break;
    if (/^\s*(De|From):\s.+/i.test(l) && fuera.length > 0) break;
    if (/^\s*>/.test(l)) continue;
    fuera.push(l);
  }
  return fuera.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Primeras palabras de un texto, para el aviso de la campana. */
export function extracto(texto: string, max = 160): string {
  const t = texto.replace(/\s+/g, " ").trim();
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
}

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** «24 de diciembre de 2026 · 21:00 · 4 personas» (lo que falte, se omite). */
export function resumenReserva(fecha: unknown, hora: unknown, comensales: unknown): string | null {
  const partes: string[] = [];
  const f = typeof fecha === "string" ? /^(\d{4})-(\d{2})-(\d{2})/.exec(fecha) : null;
  if (f) partes.push(`${parseInt(f[3], 10)} de ${MESES[parseInt(f[2], 10) - 1] ?? f[2]} de ${f[1]}`);
  if (typeof hora === "string" && /^\d{2}:\d{2}/.test(hora)) partes.push(hora.slice(0, 5));
  const n = typeof comensales === "number" ? comensales : Number(comensales);
  if (Number.isFinite(n) && n > 0) partes.push(`${n} ${n === 1 ? "persona" : "personas"}`);
  return partes.length ? partes.join(" · ") : null;
}
