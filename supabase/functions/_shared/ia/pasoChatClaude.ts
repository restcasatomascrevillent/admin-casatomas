// ============================================================================
//  Un paso de Chat Completions servido por Claude (17/12/2026)
// ----------------------------------------------------------------------------
//  Lo usan los dos bucles de function-calling que ya existen (chat-facturas/
//  bucle.ts y chat-web/index.ts) cuando su interruptor IA_PROVEEDOR_<FUNCION>
//  está en «anthropic». Por qué no conversarConHerramientas de _shared/ia: los
//  dos bucles tienen lógica que el bucle común no tiene y que no se puede
//  perder (tope de herramientas por ronda, último paso SIN herramientas para
//  obligar a redactar, deadline global, rescate de una negativa con una
//  consulta inyectada, historial reconstruido con tool_calls, aviso de sistema
//  antes de la pregunta). Así el bucle es el MISMO y solo cambia quién
//  contesta cada ronda:
//
//    · entra el `messages` de Chat Completions (system/user/assistant con
//      tool_calls/tool) y las TOOLS de OpenAI;
//    · se traduce a Claude: todos los `system` van al sistema de arriba (el
//      primero, el prompt fijo, con cache_control; los avisos variables
//      detrás), tool_calls → tool_use, tool → tool_result (los de una misma
//      ronda en un solo mensaje), y las respuestas anteriores de Claude se
//      reenvían ENTERAS (`_claude`, razonamiento incluido);
//    · sale un mensaje de asistente con la forma de OpenAI ({ content,
//      tool_calls }) más `_claude`, y el usage de Anthropic.
//
//  Herramientas: siempre se mandan (Claude exige las definiciones si el
//  historial trae tool_use); «sin herramientas» = tool_choice "none". Sin
//  strict: los esquemas de OpenAI usan ["string","null"] en todo y la
//  validación de verdad la hacen prepararLlamada/ejecutarTool.
//
//  Modelo, esfuerzo y clave: _shared/ia/config.ts (chat-facturas: Opus 5.5,
//  clave ANTHROPIC_API_KEY_CHAT; chat-web: Sonnet 5.5, ANTHROPIC_API_KEY_CHATWEB).
//  `max_tokens` = tope de texto de la función + margen para el razonamiento
//  (los modelos 5.5 piensan siempre y el razonamiento cuenta en max_tokens).
//
//  Errores: 429/5xx (tras los reintentos del SDK) y refusal se marcan con
//  `repetirConOpenAI`: el bucle, SOLO en el primer paso (aún no se ha ejecutado
//  ninguna herramienta), repite con OpenAI. El resto, Error «Claude …».
// ============================================================================

import Anthropic from "npm:@anthropic-ai/sdk@1.20.0";
import {
  claveAnthropic,
  envDeDeno,
  esfuerzoDeFuncion,
  type LectorEnv,
  modeloDeFuncion,
  proveedorDeFuncion,
  variableProveedor,
} from "./config.ts";

// deno-lint-ignore no-explicit-any
type Json = any;

/** Mensaje de asistente con la forma de Chat Completions (+ el content original de Claude). */
export interface MensajeAsistenteIa {
  role: "assistant";
  content: string | null;
  tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[];
  /** Content entero de Claude: se reenvía tal cual en las rondas siguientes. */
  _claude?: Anthropic.ContentBlock[];
}

export interface UsageClaude {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: number;
  cache_creation_input_tokens: number;
}

export interface PeticionPaso {
  // deno-lint-ignore no-explicit-any
  mensajes: any[];
  /** TOOLS de OpenAI ({ type: "function", function: { name, description, parameters } }). */
  // deno-lint-ignore no-explicit-any
  herramientas: any[];
  /** true: el modelo no puede pedir más herramientas (tool_choice "none"). */
  sinHerramientas: boolean;
  /** Tope de TEXTO de la respuesta (el de OpenAI); se le suma el margen de razonamiento. */
  maxTokensTexto: number;
  timeoutMs?: number;
}

export interface ResultadoPaso {
  msg: MensajeAsistenteIa;
  usage: UsageClaude;
  modelo: string;
}

