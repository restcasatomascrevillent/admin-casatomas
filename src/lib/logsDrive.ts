import type { ArbolLogs, SemanaLogs } from "@/hooks/useLogsDrive";

/**
 * Textos y cuentas de Super Admin › Auditoría › «Logs en Drive» (21/12/2026,
 * el dueño: «no es intuitivo, no te dice información, no se sabe lo que se ha
 * hecho ni lo que se puede revisar»). Aquí está lo que la pantalla explica:
 * qué es cada fichero, si una semana está completa, cuándo se guardó, cuál es
 * la próxima copia y qué semanas faltan. Sin React, para probarlo suelto.
 */

export const formatoTamano = (b: number | null | undefined) =>
  b === null || b === undefined
    ? ""
    : b < 1024 * 1024
      ? `${Math.max(1, Math.round(b / 1024)).toLocaleString("es-ES")} KB`
      : `${(b / 1024 / 1024).toLocaleString("es-ES", { maximumFractionDigits: 1 })} MB`;

// En español «6421» sale sin punto si no se le obliga; aquí siempre con él (6.421).
const FORMATO_NUMERO = new Intl.NumberFormat("es-ES", {
  useGrouping: "always",
} as unknown as Intl.NumberFormatOptions);
const numero = (n: number) => FORMATO_NUMERO.format(n);

/** «Semana 2026-12-07» o «2026-12-07» → «2026-12-07»; null si no trae fecha. */
export function lunesDeSemana(nombre: string): string | null {
  return /(\d{4}-\d{2}-\d{2})/.exec(nombre)?.[1] ?? null;
}

