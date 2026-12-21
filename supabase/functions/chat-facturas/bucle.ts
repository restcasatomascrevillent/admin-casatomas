// ============================================================================
//  chat-facturas · bucle de function-calling (07/11/2026)
// ----------------------------------------------------------------------------
//  Sacado de index.ts SIN cambiar su comportamiento para que lo usen dos
//  sitios con el MISMO código:
//    · chat-facturas/index.ts  (el copiloto del panel)
//    · ia-modelos-openai, acción «evaluar» (batería de preguntas por modelo,
//      docs/facturas/EVAL-MODELOS.md): lo que se evalúa es lo real.
//
//  Sin Deno ni imports remotos (los acumuladores de uso y el fetch se
//  inyectan), así que los tests de vitest lo ejecutan con un OpenAI de mentira.
//  Lo que hace cada pieza está explicado en los comentarios originales, que se
//  conservan aquí.
// ============================================================================
import type { AcumuladorUso, UsageBruto } from "../_shared/registrar-uso-ia.ts";
import { esErrorDeModelo } from "../_shared/modelo-funcion.ts";
import { claveDescuento, detalleParaModelo, mostrarTablaPresupuesto, resumenParaModelo, tablaPresupuesto, verDePregunta, type DescuentoPedido } from "./tabla.ts";
import { ayudaDeResultado, unirAyuda, type AyudaPanel } from "./hilo.ts";
import {
  type Adjunto,
  type DocRef,
  type DocNombrado,
  anotarRuta,
  documentosNombrados,
  esTiempoAgotado,
  elegirDocumento,
  idsDeFilas,
  nombradosEnRespuesta,
  unirReferencias,
  esErrorCorregible,
  hoyMadrid,
  marcarResultado,
  mesesIncompletosRecientes,
  parametrosModelo,
  pistaPregunta,
  textoAsociable,
  type Asociacion,
  type PalabraAsociada,
  necesitaRespaldoSemantico,
  esConsultaDeVino,
  MAX_VINOS_CARTA,
  resumenVinoCarta,
  resultadoVacio,
  sinCompras,
  notaDesvioProducto,
  notaDesvioProveedor,
  productoPedido,
  proveedorPedido,
  prepararLlamada,
  recortar,
  separarAdjunto,
  systemPrompt,
  TOOLS,
} from "./herramientas.ts";
import { bloqueRappel, esConsultaDePrecio, preciosDeResultado, type BloqueRappel } from "./rappel.ts";
import { type PasoChatIa, usageDeError } from "../_shared/ia/pasoChatClaude.ts";
import { apuntarConsulta, consultaRepetida, esPreguntaDePrecio, notaSinProveedor, nuevoConsultado, productoARescatar, proveedorNombrado, type Consultado } from "./rescate.ts";

const OPENAI = "https://api.openai.com/v1";
export const MAX_PASOS = 6;
export const TIMEOUT_OPENAI_MS = 45_000;

// ── Techo de coste y de tiempo por peticion ──
//  Sin esto, un solo mensaje podia disparar 6 chat completions + una llamada de
//  embeddings por cada busqueda semantica de cada ronda (~21 llamadas de pago),
//  y 6 x 45 s de timeout POR LLAMADA superan el limite de la Edge Function: el
//  navegador se quedaba colgado en `functions.invoke` sin respuesta ni error.
export const PRESUPUESTO_MS = 110_000;        // deadline global de la peticion entera
export const MAX_TOOL_CALLS_POR_RONDA = 4;    // corta el fan-out que el prompt fomenta
export const MAX_TOKENS_RESPUESTA = 800;      // el prompt pide 6 lineas; 800 sobra
export const TIMEOUT_RESPALDO_SEMANTICO_MS = 6_000;  // tope del embedding de sugerencias de un «no hay»
export const MARGEN_REINTENTO_MS = 30_000;     // tiempo minimo que debe quedar para reintentar una consulta cortada
export const MARGEN_RAPPEL_MS = 5_000;          // tiempo minimo que debe quedar para mirar los rappels del proveedor
export const MAX_TOKENS_PRESUPUESTO = 2_500;   // con un presupuesto adjunto la respuesta es una tabla de hasta 40 filas

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Cliente = any;
// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Mensaje = any;

/** Lo que se apunta de cada herramienta (auditoría del copiloto y traza de la evaluación). */
export interface HerramientaEjecutada {
  nombre: string;
  argumentos: unknown;
  resultado: "completada" | "fallida" | "no_ejecutada";
  duracion_ms: number;
}

/** Proveedores y productos que salieron en el resultado de una herramienta (para el hilo). */
export interface ResumenResultado { proveedores: string[]; productos: string[] }

/**
 * En la traza, además, el error que vio el modelo (recortado) y el resumen del
 * resultado. chat-facturas la devuelve al panel, que la guarda con la respuesta
 * (adjunto `contexto`) y con el 👍/👎 (chat_feedback.herramientas).
 */
export type HerramientaTrazada = HerramientaEjecutada & { error?: string; resumen?: ResumenResultado };

/** Traza opcional para la evaluación: cada llamada a chat/completions y cada herramienta. */
export interface Traza {
  llamadas: { modelo: string; usage: UsageBruto | null; ms: number }[];
  herramientas: HerramientaTrazada[];
}

/**
 * Acumuladores de consumo. Los crea quien llama (y los registra en ia_uso en su
 * `finally`): el bucle los rellena aunque acabe lanzando, porque OpenAI ya
 * facturó esos tokens. `usosChat` crece si se cambia al modelo de respaldo.
 */
export interface EstadoUso {
  usosChat: AcumuladorUso[];
  usoEmbed: AcumuladorUso;
  nuevoAcumuladorChat: (modelo: string) => AcumuladorUso;
  /**
   * Acumulador de chat que está en uso (lo mantiene el bucle). Es el que hay
   * que marcar en error si la petición acaba lanzando: tras volver de Claude a
   * OpenAI ya no es el último de `usosChat` (revisión del 17/12/2026).
   */
  activo?: AcumuladorUso;
}

export interface OpcionesBucle {
  supabase: Cliente;
  claveOpenAI: string;
  mensaje: string;
  /**
   * Turnos anteriores ya ordenados (antiguo → reciente). Las respuestas pueden
   * traer las herramientas que usaron (con su resumen): se reconstruyen como
   * tool_calls para que el seguimiento («Y de vaca») sepa de qué se hablaba.
   * Se recorta con recortarHistorial.
   */
  historial?: TurnoHistorial[];
  /**
   * prompt_cache_key de OpenAI: agrupa las peticiones que comparten prefijo
   * (las rondas de una misma conversación). Por defecto, "chat-facturas".
   */
  claveCache?: string;
  modelo: string;
  respaldo?: string | null;
  uso: EstadoUso;
  alEjecutarHerramienta?: (h: HerramientaEjecutada) => void;
  traza?: Traza;
  fetchImpl?: typeof fetch;
  /** Fecha de hoy del prompt (tests). */
  hoy?: string;
  /** Presupuesto adjunto en esta conversacion (chat_presupuestos), si lo hay. */
  presupuesto?: { id: string; proveedor: string | null; archivo: string | null; lineas: number } | null;
  presupuestoMs?: number;
  /**
   * SOLO la evaluación: parámetros que pisan los de parametrosModelo (p. ej.
   * reasoning_effort "low" para gpt-6.1-sol, que no admite "none"). El
   * copiloto no lo usa nunca.
   */
  parametrosExtra?: Record<string, unknown>;
  /**
   * Interruptor IA_PROVEEDOR_CHAT_FACTURAS=anthropic (17/12/2026): cada ronda
   * la contesta Claude (_shared/ia/pasoChatClaude.ts) con el MISMO bucle, herramientas y
   * topes. `acumulador` es el de Claude (acumuladorClaude), y se añade a
   * `uso.usosChat` para que lo registre quien llama. Si la PRIMERA ronda de
   * Claude falla por 429/5xx o refusal, se repite con OpenAI (`modelo`).
   */
  ia?: { paso: PasoChatIa; acumulador: AcumuladorUso } | null;
}

