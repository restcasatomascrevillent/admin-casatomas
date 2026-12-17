// ============================================================================
//  revisar-chat-ia · piezas puras (sin Deno ni red: las prueba vitest)
// ----------------------------------------------------------------------------
//  17/12/2026, petición del dueño: «una tarea todos los días programada que vea
//  las preguntas a la IA que le han hecho y revise si ha funcionado bien y ha
//  dado una respuesta correcta o no».
//
//  Para cada respuesta del copiloto de Facturas:
//   1. Sin IA (gratis): si la consulta falló o se paró, se apunta tal cual
//      (fallo_tecnico / sin_valorar) y no se gasta una llamada.
//   2. Se REPITEN las consultas que hizo el chat (mismas herramientas y
//      argumentos de la traza guardada en `adjuntos`): así el revisor ve los
//      datos reales y no se fía de lo que dijo el chat.
//   3. Una IA revisora, con las MISMAS reglas que sigue el chat (su prompt de
//      sistema) y unas instrucciones de revisión estrictas, da el veredicto:
//      correcta · mejorable · incorrecta, el tipo de fallo, el motivo en
//      palabras normales y lo que debería haber contestado.
//  El 👍/👎 del usuario y si volvió a preguntar enseguida van como pistas.
// ============================================================================

import { type EsquemaJson, enumTexto, objeto, texto, textoONulo } from "../_shared/ia/esquema.ts";

// ─── Tipos ───────────────────────────────────────────────────────────────────

/** Una respuesta por revisar (chat_ia_revision_pendientes). */
export interface Pendiente {
  mensaje_id: string;
  pregunta_id: string | null;
  conversacion_id: string | null;
  preguntado_en: string | null;
  respondido_en: string | null;
  pregunta: string;
  respuesta: string;
  adjuntos: unknown;
  historial: { rol: string; contenido: string }[] | null;
  siguiente: { contenido: string; segundos: number } | null;
  feedback: { valoracion: number; comentario: string | null }[] | null;
}

export interface LotePendientes {
  total: number;
  pendientes: number;
  lote: Pendiente[];
}

export const VEREDICTOS = ["correcta", "mejorable", "incorrecta"] as const;
export type VeredictoIa = (typeof VEREDICTOS)[number];
export type Veredicto = VeredictoIa | "fallo_tecnico" | "sin_valorar";

export const TIPOS_FALLO = [
  "ninguno",
  "cifra_erronea",
  "no_hay_falso",
  "periodo_o_filtro_mal",
  "consulta_equivocada",
  "invento_sin_datos",
  "no_responde",
  "confusa_o_incompleta",
  "error_tecnico",
  "otro",
] as const;
export type TipoFallo = (typeof TIPOS_FALLO)[number];

export interface Valoracion {
  veredicto: Veredicto;
  tipo_fallo: TipoFallo | null;
  motivo: string | null;
  respuesta_correcta: string | null;
  confianza: number | null;
  datos_cambiados?: boolean;
}

/** Herramienta usada en la respuesta (traza del adjunto `contexto`). */
export interface HerramientaUsada {
  nombre: string;
  argumentos: unknown;
  resultado: string | null;
  error: string | null;
}

/** Lo que devuelve la consulta repetida (chat-facturas/bucle.ts, repetirConsultas). */
export interface ConsultaRepetida {
  nombre: string;
  argumentos: unknown;
  contenido: string;
  fallo: boolean;
}

export interface Senales {
  /** 👍 1 / 👎 -1 del usuario. */
  valoracion?: 1 | -1;
  comentario?: string;
  /** Volvió a preguntar en menos de REPREGUNTA_SEGUNDOS (suele ser que no le valió). */
  repregunta?: { texto: string; segundos: number };
  /** El chat marcó la respuesta como error o como «no hay» (adjunto `contexto`). */
  aviso?: "error" | "sin_datos";
  /** No usó ninguna herramienta. */
  sin_herramientas?: boolean;
}

// ─── Límites ─────────────────────────────────────────────────────────────────

