import { TrendingDown, Handshake, AlertTriangle, BadgePercent, Percent, Bot, CalendarClock, CheckCheck, Clock, CloudOff, FileQuestion, Info, KanbanSquare, LayoutGrid, Mail, MessageSquareWarning, PieChart, Receipt, ScanSearch, TrendingUp, UserPlus, XCircle } from "lucide-react";
import type { NotificacionDashboard } from "@/hooks/useNotificacionesDashboard";
import { rutaAlerta, TIPOS_ALERTA_FACTURAS } from "@/lib/facturas/alertas";

/** Adónde lleva un aviso (null = no tiene origen al que ir). Lo comparten la campana y la página «Avisos». */
/** La reserva de un aviso (nueva, cancelada, sin mesa…), si la trae: su ficha se abre en un modal (`useAbrirAviso`). */
export function reservaDeAviso(n: { referencia_tipo?: string | null; referencia_id?: string | null }): string | null {
  return n.referencia_tipo === "reserva" && n.referencia_id ? n.referencia_id : null;
}

export function rutaDeAviso(
  n: Pick<NotificacionDashboard, "tipo" | "referencia_tipo"> & { referencia_id?: string | null; datos?: NotificacionDashboard["datos"] },
): string | null {
  // Alertas de Facturas (20261107300000): cada una trae su enlace del panel (documento, proveedor, mes).
  if (n.referencia_tipo === "facturas_alerta") return rutaAlerta(n.datos) ?? "/facturas?tab=chat";
  // Reserva sin sala o mesa dentro de la ventana: pestaña «Asignación» de /reservas.
  if (n.tipo === "reserva_sin_asignar") return "/reservas?tab=reservas";
  // Reserva nueva, cancelada (20261122160000) o confirmada por el cliente (20261212720000): la lista de reservas.
  if (n.referencia_tipo === "reserva" && (n.tipo === "reserva_nueva" || n.tipo === "reserva_cancelada" || n.tipo === "reserva_confirmada")) return "/reservas?tab=reservas";
  // Las solicitudes viven en la pestaña unificada «Reservas», filtradas por «Solicitudes sin resolver».
  if (n.referencia_tipo === "solicitud") return "/reservas?tab=reservas&status=solicitudes";
  // Respuesta de un cliente que no se sabe de qué reserva es (20270101100000): Reservas › Mensajes, para asignarla.
  // Respuesta de un cliente a un correo de su reserva (21/12/2026): Reservas › Mensajes.
  if (n.tipo === "reserva_mensaje" && n.referencia_tipo === "reserva") return "/reservas?tab=mensajes";
  if (n.referencia_tipo === "mensaje_sin_asignar") return "/reservas?tab=mensajes&ver=sin_asignar";
  if (n.referencia_tipo === "facturas_cargar") return "/facturas?tab=cargar";
  if (n.referencia_tipo === "facturas_productos") return "/facturas?tab=productos";
  // Original de una factura que no se ha podido subir a Drive (20261105193000).
  if (n.referencia_tipo === "facturas_original") return "/facturas?tab=compras";
  // Modelos de OpenAI nuevos, retirados o sin precio (20261107500000): solo super admin.
  if (n.referencia_tipo === "ia_modelos") return "/super-admin/servicios?tab=modelos";
  // Petición urgente de un usuario (20261129100000): su ticket en Super Admin (solo lo ve el super admin).
  if (n.referencia_tipo === "peticion") {
    return n.referencia_id ? `/super-admin/tickets?ticket=${encodeURIComponent(n.referencia_id)}` : "/super-admin/tickets";
  }
  // Encargos de Instagram (20261110100000): la ficha del encargo.
  // Story del jueves de tapas (20261127090000): sus ajustes y cómo va la de esta semana.
  if (n.referencia_tipo === "instagram_story_tapas") return "/rrss?red=instagram&tab=ajustes";
  if (n.referencia_tipo === "instagram_encargo") {
    return n.referencia_id ? `/rrss?red=instagram&tab=encargos&encargo=${encodeURIComponent(n.referencia_id)}` : "/rrss?red=instagram&tab=encargos";
  }
  return null;
}

/**
 * Margen bajo (20261125110000): un plato o vino cruza su límite de margen (restaurante, tienda o al
 * peso). Lo crea el cron diario de Facturas; `datos.enlace` abre la factura que lo ha provocado.
 */
export const TIPO_MARGEN_BAJO = "facturas_margen_bajo";

export type FiltroAvisos = "todos" | "sin_leer" | "reservas" | "facturas" | "otros";

