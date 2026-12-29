// ============================================================================
//  revisionFallo.ts · Lectura nocturna: Claude revisa un documento que ha
//  fallado los 3 reintentos (28/12/2026, migración 20270107100000)
// ----------------------------------------------------------------------------
//  Pablo: «en el caso de fallar los 3 [reintentos] llamará por API a Claude
//  para revisar el porqué y si se puede solucionar se volverá a intentar».
//
//  La base de datos deja el trabajo en «revisando» y llama a ocr-trabajo
//  { modo: "revisar", trabajo_id }. Aquí se junta lo que se sabe del fallo
//  (errores del trabajo y de cada página, intentos, tamaño y tipo de los
//  ficheros) y la primera página que falló, y se le pregunta a Claude:
//
//    · causa         de qué tipo es el fallo;
//    · explicacion   una o dos frases para el dueño, sin jerga;
//    · solucionable  si otro intento puede salir bien;
//    · accion        «reintentar» (lo ya leído se conserva), «releer» (se lee
//                    el documento entero otra vez) o «ninguna».
//
//  El veredicto se guarda con ocr_nocturna_aplicar_revision: si tiene arreglo,
//  el documento vuelve a la cola UNA vez más; si no, queda «fallido» con la
//  explicación (ocr_trabajos.revision_ia).
//
//  Sin Deno.env ni SDK: la llamada a Claude y la descarga llegan por parámetro.
// ============================================================================

import { type EsquemaJson, enumTexto, objeto, texto } from "../_shared/ia/esquema.ts";

// deno-lint-ignore no-explicit-any
type Supa = any; // eslint-disable-line @typescript-eslint/no-explicit-any

export const CAUSAS = ["base_datos", "servicio_ia", "lectura", "fichero", "configuracion", "desconocida"] as const;
export const ACCIONES = ["reintentar", "releer", "ninguna"] as const;
export type CausaFallo = (typeof CAUSAS)[number];
export type AccionRevision = (typeof ACCIONES)[number];

export interface RevisionFallo {
  causa: CausaFallo;
  explicacion: string;
  solucionable: boolean;
  accion: AccionRevision;
  /** Modelo que contestó (para el registro). */
  modelo?: string;
}

export const ESQUEMA_REVISION: EsquemaJson = objeto({
  causa: enumTexto(CAUSAS),
  explicacion: texto(),
  solucionable: { type: "boolean" },
  accion: enumTexto(ACCIONES),
});

export interface PaginaFallo {
  numero: number;
  estado: string;
  intentos: number | null;
  error: string | null;
  mime: string | null;
  bytes: number | null;
  storage_path: string | null;
}

export interface TrabajoFallo {
  id: string;
  estado: string;
  nombre_original: string;
  origen: string | null;
  num_paginas: number;
  fallos_nocturnos: number | null;
  ultimo_error: string | null;
  error: string | null;
}

/** Tope del fichero que se le enseña a Claude (los originales llegan a 10 MB). */
export const MAX_BYTES_MUESTRA = 4 * 1024 * 1024;
const MIMES_MUESTRA = ["application/pdf", "image/jpeg", "image/png", "image/webp"];

export const SISTEMA_REVISION = `Eres el técnico que revisa por qué el panel de un restaurante no ha conseguido leer y guardar una factura o un albarán de proveedor.

Cómo funciona el sistema:
- El documento (PDF o foto) se parte en páginas. Una IA de visión lee cada página (hasta 3 intentos por página) y después se guarda todo en la base de datos (Postgres).
- La lectura se hace de madrugada, de uno en uno. Este documento ha fallado el primer intento y 3 reintentos, con esperas entre ellos. En cada reintento se conserva lo ya leído y solo se repite lo que faltaba.
- Te doy los mensajes de error y, si se puede, la primera página que falló.

Decide:
- causa:
  · base_datos: cortes de tiempo o bloqueos al guardar (statement timeout, lock timeout, deadlock, «tiempo agotado (15 min)» con las páginas ya leídas).
  · servicio_ia: el servicio de lectura no respondió o rechazó la petición (429, 5xx, timeout, sin crédito, clave no válida).
  · lectura: la IA contestó pero lo leído no vale (no cumple el contrato, respuesta cortada, importes que no cuadran, se negó a leerlo).
  · fichero: el fichero está dañado, vacío, protegido, ilegible, no es un documento de compra o ya no está en el servidor.
  · configuracion: falta algo del sistema (secreto, función, columna, permiso).
  · desconocida: no se puede saber con lo que hay.
- solucionable y accion:
  · «reintentar»: otro intento igual puede salir bien (fallos pasajeros de la base de datos o del servicio de IA).
  · «releer»: conviene leer el documento entero otra vez porque lo leído está mal o incompleto y la página se ve legible.
  · «ninguna» (solucionable = false): repetir no va a cambiar nada (fichero dañado o ilegible, no es una factura ni un albarán, falta crédito o configuración, el mismo error de contrato en todos los intentos con una página que no se puede leer).
  Sé prudente: cada intento cuesta dinero. Si los 4 intentos han dado exactamente el mismo error que no es pasajero, no tiene arreglo solo.
- explicacion: una o dos frases en español de España, claras para el dueño del restaurante, sin jerga técnica. Di qué ha pasado y, si no tiene arreglo solo, qué tiene que hacer (por ejemplo, volver a hacer la foto con más luz o subir el PDF original).`;

