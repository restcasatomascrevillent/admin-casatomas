// ============================================================================
//  Auditoría → Control: calendario del mes (19/12/2026, petición de Pablo)
// ----------------------------------------------------------------------------
//  Junta en un solo calendario, por día, lo que Pablo quiere controlar:
//    · facturas: cada archivo subido (ocr_trabajos) y los avisos de facturas;
//    · vinos: el lector de etiquetas (foto leída, datos, foto que ha quedado);
//    · fotos: las fotos de platos (y bebidas y cócteles) subidas;
//    · novedades, menú del día y tapas: lo que se ha creado o cambiado;
//    · IA: las conversaciones completas con la IA de facturas;
//    · carta: altas, bajas y cambios de platos y vinos.
//  Todo son funciones puras (sin Supabase) para probarlas con vitest.
// ============================================================================
import { TAREAS } from "@/lib/tareasProgramadas";
import type { AuditLogEntry } from "@/hooks/useAuditLog";
import { conMayuscula, tareaSencilla } from "../../../supabase/functions/_shared/logs-web/sencillo";

export const CATEGORIAS_CONTROL = ["facturas", "vinos", "fotos", "novedades", "menu", "tapas", "ia", "carta", "tareas"] as const;
export type CategoriaControl = (typeof CATEGORIAS_CONTROL)[number];

export const ETIQUETA_CATEGORIA: Record<CategoriaControl, string> = {
  facturas: "Facturas",
  vinos: "Lector de vinos",
  fotos: "Fotos de platos",
  novedades: "Novedades",
  menu: "Menú del día",
  tapas: "Tapas",
  ia: "Conversaciones IA",
  carta: "Platos y vinos",
  tareas: "Tareas programadas",
};

export type EstadoControl = "ok" | "aviso" | "error";

export interface MensajeIa {
  hora: string;
  pregunta: string;
  respuesta: string;
  regenerada: boolean;
}

export type DatosControl =
  | { tipo: "factura"; archivo: string; estado: string; error: string | null; facturaId: number | null; paginas: number | null }
  | { tipo: "aviso_factura"; titulo: string; mensaje: string | null; clase: string }
  | {
      tipo: "lector";
      miniatura: string | null;
      datos: Record<string, unknown> | null;
      error: string | null;
      aviso: string | null;
      foto: FotoControl | null;
      /** Identificador de traza: el mismo en la lectura y en la subida de la foto del vino. */
      lecturaId?: string | null;
    }
  | { tipo: "foto"; foto: FotoControl }
  | { tipo: "cambio"; entrada: AuditLogEntry }
  | { tipo: "tarea"; tarea: TareaDia; queHace: string; cada: string | null; zona: string | null; revisionIa: RevisionIaDia[] }
  | { tipo: "conversacion"; conversacionId: string; mensajes: MensajeIa[] };

/** Resumen de una tarea programada en un día (tareas_programadas_calendario, 20270106100000). */
export interface TareaDia {
  dia: string;
  tarea: string;
  horario: string | null;
  ejecuciones: number;
  fallos: number;
  primera: string | null;
  ultima: string | null;
  ultimo_estado: string | null;
  ultimo_mensaje: string | null;
  ultimo_fallo_en: string | null;
  ultimo_fallo: string | null;
  segundos_media: number | null;
}

/** Lo que hizo la revisión diaria del chat IA un día. */
export interface RevisionIaDia {
  dia: string;
  dia_revisado: string;
  total: number;
  revisadas: number;
  terminado: boolean;
  error: string | null;
}

export interface TareasCalendario {
  dias: TareaDia[];
  revision_ia: RevisionIaDia[];
}

export interface FotoControl {
  tablaFicha: string | null;
  fichaId: string | null;
  nombre: string | null;
  miniatura: string | null;
  fotoFinal: string | null;
  recorte: string | null;
  eleccion: string | null;
  originalEnDrive: boolean | null;
  aviso: string | null;
  /** Identificador de la lectura de etiqueta de la que salió esta foto (vinos). */
  lecturaId?: string | null;
}

