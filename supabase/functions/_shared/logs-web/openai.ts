// ============================================================================
//  Logs web · llamada a OpenAI para el análisis de incidencias y el resumen
//  del periodo. Solo la importan los index.ts (usa Deno y registrar-uso-ia).
//    · Clave: claveOpenAI("otros") (OPENAI_API_KEY), nunca sale del servidor.
//    · Modelo: ia_modelo_funcion (Super Admin › Servicios › Modelos) o el de
//      código; con respaldo si el modelo elegido no existe.
//    · Consumo: registrarUso (ia_uso), también si la llamada falla.
//    · Respuesta en JSON (response_format json_object), tope de tokens y 45 s.
//    · Proveedor (12/12/2026): OpenAI por defecto (el bucle de siempre); con
//      IA_PROVEEDOR_PROCESAR_LOGS_WEB / IA_PROVEEDOR_RESUMEN_LOGS_WEB=anthropic,
//      Claude Haiku 5.5 con el esquema de cada función (ver _shared/ia/); si
//      Claude rechaza o da 429/5xx, vuelve a este bucle. Devuelve el mismo
//      `texto` JSON, que interpreta quien llama.
// ============================================================================

import { claveOpenAI } from "../clave-openai.ts";
import { configModeloFuncion, esErrorDeModelo, parametrosChat, type ClienteSupabase } from "../modelo-funcion.ts";
import { AcumuladorUso, registrarUso } from "../registrar-uso-ia.ts";
import { ESQUEMA_INCIDENCIA, type MensajeChat } from "../../procesar-logs-web/ia.ts";
import { ESQUEMA_RESUMEN } from "../../resumen-logs-web/resumen.ts";
import { generarJson, separarSistema } from "../ia/cliente.ts";
import { claveAnthropic, proveedorDeFuncion } from "../ia/config.ts";

const ESQUEMAS = { "procesar-logs-web": ESQUEMA_INCIDENCIA, "resumen-logs-web": ESQUEMA_RESUMEN } as const;

export const MODELO_LOGS = "gpt-4.1-mini";

export function crearLlamadaIa(funcion: "procesar-logs-web" | "resumen-logs-web", cliente: ClienteSupabase, maxTokens = 1200) {
  const clave = claveOpenAI("otros");
  // Sin clave de OpenAI solo se sigue si la función va con Claude y hay clave de Anthropic.
  if (!clave && !(proveedorDeFuncion(funcion) === "anthropic" && claveAnthropic(funcion))) return null;
  // La llamada a OpenAI de siempre, sin cambios.
  const llamarOpenAI = async (mensajes: MensajeChat[], disparador: string): Promise<{ texto: string; modelo: string }> => {
    if (!clave) throw new Error("Falta la clave de OpenAI (OPENAI_API_KEY)");
    const elegido = await configModeloFuncion(funcion, MODELO_LOGS, { cliente });
    const modelos = [elegido.modelo, ...(elegido.respaldo ? [elegido.respaldo] : [])];
    let ultimo: Error | null = null;
    for (const modelo of modelos) {
      const uso = new AcumuladorUso(funcion, modelo, "chat");
      const t0 = Date.now();
      const ctrl = new AbortController();
      const corte = setTimeout(() => ctrl.abort(), 45_000);
      try {
        const res = await fetch("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          headers: { Authorization: `Bearer ${clave}`, "Content-Type": "application/json" },
          body: JSON.stringify({ model: modelo, messages: mensajes, response_format: { type: "json_object" }, ...parametrosChat(modelo, maxTokens, 0.2) }),
          signal: ctrl.signal,
        });
        const cuerpo = await res.json().catch(() => null);
        uso.sumar(cuerpo?.usage);
        if (!res.ok) {
          uso.marcarError();
          ultimo = new Error(`OpenAI ${res.status}`);
          if (esErrorDeModelo(res.status, cuerpo)) continue; // probar el respaldo
          throw ultimo;
        }
        const texto = cuerpo?.choices?.[0]?.message?.content;
        if (typeof texto !== "string" || !texto.trim()) throw new Error("OpenAI devolvió una respuesta vacía");
        return { texto, modelo };
      } catch (e) {
        uso.marcarError();
        ultimo = e instanceof Error ? e : new Error(String(e));
        if ((e as Error)?.name === "AbortError") ultimo = new Error("OpenAI no respondió en 45 s");
        throw ultimo;
      } finally {
        clearTimeout(corte);
        await registrarUso(uso, { disparador, duracionMs: Date.now() - t0 });
      }
    }
    throw ultimo ?? new Error("Sin modelo de IA disponible");
  };
  return (mensajes: MensajeChat[], disparador: string = funcion): Promise<{ texto: string; modelo: string }> =>
    generarJson({
      funcion,
      ...separarSistema(mensajes),
      esquema: ESQUEMAS[funcion],
      maxTokens: Math.max(maxTokens * 4, 4000),
      openai: () => llamarOpenAI(mensajes, disparador),
      desdeClaude: (r) => ({ texto: r.texto, modelo: r.modelo }),
      registro: { disparador },
    });
}