export const REPREGUNTA_SEGUNDOS = 180;
/** Consultas que se repiten por respuesta (la traza guarda hasta 12). */
export const MAX_CONSULTAS_REPETIDAS = 6;
/** Tope de cada resultado repetido en el mensaje del revisor. */
export const MAX_CHARS_CONSULTA = 7_000;
/** Tope de todo el mensaje del revisor. */
export const MAX_CHARS_MENSAJE = 45_000;

const recortar = (s: string, max: number) => (s.length > max ? s.slice(0, max) + "… [recortado]" : s);
const textoCorto = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const t = v.replace(/\s+/g, " ").trim();
  return t ? recortar(t, max) : null;
};

// ─── Traza y pistas ──────────────────────────────────────────────────────────

/** Herramientas, aviso y modelo del adjunto `contexto` que guarda el panel con cada respuesta. */
export function trazaDeAdjuntos(adjuntos: unknown): { herramientas: HerramientaUsada[]; aviso: "error" | "sin_datos" | null; modelo: string | null } {
  const vacio = { herramientas: [], aviso: null, modelo: null };
  if (!Array.isArray(adjuntos)) return vacio;
  const ctx = adjuntos.find((a) => a && typeof a === "object" && (a as { tipo?: unknown }).tipo === "contexto") as
    { datos?: { herramientas?: unknown; aviso?: unknown; modelo?: unknown } } | undefined;
  if (!ctx?.datos) return vacio;
  const lista = Array.isArray(ctx.datos.herramientas) ? ctx.datos.herramientas : [];
  const herramientas: HerramientaUsada[] = [];
  for (const h of lista) {
    if (!h || typeof h !== "object") continue;
    const { nombre, argumentos, resultado, error } = h as Record<string, unknown>;
    if (typeof nombre !== "string" || !/^[a-z_]{2,60}$/.test(nombre)) continue;
    herramientas.push({
      nombre,
      argumentos: argumentos ?? {},
      resultado: typeof resultado === "string" ? resultado : null,
      error: typeof error === "string" && error ? error.slice(0, 300) : null,
    });
  }
  const aviso = ctx.datos.aviso === "error" || ctx.datos.aviso === "sin_datos" ? ctx.datos.aviso : null;
  return { herramientas, aviso, modelo: typeof ctx.datos.modelo === "string" ? ctx.datos.modelo : null };
}

/** Lo que se repite: las que llegaron a ejecutarse, sin repetir la misma llamada, hasta MAX_CONSULTAS_REPETIDAS. */
export function consultasARepetir(herramientas: HerramientaUsada[]): { nombre: string; argumentos: unknown }[] {
  const vistas = new Set<string>();
  const salida: { nombre: string; argumentos: unknown }[] = [];
  for (const h of herramientas) {
    if (h.resultado === "no_ejecutada") continue;
    const clave = `${h.nombre}|${JSON.stringify(h.argumentos ?? {})}`;
    if (vistas.has(clave)) continue;
    vistas.add(clave);
    salida.push({ nombre: h.nombre, argumentos: h.argumentos ?? {} });
    if (salida.length >= MAX_CONSULTAS_REPETIDAS) break;
  }
  return salida;
}

const ES_AGRADECIMIENTO = /^\s*(ok|vale|gracias|perfecto|genial|muchas gracias|bien|de acuerdo|👍|ok gracias)[\s.!]*$/i;

export function senalesDe(p: Pendiente): Senales {
  const s: Senales = {};
  const votos = Array.isArray(p.feedback) ? p.feedback : [];
  // Con varios votos (varios usuarios), manda el 👎: es lo que hay que mirar.
  const negativo = votos.find((v) => v?.valoracion === -1);
  const voto = negativo ?? votos.find((v) => v?.valoracion === 1);
  if (voto) {
    s.valoracion = voto.valoracion === -1 ? -1 : 1;
    const c = textoCorto(voto.comentario, 500);
    if (c) s.comentario = c;
  }
  const sig = p.siguiente;
  if (sig && typeof sig.contenido === "string" && Number.isFinite(sig.segundos) && sig.segundos >= 0
      && sig.segundos <= REPREGUNTA_SEGUNDOS && !ES_AGRADECIMIENTO.test(sig.contenido)) {
    s.repregunta = { texto: textoCorto(sig.contenido, 300) ?? "", segundos: Math.round(sig.segundos) };
  }
  const traza = trazaDeAdjuntos(p.adjuntos);
  if (traza.aviso) s.aviso = traza.aviso;
  if (traza.herramientas.length === 0) s.sin_herramientas = true;
  return s;
}

