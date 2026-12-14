// ============================================================================
//  IA · cliente común OpenAI / Claude (fase 1 de la migración, 12/12/2026)
// ----------------------------------------------------------------------------
//  generarJson / generarTexto deciden el proveedor con el interruptor de la
//  función (IA_PROVEEDOR_<FUNCION>, ver config.ts):
//
//    · openai (por defecto): se ejecuta `openai()`, que es el código de
//      siempre de la función, sin tocar. Ni se crea el cliente de Anthropic.
//    · anthropic: Claude Haiku 5.5 con el SDK oficial, `output_config.effort`
//      "low" y, en JSON, `output_config.format` con el esquema. Sin
//      temperature ni top_p (Haiku 5.5 los rechaza) y sin prefill.
//
//  Vuelta a OpenAI (se repite la petición con `openai()` y queda un
//  console.warn «[ia] … se repite con OpenAI»; la fila de Claude en ia_uso
//  queda con estado «error»):
//    · stop_reason "refusal" (Haiku 5.5 no tiene respaldo del lado del servidor);
//    · error 429 o 5xx cuando el SDK ya ha agotado sus reintentos;
//    · interruptor en anthropic pero sin clave de Anthropic.
//  Cualquier otro fallo (400, 401, max_tokens, JSON roto, sin respuesta) se
//  lanza como Error y lo trata la función igual que un fallo de OpenAI.
//
//  El consumo de Claude se registra en ia_uso con proveedor "anthropic" y el
//  modelo real: en el acumulador que pase la función (registro.acumulador, y
//  lo vuelca ella en su finally) o, si no pasa ninguno, aquí mismo.
// ============================================================================

import Anthropic from "npm:@anthropic-ai/sdk@1.20.0";
import { AcumuladorUso, type OpcionesRegistro, registrarUso, type UsageBruto } from "../registrar-uso-ia.ts";
import { claveAnthropic, envDeDeno, type LectorEnv, MODELO_CLAUDE, proveedorDeFuncion, variableProveedor } from "./config.ts";
import { type EsquemaJson, extraerJson, formatoClaude } from "./esquema.ts";

export { MODELO_CLAUDE };

export interface MensajeIa {
  role: "user" | "assistant";
  content: string;
}

/** Lo que devuelve Claude, para que la función lo convierta a su forma de siempre. */
export interface RespuestaClaude {
  /** Texto de la respuesta (los bloques `text`, sin los de razonamiento). */
  texto: string;
  /** JSON ya parseado (solo en generarJson). */
  datos: unknown;
  modelo: string;
  proveedor: "anthropic";
}

export interface DependenciasIa {
  env?: LectorEnv;
  /** fetch del SDK de Anthropic (tests). */
  fetch?: typeof fetch;
  registrar?: (uso: AcumuladorUso, opciones: OpcionesRegistro) => Promise<void>;
  /** Reintentos del SDK ante 408/409/429/5xx (2 por defecto). */
  maxReintentos?: number;
  timeoutMs?: number;
  avisar?: (mensaje: string) => void;
}

export interface PeticionIa<T> {
  /** Nombre de la Edge Function: decide el interruptor y la clave. */
  funcion: string;
  sistema: string;
  /** Turnos de usuario/asistente; el último debe ser del usuario. */
  mensajes: MensajeIa[];
  /** Tope de salida de Claude (incluye su razonamiento). 4096 por defecto. */
  maxTokens?: number;
  /** Ruta OpenAI: el código de siempre de la función. */
  openai: () => Promise<T>;
  /** Convierte la respuesta de Claude a lo mismo que devuelve `openai`. */
  desdeClaude: (r: RespuestaClaude) => T;
  registro?: {
    disparador?: string | null;
    cliente?: OpcionesRegistro["cliente"];
    /** Acumulador de Claude que registra la propia función (si no, se registra aquí). */
    acumulador?: AcumuladorUso;
  };
  deps?: DependenciasIa;
}

/** La petición a Claude no sale y hay que repetirla con OpenAI. */
class CambioAOpenAI extends Error {}

