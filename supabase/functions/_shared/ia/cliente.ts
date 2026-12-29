// ============================================================================
//  IA · cliente común OpenAI / Claude (fase 1: 12/12/2026 · fase 2: 17/12/2026)
// ----------------------------------------------------------------------------
//  generarJson / generarTexto / conversarConHerramientas deciden el proveedor
//  con el interruptor de la función (IA_PROVEEDOR_<FUNCION>, ver config.ts):
//
//    · openai (por defecto): se ejecuta `openai()`, que es el código de
//      siempre de la función, sin tocar. Ni se crea el cliente de Anthropic.
//    · anthropic: Claude con el SDK oficial. Modelo y esfuerzo por función
//      (modeloDeFuncion / esfuerzoDeFuncion: secretos IA_MODELO_<FUNCION> e
//      IA_ESFUERZO_<FUNCION>, o la tabla de config.ts; lo no listado, Haiku
//      5.5 con effort "low"). En JSON, `output_config.format` con el esquema.
//      Sin temperature, top_p ni thinking (los modelos 5.5 piensan en modo
//      adaptativo y rechazan disabled/budget_tokens), sin prefill y con
//      tool_choice "auto" (Opus/Sonnet 5.5 rechazan "any"/"tool").
//
//  Fase 2:
//    · Mensajes multimodales: `content` puede ser texto o bloques
//      (bloqueTexto, bloqueImagen, bloquePdf). mensajesDesdeOpenAI convierte un
//      historial de Chat Completions/Responses (image_url, data URLs, PDF en
//      `file`) a bloques de Claude.
//    · busquedaWeb: herramienta de servidor web_search_20260318. Con búsqueda
//      NO se manda `output_config.format` (las respuestas con búsqueda llevan
//      citas y las salidas estructuradas son incompatibles con ellas): el JSON
//      se saca del texto con extraerJson. Las búsquedas se registran en ia_uso
//      como el pseudo-modelo «anthropic-web-search» (1.000 tokens = 1 búsqueda,
//      a 10 $/M → 0,01 $), igual que «openai-web-search-call».
//    · conversarConHerramientas: bucle manual de herramientas del cliente
//      (sin Tool Runner). Se guarda siempre `response.content` entero en el
//      historial, razonamiento incluido.
//    · Caché de prompt: el sistema largo (≥ 2.000 caracteres, o cacheSistema)
//      va con cache_control ephemeral; en las conversaciones, además, caché
//      automática de nivel superior para el historial que crece.
//    · ia_uso lleva el modelo elegido para la función, no la constante Haiku.
//    · `fuentes` en las respuestas: URLs consultadas (resultados de
//      web_search_tool_result y citas web_search_result_location), únicas y en
//      orden; [] sin búsqueda.
//
//  Vuelta a OpenAI (se repite la petición con `openai()` y queda un
//  console.warn «[ia] … se repite con OpenAI»; la fila de Claude en ia_uso
//  queda con estado «error»):
//    · stop_reason "refusal" (no se usan los respaldos del lado del servidor);
//    · error 429 o 5xx cuando el SDK ya ha agotado sus reintentos;
//    · error 400 por el esquema de la salida estructurada (gramática demasiado
//      compleja, tipo no admitido…) o por una imagen que Claude no admite
//      (revisión del 17/12/2026: antes solo lo hacía el OCR);
//    · una imagen por URL .heic/.heif (Claude no las lee): ni se llama a Claude;
//    · interruptor en anthropic pero sin clave de Anthropic.
//
//  Tiempos (revisión del 17/12/2026): el timeout del SDK es POR INTENTO y el
//  SDK reintenta también los timeouts, así que el peor caso es timeout ×
//  (reintentos + 1) y por cada continuación de búsqueda. `plazoMs`/`limite`
//  acotan el total de la llamada: cada petición sale con el timeout que quepa
//  en lo que queda, y sin margen se corta con Error. Funciones con sus propios
//  topes: LIMITES_POR_FUNCION (OCR, Parker y vinos: sin reintentos). Con
//  max_tokens alto (> UMBRAL_STREAMING) se pide en streaming
//  (messages.stream().finalMessage()): el SDK desaconseja peticiones largas sin
//  streaming; el tope de tiempo total lo pone una señal de aborto.
//  En conversarConHerramientas, SOLO si falla la primera llamada: después ya
//  se han ejecutado herramientas y repetir con OpenAI duplicaría sus efectos,
//  así que se lanza Error.
//  Cualquier otro fallo (400, 401, max_tokens, JSON roto, sin respuesta) se
//  lanza como Error y lo trata la función igual que un fallo de OpenAI.
//
//  El consumo de Claude se registra en ia_uso con proveedor "anthropic": en el
//  acumulador que pase la función (registro.acumulador / acumuladorBusquedas, y
//  lo vuelca ella en su finally; créalo con acumuladorClaude) o, si no pasa
//  ninguno, aquí mismo.
// ============================================================================