export type PasoChatIa = ((p: PeticionPaso) => Promise<ResultadoPaso>) & { readonly modelo: string };

/** Error de Claude que permite repetir con OpenAI (si aún no se ha ejecutado ninguna herramienta). */
export class ErrorClaudeRepetible extends Error {
  readonly repetirConOpenAI = true;
}

export interface OpcionesPasoClaude {
  /** Tokens para el razonamiento además del texto (por defecto 4.000). */
  margenRazonamiento?: number;
  env?: LectorEnv;
  fetch?: typeof fetch;
  maxReintentos?: number;
  avisar?: (m: string) => void;
}

const ent = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);

/** TOOLS de OpenAI → herramientas de Claude (mismo nombre, descripción y esquema; sin strict). */
// deno-lint-ignore no-explicit-any
export function herramientasParaClaude(tools: any[]): Anthropic.Tool[] {
  return (tools ?? []).filter((t) => t?.function?.name).map((t) => ({
    name: t.function.name,
    description: t.function.description ?? "",
    input_schema: (t.function.parameters ?? { type: "object", properties: {} }) as Anthropic.Tool.InputSchema,
  }));
}

function argumentos(texto: unknown): unknown {
  if (typeof texto !== "string" || !texto.trim()) return {};
  try {
    const v = JSON.parse(texto);
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

/** Texto plano de un content de OpenAI (string o partes de texto). */
function textoDe(c: unknown): string {
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return c.map((p) => (typeof p?.text === "string" ? p.text : "")).join("\n");
  return "";
}

/**
 * messages de Chat Completions → { sistema, mensajes } de Claude. Ver la
 * cabecera. Los system se juntan arriba en orden (el primero con cache_control).
 */
// deno-lint-ignore no-explicit-any
export function traducirMensajes(mensajes: any[]): { sistema: Anthropic.TextBlockParam[]; mensajes: Anthropic.MessageParam[] } {
  const sistema: Anthropic.TextBlockParam[] = [];
  const salida: Anthropic.MessageParam[] = [];
  let resultados: Anthropic.ToolResultBlockParam[] = [];
  const cerrarResultados = () => {
    if (resultados.length > 0) salida.push({ role: "user", content: resultados });
    resultados = [];
  };
  for (const m of mensajes ?? []) {
    if (!m || typeof m !== "object") continue;
    if (m.role === "system" || m.role === "developer") {
      const t = textoDe(m.content);
      if (t) sistema.push({ type: "text", text: t });
      continue;
    }
    if (m.role === "tool") {
      const contenido = typeof m.content === "string" && m.content.length > 0 ? m.content : textoDe(m.content) || '""';
      resultados.push({ type: "tool_result", tool_use_id: String(m.tool_call_id), content: contenido });
      continue;
    }
    cerrarResultados();
    if (m.role === "assistant") {
      if (Array.isArray(m._claude) && m._claude.length > 0) {
        salida.push({ role: "assistant", content: m._claude });
        continue;
      }
      const bloques: Array<Anthropic.TextBlockParam | Anthropic.ToolUseBlockParam> = [];
      const t = textoDe(m.content);
      if (t.trim()) bloques.push({ type: "text", text: t });
      for (const tc of m.tool_calls ?? []) {
        if (!tc?.function?.name) continue;
        bloques.push({ type: "tool_use", id: String(tc.id), name: tc.function.name, input: argumentos(tc.function.arguments) });
      }
      if (bloques.length > 0) salida.push({ role: "assistant", content: bloques });
      continue;
    }
    if (m.role === "user") {
      const t = textoDe(m.content);
      if (t) salida.push({ role: "user", content: t });
    }
  }
  cerrarResultados();
  if (sistema.length > 0) sistema[0] = { ...sistema[0], cache_control: { type: "ephemeral" } };
  return { sistema, mensajes: salida };
}

/** Respuesta de Claude → mensaje de asistente de Chat Completions. */
export function mensajeDesdeClaude(content: Anthropic.ContentBlock[]): MensajeAsistenteIa {
  const texto = content.filter((b): b is Anthropic.TextBlock => b.type === "text").map((b) => b.text).join("");
  const usos = content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
  return {
    role: "assistant",
    content: texto.trim() ? texto : null,
    ...(usos.length > 0
      ? {
        tool_calls: usos.map((b) => ({
          id: b.id,
          type: "function" as const,
          function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) },
        })),
      }
      : {}),
    _claude: content,
  };
}