// ─── Sin IA ──────────────────────────────────────────────────────────────────

/** Textos fijos del panel (src/hooks/useChatFacturas.ts) y de chat-facturas cuando no hay respuesta. */
const PARADA = /^Has parado la consulta\b/;
const SIN_RESPUESTA = /^⚠️\s*(La consulta no ha llegado|No he conseguido sacar una respuesta)/;
const ERROR_SERVICIO = /^(No he podido responder esta vez por un problema del servicio|La consulta ha tardado demasiado y se ha cancelado|El servicio de IA (esta|está) saturado|El asistente no (esta|está) bien configurado|El servicio de IA no ha respondido)/;

/** Respuestas que no hace falta mandar al revisor: fallos y consultas paradas. null = hay que revisarla. */
export function valoracionSinIa(p: Pendiente): Valoracion | null {
  const r = (p.respuesta ?? "").trim();
  if (PARADA.test(r)) {
    return { veredicto: "sin_valorar", tipo_fallo: null, motivo: "El usuario paró la consulta antes de que respondiera.", respuesta_correcta: null, confianza: null };
  }
  const traza = trazaDeAdjuntos(p.adjuntos);
  if (SIN_RESPUESTA.test(r) || ERROR_SERVICIO.test(r) || traza.aviso === "error") {
    return {
      veredicto: "fallo_tecnico",
      tipo_fallo: "error_tecnico",
      motivo: "El chat no llegó a contestar: la consulta falló o tardó demasiado.",
      respuesta_correcta: null,
      confianza: 1,
    };
  }
  return null;
}

// ─── Revisor ─────────────────────────────────────────────────────────────────

/**
 * Instrucciones del revisor. `reglasChat` es el prompt de sistema del propio
 * chat (con la fecha del día de la pregunta): se revisa con las mismas reglas
 * (IVA, gasto = facturas + albaranes sin factura, precio de la última factura…).
 */
