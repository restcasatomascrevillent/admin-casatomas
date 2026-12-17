// ============================================================================
//  OCR · interruptor OpenAI / Claude de las llamadas de visión (17/12/2026)
// ----------------------------------------------------------------------------
//  crearViaIaOcr(funcion) devuelve la envoltura `ia` de crearClienteOpenAI
//  (openai.ts). Cada llamada de visión/texto (lectura, relectura, pie,
//  contador) pasa por generarJson de _shared/ia/cliente.ts:
//
//    · IA_PROVEEDOR_<FUNCION> sin poner (o ≠ anthropic): `openai()`, el
//      código de siempre, sin tocar. Ni se convierten los mensajes.
//    · anthropic: Claude (Sonnet 5.5 por defecto para el OCR, ver
//      _shared/ia/config.ts) con el MISMO prompt y el MISMO esquema de
//      Structured Outputs (el `schema` del json_schema de OpenAI; el cliente
//      lo adapta con esquemaParaClaude). Imagen/PDF con mensajesDesdeOpenAI.
//
//  Vuelve a OpenAI (aviso en el log) además de los casos del cliente común:
//    · mensajes que Claude no admite (HEIC/HEIF u otro formato de imagen: el
//      OCR no los convierte antes, así que esas lecturas van por OpenAI);
//    · un 400 de Claude por el esquema (compilación de la gramática de
//      salidas estructuradas): con el esquema grande del documento puede
//      pasar y no debe tumbar la lectura.
//
//  El gasto de Claude no lo registra el cliente común: se le pasa un
//  acumulador propio y aquí se convierte en GastoClaude para que openai.ts lo
//  sume al coste por pieza (ocr_trabajos) y a ia_uso (registroUso.ts, con
//  proveedor "anthropic" y el disparador `<doc>#<etapa>` de siempre).
// ============================================================================

import { type DependenciasIa, generarJson, mensajesDesdeOpenAI, type MensajeOpenAI } from "../_shared/ia/cliente.ts";
import { envDeDeno, MODELO_HAIKU, MODELO_OPUS, MODELO_SONNET, modeloDeFuncion, proveedorDeFuncion } from "../_shared/ia/config.ts";
import type { EsquemaJson } from "../_shared/ia/esquema.ts";
import { AcumuladorUso } from "../_shared/registrar-uso-ia.ts";
import type { GastoClaude, PeticionVisionIa, ViaIaOcr } from "./openai.ts";

/** USD por millón de tokens (entrada, caché leída, caché escrita, salida); los de ia_precios. */
const PRECIOS_CLAUDE: Record<string, { entrada: number; leida: number; escrita: number; salida: number }> = {
  [MODELO_HAIKU]: { entrada: 0.1, leida: 0.01, escrita: 0.125, salida: 0.5 },
  [MODELO_SONNET]: { entrada: 2, leida: 0.1, escrita: 2.5, salida: 10 },
  [MODELO_OPUS]: { entrada: 4, leida: 0.2, escrita: 5, salida: 20 },
};

/** Coste estimado (para ocr_trabajos; ia_uso calcula el suyo con ia_precios). */
export function costeClaudeUsd(modelo: string, u: GastoClaude["usage"]): number {
  const p = PRECIOS_CLAUDE[modelo];
  if (!p) return 0;
  const usd = (u.input_tokens * p.entrada + u.cache_read_input_tokens * p.leida +
    u.cache_creation_input_tokens * p.escrita + u.output_tokens * p.salida) / 1_000_000;
  return Math.round(usd * 1e6) / 1e6;
}

/** El `schema` de un json_schema de OpenAI ({ name, strict, schema }) o el propio objeto. */
function esquemaDe(esquema: unknown): EsquemaJson | undefined {
  if (!esquema || typeof esquema !== "object") return undefined;
  const e = esquema as Record<string, unknown>;
  if (e.schema && typeof e.schema === "object") return e.schema as EsquemaJson;
  return e as EsquemaJson;
}

const esErrorDeEsquema = (e: unknown) => {
  const m = `${(e as Error)?.message ?? e}`;
  return /^Claude 400/.test(m) && /schema|grammar|json_schema|output_config|format|complex/i.test(m);
};

/**
 * Envoltura `ia` para crearClienteOpenAI. `funcion` decide el interruptor, la
 * clave (proceso «ocr») y el modelo: «procesar-factura» para la lectura de un
 * documento entero (subida síncrona y trabajos de una pieza), «ocr-trabajo»
 * para las piezas de los documentos largos.
 */
export function crearViaIaOcr(funcion: string, deps: DependenciasIa = {}): ViaIaOcr {
  const env = deps.env ?? envDeDeno;
  const avisar = deps.avisar ?? ((m: string) => console.warn(m));
  return async (p: PeticionVisionIa): Promise<unknown> => {
    if (proveedorDeFuncion(funcion, env) !== "anthropic") return p.openai();

    let conversion: ReturnType<typeof mensajesDesdeOpenAI>;
    try {
      conversion = mensajesDesdeOpenAI(p.mensajes as MensajeOpenAI[]);
    } catch (e) {
      avisar(`[ia] ${funcion}/${p.etapa}: ${(e as Error)?.message ?? e}; esta lectura va por OpenAI`);
      return p.openai();
    }

    const modelo = modeloDeFuncion(funcion, env);
    const acumulador = new AcumuladorUso(funcion, modelo, "vision", "anthropic");
    const t0 = Date.now();
    let fallo = false;
    try {
      return await generarJson<unknown>({
        funcion,
        sistema: conversion.sistema,
        mensajes: conversion.mensajes,
        esquema: esquemaDe(p.esquema),
        maxTokens: p.maxTokens,
        openai: p.openai,
        desdeClaude: (r) => r.datos,
        registro: { operacion: "vision", acumulador },
        deps,
      });
    } catch (e) {
      fallo = true;
      if (esErrorDeEsquema(e)) {
        avisar(`[ia] ${funcion}/${p.etapa}: Claude no admite el esquema (${`${(e as Error)?.message ?? e}`.slice(0, 200)}); se repite con OpenAI`);
        return p.openai();
      }
      throw e;
    } finally {
      if (!acumulador.vacio) {
        const usage = {
          input_tokens: Math.max(0, acumulador.prompt - acumulador.cached - acumulador.cacheWrite),
          output_tokens: acumulador.completion,
          cache_read_input_tokens: acumulador.cached,
          cache_creation_input_tokens: acumulador.cacheWrite,
        };
        p.anotarClaude({
          modelo,
          usage,
          llamadas: acumulador.llamadas,
          costeUsd: costeClaudeUsd(modelo, usage),
          error: fallo || acumulador.estado === "error",
          duracionMs: Date.now() - t0,
        });
      }
    }
  };
}