export const TIPOS_POR_FILTRO: Record<"reservas" | "facturas", string[]> = {
  // 20/11/2026 (CAS-24): sin «Confirmada por el cliente»; en Reservas solo lo que hay que verificar y las canceladas.
  reservas: ["solicitud_pendiente", "reserva_nueva", "reserva_cancelada", "reserva_sin_asignar"],
  facturas: ["facturas_subida", "facturas_abreviatura", "subida_precio", "original_sin_drive", ...TIPOS_ALERTA_FACTURAS.map((t) => t.tipo), TIPO_MARGEN_BAJO],
};

export const FILTROS_AVISOS: { valor: FiltroAvisos; etiqueta: string }[] = [
  // «Sin revisar» primero y por defecto (12/11/2026, petición del dueño), con el mismo nombre que en el resto del panel.
  { valor: "sin_leer", etiqueta: "Sin revisar" },
  { valor: "todos", etiqueta: "Todos" },
  { valor: "reservas", etiqueta: "Reservas" },
  { valor: "facturas", etiqueta: "Facturas" },
  { valor: "otros", etiqueta: "Otros" },
];

/** Etiqueta del día: «Hoy», «Ayer» o fecha larga. `ahora` inyectable para pruebas. */
export function etiquetaDia(iso: string, ahora: Date = new Date()): string {
  const d = new Date(iso);
  const inicio = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const dias = Math.round((inicio(ahora) - inicio(d)) / 86_400_000);
  if (dias === 0) return "Hoy";
  if (dias === 1) return "Ayer";
  return d.toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long" });
}

/** Agrupa (respetando el orden recibido) por día local. */
export function agruparPorDia(
  items: NotificacionDashboard[],
  ahora: Date = new Date(),
): { etiqueta: string; items: NotificacionDashboard[] }[] {
  const grupos: { clave: string; etiqueta: string; items: NotificacionDashboard[] }[] = [];
  for (const n of items) {
    const d = new Date(n.created_at);
    const clave = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    const ultimo = grupos[grupos.length - 1];
    if (ultimo && ultimo.clave === clave) ultimo.items.push(n);
    else grupos.push({ clave, etiqueta: etiquetaDia(n.created_at, ahora), items: [n] });
  }
  return grupos.map(({ etiqueta, items: its }) => ({ etiqueta, items: its }));
}

export function horaAviso(iso: string): string {
  return new Date(iso).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
}

export const TIPO_ICON: Record<string, typeof AlertTriangle> = {
  solicitud_pendiente: AlertTriangle,
  reserva_nueva: Clock,
  reserva_cancelada: XCircle,
  // El cliente ha confirmado su reserva con el enlace del correo (20261212720000).
  reserva_confirmada: CheckCheck,
  // Aviso del cron `reservas-aviso-sin-asignar`: reserva dentro de la ventana
  // de asignación que aún no tiene sala o mesa.
  reserva_sin_asignar: LayoutGrid,
  // Un cliente ha respondido a un correo de reserva (20270101100000).
  reserva_mensaje: Mail,
  // Fin de una tanda de subida de facturas en segundo plano (ColaSubidaProvider).
  facturas_subida: Receipt,
  // Trigger de productos_factura (20261007170000): producto más caro que su referencia.
  subida_precio: TrendingUp,
  // facturas_original_drive_fallo (20261105193000): 5 fallos seguidos subiendo un original a Drive.
  original_sin_drive: CloudOff,
  // Encargos de Instagram: aceptado, entregado, mensaje de Oficiosos…
  instagram_encargo: KanbanSquare,
  // Story del jueves de tapas programada (20261127090000).
  instagram_story_tapas: CalendarClock,
  // Alertas diarias de Facturas (cron facturas-alertas, 20261107300000).
  facturas_precio_sube: TrendingUp,
  facturas_precio_mejor: BadgePercent,
  facturas_familia_gasto: PieChart,
  facturas_albaran_sin_factura: FileQuestion,
  facturas_proveedor_nuevo: UserPlus,
  facturas_importe_inusual: AlertTriangle,
  facturas_revision: ScanSearch,
  // 20261115100000_facturas_decision
  facturas_precio_baja: TrendingDown,
  facturas_precio_proveedor: TrendingUp,
  facturas_precio_pactado: Handshake,
  // 20261125110000_avisos_margen_bajo
  facturas_margen_bajo: Percent,
  // Centro de modelos de IA (cron diario ia-modelos-openai, 20261107500000).
  ia_modelo_nuevo: Bot,
  ia_modelo_retirado: AlertTriangle,
  ia_modelo_sin_precio: Bot,
  // Petición urgente de un usuario del panel (20261129100000): solo super admin.
  peticion_urgente: MessageSquareWarning,
  sistema: Info,
};