export function sistemaRevisor(reglasChat: string): string {
  return `Eres el revisor de calidad del asistente de compras (chat de facturas) del Restaurante Casa Tomás. Cada día revisas sus respuestas del día anterior y decides si fueron correctas. Eres estricto con los datos y justo con la forma.

Te paso, de cada respuesta: el hilo anterior, la pregunta, la respuesta del chat, las consultas que hizo el chat REPETIDAS HOY con los mismos argumentos (sus datos son la verdad para comprobar cifras) y pistas del usuario (👍/👎, si volvió a preguntar enseguida).

CÓMO REVISAR
1. ¿Entendió la pregunta? Producto, proveedor, periodo y lo que se pide (gasto, precio, cantidad, lista…), teniendo en cuenta el hilo («¿y en octubre?» sigue la pregunta anterior).
2. ¿Usó la consulta adecuada y con los filtros correctos (fechas, proveedor, producto, tipo de documento)? Un periodo o proveedor equivocado es un fallo aunque las cifras salgan de los datos.
3. Cada cifra, fecha, proveedor y número de documento de la respuesta tiene que salir de los datos de las consultas (admite redondeos y cálculos sencillos bien hechos: sumas, medias, diferencias). Si una cifra no está ni se deduce de los datos, es un fallo.
4. Un «no hay»/«no lo encuentro» solo es correcto si las consultas de verdad vienen vacías. Si los datos traen compras o sugerencias claras de lo pedido, es «no_hay_falso».
5. Si no hizo ninguna consulta y la pregunta pedía datos de las facturas, cualquier cifra es inventada («invento_sin_datos»). Saludos, dudas de uso o preguntas fuera de tema no necesitan consultas.
6. Las consultas se han repetido HOY: si se subieron facturas después de la pregunta, puede haber alguna diferencia pequeña y explicable (un documento con fecha posterior a la pregunta). Eso NO es un fallo del chat: pon datos_cambiados = true y valora con lo que había entonces.
7. Las pistas del usuario son indicios, no pruebas: un 👎 o una repregunta piden mirar con más cuidado, pero el veredicto sale de los datos.

VEREDICTO
- correcta: responde a lo pedido y los datos cuadran. Detalles de estilo no la bajan.
- mejorable: los datos están bien pero falta algo importante que estaba en los datos, se presta a confusión (p. ej. no dice si es con o sin IVA cuando importa) o pregunta algo que no hacía falta.
- incorrecta: una cifra/fecha/proveedor que no cuadra, un «no hay» falso, periodo o filtro equivocado, no responde a lo que se pidió o inventa.
tipo_fallo: ninguno (si es correcta) · cifra_erronea · no_hay_falso · periodo_o_filtro_mal · consulta_equivocada · invento_sin_datos · no_responde · confusa_o_incompleta · error_tecnico · otro.
motivo: una o dos frases para el dueño del restaurante, en español sencillo y sin jerga técnica (nada de nombres de herramientas ni JSON). En una correcta, qué ha comprobado («Cuadra con las 3 facturas de Makro de noviembre»).
respuesta_correcta: si no es correcta, lo que debería haber contestado con los datos (con las cifras buenas), en dos o tres frases; si es correcta, null.
confianza: de 0 a 1, lo seguro que estás (baja si los datos no bastan para comprobarla).

Responde SOLO con el JSON: {"veredicto","tipo_fallo","motivo","respuesta_correcta","confianza","datos_cambiados"}.

REGLAS QUE SIGUE EL CHAT (para revisar con su mismo criterio)
<<<
${reglasChat}
>>>`;
}

export const ESQUEMA_VEREDICTO: EsquemaJson = objeto({
  veredicto: enumTexto(VEREDICTOS),
  tipo_fallo: enumTexto(TIPOS_FALLO),
  motivo: texto(),
  respuesta_correcta: textoONulo(),
  confianza: { type: "number" },
  datos_cambiados: { type: "boolean" },
});

const fechaHora = (iso: string | null): string => {
  if (!iso) return "desconocida";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "desconocida";
  return new Intl.DateTimeFormat("es-ES", {
    timeZone: "Europe/Madrid", dateStyle: "full", timeStyle: "short",
  }).format(d);
};

const describirSenales = (s: Senales): string[] => {
  const l: string[] = [];
  if (s.valoracion === -1) l.push(`El usuario marcó 👎${s.comentario ? `: «${s.comentario}»` : ""}.`);
  if (s.valoracion === 1) l.push("El usuario marcó 👍.");
  if (s.repregunta) l.push(`A los ${s.repregunta.segundos} s volvió a preguntar: «${s.repregunta.texto}».`);
  if (s.aviso === "sin_datos") l.push("El chat contestó que no había datos.");
  if (s.sin_herramientas) l.push("El chat no hizo ninguna consulta para esta respuesta.");
  return l;
};

/** El mensaje del revisor para una respuesta (cabe en MAX_CHARS_MENSAJE). */
export function mensajeRevision(p: Pendiente, consultas: ConsultaRepetida[], senales: Senales): string {
  const partes: string[] = [];
  partes.push(`FECHA DE LA PREGUNTA: ${fechaHora(p.preguntado_en ?? p.respondido_en)}`);
  const hilo = (p.historial ?? []).filter((h) => h && typeof h.contenido === "string" && h.contenido.trim());
  if (hilo.length) {
    partes.push("HILO ANTERIOR:\n" + hilo.map((h) => `${h.rol === "user" ? "Usuario" : "Chat"}: ${recortar(h.contenido.trim(), 1_200)}`).join("\n"));
  }
  partes.push(`PREGUNTA:\n${recortar((p.pregunta ?? "").trim(), 4_000)}`);
  partes.push(`RESPUESTA DEL CHAT:\n${recortar((p.respuesta ?? "").trim(), 10_000)}`);
  if (consultas.length === 0) {
    partes.push("CONSULTAS DEL CHAT: ninguna.");
  } else {
    partes.push("CONSULTAS DEL CHAT, REPETIDAS HOY CON LOS MISMOS ARGUMENTOS:\n" + consultas.map((c, i) =>
      `[${i + 1}] ${c.nombre} ${recortar(JSON.stringify(c.argumentos ?? {}), 600)}\n${c.fallo ? "(la consulta falla hoy) " : ""}${recortar(c.contenido ?? "", MAX_CHARS_CONSULTA)}`,
    ).join("\n\n"));
  }
  const pistas = describirSenales(senales);
  partes.push(`PISTAS DEL USUARIO: ${pistas.length ? pistas.join(" ") : "ninguna."}`);
  return recortar(partes.join("\n\n"), MAX_CHARS_MENSAJE);
}

