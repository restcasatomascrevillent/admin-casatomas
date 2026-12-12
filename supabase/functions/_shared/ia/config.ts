// ============================================================================
//  IA · proveedor y clave por función (fase 1 de OpenAI → Anthropic, 12/12/2026)
// ----------------------------------------------------------------------------
//  Interruptor por función, en los secretos de Supabase:
//
//    IA_PROVEEDOR_<FUNCION> = openai (por defecto) | anthropic
//
//  <FUNCION> es el nombre de la función en mayúsculas y con «_» en vez de «-»:
//  traducir-contenido → IA_PROVEEDOR_TRADUCIR_CONTENIDO. Sin la variable, o con
//  cualquier otro valor, se usa OpenAI: en producción nada cambia hasta que
//  alguien la cree a propósito.
//
//  Clave de Anthropic por PROCESO, como _shared/clave-openai.ts (12/12/2026),
//  para medir el gasto real por separado (un workspace de Anthropic por proceso,
//  igual que un proyecto de OpenAI):
//
//    'ocr'     → ANTHROPIC_API_KEY_OCR     (procesar-factura, ocr-trabajo, clasificar-productos…)
//    'chat'    → ANTHROPIC_API_KEY_CHAT    (chat-facturas)
//    'chatweb' → ANTHROPIC_API_KEY_CHATWEB (chat-web)
//    'vinos'   → ANTHROPIC_API_KEY_VINOS   (extraer-vino-foto, buscar-puntuacion-parker)
//    'otros'   → ANTHROPIC_API_KEY         (clave general: el resto)
//
//  Si la clave del proceso no existe o está vacía, se usa ANTHROPIC_API_KEY.
//  El mapeo función → proceso es el mismo que usan las funciones con OpenAI.
//
//  Sin imports ni Deno al cargarse: `env` se inyecta (tests).
// ============================================================================

export type ProveedorIa = "openai" | "anthropic";

/** Modelo de Claude de esta fase: Claude Haiku 5.5 (ID exacto, sin fecha). */
export const MODELO_CLAUDE = "claude-haiku-5-5";

export type LectorEnv = (nombre: string) => string | undefined;

export function envDeDeno(nombre: string): string | undefined {
  return (globalThis as typeof globalThis & { Deno?: { env: { get(n: string): string | undefined } } })
    .Deno?.env.get(nombre);
}

/** «traducir-contenido» → «TRADUCIR_CONTENIDO». */
export function sufijoEnv(funcion: string): string {
  return funcion.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

export const variableProveedor = (funcion: string) => `IA_PROVEEDOR_${sufijoEnv(funcion)}`;
export type ProcesoIa = "ocr" | "chat" | "chatweb" | "vinos" | "otros";

/** Proceso de cada función (el mismo que pasan a claveOpenAI). El resto: «otros». */
const PROCESO_POR_FUNCION: Record<string, ProcesoIa> = {
  "procesar-factura": "ocr",
  "ocr-trabajo": "ocr",
  "clasificar-productos": "ocr",
  "importar-factura-historica": "ocr",
  "embeddings-nombres": "ocr",
  "chat-facturas": "chat",
  "chat-web": "chatweb",
  "extraer-vino-foto": "vinos",
  "buscar-puntuacion-parker": "vinos",
};

export function procesoDeFuncion(funcion: string): ProcesoIa {
  return PROCESO_POR_FUNCION[funcion.trim().toLowerCase()] ?? "otros";
}

/** Secreto de la clave del proceso; null para «otros» (usa ANTHROPIC_API_KEY). */
export function variableClaveAnthropic(funcion: string): string | null {
  const proceso = procesoDeFuncion(funcion);
  return proceso === "otros" ? null : `ANTHROPIC_API_KEY_${proceso.toUpperCase()}`;
}

/** Proveedor elegido para la función. Todo lo que no sea «anthropic» es OpenAI. */
export function proveedorDeFuncion(funcion: string, env: LectorEnv = envDeDeno): ProveedorIa {
  const valor = (env(variableProveedor(funcion)) ?? "").trim().toLowerCase();
  return valor === "anthropic" ? "anthropic" : "openai";
}

/** Clave de Anthropic del proceso de la función, con respaldo en ANTHROPIC_API_KEY ("" si no hay ninguna). */
export function claveAnthropic(funcion: string, env: LectorEnv = envDeDeno): string {
  const variable = variableClaveAnthropic(funcion);
  const propia = variable ? (env(variable) ?? "").trim() : "";
  if (propia) return propia;
  return (env("ANTHROPIC_API_KEY") ?? "").trim();
}