/** Separa los mensajes `system` de un historial estilo OpenAI (Claude los quiere aparte). */
export function separarSistema(
  mensajes: ReadonlyArray<{ role: string; content: string }>,
): { sistema: string; mensajes: MensajeIa[] } {
  const sistema = mensajes.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  const resto = mensajes
    .filter((m) => m.role !== "system")
    .map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: m.content }) as MensajeIa);
  return { sistema, mensajes: resto };
}

export function generarJson<T>(p: PeticionIa<T> & { esquema?: EsquemaJson }): Promise<T> {
  return generar(p, p.esquema ?? null, true);
}

export function generarTexto<T>(p: PeticionIa<T>): Promise<T> {
  return generar(p, null, false);
}

async function generar<T>(p: PeticionIa<T>, esquema: EsquemaJson | null, json: boolean): Promise<T> {
  const deps = p.deps ?? {};
  const env = deps.env ?? envDeDeno;
  if (proveedorDeFuncion(p.funcion, env) !== "anthropic") return p.openai();

  const avisar = deps.avisar ?? ((m: string) => console.warn(m));
  const clave = claveAnthropic(p.funcion, env);
  if (!clave) {
    avisar(`[ia] ${p.funcion}: ${variableProveedor(p.funcion)}=anthropic pero no hay ANTHROPIC_API_KEY; se usa OpenAI`);
    return p.openai();
  }

  let respuesta: RespuestaClaude;
  try {
    respuesta = await llamarClaude(p, clave, esquema, json, deps);
  } catch (e) {
    if (e instanceof CambioAOpenAI) {
      avisar(`[ia] ${p.funcion}: Claude ${e.message}; se repite con OpenAI`);
      return p.openai();
    }
    throw e;
  }
  return p.desdeClaude(respuesta);
}

async function llamarClaude<T>(
  p: PeticionIa<T>,
  clave: string,
  esquema: EsquemaJson | null,
  json: boolean,
  deps: DependenciasIa,
): Promise<RespuestaClaude> {
  const propio = !p.registro?.acumulador;
  const uso = p.registro?.acumulador ?? new AcumuladorUso(p.funcion, MODELO_CLAUDE, "chat", "anthropic");
  const t0 = Date.now();
  try {
    const cliente = new Anthropic({
      apiKey: clave,
      maxRetries: deps.maxReintentos ?? 2,
      timeout: deps.timeoutMs ?? 60_000,
      ...(deps.fetch ? { fetch: deps.fetch } : {}),
    });

    let res: Anthropic.Message;
    try {
      res = await cliente.messages.create({
        model: MODELO_CLAUDE,
        max_tokens: p.maxTokens ?? 4096,
        system: p.sistema,
        messages: p.mensajes,
        output_config: {
          effort: "low",
          ...(esquema ? { format: formatoClaude(esquema) } : {}),
        },
      });
    } catch (e) {
      // La llamada se ha intentado: cuenta aunque no traiga usage.
      uso.sumar(null);
      if (e instanceof Anthropic.APIError && typeof e.status === "number") {
        if (e.status === 429 || e.status >= 500) throw new CambioAOpenAI(`respondió ${e.status} tras los reintentos`);
        throw new Error(`Claude ${e.status}: ${e.message}`.slice(0, 400));
      }
      throw new Error(`Claude no respondió: ${(e as Error)?.message ?? e}`.slice(0, 400));
    }

    uso.sumar(res.usage as unknown as UsageBruto);

    // Siempre stop_reason antes de leer content.
    if (res.stop_reason === "refusal") {
      const categoria = res.stop_details?.category;
      throw new CambioAOpenAI(`rechazó la petición (refusal${categoria ? `: ${categoria}` : ""})`);
    }
    if (res.stop_reason === "max_tokens") {
      throw new Error("Claude cortó la respuesta por el tope de tokens (max_tokens)");
    }

    const texto = res.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("");
    if (!texto.trim()) throw new Error("Claude devolvió una respuesta vacía");

    return { texto, datos: json ? extraerJson(texto) : null, modelo: res.model || MODELO_CLAUDE, proveedor: "anthropic" };
  } catch (e) {
    uso.marcarError();
    throw e;
  } finally {
    if (propio) {
      await (deps.registrar ?? registrarUso)(uso, {
        disparador: p.registro?.disparador ?? null,
        duracionMs: Date.now() - t0,
        cliente: p.registro?.cliente ?? null,
      });
    }
  }
}
