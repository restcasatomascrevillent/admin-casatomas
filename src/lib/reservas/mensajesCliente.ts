// ============================================================================
// Correo al cliente desde la ficha de la reserva (17/12/2026) — partes puras.
// ----------------------------------------------------------------------------
// La conversación vive en `mensajes_cliente_reserva` (migración 20270101100000):
//   · 'saliente': lo que escribe el personal (función correo-cliente-reserva).
//   · 'entrante': la respuesta del cliente (resend-webhook, evento email.received).
// Aquí, lo que la ficha necesita sin I/O: textos por defecto, el porqué de un
// error y el HTML recibido preparado para pintarse en un iframe aislado.
// ============================================================================
import { format } from "date-fns";
import { es } from "date-fns/locale";

export interface MensajeClienteReserva {
  id: string;
  reserva_id: string;
  direccion: "saliente" | "entrante";
  estado: "enviado" | "fallido" | "recibido";
  asunto: string;
  texto: string | null;
  html: string | null;
  remitente: string | null;
  destinatario: string | null;
  error: string | null;
  enviado_por_email: string | null;
  leido_at: string | null;
  creado_at: string;
}

/** Columnas que lee la ficha (el HTML de lo enviado no hace falta: se enseña el texto). */
export const COLUMNAS_MENSAJES =
  "id, reserva_id, direccion, estado, asunto, texto, html, remitente, destinatario, error, enviado_por_email, leido_at, creado_at";

export const LIMITE_ASUNTO = 200;
export const LIMITE_MENSAJE = 5000;

/** «Sobre tu reserva del 24 de diciembre». */
export function asuntoPorDefecto(fecha: string | null | undefined): string {
  const d = fecha ? new Date(`${fecha.slice(0, 10)}T12:00:00`) : null;
  if (!d || Number.isNaN(d.getTime())) return "Sobre tu reserva";
  return `Sobre tu reserva del ${format(d, "d 'de' MMMM", { locale: es })}`;
}

/** «Hola Laura,» + línea en blanco, para empezar a escribir. */
export function mensajePorDefecto(nombre: string | null | undefined): string {
  const pila = (nombre ?? "").trim().split(/\s+/)[0];
  return pila ? `Hola ${pila},\n\n` : "Hola,\n\n";
}

const ERRORES: Record<string, string> = {
  asunto_vacio: "Escribe un asunto.",
  asunto_largo: `El asunto no puede pasar de ${LIMITE_ASUNTO} caracteres.`,
  mensaje_vacio: "Escribe el mensaje.",
  mensaje_largo: `El mensaje no puede pasar de ${LIMITE_MENSAJE} caracteres.`,
  reserva_sin_email: "Esta reserva no tiene email: llama al cliente.",
  email_suprimido: "Ese email está bloqueado porque antes rebotó o marcó un correo como spam. Llama al cliente.",
  reserva_no_encontrada: "La reserva ya no existe.",
  resend_sin_configurar: "El envío de correos no está configurado.",
  envio_fallido: "Resend no ha aceptado el correo. Prueba otra vez o llama al cliente.",
};

/** Texto para el personal a partir del código de error de la función. */
export function textoErrorEnvio(codigo: string | null | undefined): string {
  if (codigo && ERRORES[codigo]) return ERRORES[codigo];
  if (codigo && /permiso/i.test(codigo)) return codigo;
  return "No se ha podido enviar el correo. Prueba otra vez o llama al cliente.";
}

/**
 * HTML de una respuesta, listo para `srcDoc`: los enlaces se abren en otra
 * pestaña (el iframe no navega) y una CSP sin scripts como segunda barrera
 * (el iframe ya va sin `allow-scripts`). Sin HTML, el texto escapado.
 */
export function htmlParaIframe(html: string | null | undefined, texto: string | null | undefined): string {
  const cabecera =
    '<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="script-src \'none\'; object-src \'none\'; frame-src \'none\'">' +
    '<base target="_blank"><style>body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:14px;margin:12px;color:#1c1f22;word-wrap:break-word}img{max-width:100%;height:auto}</style>';
  if (html && html.trim()) {
    return /<head[^>]*>/i.test(html) ? html.replace(/<head([^>]*)>/i, `<head$1>${cabecera}`) : `${cabecera}${html}`;
  }
  const escapado = (texto ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return `${cabecera}<pre style="white-space:pre-wrap;font-family:inherit;margin:0">${escapado}</pre>`;
}

/** Respuestas del cliente aún sin leer. */
export function sinLeer(mensajes: readonly MensajeClienteReserva[]): MensajeClienteReserva[] {
  return mensajes.filter((m) => m.direccion === "entrante" && !m.leido_at);
}

/** «17/12 14:05» (o con año si no es este). */
export function fechaCorta(iso: string, ahora = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return format(d, d.getFullYear() === ahora.getFullYear() ? "d MMM, HH:mm" : "d MMM yyyy, HH:mm", { locale: es });
}
