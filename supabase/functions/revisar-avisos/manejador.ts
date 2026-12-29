// ============================================================================
//  revisar-avisos · el recorrido de una tanda (sin Deno.env: los tests lo llaman directo)
// ----------------------------------------------------------------------------
//  POST { accion: "revisar", dia: "AAAA-MM-DD" }   con x-ocr-secret (pg_cron)
//    → 202 { ok, aceptada: true }. El trabajo sigue en segundo plano:
//    pide casos a avisos_revision_lote de LOTE en LOTE, enseña cada documento a
//    Claude y guarda el veredicto con avisos_revision_aplicar, hasta que no
//    queda ninguno o se acaba el tiempo (pg_cron vuelve a llamar a los 3
//    minutos y sigue donde se quedó). Al acabar, avisos_revision_cerrar.
//
//  Un caso que falla (no se descarga el original, Claude no contesta) se
//  apunta con avisos_revision_fallo y vuelve a la cola: la base de datos lo
//  da por «fallo» al tercer intento.
// ============================================================================

import { type Caso, cargarOriginal, type DepsOriginal, leerVeredicto, type LoteCasos, mensajeCaso, type Pieza, type ResultadoRevision, SISTEMA } from "./revision.ts";

export const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-ocr-secret",
};

/** Documentos por lote (a la vez). Cada uno es una petición larga de visión. */
export const LOTE = 2;
/** No se empieza otro lote pasado este tiempo: cada petición a Claude puede tardar 100 s y el worker dura ~150 s. */
export const TIEMPO_MAXIMO_MS = 40_000;

export interface DependenciasTanda {
  /** true si la petición trae el secreto de pg_cron. */
  autorizado: (req: Request) => boolean;
  lote: (dia: string, limite: number) => Promise<LoteCasos>;
  original: DepsOriginal;
  /** Pregunta a Claude y devuelve su JSON y el modelo. */
  preguntar: (p: { sistema: string; mensaje: string; piezas: Pieza[]; casoId: number }) => Promise<{ datos: unknown; modelo?: string }>;
  aplicar: (casoId: number, resultado: ResultadoRevision) => Promise<string | null>;
  fallo: (casoId: number, error: string) => Promise<void>;
  cerrar: (dia: string, error: string | null) => Promise<void>;
  /** Deja el trabajo corriendo después de responder (EdgeRuntime.waitUntil). */
  enSegundoPlano: (tarea: Promise<unknown>) => Promise<void> | void;
  ahora?: () => number;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const FECHA = /^\d{4}-\d{2}-\d{2}$/;

/** Revisa un caso y devuelve en qué estado queda. Lanza si no se ha podido revisar. */
export async function revisarCaso(c: Caso, deps: DependenciasTanda): Promise<string | null> {
  if (!c.existe) {
    // El documento se borró entre la preparación y ahora: la base de datos lo cierra.
    return await deps.aplicar(c.caso_id, leerVeredicto({ veredicto: "correcto", confianza: 1, explicacion: "El documento ya no existe." }, c));
  }
  const piezas = await cargarOriginal(c.original, deps.original);
  const r = await deps.preguntar({ sistema: SISTEMA, mensaje: mensajeCaso(c, piezas.length), piezas, casoId: c.caso_id });
  const resultado = { ...leerVeredicto(r.datos, c), ...(r.modelo ? { modelo: r.modelo } : {}) };
  return await deps.aplicar(c.caso_id, resultado);
}

export async function revisarTanda(dia: string, deps: DependenciasTanda) {
  const ahora = deps.ahora ?? Date.now;
  const inicio = ahora();
  const hechos: Record<string, number> = {};
  let ultimoError: string | null = null;
  let pendientes = 0;

  while (ahora() - inicio <= TIEMPO_MAXIMO_MS) {
    const lote = await deps.lote(dia, LOTE);
    pendientes = lote.pendientes;
    if (lote.lote.length === 0) break;
    await Promise.all(lote.lote.map(async (c) => {
      try {
        const estado = (await revisarCaso(c, deps)) ?? "sin_cambio";
        hechos[estado] = (hechos[estado] ?? 0) + 1;
      } catch (e) {
        const msg = (e instanceof Error ? e.message : String(e)).slice(0, 900);
        ultimoError = `Documento ${c.factura_id}: ${msg}`;
        hechos.reintento = (hechos.reintento ?? 0) + 1;
        console.error(`[revisar-avisos] caso ${c.caso_id} (documento ${c.factura_id}):`, msg);
        await deps.fallo(c.caso_id, msg).catch((e2) => console.error("[revisar-avisos] avisos_revision_fallo:", (e2 as Error)?.message ?? e2));
      }
    }));
  }
  await deps.cerrar(dia, ultimoError);
  return { ok: true, dia, hechos, pendientes, ...(ultimoError ? { error: ultimoError } : {}) };
}

export function crearManejador(deps: DependenciasTanda) {
  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
    if (req.method !== "POST") return json({ ok: false, error: "Solo POST" }, 405);
    if (!deps.autorizado(req)) return json({ ok: false, error: "unauthorized" }, 401);

    let cuerpo: Record<string, unknown>;
    try {
      cuerpo = await req.json();
    } catch {
      return json({ ok: false, error: "El cuerpo no es JSON" }, 400);
    }
    if (cuerpo?.accion !== "revisar") return json({ ok: false, error: "accion desconocida (revisar)" }, 400);
    const dia = cuerpo.dia;
    if (typeof dia !== "string" || !FECHA.test(dia) || Number.isNaN(Date.parse(`${dia}T00:00:00Z`))) {
      return json({ ok: false, error: "dia no válido (AAAA-MM-DD)" }, 400);
    }
    await deps.enSegundoPlano(
      revisarTanda(dia, deps).catch(async (e) => {
        const msg = e instanceof Error ? e.message : String(e);
        console.error("[revisar-avisos]", msg);
        await deps.cerrar(dia, msg.slice(0, 900)).catch(() => undefined);
      }),
    );
    return json({ ok: true, aceptada: true, dia }, 202);
  };
}