import Anthropic from "npm:@anthropic-ai/sdk@1.20.0";
import { AcumuladorUso, type OperacionIa, type OpcionesRegistro, registrarUso, type UsageBruto } from "../registrar-uso-ia.ts";
import {
  claveAnthropic,
  type EsfuerzoIa,
  esfuerzoDeFuncion,
  envDeDeno,
  type LectorEnv,
  MODELO_CLAUDE,
  MODELO_HAIKU,
  MODELO_OPUS,
  MODELO_SONNET,
  type ModeloClaude,
  MODELOS_CLAUDE,
  modeloDeFuncion,
  proveedorDeFuncion,
  variableProveedor,
} from "./config.ts";
import { type EsquemaJson, esquemaParaClaude, extraerJson, formatoClaude } from "./esquema.ts";

export { esfuerzoDeFuncion, MODELO_CLAUDE, MODELO_HAIKU, MODELO_OPUS, MODELO_SONNET, MODELOS_CLAUDE, modeloDeFuncion };
export type { EsfuerzoIa, ModeloClaude };

/** Pseudo-modelo de ia_uso para las búsquedas web de Claude (ver ia_precios). */
export const MODELO_BUSQUEDA_WEB_CLAUDE = "anthropic-web-search";
/** «Tokens» ficticios por búsqueda: 1.000 a 10 $/M = 0,01 $ (10 $ / 1.000 búsquedas). */
export const TOKENS_POR_BUSQUEDA_WEB = 1000;
/** A partir de este tamaño el sistema va con cache_control (≈ 512 tokens, el mínimo cacheable). */
export const UMBRAL_CACHE_SISTEMA = 2000;
/** Continuaciones máximas tras `pause_turn` (búsqueda web larga). */
const MAX_PAUSAS = 4;

// ─── Mensajes y bloques ─────────────────────────────────────────────────────

export type BloqueIa = Anthropic.TextBlockParam | Anthropic.ImageBlockParam | Anthropic.DocumentBlockParam;

export interface MensajeIa {
  role: "user" | "assistant";
  /** Texto, o bloques de texto/imagen/PDF (bloqueTexto, bloqueImagen, bloquePdf). */
  content: string | BloqueIa[];
}

export function bloqueTexto(texto: string): Anthropic.TextBlockParam {
  return { type: "text", text: texto };
}

type MediaImagen = Anthropic.Base64ImageSource["media_type"];
const MEDIA_IMAGEN: Readonly<Record<string, MediaImagen>> = {
  "image/jpeg": "image/jpeg",
  "image/jpg": "image/jpeg",
  "image/pjpeg": "image/jpeg",
  "image/png": "image/png",
  "image/gif": "image/gif",
  "image/webp": "image/webp",
};

/** «data:image/png;base64,AAAA» → { mediaType, base64 }. null si no es una data URL en base64. */
export function leerDataUrl(url: string): { mediaType: string; base64: string } | null {
  const m = /^data:([^;,]*)((?:;[^;,]*)*),/i.exec(url.trim());
  if (!m || !/;base64/i.test(m[2])) return null;
  return { mediaType: m[1].trim().toLowerCase(), base64: url.trim().slice(m[0].length).replace(/\s+/g, "") };
}

const esHttp = (url: string) => /^https?:\/\//i.test(url.trim());

/**
 * Bloque de imagen. `base64` puede venir ya como data URL. `url` puede ser
 * http(s) o una data URL. Solo JPEG, PNG, GIF y WebP (lo demás lanza).
 */
export function bloqueImagen(origen: { base64: string; mediaType?: string } | { url: string }): Anthropic.ImageBlockParam {
  if ("url" in origen) {
    const datos = leerDataUrl(origen.url);
    if (datos) return bloqueImagen(datos);
    if (!esHttp(origen.url)) throw new Error("Imagen para Claude: la URL debe ser http(s) o una data URL en base64");
    return { type: "image", source: { type: "url", url: origen.url.trim() } };
  }
  const embebido = leerDataUrl(origen.base64);
  const base64 = embebido ? embebido.base64 : origen.base64.replace(/\s+/g, "");
  const tipo = (origen.mediaType || embebido?.mediaType || "").trim().toLowerCase();
  const media = MEDIA_IMAGEN[tipo];
  if (!media) throw new Error(`Claude no admite imágenes «${tipo || "sin tipo"}» (solo JPEG, PNG, GIF o WebP)`);
  return { type: "image", source: { type: "base64", media_type: media, data: base64 } };
}

/** Bloque de documento PDF. `base64` puede venir ya como data URL; `url`, http(s) o data URL. */
export function bloquePdf(origen: { base64: string } | { url: string }): Anthropic.DocumentBlockParam {
  if ("url" in origen) {
    const datos = leerDataUrl(origen.url);
    if (datos) return bloquePdf({ base64: origen.url });
    if (!esHttp(origen.url)) throw new Error("PDF para Claude: la URL debe ser http(s) o una data URL en base64");
    return { type: "document", source: { type: "url", url: origen.url.trim() } };
  }
  const embebido = leerDataUrl(origen.base64);
  if (embebido && embebido.mediaType && embebido.mediaType !== "application/pdf") {
    throw new Error(`PDF para Claude: la data URL es «${embebido.mediaType}», no application/pdf`);
  }
  const base64 = embebido ? embebido.base64 : origen.base64.replace(/\s+/g, "");
  return { type: "document", source: { type: "base64", media_type: "application/pdf", data: base64 } };
}

/** Imagen o PDF según el tipo de una data URL (o una URL http, que se toma como imagen). */
function bloqueDesdeUrl(url: string): BloqueIa {
  const datos = leerDataUrl(url);
  if (datos?.mediaType === "application/pdf") return bloquePdf({ base64: url });
  return bloqueImagen({ url });
}

