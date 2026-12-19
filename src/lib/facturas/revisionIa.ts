/**
 * Revisión diaria del chat IA de Facturas (17/12/2026, petición del dueño).
 * Tipos, textos y cálculos sin React de lo que guarda la función revisar-chat-ia
 * (tablas chat_ia_revisiones y chat_ia_revision_dias, migración 20270102100000).
 */

export type VeredictoRevision = "correcta" | "mejorable" | "incorrecta" | "fallo_tecnico" | "sin_valorar";
export type DecisionRevision = "pendiente" | "confirmado" | "descartado";

export interface RevisionChatIa {
  id: number;
  mensaje_id: string;
  conversacion_id: string | null;
  dia: string;
  preguntado_en: string | null;
  pregunta: string;
  respuesta: string;
  veredicto: VeredictoRevision;
  tipo_fallo: string | null;
  motivo: string | null;
  respuesta_correcta: string | null;
  confianza: number | null;
  senales: {
    valoracion?: 1 | -1;
    comentario?: string;
    repregunta?: { texto: string; segundos: number };
    aviso?: "error" | "sin_datos";
    sin_herramientas?: boolean;
    datos_cambiados?: boolean;
  } | null;
  decision: DecisionRevision;
}

export interface DiaRevisado {
  dia: string;
  total: number;
  revisadas: number;
  ultimo_intento: string | null;
  terminado_en: string | null;
  error: string | null;
}

export const VEREDICTOS: Record<VeredictoRevision, { texto: string; clase: string; orden: number }> = {
  incorrecta: { texto: "Incorrecta", clase: "bg-destructive/10 text-destructive border-destructive/30", orden: 0 },
  fallo_tecnico: { texto: "No contestó", clase: "bg-orange-500/10 text-orange-700 dark:text-orange-400 border-orange-500/30", orden: 1 },
  mejorable: { texto: "Mejorable", clase: "bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30", orden: 2 },
  sin_valorar: { texto: "Sin valorar", clase: "bg-muted text-muted-foreground border-border", orden: 3 },
  correcta: { texto: "Correcta", clase: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30", orden: 4 },
};

export const TIPOS_FALLO: Record<string, string> = {
  cifra_erronea: "Cifra que no cuadra",
  no_hay_falso: "Dijo «no hay» y sí había",
  periodo_o_filtro_mal: "Periodo o proveedor equivocado",
  consulta_equivocada: "Buscó lo que no era",
  invento_sin_datos: "Contestó sin mirar los datos",
  no_responde: "No respondió a lo preguntado",
  confusa_o_incompleta: "Confusa o incompleta",
  error_tecnico: "Fallo técnico",
  otro: "Otro",
};

/** Las que hay que mirar: incorrectas, sin respuesta y mejorables. */
export const esParaMirar = (r: Pick<RevisionChatIa, "veredicto">) =>
  r.veredicto === "incorrecta" || r.veredicto === "fallo_tecnico" || r.veredicto === "mejorable";

export interface ResumenDia {
  dia: string;
  total: number;
  correctas: number;
  mejorables: number;
  incorrectas: number;
  fallos: number;
  sinValorar: number;
  /** Por mirar (incorrecta, mejorable o sin respuesta) que aún no se han confirmado ni descartado. */
  porDecidir: number;
  /** % de correctas sobre las valoradas (sin las paradas ni las no revisables); null si no hay ninguna. */
  acierto: number | null;
  terminado: boolean;
  pendientes: number;
  error: string | null;
}

/** Un resumen por día, del más reciente al más antiguo (los días sin revisiones que constan en `dias` también salen). */
export function resumenPorDia(revisiones: RevisionChatIa[], dias: DiaRevisado[]): ResumenDia[] {
  const porDia = new Map<string, RevisionChatIa[]>();
  for (const r of revisiones) {
    const l = porDia.get(r.dia) ?? [];
    l.push(r);
    porDia.set(r.dia, l);
  }
  const info = new Map(dias.map((d) => [d.dia, d]));
  const claves = [...new Set([...porDia.keys(), ...info.keys()])].sort().reverse();
  return claves.map((dia) => {
    const l = porDia.get(dia) ?? [];
    const cuenta = (v: VeredictoRevision) => l.filter((r) => r.veredicto === v).length;
    const correctas = cuenta("correcta");
    const mejorables = cuenta("mejorable");
    const incorrectas = cuenta("incorrecta");
    const fallos = cuenta("fallo_tecnico");
    const valoradas = correctas + mejorables + incorrectas + fallos;
    const d = info.get(dia);
    return {
      dia,
      total: Math.max(l.length, d?.total ?? 0),
      correctas,
      mejorables,
      incorrectas,
      fallos,
      sinValorar: cuenta("sin_valorar"),
      porDecidir: l.filter((r) => esParaMirar(r) && r.decision === "pendiente").length,
      acierto: valoradas > 0 ? Math.round((correctas / valoradas) * 100) : null,
      terminado: !!d?.terminado_en,
      pendientes: Math.max(0, (d?.total ?? l.length) - l.length),
      error: d?.error ?? null,
    };
  });
}

/** Primero lo que hay que mirar (incorrectas, sin respuesta, mejorables), luego el resto; dentro, por hora. */
export function ordenarRevisiones(l: RevisionChatIa[]): RevisionChatIa[] {
  return [...l].sort((a, b) =>
    VEREDICTOS[a.veredicto].orden - VEREDICTOS[b.veredicto].orden
    || (a.preguntado_en ?? "").localeCompare(b.preguntado_en ?? ""));
}

const FECHA_CORTA = new Intl.DateTimeFormat("es-ES", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/** «mar 16 dic» (el día viene como AAAA-MM-DD, sin zona). */
export function textoDia(dia: string): string {
  const d = new Date(`${dia}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? dia : FECHA_CORTA.format(d).replace(/\./g, "");
}

/** «09:41» en hora de Madrid. */
export function textoHora(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : new Intl.DateTimeFormat("es-ES", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Madrid" }).format(d);
}

/** Lo que dice el botón de la barra: «IA 92 % bien», o «IA · 2 por mirar». */
export function textoBoton(r: ResumenDia | undefined): { corto: string; aviso: boolean } {
  if (!r || r.total === 0 || r.acierto === null) return { corto: "Revisión IA", aviso: false };
  if (r.porDecidir > 0) return { corto: `IA · ${r.porDecidir} por mirar`, aviso: true };
  return { corto: `IA ${r.acierto} % bien`, aviso: false };
}