/**
 * Paso de Claude para `funcion`, o null si su interruptor no está en
 * anthropic (o falta la clave de Anthropic: aviso y se queda en OpenAI).
 */
export function crearPasoClaude(funcion: string, o: OpcionesPasoClaude = {}): PasoChatIa | null {
  const env = o.env ?? envDeDeno;
  if (proveedorDeFuncion(funcion, env) !== "anthropic") return null;
  const clave = claveAnthropic(funcion, env);
  if (!clave) {
    (o.avisar ?? ((m: string) => console.warn(m)))(
      `[ia] ${funcion}: ${variableProveedor(funcion)}=anthropic pero no hay ANTHROPIC_API_KEY; se usa OpenAI`,
    );
    return null;
  }
  const modelo = modeloDeFuncion(funcion, env);
  const esfuerzo = esfuerzoDeFuncion(funcion, env, modelo);
  const margen = o.margenRazonamiento ?? 4000;
  const cliente = new Anthropic({
    apiKey: clave,
    maxRetries: o.maxReintentos ?? 2,
    timeout: 120_000,
    ...(o.fetch ? { fetch: o.fetch } : {}),
  });

  const paso = async (p: PeticionPaso): Promise<ResultadoPaso> => {
    const { sistema, mensajes } = traducirMensajes(p.mensajes);
    const tools = herramientasParaClaude(p.herramientas);
    let res: Anthropic.Message;
    try {
      res = await cliente.messages.create({
        model: modelo,
        max_tokens: Math.max(1, p.maxTokensTexto) + margen,
        system: sistema,
        messages: mensajes,
        output_config: { effort: esfuerzo },
        // Caché automática del historial, que crece entre rondas.
        cache_control: { type: "ephemeral" },
        ...(tools.length > 0 ? { tools, tool_choice: { type: p.sinHerramientas ? "none" as const : "auto" as const } } : {}),
      }, p.timeoutMs ? { timeout: p.timeoutMs } : undefined);
    } catch (e) {
      if (e instanceof Anthropic.APIError && typeof e.status === "number") {
        if (e.status === 429 || e.status >= 500) throw new ErrorClaudeRepetible(`Claude ${e.status}: ${e.message}`.slice(0, 400));
        throw new Error(`Claude ${e.status}: ${e.message}`.slice(0, 400));
      }
      throw new Error(`Claude no respondió: ${(e as Error)?.message ?? e}`.slice(0, 400));
    }
    if (res.stop_reason === "refusal") {
      const cat = (res as Json).stop_details?.category;
      throw new ErrorClaudeRepetible(`Claude rechazó la petición (refusal${cat ? `: ${cat}` : ""})`);
    }
    const msg = mensajeDesdeClaude(res.content);
    // max_tokens: como OpenAI con su tope, vale el texto que haya; sin texto ni herramientas, error.
    if (res.stop_reason === "max_tokens" && !msg.content && !msg.tool_calls?.length) {
      throw new Error("Claude cortó la respuesta por el tope de tokens (max_tokens) sin texto");
    }
    if (res.stop_reason === "max_tokens") {
      // Una herramienta a medias no se ejecuta; y sin su tool_use en el historial (se rehace con el texto).
      delete msg.tool_calls;
      delete msg._claude;
    }
    const u = (res.usage ?? {}) as Json;
    return {
      msg,
      modelo: res.model || modelo,
      usage: {
        input_tokens: ent(u.input_tokens),
        output_tokens: ent(u.output_tokens),
        cache_read_input_tokens: ent(u.cache_read_input_tokens),
        cache_creation_input_tokens: ent(u.cache_creation_input_tokens),
      },
    };
  };
  return Object.assign(paso, { modelo });
}