export interface EventoControl {
  id: string;
  categoria: CategoriaControl;
  /** ISO (timestamptz). En las conversaciones, la hora del primer mensaje del día. */
  fecha: string;
  usuario: string;
  titulo: string;
  estado: EstadoControl;
  datos: DatosControl;
}

export interface DiaControl {
  clave: string;
  fecha: Date;
  delMes: boolean;
  esHoy: boolean;
  eventos: EventoControl[];
  porCategoria: Partial<Record<CategoriaControl, { total: number; errores: number; avisos: number }>>;
}

const dosCifras = (n: number) => String(n).padStart(2, "0");
/** AAAA-MM-DD en hora local (el panel se usa en España). */
export const claveDia = (d: Date): string => `${d.getFullYear()}-${dosCifras(d.getMonth() + 1)}-${dosCifras(d.getDate())}`;

/** [inicio, fin) del mes de `mes`, en hora local. */
export function limitesMes(mes: Date): { desde: Date; hasta: Date } {
  return { desde: new Date(mes.getFullYear(), mes.getMonth(), 1), hasta: new Date(mes.getFullYear(), mes.getMonth() + 1, 1) };
}

const texto = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** Nombre de quien lo hizo: el del panel si se conoce, si no la etiqueta de auditoría. */
function quien(e: Pick<AuditLogEntry, "actor_user_id" | "actor_label" | "actor_email">, nombres: Map<string, string>): string {
  const n = e.actor_user_id ? nombres.get(e.actor_user_id) : undefined;
  return n || e.actor_label || e.actor_email || "Desconocido";
}

/** Columnas que cambian solas y no cuentan como «otro cambio». */
const SIN_INTERES = ["id", "created_at", "updated_at", "actualizado_en", "modified_at", "updated_by", "embedding"];
/** Dos registros del mismo hecho (el de control y el del historial) caen a menos de esto. */
const MS_MISMO_HECHO = 3 * 60_000;

const TABLA_CATEGORIA: Record<string, CategoriaControl> = {
  novedades: "novedades",
  menus_diarios: "menu",
  tapas: "tapas",
  Platos: "carta",
  Vinos: "carta",
};

const ENTIDAD: Record<string, [string, string]> = {
  // [nombre, artículo indeterminado]
  novedades: ["novedad", "una"],
  menus_diarios: ["menú del día", "un"],
  tapas: ["tapa", "una"],
  Platos: ["plato", "un"],
  Vinos: ["vino", "un"],
};

/** «Ha creado la novedad «Nochevieja»» en sencillo, para la lista del día. */
export function tituloCambio(e: AuditLogEntry): string {
  const d = obj(e.detalles);
  const fila = { ...obj(d.antes), ...obj(d.despues) };
  const [entidad] = ENTIDAD[e.tabla ?? ""] ?? ["registro", "un"];
  const nombre = texto(fila.nombre) ?? texto(fila.titulo) ?? (e.tabla === "menus_diarios" ? texto(fila.fecha) : null);
  const con = nombre ? ` «${nombre.length > 80 ? `${nombre.slice(0, 79)}…` : nombre}»` : "";
  if (e.accion === "crear") return `Ha añadido ${entidad === "novedad" || entidad === "tapa" ? "la" : "el"} ${entidad}${con}`;
  if (e.accion === "eliminar") return `Ha quitado ${entidad === "novedad" || entidad === "tapa" ? "la" : "el"} ${entidad}${con}`;
  const antes = obj(d.antes);
  const despues = obj(d.despues);
  const cambiados = Object.keys({ ...antes, ...despues }).filter(
    (c) => !["id", "created_at", "updated_at", "actualizado_en", "modified_at", "updated_by", "embedding"].includes(c) && JSON.stringify(antes[c]) !== JSON.stringify(despues[c]),
  );
  const CAMPOS: Record<string, string> = {
    precio_eur: "precio",
    activado: "visibilidad",
    imagen_url: "foto",
    nombre: "nombre",
    descripcion: "descripción",
    categoria: "categoría",
    orden: "orden",
    traducciones: "traducciones",
    alergenos_oficiales: "alérgenos",
    titulo: "título",
    contenido: "texto",
  };
  const lista = cambiados.slice(0, 3).map((c) => CAMPOS[c] ?? c.replace(/_/g, " "));
  return `Ha modificado ${entidad === "novedad" || entidad === "tapa" ? "la" : "el"} ${entidad}${con}${lista.length ? ` (${lista.join(", ")}${cambiados.length > 3 ? "…" : ""})` : ""}`;
}

