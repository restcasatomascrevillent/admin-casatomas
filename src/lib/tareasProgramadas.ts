/**
 * Super Admin › Tickets › Tareas programadas (19/12/2026). Las tareas automáticas del panel que el dueño quiere tener
 * a la vista, con su estado real en pg_cron (migración 20270105100000_tareas_programadas_estado).
 *
 * El catálogo (nombre, qué hace, cuándo) vive aquí; la base de datos solo da el estado. «Control de fotos de la carta
 * y vinos» todavía no hace nada: no tiene tarea en pg_cron y sale como «sin activar».
 */
import { supabase } from "@/integrations/supabase/client";

export type ClaveTarea = "lectura-facturas" | "revision-ia" | "logs-drive" | "logs-diarios" | "fotos-carta-vinos";

export interface TareaCatalogo {
  clave: ClaveTarea;
  nombre: string;
  queHace: string;
  cuando: string;
  /** Nombre de la tarea en pg_cron; null si todavía no existe (no hace nada). */
  job: string | null;
  /** Dónde se ven los resultados en el panel. */
  enlace?: { texto: string; ruta: string };
}

export const TAREAS: TareaCatalogo[] = [
  {
    clave: "lectura-facturas",
    nombre: "Lectura de facturas y albaranes",
    queHace:
      "Lee, de uno en uno, los documentos subidos durante el día. Si uno falla lo reintenta 3 veces y, si sigue fallando, Claude revisa el motivo y decide si merece otro intento.",
    cuando: "Cada madrugada a las 3:00",
    job: "facturas-lectura-nocturna",
    enlace: { texto: "Ver en Facturas › Cargar", ruta: "/facturas?tab=cargar" },
  },
  {
    clave: "revision-ia",
    nombre: "Revisión retrospectiva de la IA",
    queHace:
      "Revisa las respuestas que dio el chat IA de Facturas el día anterior: repite sus consultas y otra IA dice si cada respuesta fue correcta, mejorable o incorrecta.",
    cuando: "Cada mañana desde las 7:00",
    job: "chat-ia-revision-diaria",
    enlace: { texto: "Ver en Facturas (botón «IA»)", ruta: "/facturas" },
  },
  {
    clave: "logs-drive",
    nombre: "Subida de logs y auditoría a Drive",
    queHace:
      "Guarda la semana anterior en Drive › LOGS: tareas programadas, auditoría, web y admin, un fichero de cada.",
    cuando: "Cada lunes a las 0:05",
    job: "logs-drive-semanal",
    enlace: { texto: "Ver en Auditoría", ruta: "/super-admin/auditoria" },
  },
  {
    clave: "logs-diarios",
    nombre: "Revisión diaria de logs",
    queHace:
      "Agrupa los errores de la web y del panel y, una vez al día, pasa a Linear los fallos nuevos (los de Facturas no). Los críticos se pasan al momento.",
    cuando: "Tanda diaria a las 7:00 (procesa cada 5 minutos)",
    job: "procesar-logs-web",
    enlace: { texto: "Ver en Logs", ruta: "/super-admin/logs" },
  },
  {
    clave: "fotos-carta-vinos",
    nombre: "Control de fotos de la carta y vinos",
    queHace: "Por ahora no hace nada. Más adelante revisará las fotos de los platos y de los vinos.",
    cuando: "Sin programar",
    job: null,
  },
];

export interface EjecucionCron {
  inicio: string;
  fin: string | null;
  estado: string;
  mensaje: string | null;
}

export interface EstadoJob {
  existe: boolean;
  activa?: boolean;
  horario?: string;
  ultima?: EjecucionCron | null;
  ejecuciones_7d?: number;
  fallos_7d?: number;
  ultimo_fallo?: { inicio: string; mensaje: string | null } | null;
}

export interface EstadoTareas {
  ahora: string;
  cron: boolean;
  tareas: Record<string, EstadoJob>;
  revision_ia: {
    dia: string;
    total: number;
    revisadas: number;
    ultimo_intento: string | null;
    terminado_en: string | null;
    error: string | null;
  } | null;
  /** Lectura nocturna de facturas (20270107100000). Sin esa migración no viene. */
  lectura_facturas?: {
    nocturna: boolean;
    esperando: number;
    tanda: {
      dia: string;
      total: number;
      leidas: number;
      duplicadas: number;
      fallidas: number;
      canceladas: number;
      en_cola: number;
      reintentos: number;
      revisadas_ia: number;
      ultimo_fin: string | null;
    } | null;
  } | null;
  logs_diarios: {
    ultimo_ok?: string | null;
    ultimo_fin?: string | null;
    ultimo_error?: string | null;
    tanda_ultimo_dia?: string | null;
    tanda_hora?: number | null;
  } | null;
}

export async function leerEstadoTareas(): Promise<EstadoTareas> {
  // La función aún no está en los tipos generados de Supabase.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc("tareas_programadas_estado");
  if (error) throw new Error(error.message);
  return data as EstadoTareas;
}

/** Lanza ya la lectura de lo que espera a las 03:00 (solo super admin). Devuelve cuántos documentos entran. */
export async function leerFacturasAhora(): Promise<number> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc("ocr_nocturna_leer_ahora");
  if (error) throw new Error(error.message);
  return Number((data as { documentos?: unknown } | null)?.documentos ?? 0);
}

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