/** Parte de un `content` de OpenAI (Chat Completions o Responses). */
export interface ParteOpenAI {
  type: string;
  text?: string;
  image_url?: string | { url?: string; detail?: string };
  /** Chat Completions: { type: "file", file: { file_data: "data:application/pdf;base64,…" } }. */
  file?: { file_data?: string; filename?: string };
  /** Responses: { type: "input_file", file_data, filename }. */
  file_data?: string;
  filename?: string;
}

export interface MensajeOpenAI {
  role: string;
  content?: string | ReadonlyArray<ParteOpenAI> | null;
}

/** Convierte el `content` en partes de OpenAI a bloques de Claude (lanza ante partes desconocidas). */
export function bloquesDesdeOpenAI(partes: ReadonlyArray<ParteOpenAI>): BloqueIa[] {
  const bloques: BloqueIa[] = [];
  for (const parte of partes) {
    switch (parte?.type) {
      case "text":
      case "input_text":
      case "output_text":
        if (parte.text && parte.text.length > 0) bloques.push(bloqueTexto(parte.text));
        break;
      case "image_url":
      case "input_image": {
        const url = typeof parte.image_url === "string" ? parte.image_url : parte.image_url?.url;
        if (!url) throw new Error(`Parte ${parte.type} sin URL`);
        bloques.push(bloqueDesdeUrl(url));
        break;
      }
      case "file":
      case "input_file": {
        const datos = parte.file?.file_data ?? parte.file_data;
        if (!datos) throw new Error(`Parte ${parte.type} sin file_data`);
        bloques.push(bloqueDesdeUrl(datos.startsWith("data:") ? datos : `data:application/pdf;base64,${datos}`));
        break;
      }
      default:
        throw new Error(`Parte de mensaje de OpenAI no admitida para Claude: ${parte?.type}`);
    }
  }
  return bloques;
}

const textoPlano = (c: MensajeOpenAI["content"]): string =>
  typeof c === "string" ? c : Array.isArray(c) ? c.map((p) => (typeof p?.text === "string" ? p.text : "")).join("\n") : "";

/**
 * Historial de OpenAI → { sistema, mensajes } de Claude. Los `system`/`developer`
 * se juntan en el sistema; el contenido en partes pasa a bloques (imágenes por
 * URL o data URL, PDF en data URL → documento). Se saltan los mensajes vacíos
 * y los de rol `tool` (las conversaciones con herramientas van por
 * conversarConHerramientas, no se traducen historiales de tool_calls).
 */
export function mensajesDesdeOpenAI(mensajes: ReadonlyArray<MensajeOpenAI>): { sistema: string; mensajes: MensajeIa[] } {
  const sistema: string[] = [];
  const resto: MensajeIa[] = [];
  for (const m of mensajes) {
    if (m.role === "system" || m.role === "developer") {
      const t = textoPlano(m.content);
      if (t) sistema.push(t);
      continue;
    }
    if (m.role !== "user" && m.role !== "assistant") continue;
    const role = m.role;
    if (typeof m.content === "string") {
      if (m.content.length > 0) resto.push({ role, content: m.content });
    } else if (Array.isArray(m.content)) {
      const bloques = bloquesDesdeOpenAI(m.content);
      if (bloques.length > 0) resto.push({ role, content: bloques });
    }
  }
  return { sistema: sistema.join("\n\n"), mensajes: resto };
}

/**
 * mensajesDesdeOpenAI, o null (con aviso) si algo no se puede mandar a Claude
 * (imagen HEIC/HEIF u otro formato en data URL, parte desconocida): quien
 * llama usa entonces OpenAI para esa petición.
 */
export function convertirParaClaude(
  mensajes: ReadonlyArray<MensajeOpenAI>,
  avisar: (m: string) => void = (m) => console.warn(m),
): { sistema: string; mensajes: MensajeIa[] } | null {
  try {
    return mensajesDesdeOpenAI(mensajes);
  } catch (e) {
    avisar(`[ia] ${(e as Error)?.message ?? e}; esta petición va por OpenAI`);
    return null;
  }
}

/** Separa los mensajes `system` de un historial estilo OpenAI con texto (fase 1; para partes, mensajesDesdeOpenAI). */
export function separarSistema(
  mensajes: ReadonlyArray<{ role: string; content: string }>,
): { sistema: string; mensajes: MensajeIa[] } {
  const sistema = mensajes.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  const resto = mensajes
    .filter((m) => m.role !== "system")
    .map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: m.content }) as MensajeIa);
  return { sistema, mensajes: resto };
}

// ─── Peticiones ─────────────────────────────────────────────────────────────

/** Lo que devuelve Claude, para que la función lo convierta a su forma de siempre. */
export interface RespuestaClaude {
  /** Texto de la respuesta (los bloques `text`, sin los de razonamiento; con búsqueda, el de después de buscar). */
  texto: string;
  /** JSON ya parseado (solo en generarJson). */
  datos: unknown;
  /** Modelo que respondió (res.model). */
  modelo: string;
  proveedor: "anthropic";
  /** Búsquedas web hechas (usage.server_tool_use.web_search_requests). */
  busquedasWeb: number;
  /**
   * URLs consultadas en la búsqueda web, únicas y en orden: las de los
   * resultados (`web_search_tool_result` → `web_search_result.url`) y las de
   * las citas de los bloques de texto (`web_search_result_location.url`).
   * [] si no hubo búsqueda.
   */
  fuentes: string[];
}