const corto = (s: string | null | undefined, n: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

/** Lo que se sabe del fallo, en texto. */
export function mensajeRevision(t: TrabajoFallo, paginas: PaginaFallo[], hayMuestra: boolean): string {
  const lineas = [
    `Documento: «${corto(t.nombre_original, 200)}» (${t.origen ?? "origen desconocido"}, ${t.num_paginas} ${t.num_paginas === 1 ? "pieza" : "piezas"}).`,
    `Intentos fallidos: ${t.fallos_nocturnos ?? "?"}.`,
    `Último error del trabajo: ${corto(t.ultimo_error ?? t.error, 1200) || "(sin mensaje)"}`,
    "",
    "Páginas:",
    ...paginas.map((p) =>
      `- ${p.numero}: ${p.estado}` +
      (p.mime ? ` · ${p.mime}` : "") +
      (p.bytes ? ` · ${Math.round(p.bytes / 1024)} KB` : "") +
      (p.intentos ? ` · ${p.intentos} intentos` : "") +
      (p.error ? ` · error: ${corto(p.error, 500)}` : "")
    ),
    "",
    hayMuestra
      ? "Te adjunto la primera página que falló (o la primera del documento)."
      : "No se ha podido adjuntar ninguna página (no está en el servidor, pesa demasiado o su formato no se puede enseñar).",
  ];
  return lineas.join("\n");
}

/** La página que se le enseña a Claude: la primera sin leer; si todas están leídas, la 1. */
export function paginaDeMuestra(paginas: PaginaFallo[]): PaginaFallo | null {
  const vale = (p: PaginaFallo) =>
    !!p.storage_path && !!p.mime && MIMES_MUESTRA.includes(p.mime) && (p.bytes ?? 0) > 0 && (p.bytes ?? 0) <= MAX_BYTES_MUESTRA;
  const orden = [...paginas].sort((a, b) => a.numero - b.numero);
  return orden.find((p) => p.estado !== "completada" && vale(p)) ?? orden.find(vale) ?? null;
}

/** Deja el veredicto de Claude en algo coherente (nunca lanza). */
export function leerRevision(raw: unknown): RevisionFallo {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const causa = (CAUSAS as readonly string[]).includes(String(r.causa)) ? (r.causa as CausaFallo) : "desconocida";
  let accion = (ACCIONES as readonly string[]).includes(String(r.accion)) ? (r.accion as AccionRevision) : "ninguna";
  const solucionable = r.solucionable === true && accion !== "ninguna";
  if (!solucionable) accion = "ninguna";
  const explicacion = corto(typeof r.explicacion === "string" ? r.explicacion : "", 600) ||
    "No se ha podido saber por qué falla la lectura de este documento.";
  return { causa, explicacion, solucionable, accion };
}

export interface Muestra {
  mime: string;
  base64: string;
}

export interface DepsRevision {
  supabase: Supa;
  /** Pregunta a Claude y devuelve su JSON (y, si lo sabe, el modelo). */
  preguntar: (p: { sistema: string; mensaje: string; muestra: Muestra | null }) => Promise<{ datos: unknown; modelo?: string }>;
  /** Descarga una pieza de Storage en base64. */
  descargar: (path: string) => Promise<string>;
}

/**
 * Revisa el trabajo y guarda el veredicto. Devuelve el estado en que queda
 * («programado», «fallido»), o null si no estaba esperando revisión. Si Claude
 * falla, LANZA: la base de datos lo vuelve a pedir una vez y, si tampoco,
 * cierra el trabajo como fallido.
 */
export async function revisarTrabajoFallido(deps: DepsRevision, trabajoId: string): Promise<string | null> {
  const { supabase } = deps;
  const { data: t, error: e1 } = await supabase.from("ocr_trabajos")
    .select("id, estado, nombre_original, origen, num_paginas, fallos_nocturnos, ultimo_error, error")
    .eq("id", trabajoId).maybeSingle();
  if (e1) throw new Error(`ocr_trabajos: ${e1.message}`);
  if (!t || t.estado !== "revisando") return null;
  const { data: filas, error: e2 } = await supabase.from("ocr_trabajo_paginas")
    .select("numero, estado, intentos, error, mime, bytes, storage_path")
    .eq("trabajo_id", trabajoId).order("numero");
  if (e2) throw new Error(`ocr_trabajo_paginas: ${e2.message}`);
  const paginas = (filas ?? []) as PaginaFallo[];

  let muestra: Muestra | null = null;
  const p = paginaDeMuestra(paginas);
  if (p?.storage_path && p.mime) {
    try {
      muestra = { mime: p.mime, base64: await deps.descargar(p.storage_path) };
    } catch (e) {
      console.warn(`[revisar] no se pudo descargar la página ${p.numero} de ${trabajoId}:`, (e as Error)?.message ?? e);
    }
  }

  const r = await deps.preguntar({
    sistema: SISTEMA_REVISION,
    mensaje: mensajeRevision(t as TrabajoFallo, paginas, !!muestra),
    muestra,
  });
  const revision: RevisionFallo = { ...leerRevision(r.datos), ...(r.modelo ? { modelo: r.modelo } : {}) };
  const { data: estado, error: e3 } = await supabase.rpc("ocr_nocturna_aplicar_revision", {
    p_trabajo_id: trabajoId,
    p_revision: revision,
  });
  if (e3) throw new Error(`ocr_nocturna_aplicar_revision: ${e3.message}`);
  console.log(`[revisar] ${trabajoId}: ${revision.causa} · ${revision.accion} → ${estado ?? "sin cambio"}`);
  return (estado as string | null) ?? null;
}