function fotoDesde(e: AuditLogEntry): FotoControl {
  const d = obj(e.detalles);
  return {
    tablaFicha: texto(d.tabla_ficha),
    fichaId: e.registro_id,
    nombre: texto(d.nombre),
    miniatura: texto(d.miniatura),
    fotoFinal: texto(d.foto_final),
    recorte: texto(d.recorte),
    eleccion: texto(d.eleccion),
    originalEnDrive: typeof d.original_en_drive === "boolean" ? d.original_en_drive : null,
    aviso: texto(d.aviso),
    lecturaId: texto(d.lectura_id),
  };
}

const estadoDe = (resultado: unknown): EstadoControl => (resultado === "fallida" ? "error" : resultado === "aviso" ? "aviso" : "ok");

const TIPO_FICHA: Record<string, string> = { Platos: "plato", Vinos: "vino", Bebidas: "bebida", Cocteles: "cóctel" };

/**
 * Registros de audit_log → eventos del control. Une cada lectura de etiqueta con
 * la foto del vino que salió de ella (misma `lectura_id`) y agrupa las preguntas
 * a la IA en una conversación por día.
 */
export function eventosDesdeAuditoria(entradas: AuditLogEntry[], nombres: Map<string, string> = new Map()): EventoControl[] {
  const eventos: EventoControl[] = [];
  const lectores = new Map<string, EventoControl & { datos: Extract<DatosControl, { tipo: "lector" }> }>();
  const fotosVino: AuditLogEntry[] = [];
  const conversaciones = new Map<string, EventoControl & { datos: Extract<DatosControl, { tipo: "conversacion" }> }>();
  const fotosDeFicha: AuditLogEntry[] = [];
  const lecturasServidor: AuditLogEntry[] = [];

  // Del más antiguo al más reciente: la conversación sale en orden y la lectura va antes que su foto.
  const ordenadas = [...entradas].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  for (const e of ordenadas) {
    const d = obj(e.detalles);
    const evento = e.tipo_evento ?? (e.accion === "ejecutar" ? texto(d.tipo_evento) : null) ?? e.accion;
    if (e.tabla === "control_panel" && evento === "lector_etiqueta_vino") {
      const datos = obj(d.datos);
      const nombre = texto(datos.nombre) ?? texto(d.nombre);
      const ev = {
        id: e.id,
        categoria: "vinos" as const,
        fecha: e.created_at,
        usuario: quien(e, nombres),
        titulo:
          d.resultado === "fallida"
            ? "El lector de etiquetas no ha podido leer la foto"
            : nombre
              ? `Ha leído la etiqueta de «${nombre}»`
              : "Ha leído una etiqueta sin sacar el nombre del vino",
        estado: estadoDe(d.resultado),
        datos: {
          tipo: "lector" as const,
          miniatura: texto(d.miniatura),
          datos: Object.keys(datos).length ? datos : null,
          error: texto(d.error),
          aviso: texto(d.aviso),
          foto: null,
          lecturaId: texto(d.lectura_id),
        },
      };
      eventos.push(ev);
      const lectura = texto(d.lectura_id);
      if (lectura) lectores.set(lectura, ev);
      continue;
    }
    if (e.tabla === "control_panel" && evento === "foto_carta") {
      if (d.tabla_ficha === "Vinos") {
        fotosVino.push(e);
        continue;
      }
      const foto = fotoDesde(e);
      const ficha = TIPO_FICHA[foto.tablaFicha ?? ""] ?? "plato";
      eventos.push({
        id: e.id,
        categoria: "fotos",
        fecha: e.created_at,
        usuario: quien(e, nombres),
        titulo: `Ha subido la foto ${ficha === "bebida" ? "de la bebida" : `del ${ficha}`}${foto.nombre ? ` «${foto.nombre}»` : ""}`,
        estado: estadoDe(d.resultado),
        datos: { tipo: "foto", foto },
      });
      continue;
    }
    if (evento === "consulta_ia" || evento === "regeneracion_ia") {
      const conversacion = texto(d.conversacion_id) ?? `suelta-${e.id}`;
      const dia = claveDia(new Date(e.created_at));
      const clave = `${dia}|${e.actor_user_id ?? ""}|${conversacion}`;
      const mensaje: MensajeIa = {
        hora: e.created_at,
        pregunta: typeof d.pregunta === "string" ? d.pregunta : "",
        respuesta: typeof d.respuesta === "string" ? d.respuesta : "",
        regenerada: evento === "regeneracion_ia",
      };
      const existente = conversaciones.get(clave);
      if (existente) {
        existente.datos.mensajes.push(mensaje);
        if (e.resultado === "fallida") existente.estado = "error";
        continue;
      }
      const ev = {
        id: `ia-${clave}`,
        categoria: "ia" as const,
        fecha: e.created_at,
        usuario: quien(e, nombres),
        titulo: "",
        estado: (e.resultado === "fallida" ? "error" : "ok") as EstadoControl,
        datos: { tipo: "conversacion" as const, conversacionId: conversacion, mensajes: [mensaje] },
      };
      conversaciones.set(clave, ev);
      eventos.push(ev);
      continue;
    }
    // Lector de etiquetas visto desde el servidor (lo único que hay de antes del 21/12/2026).
    if (e.tabla === "acciones_servidor" && (e.registro_id === "extraer-vino-foto" || String(d.operacion ?? "").startsWith("extraer-vino-foto"))) {
      lecturasServidor.push(e);
      continue;
    }
    const categoria = TABLA_CATEGORIA[e.tabla ?? ""];
    // Cambio de foto de un plato o un vino sacado del propio cambio de la ficha.
    if ((e.tabla === "Platos" || e.tabla === "Vinos") && (e.accion === "crear" || e.accion === "actualizar")) {
      const antes = obj(d.antes);
      const despues = obj(d.despues);
      const urlAntes = texto(antes.imagen_url);
      const urlDespues = texto(despues.imagen_url);
      if (urlAntes !== urlDespues && (e.accion === "actualizar" || urlDespues)) {
        fotosDeFicha.push(e);
        const otros = Object.keys({ ...antes, ...despues }).some(
          (c) => !["imagen_url", ...SIN_INTERES].includes(c) && JSON.stringify(antes[c]) !== JSON.stringify(despues[c]),
        );
        if (e.accion === "actualizar" && !otros) continue; // solo cambió la foto: no se repite en «Platos y vinos»
      }
    }
    if (categoria && ["crear", "actualizar", "eliminar"].includes(e.accion)) {
      eventos.push({
        id: e.id,
        categoria,
        fecha: e.created_at,
        usuario: quien(e, nombres),
        titulo: tituloCambio(e),
        estado: "ok",
        datos: { tipo: "cambio", entrada: e },
      });
    }
  }

  // Lo sacado del historial solo entra si el registro de control (más completo) no lo cuenta ya.
  const cerca = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) <= MS_MISMO_HECHO;
  const controlFotos = ordenadas.filter((e) => e.tabla === "control_panel" && obj(e.detalles).tipo_evento === "foto_carta");
  for (const e of fotosDeFicha) {
    if (controlFotos.some((c) => obj(c.detalles).tabla_ficha === e.tabla && c.registro_id === e.registro_id && cerca(c.created_at, e.created_at))) continue;
    const d = obj(e.detalles);
    const fila = { ...obj(d.antes), ...obj(d.despues) };
    const nombre = texto(fila.nombre);
    const final = texto(obj(d.despues).imagen_url);
    const habia = !!texto(obj(d.antes).imagen_url);
    const ficha = e.tabla === "Vinos" ? "vino" : "plato";
    eventos.push({
      id: `foto-${e.id}`,
      categoria: e.tabla === "Vinos" ? "vinos" : "fotos",
      fecha: e.created_at,
      usuario: quien(e, nombres),
      titulo: `Ha ${final ? (habia ? "cambiado" : "subido") : "quitado"} la foto del ${ficha}${nombre ? ` «${nombre}»` : ""}`,
      estado: "ok",
      datos: {
        tipo: "foto",
        foto: {
          tablaFicha: e.tabla,
          fichaId: e.registro_id,
          nombre,
          miniatura: null,
          fotoFinal: final,
          recorte: final && /-carta-/.test(final) ? "con_fondo" : null,
          eleccion: null,
          originalEnDrive: null,
          aviso: null,
        },
      },
    });
  }
  const controlLectores = ordenadas.filter((e) => e.tabla === "control_panel" && obj(e.detalles).tipo_evento === "lector_etiqueta_vino");
  for (const e of lecturasServidor) {
    if (controlLectores.some((c) => c.actor_user_id === e.actor_user_id && cerca(c.created_at, e.created_at))) continue;
    const fallo = (e.resultado ?? obj(e.detalles).resultado) === "fallida";
    eventos.push({
      id: `lector-${e.id}`,
      categoria: "vinos",
      fecha: e.created_at,
      usuario: quien(e, nombres),
      titulo: fallo ? "El lector de etiquetas no ha podido leer la foto" : "Ha leído la etiqueta de un vino",
      estado: fallo ? "error" : "ok",
      datos: { tipo: "lector", miniatura: null, datos: null, error: null, aviso: null, foto: null },
    });
  }

  // Foto del vino: con su lectura si se sabe; si no, sola en «Lector de vinos».
  for (const e of fotosVino) {
    const foto = fotoDesde(e);
    const lector = lectores.get(texto(obj(e.detalles).lectura_id) ?? "");
    if (lector && !lector.datos.foto) {
      lector.datos.foto = foto;
      if (lector.estado === "ok" && estadoDe(obj(e.detalles).resultado) === "aviso") lector.estado = "aviso";
      if (foto.nombre && lector.titulo.startsWith("Ha leído una etiqueta")) lector.titulo = `Ha leído la etiqueta de «${foto.nombre}»`;
      continue;
    }
    eventos.push({
      id: e.id,
      categoria: "vinos",
      fecha: e.created_at,
      usuario: quien(e, nombres),
      titulo: `Ha subido la foto del vino${foto.nombre ? ` «${foto.nombre}»` : ""}`,
      estado: estadoDe(obj(e.detalles).resultado),
      datos: { tipo: "foto", foto },
    });
  }

  for (const c of conversaciones.values()) {
    const primera = c.datos.mensajes[0]?.pregunta.replace(/\s+/g, " ").trim() ?? "";
    const n = c.datos.mensajes.length;
    c.titulo = `${n === 1 ? "1 pregunta" : `${n} preguntas`} a la IA de facturas${primera ? `: «${primera.length > 90 ? `${primera.slice(0, 89)}…` : primera}»` : ""}`;
  }
  return eventos;
}