export interface DependenciasIa {
  env?: LectorEnv;
  /** fetch del SDK de Anthropic (tests). */
  fetch?: typeof fetch;
  registrar?: (uso: AcumuladorUso, opciones: OpcionesRegistro) => Promise<void>;
  /** Reintentos del SDK ante 408/409/429/5xx y timeouts (LIMITES_POR_FUNCION, o 2). */
  maxReintentos?: number;
  /** Timeout de CADA intento (LIMITES_POR_FUNCION, o 60 s con Haiku y 120 s con Sonnet/Opus). */
  timeoutMs?: number;
  /** Tope de tiempo de toda la llamada (todas sus peticiones), desde que empieza. */
  plazoMs?: number;
  /** Hora límite absoluta (Date.now()) para toda la llamada; se combina con plazoMs. */
  limite?: number;
  avisar?: (mensaje: string) => void;
}

/** Topes de tiempo de Claude de una función (ver DependenciasIa). */
export interface LimitesClaude {
  timeoutMs: number;
  maxReintentos: number;
  plazoMs?: number;
}

/**
 * Topes por función para que el peor caso quepa en los 150 s del worker
 * (~140 s con margen). Lo que una llamada pase en `deps` manda.
 *   · OCR: un solo intento largo (el modelo lee el documento entero; un
 *     429/5xx vuelve a OpenAI, que espera como mucho 8 s por reintento).
 *     procesar-factura/ia.ts reparte además un límite común entre las etapas.
 *   · Parker y vinos: sin reintentos (cada función pone sus timeouts).
 */
export const LIMITES_POR_FUNCION: Readonly<Record<string, LimitesClaude>> = {
  "procesar-factura": { timeoutMs: 110_000, maxReintentos: 0, plazoMs: 130_000 },
  "ocr-trabajo": { timeoutMs: 110_000, maxReintentos: 0, plazoMs: 130_000 },
  "importar-factura-historica": { timeoutMs: 110_000, maxReintentos: 0, plazoMs: 130_000 },
  "buscar-puntuacion-parker": { timeoutMs: 90_000, maxReintentos: 0, plazoMs: 130_000 },
  "extraer-vino-foto": { timeoutMs: 45_000, maxReintentos: 0, plazoMs: 45_000 },
  // Revisión de avisos de madrugada: un intento por documento; si no llega, el caso vuelve a la cola.
  "revisar-avisos": { timeoutMs: 95_000, maxReintentos: 0, plazoMs: 100_000 },
};

/** Topes de la función: LIMITES_POR_FUNCION o, si no está, 60 s (Haiku) / 120 s y 2 reintentos. */
export function limitesDeFuncion(funcion: string, modelo: string): LimitesClaude {
  return LIMITES_POR_FUNCION[funcion.trim().toLowerCase()] ??
    { timeoutMs: modelo === MODELO_HAIKU ? 60_000 : 120_000, maxReintentos: 2 };
}

/** Por encima de este max_tokens la petición va en streaming (finalMessage). */
export const UMBRAL_STREAMING = 16_000;
/** Por debajo de este margen ya no se lanza otra petición a Claude. */
const MARGEN_MINIMO_MS = 3_000;

export interface BusquedaWebIa {
  /** Tope de búsquedas en la petición (max_uses). */
  maxUsos?: number;
  /** Solo estos dominios (allowed_domains). */
  dominios?: string[];
  /** País aproximado del usuario, ISO de 2 letras (user_location.country), p. ej. "ES". */
  pais?: string;
}

export interface PeticionIa<T> {
  /** Nombre de la Edge Function: decide el interruptor, la clave, el modelo y el esfuerzo. */
  funcion: string;
  sistema: string;
  /** Turnos de usuario/asistente; el último debe ser del usuario. */
  mensajes: MensajeIa[];
  /** Tope de salida de Claude (incluye su razonamiento). 4096 con Haiku y 16000 con Sonnet/Opus por defecto. */
  maxTokens?: number;
  /** Búsqueda web del lado de Anthropic (web_search_20260318). */
  busquedaWeb?: BusquedaWebIa;
  /** Marca el sistema con cache_control. Por defecto, si mide ≥ UMBRAL_CACHE_SISTEMA caracteres. */
  cacheSistema?: boolean;
  /** Ruta OpenAI: el código de siempre de la función. */
  openai: () => Promise<T>;
  /** Convierte la respuesta de Claude a lo mismo que devuelve `openai`. */
  desdeClaude: (r: RespuestaClaude) => T;
  registro?: {
    disparador?: string | null;
    cliente?: OpcionesRegistro["cliente"];
    /** Operación del acumulador propio ("chat" por defecto; "vision" para OCR/fotos). */
    operacion?: OperacionIa;
    /** Acumulador de Claude que registra la propia función (si no, se registra aquí). Ver acumuladorClaude. */
    acumulador?: AcumuladorUso;
    /** Acumulador de las búsquedas web (modelo MODELO_BUSQUEDA_WEB_CLAUDE). Si no, se registra aquí si hubo alguna. */
    acumuladorBusquedas?: AcumuladorUso;
  };
  deps?: DependenciasIa;
}

