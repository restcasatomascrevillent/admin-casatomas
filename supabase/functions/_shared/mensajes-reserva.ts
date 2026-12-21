// ============================================================================
//  Respuestas de los clientes a los correos de reserva — partes puras
// ----------------------------------------------------------------------------
//  Petición del dueño (17/12/2026): los clientes responden a los correos de
//  reserva, la respuesta llega al panel y el personal la contesta desde ahí.
//
//    · Cada correo de reserva lleva reply_to = reserva-<token>@<RESERVAS_REPLY_DOMAIN>.
//      El token es reservas.token_respuesta: aleatorio (32 hex), no es el id ni
//      el teléfono (migración 20270101100000).
//    · resend-webhook (email.received) saca el token de las direcciones,
//      separa la cita del correo original y sanea el HTML (contenido de fuera:
//      no puede ejecutar nada en el panel).
//    · mensajes-reserva contesta con In-Reply-To/References para que el cliente
//      lo vea en el mismo hilo.
//
//  Sin I/O (lo usan emails-reserva, reservas-web, resend-webhook, mensajes-reserva
//  y los tests).
// ============================================================================

export const LIMITE_ASUNTO = 200;
export const LIMITE_TEXTO = 5000;
/** Más HTML que esto (imágenes en línea) no se guarda: queda el texto. */
export const LIMITE_HTML = 1_500_000;