export interface TrabajoFactura {
  id: string;
  created_at: string;
  nombre_original: string;
  estado: string;
  error: string | null;
  factura_id: number | null;
  creado_por: string | null;
  num_paginas?: number | null;
}

/** Cada archivo subido en «Cargar» facturas. */
export function eventosDesdeFacturas(trabajos: TrabajoFactura[], nombres: Map<string, string> = new Map()): EventoControl[] {
  return trabajos.map((t) => {
    const estado: EstadoControl = t.estado === "fallido" ? "error" : t.estado === "duplicado" ? "aviso" : "ok";
    return {
      id: `ocr-${t.id}`,
      categoria: "facturas",
      fecha: t.created_at,
      usuario: (t.creado_por && nombres.get(t.creado_por)) || "Desconocido",
      titulo: `Ha subido «${t.nombre_original}»`,
      estado,
      datos: {
        tipo: "factura",
        archivo: t.nombre_original,
        estado: t.estado,
        error: texto(t.error),
        facturaId: t.factura_id,
        paginas: typeof t.num_paginas === "number" ? t.num_paginas : null,
      },
    };
  });
}

export interface AvisoFactura {
  id: string;
  created_at: string | null;
  tipo: string;
  titulo: string;
  mensaje: string | null;
}

/** Avisos de facturas (subidas de precio, proveedor nuevo…): los genera el sistema. */
export function eventosDesdeAvisos(avisos: AvisoFactura[]): EventoControl[] {
  return avisos
    .filter((a) => a.created_at)
    .map((a) => ({
      id: `aviso-${a.id}`,
      categoria: "facturas" as const,
      fecha: a.created_at as string,
      usuario: "Aviso automático",
      titulo: a.titulo,
      estado: "aviso" as const,
      datos: { tipo: "aviso_factura" as const, titulo: a.titulo, mensaje: texto(a.mensaje), clase: a.tipo },
    }));
}

