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
//  Clave de Anthropic por función, igual que _shared/clave-openai.ts:
//    ANTHROPIC_API_KEY_<FUNCION> y, si no existe o está vacía, ANTHROPIC_API_KEY.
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
export const variableClaveAnthropic = (funcion: string) => `ANTHROPIC_API_KEY_${sufijoEnv(funcion)}`;

/** Proveedor elegido para la función. Todo lo que no sea «anthropic» es OpenAI. */
export function proveedorDeFuncion(funcion: string, env: LectorEnv = envDeDeno): ProveedorIa {
  const valor = (env(variableProveedor(funcion)) ?? "").trim().toLowerCase();
  return valor === "anthropic" ? "anthropic" : "openai";
}

/** Clave de Anthropic de la función, con respaldo en ANTHROPIC_API_KEY ("" si no hay ninguna). */
export function claveAnthropic(funcion: string, env: LectorEnv = envDeDeno): string {
  const propia = (env(variableClaveAnthropic(funcion)) ?? "").trim();
  if (propia) return propia;
  return (env("ANTHROPIC_API_KEY") ?? "").trim();
}
