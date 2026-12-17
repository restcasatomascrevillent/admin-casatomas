// ============================================================================
//  clasificar-productos · llamada al modelo (OpenAI de siempre o Claude)
// ----------------------------------------------------------------------------
//  17/12/2026 (fase 2 OpenAI → Anthropic): la llamada de index.ts, tal cual,
//  envuelta en generarJson (_shared/ia/cliente.ts). Con el interruptor
//  IA_PROVEEDOR_CLASIFICAR_PRODUCTOS ausente se usa OpenAI como siempre; con
//  «anthropic», Claude (modelo de la tabla de config.ts: Sonnet 5.5) con el
//  mismo esquema y la clave del proceso «ocr» (ANTHROPIC_API_KEY_OCR o la
//  general). El consumo de Claude va en su propio acumulador (usoClaude), que
//  registra index.ts junto al de OpenAI.
// ============================================================================

import { claveOpenAI } from "../_shared/clave-openai.ts";
import { type DependenciasIa, generarJson, separarSistema } from "../_shared/ia/cliente.ts";
import type { EsquemaJson } from "../_shared/ia/esquema.ts";
import type { AcumuladorUso } from "../_shared/registrar-uso-ia.ts";

// Igual que FUNCION de clasificacion.ts (no se importa: este módulo no arrastra
// clasificacion.ts a los tests de Deno).
const FUNCION = "clasificar-productos";

/** Forma de ESQUEMA_CLASIFICACION (json_schema de OpenAI). */
export interface EsquemaOpenAI {
  name: string;
  strict?: boolean;
  schema: unknown;
}

/**
 * `type: ["integer", "null"]` → `anyOf: [{ type: "integer" }, { type: "null" }]`
 * (la forma que seguro admiten las salidas estructuradas de Claude). No muta.
 */
export function sinTiposEnLista(esquema: unknown): unknown {
  if (Array.isArray(esquema)) return esquema.map(sinTiposEnLista);
  if (!esquema || typeof esquema !== "object") return esquema;
  const salida: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(esquema as Record<string, unknown>)) salida[k] = sinTiposEnLista(v);
  if (Array.isArray(salida.type)) {
    const tipos = salida.type as string[];
    delete salida.type;
    salida.anyOf = tipos.map((t) => ({ type: t }));
  }
  return salida;
}

export interface OpcionesLlamada {
  /** Modelo de OpenAI (ia_modelo_funcion o el de código). */
  modelo: string;
  /** Acumulador de OpenAI (el de siempre). */
  uso: AcumuladorUso;
  /** Acumulador de Claude (acumuladorClaude(FUNCION)); lo registra quien llama. */
  usoClaude: AcumuladorUso;
  /** fetch de la llamada a OpenAI (tests). */
  fetchOpenAI?: typeof fetch;
  deps?: DependenciasIa;
}

export function crearLlamarModelo(o: OpcionesLlamada) {
  const f = o.fetchOpenAI ?? fetch;
  return (mensajes: { role: string; content: string }[], esquema: EsquemaOpenAI): Promise<unknown> =>
    generarJson<unknown>({
      funcion: FUNCION,
      ...separarSistema(mensajes),
      esquema: sinTiposEnLista(esquema.schema) as EsquemaJson,
      // La de siempre, sin cambios.
      openai: async () => {
        const res = await f("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${claveOpenAI("ocr", o.deps?.env)}` },
          body: JSON.stringify({
            model: o.modelo,
            max_completion_tokens: 16000,
            response_format: { type: "json_schema", json_schema: esquema },
            messages: mensajes,
          }),
        });
        const json = await res.json().catch(() => null);
        o.uso.sumar(json?.usage);
        if (!res.ok) throw new Error(`OpenAI ${res.status}: ${JSON.stringify(json)?.slice(0, 300)}`);
        const choice = json?.choices?.[0];
        if (choice?.message?.refusal) throw new Error(`El modelo rechazó clasificar: ${choice.message.refusal}`);
        if (choice?.finish_reason === "length") throw new Error("La respuesta del modelo se cortó por el límite de tokens");
        return JSON.parse(choice?.message?.content ?? "null");
      },
      desdeClaude: (r) => r.datos,
      registro: { acumulador: o.usoClaude },
      deps: o.deps,
    });
}
