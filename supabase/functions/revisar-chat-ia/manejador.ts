// ============================================================================
//  revisar-chat-ia · el recorrido de un día (sin Deno.env: los tests lo llaman directo)
// ----------------------------------------------------------------------------
//  POST { accion: "revisar", dia?: "AAAA-MM-DD" }   (sin día: ayer, hora de Madrid)
//    Pide lotes a chat_ia_revision_pendientes y revisa cada respuesta (revision.ts)
//    de CONCURRENCIA en CONCURRENCIA hasta que no queda ninguna o se acaba el
//    tiempo (la siguiente llamada de pg_cron sigue donde se quedó). Guarda cada
//    revisión en chat_ia_revisiones y el estado del día en chat_ia_revision_dias:
//    terminado_en solo cuando no queda nada y el día ya ha acabado (hoy puede
//    seguir habiendo preguntas).
//    → { ok, dia, total, revisadas, pendientes, terminado, nuevas: { correcta, … }, error? }
//
//  Fallos: si una respuesta no se puede revisar (la IA no contesta, JSON roto),
//  se para y el error queda en el día con el id del mensaje; la próxima llamada
//  lo vuelve a intentar y, si ese mismo mensaje vuelve a fallar, se apunta como
//  «sin_valorar» para que no bloquee el resto.
//
//  Autenticación: pg_cron con el secreto (x-ocr-secret = OCR_TRABAJOS_SECRET) o
//  un usuario con «Editar» en Facturas (botón «Revisar ahora» del panel).
// ============================================================================

import type { ResultadoAutorizacion } from "../_shared/autorizacion.ts";
import {
  type ConsultaRepetida,
  consultasARepetir,
  diaMadrid,
  filaRevision,
  type LotePendientes,
  mensajeRevision,
  type Pendiente,
  senalesDe,
  trazaDeAdjuntos,
  type Valoracion,
  valoracionNoRevisable,
  valoracionSinIa,
  type Veredicto,
} from "./revision.ts";

export const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-ocr-secret, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

/** Respuestas por lote y a la vez. */
export const LOTE = 6;
export const CONCURRENCIA = 3;
/** No se empieza un lote nuevo pasado este tiempo (pg_net corta a los 150 s). */
export const TIEMPO_MAXIMO_MS = 95_000;

export interface FilaDia {
  dia: string;
  total?: number;
  revisadas?: number;
  terminado_en?: string | null;
  error?: string | null;
}