const utc = (dia: string) => new Date(`${dia}T12:00:00Z`);
const sumarDias = (dia: string, n: number) => {
  const d = utc(dia);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const texto = (dia: string, opciones: Intl.DateTimeFormatOptions) =>
  utc(dia).toLocaleDateString("es-ES", { timeZone: "UTC", ...opciones });

/** «Semana 2026-12-07» → «Semana del 7 al 13 de dic». */
export function etiquetaSemana(nombre: string): string {
  const lunes = lunesDeSemana(nombre);
  if (!lunes) return nombre;
  const ini = utc(lunes);
  const fin = utc(sumarDias(lunes, 6));
  const mes = (d: Date) =>
    d.toLocaleDateString("es-ES", { month: "short", timeZone: "UTC" });
  return ini.getUTCMonth() === fin.getUTCMonth()
    ? `Semana del ${ini.getUTCDate()} al ${fin.getUTCDate()} de ${mes(fin)}`
    : `Semana del ${ini.getUTCDate()} de ${mes(ini)} al ${fin.getUTCDate()} de ${mes(fin)}`;
}

/** «12 Diciembre» → «Diciembre». */
export const etiquetaMes = (nombre: string) => nombre.replace(/^\d{2}\s+/, "");

export interface DiaSemana {
  /** «2026-12-07». */
  dia: string;
  /** «lun 7». */
  corta: string;
  /** «lunes, 7 de diciembre de 2026». */
  larga: string;
}

/** Los siete días (lunes a domingo) de la semana que empieza ese lunes. */
export function diasDeSemana(lunes: string): DiaSemana[] {
  return Array.from({ length: 7 }, (_, i) => {
    const dia = sumarDias(lunes, i);
    return {
      dia,
      corta: `${texto(dia, { weekday: "short" }).replace(".", "")} ${utc(dia).getUTCDate()}`,
      larga: texto(dia, {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      }),
    };
  });
}

/** Instante ISO → «lun 21 dic, 00:05» en hora de Madrid. */
export function fechaHoraMadrid(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const dia = d
    .toLocaleDateString("es-ES", {
      timeZone: "Europe/Madrid",
      weekday: "short",
      day: "numeric",
      month: "short",
    })
    .replace(/\./g, "")
    .replace(",", "");
  const hora = d.toLocaleTimeString("es-ES", {
    timeZone: "Europe/Madrid",
    hour: "2-digit",
    minute: "2-digit",
  });
  return `${dia}, ${hora}`;
}

// ─── Qué es cada fichero ────────────────────────────────────────────────────

export interface InfoLog {
  nombre: string;
  /** Nombre para personas. */
  titulo: string;
  /** Qué hay dentro, en una frase. */
  queEs: string;
  /** Para qué sirve mirarlo. */
  paraQue: string;
  /** Cómo se llama cada línea: «registro», «evento», «ejecución». */
  unidad: [singular: string, plural: string];
  /** Texto que deja solo los fallos al buscar, y cómo se llama el botón. */
  soloFallos?: { buscar: string; etiqueta: string };
}

export const INFO_LOGS: InfoLog[] = [
  {
    nombre: "auditoria.log",
    titulo: "Auditoría del panel",
    queEs:
      "Quién ha hecho qué en el panel: inicios de sesión, altas, cambios y borrados (reservas, carta, facturas, usuarios…), con el antes y el después.",
    paraQue:
      "Saber quién cambió algo y cuándo, también pasados los 35 días que guarda el panel. Se lee por días, igual que «Por día».",
    unidad: ["registro", "registros"],
  },
  {
    nombre: "web.log",
    titulo: "Visitas y errores de la web",
    queEs:
      "Lo que hacen los clientes en la web: páginas vistas, clics, búsquedas en la carta y los errores que les han salido.",
    paraQue:
      "Ver qué pasó en la web un día concreto o buscar un error que haya tenido un cliente.",
    unidad: ["evento", "eventos"],
    soloFallos: { buscar: '"error"', etiqueta: "Solo errores" },
  },
  {
    nombre: "admin.log",
    titulo: "Errores del panel y del servidor",
    queEs:
      "Los fallos del panel de administración, de las funciones del servidor y de las tareas automáticas.",
    paraQue: "Comprobar si algo falló por detrás y a qué hora.",
    unidad: ["evento", "eventos"],
    soloFallos: { buscar: '"error"', etiqueta: "Solo errores" },
  },
  {
    nombre: "tareas-programadas.log",
    titulo: "Tareas automáticas",
    queEs:
      "Cada vez que se ha ejecutado una tarea programada (avisos de Telegram, facturas, Instagram, reservas…), si acabó bien y cuánto tardó.",
    paraQue:
      "Comprobar que una tarea se ejecutó a su hora o ver por qué falló.",
    unidad: ["ejecución", "ejecuciones"],
    soloFallos: { buscar: '"failed"', etiqueta: "Solo las que fallaron" },
  },
];

const INFO_DESCONOCIDO = (nombre: string): InfoLog => ({
  nombre,
  titulo: nombre,
  queEs: "Fichero guardado en la carpeta de la semana.",
  paraQue: "",
  unidad: ["línea", "líneas"],
});

export const infoDeLog = (nombre: string): InfoLog =>
  INFO_LOGS.find((i) => i.nombre === nombre) ?? INFO_DESCONOCIDO(nombre);

/** «6.421 registros» / «1 ejecución» / «Sin registros». */
export function cuentaDeLog(info: InfoLog, lineas: number | null | undefined) {
  if (lineas === null || lineas === undefined) return "";
  if (lineas === 0) return `Sin ${info.unidad[1]}`;
  return `${numero(lineas)} ${info.unidad[lineas === 1 ? 0 : 1]}`;
}

// ─── Estado de lo guardado ──────────────────────────────────────────────────

export interface EstadoSemana {
  completa: boolean;
  /** Títulos de los ficheros que faltan. */
  faltan: string[];
  /** Suma de registros de los ficheros (null si Drive no lo dice de ninguno). */
  registros: number | null;
  bytes: number;
  /** Cuándo se guardó el último fichero (ISO) o null. */
  guardado: string | null;
}

export function estadoSemana(
  semana: Pick<SemanaLogs, "ficheros">,
): EstadoSemana {
  const nombres = new Set(semana.ficheros.map((f) => f.nombre));
  const faltan = INFO_LOGS.filter((i) => !nombres.has(i.nombre)).map(
    (i) => i.titulo,
  );
  const conLineas = semana.ficheros.filter(
    (f) => f.lineas !== null && f.lineas !== undefined,
  );
  const fechas = semana.ficheros
    .map((f) => f.guardado)
    .filter((g): g is string => !!g)
    .sort();
  return {
    completa: faltan.length === 0,
    faltan,
    registros: conLineas.length
      ? conLineas.reduce((t, f) => t + (f.lineas ?? 0), 0)
      : null,
    bytes: semana.ficheros.reduce((t, f) => t + (f.bytes ?? 0), 0),
    guardado: fechas.at(-1) ?? null,
  };
}

/** Todas las semanas del árbol, la más reciente primero. */
export function semanasDelArbol(arbol: ArbolLogs | undefined): SemanaLogs[] {
  return (arbol?.anios ?? [])
    .flatMap((a) => a.meses.flatMap((m) => m.semanas))
    .sort((a, b) => b.nombre.localeCompare(a.nombre));
}

export interface SemanaPendiente {
  lunes: string;
  /** Vacío = no hay nada de esa semana en Drive. */
  faltan: string[];
  nada: boolean;
}

/**
 * De las últimas semanas terminadas (`recientes`, lunes «AAAA-MM-DD»), las que
 * no están en Drive o están a medias: son las que aún se pueden guardar a mano.
 */
export function semanasPendientes(
  arbol: ArbolLogs | undefined,
  recientes: readonly string[],
): SemanaPendiente[] {
  const porLunes = new Map(
    semanasDelArbol(arbol).map((s) => [lunesDeSemana(s.nombre), s]),
  );
  return recientes.flatMap((lunes): SemanaPendiente[] => {
    const s = porLunes.get(lunes);
    if (!s || s.ficheros.length === 0)
      return [{ lunes, faltan: [], nada: true }];
    const e = estadoSemana(s);
    return e.completa ? [] : [{ lunes, faltan: e.faltan, nada: false }];
  });
}

/**
 * La próxima copia automática: el lunes siguiente a la última semana
 * terminada (`ultimaTerminada`, su lunes), a las 00:05, y qué semana guarda.
 */
export function proximaCopia(ultimaTerminada: string): {
  dia: string;
  cuando: string;
  semana: string;
} {
  const enCurso = sumarDias(ultimaTerminada, 7);
  const dia = sumarDias(ultimaTerminada, 14);
  return {
    dia,
    cuando: `${texto(dia, { weekday: "long", day: "numeric", month: "long" })} a las 00:05`,
    semana: enCurso,
  };
}

// ─── Leer una línea ─────────────────────────────────────────────────────────

export interface LineaLegible {
  /** «lun 7 · 09:32:10» en hora de Madrid. */
  hora: string;
  titulo: string;
  detalle: string;
  fallo: boolean;
}

const txt = (v: unknown) =>
  typeof v === "string" ? v : v == null ? "" : String(v);

function horaMadrid(v: unknown): string {
  if (typeof v !== "string") return "";
  const d = new Date(v.replace(" ", "T").replace(/([+-]\d{2})$/, "$1:00"));
  if (Number.isNaN(d.getTime())) return "";
  const dia = d
    .toLocaleDateString("es-ES", {
      timeZone: "Europe/Madrid",
      weekday: "short",
      day: "numeric",
    })
    .replace(/\./g, "")
    .replace(",", "");
  const hora = d.toLocaleTimeString("es-ES", {
    timeZone: "Europe/Madrid",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  return `${dia} · ${hora}`;
}

const TIPOS_WEB: Record<string, string> = {
  pagina_vista: "Página vista",
  pagina_salida: "Sale de la página",
  carga_pagina: "Carga de la página",
  scroll: "Desplazamiento",
  clic: "Clic",
  peticion: "Petición al servidor",
  busqueda: "Búsqueda",
  filtro: "Filtro",
  error_integracion: "Error de una integración",
  error_servidor: "Error del servidor",
};

/**
 * Una línea del log dicha para personas: la hora de Madrid y qué pasó. null si
 * la línea no es JSON o no se reconoce (entonces se enseña tal cual).
 */
export function lineaLegible(linea: string): LineaLegible | null {
  let f: Record<string, unknown>;
  try {
    f = JSON.parse(linea);
  } catch {
    return null;
  }
  if (!f || typeof f !== "object") return null;

  if (typeof f.start_time === "string") {
    // Tarea programada (historial de pg_cron).
    const fallo = f.status !== "succeeded";
    const ms =
      typeof f.end_time === "string"
        ? Date.parse(
            f.end_time.replace(" ", "T").replace(/([+-]\d{2})$/, "$1:00"),
          ) -
          Date.parse(
            f.start_time.replace(" ", "T").replace(/([+-]\d{2})$/, "$1:00"),
          )
        : NaN;
    const duracion = Number.isFinite(ms)
      ? ms < 1000
        ? `${Math.max(0, Math.round(ms))} ms`
        : `${(ms / 1000).toLocaleString("es-ES", { maximumFractionDigits: 1 })} s`
      : "";
    return {
      hora: horaMadrid(f.start_time),
      titulo: txt(f.jobname) || `Tarea ${txt(f.jobid)}`,
      detalle: [
        fallo ? "Falló" : "Bien",
        duracion,
        fallo ? txt(f.return_message).split("\n")[0].slice(0, 160) : "",
      ]
        .filter(Boolean)
        .join(" · "),
      fallo,
    };
  }
  if (typeof f.ocurrido_en === "string") {
    // Evento de la web o del panel.
    const tipo = txt(f.tipo);
    const fallo = f.categoria === "error" || f.gravedad === "error";
    return {
      hora: horaMadrid(f.ocurrido_en),
      titulo: TIPOS_WEB[tipo] ?? (tipo.replace(/_/g, " ") || "Evento"),
      detalle: [
        txt(f.ruta) || txt(f.objetivo),
        txt(f.mensaje).split("\n")[0].slice(0, 160),
        [txt(f.dispositivo), txt(f.navegador)].filter(Boolean).join(" "),
      ]
        .filter(Boolean)
        .join(" · "),
      fallo,
    };
  }
  if (typeof f.created_at === "string" && typeof f.accion === "string") {
    // Auditoría (lo normal es leerla por días; esto es para la vista de líneas).
    return {
      hora: horaMadrid(f.created_at),
      titulo: `${txt(f.accion)}${f.tabla ? ` · ${txt(f.tabla)}` : ""}`,
      detalle: txt(f.actor_label) || txt(f.actor_email),
      fallo: f.accion === "login_fallido" || f.accion === "acceso_denegado",
    };
  }
  return null;
}