/** El JSON del revisor, validado. Lanza si no trae un veredicto válido. */
export function leerValoracion(raw: unknown): Valoracion {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  const veredicto = o?.veredicto;
  if (typeof veredicto !== "string" || !(VEREDICTOS as readonly string[]).includes(veredicto)) {
    throw new Error(`El revisor no devolvió un veredicto válido: ${JSON.stringify(raw)?.slice(0, 200)}`);
  }
  const tipo = typeof o?.tipo_fallo === "string" && (TIPOS_FALLO as readonly string[]).includes(o.tipo_fallo)
    ? (o.tipo_fallo as TipoFallo)
    : veredicto === "correcta" ? "ninguno" : "otro";
  const conf = typeof o?.confianza === "number" && Number.isFinite(o.confianza) ? Math.min(1, Math.max(0, o.confianza)) : null;
  const correcta = veredicto === "correcta";
  return {
    veredicto: veredicto as VeredictoIa,
    tipo_fallo: correcta ? "ninguno" : tipo === "ninguno" ? "otro" : tipo,
    motivo: textoCorto(o?.motivo, 2_000),
    respuesta_correcta: correcta ? null : textoCorto(o?.respuesta_correcta, 4_000),
    confianza: conf === null ? null : Math.round(conf * 100) / 100,
    datos_cambiados: o?.datos_cambiados === true,
  };
}

// ─── Fila de chat_ia_revisiones ──────────────────────────────────────────────

/** Día de Madrid (AAAA-MM-DD) de un instante. */
export function diaMadrid(iso: string | Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit" })
    .format(typeof iso === "string" ? new Date(iso) : iso);
}

export function filaRevision(p: Pendiente, v: Valoracion, senales: Senales, modelo: string | null, diaPedido: string) {
  const traza = trazaDeAdjuntos(p.adjuntos);
  return {
    mensaje_id: p.mensaje_id,
    pregunta_id: p.pregunta_id,
    conversacion_id: p.conversacion_id,
    dia: p.respondido_en ? diaMadrid(p.respondido_en) : diaPedido,
    preguntado_en: p.preguntado_en,
    pregunta: (p.pregunta ?? "").slice(0, 16_000),
    respuesta: (p.respuesta ?? "").slice(0, 40_000),
    herramientas: traza.herramientas.map((h) => ({ nombre: h.nombre, argumentos: h.argumentos, ...(h.error ? { error: h.error } : {}) })),
    veredicto: v.veredicto,
    tipo_fallo: v.tipo_fallo,
    motivo: v.motivo,
    respuesta_correcta: v.respuesta_correcta,
    confianza: v.confianza,
    senales: { ...senales, ...(v.datos_cambiados ? { datos_cambiados: true } : {}), ...(traza.modelo ? { modelo_chat: traza.modelo } : {}) },
    modelo_revisor: modelo,
  };
}

/** Respuesta que no se ha podido revisar dos veces seguidas: se apunta para que no bloquee el día. */
export function valoracionNoRevisable(error: string): Valoracion {
  return { veredicto: "sin_valorar", tipo_fallo: null, motivo: `No se pudo revisar: ${error.slice(0, 300)}`, respuesta_correcta: null, confianza: null };
}