/**
 * Avisos de cada sección, para el botón rojo «Avisos» de Reservas y Facturas (06/11/2026, petición
 * del dueño: «avisos en vez de ser una pestaña de la barra lateral, que sean botones en sus
 * secciones»). Los tipos son los mismos que el filtro de la página /avisos (`TIPOS_POR_FILTRO`).
 */
export type SeccionAvisos = "reservas" | "facturas";

export const SECCIONES_AVISOS: Record<SeccionAvisos, { titulo: string; tipos: { tipo: string; etiqueta: string }[] }> = {
  reservas: {
    titulo: "Avisos de reservas",
    tipos: [
      // 10/11/2026, petición del dueño: el botón «Avisos» de Reservas es solo para reservas nuevas y
      // canceladas (trigger 20261122160000). Solicitudes y «Sin sala o mesa» ya no salen aquí.
      // 18/11/2026, petición del dueño: «solo tienen que salir las canceladas (rojo), las nuevas para verificar
      // (azul) y las que confirme luego el cliente (verdes)». Una «Reserva nueva» se da por revisada sola en
      // cuanto la reserva deja de estar pendiente (20261212720000).
      { tipo: "reserva_nueva", etiqueta: "Reservas nuevas" },
      { tipo: "reserva_cancelada", etiqueta: "Canceladas" },
    ],
  },
  facturas: {
    titulo: "Avisos de facturas",
    tipos: [
      { tipo: "facturas_subida", etiqueta: "Subidas de facturas" },
      { tipo: "subida_precio", etiqueta: "Subidas de precio" },
      { tipo: "original_sin_drive", etiqueta: "Originales sin Drive" },
      // Los de albaranes sin factura ya no se generan (20270107150000): sin filtro propio.
      ...TIPOS_ALERTA_FACTURAS.filter((t) => t.tipo !== "facturas_albaran_sin_factura"),
      { tipo: TIPO_MARGEN_BAJO, etiqueta: "Margen bajo" },
    ],
  },
};

export const tiposDeSeccion = (seccion: SeccionAvisos) => SECCIONES_AVISOS[seccion].tipos.map((t) => t.tipo);

/** Avisos con caducidad (alertas de Facturas) ya pasada: no se enseñan. `ahora` inyectable para pruebas. */
export function avisoCaducado(n: Pick<NotificacionDashboard, "caduca_en">, ahora: number = Date.now()): boolean {
  if (!n.caduca_en) return false;
  const t = Date.parse(n.caduca_en);
  return Number.isFinite(t) && t <= ahora;
}

/**
 * Parámetro de la URL que abre el modal «Avisos» de una sección al llegar (`?avisos=reservas`). Lo usan los
 * avisos de reservas del Dashboard (CAS-9, 17/11/2026): llevan a Reservas › Avisos, donde se verifican.
 */
export const PARAM_ABRIR_AVISOS = "avisos";
export const rutaAvisosReservas = () => `/reservas?${PARAM_ABRIR_AVISOS}=reservas`;
/** Avisos que se atienden en Reservas › Avisos (por verificar, confirmadas por el cliente y canceladas). */
export const esAvisoDeReservas = (n: { tipo: string; referencia_tipo?: string | null }) =>
  n.referencia_tipo === "reserva" && tiposDeSeccion("reservas").includes(n.tipo);

/**
 * ¿Abrir un aviso («Ver») lo da por revisado? Todos menos «Reserva nueva» (24/11/2026, dueño: «¿por qué la
 * reserva se ha quitado de avisos si aún sigue pendiente?»): mirar la reserva no es responderla. Ese aviso se
 * cierra al verificarla o rechazarla (CAS-9, y solo en la base de datos desde 20261212720000) o con «Leído».
 * Es la regla que ya seguía Reservas › Avisos; la página «Avisos» y la campana lo marcaban al abrirlo.
 */
export const abrirAvisoLoRevisa = (n: { tipo: string; referencia_tipo?: string | null }): boolean =>
  !(n.tipo === "reserva_nueva" && n.referencia_tipo === "reserva");

/** Evento para abrir el modal «Avisos» de una sección desde otro sitio («Ver todas» de Análisis). */
export const EVENTO_ABRIR_AVISOS = "abrir-avisos-seccion";
export function abrirAvisosSeccion(seccion: SeccionAvisos) {
  window.dispatchEvent(new CustomEvent(EVENTO_ABRIR_AVISOS, { detail: { seccion } }));
}
