// ============================================================================
// Mensajes con el cliente de una reserva (17/12/2026) — partes puras.
// ----------------------------------------------------------------------------
// `mensajes_reserva` (migración 20270101100000):
//   · 'entrante': la respuesta del cliente a un correo de reserva (resend-webhook,
//     email.received). reserva_id vacío = «sin asignar».
//   · 'saliente': lo que contesta el personal (función mensajes-reserva).
// La conversación de la ficha mezcla además los correos AUTOMÁTICOS que ya se
// le mandaron (`envios_email_reserva`), para ver a qué está respondiendo.
// ============================================================================
import { format } from "date-fns";
import { es } from "date-fns/locale";

export interface MensajeReserva {
  id: string;
  reserva_id: string | null;
  direccion: "entrante" | "saliente";
  estado: "recibido" | "enviado" | "fallido";
  de: string | null;
  para: string | null;
  asunto: string;
  texto: string | null;
  texto_citado: string | null;
  html_saneado: string | null;
  error: string | null;
  leido: boolean;
  enviado_por_email: string | null;
  created_at: string;
}

export const COLUMNAS_MENSAJE =
  "id, reserva_id, direccion, estado, de, para, asunto, texto, texto_citado, html_saneado, error, leido, enviado_por_email, created_at";

/** Correo automático ya enviado (envios_email_reserva). */
export interface EnvioAutomatico {
  id: string;
  tipo_email: string;
  destinatario: string | null;
  resultado: string | null;
  estado_entrega?: string | null;
  creado_at: string;
  enviado_at?: string | null;
}

export type ElementoConversacion =
  | { tipo: "automatico"; id: string; fecha: string; envio: EnvioAutomatico }
  | { tipo: "mensaje"; id: string; fecha: string; mensaje: MensajeReserva };

export const LIMITE_ASUNTO = 200;
export const LIMITE_TEXTO = 5000;

const NOMBRE_TIPO_EMAIL: Record<string, string> = {
  solicitud_recibida: "Solicitud recibida",
  propuesta: "Propuesta (confirmar o rechazar)",
  confirmada: "Reserva confirmada",
  rechazada: "Reserva rechazada",
  recordatorio: "Recordatorio",
  reserva_modificada: "Cambios en la reserva",
};
export const nombreTipoEmail = (tipo: string): string => NOMBRE_TIPO_EMAIL[tipo] ?? tipo.replace(/_/g, " ");

/** Correos automáticos y mensajes, de más antiguo a más nuevo. */
export function unirConversacion(envios: readonly EnvioAutomatico[], mensajes: readonly MensajeReserva[]): ElementoConversacion[] {
  const lista: ElementoConversacion[] = [
    ...envios.map((e) => ({ tipo: "automatico" as const, id: `auto-${e.id}`, fecha: e.enviado_at || e.creado_at, envio: e })),
    ...mensajes.map((m) => ({ tipo: "mensaje" as const, id: m.id, fecha: m.created_at, mensaje: m })),
  ];
  return lista.sort((a, b) => Date.parse(a.fecha) - Date.parse(b.fecha) || a.id.localeCompare(b.id));
}

/** El último mensaje del cliente (a ese se contesta, en su mismo hilo). */
export function ultimoEntrante(mensajes: readonly MensajeReserva[]): MensajeReserva | null {
  let ultimo: MensajeReserva | null = null;
  for (const m of mensajes) if (m.direccion === "entrante" && (!ultimo || Date.parse(m.created_at) >= Date.parse(ultimo.created_at))) ultimo = m;
  return ultimo;
}

export const sinLeer = (mensajes: readonly MensajeReserva[]): MensajeReserva[] =>
  mensajes.filter((m) => m.direccion === "entrante" && !m.leido);

/** «Re: …» sin repetirlo (lo mismo que pone el servidor al contestar). */
export function asuntoRespuesta(asunto: string | null | undefined): string {
  const a = (asunto ?? "").trim();
  if (!a) return "Re: Tu reserva";
  return /^(re|rv|aw)\s*:/i.test(a) ? a : `Re: ${a}`;
}

/** «Sobre tu reserva del 24 de diciembre» (correo nuevo, sin mensaje del cliente al que contestar). */
export function asuntoNuevo(fecha: string | null | undefined): string {
  const d = fecha ? new Date(`${fecha.slice(0, 10)}T12:00:00`) : null;
  if (!d || Number.isNaN(d.getTime())) return "Sobre tu reserva";
  return `Sobre tu reserva del ${format(d, "d 'de' MMMM", { locale: es })}`;
}

/** «Hola Laura,» + línea en blanco. */
export function saludo(nombre: string | null | undefined): string {
  const pila = (nombre ?? "").trim().split(/\s+/)[0];
  return pila ? `Hola ${pila},\n\n` : "Hola,\n\n";
}

const ERRORES: Record<string, string> = {
  asunto_vacio: "Escribe un asunto.",
  asunto_largo: `El asunto no puede pasar de ${LIMITE_ASUNTO} caracteres.`,
  texto_vacio: "Escribe el mensaje.",
  texto_largo: `El mensaje no puede pasar de ${LIMITE_TEXTO} caracteres.`,
  reserva_sin_email: "Esta reserva no tiene email: llama al cliente.",
  email_suprimido: "Ese email está bloqueado porque antes rebotó o marcó un correo como spam. Llama al cliente.",
  reserva_no_encontrada: "La reserva ya no existe.",
  mensaje_no_encontrado: "El mensaje al que contestas ya no está en esta reserva.",
  resend_sin_configurar: "El envío de correos no está configurado.",
  demo_destinatario_no_permitido: "En la demo solo se envían correos a las direcciones de prueba.",
  envio_fallido: "Resend no ha aceptado el correo. Prueba otra vez o llama al cliente.",
};

/** Texto para el personal a partir del código de error de la función. */
export function textoError(codigo: string | null | undefined): string {
  if (codigo && ERRORES[codigo]) return ERRORES[codigo];
  if (codigo && /permiso/i.test(codigo)) return codigo;
  return "No se ha podido enviar. Prueba otra vez o llama al cliente.";
}

/**
 * HTML de un mensaje recibido listo para `srcDoc` de un iframe con sandbox sin
 * scripts: CSP sin scripts (segunda barrera; el servidor ya lo saneó) y enlaces
 * a otra pestaña. Sin HTML, el texto escapado.
 */
export function htmlParaIframe(html: string | null | undefined, texto: string | null | undefined): string {
  const cabecera =
    '<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src https: data:; style-src \'unsafe-inline\'; font-src https: data:">' +
    '<base target="_blank"><style>body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:14px;margin:12px;color:#1c1f22;overflow-wrap:anywhere}img{max-width:100%;height:auto}</style>';
  if (html && html.trim()) {
    return /<head[^>]*>/i.test(html) ? html.replace(/<head([^>]*)>/i, `<head$1>${cabecera}`) : `${cabecera}${html}`;
  }
  const escapado = (texto ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `${cabecera}<pre style="white-space:pre-wrap;font-family:inherit;margin:0">${escapado}</pre>`;
}

/** «17 dic, 14:05» (con año si no es el actual). */
export function fechaCorta(iso: string, ahora = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return format(d, d.getFullYear() === ahora.getFullYear() ? "d MMM, HH:mm" : "d MMM yyyy, HH:mm", { locale: es });
}

/** Primera línea del texto (vista de la bandeja). */
export function extracto(texto: string | null | undefined, max = 120): string {
  const t = (texto ?? "").replace(/\s+/g, " ").trim();
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
}
