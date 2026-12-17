// ============================================================================
//  chat-web · reglas de la ruta Claude del bucle (revisión del 17/12/2026)
// ----------------------------------------------------------------------------
//  TS puro (sin el SDK; solo tipos), para probarlo en vitest. index.ts lo usa
//  cuando IA_PROVEEDOR_CHAT_WEB=anthropic:
//
//    · Tiempos: chat-web es público y su `finally` (chat_web_cerrar_uso)
//      tiene que ejecutarse siempre. Cada paso de Claude sale con un timeout
//      de TIMEOUT_PASO_CLAUDE_MS (o lo que quede del plazo global
//      PLAZO_CLAUDE_MS, si es menos) y SIN reintentos (pasoChatClaude no
//      reintenta cuando recibe timeoutMs). Sin margen, se corta con Error y la
//      petición contesta el mensaje genérico.
//    · Errores: un refusal de Claude NO se repite con OpenAI (permitiría
//      saltarse la negativa): mensaje genérico. Solo un 429/5xx en el primer
//      paso (sin herramientas ejecutadas aún) se repite con OpenAI.
//    · max_tokens: si Claude se cortó a mitad de una herramienta, su texto es
//      un preámbulo («Voy a mirar la carta…»), no una respuesta: genérico.
//    · Uso: el usage de Anthropic (input_tokens va SIN la caché) se suma al
//      acumulador de chat-web, también el de un refusal.
// ============================================================================

import type { ResultadoPaso, UsageClaude } from "../_shared/ia/pasoChatClaude.ts";

/** Plazo de todos los pasos de Claude de una petición (el worker muere a los 150 s). */
export const PLAZO_CLAUDE_MS = 100_000;
/** Timeout de cada paso de Claude (un solo intento). */
export const TIMEOUT_PASO_CLAUDE_MS = 25_000;
/** Por debajo de este margen no se lanza otro paso. */
export const MARGEN_MINIMO_MS = 2_000;

export interface UsoChatWeb {
  prompt: number;
  cached: number;
  cacheWrite: number;
  completion: number;
  llamadas: number;
}

/** Timeout del próximo paso; lanza «timeout» si ya no queda margen dentro de `limite`. */
export function timeoutDelPaso(limite: number, ahora: number = Date.now()): number {
  const queda = limite - ahora;
  if (queda < MARGEN_MINIMO_MS) throw new Error("timeout: plazo de Claude agotado en chat-web");
  return Math.min(TIMEOUT_PASO_CLAUDE_MS, queda);
}

/** Suma un usage de Anthropic (o nada) al acumulador de chat-web. */
export function sumarUsageClaude(uso: UsoChatWeb, u: UsageClaude | null | undefined): void {
  if (!u) return;
  uso.prompt += u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens;
  uso.cached += u.cache_read_input_tokens;
  uso.cacheWrite += u.cache_creation_input_tokens;
  uso.completion += u.output_tokens;
}

/**
 * Qué hacer cuando un paso de Claude lanza: "openai" (repetir con OpenAI)
 * solo ante 429/5xx en el primer paso; "generico" en todo lo demás, refusal
 * incluido.
 */
export function trasErrorClaude(e: unknown, paso: number): "openai" | "generico" {
  const err = e as { repetirConOpenAI?: boolean; motivo?: string } | null;
  if (!err?.repetirConOpenAI) return "generico";
  if (err.motivo === "refusal") return "generico";
  return paso === 0 ? "openai" : "generico";
}

export type DecisionPaso =
  | { tipo: "herramientas" }
  | { tipo: "respuesta"; texto: string | null }
  | { tipo: "generico"; motivo: string };

/** Qué hacer con la respuesta de un paso de Claude. */
export function decidirPaso(r: Pick<ResultadoPaso, "msg" | "cortada">, ultimoPaso: boolean): DecisionPaso {
  if (r.cortada === "herramienta") {
    return { tipo: "generico", motivo: "Claude se cortó por max_tokens a mitad de una herramienta" };
  }
  if (r.msg.tool_calls?.length && !ultimoPaso) return { tipo: "herramientas" };
  const texto = typeof r.msg.content === "string" && r.msg.content.trim() ? r.msg.content : null;
  return { tipo: "respuesta", texto };
}