/** Estado de una subida de factura en sencillo. */
export function textoEstadoFactura(estado: string): string {
  switch (estado) {
    case "completado":
      return "Leída bien";
    case "duplicado":
      return "Ya estaba subida";
    case "fallido":
      return "No se pudo leer";
    case "cancelado":
      return "Cancelada";
    default:
      return "Se estaba leyendo";
  }
}

/**
 * Semanas del calendario del mes (de lunes a domingo, con los días de los meses
 * de al lado para completar), cada día con sus eventos del más reciente al más
 * antiguo y el recuento por categoría.
 */
export function diasDelMes(mes: Date, eventos: EventoControl[], hoy: Date = new Date()): DiaControl[] {
  const { desde, hasta } = limitesMes(mes);
  const inicio = new Date(desde);
  inicio.setDate(inicio.getDate() - ((inicio.getDay() + 6) % 7)); // lunes
  const fin = new Date(hasta);
  fin.setDate(fin.getDate() + ((7 - ((fin.getDay() + 6) % 7)) % 7));
  const claveHoy = claveDia(hoy);
  const dias: DiaControl[] = [];
  const porClave = new Map<string, DiaControl>();
  for (let d = new Date(inicio); d < fin; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
    const dia: DiaControl = {
      clave: claveDia(d),
      fecha: d,
      delMes: d.getMonth() === mes.getMonth(),
      esHoy: claveDia(d) === claveHoy,
      eventos: [],
      porCategoria: {},
    };
    dias.push(dia);
    porClave.set(dia.clave, dia);
  }
  for (const ev of eventos) {
    const t = new Date(ev.fecha);
    if (Number.isNaN(t.getTime())) continue;
    const dia = porClave.get(claveDia(t));
    if (!dia || !dia.delMes) continue;
    dia.eventos.push(ev);
    const c = (dia.porCategoria[ev.categoria] ??= { total: 0, errores: 0, avisos: 0 });
    c.total++;
    if (ev.estado === "error") c.errores++;
    if (ev.estado === "aviso") c.avisos++;
  }
  for (const d of dias) d.eventos.sort((a, b) => Date.parse(b.fecha) - Date.parse(a.fecha));
  return dias;
}