/** Acumulador de ia_uso con el modelo de Claude que toca a la función (para registro.acumulador). */
export function acumuladorClaude(funcion: string, operacion: OperacionIa = "chat", env: LectorEnv = envDeDeno): AcumuladorUso {
  return new AcumuladorUso(funcion, modeloDeFuncion(funcion, env), operacion, "anthropic");
}

/** Acumulador de ia_uso para las búsquedas web de Claude (para registro.acumuladorBusquedas). */
export function acumuladorBusquedasClaude(funcion: string): AcumuladorUso {
  return new AcumuladorUso(funcion, MODELO_BUSQUEDA_WEB_CLAUDE, "otro", "anthropic");
}

/** La petición a Claude no sale y hay que repetirla con OpenAI. */
class CambioAOpenAI extends Error {}

interface ContextoClaude {
  cliente: Anthropic;
  modelo: ModeloClaude;
  esfuerzo: EsfuerzoIa;
  uso: AcumuladorUso;
  usoBusquedas: AcumuladorUso;
  /** Timeout por intento. */
  timeoutMs: number;
  /** Hora límite de toda la llamada (Infinity si no hay). */
  limite: number;
}

/** `e instanceof Anthropic[nombre]`, sin romper si el SDK (o un doble de pruebas) no trae esa clase. */
export function esErrorDelSdk(e: unknown, nombre: string): boolean {
  // deno-lint-ignore no-explicit-any
  const clase = (Anthropic as any)?.[nombre]; // eslint-disable-line @typescript-eslint/no-explicit-any
  return typeof clase === "function" && e instanceof clase;
}

/** Timeout del SDK o aborto por el plazo de la llamada. */
export function esTimeoutDeClaude(e: unknown): boolean {
  return esErrorDelSdk(e, "APIConnectionTimeoutError") || esErrorDelSdk(e, "APIUserAbortError") ||
    (e as Error)?.name === "TimeoutError";
}

/** 400 de Claude por el esquema de la salida estructurada (o de una herramienta strict). */
export function esErrorDeEsquema(status: number, mensaje: string): boolean {
  return status === 400 && /schema|grammar|json_schema|output_config|format|complex/i.test(mensaje);
}

/** 400 de Claude por una imagen que no admite (formato, tamaño, URL que no se puede leer). */
export function esErrorDeImagen(status: number, mensaje: string): boolean {
  return status === 400 && /image|media[_ ]type|heic|heif|unsupported.*(file|format)|could not (process|fetch|download)/i.test(mensaje);
}

