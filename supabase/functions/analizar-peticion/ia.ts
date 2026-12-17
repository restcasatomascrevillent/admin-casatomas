// ============================================================================
//  analizar-peticion · proveedor de IA (17/12/2026, fase 2 OpenAI → Anthropic)
// ----------------------------------------------------------------------------
//  La llamada de siempre a OpenAI (llamarIa de index.ts) envuelta en
//  generarJson (_shared/ia/cliente.ts). Sin IA_PROVEEDOR_ANALIZAR_PETICION, o
//  con otro valor, todo sigue igual. Con «anthropic»: Claude (Haiku 5.5 salvo
//  IA_MODELO_ANALIZAR_PETICION), mismo prompt y mismo esquema, clave
//  ANTHROPIC_API_KEY. Devuelve el mismo { texto, modelo } que interpreta
//  interpretarRespuesta. El consumo de Claude lo registra el cliente común.
// ============================================================================

import { type DependenciasIa, generarJson, separarSistema } from "../_shared/ia/cliente.ts";
import { claveAnthropic, type LectorEnv, envDeDeno, proveedorDeFuncion } from "../_shared/ia/config.ts";
import type { OpcionesRegistro } from "../_shared/registrar-uso-ia.ts";
import { ESQUEMA_ANALISIS, FUNCION, mensajesAnalisis, type PeticionParaIa } from "./prompt.ts";

/** true si la función va con Claude y hay clave de Anthropic (entonces no hace falta la de OpenAI). */
export function iaConClaude(env: LectorEnv = envDeDeno): boolean {
  return proveedorDeFuncion(FUNCION, env) === "anthropic" && !!claveAnthropic(FUNCION, env);
}

export function analizarConIa(
  peticion: PeticionParaIa,
  openai: () => Promise<{ texto: string; modelo: string }>,
  registro: { disparador: string; cliente?: OpcionesRegistro["cliente"] },
  deps?: DependenciasIa,
): Promise<{ texto: string; modelo: string }> {
  return generarJson({
    funcion: FUNCION,
    ...separarSistema(mensajesAnalisis(peticion)),
    esquema: ESQUEMA_ANALISIS.json_schema.schema as unknown as Record<string, unknown>,
    openai,
    desdeClaude: (r) => ({ texto: r.texto, modelo: r.modelo }),
    registro,
    deps,
  });
}
