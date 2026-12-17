// ============================================================================
//  chat-facturas · ruta Claude de las llamadas JSON del presupuesto (17/12/2026)
// ----------------------------------------------------------------------------
//  presupuesto.ts (leerPresupuesto) y hoja.ts (columnasConIA, confirmarParejas)
//  son TS puro que corre en vitest: no importan el cliente común. Reciben una
//  ViaJsonIa opcional, y esta es la de verdad, con generarJson de
//  _shared/ia/cliente.ts y el MISMO interruptor que las rondas del chat:
//
//    IA_PROVEEDOR_CHAT_FACTURAS = anthropic  → Claude (clave ANTHROPIC_API_KEY_CHAT)
//    cualquier otro valor o sin la variable  → no se crea la via: OpenAI de siempre
//
//  Modelos:
//    · lectura del documento y columnas: el de la función (config.ts: Opus 5.5,
//      o IA_MODELO_CHAT_FACTURAS / IA_ESFUERZO_CHAT_FACTURAS);
//    · confirmación de parejas: en OpenAI va con un modelo rápido y sin
//      razonamiento (MODELO_CONFIRMAR, lotes de 40 en paralelo), así que aquí va
//      con Haiku 5.5 salvo que se diga otra cosa en IA_MODELO_CHAT_FACTURAS_CONFIRMAR
//      (e IA_ESFUERZO_CHAT_FACTURAS_CONFIRMAR). Mismo interruptor y misma clave.
//
//  Contenido: el `content` de Chat Completions (texto, image_url, file con PDF)
//  pasa a bloques de Claude con mensajesDesdeOpenAI. Si Claude no admite algo
//  (HEIC/HEIF u otro formato de imagen), esa llamada va por OpenAI.
//  Esquema: el json_schema de OpenAI, con `type: [X, "null"]` pasado a anyOf.
//  Consumo: en los acumuladores que pasa index.ts (acumuladorClaude), que los
//  registra en su finally junto a los de OpenAI.
// ============================================================================

import { generarJson, type DependenciasIa, mensajesDesdeOpenAI, type MensajeOpenAI } from "../_shared/ia/cliente.ts";
import { envDeDeno, type LectorEnv, MODELO_HAIKU, proveedorDeFuncion, variableEsfuerzo, variableModelo } from "../_shared/ia/config.ts";
import type { EsquemaJson } from "../_shared/ia/esquema.ts";
import type { AcumuladorUso } from "../_shared/registrar-uso-ia.ts";
import type { ViaJsonIa } from "./presupuesto.ts";

export const FUNCION = "chat-facturas";

/** Secretos propios de la confirmación de parejas (modelo y esfuerzo). */
export const VARIABLE_MODELO_CONFIRMAR = `${variableModelo(FUNCION)}_CONFIRMAR`;
export const VARIABLE_ESFUERZO_CONFIRMAR = `${variableEsfuerzo(FUNCION)}_CONFIRMAR`;

/**
 * Entorno de la confirmación: IA_MODELO_CHAT_FACTURAS se lee de
 * IA_MODELO_CHAT_FACTURAS_CONFIRMAR (Haiku si no está) y el esfuerzo de
 * IA_ESFUERZO_CHAT_FACTURAS_CONFIRMAR (el del modelo si no está). Lo demás
 * (interruptor, clave) es lo de chat-facturas.
 */
export function envConfirmar(env: LectorEnv = envDeDeno): LectorEnv {
  return (nombre) => {
    if (nombre === variableModelo(FUNCION)) return (env(VARIABLE_MODELO_CONFIRMAR) ?? "").trim() || MODELO_HAIKU;
    if (nombre === variableEsfuerzo(FUNCION)) return env(VARIABLE_ESFUERZO_CONFIRMAR);
    return env(nombre);
  };
}

/**
 * `type: ["string", "null"]` → `anyOf: [{ type: "string" }, { type: "null" }]`
 * (con el `enum` sin null dentro de la rama no nula). No muta.
 */
export function sinTiposEnLista(esquema: unknown): unknown {
  if (Array.isArray(esquema)) return esquema.map(sinTiposEnLista);
  if (!esquema || typeof esquema !== "object") return esquema;
  const salida: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(esquema as Record<string, unknown>)) salida[k] = sinTiposEnLista(v);
  if (Array.isArray(salida.type)) {
    const tipos = salida.type as string[];
    const valores = Array.isArray(salida.enum) ? (salida.enum as unknown[]) : null;
    delete salida.type;
    delete salida.enum;
    salida.anyOf = tipos.map((t) =>
      t !== "null" && valores ? { type: t, enum: valores.filter((x) => x !== null) } : { type: t }
    );
  }
  return salida;
}

export interface OpcionesVia {
  /** Acumulador de Claude (acumuladorClaude); lo registra index.ts. */
  acumulador: AcumuladorUso;
  env?: LectorEnv;
  deps?: DependenciasIa;
}

/** La via con Claude, o undefined si el interruptor no está en «anthropic» (entonces, OpenAI sin cambios). */
export function crearViaJsonClaude(o: OpcionesVia): ViaJsonIa | undefined {
  const env = o.env ?? envDeDeno;
  if (proveedorDeFuncion(FUNCION, env) !== "anthropic") return undefined;
  const via: ViaJsonIa = (p) => {
    let convertido: ReturnType<typeof mensajesDesdeOpenAI>;
    try {
      convertido = mensajesDesdeOpenAI([{ role: "user", content: p.contenido } as MensajeOpenAI]);
    } catch (e) {
      // HEIC/HEIF u otra parte que Claude no admite: esta llamada, por OpenAI.
      console.warn(`[ia] ${FUNCION}: ${(e as Error)?.message ?? e}; se usa OpenAI`);
      return p.openai();
    }
    return generarJson({
      funcion: FUNCION,
      sistema: p.sistema,
      mensajes: convertido.mensajes,
      esquema: sinTiposEnLista(p.esquema) as EsquemaJson,
      ...(p.maxTokens ? { maxTokens: p.maxTokens } : {}),
      openai: p.openai,
      desdeClaude: (r) => p.desdeClaude(r.datos),
      registro: { acumulador: o.acumulador },
      deps: { ...(o.deps ?? {}), env },
    });
  };
  return via;
}