const EXTENSION_HEIC = /\.(heic|heif)(?:$|[?#])/i;

/** ¿Algún mensaje lleva una imagen por URL .heic/.heif? (Claude no las admite). */
export function hayImagenHeic(mensajes: ReadonlyArray<MensajeIa>): boolean {
  for (const m of mensajes) {
    if (!Array.isArray(m.content)) continue;
    for (const b of m.content) {
      if (b?.type !== "image") continue;
      const src = b.source as { type?: string; url?: string };
      if (src?.type === "url" && typeof src.url === "string" && EXTENSION_HEIC.test(src.url.trim())) return true;
    }
  }
  return false;
}

export function generarJson<T>(p: PeticionIa<T> & { esquema?: EsquemaJson }): Promise<T> {
  return conClaude(p, (ctx) => generar(ctx, p, p.esquema ?? null, true));
}

export function generarTexto<T>(p: PeticionIa<T>): Promise<T> {
  return conClaude(p, (ctx) => generar(ctx, p, null, false));
}

/**
 * Decide el proveedor, prepara el cliente y los acumuladores, ejecuta `cuerpo`
 * y, si Claude no sale (CambioAOpenAI), repite con `openai()`.
 */
async function conClaude<T, R>(p: PeticionIa<T>, cuerpo: (ctx: ContextoClaude) => Promise<R>): Promise<T> {
  const deps = p.deps ?? {};
  const env = deps.env ?? envDeDeno;
  if (proveedorDeFuncion(p.funcion, env) !== "anthropic") return p.openai();

  const avisar = deps.avisar ?? ((m: string) => console.warn(m));
  const clave = claveAnthropic(p.funcion, env);
  if (!clave) {
    avisar(`[ia] ${p.funcion}: ${variableProveedor(p.funcion)}=anthropic pero no hay ANTHROPIC_API_KEY; se usa OpenAI`);
    return p.openai();
  }

  if (hayImagenHeic(p.mensajes ?? [])) {
    avisar(`[ia] ${p.funcion}: imagen HEIC/HEIF por URL, que Claude no admite; se usa OpenAI`);
    return p.openai();
  }

  let resultado: R;
  try {
    resultado = await ejecutarClaude(p, clave, env, deps, cuerpo);
  } catch (e) {
    if (e instanceof CambioAOpenAI) {
      avisar(`[ia] ${p.funcion}: Claude ${e.message}; se repite con OpenAI`);
      return p.openai();
    }
    throw e;
  }
  return resultado as unknown as T;
}

async function ejecutarClaude<T, R>(
  p: PeticionIa<T>,
  clave: string,
  env: LectorEnv,
  deps: DependenciasIa,
  cuerpo: (ctx: ContextoClaude) => Promise<R>,
): Promise<R> {
  const modelo = modeloDeFuncion(p.funcion, env);
  const esfuerzo = esfuerzoDeFuncion(p.funcion, env, modelo);
  const usoPropio = !p.registro?.acumulador;
  const busquedasPropias = !p.registro?.acumuladorBusquedas;
  const uso = p.registro?.acumulador ?? new AcumuladorUso(p.funcion, modelo, p.registro?.operacion ?? "chat", "anthropic");
  const usoBusquedas = p.registro?.acumuladorBusquedas ?? acumuladorBusquedasClaude(p.funcion);
  const t0 = Date.now();
  const topes = limitesDeFuncion(p.funcion, modelo);
  const timeoutMs = deps.timeoutMs ?? topes.timeoutMs;
  const plazoMs = deps.plazoMs ?? topes.plazoMs;
  const limite = Math.min(deps.limite ?? Infinity, plazoMs ? t0 + plazoMs : Infinity);
  try {
    const cliente = new Anthropic({
      apiKey: clave,
      maxRetries: deps.maxReintentos ?? topes.maxReintentos,
      timeout: timeoutMs,
      ...(deps.fetch ? { fetch: deps.fetch } : {}),
    });
    return await cuerpo({ cliente, modelo, esfuerzo, uso, usoBusquedas, timeoutMs, limite });
  } catch (e) {
    uso.marcarError();
    throw e;
  } finally {
    const registrar = deps.registrar ?? registrarUso;
    const opciones = {
      disparador: p.registro?.disparador ?? null,
      duracionMs: Date.now() - t0,
      cliente: p.registro?.cliente ?? null,
    };
    if (usoPropio) await registrar(uso, opciones);
    if (busquedasPropias && !usoBusquedas.vacio) await registrar(usoBusquedas, opciones);
  }
}

const entero = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);

/**
 * Una llamada a Claude: suma el consumo y traduce los errores. Con max_tokens
 * alto, en streaming (finalMessage). El timeout de la petición es el menor
 * entre el del intento y lo que queda de plazo.
 */
async function pedir(ctx: ContextoClaude, params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message> {
  const queda = ctx.limite - Date.now();
  if (queda < MARGEN_MINIMO_MS) {
    throw new Error("Claude no respondió a tiempo: se agotó el plazo de la función antes de otra petición");
  }
  const timeout = Math.max(1, Math.min(ctx.timeoutMs, queda));
  const enStreaming = params.max_tokens > UMBRAL_STREAMING;
  let res: Anthropic.Message;
  try {
    res = enStreaming
      // En streaming el timeout del SDK solo cubre hasta las cabeceras: la señal acota el total.
      ? await ctx.cliente.messages.stream(params, { timeout, signal: AbortSignal.timeout(timeout) }).finalMessage()
      : await ctx.cliente.messages.create(params, { timeout });
  } catch (e) {
    // La llamada se ha intentado: cuenta aunque no traiga usage (y queda en ia_uso con estado «error»).
    ctx.uso.sumar(null);
    if (e instanceof Anthropic.APIError && typeof e.status === "number") {
      const status: number = e.status;
      const mensaje: string = e.message;
      if (status === 429 || status >= 500) throw new CambioAOpenAI(`respondió ${status} tras los reintentos`);
      const conEsquema = !!params.output_config?.format ||
        ((params.tools ?? []) as ReadonlyArray<{ strict?: boolean }>).some((t) => t.strict === true);
      if (conEsquema && esErrorDeEsquema(status, mensaje)) {
        throw new CambioAOpenAI(`no admite el esquema (${mensaje.slice(0, 200)})`);
      }
      if (esErrorDeImagen(status, mensaje)) throw new CambioAOpenAI(`no admite la imagen (${mensaje.slice(0, 200)})`);
      throw new Error(`Claude ${status}: ${mensaje}`.slice(0, 400));
    }
    if (esTimeoutDeClaude(e)) {
      throw new Error(`Claude no respondió a tiempo (timeout de ${Math.round(timeout / 1000)} s)`);
    }
    throw new Error(`Claude no respondió: ${(e as Error)?.message ?? e}`.slice(0, 400));
  }
  ctx.uso.sumar(res.usage as unknown as UsageBruto);
  const busquedas = entero(res.usage?.server_tool_use?.web_search_requests);
  if (busquedas > 0) {
    ctx.usoBusquedas.sumar({ input_tokens: busquedas * TOKENS_POR_BUSQUEDA_WEB, output_tokens: 0 });
    ctx.usoBusquedas.llamadas += busquedas - 1; // sumar() ya contó una
  }
  return res;
}

function sistemaParam(p: { sistema: string; cacheSistema?: boolean }): string | Anthropic.TextBlockParam[] {
  const cache = p.cacheSistema ?? p.sistema.length >= UMBRAL_CACHE_SISTEMA;
  if (!cache || !p.sistema) return p.sistema;
  return [{ type: "text", text: p.sistema, cache_control: { type: "ephemeral" } }];
}

function herramientaBusqueda(b: BusquedaWebIa): Anthropic.WebSearchTool20260318 {
  return {
    type: "web_search_20260318",
    name: "web_search",
    ...(b.maxUsos ? { max_uses: b.maxUsos } : {}),
    ...(b.dominios?.length ? { allowed_domains: b.dominios } : {}),
    ...(b.pais ? { user_location: { type: "approximate" as const, country: b.pais } } : {}),
  };
}

/**
 * Añade a `fuentes` (sin repetir, en orden) las URLs de los resultados de
 * búsqueda web y de las citas de los bloques de texto de `content`.
 */
export function anadirFuentes(fuentes: string[], content: ReadonlyArray<Anthropic.ContentBlock>): string[] {
  const anadir = (url: unknown) => {
    if (typeof url !== "string") return;
    const u = url.trim();
    if (u && !fuentes.includes(u)) fuentes.push(u);
  };
  for (const b of content ?? []) {
    if (b?.type === "web_search_tool_result") {
      // Si la búsqueda falla, content es un objeto de error, no una lista.
      if (Array.isArray(b.content)) for (const r of b.content) if (r?.type === "web_search_result") anadir(r.url);
    } else if (b?.type === "text" && Array.isArray(b.citations)) {
      for (const c of b.citations) if (c?.type === "web_search_result_location") anadir(c.url);
    }
  }
  return fuentes;
}

/** URLs consultadas en `content` (ver anadirFuentes). */
export function fuentesDe(content: ReadonlyArray<Anthropic.ContentBlock>): string[] {
  return anadirFuentes([], content);
}

const maxTokensPorDefecto = (modelo: ModeloClaude) => (modelo === MODELO_HAIKU ? 4096 : 16000);

/** Texto de la respuesta. Con búsqueda, solo el de después del último bloque de búsqueda (si lo hay). */
function textoDe(content: Anthropic.ContentBlock[], trasBusqueda: boolean): string {
  let desde = 0;
  if (trasBusqueda) {
    content.forEach((b, i) => {
      if (b.type === "server_tool_use" || b.type === "web_search_tool_result") desde = i + 1;
    });
  }
  const unir = (bloques: Anthropic.ContentBlock[]) =>
    bloques.filter((b): b is Anthropic.TextBlock => b.type === "text").map((b) => b.text).join("");
  const final = unir(content.slice(desde));
  return final.trim() ? final : unir(content);
}

/** refusal → OpenAI (o Error si ya no se puede repetir); max_tokens → Error. Siempre antes de leer content. */
function comprobarFin(res: Anthropic.Message, sePuedeRepetir: boolean): void {
  if (res.stop_reason === "refusal") {
    const categoria = res.stop_details?.category;
    const motivo = `rechazó la petición (refusal${categoria ? `: ${categoria}` : ""})`;
    if (sePuedeRepetir) throw new CambioAOpenAI(motivo);
    throw new Error(`Claude ${motivo} a mitad de la conversación; no se repite con OpenAI`);
  }
  if (res.stop_reason === "max_tokens") {
    throw new Error("Claude cortó la respuesta por el tope de tokens (max_tokens)");
  }
}

async function generar<T>(ctx: ContextoClaude, p: PeticionIa<T>, esquema: EsquemaJson | null, json: boolean): Promise<T> {
  const busqueda = !!p.busquedaWeb;
  const historial: Anthropic.MessageParam[] = [...p.mensajes];
  let res: Anthropic.Message;
  let pausas = 0;
  const fuentes: string[] = [];
  for (;;) {
    res = await pedir(ctx, {
      model: ctx.modelo,
      max_tokens: p.maxTokens ?? maxTokensPorDefecto(ctx.modelo),
      system: sistemaParam(p),
      messages: historial,
      output_config: {
        effort: ctx.esfuerzo,
        // Con búsqueda web no hay salida estructurada (citas): el JSON sale del texto.
        ...(esquema && !busqueda ? { format: formatoClaude(esquema) } : {}),
      },
      ...(p.busquedaWeb ? { tools: [herramientaBusqueda(p.busquedaWeb)] } : {}),
    });
    anadirFuentes(fuentes, res.content);
    if (res.stop_reason !== "pause_turn") break;
    if (++pausas > MAX_PAUSAS) throw new Error("Claude no terminó la búsqueda web (pause_turn repetido)");
    // Se continúa con la respuesta tal cual, sin mensaje de usuario extra.
    historial.push({ role: "assistant", content: res.content });
  }

  comprobarFin(res, true);
  const texto = textoDe(res.content, busqueda);
  if (!texto.trim()) throw new Error("Claude devolvió una respuesta vacía");

  return p.desdeClaude({
    texto,
    datos: json ? extraerJson(texto) : null,
    modelo: res.model || ctx.modelo,
    proveedor: "anthropic",
    busquedasWeb: ctx.usoBusquedas.vacio ? 0 : ctx.usoBusquedas.llamadas,
    fuentes,
  });
}

// ─── Conversación con herramientas ──────────────────────────────────────────

export interface HerramientaIa {
  nombre: string;
  descripcion: string;
  /** JSON Schema de la entrada (type "object"). */
  esquema: EsquemaJson;
  /** strict: true (el esquema se normaliza con esquemaParaClaude: todo obligatorio y cerrado). */
  estricta?: boolean;
}

export interface LlamadaHerramienta {
  nombre: string;
  entrada: unknown;
  /** Lo que devolvió `ejecutar` (null si lanzó). */
  resultado: unknown;
  /** Mensaje del error si `ejecutar` lanzó (se devolvió a Claude con is_error). */
  error?: string;
}

export interface RespuestaConversacion {
  /** Texto final de Claude. */
  texto: string;
  /** Herramientas ejecutadas, en orden. */
  llamadas: LlamadaHerramienta[];
  modelo: string;
  proveedor: "anthropic";
  /** Llamadas a la API hechas. */
  vueltas: number;
  busquedasWeb: number;
  /** URLs consultadas en la búsqueda web en toda la conversación (ver RespuestaClaude.fuentes). */
  fuentes: string[];
}

export interface PeticionConversacion<T> extends Omit<PeticionIa<T>, "desdeClaude"> {
  herramientas: HerramientaIa[];
  /** Ejecuta una herramienta. El resultado se manda como JSON (un string, tal cual); si lanza, tool_result con is_error. */
  ejecutar: (nombre: string, entrada: unknown) => Promise<unknown>;
  /** Llamadas a la API como máximo (6 por defecto). */
  maxVueltas?: number;
  desdeClaude: (r: RespuestaConversacion) => T;
}

function serializar(resultado: unknown): string {
  if (typeof resultado === "string") return resultado.length > 0 ? resultado : '""';
  try {
    return JSON.stringify(resultado ?? null) ?? "null";
  } catch {
    return String(resultado);
  }
}

/**
 * Chat con herramientas del cliente (bucle manual). Mientras Claude pida
 * herramientas (stop_reason "tool_use") se ejecutan TODAS las del turno y se
 * devuelven sus tool_result en un único mensaje de usuario. La vuelta a
 * OpenAI solo vale si falla la PRIMERA llamada.
 */
export function conversarConHerramientas<T>(p: PeticionConversacion<T>): Promise<T> {
  // conClaude solo usa de la petición lo común; desdeClaude se llama aquí dentro.
  const base = p as unknown as PeticionIa<T>;
  return conClaude(base, (ctx) => conversar(ctx, p));
}

async function conversar<T>(ctx: ContextoClaude, p: PeticionConversacion<T>): Promise<T> {
  const maxVueltas = Math.max(1, p.maxVueltas ?? 6);
  const tools: Anthropic.ToolUnion[] = p.herramientas.map((h) => ({
    name: h.nombre,
    description: h.descripcion,
    input_schema: (h.estricta ? esquemaParaClaude(h.esquema) : h.esquema) as Anthropic.Tool.InputSchema,
    ...(h.estricta ? { strict: true } : {}),
  }));
  if (p.busquedaWeb) tools.push(herramientaBusqueda(p.busquedaWeb));

  const historial: Anthropic.MessageParam[] = [...p.mensajes];
  const llamadas: LlamadaHerramienta[] = [];
  const fuentes: string[] = [];
  for (let vuelta = 0;; vuelta++) {
    if (vuelta >= maxVueltas) {
      throw new Error(`Claude sigue pidiendo herramientas tras ${maxVueltas} vueltas; se corta la conversación`);
    }
    let res: Anthropic.Message;
    try {
      res = await pedir(ctx, {
        model: ctx.modelo,
        max_tokens: p.maxTokens ?? maxTokensPorDefecto(ctx.modelo),
        system: sistemaParam(p),
        messages: historial,
        output_config: { effort: ctx.esfuerzo },
        // Caché automática: el historial que crece entre vueltas sale a precio de lectura.
        cache_control: { type: "ephemeral" },
        ...(tools.length ? { tools, tool_choice: { type: "auto" as const } } : {}),
      });
    } catch (e) {
      if (vuelta > 0 && e instanceof CambioAOpenAI) {
        throw new Error(`Claude ${e.message} a mitad de la conversación; no se repite con OpenAI`);
      }
      throw e;
    }

    comprobarFin(res, vuelta === 0);
    anadirFuentes(fuentes, res.content);
    // Siempre el content entero (razonamiento y bloques de servidor incluidos), sin tocarlo.
    historial.push({ role: "assistant", content: res.content });

    if (res.stop_reason === "pause_turn") continue;
    if (res.stop_reason !== "tool_use") {
      const texto = textoDe(res.content, false);
      if (!texto.trim()) throw new Error("Claude devolvió una respuesta vacía");
      return p.desdeClaude({
        texto,
        llamadas,
        modelo: res.model || ctx.modelo,
        proveedor: "anthropic",
        vueltas: vuelta + 1,
        busquedasWeb: ctx.usoBusquedas.vacio ? 0 : ctx.usoBusquedas.llamadas,
        fuentes,
      });
    }

    const resultados: Anthropic.ToolResultBlockParam[] = [];
    for (const bloque of res.content) {
      if (bloque.type !== "tool_use") continue;
      try {
        const resultado = await p.ejecutar(bloque.name, bloque.input);
        llamadas.push({ nombre: bloque.name, entrada: bloque.input, resultado });
        resultados.push({ type: "tool_result", tool_use_id: bloque.id, content: serializar(resultado) });
      } catch (e) {
        const mensaje = `${(e as Error)?.message ?? e}`.slice(0, 1000) || "Error al ejecutar la herramienta";
        llamadas.push({ nombre: bloque.name, entrada: bloque.input, resultado: null, error: mensaje });
        resultados.push({ type: "tool_result", tool_use_id: bloque.id, content: mensaje, is_error: true });
      }
    }
    historial.push({ role: "user", content: resultados });
  }
}
