// ============================================================================
//  Lectura nocturna de facturas (28/12/2026, migración 20270107100000)
// ----------------------------------------------------------------------------
//  Lo que se sube ya no se lee al momento: queda «programado» y lo lee la
//  tanda de las 03:00, de uno en uno. Si un documento falla se reintenta 3
//  veces y, si tampoco, Claude revisa el motivo (ocr_trabajos.revision_ia) y
//  decide si se intenta una vez más.
//
//  Aquí: lo que la pestaña «Cargar» enseña de esa cola (lo que espera, lo que
//  se está leyendo y lo que no se pudo leer en las últimas noches). Sin DOM.
// ============================================================================
import { supabase } from "@/integrations/supabase/client";

export const CLAVE_LECTURA_NOCTURNA = "ocr_lectura_nocturna";

/** Días que un documento que no se pudo leer sigue saliendo en «Cargar». */
export const DIAS_FALLIDOS_VISIBLES = 3;

export interface TrabajoNocturno {
  id: string;
  estado: string;
  nombre_original: string;
  created_at: string;
  terminado_at: string | null;
  nocturna_dia: string | null;
  fallos_nocturnos: number | null;
  error: string | null;
  revision_ia: { explicacion?: unknown; causa?: unknown } | null;
}

export type SituacionNocturna = "esperando" | "leyendo" | "revisando" | "fallido";

export interface ResumenNocturno {
  /** Subidos, a la espera de la tanda de las 03:00. */
  esperando: TrabajoNocturno[];
  /** De la tanda en marcha: en cola, reintentando o con Claude revisándolos. */
  enMarcha: TrabajoNocturno[];
  /** No se pudieron leer (últimos días). */
  fallidos: TrabajoNocturno[];
}

const ACTIVOS = ["pendiente", "pagina1", "paginas", "consolidando"];

export function situacion(t: Pick<TrabajoNocturno, "estado" | "nocturna_dia">): SituacionNocturna | null {
  if (t.estado === "fallido") return t.nocturna_dia ? "fallido" : null;
  if (t.estado === "revisando") return "revisando";
  if (t.estado === "programado") return t.nocturna_dia ? "leyendo" : "esperando";
  if (ACTIVOS.includes(t.estado)) return t.nocturna_dia ? "leyendo" : null;
  return null;
}

export function agruparNocturnos(trabajos: TrabajoNocturno[]): ResumenNocturno {
  const r: ResumenNocturno = { esperando: [], enMarcha: [], fallidos: [] };
  for (const t of trabajos) {
    const s = situacion(t);
    if (s === "esperando") r.esperando.push(t);
    else if (s === "leyendo" || s === "revisando") r.enMarcha.push(t);
    else if (s === "fallido") r.fallidos.push(t);
  }
  return r;
}

/** Una línea por documento, en palabras normales. */
export function textoNocturno(t: TrabajoNocturno): string {
  const s = situacion(t);
  const fallos = t.fallos_nocturnos ?? 0;
  if (s === "esperando") return "Se leerá esta madrugada (03:00).";
  if (s === "revisando") return "Ha fallado 3 reintentos: Claude está revisando el motivo.";
  if (s === "leyendo") {
    if (t.estado !== "programado") return fallos > 0 ? `Leyéndose (reintento ${Math.min(fallos, 3)} de 3)…` : "Leyéndose…";
    return fallos > 0 ? `Falló y espera su reintento (${Math.min(fallos, 3)} de 3).` : "En la cola de esta noche.";
  }
  const explicacion = typeof t.revision_ia?.explicacion === "string" ? t.revision_ia.explicacion.trim() : "";
  return explicacion || "No se ha podido leer tras varios intentos.";
}

const SELECT = "id, estado, nombre_original, created_at, terminado_at, nocturna_dia, fallos_nocturnos, error, revision_ia";

/**
 * Trabajos de la lectura nocturna que interesan en «Cargar». `usuarioId`: solo
 * los de ese usuario (quien solo sube); sin él, los de todos (lo permite la
 * RLS a quien consulta Facturas). Sin la migración (no existen las columnas) o
 * si falla la lectura, devuelve [] sin error.
 */
export async function leerLecturaNocturna(usuarioId?: string | null, ahora: number = Date.now()): Promise<TrabajoNocturno[]> {
  const desde = new Date(ahora - DIAS_FALLIDOS_VISIBLES * 24 * 3600 * 1000).toISOString();
  const base = () => {
    // Las columnas nuevas aún no están en los tipos generados de Supabase.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const q = (supabase as any).from("ocr_trabajos").select(SELECT);
    return usuarioId ? q.eq("creado_por", usuarioId) : q;
  };
  const [cola, fallidos] = await Promise.all([
    base().in("estado", ["programado", "revisando", ...ACTIVOS]).order("created_at", { ascending: true }).limit(300),
    base().eq("estado", "fallido").not("nocturna_dia", "is", null).gte("terminado_at", desde).order("terminado_at", { ascending: false }).limit(50),
  ]);
  if (cola.error || fallidos.error) return [];
  return [...((cola.data ?? []) as TrabajoNocturno[]), ...((fallidos.data ?? []) as TrabajoNocturno[])].filter((t) => situacion(t) !== null);
}