const RE_TOKEN = /^[0-9a-f]{32}$/;
const RE_DIRECCION = /(?:^|[<\s,;"'])reserva-([0-9a-f]{32})@/i;

/** Dominio de respuestas limpio, o null si no hay o no es un dominio. */
export function normalizarDominio(dominio: string | null | undefined): string | null {
  const d = (dominio ?? "").trim().replace(/^@/, "").toLowerCase();
  return /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(d) ? d : null;
}

/** reply_to de una reserva, o null (sin dominio o sin token válido: el correo sale como siempre). */
export function direccionRespuesta(token: string | null | undefined, dominio: string | null | undefined): string | null {
  const d = normalizarDominio(dominio);
  const t = (token ?? "").trim().toLowerCase();
  if (!d || !RE_TOKEN.test(t)) return null;
  return `reserva-${t}@${d}`;
}

/**
 * reply_to de un correo que no es de ninguna reserva (p. ej. «solicitud no
 * procesada» de reservas-web): la respuesta llega igual al panel, «sin asignar».
 */
export function direccionSinReserva(dominio: string | null | undefined): string | null {
  const d = normalizarDominio(dominio);
  return d ? `respuestas@${d}` : null;
}

/** Token de la primera dirección reserva-<token>@… (to, cc, received_for…). */
export function tokenDeDirecciones(direcciones: ReadonlyArray<unknown>): string | null {
  for (const d of direcciones) {
    if (typeof d !== "string") continue;
    const m = RE_DIRECCION.exec(` ${d.trim()}`);
    if (m) return m[1].toLowerCase();
  }
  return null;
}

/** Solo la dirección de «Nombre <correo>», en minúsculas. */
export function soloEmail(valor: unknown): string | null {
  if (typeof valor !== "string") return null;
  const m = /<([^>]+)>/.exec(valor);
  const e = (m ? m[1] : valor).trim().toLowerCase();
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(e) ? e : null;
}

export type Validacion =
  | { ok: true; asunto: string; texto: string }
  | { ok: false; error: "asunto_vacio" | "asunto_largo" | "texto_vacio" | "texto_largo" };

export function validarMensaje(asunto: unknown, texto: unknown): Validacion {
  const a = typeof asunto === "string" ? asunto.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim() : "";
  const t = typeof texto === "string" ? texto.replace(/\r\n?/g, "\n").trim() : "";
  if (!a) return { ok: false, error: "asunto_vacio" };
  if (a.length > LIMITE_ASUNTO) return { ok: false, error: "asunto_largo" };
  if (!t) return { ok: false, error: "texto_vacio" };
  if (t.length > LIMITE_TEXTO) return { ok: false, error: "texto_largo" };
  return { ok: true, asunto: a, texto: t };
}

/** «Re: …» sin repetir el «Re:». */
export function asuntoRespuesta(asunto: string | null | undefined): string {
  const a = (asunto ?? "").trim();
  if (!a) return "Re: Tu reserva";
  return /^(re|rv|aw)\s*:/i.test(a) ? a : `Re: ${a}`;
}

/** Message-ID limpio con sus < >, o null. Sin saltos de línea (no se pueden colar cabeceras). */
export function idMensaje(valor: unknown): string | null {
  if (typeof valor !== "string") return null;
  const v = valor.trim();
  if (!v || /[\r\n]/.test(v) || v.length > 500) return null;
  const sin = v.replace(/^<|>$/g, "");
  return /^[^\s<>]+@[^\s<>]+$/.test(sin) ? `<${sin}>` : null;
}

/** References de la contestación: las del mensaje del cliente + su Message-ID (máx. 10, sin repetir). */
export function referenciasRespuesta(referenciasPrevias: unknown, messageId: unknown): string | null {
  const ids = (typeof referenciasPrevias === "string" ? referenciasPrevias.split(/\s+/) : [])
    .map(idMensaje)
    .filter((x): x is string => !!x);
  const propio = idMensaje(messageId);
  if (propio) ids.push(propio);
  const unicos = [...new Set(ids)].slice(-10);
  return unicos.length ? unicos.join(" ") : null;
}

/** Cabecera de un objeto de cabeceras sin distinguir mayúsculas. */
export function cabecera(headers: unknown, nombre: string): string | null {
  if (!headers || typeof headers !== "object") return null;
  const n = nombre.toLowerCase();
  for (const [k, v] of Object.entries(headers as Record<string, unknown>)) {
    if (k.toLowerCase() === n) return typeof v === "string" ? v : Array.isArray(v) ? v.filter((x) => typeof x === "string").join(" ") : null;
  }
  return null;
}

// ─── Cita del correo original ───────────────────────────────────────────────

const RE_INICIO_CITA_TEXTO = [
  /^\s*(El|On|Le|Am)\b.{0,250}(escribió|wrote|a écrit|schrieb)\s*:?\s*$/i,
  /^\s*-{2,}\s*(Mensaje original|Original Message|Message d'origine)/i,
  /^\s*_{10,}\s*$/,
];

/** Separa lo que escribió el cliente de la cita del correo original. */
export function separarCita(texto: unknown): { propio: string; citado: string | null } {
  if (typeof texto !== "string" || !texto.trim()) return { propio: "", citado: null };
  const lineas = texto.replace(/\r\n?/g, "\n").split("\n");
  let corte = -1;
  for (let i = 0; i < lineas.length; i++) {
    const l = lineas[i];
    if (RE_INICIO_CITA_TEXTO.some((re) => re.test(l))) { corte = i; break; }
    // Outlook: «De: …» seguido de «Enviado:/Sent:/Fecha:».
    if (/^\s*(De|From):\s.+/i.test(l) && i > 0 && /^\s*(Enviado|Sent|Fecha|Date):/i.test(lineas[i + 1] ?? "")) { corte = i; break; }
    // Bloque de líneas «>» al final.
    if (/^\s*>/.test(l) && lineas.slice(i).every((x) => /^\s*>/.test(x) || !x.trim())) { corte = i; break; }
  }
  if (corte === -1) return { propio: texto.trim(), citado: null };
  const propio = lineas.slice(0, corte).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const citado = lineas.slice(corte).join("\n").trim();
  return { propio, citado: citado || null };
}

/** Dónde empieza la cita en el HTML de Gmail, Apple Mail, Outlook, Yahoo y Thunderbird. */
const MARCAS_CITA_HTML = [
  /<div[^>]*class=["'][^"']*gmail_quote/i,
  /<blockquote[^>]*type=["']cite["']/i,
  /<div[^>]*id=["'](divRplyFwdMsg|appendonsend)["']/i,
  /<hr[^>]*id=["']stopSpelling["']/i,
  /<div[^>]*class=["'][^"']*(yahoo_quoted|moz-cite-prefix)/i,
  /<blockquote\b/i,
];

/** HTML sin la parte citada (se corta en la primera marca; el navegador cierra lo que quede abierto). */
export function quitarCitaHtml(html: string): string {
  let corte = html.length;
  for (const re of MARCAS_CITA_HTML) {
    const m = re.exec(html);
    if (m && m.index < corte) corte = m.index;
  }
  return html.slice(0, corte);
}

// ─── Saneado del HTML recibido ──────────────────────────────────────────────

const ELEMENTOS_CON_CONTENIDO = ["script", "noscript", "template", "iframe", "object", "frameset", "svg", "math", "applet"];
const ELEMENTOS_SUELTOS = ["embed", "frame", "base", "meta", "link", "form", "input", "button", "textarea", "select", "option", "param", "portal"];

/**
 * HTML recibido, saneado: sin scripts ni elementos activos (iframes, formularios,
 * svg…), sin manejadores on…=, sin srcdoc/formaction y sin URLs javascript:,
 * vbscript: ni data: (salvo imágenes). Sin la cita del correo original. Si es
 * demasiado grande o queda vacío, null (se queda el texto).
 *
 * Es la primera barrera. La segunda es el panel: lo pinta en un iframe con
 * `sandbox` sin allow-scripts y una CSP sin scripts.
 */
export function sanearHtml(html: unknown, { quitarCita = true } = {}): string | null {
  if (typeof html !== "string" || !html.trim() || html.length > LIMITE_HTML) return null;
  let h = html.replace(/<!--[\s\S]*?-->/g, "");
  if (quitarCita) h = quitarCitaHtml(h);
  for (const t of ELEMENTOS_CON_CONTENIDO) {
    h = h.replace(new RegExp(`<${t}\\b[\\s\\S]*?<\\/${t}\\s*>`, "gi"), "");
    h = h.replace(new RegExp(`<\\/?${t}\\b[^>]*>`, "gi"), "");
  }
  for (const t of ELEMENTOS_SUELTOS) h = h.replace(new RegExp(`<\\/?${t}\\b[^>]*>`, "gi"), "");
  h = h
    // on…= con o sin comillas, también pegado a otro atributo o tras «/».
    .replace(/([\s/"'])on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "$1")
    .replace(/\s(srcdoc|formaction|action|xmlns:xlink|xlink:href)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, " ")
    // URLs peligrosas en href/src/background/… (con entidades o espacios en medio).
    .replace(/\s(href|src|background|lowsrc|dynsrc|poster)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, (todo, attr: string, valor: string) => {
      // eslint-disable-next-line no-control-regex
      const limpio = valor.replace(/^["']|["']$/g, "").replace(/&#x?0*(58|3a);?/gi, ":").replace(/[\s\u0000-\u001f]/g, "").toLowerCase();
      if (/^(javascript|vbscript|livescript):/.test(limpio)) return ` ${attr}="#"`;
      if (limpio.startsWith("data:") && !/^data:image\/(png|jpe?g|gif|webp);/.test(limpio)) return ` ${attr}="#"`;
      return todo;
    })
    // expression() y url(javascript:) en estilos (IE antiguo y clientes raros).
    .replace(/expression\s*\(/gi, "(")
    .replace(/url\s*\(\s*["']?\s*javascript:/gi, "url(#");
  const tieneAlgo = h.replace(/<[^>]*>/g, "").trim() !== "" || /<img\b/i.test(h);
  return tieneAlgo ? h : null;
}

// ─── Correo que sale del panel ──────────────────────────────────────────────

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

const ACENTO = "#B8936A";
const OSCURO = "#1C1F22";

/**
 * HTML de la contestación: el marco de los correos de reserva (nombre del
 * negocio, localidad, pie con dirección y teléfono) con el texto del personal
 * escapado (línea en blanco = párrafo nuevo) y, si la hay, la reserva debajo.
 */
export function construirHtmlMensaje(d: { negocio: NegocioCorreo; texto: string; resumenReserva: string | null }): string {
  const parrafos = d.texto
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 16px;font-size:15px;color:#3D3935;line-height:1.7;">${escaparHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("\n              ");
  const reserva = d.resumenReserva
    ? `
          <tr>
            <td style="padding:0 40px 24px;">
              <div style="background:#FFF9F0;border:1px solid ${ACENTO};padding:12px 16px;font-size:13px;color:#6B6560;line-height:1.6;">
                <div style="font-size:10px;letter-spacing:1.5px;text-transform:uppercase;color:${ACENTO};margin-bottom:4px;">Tu reserva</div>
                ${escaparHtml(d.resumenReserva)}
              </div>
            </td>
          </tr>`
    : "";
  const n = d.negocio;
  return `<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>${escaparHtml(n.nombre)}</title></head>
<body style="margin:0;padding:0;background-color:#F7F3EE;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#F7F3EE;padding:32px 16px;">
    <tr>
      <td align="center">
        <table width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background-color:#FFFFFF;border-top:3px solid ${ACENTO};">
          <tr>
            <td style="padding:28px 40px 20px;text-align:center;border-bottom:1px solid #E8E0D5;">
              <div style="font-family:Georgia,'Times New Roman',serif;font-size:24px;letter-spacing:4px;color:${OSCURO};text-transform:uppercase;">${escaparHtml(n.nombre)}</div>
              <div style="font-size:10px;letter-spacing:3px;color:${ACENTO};text-transform:uppercase;margin-top:8px;">${escaparHtml(n.localidad)}</div>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 40px 8px;">
              ${parrafos}
            </td>
          </tr>${reserva}
          <tr>
            <td style="padding:0 40px 24px;">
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

/** Primeras palabras de un texto, para avisos. */
export function extracto(texto: string, max = 160): string {
  const t = texto.replace(/\s+/g, " ").trim();
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
}