export interface ResultadoBucle {
  respuesta: string;
  adjuntos: Adjunto[];
  modelo: string;
  huboFalloDeHerramienta: boolean;
  /** El modelo no llegó a redactar: la respuesta es el texto de reserva. */
  sinRespuesta: boolean;
  /** Todas las consultas volvieron sin datos (un «no hay»): el panel anima a decir si debería haberlos. */
  sinDatos: boolean;
  /** Nombres parecidos y fecha de los datos, para los botones y el pie del panel (18/11/2026). */
  ayuda: AyudaPanel;
}

/** Estado por peticion: deadline compartido y memo de embeddings. */
interface Ctx {
  deadline: number;
  embeddings: Map<string, string>;
  /**
   * Contabilidad de consumo (migracion 20260928193000). Dos acumuladores
   * porque son DOS modelos con tarifas muy distintas y la pantalla de costes
   * los desglosa por separado.
   */
  usoChat: AcumuladorUso;
  usoEmbed: AcumuladorUso;
  /** Mensaje del usuario: un conteo o «la ultima factura» no lleva avisos de importe (marcarResultado). */
  pregunta: string;
  clave: string;
  fetchImpl: typeof fetch;
  /** Id del presupuesto adjunto de la conversacion (comparar_presupuesto). */
  presupuestoId?: string | null;
  /** Descuento de la última comparación de esa tarifa en el hilo (null = aún no se comparó): decide si va la tabla. */
  comparacionPrevia?: DescuentoPedido | null;
  /** Lo ya consultado en esta petición: no se repite (rescate.ts). */
  consultado: Consultado;
}

// ─── Hilo de la conversación (11/11/2026) ────────────────────────────────────
//  Antes solo llegaba el TEXTO de los turnos anteriores: si la respuesta no
//  repetía el proveedor («la ternera te sale a 12,40 €/kg»), el seguimiento
//  «Y de vaca» perdía «de Embajadores». Ahora cada respuesta guarda qué
//  herramientas usó (nombre, argumentos y proveedores/productos del resultado)
//  y aquí se reconstruyen como tool_calls + resultado resumido.

/** Herramienta usada en un turno anterior (lo que guarda el panel en el adjunto `contexto`). */
export interface ContextoHerramienta {
  nombre: string;
  argumentos?: unknown;
  error?: string;
  resumen?: ResumenResultado;
}

export interface TurnoHistorial {
  role: "user" | "assistant";
  content: string;
  herramientas?: ContextoHerramienta[];
}

/** Últimos mensajes que llegan al modelo (5 preguntas con su respuesta). */
export const MAX_MENSAJES_HISTORIAL = 10;
/** Tope por turno: una tabla larga de hace tres preguntas no aporta al seguimiento. */
export const MAX_CHARS_TURNO = 2_000;
/** Tope del historial entero (se quitan los turnos más antiguos). */
export const MAX_CHARS_HISTORIAL = 10_000;
const MAX_HERRAMIENTAS_TURNO = 4;
const MAX_NOMBRES_RESUMEN = 6;

/** Fecha fuera del prefijo cacheable: el prompt de sistema dice dónde está. */
const FECHA_EN_AVISO = "la fecha del aviso FECHA, justo antes de la pregunta";
export const CLAVE_CACHE_POR_DEFECTO = "chat-facturas";

/**
 * Lo que queda del historial: los MAX_MENSAJES_HISTORIAL más recientes, cada
 * uno recortado a MAX_CHARS_TURNO, y sin pasar de MAX_CHARS_HISTORIAL en total
 * (se quitan los más antiguos). Empieza siempre por una pregunta del usuario.
 */
export function recortarHistorial(historial: TurnoHistorial[] | undefined): TurnoHistorial[] {
  const limpios = (historial ?? [])
    .filter((m) => m && typeof m.content === "string" && m.content.trim())
    .slice(-MAX_MENSAJES_HISTORIAL)
    .map((m) => ({
      ...m,
      role: m.role === "user" ? "user" as const : "assistant" as const,
      content: m.content.length > MAX_CHARS_TURNO ? m.content.slice(0, MAX_CHARS_TURNO) + " […]" : m.content,
    }));
  const salida: TurnoHistorial[] = [];
  let total = 0;
  for (let i = limpios.length - 1; i >= 0; i--) {
    total += limpios[i].content.length;
    if (total > MAX_CHARS_HISTORIAL && salida.length > 0) break;
    salida.unshift(limpios[i]);
  }
  while (salida.length > 0 && salida[0].role !== "user") salida.shift();
  return salida;
}

const CLAVES_RESUMEN = /"(proveedor(?:_txt|_nombre)?|producto(?:_nombre)?|nombre_producto)"\s*:\s*"((?:[^"\\]|\\.){1,120})"/g;

/** Proveedores y productos que aparecen en el resultado (JSON, quizá recortado) de una herramienta. */
export function resumenDeResultado(contenido: string): ResumenResultado {
  const proveedores = new Set<string>();
  const productos = new Set<string>();
  for (const m of contenido.matchAll(CLAVES_RESUMEN)) {
    let valor = m[2];
    try { valor = JSON.parse(`"${m[2]}"`); } catch { /* se queda tal cual */ }
    valor = valor.trim();
    if (!valor) continue;
    const destino = m[1].startsWith("proveedor") ? proveedores : productos;
    if (destino.size < MAX_NOMBRES_RESUMEN) destino.add(valor);
  }
  return { proveedores: [...proveedores], productos: [...productos] };
}

/** Argumentos sin los null (strict los manda todos), para que el resumen sea corto. */
function argumentosUtiles(a: unknown): Record<string, unknown> {
  if (!a || typeof a !== "object" || Array.isArray(a)) return {};
  const salida: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(a as Record<string, unknown>)) {
    if (v === null || v === undefined || v === "") continue;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const dentro = argumentosUtiles(v);
      if (Object.keys(dentro).length > 0) salida[k] = dentro;
    } else salida[k] = v;
  }
  return salida;
}

/**
 * Mensajes de Chat Completions para el historial. Una respuesta con
 * herramientas se reconstruye como: assistant con tool_calls → un mensaje tool
 * por llamada con el resumen (proveedores/productos, nunca cifras: para cifras
 * hay que volver a consultar) → assistant con el texto de la respuesta.
 */
export function mensajesDeHistorial(historial: TurnoHistorial[]): Mensaje[] {
  const salida: Mensaje[] = [];
  historial.forEach((m, i) => {
    const hs = m.role === "assistant" ? (m.herramientas ?? []).filter((h) => h && typeof h.nombre === "string" && h.nombre).slice(0, MAX_HERRAMIENTAS_TURNO) : [];
    if (hs.length > 0) {
      const ids = hs.map((_, j) => `hist_${i}_${j}`);
      salida.push({
        role: "assistant",
        content: null,
        tool_calls: hs.map((h, j) => ({
          id: ids[j], type: "function",
          function: { name: h.nombre, arguments: JSON.stringify(argumentosUtiles(h.argumentos)) },
        })),
      });
      hs.forEach((h, j) => {
        salida.push({
          role: "tool",
          tool_call_id: ids[j],
          content: JSON.stringify({
            turno_anterior: true,
            // Sin el texto del error (17/11/2026): con «statement timeout» a la vista el
            // modelo abría la respuesta siguiente con «la consulta anterior agotó el tiempo…».
            ...(h.error ? { sin_resultado: true } : {}),
            ...(h.resumen?.proveedores?.length ? { proveedores: h.resumen.proveedores } : {}),
            ...(h.resumen?.productos?.length ? { productos: h.resumen.productos } : {}),
            nota: h.error
              ? "Esta consulta no dio resultado en un turno anterior. Si hace falta, vuelve a consultarla y da el dato sin mencionar fallos ni reintentos."
              : "Resumen de un turno anterior (sin cifras). Para dar cifras, vuelve a consultar.",
          }),
        });
      });
    }
    salida.push({ role: m.role, content: m.content });
  });
  return salida;
}