/** Tareas que aún no están en el catálogo de Logs (sencillo.ts): [qué hace, cada cuánto, zona]. */
const TAREAS_EXTRA: Record<string, [string, string, string]> = {
  "chat-ia-revision-diaria": ["revisa las respuestas que dio el chat IA de Facturas el día anterior", "cada mañana desde las 7:00", "Facturas"],
  "avisos-revision-nocturna": ["compara con su original los documentos que tienen avisos y corrige lo que esté mal leído", "cada madrugada desde las 4:30", "Facturas"],
  "logs-drive-semanal": ["guarda en Drive los logs y la auditoría de la semana anterior", "cada lunes a las 0:05", "Auditoría"],
  "cron-historial-limpieza": ["borra el historial de tareas programadas de hace más de 7 días", "cada hora", "Mantenimiento"],
  "tareas-programadas-resumen": ["guarda el resumen diario de las tareas programadas que se ve aquí", "cada hora", "Auditoría"],
  "conocimiento-recomparar": ["vuelve a comparar las facturas con las tarifas y condiciones de los proveedores", "una vez al día", "Facturas"],
  "vinos-precio-compra": ["enlaza los vinos de la carta con su precio de compra en las facturas", "cada minuto", "Carta"],
  "vinos-precio-compra-diario": ["repasa el precio de compra de todos los vinos de la carta", "una vez al día", "Carta"],
  "whatsapp-resenas": ["manda por WhatsApp la petición de reseña a los clientes que ya han comido", "cada 10 minutos", "Reseñas"],
  "avisos-telegram-cierre": ["manda por Telegram el resumen de cierre del día", "cada hora", "Avisos"],
};

