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
//  Vuelve a OpenAI (aviso en el log) además de los casos del cliente común
//  (que ya incluyen un 400 por el esquema o por la imagen):
//    · mensajes que Claude no admite (HEIC/HEIF u otro formato de imagen: el
//      OCR no los convierte antes, así que esas lecturas van por OpenAI).
//
//  Tiempos (revisión del 17/12/2026): un solo intento por etapa (sin
//  reintentos del SDK) y un límite COMÚN a todas las etapas de un mismo
//  cliente (lectura, relectura, pie y contador van en serie), que empieza a
//  contar en la primera llamada: PLAZO_OCR_MS. La lectura con max_tokens
//  32.000 va en streaming (cliente común, UMBRAL_STREAMING).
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

/** Tope de todas las etapas de un cliente OCR juntas (worker de 150 s). */
export const PLAZO_OCR_MS = 135_000;
/** Timeout del único intento de cada etapa (lo que quede del plazo si es menos). */
export const TIMEOUT_ETAPA_MS: Readonly<Record<string, number>> = {
  lectura: 110_000,
  relectura: 110_000,
  pie: 40_000,
  contador: 40_000,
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
  let limite: number | null = null;
  return async (p: PeticionVisionIa): Promise<unknown> => {
    if (proveedorDeFuncion(funcion, env) !== "anthropic") return p.openai();
    limite ??= Date.now() + PLAZO_OCR_MS;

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
        deps: { maxReintentos: 0, timeoutMs: TIMEOUT_ETAPA_MS[p.etapa] ?? 110_000, limite, ...deps },
      });
    } catch (e) {
      fallo = true;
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