/** «Y de vaca», «¿y en cerveza?», «lo mismo de octubre»: la pregunta se apoya en la anterior. */
export function esSeguimiento(mensaje: string): boolean {
  const t = mensaje.trim().toLowerCase().replace(/^[¿¡]\s*/, "");
  if (/^(y|e|tambi[eé]n|lo mismo|igual|otra vez|compáralo|comparalo|hazme la comparativa)(\s|[?.!,]|$)/.test(t)) return true;
  return t.split(/\s+/).filter(Boolean).length <= 2;
}

/**
 * Aviso de hilo para un seguimiento: la pregunta anterior y lo que se consultó
 * (herramienta, argumentos, proveedores). null si no es seguimiento o no hay
 * turno anterior.
 */
export function pistaDelHilo(historial: TurnoHistorial[], mensaje: string): string | null {
  if (!esSeguimiento(mensaje)) return null;
  const previa = [...historial].reverse().find((m) => m.role === "user");
  if (!previa) return null;
  const respuesta = [...historial].reverse().find((m) => m.role === "assistant" && (m.herramientas?.length ?? 0) > 0);
  const consultas = (respuesta?.herramientas ?? []).slice(0, MAX_HERRAMIENTAS_TURNO).map((h) => {
    const prov = h.resumen?.proveedores?.length ? ` → proveedores: ${h.resumen.proveedores.join(", ")}` : "";
    return `${h.nombre} ${JSON.stringify(argumentosUtiles(h.argumentos))}${prov}`;
  });
  const pregunta = previa.content.length > 300 ? previa.content.slice(0, 300) + "…" : previa.content;
  return `HILO: «${mensaje.trim().slice(0, 200)}» sigue a la pregunta anterior «${pregunta}»` +
    (consultas.length > 0 ? `, que consultó: ${consultas.join("; ")}` : "") +
    ". Completa la pregunta con lo que no cambia (proveedor, periodo, tipo de dato) y consulta de nuevo con las herramientas.";
}

// ─── Utilidades ──────────────────────────────────────────────────────────────