/** Qué hace una tarea, en sencillo (catálogo de Logs + las que faltan allí). */
export function descripcionTarea(nombre: string): { que: string; cada: string | null; zona: string | null; conocida: boolean } {
  const extra = Object.prototype.hasOwnProperty.call(TAREAS_EXTRA, nombre) ? TAREAS_EXTRA[nombre] : undefined;
  if (extra) return { que: extra[0], cada: extra[1], zona: `Panel › ${extra[2]}`, conocida: true };
  const t = tareaSencilla(nombre);
  return { que: t.que, cada: t.cada, zona: t.zona, conocida: t.conocida };
}

// En Control solo salen las tareas de Tickets › Tareas programadas (las que el dueño
// conoce); el resto son mantenimiento interno y llenaban cada día con ~30 líneas.
const TAREAS_A_LA_VISTA = new Map(TAREAS.flatMap((t) => (t.job ? [[t.job, t.nombre] as const] : [])));

// «1.440», no «1440» (en español los millares de 4 cifras no llevan punto por defecto).
const VECES = new Intl.NumberFormat("es-ES", { useGrouping: "always" } as unknown as Intl.NumberFormatOptions);

/**
 * Una entrada por tarea programada y día: qué hace, cuántas veces corrió y cómo
 * terminó. Fallo si la última ejecución del día falló; aviso si falló alguna.
 */
export function eventosDesdeTareas(datos: TareasCalendario | null | undefined): EventoControl[] {
  if (!datos) return [];
  return datos.dias
    .filter((t) => t.ejecuciones > 0 && (t.ultima || t.primera) && TAREAS_A_LA_VISTA.has(t.tarea))
    .map((t) => {
      const d = descripcionTarea(t.tarea);
      const nombre = TAREAS_A_LA_VISTA.get(t.tarea) as string;
      const estado: EstadoControl = t.ultimo_estado === "failed" ? "error" : t.fallos > 0 ? "aviso" : "ok";
      const veces = t.ejecuciones === 1 ? "1 vez" : `${VECES.format(t.ejecuciones)} veces`;
      const como =
        t.fallos === 0
          ? t.ejecuciones === 1
            ? "terminó bien"
            : "todas bien"
          : t.fallos === t.ejecuciones
            ? t.ejecuciones === 1
              ? "falló"
              : "todas fallaron"
            : `${VECES.format(t.fallos)} con fallo`;
      return {
        id: `tarea-${t.dia}-${t.tarea}`,
        categoria: "tareas" as const,
        fecha: (t.ultima ?? t.primera) as string,
        usuario: "Tarea automática",
        titulo: `${nombre}: ${veces}, ${como}`,
        estado,
        datos: {
          tipo: "tarea" as const,
          tarea: t,
          queHace: d.conocida ? conMayuscula(d.que) : "Tarea sin descripción en el panel",
          cada: d.cada,
          zona: d.zona,
          revisionIa: t.tarea === "chat-ia-revision-diaria" ? datos.revision_ia.filter((r) => r.dia === t.dia) : [],
        },
      };
    });
}