/** La migración aún no se ha aplicado (la función no existe). */
export function esSinMigracionTareas(error: unknown): boolean {
  const m = error instanceof Error ? error.message : String(error ?? "");
  return /tareas_programadas_estado|PGRST202|Could not find the function/i.test(m);
}

export type Semaforo = "ok" | "aviso" | "error" | "pausa" | "inactiva";

export interface Resumen {
  semaforo: Semaforo;
  etiqueta: string;
  /** Frase con el último resultado, en palabras normales. */
  detalle: string;
}

const fechaHora = (iso: string) =>
  new Date(iso).toLocaleString("es-ES", {
    timeZone: "Europe/Madrid",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

const fechaDia = (dia: string) =>
  new Date(`${dia}T12:00:00Z`).toLocaleDateString("es-ES", { timeZone: "Europe/Madrid", day: "numeric", month: "short" });

/** Estado de una tarea en palabras: semáforo, etiqueta corta y último resultado. */
export function resumirTarea(t: TareaCatalogo, e: EstadoTareas | undefined): Resumen {
  if (!t.job) return { semaforo: "inactiva", etiqueta: "Sin activar", detalle: "Todavía no hace nada." };
  const j = e?.tareas[t.job];
  if (!e || !j) return { semaforo: "inactiva", etiqueta: "Sin datos", detalle: "No se ha podido leer el estado." };
  if (!j.existe)
    return { semaforo: "inactiva", etiqueta: "No instalada", detalle: "No está programada en esta base de datos." };
  if (j.activa === false) return { semaforo: "pausa", etiqueta: "En pausa", detalle: "Está programada pero desactivada." };

  const ultima = j.ultima;
  let detalle = ultima ? `Última ejecución: ${fechaHora(ultima.inicio)}.` : "Aún no se ha ejecutado.";
  let semaforo: Semaforo = ultima?.estado === "failed" ? "error" : "ok";

  if (t.clave === "revision-ia" && e.revision_ia) {
    const r = e.revision_ia;
    detalle = r.terminado_en
      ? `Revisado el ${fechaDia(r.dia)}: ${r.revisadas} de ${r.total} respuestas.`
      : `Revisando el ${fechaDia(r.dia)}: ${r.revisadas} de ${r.total} respuestas.`;
    if (r.error) {
      detalle += ` Último error: ${r.error}`;
      if (semaforo === "ok") semaforo = "aviso";
    }
  }
  if (t.clave === "lectura-facturas" && e.lectura_facturas) {
    const l = e.lectura_facturas;
    const partes: string[] = [];
    if (!l.nocturna) partes.push("Desactivada: ahora mismo los documentos se leen al subirlos.");
    partes.push(l.esperando > 0 ? `${plural(l.esperando, "documento espera", "documentos esperan")} a las 3:00.` : "No hay documentos esperando.");
    const d = l.tanda;
    if (d) {
      const hechos = [plural(d.leidas, "leído", "leídos")];
      if (d.duplicadas > 0) hechos.push(plural(d.duplicadas, "ya existía", "ya existían"));
      if (d.fallidas > 0) hechos.push(plural(d.fallidas, "sin poder leerse", "sin poder leerse"));
      if (d.en_cola > 0) hechos.push(`${d.en_cola} todavía en cola`);
      let frase = `Tanda del ${fechaDia(d.dia)}: ${plural(d.total, "documento", "documentos")} (${hechos.join(", ")}).`;
      if (d.reintentos > 0) frase += ` ${plural(d.reintentos, "reintento", "reintentos")}`;
      if (d.revisadas_ia > 0) frase += `${d.reintentos > 0 ? " y " : " "}${plural(d.revisadas_ia, "revisado", "revisados")} por Claude`;
      if (d.reintentos > 0 || d.revisadas_ia > 0) frase += ".";
      partes.push(frase);
      if (d.fallidas > 0) semaforo = "error";
      else if (semaforo === "ok" && d.reintentos > 0) semaforo = "aviso";
    }
    detalle = partes.join(" ");
    if (!l.nocturna && semaforo === "ok") semaforo = "aviso";
  }
  if (t.clave === "logs-diarios" && e.logs_diarios) {
    const l = e.logs_diarios;
    const partes: string[] = [];
    if (l.tanda_hora == null) partes.push("Sin tanda diaria: pasa los fallos a Linear según los umbrales.");
    else if (l.tanda_ultimo_dia) partes.push(`Última tanda a Linear: ${fechaDia(l.tanda_ultimo_dia)} (a las ${l.tanda_hora}:00).`);
    else partes.push(`Tanda diaria a las ${l.tanda_hora}:00, aún sin hacer.`);
    if (l.ultimo_ok) partes.push(`Último proceso correcto: ${fechaHora(l.ultimo_ok)}.`);
    if (l.ultimo_error) {
      partes.push(`Último error: ${l.ultimo_error}`);
      if (semaforo === "ok") semaforo = "aviso";
    }
    detalle = partes.join(" ");
  }
  if (semaforo === "ok" && (j.fallos_7d ?? 0) > 0) semaforo = "aviso";

  const etiqueta = semaforo === "error" ? "Falló" : semaforo === "aviso" ? "Con avisos" : "Activa";
  return { semaforo, etiqueta, detalle };
}