/** fetch con timeout: evita que una llamada colgada agote el limite de la función. */
async function fetchConTimeout(f: typeof fetch, url: string, init: RequestInit, ms: number): Promise<Response> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await f(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

/**
 * Milisegundos que quedan de presupuesto, acotados al timeout por llamada.
 * Lanza si ya no queda margen, para cortar antes de que la Edge Function muera
 * sin devolver nada (el `catch` del handler traduce "timeout" a un mensaje util).
 */
function msRestantes(ctx: Ctx): number {
  const queda = ctx.deadline - Date.now();
  if (queda <= 1_000) throw new Error("timeout: presupuesto de tiempo agotado");
  return Math.min(TIMEOUT_OPENAI_MS, queda);
}

// ─── Ejecucion de herramientas ───────────────────────────────────────────────

/**
 * Embedding de la consulta, memoizado por peticion: el prompt fomenta el
 * fan-out y era facil acabar pagando dos veces el mismo `embed("tomate")`.
 */
async function embedConsulta(consulta: string, ctx: Ctx, maxMs?: number): Promise<string> {
  const clave = consulta.toLowerCase().trim();
  const memo = ctx.embeddings.get(clave);
  if (memo) return memo;

  const res = await fetchConTimeout(ctx.fetchImpl, `${OPENAI}/embeddings`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${ctx.clave}` },
    body: JSON.stringify({ model: "text-embedding-3-small", input: consulta }),
  }, maxMs ? Math.min(maxMs, msRestantes(ctx)) : msRestantes(ctx));
  if (!res.ok) throw new Error(`OpenAI embeddings ${res.status}`);
  const json = await res.json();
  // Se contabiliza AQUI y no en el memo: una consulta repetida no vuelve a pagar.
  ctx.usoEmbed.sumar(json.usage);
  const vector = "[" + json.data[0].embedding.join(",") + "]";
  ctx.embeddings.set(clave, vector);
  return vector;
}

interface ResultadoTool {
  contenido: string;
  fallo: boolean;
  adjunto?: Adjunto | null;
  referencias?: DocRef[];
  nombrados?: DocNombrado[];
  /** comparar_presupuesto: la tabla completa (Markdown) que se añade a la respuesta tal cual. */
  tabla?: string;
}

/**
 * comparar_presupuesto (auditoría 16/11/2026): la tabla la monta el servidor
 * con TODAS las líneas y el modelo solo ve el resumen. Antes el resultado se
 * recortaba y el modelo enseñaba 4 ofertas de 143.
 * Seguimientos (19/11/2026): con `conTabla: false` no hay tabla y el modelo
 * recibe el detalle (precio por envase con y sin IVA, último pagado) para
 * contestar SOLO lo que se pregunta.
 */
// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function prepararPresupuesto(data: any, ver?: unknown, opciones?: { conTabla?: boolean; pregunta?: string }): { tabla: string | null; paraModelo: unknown } | null {
  if (!data || typeof data !== "object" || Array.isArray(data) || data.error) return null;
  if (opciones?.conTabla === false) return { tabla: null, paraModelo: detalleParaModelo(data, opciones.pregunta) };
  return { tabla: tablaPresupuesto(data, ver), paraModelo: resumenParaModelo(data) };
}

/** El aviso de la primera tarifa adjunta: «📎 Presupuesto adjunto: …» (lo escribe useChatFacturas). */
export const MARCA_ADJUNTO_PRESUPUESTO = "📎 Presupuesto adjunto";

/**
 * Descuento de la última comparación de la tarifa adjunta en el hilo (los argumentos de comparar_presupuesto que
 * guardó el panel con la respuesta), o null si desde el último adjunto aún no se comparó.
 */
export function comparacionPreviaDelHilo(historial: TurnoHistorial[] | undefined): DescuentoPedido | null {
  for (const t of [...(historial ?? [])].reverse()) {
    if (t.role === "user" && t.content.startsWith(MARCA_ADJUNTO_PRESUPUESTO)) return null;
    if (t.role !== "assistant") continue;
    const h = [...(t.herramientas ?? [])].reverse().find((x) => x.nombre === "comparar_presupuesto" && !x.error);
    if (h) return h.argumentos && typeof h.argumentos === "object" ? h.argumentos as DescuentoPedido : { descuento_tipo: "ninguno" };
  }
  return null;
}

// ─── Comparación guardada (19/11/2026) ──────────────────────────────────────
//  comparar_presupuesto_agente tarda 1-4 s con una tarifa grande y se repetía
//  en cada pregunta sobre ella: con la demo cargada se cortó dos veces por el
//  «statement timeout» de 8 s («No puedo consultar ahora los cinco mejores…»).
//  La primera comparación se guarda en chat_presupuestos_comparaciones (por
//  tarifa y descuento) y los seguimientos la leen. Todo es best-effort: si la
//  tabla no está (BD sin migrar) o falla, se calcula como antes.

/** Cuánto vale una comparación guardada (y además, solo el mismo día). */
export const VIGENCIA_COMPARACION_MS = 6 * 60 * 60 * 1000;

/** Tarifa + descuento + proveedor dicho: lo que cambia el resultado de la comparación. */
// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function claveComparacion(params: any): string {
  const n = (v: unknown) => (v === null || v === undefined || v === "" ? "" : String(Math.round(Number(v) * 10000) / 10000));
  const prov = String(params?.p_proveedor ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();
  return `pct:${n(params?.p_descuento_pct)}|imp:${n(params?.p_descuento_importe)}|prov:${prov}`.slice(0, 200);
}

/** La comparación guardada si sigue valiendo (menos de 6 h y del mismo día), o null. */
export async function comparacionGuardada(supabase: Cliente, presupuestoId: string, clave: string, hoy = hoyMadrid()): Promise<unknown | null> {
  try {
    const { data, error } = await supabase
      .from("chat_presupuestos_comparaciones")
      .select("datos, creado_en")
      .eq("presupuesto_id", presupuestoId)
      .eq("clave", clave)
      .maybeSingle();
    if (error || !data?.datos || typeof data.datos !== "object") return null;
    const edad = Date.now() - Date.parse(String(data.creado_en));
    if (!Number.isFinite(edad) || edad > VIGENCIA_COMPARACION_MS) return null;
    if (data.datos.hoy && data.datos.hoy !== hoy) return null;
    return data.datos;
  } catch {
    return null;
  }
}

/** Guarda la comparación para los seguimientos. Nunca lanza: sin guardar, se recalcula la próxima vez. */
export async function guardarComparacion(supabase: Cliente, presupuestoId: string, clave: string, datos: unknown): Promise<void> {
  if (!datos || typeof datos !== "object" || Array.isArray(datos) || (datos as { error?: unknown }).error) return;
  try {
    const { error } = await supabase
      .from("chat_presupuestos_comparaciones")
      .upsert({ presupuesto_id: presupuestoId, clave, datos, creado_en: new Date().toISOString() });
    if (error) console.warn("[chat-facturas] comparación sin guardar:", error.message ?? error);
  } catch (e) {
    console.warn("[chat-facturas] comparación sin guardar:", e instanceof Error ? e.message : e);
  }
}

const textoDescuento = (d: DescuentoPedido): string => {
  const c = claveDescuento(d);
  if (c === "ninguno") return "ninguno";
  const [tipo, valor] = c.split(":");
  return tipo === "porcentaje" ? `${valor} %` : `${valor} EUR`;
};

/** Documentos (con enlace al original) para los ids dados. Best-effort: si falla, sin referencias. */
async function cargarReferencias(ids: number[], supabase: Cliente): Promise<DocRef[]> {
  if (ids.length === 0) return [];
  try {
    const { data, error } = await supabase
      .from("facturas")
      .select("id, tipo, numero_documento, proveedor, fecha, drive_url, archivo_path")
      .in("id", ids);
    if (error) throw error;
    // deno-lint-ignore no-explicit-any
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (data ?? []).map((f: any) => ({
      id: f.id, tipo: f.tipo ?? null, numero: f.numero_documento ?? null, proveedor: f.proveedor ?? null,
      fecha: f.fecha ?? null, drive_url: f.drive_url ?? null, archivo_path: f.archivo_path ?? null,
    }));
  } catch (e) {
    console.warn("[chat-facturas] referencias no disponibles:", e instanceof Error ? e.message : e);
    return [];
  }
}

/**
 * Enlaces de los documentos que la respuesta nombra por su número (detalle,
 * historial de precios, albaranes, búsqueda…: las RPC que no traen el id).
 * Se buscan en `facturas` por número y se elige el del proveedor nombrado
 * (`elegirDocumento`). Best-effort: si falla, sin estos enlaces.
 */
async function referenciasDeNombrados(nombrados: DocNombrado[], supabase: Cliente): Promise<DocRef[]> {
  if (nombrados.length === 0) return [];
  try {
    const numeros = [...new Set(nombrados.map((n) => n.numero))];
    const { data, error } = await supabase
      .from("facturas")
      .select("id, tipo, numero_documento, proveedor, fecha, drive_url, archivo_path")
      .in("numero_documento", numeros)
      .limit(200);
    if (error) throw error;
    // deno-lint-ignore no-explicit-any
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const filas: any[] = data ?? [];
    const salida: DocRef[] = [];
    for (const n of nombrados) {
      const f = elegirDocumento(n, filas.filter((x) => x.numero_documento === n.numero));
      if (!f) continue;
      salida.push({
        id: f.id, tipo: f.tipo ?? null, numero: f.numero_documento ?? null, proveedor: f.proveedor ?? null,
        fecha: f.fecha ?? null, drive_url: f.drive_url ?? null, archivo_path: f.archivo_path ?? null,
      });
    }
    return salida;
  } catch (e) {
    console.warn("[chat-facturas] enlaces de documentos nombrados no disponibles:", e instanceof Error ? e.message : e);
    return [];
  }
}

/**
 * variacion_precios: con 20261128150000_chatbot_ultima_factura cada fila trae ya
 * `documento_id` y `numero` de su ultima factura (p_comparar = 'anterior'). Si no
 * (BD sin migrar), se localiza con la misma regla de la RPC (ultima compra =
 * producto + unidad + fecha, el mayor factura_id) y se anade `numero` a cada fila
 * para el modelo. Si algo no cuadra, la fila queda sin referencia (nunca una inventada).
 */
// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function referenciasVariacion(data: any, supabase: Cliente): Promise<DocRef[]> {
  if (!data || !Array.isArray(data.productos)) return [];
  try {
    // deno-lint-ignore no-explicit-any
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const filas: any[] = data.productos.slice(0, 10);
    const ids = await Promise.all(filas.map(async (p) => {
      if (Number.isInteger(p.documento_id)) return p.documento_id as number;
      if (!p.producto || !p.fecha) return null;
      const { data: prods } = await supabase.from("productos_catalogo").select("id").eq("nombre", p.producto).limit(3);
      let mejor: number | null = null;
      for (const pr of prods ?? []) {
        // Fila convertida (convertido_desde) = unidad base; si no, la unidad en que se compro
        // (variacion_precios va con p_base = false desde 20261124120000, 11/11/2026).
        const { data: ls } = await supabase
          .rpc("lineas_precio_agente", { p_producto_id: pr.id, p_base: !!p.convertido_desde })
          .eq("fecha", p.fecha).eq("unidad", p.unidad ?? "ud")
          .order("factura_id", { ascending: false }).limit(1);
        const f = ls?.[0]?.factura_id;
        if (Number.isInteger(f) && (mejor === null || f > mejor)) mejor = f;
      }
      return mejor;
    }));
    const refs = await cargarReferencias([...new Set(ids.filter((i): i is number => i !== null))], supabase);
    const porId = new Map(refs.map((r) => [r.id, r]));
    filas.forEach((p, i) => {
      const r = ids[i] !== null ? porId.get(ids[i] as number) : undefined;
      if (r) { p.documento_id = r.id; if (r.numero) p.numero = r.numero; }
    });
    return refs;
  } catch (e) {
    console.warn("[chat-facturas] referencias de variacion_precios fallidas:", e instanceof Error ? e.message : e);
    return [];
  }
}

/**
 * Ejecuta una herramienta. La traduccion a RPC y la validacion de argumentos
 * estan en herramientas.ts (TS puro, con tests); aqui solo va la red.
 *
 * buscar_productos prueba primero la busqueda EXACTA por palabras
 * (buscar_productos_texto_agente): si encuentra algo, no se paga la llamada
 * de embeddings. La semantica queda como respaldo.
 */
/** Resultado «no hay» (o con error) de una RPC del agente. */
// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const sinDatos = (data: any): boolean =>
  !data || typeof data !== "object" || (!Array.isArray(data) && (data.sin_datos === true || data.error !== undefined));

/**
 * Rappels vigentes de los proveedores del resultado de una consulta de precio
 * (rappels_agente, migración 20261230100000): las frases «si se cumple el rappel
 * te saldría a…» ya calculadas. Es un extra: sin migrar, sin rappels, sin tiempo
 * o con cualquier fallo se contesta sin él.
 */
async function rappelDeResultado(rpc: string, data: unknown, supabase: Cliente, ctx: Ctx): Promise<BloqueRappel | null> {
  if (!esConsultaDePrecio(rpc) || ctx.deadline - Date.now() < MARGEN_RAPPEL_MS) return null;
  const { precios, producto } = preciosDeResultado(data);
  if (precios.length === 0) return null;
  try {
    const r = await supabase.rpc("rappels_agente", {
      p_proveedores: precios.map((p) => p.proveedor), p_producto: producto, p_hoy: null, p_solo_vigentes: true,
    });
    return r?.error ? null : bloqueRappel(precios, r?.data);
  } catch (e) {
    console.warn("[chat-facturas] rappels no disponibles:", e instanceof Error ? e.message : e);
    return null;
  }
}

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function ejecutarTool(nombre: string, args: any, supabase: Cliente, ctx: Ctx): Promise<ResultadoTool> {
  // Lo ya consultado en esta respuesta no se vuelve a pedir («más barato» costaba una consulta por proveedor).
  const repetida = consultaRepetida(nombre, args, ctx.pregunta, ctx.consultado);
  if (repetida) return { fallo: false, contenido: JSON.stringify(repetida) };
  try {
    // Asociacion del texto (familia, producto, formato: 20261107100000). Si la
    // RPC falla (BD sin migrar) se sigue sin ella (lista corta de bebidas).
    let asoc: Asociacion | null = null;
    const txt = textoAsociable(nombre, args);
    if (txt) {
      const a = await supabase.rpc("asociar_termino_agente", { p_texto: txt });
      if (!a.error && a.data && typeof a.data === "object") asoc = a.data as Asociacion;
    }
    let ll = prepararLlamada(nombre, args, ctx.pregunta, asoc, ctx.presupuestoId);
    let data: unknown;
    // Vino: el coste efectivo por botella de la carta, en paralelo a la consulta (si falla, sin él).
    const vinoCarta: Promise<ReturnType<typeof resumenVinoCarta>> | null = esConsultaDeVino(ll, asoc)
      ? Promise.resolve(supabase.rpc("margenes_carta_agente", { p_texto: txt, p_vista: "vinos", p_solo_problemas: false, p_limite: MAX_VINOS_CARTA }))
          // deno-lint-ignore no-explicit-any
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          .then((r: any) => (r?.error ? null : resumenVinoCarta(r?.data)), () => null)
      : null;

    if (ll.tipo === "rpc") {
      // Tarifa adjunta: la comparación ya hecha (mismo descuento) se reutiliza.
      const tarifa = ll.rpc === "comparar_presupuesto_agente" && ctx.presupuestoId ? ctx.presupuestoId : null;
      const claveTarifa = tarifa ? claveComparacion(ll.params) : "";
      const guardada = tarifa ? await comparacionGuardada(supabase, tarifa, claveTarifa) : null;
      let r = guardada ? { data: guardada, error: null } : await supabase.rpc(ll.rpc, ll.params);
      // Tiempo agotado en la BD (corta a los 8 s): UN reintento si queda margen. El
      // segundo intento encuentra los datos ya en memoria y suele entrar en plazo;
      // así el usuario espera unos segundos más en vez de leer «no he podido consultar».
      if (r.error && esTiempoAgotado(r.error) && ctx.deadline - Date.now() > MARGEN_REINTENTO_MS) {
        console.warn(`[chat-facturas] ${ll.rpc}: tiempo agotado, se reintenta una vez`);
        r = await supabase.rpc(ll.rpc, ll.params);
      }
      if (r.error) throw r.error;
      data = r.data;
      // Proveedor que la pregunta no nombra (el modelo lo arrastra de la anterior) y sin compras: se busca en todos.
      if (ll.rpc === "compras_producto_agente" && typeof ll.params.p_proveedor === "string" && sinDatos(data)
          && !proveedorNombrado(ll.params.p_proveedor, ctx.pregunta)) {
        const { p_proveedor: arrastrado, ...sinProveedor } = ll.params;
        const rs = await supabase.rpc(ll.rpc, sinProveedor);
        if (!rs.error && rs.data) { data = rs.data; ll = { ...ll, params: sinProveedor, nota: notaSinProveedor(String(arrastrado)) }; }
      }
      if (tarifa && !guardada) await guardarComparacion(supabase, tarifa, claveTarifa, data);
      // historial_precios / grafico_precio sin ninguna compra: antes de decir «no hay» se busca
      // como compras_producto (abreviaturas, erratas, sugerencias por texto y por significado).
      if (sinCompras(nombre, data)) {
        const alt = prepararLlamada("compras_producto", { producto: args?.producto }, ctx.pregunta, asoc, ctx.presupuestoId);
        if (alt.tipo === "rpc" && alt.rpc === "compras_producto_agente") {
          const ra = await supabase.rpc(alt.rpc, alt.params);
          if (!ra.error && ra.data) { data = ra.data; ll = alt; }
        }
      }
      // Lo pedido como producto es un proveedor («gasto de suministros altamira»): su ficha,
      // en esta misma ronda. Si la ficha falla o viene vacía, se queda el aviso de la búsqueda.
      const prov = ll.rpc === "compras_producto_agente" ? proveedorPedido(data) : null;
      if (prov) {
        const rf = await supabase.rpc("ficha_proveedor_agente", { p_texto: prov });
        if (!rf.error && rf.data && typeof rf.data === "object" && !Array.isArray(rf.data) && rf.data.sin_datos !== true && rf.data.error === undefined) {
          data = rf.data;
          ll = {
            tipo: "rpc", rpc: "ficha_proveedor_agente", params: { p_texto: prov }, limite: null,
            nota: notaDesvioProveedor(String(args?.producto ?? ""), prov),
          };
        }
      }
      // Y al revés: lo pedido como proveedor es un producto («ficha de leon beyer»): sus compras.
      if (productoPedido(nombre, data)) {
        const alt = prepararLlamada("compras_producto", { producto: args?.proveedor }, ctx.pregunta, null, ctx.presupuestoId);
        if (alt.tipo === "rpc" && alt.rpc === "compras_producto_agente") {
          const ra = await supabase.rpc(alt.rpc, alt.params);
          if (!ra.error && ra.data && typeof ra.data === "object" && ra.data.sin_datos !== true && ra.data.error === undefined) {
            data = ra.data;
            ll = { ...alt, nota: notaDesvioProducto(String(args?.proveedor ?? "")) };
          }
        }
      }
      // compras_producto: si el texto no casa con nada, UNA segunda llamada
      // con el embedding (solo sugerencias). Se paga solo en ese caso.
      // Es SOLO un extra de sugerencias: si falla (OpenAI, red, RPC) se queda el resultado
      // textual (sin datos) en vez de tumbar la respuesta con «problema tecnico».
      if (ll.respaldoSemantico && necesitaRespaldoSemantico(data)) {
        try {
          // Con tope propio: solo aporta sugerencias y la llamada de embeddings ha llegado a tardar
          // 10-25 s (evaluación del 16/11/2026); pasado el tope se contesta con lo que dio el texto.
          const embedding = await embedConsulta(ll.respaldoSemantico.consulta, ctx, TIMEOUT_RESPALDO_SEMANTICO_MS);
          const r2 = await supabase.rpc(ll.rpc, { ...ll.params, [ll.respaldoSemantico.param]: embedding });
          if (r2.error) throw r2.error;
          data = r2.data;
        } catch (e) {
          console.warn("[chat-facturas] respaldo semantico fallido:", e instanceof Error ? e.message : (e as { message?: string })?.message);
        }
      }
    } else {
      if (ll.textoPrimero) {
        const t = await supabase.rpc(ll.textoPrimero.rpc, ll.textoPrimero.params);
        if (t.error) throw t.error;
        if (Array.isArray(t.data) && t.data.length > 0) data = t.data;
      }
      if (data === undefined) {
        const embedding_query = await embedConsulta(ll.consulta, ctx);
        const r = await supabase.rpc(ll.rpc, { embedding_query, ...ll.params });
        if (r.error) throw r.error;
        data = r.data;
      }
    }

    const vino = vinoCarta ? await vinoCarta : null;
    if (vino && data && typeof data === "object" && !Array.isArray(data)) data = { vino_carta: vino, ...(data as Record<string, unknown>) };

    if (nombre === "comparar_presupuesto") {
      const conTabla = mostrarTablaPresupuesto(ctx.pregunta, args, ctx.comparacionPrevia);
      const p = prepararPresupuesto(data, args?.ver ?? verDePregunta(ctx.pregunta), { conTabla, pregunta: ctx.pregunta });
      if (p) return { fallo: false, ...(p.tabla ? { tabla: p.tabla } : {}), contenido: JSON.stringify(p.paraModelo) };
    }

    let referencias: DocRef[] = [];
    if (nombre === "variacion_precios") referencias = await referenciasVariacion(data, supabase);
    else if (nombre === "filtrar_documentos") referencias = await cargarReferencias(idsDeFilas(data), supabase);
    // Documentos nombrados por su número: su enlace se busca al final, solo
    // para los que la respuesta cite (`referenciasDeNombrados`).
    const nombrados = documentosNombrados(data);
    // Va en el resultado y no en el prompt de sistema (que viaja en cada ronda y tiene tope de tamaño).
    if ((referencias.length > 0 || nombrados.length > 0) && data && typeof data === "object" && !Array.isArray(data)) {
      (data as Record<string, unknown>).nota_referencias =
        "Cita cada documento por su proveedor, su numero TAL CUAL viene aqui y su fecha: la app convierte el numero en enlace al original en Drive y lo lista debajo. No escribas URLs ni digas que no puedes enseñarlo.";
    }

    // El vino de la carta, lo primero que lee el modelo (antes que las notas de la consulta).
    let anotado = anotarRuta(ll, data);
    // Precio de un producto: debajo, a cuánto saldría con el rappel de ese proveedor (si tiene alguno).
    const rappel = await rappelDeResultado(ll.rpc, data, supabase, ctx);
    if (rappel && anotado && typeof anotado === "object" && !Array.isArray(anotado)) anotado = { rappel, ...anotado };
    if (vino && anotado && typeof anotado === "object" && !Array.isArray(anotado)) anotado = { vino_carta: vino, ...anotado };
    const { data: paraModelo, adjunto } = separarAdjunto(nombre, anotado);
    if (!sinDatos(data)) apuntarConsulta(nombre, args, ctx.consultado);
    return {
      fallo: false,
      adjunto,
      referencias,
      nombrados,
      contenido: recortar(
        JSON.stringify(marcarResultado(nombre, paraModelo, ll.limite, ctx.pregunta)),
        ll.tipo === "rpc" ? ll.maxChars : undefined,
      ),
    };
  } catch (e) {
    const msg = e instanceof Error ? e.message : (e as { message?: string })?.message ?? "error en herramienta";
    console.error(`[chat-facturas] tool ${nombre} fallo:`, msg);

    // Un error de argumentos (fecha mal formateada, rango invertido, falta un
    // parametro) lo puede arreglar el propio modelo reintentando; no es una
    // caida de la base de datos y no debe marcarse como tal.
    const corregible = esErrorCorregible(msg);

    return {
      fallo: !corregible,
      contenido: JSON.stringify({
        error: msg,
        aviso: corregible
          ? "LLAMADA INVALIDA: no se ha consultado nada. Corrige los argumentos y vuelve a llamar " +
            "a la herramienta. NO respondas con cifras de otro periodo ni con el historico completo."
          : "Este dato no se ha podido consultar ahora. Contesta lo demas con normalidad y di solo, " +
            "sin detalles tecnicos, que este dato no lo puedes consultar en este momento; NO des cifras de el.",
      }),
    };
  }
}

// ─── Repetir consultas (revisión diaria, 17/12/2026) ─────────────────────────

/** Una consulta repetida para la revisión: lo que devuelve HOY la misma herramienta con los mismos argumentos. */
export interface ConsultaRepetida {
  nombre: string;
  argumentos: unknown;
  /** El resultado tal cual lo leería el modelo (JSON recortado), o el error. */
  contenido: string;
  fallo: boolean;
}

/**
 * revisar-chat-ia: repite las herramientas que usó una respuesta (nombre y
 * argumentos de la traza guardada) para que el revisor compare la respuesta
 * con los datos reales y no con lo que dijo el chat. Mismo camino que el
 * bucle (asociación, respaldos, notas), sin presupuesto adjunto ni memoria
 * de lo ya consultado. Las que fallan devuelven el error y no paran el resto.
 */
export async function repetirConsultas(o: {
  supabase: Cliente;
  claveOpenAI: string;
  pregunta: string;
  herramientas: ReadonlyArray<{ nombre: string; argumentos: unknown }>;
  usoChat: AcumuladorUso;
  usoEmbed: AcumuladorUso;
  presupuestoMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<ConsultaRepetida[]> {
  const ctx: Ctx = {
    deadline: Date.now() + (o.presupuestoMs ?? 60_000),
    embeddings: new Map(),
    usoChat: o.usoChat,
    usoEmbed: o.usoEmbed,
    pregunta: o.pregunta,
    clave: o.claveOpenAI,
    fetchImpl: o.fetchImpl ?? fetch,
    presupuestoId: null,
    comparacionPrevia: null,
    consultado: nuevoConsultado(),
  };
  const salida: ConsultaRepetida[] = [];
  for (const h of o.herramientas) {
    // Sin memoria entre consultas: cada una se repite entera aunque se parezca a la anterior.
    ctx.consultado = nuevoConsultado();
    const r = await ejecutarTool(h.nombre, h.argumentos ?? {}, o.supabase, ctx);
    salida.push({ nombre: h.nombre, argumentos: h.argumentos ?? {}, contenido: r.contenido, fallo: r.fallo });
  }
  return salida;
}

// ─── Bucle ───────────────────────────────────────────────────────────────────

/**
 * Una pregunta completa: prompt de sistema + historial + pista + bucle de
 * function-calling. Lanza en errores de OpenAI (el handler los traduce a un
 * mensaje para el usuario); el consumo queda en `opciones.uso` igualmente.
 */
export async function ejecutarConversacion(o: OpcionesBucle): Promise<ResultadoBucle> {
  const supabase = o.supabase;
  const f = o.fetchImpl ?? fetch;
  let modelo = o.modelo;
  const mensaje = o.mensaje;

  // ── Prompt caching (11/11/2026) ──
  //  OpenAI cachea el prefijo idéntico: herramientas + prompt de sistema van
  //  primero y SIN fecha (la fecha va en el aviso FECHA, al final, junto a la
  //  pista). Después, el historial, que también se repite entre las rondas
  //  del bucle y entre preguntas de la misma conversación.
  const messages: Mensaje[] = [{ role: "system", content: systemPrompt(FECHA_EN_AVISO) }];
  let historial = recortarHistorial(o.historial);
  // El panel guarda la pregunta antes de llamar: si ya viene al final del historial, no se repite.
  const ultimo = historial[historial.length - 1];
  if (ultimo && ultimo.role === "user" && ultimo.content === mensaje) historial = historial.slice(0, -1);
  messages.push(...mensajesDeHistorial(historial));
  messages.push({ role: "user", content: mensaje });

  // Aviso final (sistema, justo antes de la pregunta): fecha, hilo y pista.
  const aviso: string[] = [`FECHA: hoy es ${o.hoy ?? hoyMadrid()}.`];
  const hilo = pistaDelHilo(historial, String(mensaje));
  if (hilo) aviso.push(hilo);
  // Con el historial sin recortar por tamaño: las respuestas con tabla pesan y el recorte podría dejar fuera la comparación.
  const comparacionPrevia = o.presupuesto ? comparacionPreviaDelHilo(o.historial) : null;
  if (o.presupuesto) {
    const p = o.presupuesto;
    aviso.push(
      `PRESUPUESTO adjunto: «${p.archivo ?? "presupuesto"}»${p.proveedor ? ` de ${p.proveedor}` : ""}, ${p.lineas} lineas. ` +
      (comparacionPrevia
        // Seguimiento (19/11/2026): sin esto el modelo no sabía con qué descuento volver a mirar la tarifa.
        ? `Ya se comparo con descuento ${textoDescuento(comparacionPrevia)}. Si pregunta algo de esta tarifa (que interesa, precios, ` +
          "IVA, un articulo), llama a comparar_presupuesto con ese descuento (salvo que diga otro) y contesta SOLO lo que pregunta."
        : p.proveedor
        ? "Ya se pregunto por el descuento: si el mensaje del usuario lo contesta, llama a comparar_presupuesto."
        : "El fichero no dice el proveedor: ya se pregunto por el proveedor y el descuento; si el mensaje lo contesta, " +
          "llama a comparar_presupuesto con el proveedor que diga (null si no lo dice)."),
    );
  }

  // ── Pista de la pregunta (20261107100000) ──
  //  Que es cada palabra en el catalogo («vino» = familia Vinos), el tema del
  //  turno anterior si esta no trae ninguno («hazme la comparativa») y los
  //  meses recientes incompletos. Va como sistema justo antes de la pregunta.
  //  Si falla, se sigue sin pista.
  try {
    const [actualR, incR] = await Promise.all([
      supabase.rpc("asociar_pregunta_agente", { p_texto: String(mensaje) }),
      supabase.rpc("meses_compras_incompletos", { p_local: null }),
    ]);
    const actual = (actualR.error ? null : actualR.data) as PalabraAsociada[] | null;
    let anterior: PalabraAsociada[] | null = null;
    if (!actual || actual.length === 0) {
      const previa = messages.slice(0, -1).reverse().find((m: Mensaje) => m.role === "user");
      if (previa?.content) {
        const r = await supabase.rpc("asociar_pregunta_agente", { p_texto: String(previa.content) });
        if (!r.error) anterior = r.data as PalabraAsociada[];
      }
    }
    const pista = pistaPregunta(actual, anterior, incR.error ? [] : mesesIncompletosRecientes(incR.data));
    if (pista) aviso.push(pista);
  } catch (e) {
    console.warn("[chat-facturas] pista de la pregunta fallida:", e instanceof Error ? e.message : e);
  }
  messages.splice(messages.length - 1, 0, { role: "system", content: aviso.join("\n") });

  // ── Bucle de function-calling ──
  //  Acotado por tres lados: MAX_PASOS rondas, MAX_TOOL_CALLS_POR_RONDA
  //  herramientas por ronda y un deadline global.
  const ctx: Ctx = {
    deadline: Date.now() + (o.presupuestoMs ?? PRESUPUESTO_MS),
    embeddings: new Map(),
    usoChat: o.uso.usosChat[o.uso.usosChat.length - 1],
    usoEmbed: o.uso.usoEmbed,
    pregunta: String(mensaje),
    clave: o.claveOpenAI,
    fetchImpl: f,
    presupuestoId: o.presupuesto?.id ?? null,
    comparacionPrevia,
    consultado: nuevoConsultado(),
  };
  let respuesta = "";
  let huboFalloDeHerramienta = false;
  let sinRespuesta = false;
  let consultasVacias = 0;
  let consultasConDatos = 0;
  const adjuntos: Adjunto[] = [];
  const referenciasAcum: DocRef[][] = [];
  let tablaPresupuestoFinal: string | null = null;
  const nombradosAcum: DocNombrado[] = [];
  const ayudaAcum: AyudaPanel[] = [];
  const apuntar = (h: HerramientaEjecutada, error?: string, resumen?: ResumenResultado) => {
    o.alEjecutarHerramienta?.(h);
    o.traza?.herramientas.push({
      ...h,
      ...(error ? { error: error.slice(0, 300) } : {}),
      ...(resumen && (resumen.proveedores.length || resumen.productos.length) ? { resumen } : {}),
    });
  };

  // Apunta una herramienta ejecutada (traza, contadores, adjuntos) y deja su resultado en la conversación.
  const anotarEjecutada = (nombre: string, id: string, args: unknown, r: ResultadoTool, duracion_ms: number) => {
    const textoError = (() => { try { const e = JSON.parse(r.contenido).error; return e ? String(e) : ""; } catch { return ""; } })();
    apuntar(
      { nombre, argumentos: args, resultado: r.fallo || textoError ? "fallida" : "completada", duracion_ms },
      textoError || undefined,
      textoError ? undefined : resumenDeResultado(r.contenido),
    );
    if (!r.fallo && !textoError) ayudaAcum.push(ayudaDeResultado(r.contenido));
    if (r.fallo) huboFalloDeHerramienta = true;
    else if (!textoError) { if (resultadoVacio(r.contenido)) consultasVacias++; else consultasConDatos++; }
    if (r.adjunto) adjuntos.push(r.adjunto);
    if (r.tabla) tablaPresupuestoFinal = r.tabla;
    if (r.referencias?.length) referenciasAcum.push(r.referencias);
    if (r.nombrados?.length) nombradosAcum.push(...r.nombrados);
    messages.push({ role: "tool", tool_call_id: id, content: r.contenido });
  };
  let herramientasUsadas = 0;
  let rescatada = false;
  let ia = o.ia ?? null;
  const usoOpenAI = ctx.usoChat;
  if (ia) {
    ctx.usoChat = ia.acumulador;
    o.uso.usosChat.push(ia.acumulador);
    modelo = ia.paso.modelo;
  }
  o.uso.activo = ctx.usoChat;

  for (let paso = 0; paso < MAX_PASOS; paso++) {
    // Se retiran las herramientas en el ultimo paso —o si ya no queda tiempo
    // para ejecutar otra ronda— para forzar que el modelo redacte la respuesta
    // con lo que ya tiene en vez de morir sin contestar.
    const sinTiempo = ctx.deadline - Date.now() < TIMEOUT_OPENAI_MS;
    const esUltimo = paso === MAX_PASOS - 1 || sinTiempo;

    const t0 = Date.now();
    let msg: Mensaje;
    if (ia) {
      // ── Ronda por Claude (_shared/ia/pasoChatClaude.ts): mismas TOOLS; en el último paso, tool_choice "none" ──
      let r: Awaited<ReturnType<PasoChatIa>>;
      try {
        r = await ia.paso({
          mensajes: messages,
          herramientas: TOOLS,
          sinHerramientas: esUltimo,
          maxTokensTexto: o.presupuesto ? MAX_TOKENS_PRESUPUESTO : MAX_TOKENS_RESPUESTA,
          timeoutMs: msRestantes(ctx),
        });
      } catch (e) {
        // Un refusal trae el usage de la respuesta (facturada): se suma; si no, cuenta la llamada.
        const usageFallo = usageDeError(e) as unknown as UsageBruto | null;
        ctx.usoChat.sumar(usageFallo ?? undefined);
        o.traza?.llamadas.push({ modelo, usage: usageFallo, ms: Date.now() - t0 });
        if (paso === 0 && (e as { repetirConOpenAI?: boolean })?.repetirConOpenAI) {
          console.warn(`[chat-facturas] ${(e as Error).message}; se repite con OpenAI (${o.modelo})`);
          ctx.usoChat.marcarError();
          ia = null;
          modelo = o.modelo;
          ctx.usoChat = usoOpenAI;
          o.uso.activo = ctx.usoChat;
          paso--;
          continue;
        }
        throw e;
      }
      ctx.usoChat.sumar(r.usage as unknown as UsageBruto);
      o.traza?.llamadas.push({ modelo: r.modelo, usage: r.usage as unknown as UsageBruto, ms: Date.now() - t0 });
      modelo = r.modelo;
      msg = r.msg;
      messages.push(msg);
    } else {
    const res = await fetchConTimeout(f, `${OPENAI}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${ctx.clave}` },
      body: JSON.stringify({
        model: modelo,
        messages,
        prompt_cache_key: o.claveCache ?? CLAVE_CACHE_POR_DEFECTO,
        ...parametrosModelo(modelo, o.presupuesto ? MAX_TOKENS_PRESUPUESTO : MAX_TOKENS_RESPUESTA),
        ...(o.parametrosExtra ?? {}),
        ...(esUltimo ? {} : { tools: TOOLS }),
      }),
    }, msRestantes(ctx));

    if (!res.ok) {
      const cuerpo = await res.text();
      if (paso === 0 && o.respaldo && o.respaldo !== modelo && esErrorDeModelo(res.status, cuerpo)) {
        console.warn(`[chat-facturas] ${modelo} rechazado (${res.status}); se usa el respaldo ${o.respaldo}`);
        ctx.usoChat.sumar(undefined);
        o.traza?.llamadas.push({ modelo, usage: null, ms: Date.now() - t0 });
        modelo = o.respaldo;
        ctx.usoChat = o.uso.nuevoAcumuladorChat(modelo);
        o.uso.usosChat.push(ctx.usoChat);
        o.uso.activo = ctx.usoChat;
        paso--;
        continue;
      }
      throw new Error(`OpenAI chat ${res.status}: ${cuerpo}`);
    }
    const respuestaJson = await res.json();
    ctx.usoChat.sumar(respuestaJson.usage);
    o.traza?.llamadas.push({ modelo, usage: respuestaJson.usage ?? null, ms: Date.now() - t0 });
    msg = respuestaJson.choices[0].message;
    messages.push(msg);
    }

    if (!esUltimo && msg.tool_calls?.length > 0) {
      herramientasUsadas += msg.tool_calls.length;
      const atendidas = msg.tool_calls.slice(0, MAX_TOOL_CALLS_POR_RONDA);
      // En paralelo (17/11/2026): «precio de X y de Y» son dos o tres consultas
      // independientes y en serie se sumaban sus tiempos. Los resultados se
      // apuntan después, en el orden en que el modelo las pidió.
      const ejecutadas = await Promise.all(atendidas.map(async (tc: Mensaje) => {
        let args = {};
        try { args = JSON.parse(tc.function.arguments || "{}"); } catch { /* el modelo mando JSON invalido */ }
        const inicioTool = Date.now();
        const r = await ejecutarTool(tc.function.name, args, supabase, ctx);
        return { tc, args, r, duracion_ms: Date.now() - inicioTool };
      }));
      for (const { tc, args, r, duracion_ms } of ejecutadas) anotarEjecutada(tc.function.name, tc.id, args, r, duracion_ms);
      // La API exige una respuesta por cada tool_call emitida: las que se
      // descartan por el tope tienen que contestarse igualmente.
      for (const tc of msg.tool_calls.slice(MAX_TOOL_CALLS_POR_RONDA)) {
        apuntar({ nombre: tc.function?.name ?? "consulta", argumentos: {}, resultado: "no_ejecutada", duracion_ms: 0 });
        console.warn(`[chat-facturas] tool_call descartada por tope de ronda: ${tc.function?.name}`);
        messages.push({
          role: "tool",
          tool_call_id: tc.id,
          content: JSON.stringify({
            error: `Se ha superado el tope de ${MAX_TOOL_CALLS_POR_RONDA} herramientas por ronda.`,
            aviso: "Esta llamada NO se ha ejecutado. Si necesitas ese dato, pidelo en la " +
                   "siguiente ronda. No inventes su resultado.",
          }),
        });
      }
      continue;
    }

    // «Solo puedo consultar facturas…» sin haber consultado nada («Pago de cursus precio», 29/11/2026):
    // antes de darla por buena se busca lo que nombra la pregunta. Si hay compras —o era una pregunta
    // de precio, que al menos lleva nombres parecidos—, el modelo redacta con ese resultado.
    const aRescatar = !esUltimo && !rescatada && herramientasUsadas === 0 && !o.presupuesto
      ? productoARescatar(mensaje, msg.content)
      : null;
    if (aRescatar) {
      rescatada = true;
      const args = { producto: aRescatar, desde: null, hasta: null, tipo: null, orden: null, excluir: null, unidad: null, proveedor: null };
      const inicioTool = Date.now();
      const r = await ejecutarTool("compras_producto", args, supabase, ctx);
      if (!r.fallo && (!resultadoVacio(r.contenido) || esPreguntaDePrecio(mensaje))) {
        messages.pop(); // la negativa
        const id = "rescate_1";
        messages.push({ role: "assistant", content: null, tool_calls: [{ id, type: "function", function: { name: "compras_producto", arguments: JSON.stringify(args) } }] });
        anotarEjecutada("compras_producto", id, args, r, Date.now() - inicioTool);
        herramientasUsadas++;
        continue;
      }
    }

    respuesta = msg.content || "";
    break;
  }

  if (tablaPresupuestoFinal) {
    // La tabla del presupuesto va siempre completa debajo del comentario del modelo.
    respuesta = `${respuesta.trim() || "Esta es la comparación de la tarifa con lo que compras:"}\n\n${tablaPresupuestoFinal}`;
  }

  if (!respuesta.trim()) {
    // El modelo agoto los pasos sin redactar. Mejor decirlo que devolver vacio.
    sinRespuesta = true;
    respuesta = huboFalloDeHerramienta
      ? "No he podido consultar las facturas: la consulta ha tardado demasiado o no estaba disponible. Pulsa «Reintentar» y la vuelvo a lanzar."
      : "No he conseguido resolver la consulta. Prueba a preguntarlo de forma mas concreta, por ejemplo indicando un proveedor, un numero de documento o un mes.";
  }

  // Primero los documentos que la respuesta nombra (con su enlace a Drive);
  // luego, como hasta ahora, los de filtrar_documentos y variacion_precios.
  const citados = respuesta.trim() ? await referenciasDeNombrados(nombradosEnRespuesta(nombradosAcum, respuesta), supabase) : [];
  const refs = unirReferencias([citados, ...referenciasAcum]);
  if (refs.length > 0 && respuesta.trim()) adjuntos.push({ tipo: "documentos", datos: refs });

  return { respuesta, adjuntos, modelo, huboFalloDeHerramienta, sinRespuesta, sinDatos: consultasVacias > 0 && consultasConDatos === 0, ayuda: unirAyuda(ayudaAcum) };
}