export interface DependenciasRevision {
  autorizar: (req: Request) => Promise<ResultadoAutorizacion>;
  pendientes: (dia: string, limite: number) => Promise<LotePendientes>;
  /** Repite las consultas de una respuesta (chat-facturas/bucle.ts, repetirConsultas). */
  repetir: (pregunta: string, herramientas: { nombre: string; argumentos: unknown }[]) => Promise<ConsultaRepetida[]>;
  /** Llama a la IA revisora con la fecha de la pregunta (para las reglas del chat) y el mensaje. */
  valorar: (p: { diaPregunta: string; mensaje: string }) => Promise<{ valoracion: Valoracion; modelo: string }>;
  guardar: (fila: ReturnType<typeof filaRevision>) => Promise<void>;
  leerDia: (dia: string) => Promise<FilaDia | null>;
  guardarDia: (fila: FilaDia) => Promise<void>;
  ahora?: () => number;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const FECHA = /^\d{4}-\d{2}-\d{2}$/;

/** Ayer en Madrid (AAAA-MM-DD). */
export function ayerMadrid(ahora: number): string {
  const hoy = diaMadrid(new Date(ahora));
  const d = new Date(`${hoy}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** Revisa una respuesta: sin IA si es un fallo o una parada; si no, repite sus consultas y pregunta al revisor. */
export async function revisarUna(p: Pendiente, deps: DependenciasRevision, diaPedido: string) {
  const senales = senalesDe(p);
  const sinIa = valoracionSinIa(p);
  if (sinIa) return filaRevision(p, sinIa, senales, null, diaPedido);
  const consultas = consultasARepetir(trazaDeAdjuntos(p.adjuntos).herramientas);
  const repetidas = consultas.length ? await deps.repetir(p.pregunta, consultas) : [];
  const diaPregunta = diaMadrid(p.preguntado_en ?? p.respondido_en ?? `${diaPedido}T12:00:00Z`);
  const { valoracion, modelo } = await deps.valorar({ diaPregunta, mensaje: mensajeRevision(p, repetidas, senales) });
  return filaRevision(p, valoracion, senales, modelo, diaPedido);
}

/** Revisa en grupos de `n` a la vez. Devuelve las filas hechas y el primer error (si hubo). */
async function enGrupos(lote: Pendiente[], n: number, revisar: (p: Pendiente) => Promise<void>): Promise<{ id: string; error: string } | null> {
  for (let i = 0; i < lote.length; i += n) {
    const grupo = lote.slice(i, i + n);
    const res = await Promise.allSettled(grupo.map(revisar));
    const malo = res.findIndex((r) => r.status === "rejected");
    if (malo >= 0) {
      const r = res[malo] as PromiseRejectedResult;
      return { id: grupo[malo].mensaje_id, error: r.reason instanceof Error ? r.reason.message : String(r.reason) };
    }
  }
  return null;
}

export async function revisarDia(dia: string, deps: DependenciasRevision) {
  const ahora = deps.ahora ?? Date.now;
  const inicio = ahora();
  const previo = await deps.leerDia(dia);
  // «<uuid>: motivo»: el mensaje que falló en la llamada anterior.
  const fallidoAntes = previo?.error?.match(/^([0-9a-f-]{36}):/)?.[1] ?? null;
  const nuevas: Partial<Record<Veredicto, number>> = {};
  let error: string | null = null;
  let lote = await deps.pendientes(dia, LOTE);

  while (lote.lote.length > 0) {
    const fallo = await enGrupos(lote.lote, CONCURRENCIA, async (p) => {
      let fila;
      try {
        fila = await revisarUna(p, deps, dia);
      } catch (e) {
        if (p.mensaje_id !== fallidoAntes) throw e;
        // Segunda vez que falla este mensaje: se apunta y se sigue con el resto.
        fila = filaRevision(p, valoracionNoRevisable(e instanceof Error ? e.message : String(e)), senalesDe(p), null, dia);
      }
      await deps.guardar(fila);
      nuevas[fila.veredicto] = (nuevas[fila.veredicto] ?? 0) + 1;
    });
    if (fallo) {
      error = `${fallo.id}: ${fallo.error}`.slice(0, 1000);
      break;
    }
    if (ahora() - inicio > TIEMPO_MAXIMO_MS) break;
    lote = await deps.pendientes(dia, LOTE);
  }

  // Estado final: el último lote si se vació; si no (error o sin tiempo), se vuelve a contar.
  const estado = !error && lote.lote.length === 0 ? lote : await deps.pendientes(dia, 1);
  const pendientes = estado.pendientes;
  const diaAcabado = dia < diaMadrid(new Date(ahora()));
  const terminado = pendientes === 0 && diaAcabado && !error;
  await deps.guardarDia({
    dia,
    total: estado.total,
    revisadas: estado.total - pendientes,
    terminado_en: terminado ? new Date(ahora()).toISOString() : null,
    error,
  });
  return { ok: !error, dia, total: estado.total, revisadas: estado.total - pendientes, pendientes, terminado, nuevas, ...(error ? { error } : {}) };
}

export function crearManejador(deps: DependenciasRevision) {
  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
    if (req.method !== "POST") return json({ ok: false, error: "Solo POST" }, 405);
    const auth = await deps.autorizar(req);
    if (!auth.ok) return auth.response;

    let cuerpo: Record<string, unknown>;
    try {
      cuerpo = await req.json();
    } catch {
      return json({ ok: false, error: "El cuerpo no es JSON" }, 400);
    }
    if (cuerpo?.accion !== "revisar") return json({ ok: false, error: "accion desconocida (revisar)" }, 400);
    const ahora = (deps.ahora ?? Date.now)();
    const dia = cuerpo.dia === undefined || cuerpo.dia === null ? ayerMadrid(ahora) : cuerpo.dia;
    if (typeof dia !== "string" || !FECHA.test(dia) || Number.isNaN(Date.parse(`${dia}T00:00:00Z`))) {
      return json({ ok: false, error: "dia no válido (AAAA-MM-DD)" }, 400);
    }
    if (dia > diaMadrid(new Date(ahora))) return json({ ok: false, error: "Ese día aún no ha llegado" }, 400);
    try {
      return json(await revisarDia(dia, deps));
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error("[revisar-chat-ia]", msg);
      return json({ ok: false, dia, error: msg }, 500);
    }
  };
}
